// Em que pé está a tabela (o que o início oferece) e as regras anti-trapaça da sala.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { carregarApp, tabelaCompleta } = require("./carregar-app.js");

// sala de mentira: o que o familia.js responderia
const naSala = (rodar, { soDados = false, podeDesfazer = true } = {}) => rodar(`window.familia = {
  ativa: () => true, revelada: () => false, soDadosDoApp: () => ${soDados},
  podeDesfazer: () => ${podeDesfazer}, podeJogar: () => true, sincronizar() {}, mesaMudou() {}
}`);

test("situação da tabela: vazia, pela metade, terminada ou numa sala", () => {
  const { app, rodar } = carregarApp();
  rodar("state = {}");
  assert.equal(app.situacaoDoJogo(), "vazia");
  rodar(`state = { "0-0": "3" }`);
  assert.equal(app.situacaoDoJogo(), "andamento", "partida pela metade: o início oferece Começar outra");
  rodar(`state = ${JSON.stringify(tabelaCompleta())}`);
  assert.equal(app.situacaoDoJogo(), "terminada");
  naSala(rodar);
  assert.equal(app.situacaoDoJogo(), "sala");
});

test("início: Nova partida com a terminada começa outra; pela metade, Continuar abre como está", async () => {
  const { app, rodar } = carregarApp({ extras: { scrollTo() {} } });
  const cheia = JSON.stringify(tabelaCompleta());
  rodar(`state = ${cheia}`);
  rodar("salvarPartidaAtual()"); // o Fim de jogo já salvou
  rodar("jogarDoInicio()");
  assert.equal(app.situacaoDoJogo(), "vazia", "começou outra de verdade");
  assert.equal(rodar("historico.length"), 1, "a terminada continua no histórico, uma vez só");

  rodar(`state = { "0-0": "3" }`);
  rodar("jogarDoInicio()");
  assert.equal(app.situacaoDoJogo(), "andamento", "pela metade: só abre a tabela");

  // Começar outra partida: pergunta; Cancelar deixa como está, Começar põe em pausa e zera
  const perguntas = [];
  let resposta = false;
  rodar("this").__perguntar = async o => { perguntas.push(o.titulo); return resposta; };
  rodar("perguntar = o => globalThis.__perguntar(o)");
  await rodar("comecarOutraDoInicio()");
  assert.equal(app.situacaoDoJogo(), "andamento", "cancelou: a partida continua");
  resposta = true;
  await rodar("comecarOutraDoInicio()");
  assert.deepEqual([...perguntas], ["Começar outra partida?", "Começar outra partida?"]);
  assert.equal(app.situacaoDoJogo(), "vazia", "zerou para outra");
  assert.equal(rodar("historico.length"), 2, "a de antes ficou em pausa no histórico");

  // pódio da sala ainda aberto: Nova partida não zera a tabela da sala
  rodar(`state = ${cheia}`);
  rodar("window.familia = { ativa: () => true, revelada: () => true }");
  rodar("jogarDoInicio()");
  assert.equal(app.situacaoDoJogo(), "terminada", "a tabela da sala fica");
});

test("sala com só os dados do app: ninguém digita pontos", () => {
  const { app, rodar } = carregarApp();
  assert.equal(app.podeDigitarNaCasa(""), true, "fora de sala, digita normal");
  naSala(rodar, { soDados: true });
  assert.equal(app.podeDigitarNaCasa(""), false);
});

test("na sala, casa já marcada não muda", () => {
  const { app, rodar } = carregarApp();
  assert.equal(app.podeDigitarNaCasa("12"), true, "fora de sala dá para corrigir");
  naSala(rodar);
  assert.equal(app.podeDigitarNaCasa(""), true, "casa vazia: pode");
  assert.equal(app.podeDigitarNaCasa("12"), false, "casa marcada: não");
});

test("na sala, desfazer só a última jogada e antes de rolar de novo", () => {
  const { app, rodar } = carregarApp();
  naSala(rodar);
  rodar(`state = {}; mesa.jogada = 0; dadosParaNovaVez = false`);
  rodar("mesa.valores = [3, 3, 3, 5, 5]; mesa.jogada = 1");
  app.marcarCasa("10-2", 49);
  assert.equal(app.podeDesfazerNaSala(), true, "acabou de marcar");
  app.marcarCasa("2-2", 9); // outra casa (fora das regras da vez, só para o teste)
  app.desfazer();
  assert.equal(app.state["2-2"], undefined, "desfez a última");
  assert.equal(app.podeDesfazerNaSala(), false, "a de antes não dá mais");
  app.desfazer();
  assert.equal(app.state["10-2"], "49", "continua marcada");
});

