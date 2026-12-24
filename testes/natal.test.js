// Natal: os enfeites aparecem e somem sozinhos pela data (1/12 a 6/1), e os dados
// e a textura de Natal devolvem, depois, o que a pessoa usava antes.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { carregarApp, tabelaCompleta, lerArquivo, qualquerCoisa } = require("./carregar-app.js");

const html = lerArquivo("index.html");
const css = lerArquivo("style.css");

// O app aberto num dia fingido: noDia(2027, 1, 10) = 10 de janeiro de 2027, ao meio-dia.
const relogio = (ano, mes, dia) => {
  const agora = new Date(ano, mes - 1, dia, 12).getTime();
  return class extends Date {
    constructor(...a) { super(...(a.length ? a : [agora])); }
    static now() { return agora; }
  };
};
const noDia = (ano, mes, dia, armazenado = {}) => carregarApp({ armazenado, extras: { Date: relogio(ano, mes, dia) } });
// O mesmo, com as duas telas onde neva (só o hidden delas) e um canvas de verdade no
// tamanho: ir("tela-jogo") troca de tela e diz onde a neve está caindo (ou null).
const comNeve = (armazenado = {}) => {
  const telas = { "tela-inicio": { hidden: true }, "tela-jogo": { hidden: true } };
  const canvas = { clientWidth: 390, clientHeight: 800, getContext: qualquerCoisa };
  const document = new Proxy(qualquerCoisa(), {
    get: (t, p) => (p === "visibilityState" ? "visible"
      : p === "getElementById" ? id => telas[id] || (id.startsWith("neve") ? canvas : qualquerCoisa()) : t[p])
  });
  const app = carregarApp({ armazenado, extras: { Date: relogio(2026, 12, 24), document, requestAnimationFrame: () => 7, cancelAnimationFrame() {} } });
  const ir = id => {
    for (const t in telas) telas[t].hidden = t !== id;
    return app.rodar("cuidarDaNeve(); quadroDaNeve ? areaDaNeve.onde : null");
  };
  return { ...app, canvas, ir };
};
const lista = (rodar, codigo) => JSON.parse(rodar(`JSON.stringify(${codigo})`));

test("Natal: a época vai de 1º de dezembro a 6 de janeiro, em qualquer ano", () => {
  const { rodar } = noDia(2026, 7, 1);
  const vale = (a, m, d, h = 12) => rodar(`epocaDeNatal(new Date(${a}, ${m - 1}, ${d}, ${h}))`);
  assert.equal(vale(2026, 11, 30, 23), false);
  assert.equal(vale(2026, 12, 1, 0), true);
  assert.equal(vale(2026, 12, 25), true);
  assert.equal(vale(2027, 1, 6, 23), true);
  assert.equal(vale(2027, 1, 7, 0), false);
  assert.equal(vale(2027, 6, 24), false);
  assert.equal(vale(2031, 12, 24), true);
});

test("Natal: o começo da página faz a mesma conta do app (senão pisca ao abrir)", () => {
  const script = html.match(/<script>\s*(try \{[\s\S]*?\} catch \{\})\s*<\/script>/)[1];
  const { rodar } = noDia(2026, 7, 1);
  const abrir = (a, m, d, guardado = {}) => {
    const dados = new Map(Object.entries(guardado)), dataset = {};
    vm.runInNewContext(script, {
      Date: relogio(a, m, d), document: { documentElement: { dataset } },
      localStorage: { getItem: k => (dados.has(k) ? dados.get(k) : null), setItem: (k, v) => dados.set(k, v) }
    });
    return dataset;
  };
  for (const [a, m, d] of [[2026, 11, 30], [2026, 12, 1], [2026, 12, 31], [2027, 1, 1], [2027, 1, 6], [2027, 1, 7], [2027, 8, 6]]) {
    assert.equal("natal" in abrir(a, m, d), rodar(`epocaDeNatal(new Date(${a}, ${m - 1}, ${d}, 12))`), `${d}/${m}/${a}`);
  }
  assert.ok(!("natal" in abrir(2026, 12, 24, { "yam-enfeites": "0" })), "desligou em Mais");
  const partida = guardado => "natalJogo" in abrir(2026, 12, 24, guardado);
  assert.deepEqual([partida({}), partida({ "yam-enfeites-jogo": "0" }), partida({ "yam-enfeites": "0" })], [true, false, false]);
  assert.ok(!("natalJogo" in abrir(2027, 1, 7)), "passou a época");
  const escolheu = { "yam-cor-dados": "natal", "yam-cor-dados-antes": "azul", "yam-textura": "natal", "yam-textura-antes": "couro" };
  const natal = abrir(2026, 12, 24, escolheu), depois = abrir(2027, 1, 7, escolheu);
  assert.deepEqual([natal.dados, natal.textura], ["natal", "natal"]);
  assert.deepEqual([depois.dados, depois.textura], ["azul", "couro"]);
  assert.deepEqual([abrir(2027, 1, 7, { "yam-cor-dados": "natal" }).dados], [undefined], "sem a de antes: marfim, o padrão");
});

