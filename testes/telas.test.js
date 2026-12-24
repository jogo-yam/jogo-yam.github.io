// O que aparece nas telas: textos no singular e no plural, nomes compridos, o
// pódio, as imagens de compartilhar, o gráfico e a foto.
process.env.TZ = "America/Sao_Paulo";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { igual, tabelaCompleta } = require("./carregar-app.js");
const { abrirApp } = require("./tela-minima.js");

const CHEIA = 4 * 407; // o total da tabelaCompleta()
const historico = lista => ({ "yam-historico": JSON.stringify(lista) });
const partida = (id, valores, mudar = {}) => ({ id, data: "2026-12-20T20:00:00.000Z", total: 0, valores, ...mudar });

// ---------- textos ----------

test("nomes compridos: na barra da vez vai um pedaço que faz sentido, e inteiro se dois ficariam iguais", () => {
  const { app } = abrirApp();
  assert.equal(app.nomeCurto("Ana"), "Ana");
  assert.equal(app.nomeCurto("Maria Eduarda Silva"), "Maria Eduarda");
  assert.equal(app.nomeCurto("Chico do Beco de Cima"), "Chico do Beco", "não termina em \"de\"");
  assert.equal(app.nomeCurto("Guilhermina Albuquer"), "Guilhermina");
  assert.equal(app.nomeCurto("Guilhermina Albuquer", ["Guilhermina Albuquer", "Ana"]), "Guilhermina");
  assert.equal(app.nomeCurto("Guilhermina Albuquer", ["Guilhermina Souza"]), "Guilhermina Albuquer");
  assert.equal(app.textoDaJogada("Ana", "2-0", 9), "Ana marcou 9 no 3 na descida (↓)");
  assert.equal(app.textoDaJogada("Ana", "2-0", 9, true), "Ana marcou 9 no 3 na ↓");
  assert.equal(app.textoDaJogada("Ana", "9-1", 0, true), "Ana riscou o Q na ↑");
});

test("textos da sala: um ou vários vencedores", () => {
  const { app } = abrirApp();
  assert.equal(app.tituloDoPodio(["Ana"]), "Ana venceu!");
  assert.equal(app.tituloDoPodio(["Ana", "Bia", "Caio"]), "Empate: Ana, Bia e Caio!");
  const sala = (posicao, vencedores) => app.textoDaSala({ posicao, vencedores, meuNome: "Eva", jogadores: 4 });
  assert.equal(sala(3, ["Ana", "Bia"]), "Ana e Bia venceram · você ficou em 3º");
  assert.equal(sala(2, ["Ana"]), "Ana venceu · você ficou em 2º");
  assert.equal(sala(1, ["Eva"]), "Você venceu (sala de 4)");
  assert.equal(sala(1, ["Ana", "Bia", "Caio", "Eva"]), "Empate em 1º com Ana, Bia e Caio");
});

test("estatísticas de uma partida só: tudo no singular", () => {
  const r = abrirApp({ armazenado: historico([partida(1, tabelaCompleta({ "15-0": "0", "15-1": "0", "15-2": "0" })), partida(2, { "9-2": "44" })]) });
  r.app.abrirEstatisticas();
  const texto = r.id("estatisticas").textContent;
  assert.match(texto, /Considerando a única partida completa \(1 incompleta não entra\)/);
  assert.match(texto, /1 YAM feitoem 1 de 1 partida/);
  assert.match(texto, /^1partida\d+média/);
  assert.doesNotMatch(texto, /as 1 |1 YAMs|1 ?partidas/);
});

test("importar: backup vazio, com uma partida que já está aqui, e com várias", async () => {
  const r = abrirApp({ armazenado: historico([partida(1, tabelaCompleta()), partida(2, { "9-2": "44" })]) });
  const importar = async lista => {
    r.rodar("perguntas.length = 0");
    const texto = JSON.stringify({ historico: lista });
    await r.app.importarHistorico({ files: [{ text: async () => texto }], value: "x" });
    return r.rodar("perguntas.map(p => p.texto)");
  };
  igual(await importar([]), ["O backup não tem nenhuma partida."]);
  igual(await importar([partida(1, tabelaCompleta())]), ["A única partida desse backup já está neste aparelho."]);
  igual(await importar([partida(1, tabelaCompleta()), partida(2, { "9-2": "44" })]), ["Todas as 2 partidas desse backup já estão neste aparelho."]);
  const [pergunta, pronto] = await importar([partida(3, tabelaCompleta())]);
  assert.match(pergunta, /^1 partida do backup entra no histórico/);
  assert.equal(pronto, "1 partida importada.");
});

test("tela inicial: a partida em pausa diz a data uma vez só, e quantas casas faltam", () => {
  const r = abrirApp({ armazenado: historico([partida(1, { "9-2": "44", "0-0": "2" })]) });
  r.app.mostrarTela("tela-inicio");
  assert.equal(r.id("inicio-terminar").hidden, false);
  assert.equal(r.id("inicio-terminar-titulo").textContent, "Continuar a partida de 20/12, 17:00");
  assert.equal(r.id("inicio-terminar-sub").textContent, "2 de 52 casas");
});

// ---------- pódio e imagens ----------

const jogador = (nome, total, posicao, mudar = {}) => ({ nome, total, posicao, ...mudar });

