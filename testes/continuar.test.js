// Partidas pela metade: guardam a sala de onde eram e dá para continuar depois.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { carregarApp, tabelaCompleta } = require("./carregar-app.js");

const metade = () => {
  const t = tabelaCompleta();
  for (const k of Object.keys(t)) if (Number(k.split("-")[1]) >= 2) delete t[k]; // só duas colunas
  return t;
};

test("a partida em sala que vai pela metade para o histórico guarda o código da sala", () => {
  const { app, rodar } = carregarApp();
  rodar(`state = ${JSON.stringify(metade())}`);
  app.marcarSalaDaTabela("12345");
  app.salvarPartidaAtual();
  assert.equal(app.historico[0].codigoSala, "12345");
  assert.equal(app.partidaParaTerminar(), null, "é a tabela de agora: não aparece como pendente");
  app.comecarNovaPartida();
  assert.equal(app.salaDaTabela(), null, "a tabela nova não é de sala nenhuma");
  assert.equal(app.partidaParaTerminar().codigoSala, "12345");
});

test("terminada, a partida deixa de ter sala pendente", () => {
  const { app, rodar } = carregarApp();
  rodar(`state = ${JSON.stringify(metade())}`);
  app.marcarSalaDaTabela("12345");
  app.salvarPartidaAtual();
  rodar(`state = ${JSON.stringify(tabelaCompleta())}`);
  app.salvarPartidaAtual();
  assert.equal(app.historico.length, 1);
  assert.equal(app.historico[0].codigoSala, undefined);
});

test("continuar traz a tabela de volta e termina na mesma partida do histórico", async () => {
  const { app, rodar } = carregarApp();
  rodar(`state = ${JSON.stringify(metade())}`);
  app.salvarPartidaAtual();
  const id = app.historico[0].id;
  app.comecarNovaPartida();
  rodar("window.scrollTo = () => {}");
  await app.continuarPartida(id);
  assert.equal(app.casasMarcadas(), 26, "as casas voltaram (13 linhas x 2 colunas)");
  assert.equal(rodar("partidaSalvaId"), id);
  rodar(`state = ${JSON.stringify(tabelaCompleta())}`);
  app.salvarPartidaAtual();
  assert.equal(app.historico.length, 1, "não duplicou");
  assert.equal(app.historico[0].total, 4 * 407);
});

test("prazo da sala: em dias e, no último dia, em horas", () => {
  const { app } = carregarApp();
  const agora = Date.UTC(2026, 10, 24, 12);
  const hora = 60 * 60 * 1000, dia = 24 * hora;
  assert.equal(app.textoDoPrazo(agora + 3 * dia, agora), "faltam 3 dias");
  assert.equal(app.textoDoPrazo(agora + 2 * dia + 5 * hora, agora), "faltam 2 dias");
  assert.equal(app.textoDoPrazo(agora + dia + hora, agora), "falta 1 dia");
  assert.equal(app.textoDoPrazo(agora + 23 * hora + 59 * 60000, agora), "faltam 23 horas");
  assert.equal(app.textoDoPrazo(agora + hora + 1, agora), "falta 1 hora");
  assert.equal(app.textoDoPrazo(agora + 20 * 60000, agora), "falta menos de 1 hora");
  assert.equal(app.textoDoPrazo(agora - 1, agora), null, "já fechou");
  assert.equal(app.textoDoPrazo(undefined, agora), null);
});

// o id da partida é a hora (em ms): duas salvas no mesmo ms teriam o mesmo id
const proximoMs = () => { const t = Date.now(); while (Date.now() === t) { /* espera */ } };

test("dá para deixar várias partidas em pausa: todas aparecem, menos a tabela de agora", () => {
  const { app, rodar } = carregarApp();
  rodar(`state = ${JSON.stringify(metade())}`);
  app.marcarSalaDaTabela("11111");
  app.salvarPartidaAtual();
  app.comecarNovaPartida();
  proximoMs();
  rodar(`state = { "0-0": "3" }`);
  app.salvarPartidaAtual();
  assert.equal(app.partidasEmPausa().length, 1, "a tabela de agora não conta");
  app.comecarNovaPartida();
  const pausadas = app.partidasEmPausa();
  assert.equal(pausadas.length, 2);
  assert.ok(pausadas.some(p => p.codigoSala === "11111"), "a da sala continua em pausa");
  proximoMs();
  rodar(`state = ${JSON.stringify(tabelaCompleta())}`);
  app.salvarPartidaAtual();
  app.comecarNovaPartida();
  assert.equal(app.partidasEmPausa().length, 2, "terminada não fica em pausa");
});