test("Natal: dados e textura só aparecem para escolher na época; escolher guarda o que a pessoa usava", () => {
  const vitrine = rodar => lista(rodar, "[Object.entries(DADOS), Object.entries(TEXTURAS)].map(l => l.filter(naVitrine).some(([k]) => k === 'natal'))");
  assert.deepEqual(vitrine(noDia(2026, 12, 24).rodar), [true, true]);
  assert.deepEqual(vitrine(noDia(2027, 1, 7).rodar), [false, false]);

  const { rodar, armazenado } = noDia(2026, 12, 24);
  rodar('guardarEscolha(CHAVE_COR_DADOS, "natal", "roxo")');
  assert.deepEqual([armazenado.get("yam-cor-dados"), armazenado.get("yam-cor-dados-antes")], ["natal", "roxo"]);
  rodar('guardarEscolha(CHAVE_COR_DADOS, "natal", "natal")'); // tocou de novo na mesma
  assert.equal(armazenado.get("yam-cor-dados-antes"), "roxo", "não perde a de antes");
  rodar('guardarEscolha(CHAVE_COR_DADOS, "azul", "natal")');
  assert.deepEqual([armazenado.get("yam-cor-dados"), armazenado.has("yam-cor-dados-antes")], ["azul", false]);
});

test("Natal: passada a época, volta o que a pessoa usava, sem contar como escolha nova", () => {
  const { armazenado } = noDia(2027, 1, 7, {
    "yam-cor-dados": "natal", "yam-cor-dados-antes": "azul", "yam-textura": "natal", "yam-textura-antes": "couro", "yam-cor-mesa-em": "123"
  });
  assert.equal(armazenado.get("yam-cor-dados"), "azul");
  assert.equal(armazenado.get("yam-textura"), "couro");
  assert.ok(!armazenado.has("yam-cor-dados-antes") && !armazenado.has("yam-textura-antes"));
  assert.equal(armazenado.get("yam-cor-mesa-em"), "123", "a data da escolha continua a mesma");
  assert.equal(noDia(2027, 1, 7, { "yam-cor-dados": "natal" }).armazenado.get("yam-cor-dados"), "marfim");
  // na época, fica como está
  assert.equal(noDia(2027, 1, 6, { "yam-cor-dados": "natal" }).armazenado.get("yam-cor-dados"), "natal");
});

test("Natal: a escolha de Natal que vem da nuvem fora da época não entra", () => {
  const depois = noDia(2027, 2, 1, { "yam-cor-dados": "roxo", "yam-textura": "couro" });
  depois.rodar('aplicarMesaDaNuvem("azul", 5, true, "natal", "natal")');
  assert.deepEqual([depois.armazenado.get("yam-cor-dados"), depois.armazenado.get("yam-textura")], ["roxo", "couro"]);
  const naEpoca = noDia(2026, 12, 24);
  naEpoca.rodar('aplicarMesaDaNuvem("azul", 5, true, "natal", "natal")');
  assert.deepEqual([naEpoca.armazenado.get("yam-cor-dados"), naEpoca.armazenado.get("yam-textura")], ["natal", "natal"]);
});

test("Natal: a chave de Mais liga e desliga os enfeites, e a escolha fica guardada", () => {
  const { rodar, armazenado } = noDia(2026, 12, 24);
  assert.equal(rodar("enfeitado"), true);
  rodar("alternarEnfeites()");
  assert.equal(rodar("enfeitado"), false);
  assert.equal(armazenado.get("yam-enfeites"), "0");
  rodar("alternarEnfeites()");
  assert.equal(rodar("enfeitado"), true);
  assert.equal(noDia(2026, 12, 24, { "yam-enfeites": "0" }).rodar("enfeitado"), false);
  assert.equal(noDia(2027, 3, 1).rodar("enfeitado"), false, "fora da época, nunca");
});

test("Natal: na partida também tem enfeite e neve, e dá para desligar só nela", () => {
  const { rodar, armazenado, ir } = comNeve();
  assert.equal(ir("tela-inicio"), "tela-inicio");
  const noInicio = rodar("flocosDeNeve.length");
  assert.equal(ir("tela-jogo"), "tela-jogo", "a neve vai junto para a partida");
  assert.ok(rodar("flocosDeNeve.length") > 0 && rodar("flocosDeNeve.length") < noInicio, "mais rala no jogo");
  assert.equal(ir("tela-historico"), null, "nas outras telas, não cai");

  ir("tela-jogo");
  rodar("alternarEnfeitesDoJogo()");
  assert.equal(armazenado.get("yam-enfeites-jogo"), "0");
  assert.deepEqual(lista(rodar, "[enfeitado, enfeitadoNoJogo, quadroDaNeve]"), [true, false, 0], "só a partida fica sem");
  assert.equal(ir("tela-inicio"), "tela-inicio", "no início, continua");
  rodar("alternarEnfeitesDoJogo()");
  assert.equal(ir("tela-jogo"), "tela-jogo");

  // a chave geral desliga tudo, e religar respeita a escolha da partida
  rodar("alternarEnfeites()");
  assert.deepEqual(lista(rodar, "[enfeitado, enfeitadoNoJogo]"), [false, false]);
  assert.equal(ir("tela-jogo"), null);
  const semNaPartida = noDia(2026, 12, 24, { "yam-enfeites": "0", "yam-enfeites-jogo": "0" });
  semNaPartida.rodar("alternarEnfeites()");
  assert.deepEqual(lista(semNaPartida.rodar, "[enfeitado, enfeitadoNoJogo]"), [true, false]);
  assert.equal(noDia(2027, 3, 1).rodar("enfeitadoNoJogo"), false, "fora da época, nunca");
});

