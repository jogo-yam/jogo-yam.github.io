// Digitar na tabela, e o que depende dela: recorde, histórico e guardar no aparelho.
process.env.TZ = "America/Sao_Paulo"; // (aqui, às 21h30, em Londres já é o dia seguinte)
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { igual, tabelaCompleta } = require("./carregar-app.js");
const { abrirApp } = require("./tela-minima.js");

const CHEIA = 4 * 407; // o total da tabelaCompleta()

const guardado = r => JSON.parse(r.armazenado.get("yam") || "{}");
const historico = lista => ({ "yam-historico": JSON.stringify(lista) });
const partida = (id, valores, mudar = {}) => ({ id, data: "2026-12-20T20:00:00.000Z", total: 0, valores, ...mudar });
const FAMILIA = `window.familia = { ativa: () => false, revelada: () => false, sincronizar() {}, mesaMudou() {}, historicoMudou() {},
  podeJogar: () => true, podeDesfazer: () => true, desenharDesafiosParaJogar() {}, atualizarDesafiosDoHistorico() {},
  resultados: [], resultadoDoDesafio(...a) { this.resultados.push(a); } };`;

// ---------- digitar ----------

test("digitar: um número pela metade não entra na tabela (nem se o app fechar ali)", () => {
  const r = abrirApp();
  r.casa("9-2").digitar("3"); // a caminho do 36 na Quadra
  igual(r.rodar("state"), {});
  igual(guardado(r), {}, "nada guardado");
  assert.equal(r.total(), "0");
  r.casa("9-2").digitar("36");
  igual(guardado(r), { "9-2": "36" });
  assert.equal(r.total(), "36");
  igual(r.rodar("jogadas"), [{ key: "9-2", antes: "" }], "uma jogada só para o Desfazer");
});

test("digitar: partida nova com um número pela metade na tabela — ele não vai para ela, nem vira um aviso de erro", () => {
  const r = abrirApp({ armazenado: { yam: JSON.stringify({ "0-0": "3" }) } });
  r.casa("9-2").digitar("3");
  assert.ok(r.document.activeElement === r.casa("9-2"), "o teclado está aberto");
  r.app.comecarNovaPartida();
  igual(r.rodar("state"), {});
  assert.equal(r.casa("9-2").value, "");
  assert.equal(r.id("legenda").classList.contains("erro") && !r.id("legenda").hidden, false, r.aviso());
});

test("digitar: saiu da casa com o número pela metade, ela volta ao que era", () => {
  const r = abrirApp();
  r.casa("9-2").digitar("3");
  r.casa("9-2").blur();
  assert.equal(r.casa("9-2").value, "");
  igual(r.rodar("state"), {});
  assert.equal(r.rodar("jogadas.length"), 0);
});

test("digitar: um valor impossível por cima não apaga o que estava certo", () => {
  const r = abrirApp({ armazenado: { yam: JSON.stringify({ "9-2": "44", "10-2": "0" }) } });
  r.casa("9-2").digitar("45");
  assert.equal(r.casa("9-2").value, "44");
  assert.equal(guardado(r)["9-2"], "44");
  assert.equal(r.total(), "44");
  assert.equal(r.rodar("jogadas.length"), 0, "nada para desfazer");
  assert.match(r.aviso(), /A casa continua com 44\.$/);
  r.casa("10-2").digitar("99");
  assert.equal(r.casa("10-2").value, "—");
  assert.match(r.aviso(), /A casa continua riscada\.$/);
  r.casa("11-2").digitar("77");
  assert.equal(r.casa("11-2").value, "");
  assert.doesNotMatch(r.aviso(), /continua/, "a casa estava vazia: nada a dizer");
});

test("digitar: trocar, riscar e apagar continuam valendo, com o Desfazer", () => {
  const r = abrirApp({ armazenado: { yam: JSON.stringify({ "9-2": "44" }) } });
  r.casa("9-2").digitar("36");
  assert.equal(guardado(r)["9-2"], "36");
  r.casa("9-2").digitar("0");
  assert.equal(r.casa("9-2").value, "—");
  r.casa("9-2").apagar();
  assert.equal(guardado(r)["9-2"], "0", "apagou o texto, mas ainda está na casa");
  r.casa("9-2").blur();
  assert.equal(guardado(r)["9-2"], "");
  igual(r.rodar("jogadas.map(j => j.antes)"), ["44", "36", "0"]);
  r.app.desfazer();
  assert.equal(guardado(r)["9-2"], "0");
});

test("digitar: se o navegador não avisar que o texto mudou, sair da casa confirma do mesmo jeito", () => {
  const r = abrirApp();
  r.casa("9-2").semChange = true;
  r.casa("9-2").digitar("36");
  igual(guardado(r), { "9-2": "36" });
  igual(r.rodar("jogadas"), [{ key: "9-2", antes: "" }]);
});

test("aparelho sem espaço: o número entra, o total soma e o app avisa uma vez", () => {
  const r = abrirApp();
  r.rodar(`localStorage.setItem = () => { throw new Error("QuotaExceededError"); };
    globalThis.avisos = []; const original = mostrarLegenda; mostrarLegenda = (l, ...a) => { avisos.push(l[0]); original(l, ...a); };`);
  r.casa("9-2").digitar("36");
  r.casa("10-2").digitar("49");
  assert.equal(r.total(), "85");
  igual(r.rodar("avisos"), ["Não deu para guardar"]);
  r.rodar("avisouSemEspaco = 0"); // um minuto depois
  r.casa("11-2").digitar("50");
  igual(r.rodar("avisos"), ["Não deu para guardar", "Não deu para guardar"]);
  assert.equal(r.total(), "135");
});

// ---------- recorde e histórico ----------