test("sozinho, com os dados do app: desfazer só a jogada desta vez, sem voltar para as vezes que já passaram", () => {
  const { app, rodar } = carregarApp();
  rodar("state = {}; limparJogadas(); dadosParaNovaVez = false");
  // 1ª vez: full na D
  rodar("mesa.valores = [3, 3, 3, 5, 5]; mesa.jogada = 3");
  app.marcarCasa("10-2", 49);
  // 2ª vez: quadra na D
  app.novaVez();
  rodar("mesa.valores = [2, 2, 2, 2, 6]; mesa.jogada = 3");
  app.marcarCasa("9-2", 28);
  app.desfazer();
  assert.equal(app.state["9-2"], undefined, "a desta vez desfaz (errou a casa)");
  assert.equal(rodar("dadosParaNovaVez"), false, "os dados dela voltam, sem rolar de novo");
  app.desfazer();
  assert.equal(app.state["10-2"], "49", "a da vez que já passou continua marcada (senão daria para jogá-la de novo)");
  // marcou de novo e rolou a próxima vez: aí nem a última desfaz mais
  app.marcarCasa("9-2", 28);
  app.novaVez();
  app.desfazer();
  assert.equal(app.state["9-2"], "28", "depois de rolar de novo, não desfaz");
});

test("sozinho, com os dados de verdade (digitando): desfaz quantas quiser", () => {
  const { app, rodar } = carregarApp();
  rodar("state = {}; limparJogadas(); dadosParaNovaVez = false");
  rodar('registrarJogada("0-0", "", "3"); state["0-0"] = "3"');
  rodar('registrarJogada("1-0", "", "6"); state["1-0"] = "6"');
  app.desfazer();
  app.desfazer();
  assert.equal(app.state["1-0"], undefined);
  assert.equal(app.state["0-0"], undefined);
});

// Terminou um desafio (ou uma sala com mais gente, depois do pódio): o
// resultado já foi para os amigos e para o ranking. A tabela fica fechada:
// nem Desfazer, nem digitar por cima (senão daria para jogar de novo e subir
// no ranking com outro total).
const quaseCheia = () => { const t = tabelaCompleta(); delete t["15-3"]; return t; };

test("desafio terminado: a tabela fecha (nem Desfazer, nem digitar)", () => {
  const { app, rodar } = carregarApp({ extras: { scrollTo() {}, performance, requestAnimationFrame: f => setTimeout(f, 16) } });
  rodar(`state = ${JSON.stringify(quaseCheia())}; limparJogadas(); dadosParaNovaVez = false`);
  rodar(`marcarDesafioDaTabela({ codigo: "ABC123", semente: 7, contra: ["Bia"] })`);
  rodar("mesa.valores = [6, 6, 6, 6, 6]; mesa.jogada = 1");
  app.marcarCasa("15-3", 80); // a última casa: o desafio acaba aqui
  assert.equal(rodar("desafioDaTabela()"), null, "o desafio acabou");
  app.desfazer();
  assert.equal(app.state["15-3"], "80", "não desfaz: o resultado já foi");
  assert.equal(rodar('podeDigitarNaCasa("80")'), false, "nem digita por cima");
});

test("sala com mais gente: depois do pódio a tabela fecha; antes, vale a regra da sala", () => {
  const { app, rodar } = carregarApp({ extras: { scrollTo() {}, performance, requestAnimationFrame: f => setTimeout(f, 16) } });
  naSala(rodar);
  rodar("familia.aoTerminar = () => {}; familia.registrarResultado = () => {}");
  rodar(`state = ${JSON.stringify(quaseCheia())}; limparJogadas(); dadosParaNovaVez = false`);
  rodar("mesa.valores = [6, 6, 6, 6, 6]; mesa.jogada = 1");
  app.marcarCasa("15-3", 80);
  rodar("entradaDaPartidaAtual().emSala = 3");
  assert.equal(app.podeDesfazerNaSala(), true, "os outros ainda jogam: a última ainda desfaz (regra da sala)");
  rodar("familia.revelada = () => true");
  assert.equal(app.podeDesfazerNaSala(), false, "depois do pódio, não");
  assert.equal(rodar('podeDigitarNaCasa("80")'), false);
});

test("sozinho, a partida terminada ainda desfaz a última (não vale para o ranking)", () => {
  const { app, rodar } = carregarApp({ extras: { scrollTo() {}, performance, requestAnimationFrame: f => setTimeout(f, 16) } });
  rodar(`state = ${JSON.stringify(quaseCheia())}; limparJogadas(); dadosParaNovaVez = false`);
  rodar("mesa.valores = [6, 6, 6, 6, 6]; mesa.jogada = 1");
  app.marcarCasa("15-3", 80);
  app.desfazer();
  assert.equal(app.state["15-3"], undefined);
});