test("Natal: ao mudar o tamanho da tela (teclado, girar), a neve se ajeita sem recomeçar", () => {
  const { rodar, canvas, ir } = comNeve();
  ir("tela-jogo");
  const antes = lista(rodar, "flocosDeNeve.map(f => f.y)");
  canvas.clientHeight = 400;
  rodar("cuidarDaNeve()");
  const depois = lista(rodar, "flocosDeNeve.map(f => f.y)");
  assert.ok(depois.length > 0 && depois.length < antes.length);
  depois.forEach((y, i) => assert.ok(Math.abs(y - antes[i] / 2) < 1e-6));
});

test("Natal: a saudação do início muda no Natal e no Ano Novo", () => {
  const { rodar } = noDia(2026, 12, 24);
  const em = (a, m, d, nome) => rodar(`saudacaoDoInicio(${JSON.stringify(nome)}, new Date(${a}, ${m - 1}, ${d}, 12))`);
  assert.equal(em(2026, 12, 24, "Ana"), "Feliz Natal, Ana!");
  assert.equal(em(2026, 12, 25, ""), "Feliz Natal!");
  assert.equal(em(2026, 12, 26, "Ana"), "Olá, Ana!");
  assert.equal(em(2026, 12, 31, "Ana"), "Feliz Ano Novo, Ana!");
  assert.equal(em(2027, 1, 1, "Ana"), "Feliz Ano Novo, Ana!");
  assert.equal(em(2027, 1, 2, ""), "Bora jogar?");
  assert.equal(noDia(2026, 12, 24, { "yam-enfeites": "0" }).rodar('saudacaoDoInicio("Ana")'), "Olá, Ana!", "desligou os enfeites");
});

test("Natal: conquista de quem terminou uma partida no dia 24 ou 25", () => {
  const partida = (m, d) => ({ id: m * 100 + d, data: new Date(2026, m - 1, d, 21).toISOString(), total: 1628, valores: tabelaCompleta() });
  const conquista = (rodar, ...partidas) =>
    lista(rodar, `listaDeConquistas(${JSON.stringify(partidas)}).filter(c => c.titulo === "Partida de Natal").map(c => c.feita)`);
  const { rodar } = noDia(2026, 12, 24);
  assert.deepEqual(conquista(rodar, partida(12, 24)), [true]);
  assert.deepEqual(conquista(rodar, partida(12, 25)), [true]);
  assert.deepEqual(conquista(rodar, partida(12, 23), partida(12, 26)), [false]);
  const { rodar: emJulho } = noDia(2027, 7, 1);
  assert.deepEqual(conquista(emJulho, partida(12, 23)), [], "fora da época, quem não tem não a vê");
  assert.deepEqual(conquista(emJulho, partida(12, 25)), [true], "quem ganhou fica com ela");
});

test("Natal: todo enfeite tem a classe que some fora da época, e as novidades também", () => {
  assert.ok(css.includes(":root:not([data-natal]) .so-natal { display: none !important; }"));
  for (const trecho of ['class="luzinhas so-natal"', 'class="poleiro so-natal"', 'class="cena-natal so-natal"', 'class="neve so-natal"']) {
    assert.ok(html.includes(trecho), trecho);
  }
  // os da partida somem com a chave dela (que só fica ligada com os enfeites ligados)
  assert.ok(css.includes(":root:not([data-natal-jogo]) .natal-jogo { display: none !important; }"));
  const jogo = html.slice(html.indexOf('<section id="tela-jogo"'), html.indexOf('<section id="tela-historico"'));
  for (const trecho of ["luzes-lado natal-jogo", "luzes-lado da-direita natal-jogo", "neve-da-tabela natal-jogo", "neve natal-jogo"]) {
    assert.ok(jogo.includes(`class="${trecho}" aria-hidden="true"`), trecho);
  }
  const logos = html.match(/class="logo-dado"/g).length;
  assert.equal(html.match(/class="gorro so-natal"/g).length, logos, "o gorro em todos os logos");
  for (const [li] of html.matchAll(/<li data-desde="natal-[^>]*>/g)) assert.ok(li.includes("data-so-natal"), li);
  // a reação: o botão (só na época) manda um emoji que o app conhece
  assert.equal(html.match(/<button class="so-natal" onclick="familia\.reagir\('🎅'\)"/g).length, 2);
  assert.match(lerArquivo("familia.js"), /const REACOES = \[[^\]]*"🎅"\]/);
});
