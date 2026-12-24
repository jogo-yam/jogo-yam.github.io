// Fechar e voltar: o Esc, o botão de voltar do Android, o foco (teclado e leitor
// de tela) e quem pediu menos movimento no aparelho.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { carregarApp, igual, lerArquivo } = require("./carregar-app.js");
const { telaMinima, abrirApp } = require("./tela-minima.js");

const ANDROID = { userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36" };
const IPHONE = { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148" };
const assentar = (ms = 15) => new Promise(r => setTimeout(r, ms));
const JA_USA = { "yam-boas-vindas": "1", "yam-novidades": "natal-2026-12" }; // (sem as janelas de quem está chegando)

// O histórico do navegador, com o botão de voltar do aparelho: `voltar()` gasta
// uma entrada ou, sem nenhuma, sai do app.
function historicoDoNavegador(entradas = [null]) {
  const ouvintes = [];
  const h = {
    entradas, aqui: entradas.length - 1, saiu: false,
    get state() { return h.entradas[h.aqui]; },
    pushState(estado) { h.entradas = [...h.entradas.slice(0, ++h.aqui), estado]; },
    replaceState(estado) { h.entradas[h.aqui] = estado; },
    go(n) { setTimeout(() => { h.aqui += n; ouvintes.forEach(f => f({ state: h.state })); }, 1); },
    async voltar() { if (h.aqui === 0) { h.saiu = true; return; } h.go(-1); await assentar(); }
  };
  return [h, (tipo, f) => { if (tipo === "popstate") ouvintes.push(f); }];
}

// o app com o histórico de mentira (e avisado quando uma tela ou janela abre)
async function noAparelho(navigator, { entradas, ...extras } = {}) {
  const [history, addEventListener] = historicoDoNavegador(entradas);
  const document = telaMinima();
  const r = abrirApp({ armazenado: JA_USA, document, MutationObserver: document.MutationObserver, navigator, history, addEventListener, ...extras });
  await assentar();
  return { ...r, history, tela: () => r.rodar("telas.find(estaAberta)"), abrir: async nome => { r.id(nome).hidden = false; await assentar(); } };
}

test("voltar do Android: fecha a janela de cima, depois volta tela por tela, e só no início sai do app", async () => {
  const r = await noAparelho(ANDROID);
  r.app.abrirMais();
  await assentar();
  r.app.abrirRegras();
  await r.abrir("janela-sala");
  assert.equal(r.history.aqui, 4, "o jogo, Mais, Como jogar e a janela");
  await r.history.voltar();
  assert.equal(r.id("janela-sala").hidden, true);
  assert.equal(r.tela(), "tela-regras");
  await r.history.voltar();
  assert.equal(r.tela(), "tela-mais");
  await r.history.voltar();
  assert.equal(r.tela(), "tela-jogo");
  await r.history.voltar();
  assert.equal(r.tela(), "tela-inicio");
  assert.equal(r.history.aqui, 0);
  assert.equal(r.history.saiu, false);
  await r.history.voltar();
  assert.equal(r.history.saiu, true, "no início, voltar sai");
});

test("voltar do Android: o que fecha pelo próprio app não deixa um voltar que não faz nada", async () => {
  const r = await noAparelho(ANDROID);
  await r.abrir("janela-sala");
  assert.equal(r.history.aqui, 2);
  r.app.fecharEscolhaSala();
  await assentar();
  assert.equal(r.history.aqui, 1);
  // fechar uma janela e abrir uma tela no mesmo toque: uma entrada no lugar da outra
  await r.abrir("janela-novidades");
  r.app.fecharNovidades();
  r.app.abrirRegras();
  await assentar();
  assert.equal(r.history.aqui, 2);
  // e uma janela que abre enquanto o navegador ainda tira a entrada da anterior não é fechada
  await r.abrir("janela-sala");
  r.app.fecharEscolhaSala();
  await null;
  await null;
  r.id("janela-dados").hidden = false;
  await assentar();
  assert.equal(r.id("janela-dados").hidden, false);
  assert.equal(r.history.aqui, 3);
  await r.history.voltar();
  assert.equal(r.id("janela-dados").hidden, true);
});

test("voltar do Android: da tabela de alguém, volta para o pódio e dele para onde estava", async () => {
  const r = await noAparelho(ANDROID);
  await r.abrir("podio");
  r.id("podio").hidden = true;
  r.app.abrirTabelaJogador("Bia", { "9-2": "36" }, 36, () => { r.app.mostrarTela("tela-jogo"); r.id("podio").hidden = false; });
  await assentar();
  assert.equal(r.tela(), "tela-partida");
  assert.equal(r.history.aqui, 3, "o jogo, o pódio e a tabela da Bia");
  await r.history.voltar();
  assert.equal(r.tela(), "tela-jogo");
  assert.equal(r.id("podio").hidden, false);
  assert.equal(r.history.aqui, 2);
});

test("voltar do Android: nas boas-vindas, volta um passo por vez", async () => {
  const r = await noAparelho(ANDROID);
  r.app.abrirBoasVindas();
  r.app.proximaBoasVindas();
  r.app.proximaBoasVindas();
  await assentar();
  assert.equal(r.rodar("slideAtual"), 2);
  await r.history.voltar();
  assert.equal(r.rodar("slideAtual"), 1);
  await r.history.voltar();
  assert.equal(r.rodar("slideAtual"), 0);
  assert.equal(r.id("boas-vindas").hidden, false);
  await r.history.voltar();
  assert.equal(r.id("boas-vindas").hidden, true);
});

test("voltar do Android: o app recarregado com telas abertas começa sem as entradas que sobraram", async () => {
  const r = await noAparelho(ANDROID, { entradas: [null, { voltas: 1 }, { voltas: 2 }, { voltas: 3 }] });
  assert.equal(r.history.aqui, 1, "só a do jogo");
  await r.history.voltar();
  assert.equal(r.tela(), "tela-inicio");
  assert.equal(r.history.aqui, 0);
});

test("voltar do Android: Atualizar tira as entradas antes de trocar de página", async () => {
  let aqui = null;
  const location = { href: "https://jogo-yam.github.io/", hash: "", pathname: "/", search: "", replace: () => { aqui = r.history.aqui; } };
  const r = await noAparelho(ANDROID, { location });
  r.app.abrirMais();
  await assentar();
  assert.equal(r.history.aqui, 2);
  await r.app.atualizarApp();
  assert.equal(aqui, 0, "a página nova entra no lugar da primeira");
});

test("Voltar das Estatísticas: para a tela de onde a pessoa veio, o início ou o Histórico", async () => {
  const r = await noAparelho(ANDROID);
  r.app.mostrarTela("tela-inicio");
  for (let vez = 0; vez < 2; vez++) { // (e a segunda ida não lembra da primeira)
    r.app.abrirEstatisticas();
    r.app.abrirEstatisticas(); // (chegou uma partida da nuvem: a tela aberta se redesenha)
    await assentar();
    assert.equal(r.history.aqui, 1, "do início, é uma volta só");
    await r.history.voltar();
    assert.equal(r.tela(), "tela-inicio");

    r.app.abrirHistorico();
    r.app.abrirEstatisticas();
    r.app.abrirEstatisticas();
    await assentar();
    assert.equal(r.history.aqui, 2);
    await r.history.voltar();
    assert.equal(r.tela(), "tela-historico");
    await r.history.voltar();
    assert.equal(r.tela(), "tela-inicio");
  }
});

test("o botão Voltar de cada tela faz o mesmo que o voltar do Android", () => {
  const r = abrirApp({ armazenado: JA_USA });
  const botoes = [...lerArquivo("index.html").matchAll(/<section id="(tela-[a-z]+)"[^>]*>([\s\S]*?)<\/section>/g)]
    .map(([, tela, dentro]) => [tela, (dentro.match(/onclick="([^"]+)"[^>]*>(?:<svg[\s\S]*?<\/svg>)?\s*Voltar</) || [])[1]])
    .filter(([, faz]) => faz);
  assert.equal(botoes.length, 7, "todas menos o início e o jogo");
  for (const [tela, faz] of botoes) {
    const doAndroid = r.rodar(`String(VOLTAR_DA_TELA["${tela}"][1])`);
    assert.ok(doAndroid.includes(faz), `${tela}: o botão faz ${faz}, e o Android ${doAndroid}`);
  }
});

test("no iPhone e no computador, o histórico do navegador fica como sempre foi", async () => {
  for (const navigator of [IPHONE, {}]) {
    const r = await noAparelho(navigator);
    r.app.abrirMais();
    await r.abrir("janela-sala");
    igual(r.history.entradas, [null]);
  }
});

test("toda janela fecha com Esc (e com o voltar do Android) e tem nome para o leitor de tela", () => {
  const r = abrirApp({ armazenado: JA_USA });
  const chamadas = [];
  r.rodar("window").familia = new Proxy({}, { get: (_, nome) => () => { chamadas.push(nome); } });
  r.rodar(`responder = v => { globalThis.respondeu = v; }; responderExcluir = responder;`);
  const doFamilia = lerArquivo("familia.js").match(/window\.familia = \{([\s\S]*?)\n\};/)[1];
  const janelas = r.document.querySelectorAll(".janela, .fim-de-jogo, .boas-vindas");
  assert.ok(janelas.length > 15);
  for (const janela of janelas) {
    // o papel de janela e um título que existe
    const caixa = [janela, ...janela.querySelectorAll("[role]")].find(el => /^(alert)?dialog$/.test(el.getAttribute("role")));
    assert.ok(caixa, `#${janela.id}: role="dialog"`);
    assert.equal(caixa.getAttribute("aria-modal"), "true", janela.id);
    const titulos = (caixa.getAttribute("aria-labelledby") || "").split(" ").filter(Boolean);
    assert.ok(caixa.getAttribute("aria-label") || (titulos.length && titulos.every(t => janela.contains(r.id(t)))), `#${janela.id}: nome`);
    // Esc
    chamadas.length = 0;
    r.rodar("globalThis.respondeu = undefined");
    janela.hidden = false;
    const evento = r.document.tecla("Escape");
    assert.ok(janela.hidden || chamadas.length || r.rodar("respondeu") === false, `#${janela.id} não fecha com Esc`);
    assert.equal(evento.defaultPrevented, true);
    for (const nome of chamadas) assert.match(doFamilia, new RegExp(`\\b${nome}\\b`), `familia.${nome} existe`);
    janela.hidden = true;
  }
  assert.equal(r.document.tecla("Escape").defaultPrevented, false, "sem janela, o Esc fica para o navegador");
});

test("foco: entra na janela que abriu, volta para o botão ao fechar, e não sai do campo de quem está digitando", async () => {
  const r = await noAparelho({});
  const botao = r.document.querySelector("#tela-jogo .botao-dados");
  botao.focus();
  await r.abrir("janela-sala");
  assert.equal(r.id("janela-sala").contains(r.document.activeElement), true);
  // outra por cima: ao fechar a de cima, o foco volta para a de baixo
  await r.abrir("janela-pergunta");
  assert.equal(r.id("janela-pergunta").contains(r.document.activeElement), true);
  r.id("janela-pergunta").hidden = true;
  await assentar();
  assert.equal(r.id("janela-sala").contains(r.document.activeElement), true);
  r.app.fecharEscolhaSala();
  await assentar();
  assert.ok(r.document.activeElement === botao);

  const casa = r.casa("9-2");
  casa.digitar("3");
  await r.abrir("podio");
  assert.ok(r.document.activeElement === casa, "digitando: fica na casa");
  assert.equal(casa.value, "3");
  casa.blur();
  r.id("podio").hidden = true;
  await assentar();
  assert.ok(r.document.activeElement !== casa, "e não volta sozinho para um campo (abriria o teclado)");
});

test("foco: segurar um dado pelo teclado não perde o lugar, e quem rolou continua no Rolar", async () => {
  const r = abrirApp({ armazenado: { "yam-mesa": JSON.stringify({ valores: [6, 6, 2, 6, 4], segurados: [false, false, false, false, false], jogada: 1 }) } });
  r.rodar("mesa.dona = chaveDaMesa(); mesa.casas = casasMarcadas(); abrirDados()");
  const dados = () => r.id("dados-mesa").children;
  dados()[2].focus();
  dados()[2].click();
  igual(r.rodar("mesa.segurados"), [false, false, true, false, false]);
  assert.ok(r.document.activeElement === dados()[2]);
  assert.match(r.document.activeElement.getAttribute("aria-label"), /^Dado 2, segurado$/);

  const rolar = r.id("dados-rolar");
  rolar.focus();
  rolar.click();
  await assentar(1600);
  assert.equal(r.rodar("mesa.jogada"), 2);
  assert.ok(r.document.activeElement === rolar);
  rolar.click();
  await assentar(1600);
  assert.equal(r.rodar("mesa.jogada"), 3);
  const marcar = r.id("dados-marcar");
  assert.ok(r.document.activeElement === (marcar.hidden ? rolar : marcar), "acabou a vez: vai para o Marcar");
});

test("reduzir movimento: sem confete", () => {
  for (const [matches, tem] of [[true, false], [false, true]]) {
    const r = abrirApp({ matchMedia: () => ({ matches, addEventListener() {}, addListener() {} }) });
    r.app.soltarConfete(30);
    assert.equal(r.id("confete").childElementCount > 0, tem);
  }
});

test("sem a tela de verdade (ou num navegador antigo), o app carrega do mesmo jeito", () => {
  assert.equal(carregarApp({ extras: { navigator: ANDROID } }).rodar("window.yamCarregado"), true);
});