test("pausa esquecida (mais de 30 dias, sem sala aberta) sai do início, mas fica no histórico", () => {
  const { app, rodar } = carregarApp();
  const dias = n => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();
  rodar(`historico = [
    { id: 1, data: "${dias(40)}", total: 3, valores: { "0-0": "3" } },
    { id: 2, data: "${dias(2)}", total: 3, valores: { "0-0": "3" } },
    { id: 3, data: "${dias(40)}", total: 3, valores: { "0-0": "3" }, codigoSala: "22222", jeitoSala: { prazo: Date.now() + 3600000 } }
  ]`);
  const ids = JSON.parse(JSON.stringify(app.partidasEmPausa().map(p => p.id).sort()));
  assert.deepEqual(ids, [2, 3], "a de 40 dias sai; a de sala ainda aberta fica");
  assert.equal(app.historico.length, 3, "nada sai do histórico sozinho");
});

test("sala que expirou: a partida em pausa fica no histórico, mas não dá para terminar", async () => {
  const { app, rodar } = carregarApp();
  const dias = n => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();
  const hora = 3600000;
  rodar(`historico = [
    { id: 1, data: "${dias(1)}", total: 3, valores: { "0-0": "3" }, codigoSala: "11111", jeitoSala: { prazo: ${Date.now() - hora} } },
    { id: 2, data: "${dias(1)}", total: 3, valores: { "0-0": "3" }, codigoSala: "22222", jeitoSala: { prazo: ${Date.now() + hora} } },
    { id: 3, data: "${dias(4)}", total: 3, valores: { "0-0": "3" }, codigoSala: "33333" },
    { id: 4, data: "${dias(1)}", total: 3, valores: { "0-0": "3" }, codigoSala: "44444" },
    { id: 5, data: "${dias(1)}", total: 3, valores: { "0-0": "3" }, codigoSala: "55555", salaExpirou: true },
    { id: 6, data: "${dias(4)}", total: 3, valores: { "0-0": "3" } }
  ]`);
  const expirou = id => app.salaExpirou(app.historico.find(p => p.id === id));
  assert.equal(expirou(1), true, "passou do prazo");
  assert.equal(expirou(2), false, "ainda no prazo");
  assert.equal(expirou(3), true, "sem o prazo guardado, mais de 3 dias");
  assert.equal(expirou(4), false, "sem o prazo guardado, menos de 3 dias");
  assert.equal(expirou(5), true, "a sala não existia mais quando tentou voltar");
  assert.equal(expirou(6), false, "sozinho, sem sala: dá para terminar");
  const pausadas = JSON.parse(JSON.stringify(app.partidasEmPausa().map(p => p.id).sort()));
  assert.deepEqual(pausadas, [2, 4, 6], "as que expiraram não chamam no início");
  assert.equal(app.partidaParaTerminar().id, 2);

  rodar("window.scrollTo = () => {}");
  await app.continuarPartida(1);
  assert.equal(app.casasMarcadas(), 0, "não volta para a tabela");
  assert.notEqual(rodar("partidaSalvaId"), 1);
  await app.continuarPartida(6);
  assert.equal(app.casasMarcadas(), 1, "a de sozinho continua normalmente");
});

test("a tabela de agora é de uma sala que expirou: vai para o histórico e não dá para marcar", () => {
  const { app, rodar } = carregarApp();
  rodar(`state = ${JSON.stringify(metade())}`);
  app.marcarSalaDaTabela("12345", { modo: "vez", soDados: false, prazo: Date.now() + 60000 });
  app.salvarPartidaAtual();
  assert.equal(app.podeJogarAgora(), true, "no prazo: joga");
  assert.equal(app.casasMarcadas(), 26);

  app.marcarSalaDaTabela("12345", { modo: "vez", soDados: false, prazo: Date.now() - 1 });
  assert.equal(app.podeJogarAgora(), false, "passou do prazo: não marca");
  assert.equal(app.casasMarcadas(), 0, "a tabela da sala saiu da tela");
  assert.equal(app.salaDaTabela(), null);
  assert.equal(app.historico.length, 1, "e está no histórico (sem duplicar)");
  assert.equal(app.historico[0].salaExpirou, true);
  assert.equal(app.historico[0].codigoSala, "12345");
  assert.equal(app.podeJogarAgora(), true, "a tabela nova joga normalmente");
});

test("sala que não existe mais ao voltar: as partidas dela ficam marcadas como expiradas", () => {
  const { app, rodar } = carregarApp();
  rodar(`state = ${JSON.stringify(metade())}`);
  app.marcarSalaDaTabela("12345");
  app.salvarPartidaAtual();
  app.marcarSalaExpirada("12345");
  assert.equal(app.casasMarcadas(), 0, "a tabela de agora (dessa sala) foi para o histórico");
  assert.equal(app.historico[0].salaExpirou, true);
  assert.equal(app.partidasEmPausa().length, 0);
});
