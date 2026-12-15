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

test("sala em pausa (ou sem internet): fora dela, a tabela da sala continua com a regra da sala", () => {
  const { app, rodar } = carregarApp();
  // fora da sala: o familia.js diz que não está em nenhuma
  rodar(`window.familia = { ativa: () => false, revelada: () => false, soDadosDoApp: () => false, podeDesfazer: () => false, podeJogar: () => true, sincronizar() {}, mesaMudou() {} }`);
  rodar(`state = { "0-0": "3" }; limparJogadas(); dadosParaNovaVez = false`);
  rodar(`marcarSalaDaTabela("12345", { modo: "vez", soDados: true })`);
  assert.equal(rodar('podeDigitarNaCasa("")'), false, "sala só com os dados do app: não digita");
  rodar(`marcarSalaDaTabela("12345", { modo: "vez", soDados: false })`);
  assert.equal(rodar('podeDigitarNaCasa("")'), true, "sala com dados de verdade: digita na casa vazia");
  assert.equal(rodar('podeDigitarNaCasa("3")'), false, "casa marcada não muda");
  // Desfazer: só a última, antes de rolar de novo
  rodar('registrarJogada("1-0", "", "6"); state["1-0"] = "6"');
  rodar('registrarJogada("2-0", "", "9"); state["2-0"] = "9"');
  app.desfazer();
  app.desfazer();
  assert.equal(app.state["2-0"], undefined, "a última desfaz");
  assert.equal(app.state["1-0"], "6", "a de antes, não");
  // sem sala (largou ou desistiu): a tabela é sua, como sozinho
  rodar("marcarSalaDaTabela(null)");
  assert.equal(rodar('podeDigitarNaCasa("3")'), true);
});

test("backup: partidas que vêm de arquivo ficam no histórico, mas não valem para o ranking", async () => {
  const { rodar } = carregarApp();
  // um arquivo editado: uma partida "de sala", com uma casa impossível (30 na linha do 1)
  const forjada = { id: 1, data: "2026-12-01T10:00:00.000Z", total: 0, emSala: 3, valores: tabelaCompleta({ "0-0": "30" }) };
  rodar(`historico = []; abrirHistorico = () => {}; globalThis.__perguntar = async () => true; perguntar = o => globalThis.__perguntar(o);
    globalThis.__arquivo = { text: async () => ${JSON.stringify(JSON.stringify({ app: "yam", historico: [forjada] }))} }`);
  await rodar(`importarHistorico({ files: [globalThis.__arquivo], value: "" })`);
  assert.equal(rodar("historico.length"), 1, "entrou no histórico");
  assert.equal(rodar("historico[0].importada"), true);
  assert.equal(rodar("melhorPartida(historico)"), null, "não vale para o ranking");
  // a mesma partida jogada aqui (não importada) valeria
  rodar("delete historico[0].importada; historico[0].valores = " + JSON.stringify(tabelaCompleta()));
  assert.ok(rodar("melhorPartida(historico)"), "jogada de verdade numa sala vale");
});

test("dados de outra tabela não servem: sozinho, rolou; a tabela virou de uma sala; Marcar e Rolar começam do zero", () => {
  const { rodar } = carregarApp({ performance, requestAnimationFrame: f => setTimeout(f, 16) });
  rodar(`state = {}; limparJogadas(); dadosParaNovaVez = false; mesa.valores = [6, 6, 6, 6, 6]; mesa.jogada = 1; mesa.segurados = [false, false, false, false, false]; mesa.dona = ""; mesa.casas = 0`);
  assert.equal(rodar("mesaDeOutraTabela()"), false, "sozinho: os dados são dessa tabela");
  rodar(`marcarSalaDaTabela("12345", { modo: "vez", soDados: true })`);
  assert.equal(rodar("mesaDeOutraTabela()"), true, "a tabela agora é da sala");
  rodar("novaVez()");
  assert.equal(rodar("mesa.jogada"), 0);
  assert.equal(rodar("mesa.dona"), "sala:12345");
  // a vez pela metade da sala fica guardada ao trocar de tabela, e volta com ela
  rodar("mesa.valores = [1, 2, 3, 4, 5]; mesa.jogada = 2; mesa.casas = 0");
  rodar("marcarSalaDaTabela(null); novaVez()");
  assert.equal(rodar("mesa.jogada"), 0, "sozinho: do zero");
  rodar(`marcarSalaDaTabela("12345", { modo: "vez", soDados: true }); novaVez()`);
  assert.equal(rodar("JSON.stringify([mesa.jogada, mesa.valores])"), "[2,[1,2,3,4,5]]", "de volta à sala: a mesma vez");
  // com outra casa marcada, a vez guardada não serve
  rodar("mesa.jogada = 2; marcarSalaDaTabela(null); novaVez(); state = { '0-0': '3' }");
  rodar(`marcarSalaDaTabela("12345", { modo: "vez", soDados: true }); novaVez()`);
  assert.equal(rodar("mesa.jogada"), 0);
});

test("ranking do mês: vale a hora do servidor em que a partida terminou, não o relógio do aparelho", () => {
  const { rodar } = carregarApp();
  // o relógio do aparelho dizia 30 de novembro; a sala (o servidor), 3 de dezembro
  const p = { id: 1, data: "2026-11-30T12:00:00.000Z", total: 0, emSala: 2, valores: tabelaCompleta(), terminouEm: Date.parse("2026-12-03T12:00:00.000Z") };
  rodar(`historico = [${JSON.stringify(p)}]`);
  assert.equal(rodar('melhorPartidaDoMes(historico, "2026-11")'), null, "não é de novembro");
  assert.equal(rodar('melhorPartidaDoMes(historico, "2026-12").data'), "2026-12-03T12:00:00.000Z");
  // o desafio diz a hora (do servidor) em que o resultado chegou
  rodar(`historico.push({ id: 2, data: "2026-11-30T13:00:00.000Z", total: 0, valores: ${JSON.stringify(tabelaCompleta())}, desafio: { codigo: "abcdefgh", contra: ["Eva"] } })`);
  rodar(`salvarHistorico = () => {}; anotarQuandoTerminou(Date.parse("2026-12-04T10:00:00.000Z"), "abcdefgh")`);
  assert.equal(rodar("historico[1].terminouEm"), Date.parse("2026-12-04T10:00:00.000Z"));
  assert.equal(rodar('dataDaPartida(historico[1])'), "2026-12-04T10:00:00.000Z");
});

test("ranking: o desafio só entra quando todos jogaram (o total de quem jogou primeiro não aparece antes)", () => {
  const { rodar } = carregarApp();
  const desafio = (extra = {}) => ({ id: 1, data: "2026-12-20T10:00:00.000Z", total: 0, valores: tabelaCompleta(), desafio: { codigo: "abcdefgh", contra: ["Eva"], ...extra } });
  rodar(`historico = [${JSON.stringify(desafio())}]`);
  assert.equal(rodar("melhorPartida(historico)"), null, "Eva ainda não jogou: fora do ranking");
  assert.equal(rodar("partidaDisputada(historico[0])"), true, "mas continua sendo um desafio (a tabela fecha)");
  rodar(`historico = [${JSON.stringify(desafio({ fechado: true }))}]`);
  assert.ok(rodar("melhorPartida(historico)"), "todos jogaram: entra");
  rodar(`historico = [${JSON.stringify({ ...desafio(), data: "2026-12-01T10:00:00.000Z" })}]`);
  assert.ok(rodar("melhorPartida(historico)"), "os de antes desta regra continuam valendo");
});