const terminar = r => { // marca a última casa que falta
  r.rodar(`state = ${JSON.stringify(tabelaCompleta({ "9-2": "" }))}; buildTable();`);
  r.casa("9-2").digitar("40");
};

test("recorde: partida em pausa não conta (a primeira terminada é a primeira)", () => {
  const r = abrirApp({ armazenado: historico([partida(1, { "9-2": "44", "15-2": "80" })]) });
  terminar(r);
  assert.match(r.id("fim-recorde").textContent, /^Sua primeira partida terminada!$/);
  // com uma terminada pior, aí sim é recorde
  const r2 = abrirApp({ armazenado: historico([partida(1, { "15-2": "80" }), partida(2, tabelaCompleta({ "15-0": "0" }))]) });
  terminar(r2);
  assert.match(r2.id("fim-recorde").textContent, new RegExp(`^Novo recorde! \\(o anterior era ${CHEIA - 80}\\)$`));
});

test("histórico: partidas, recorde e média só das terminadas, como nas Estatísticas", () => {
  const r = abrirApp({ armazenado: historico([
    partida(1, tabelaCompleta()), partida(2, tabelaCompleta({ "15-0": "0" })), partida(3, { "15-2": "80" })
  ]) });
  r.app.abrirHistorico();
  assert.equal(r.id("resumo-historico").hidden, false);
  assert.equal(r.id("qtd-partidas").textContent, "2");
  assert.equal(r.id("recorde").textContent, String(CHEIA));
  assert.equal(r.id("media").textContent, String(CHEIA - 40));

  const soPausada = abrirApp({ armazenado: historico([partida(3, { "15-2": "80" })]) });
  soPausada.app.abrirHistorico();
  assert.equal(soPausada.id("resumo-historico").hidden, true, "nenhuma terminada: sem resumo");
  assert.doesNotMatch(soPausada.id("lista-historico").textContent, /seu recorde/);
});

test("excluir uma partida em pausa que está na tabela tira ela da tabela também", async () => {
  const valores = { "9-2": "44" };
  const armazenado = { ...historico([partida(7, valores)]), yam: JSON.stringify(valores), "yam-partida-salva": "7" };
  const r = abrirApp({ armazenado });
  r.rodar(FAMILIA);
  r.app.abrirPartida(7);
  await r.app.excluirPartida();
  assert.match(r.rodar("perguntas[0].texto"), /sai do histórico e da tabela/);
  assert.equal(r.rodar("historico.length"), 0);
  igual(guardado(r), {});
  assert.equal(r.total(), "0");

  // a de uma sala em que a pessoa está agora não sai: os outros estão jogando com ela
  const s = abrirApp({ armazenado });
  s.rodar(`${FAMILIA} familia.ativa = () => true;`);
  s.app.abrirPartida(7);
  await s.app.excluirPartida();
  assert.match(s.rodar("perguntas[0].texto"), /saia da sala antes/);
  assert.equal(s.rodar("historico.length"), 1);
  igual(guardado(s), valores);

  // e outra em pausa não mexe na tabela de agora
  const o = abrirApp({ armazenado: { ...historico([partida(7, valores), partida(8, { "15-2": "80" })]), yam: JSON.stringify(valores), "yam-partida-salva": "7" } });
  o.rodar(FAMILIA);
  o.app.abrirPartida(8);
  await o.app.excluirPartida();
  assert.doesNotMatch(o.rodar("perguntas[0].texto"), /da tabela/);
  igual(guardado(o), valores);
});

test("continuar outra partida no meio de um desafio avisa e encerra o desafio", async () => {
  const pausada = partida(1, { "0-0": "2" });
  const desafio = `marcarDesafioDaTabela({ codigo: "abcdefgh", semente: 7, contra: ["Bia"], dados: 2 });`;
  const r = abrirApp({ armazenado: historico([pausada]) });
  r.rodar(`${FAMILIA} ${desafio} state = { "15-2": "80" }; buildTable();`);
  await r.app.continuarPartida(1);
  assert.match(r.rodar("perguntas[0].texto"), /desafio de agora fica como desistência/);
  igual(r.rodar("state"), { "0-0": "2" });
  assert.equal(r.rodar("desafioDaTabela()"), null, "a partida que voltou não usa os dados do desafio");
  igual(r.rodar("familia.resultados"), [["abcdefgh", 80, true]]);

  // aberto e sem nada marcado, também é desistir: pergunta antes, e "Cancelar" não muda nada
  const v = abrirApp({ armazenado: historico([pausada]) });
  v.rodar(`${FAMILIA} ${desafio} resposta = false;`);
  await v.app.continuarPartida(1);
  assert.equal(v.rodar("perguntas.length"), 1);
  assert.equal(v.rodar("desafioDaTabela().codigo"), "abcdefgh");
  assert.equal(v.app.situacaoDoJogo(), "andamento");
  v.app.atualizarInicio();
  assert.equal(v.id("inicio-jogar-titulo").textContent, "Continuar o desafio");
  assert.equal(v.id("inicio-outra").hidden, false, "dá para começar outra");
});

test("arquivos: o dia no nome é o daqui, não o de Londres", async () => {
  const nomes = [];
  const navigator = { canShare: () => true, share: async ({ files }) => { nomes.push(files[0].name); } };
  const r = abrirApp({ navigator });
  await r.app.compartilharImagem(new Blob(["x"]), "2026-12-24T21:30:00-03:00");
  assert.equal(nomes[0], "yam-2026-12-24.png");
  assert.equal(r.rodar(`diaDe("2027-01-01T02:59:00.000Z")`), "2026-12-31");
  await r.app.exportarHistorico();
  assert.equal(nomes[1], `yam-backup-${r.rodar("diaDe(new Date())")}.json`);
});