test("pódio: só os degraus de quem existe (com dois, fica no meio), e a lista diz quem parou e como", () => {
  const r = abrirApp();
  const degraus = p => {
    r.rodar("globalThis.desenhar = p => desenharPodio(p, j => () => {})");
    r.rodar("desenhar")(p);
    return [...r.id("podio-degraus").children].map(c => `${c.querySelector(".bloco-degrau").textContent} ${c.querySelector(".podio-nome").textContent}`);
  };
  const [ana, bia, caio, eva] = [jogador("Ana", 900, 1), jogador("Bia", 800, 2), jogador("Caio", 700, 3), jogador("Eva", 600, 4, { eu: true })];
  igual(degraus({ titulo: "Ana venceu!", terminaram: [ana, bia], naoTerminaram: [] }), ["2º Bia", "1º Ana"]);
  assert.equal(r.id("podio-degraus").style["--degraus"], 2);
  assert.equal(r.id("podio-lista").hidden, true);
  igual(degraus({ titulo: "Ana venceu!", terminaram: [ana], naoTerminaram: [{ nome: "Bia", desistiu: true }, { nome: "Caio", recusou: true }, { nome: "Eva" }] }), ["1º Ana"]);
  igual([...r.id("podio-lista").children].map(li => li.querySelector(".pts").textContent), ["desistiu", "recusou", "não terminou"]);
  igual(degraus({ titulo: "Ana venceu!", terminaram: [ana, bia, caio, eva], naoTerminaram: [] }), ["2º Bia", "1º Ana", "3º Caio"]);
  igual([".pos", ".nome", ".pts"].map(c => r.id("podio-lista").children[0].querySelector(c).textContent), ["4º", "Eva (você)", "600 pts"]);
  igual(degraus({ titulo: "Partida encerrada", terminaram: [], naoTerminaram: [{ nome: "Ana" }] }), []);
  assert.equal(r.id("podio-degraus").hidden, true);
});

test("imagem do pódio: nome que não cabe vai em duas linhas, cortando entre as palavras", () => {
  const { app } = abrirApp();
  const ctx = { measureText: t => ({ width: t.length * 10 }) };
  igual(app.emDuasLinhas(ctx, "Zé Carlos", 120), ["Zé Carlos"]);
  igual(app.emDuasLinhas(ctx, "Zé Carlos da Padaria", 120), ["Zé Carlos", "da Padaria"]);
  igual(app.emDuasLinhas(ctx, "Guilhermina Albuquer", 120), ["Guilhermina", "Albuquer"]);
  igual(app.emDuasLinhas(ctx, "Bartholomeuzinho", 120), ["Bartholomeu…"]);
});

test("compartilhar: a imagem de uma partida pela metade diz isso, e o recorde é só entre as terminadas", async () => {
  const r = abrirApp({ armazenado: historico([
    partida(1, tabelaCompleta()), partida(2, tabelaCompleta({ "15-0": "0" })), partida(3, { "15-2": "80" })
  ]) });
  r.rodar(`globalThis.imagens = []; gerarImagemResultado = async (valores, total, data, selo, nome, pelaMetade) => { imagens.push([total, selo, pelaMetade]); };
    compartilharImagem = async () => {};`);
  for (const id of [1, 2, 3]) {
    r.app.abrirPartida(id);
    await r.app.compartilharPartidaAberta();
  }
  igual(r.rodar("imagens"), [[CHEIA, "Meu recorde!", false], [CHEIA - 80, "", false], [80, "", true]]);
});

// ---------- gráfico ----------

test("gráfico: com muitas partidas, só a linha; tocando, aparece a mais perto do dedo", () => {
  const r = abrirApp();
  const lista = n => Array.from({ length: n }, (_, i) => ({ total: 500 + i * 10, data: `2026-10-${String(1 + (i % 28)).padStart(2, "0")}T15:00:00.000Z` }));
  const bolinhas = g => [...g.querySelectorAll("circle.ponto")].length - 1; // (menos a da partida escolhida)
  assert.equal(bolinhas(r.app.graficoEvolucao(lista(10))), 9, "a do recorde é uma ficha");
  const grafico = r.app.graficoEvolucao(lista(41));
  assert.equal(bolinhas(grafico), 0);
  assert.match(grafico.textContent, /média 700$/);

  const svg = grafico.querySelector("svg"), dica = grafico.querySelector(".dica-grafico");
  svg.getBoundingClientRect = () => ({ left: 0, width: 340 }); // (a largura do desenho)
  assert.equal(dica.hidden, true);
  svg.avisar("pointerdown", { clientX: 38 }); // na primeira
  assert.equal(dica.hidden, false);
  assert.match(dica.textContent, /^01\/10\/2026 · 500 pts$/);
  svg.avisar("pointermove", { clientX: 38 + (288 / 40) * 20 + 2 }); // perto da 21ª
  assert.match(dica.textContent, /· 700 pts$/);
  svg.avisar("pointermove", { clientX: 900 });
  assert.match(dica.textContent, /· 900 pts$/, "passou do fim: a última");
  svg.avisar("pointerleave", { pointerType: "mouse" });
  assert.equal(dica.hidden, true);
});

// ---------- foto ----------

test("remover a foto pergunta antes", async () => {
  const r = abrirApp({ armazenado: { "yam-foto": JSON.stringify({ img: "data:image/jpeg;base64,AAAA", em: 1 }) } });
  assert.ok(r.rodar("minhaFotoGuardada().img"), "tem foto");
  r.rodar("resposta = false");
  await r.app.removerFoto();
  assert.match(r.rodar("perguntas[0].titulo"), /^Remover a sua foto\?$/);
  assert.ok(r.rodar("minhaFotoGuardada().img"), "Cancelar: continua");
  r.rodar("resposta = true");
  await r.app.removerFoto();
  assert.equal(r.rodar("minhaFotoGuardada().img"), "");
});
