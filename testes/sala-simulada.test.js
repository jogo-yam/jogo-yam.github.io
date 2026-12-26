// A sala de ponta a ponta, com três celulares de mentira (app.js + familia.js de
// verdade) e um Firebase na memória: jogar na vez, desistir, pausar e voltar.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Banco, celular, assentar } = require("./sala-simulada.js");
const { telaMinima } = require("./tela-minima.js");

// Ana cria (com vez), Bia e Caio entram, Ana começa.
async function salaComTres(banco) {
  const ana = celular(banco, "uidAna", "Ana");
  const codigo = await ana.familia('criar("Ana", "vez", false)');
  const bia = celular(banco, "uidBia", "Bia");
  const caio = celular(banco, "uidCaio", "Caio");
  await bia.familia(`entrar("${codigo}", "Bia")`);
  await caio.familia(`entrar("${codigo}", "Caio")`);
  await assentar();
  await ana.familia("comecarPartida()");
  await assentar();
  return { codigo, ana, bia, caio };
}

const vezEm = c => c.familia("daVez()");

test("sala simulada: a vez anda na ordem de entrada", async () => {
  const banco = new Banco();
  const { ana, bia, caio } = await salaComTres(banco);
  assert.equal(vezEm(ana), "uidAna");
  ana.marcar("0-0", 3);
  await assentar();
  assert.equal(vezEm(bia), "uidBia", "depois de Ana, Bia");
  bia.marcar("0-0", 2);
  await assentar();
  assert.equal(vezEm(ana), "uidCaio", "depois de Bia, Caio");
  assert.equal(caio.familia("nomeDe(daVez())"), "Caio");
});

for (const regras of [true, false]) {
  test(`sala simulada: quem desiste e deixa um "fantasma" não trava a vez (${regras ? "com" : "sem"} a regra nova)`, async () => {
    const banco = new Banco({ regras });
    const { codigo, ana, bia, caio } = await salaComTres(banco);
    ana.marcar("0-0", 3);
    await assentar();
    // Caio desiste (Sair → Desistir → confirma)
    caio.responder("outro", true);
    assert.equal(await caio.familia("sairPerguntando()"), true);
    await assentar();
    assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidCaio`), null, "saiu da sala");
    // depois, o celular dele grava atrasado só o "app fechou"
    try { banco.gravar("uidCaio", { [`partidas/${codigo}/jogadores/uidCaio/aberto`]: false }); } catch { /* recusado */ }
    await assentar();
    const fantasma = banco.ler(`partidas/${codigo}/jogadores/uidCaio`);
    if (regras) assert.equal(fantasma, null, "a regra nova recusa jogador sem nome");
    else assert.deepEqual(fantasma, { aberto: false }, "sem a regra, o fantasma aparece no banco");
    // de todo jeito, ele não conta: a vez segue entre Ana e Bia
    assert.equal(ana.familia("jogadoresDe(partida).length"), 2);
    assert.equal(vezEm(ana), "uidBia");
    bia.marcar("0-0", 2);
    await assentar();
    assert.equal(vezEm(ana), "uidAna", "volta para Ana, não para o fantasma");
    assert.equal(ana.familia("nomeDe(daVez())"), "Ana");
  });
}

test("sala simulada: pausar zerando a tabela (novoJogo), voltar e chamar quem ainda está fora", async () => {
  const banco = new Banco();
  const { codigo, ana, bia, caio } = await salaComTres(banco);
  ana.marcar("0-0", 3);
  await assentar();
  bia.marcar("0-0", 2);
  await assentar();

  // Bia sai pelo novoJogo (pausa, e a tabela vai para o histórico e zera)
  bia.responder(true);
  await bia.rodar("novoJogo()");
  await assentar();
  assert.ok(bia.perguntas.includes("Sair da partida?"), "perguntou se é pausa ou desistência");
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidBia/fora`), true, "continua na sala, como fora");
  const pausada = bia.rodar(`historico.find(p => p.codigoSala === "${codigo}")`);
  assert.ok(pausada, "a tabela dela ficou em pausa no histórico, com a sala");
  assert.deepEqual([...pausada.jogadoresSala], ["Ana", "Caio"], "e com quem era a partida (menos ela)");
  assert.equal(bia.rodar(`textoComQuem(historico.find(p => p.codigoSala === "${codigo}"))`), "com Ana e Caio");
  assert.equal(bia.rodar("casasMarcadas()"), 0, "e a tabela zerou para outra partida");
  assert.equal(ana.familia("pausada()"), true, "para os outros, a partida está pausada");

  // Caio também pausa (pelo Sair de cima)
  caio.responder(true);
  await caio.familia("confirmarSair()");
  await assentar();

  // Bia volta: a tabela da sala volta e ela entra de novo
  await bia.rodar(`continuarPartida(${pausada.id})`);
  await bia.familia(`entrar("${codigo}", "Bia")`);
  await assentar();
  assert.equal(bia.rodar("casasMarcadas()"), 1, "a tabela da sala voltou como estava");
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidBia/fora`), null);
  const chamado = bia.enviados.find(e => e.url.endsWith("/pausa"));
  assert.ok(chamado, "pediu ao servidor para chamar quem ainda está fora");
  assert.equal(chamado.corpo.motivo, "voltou");
  assert.equal(ana.familia("pausada()"), true, "Caio ainda está fora");

  // Caio volta: a partida segue, na vez dele
  await caio.familia(`entrar("${codigo}", "Caio")`);
  await assentar();
  assert.equal(ana.familia("pausada()"), false);
  assert.equal(vezEm(ana), "uidCaio");
});

test("sala simulada: os dados de quem está jogando vão com a cor que a pessoa escolheu", async () => {
  const banco = new Banco();
  const { codigo, ana } = await salaComTres(banco);
  ana.rodar('escolherDados("roxo")');
  await assentar();
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidAna/corDados`), "roxo");
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidBia/corDados`), "marfim", "quem não escolheu: marfim");
});

test("sala simulada: quem teve a vez pulada com o app fechado fica sabendo ao voltar", async () => {
  const banco = new Banco();
  const { codigo, ana, bia } = await salaComTres(banco);
  ana.marcar("0-0", 3);
  await assentar();
  assert.equal(vezEm(ana), "uidBia");
  bia.fechar();
  await ana.familia('pularVez("uidBia", true)');
  await assentar();
  assert.equal(vezEm(ana), "uidCaio", "a vez passou para Caio");
  assert.ok(!bia.legendas.some(([titulo]) => titulo === "Sua vez foi pulada"), "com o app fechado, Bia não viu o aviso");
  // Bia abre o app de novo (mesmo celular, com o que estava guardado)
  const biaDeNovo = celular(banco, "uidBia", "Bia", { guardado: bia.armazenado });
  await assentar();
  const aviso = biaDeNovo.legendas.find(([titulo]) => titulo === "Sua vez foi pulada");
  assert.ok(aviso, "ao voltar, vê que a vez foi pulada");
  assert.match(aviso[1], /Enquanto você estava fora, Ana passou a sua vez\. Você joga essa vez no final da partida\./);
  // abrir de novo não repete o aviso
  biaDeNovo.fechar();
  const biaOutraVez = celular(banco, "uidBia", "Bia", { guardado: biaDeNovo.armazenado });
  await assentar();
  assert.ok(!biaOutraVez.legendas.some(([titulo]) => titulo === "Sua vez foi pulada"));
});

test("sala simulada: vez parada 5 min com a pessoa fora do app, quem criou é perguntado se pula", async () => {
  const banco = new Banco();
  const { codigo, ana, bia, caio } = await salaComTres(banco);
  ana.marcar("0-0", 3);
  await assentar();
  assert.equal(vezEm(ana), "uidBia");
  // Bia fecha o app (o Firebase grava aberto: false) e some
  banco.gravar("uidBia", { [`partidas/${codigo}/jogadores/uidBia/aberto`]: false });
  await assentar(700); // a conferência (a cada 30 s) já rodou: parada há pouco, não pergunta
  assert.ok(!ana.perguntas.includes("Pular a vez de Bia?"));
  // passam 5 min (os relógios dos timers andam rápido, mas a hora não: volta o começo da espera)
  ana.familia("vezParada.desde -= 5 * 60 * 1000");
  caio.familia("vezParada.desde -= 5 * 60 * 1000");
  await assentar(700); // Ana é perguntada (e responde Pular)
  assert.ok(!caio.perguntas.includes("Pular a vez de Bia?"), "só quem criou a sala pode pular");
  assert.equal(ana.perguntas.filter(t => t === "Pular a vez de Bia?").length, 1, "pergunta uma vez só");
  await assentar();
  assert.equal(vezEm(caio), "uidCaio", "a vez passou para Caio");
});

const { tabelaCompleta } = require("./carregar-app.js");
const completar = c => c.rodar(`state = ${JSON.stringify(tabelaCompleta())}; avisarSala();`);

test("sala simulada: pulo desfeito volta a vez; depois de alguém jogar, não dá mais", async () => {
  const banco = new Banco();
  const { codigo, ana, bia, caio } = await salaComTres(banco);
  ana.marcar("0-0", 3);
  await assentar();
  await ana.familia('pularVez("uidBia", true)');
  await assentar();
  assert.equal(vezEm(ana), "uidCaio");
  assert.equal(caio.familia("JSON.stringify(noFinal())"), '{"uidBia":1}', "Bia aparece com +1 no final");
  const aviso = ana.legendas.find(([t]) => t === "Você pulou a vez de Bia");
  assert.ok(aviso && aviso.acao && aviso.acao.texto === "Desfazer", "o aviso do pulo tem Desfazer");
  await aviso.acao.fazer();
  await assentar();
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidAna/pulos/uidBia`), 0);
  assert.equal(vezEm(caio), "uidBia", "a vez voltou para Bia");
  assert.equal(caio.familia("JSON.stringify(noFinal())"), "{}");

  // pula de novo, Caio joga, e aí o Desfazer não vale mais
  await ana.familia('pularVez("uidBia", true)');
  await assentar();
  const outro = ana.legendas.filter(([t]) => t === "Você pulou a vez de Bia").pop();
  caio.marcar("0-0", 1);
  await assentar();
  await outro.acao.fazer();
  await assentar();
  assert.ok(ana.perguntas.includes("Não dá mais para desfazer"));
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidAna/pulos/uidBia`), 1, "o pulo continua");
});

test("sala simulada: a regra nova recusa números estranhos na vez (casas negativas)", async () => {
  const banco = new Banco();
  const { codigo } = await salaComTres(banco);
  assert.throws(() => banco.gravar("uidBia", { [`partidas/${codigo}/jogadores/uidBia/casas`]: -100 }), /PERMISSION_DENIED/);
  assert.throws(() => banco.gravar("uidAna", { [`partidas/${codigo}/jogadores/uidAna/pulos/uidBia`]: 1.5 }), /PERMISSION_DENIED/);
  banco.gravar("uidBia", { [`partidas/${codigo}/jogadores/uidBia/casas`]: 3 }); // normal: aceita
});

test("sala simulada: seguir sem quem pausou e terminar com pódio", async () => {
  const banco = new Banco();
  const { codigo, ana, bia, caio } = await salaComTres(banco);
  ana.marcar("0-0", 3);
  await assentar();
  bia.responder(true); // Sair → Pausar
  await bia.familia("confirmarSair()");
  await assentar();
  assert.equal(ana.familia("pausada()"), true);
  await ana.familia("continuarSemQuemFalta()"); // Ana (criou) segue sem Bia
  await assentar();
  assert.equal(ana.familia("pausada()"), false, "a partida segue");
  assert.equal(vezEm(ana), "uidCaio", "a vez pula Bia");
  // Ana e Caio terminam: o pódio sai sem esperar Bia
  completar(ana);
  completar(caio);
  await assentar(250);
  assert.equal(banco.ler(`partidas/${codigo}/revelada`), true, "todos (menos quem foi dispensado) terminaram");
  assert.equal(ana.familia("podioMostrado"), true);
  // Bia tenta voltar: fica sabendo que seguiram sem ela
  await bia.familia(`voltarParaSala("${codigo}")`);
  assert.ok(bia.legendas.some(([t]) => t === "A partida continuou sem você"));
});

test("sala simulada: os dados ficam com a tabela — rolar sozinho não entra na sala; a vez pela metade volta igual", async () => {
  const banco = new Banco();
  const ana = celular(banco, "uidAna", "Ana");
  // sozinha, com a tabela vazia: rola (a 1ª jogada) e cria a sala
  ana.rodar("abrirDados(); rolarDados()");
  await assentar(800);
  assert.equal(ana.rodar("mesa.jogada"), 1);
  const codigo = await ana.familia('criar("Ana", "vez", true)');
  assert.equal(ana.rodar("mesa.jogada"), 0, "os dados de sozinha não entram na sala");
  const bia = celular(banco, "uidBia", "Bia");
  await bia.familia(`entrar("${codigo}", "Bia")`);
  await assentar();
  await ana.familia("comecarPartida()");
  await assentar();
  // na sala, a vez da Ana: as 3 jogadas
  ana.rodar("abrirDados(); rolarDados()");
  await assentar(800);
  for (let i = 0; i < 2; i++) { ana.rodar("rolarDados()"); await assentar(800); }
  const vez = ana.rodar("JSON.stringify([mesa.jogada, mesa.valores])");
  assert.equal(JSON.parse(vez)[0], 3);
  const naSala = banco.ler(`partidas/${codigo}/jogadores/uidAna/dadosDaVez`);
  assert.equal(JSON.stringify([naSala.jogada, Object.values(naSala.valores)]), vez, "a sala guarda os dados da vez");
  // pausa, joga outra sozinha (dados novos lá) e volta pelo código: a mesma vez
  ana.responder(true); // Sair → Pausar
  await ana.familia("confirmarSair()");
  await assentar();
  ana.rodar("comecarNovaPartida(); abrirDados(); rolarDados()");
  await assentar(800);
  assert.equal(ana.rodar("mesa.jogada"), 1, "sozinha: outra vez");
  await ana.familia(`entrar("${codigo}", "Ana")`);
  await assentar();
  assert.equal(ana.rodar("JSON.stringify([mesa.jogada, mesa.valores])"), vez, "de volta à sala: a mesma vez, sem rolar de novo");
  // em outro aparelho (com o nome de usuário): também a mesma vez
  comNomeDeUsuario(banco, ana);
  const tablet = celular(banco, "uidAnaTablet", "Ana");
  comNomeDeUsuario(banco, tablet);
  await tablet.familia(`entrar("${codigo}", "Ana")`);
  await assentar();
  assert.equal(tablet.rodar("JSON.stringify([mesa.jogada, mesa.valores])"), vez, "no tablet: a mesma vez");
});

test("sala simulada: desistir conta como derrota no você contra cada um (e ser dispensado depois de pausar também)", async () => {
  const banco = new Banco();
  const { codigo, ana, bia, caio } = await salaComTres(banco);
  ana.marcar("0-0", 3);
  await assentar();
  bia.marcar("0-0", 2);
  await assentar();
  caio.marcar("0-0", 1);
  await assentar();
  // Caio desiste
  caio.responder("outro", true);
  assert.equal(await caio.familia("sairPerguntando()"), true);
  await assentar();
  assert.equal(banco.ler(`partidas/${codigo}/desistiram/uidCaio/nome`), "Caio", "a sala fica sabendo");
  const doCaio = JSON.parse(caio.rodar("JSON.stringify(historico[0])"));
  assert.deepEqual(doCaio.salaDesistida.contra.map(j => j.nome).sort(), ["Ana", "Bia"]);
  assert.equal(doCaio.codigoSala, undefined, "a tabela fica dele, como sozinho");
  const caioContra = JSON.parse(caio.rodar("JSON.stringify(confrontos(historico))"));
  assert.deepEqual(caioContra.map(c => [c.nome, c.vitorias, c.derrotas, c.desistencias]).sort(), [["Ana", 0, 1, 1], ["Bia", 0, 1, 1]]);
  await assert.rejects(caio.familia(`entrar("${codigo}", "Caio")`), /desistiu desta partida/, "não volta");
  // Bia pausa e Ana segue sem ela
  ana.marcar("1-0", 6);
  await assentar();
  bia.responder(true); // Sair → Pausar
  await bia.familia("confirmarSair()");
  await assentar();
  await ana.familia("continuarSemQuemFalta()");
  await assentar();
  // Ana termina: no pódio, Bia e Caio desistiram
  ana.rodar(`state = ${JSON.stringify(tabelaCompleta())}; salvar(); verificarFimDeJogo(); avisarSala()`);
  await assentar(300);
  assert.equal(ana.familia("podioMostrado"), true);
  const podio = JSON.parse(ana.familia("JSON.stringify(resultadoSala.podio)"));
  assert.deepEqual(podio.naoTerminaram.map(j => [j.nome, !!j.desistiu]).sort(), [["Bia", true], ["Caio", true]]);
  const anaContra = JSON.parse(ana.rodar("JSON.stringify(confrontos(historico))"));
  assert.deepEqual(anaContra.map(c => [c.nome, c.vitorias, c.derrotas, c.comPontos]).sort(), [["Bia", 1, 0, 0], ["Caio", 1, 0, 0]],
    "Ana ganha de quem desistiu (sem pontos na média)");
  assert.equal(typeof ana.rodar("historico[0].terminouEm"), "number", "a hora em que terminou vem da sala (do servidor)");
  // Bia volta: seguiram sem ela, e conta como derrota para ela
  await bia.familia(`voltarParaSala("${codigo}")`);
  assert.ok(bia.legendas.some(([t]) => t === "A partida continuou sem você"));
  const biaContra = JSON.parse(bia.rodar("JSON.stringify(confrontos(historico))"));
  assert.deepEqual(biaContra.map(c => [c.nome, c.vitorias, c.derrotas]), [["Ana", 0, 1]]);
});

test("sala simulada: revanche depois do pódio (um chama, o outro entra)", async () => {
  const banco = new Banco();
  const { codigo, ana, bia, caio } = await salaComTres(banco);
  for (const c of [ana, bia, caio]) completar(c);
  await assentar(250);
  assert.equal(banco.ler(`partidas/${codigo}/revelada`), true);
  await ana.familia("jogarDeNovo()");
  await assentar();
  const nova = ana.familia("sessao && sessao.codigo");
  assert.ok(nova && nova !== codigo, "Ana criou outra sala");
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidAna/revanche`), nova, "e avisou na sala antiga");
  assert.equal(bia.familia("JSON.stringify(revancheDeOutro())"), JSON.stringify({ codigo: nova, nome: "Ana" }));
  await bia.familia("jogarDeNovo()");
  await assentar();
  assert.equal(bia.familia("sessao.codigo"), nova, "Bia entrou na revanche");
  assert.deepEqual(Object.keys(banco.ler(`partidas/${nova}/jogadores`)).sort(), ["uidAna", "uidBia"]);
  assert.equal(banco.ler(`partidas/${nova}/iniciada`), false, "a revanche começa na sala de espera");
  assert.equal(bia.rodar("casasMarcadas()"), 0, "com a tabela zerada");
});

// A pessoa com nome de usuário: o celular dela é o dono do nome (como ao registrar).
function comNomeDeUsuario(banco, c) {
  const chave = c.nome.toLowerCase();
  banco.gravar(c.uid, { [`usuarios/${chave}`]: { dono: c.uid, nome: c.nome } });
  c.rodar(`localStorage.setItem("yam-usuario", JSON.stringify({ nome: "${c.nome}", chave: "${chave}", codigo: "1234-5678" }))`);
}

test("sala simulada: Bia pausa no celular e continua a partida no tablet, no mesmo lugar", async () => {
  const banco = new Banco();
  const { codigo, ana, bia, caio } = await salaComTres(banco);
  comNomeDeUsuario(banco, bia);
  ana.marcar("0-0", 3);
  await assentar();
  bia.marcar("0-0", 2);
  await assentar();
  bia.responder(true); // Sair → Pausar
  await bia.familia("confirmarSair()");
  await assentar();
  const pausada = bia.rodar(`historico.find(p => p.codigoSala === "${codigo}")`);
  assert.equal(ana.familia("pausada()"), true);

  // o tablet: recuperou o nome com o código (vira o dono) e o histórico veio da nuvem
  const tablet = celular(banco, "uidBiaTablet", "Bia");
  tablet.rodar(`localStorage.setItem("yam-historico", ${JSON.stringify(bia.armazenado.get("yam-historico"))}); historico = ler("yam-historico", [])`);
  comNomeDeUsuario(banco, tablet);
  await tablet.rodar(`continuarPartida(${pausada.id})`);
  await tablet.familia(`entrar("${codigo}", "Bia")`);
  await assentar();

  assert.equal(banco.ler(`partidas/${codigo}/nomes/bia`), "uidBiaTablet", "o nome na sala passou para o tablet");
  assert.equal(ana.familia("jogadoresDe(partida).map(j => j.nome).sort().join()"), "Ana,Bia,Caio", "Bia aparece uma vez só");
  assert.equal(ana.familia("pausada()"), false, "Bia voltou: a partida segue");
  assert.equal(tablet.rodar("casasMarcadas()"), 1, "com a tabela dela");
  assert.equal(vezEm(ana), "uidCaio", "a vez continua de onde estava");
  caio.marcar("0-0", 1);
  await assentar();
  ana.marcar("1-0", 6);
  await assentar();
  assert.equal(vezEm(ana), "uidBiaTablet", "e chega em Bia, agora no tablet, na ordem de sempre");

  // o celular antigo não consegue mais entrar no lugar dela (o nome de usuário é do tablet)
  await assert.rejects(bia.familia(`entrar("${codigo}", "Bia")`), /Já tem alguém chamado "Bia"/);
});

test("sala simulada: continuando em outro aparelho sem pausar, o aparelho antigo sai sozinho", async () => {
  const banco = new Banco();
  const { codigo, ana, caio } = await salaComTres(banco);
  comNomeDeUsuario(banco, caio);
  const notebook = celular(banco, "uidCaioNote", "Caio");
  comNomeDeUsuario(banco, notebook);
  await notebook.familia(`entrar("${codigo}", "Caio")`);
  await assentar();
  assert.ok(caio.legendas.some(([t]) => t === "Partida continuada em outro aparelho"), "o celular antigo avisa");
  assert.equal(caio.familia("sessao"), null, "e sai da sala");
  assert.equal(ana.familia("jogadoresDe(partida).length"), 3);
  assert.equal(notebook.familia("sessao.codigo"), codigo);
});

test("sala simulada: quem criou continua no tablet e segue no comando (pular, seguir sem, encerrar)", async () => {
  const banco = new Banco();
  const { codigo, ana, bia, caio } = await salaComTres(banco);
  assert.equal(banco.ler(`abertas/${codigo}`), true, "a sala entrou na lista de salas abertas");
  ana.marcar("0-0", 3);
  await assentar();
  await ana.familia('pularVez("uidBia", true)'); // Bia joga essa vez no final
  await assentar();
  comNomeDeUsuario(banco, ana);
  const tablet = celular(banco, "uidAnaTablet", "Ana");
  comNomeDeUsuario(banco, tablet);
  await tablet.familia(`entrar("${codigo}", "Ana")`);
  await assentar();
  assert.equal(banco.ler(`partidas/${codigo}/criador`), "uidAnaTablet", "o tablet virou quem criou");
  assert.equal(ana.familia("sessao"), null, "o celular antigo saiu");
  // (no tablet a tabela começa vazia: a casa que Ana marcou no celular fica para o final)
  assert.equal(caio.familia("JSON.stringify(noFinal())"), '{"uidBia":1,"uidAnaTablet":1}', "o pulo da Bia continua valendo");
  assert.equal(vezEm(caio), "uidCaio");
  assert.equal(vezEm(tablet), "uidCaio");
  // no tablet, Ana pula a vez do Caio (só quem criou pode)
  await tablet.familia('pularVez("uidCaio", true)');
  await assentar();
  assert.equal(vezEm(bia), "uidAnaTablet", "a vez passou para Ana, no tablet");
  // alguém que não é a Ana não consegue virar quem criou
  const intruso = celular(banco, "uidX", "Xis");
  await assert.rejects(intruso.familia(`(async () => { await usuario(); await set(ref(db, "partidas/${codigo}/criador"), "uidX"); })()`));
  assert.equal(banco.ler(`partidas/${codigo}/criador`), "uidAnaTablet");
});

test("sala simulada: sala de antes da lista de abertas entra nela quando quem criou abre o app", async () => {
  const banco = new Banco();
  const { codigo, ana, bia } = await salaComTres(banco);
  banco.arvore.abertas = {}; // (como uma sala da versão 136)
  bia.fechar();
  ana.fechar();
  ana.armazenado.delete("yam-salas-na-lista"); // (a versão 136 não tinha essa marca)
  const biaDeNovo = celular(banco, "uidBia", "Bia", { guardado: bia.armazenado });
  await assentar(250);
  assert.equal(banco.ler(`abertas/${codigo}`), null, "quem só entrou não põe");
  const anaDeNovo = celular(banco, "uidAna", "Ana", { guardado: ana.armazenado });
  await assentar(250);
  assert.equal(banco.ler(`abertas/${codigo}`), true, "quem criou põe");
  assert.equal(await anaDeNovo.familia("porSalasAntigasNaLista()"), 0, "uma vez só");
  assert.ok(biaDeNovo);
});

test("sala simulada: quem criou abre o app com a vez parada há tempo (pela notificação) e é perguntado logo", async () => {
  const banco = new Banco();
  const { codigo, ana, bia } = await salaComTres(banco);
  ana.marcar("0-0", 3);
  await assentar();
  assert.equal(typeof banco.ler(`partidas/${codigo}/jogadores/uidAna/comecouEm`), "number", "e a hora em que começou");
  bia.fechar(); // Bia some sem pausar
  // (a partida começou há 13 min e Ana jogou há 12)
  banco.gravar("uidAna", { [`partidas/${codigo}/jogadores/uidAna/comecouEm`]: Date.now() - 13 * 60 * 1000 });
  banco.gravar("uidAna", { [`partidas/${codigo}/jogadores/uidAna/ultima/em`]: Date.now() - 12 * 60 * 1000 });
  await assentar();
  // Ana estava com o app fechado (não acompanhou a espera) e agora abre pelo aviso
  ana.familia("clearInterval(timerVezParada); timerVezParada = null; vezParada = { chave: null }");
  banco.gravar("uidBia", { [`partidas/${codigo}/jogadores/uidBia/aberto`]: false });
  const anaDeNovo = ana;
  await assentar(100);
  assert.ok(anaDeNovo.perguntas.includes("Pular a vez de Bia?"), "pergunta sem esperar mais 5 minutos");
  await assentar();
  assert.equal(anaDeNovo.familia("daVez()"), "uidCaio");
  assert.equal(typeof banco.ler(`partidas/${codigo}/jogadores/uidAna/pulouEm`), "number", "a hora do pulo fica no banco");
});

test("sala simulada: quem só entrou (não criou) também apaga a sala vencida ao abrir o app", async () => {
  const banco = new Banco();
  const dia = 24 * 60 * 60 * 1000;
  const { codigo, bia } = await salaComTres(banco);
  assert.ok(bia.familia("salasCriadas().some(s => s.codigo === " + JSON.stringify(codigo) + ")"), "Bia guardou a sala em que entrou");
  // passaram 4 dias: Ana (quem criou) nunca mais abriu; Bia abre o app
  bia.familia(`localStorage.setItem(CHAVE_CRIADAS, JSON.stringify([{ codigo: "${codigo}", em: ${Date.now() - 4 * dia} }]))`);
  bia.fechar();
  banco.gravar("uidAna", { [`partidas/${codigo}/criadaEm`]: Date.now() - 4 * dia }); // (a sala é de 4 dias atrás)
  const outra = await celular(banco, "uidX", "Xis").familia('criar("Xis", "livre", false)'); // sala nova, de outra pessoa
  const biaDeNovo = celular(banco, "uidBia", "Bia", { guardado: bia.armazenado });
  biaDeNovo.familia("guardarSessao(null)"); // (tinha saído da sala)
  biaDeNovo.armazenado.delete("yam-limpeza-salas"); // (a última limpeza dela foi há dias)
  await assentar(250); // a limpeza roda uns segundos depois de abrir
  assert.equal(banco.ler(`partidas/${codigo}`), null, "a sala vencida foi apagada");
  assert.equal(banco.ler(`abertas/${codigo}`), null, "e saiu da lista de salas abertas");
  assert.ok(banco.ler(`partidas/${outra}`), "a sala nova continua");
});

test("sala simulada: quantas rodadas faltam conta quem está mais atrasado", async () => {
  const banco = new Banco();
  const sozinho = celular(banco, "uidSo", "Sol");
  assert.equal(sozinho.rodar("rodadasQueFaltam()"), 52, "tabela vazia: 52 rodadas");
  sozinho.rodar('state["0-0"] = "3"; state["15-2"] = "0"');
  assert.equal(sozinho.rodar("rodadasQueFaltam()"), 50, "sozinho: as casas vazias (riscada conta como jogada)");
  assert.deepEqual([...sozinho.rodar("textoDasRodadas(1)")], ["falta só", "1 rodada"]);
  assert.equal(sozinho.rodar("textoDasRodadas(0)"), null, "acabou: some");

  const { ana, bia, caio } = await salaComTres(banco);
  assert.equal(ana.rodar("rodadasQueFaltam()"), 52);
  ana.marcar("0-0", 3);
  await assentar();
  assert.equal(ana.rodar("rodadasQueFaltam()"), 52, "Bia e Caio ainda não jogaram: a partida acaba quando eles acabarem");
  bia.marcar("0-0", 2);
  await assentar();
  caio.marcar("0-0", 1);
  await assentar();
  for (const c of [ana, bia, caio]) assert.equal(c.rodar("rodadasQueFaltam()"), 51, `rodada 2 para ${c.nome}`);
  ana.marcar("1-0", 4);
  await assentar();
  assert.equal(caio.rodar("rodadasQueFaltam()"), 51, "Ana adiantou, mas Caio ainda tem 51");
  assert.equal(ana.rodar("rodadasQueFaltam()"), 51, "para Ana também (ela espera os outros)");
});

// Nome de usuário com identidade (como quem já tem o app).
function comId(banco, c, id) {
  const chave = c.nome.toLowerCase();
  banco.gravar(c.uid, { [`usuarios/${chave}`]: { dono: c.uid, nome: c.nome, id }, [`identidades/${id}`]: { nome: c.nome, chave } });
  c.rodar(`localStorage.setItem("yam-usuario", JSON.stringify({ nome: "${c.nome}", chave: "${chave}", codigo: "1234-5678", id: "${id}" }))`);
}

// a pede, b aceita (pelo app de cada um)
async function ficarAmigos(a, idA, b, idB) {
  assert.equal(await a.familia(`pedirAmizade("${idB}", "${b.nome}")`), "pedido");
  await b.familia(`aceitarAmizade("${idA}")`);
}

test("sala simulada: convidar quem já tem o app (a pessoa toca em Entrar e cai na sala, sem digitar código)", async () => {
  const banco = new Banco();
  const comIdAqui = (c, id) => comId(banco, c, id);
  const ana = celular(banco, "uidAna", "Ana");
  comIdAqui(ana, "jana");
  const bia = celular(banco, "uidBia", "Bia");
  comIdAqui(bia, "jbia");
  const dani = celular(banco, "uidDani", "Dani");
  comIdAqui(dani, "jdani");
  const eva = celular(banco, "uidEva", "Eva");
  comIdAqui(eva, "jeva");
  const fabio = celular(banco, "uidFabio", "Fabio");
  comIdAqui(fabio, "jfabio"); // tem o app, mas não é amigo da Ana
  await ficarAmigos(ana, "jana", dani, "jdani");
  await ficarAmigos(eva, "jeva", ana, "jana");
  await ficarAmigos(ana, "jana", bia, "jbia");
  const codigo = await ana.familia('criar("Ana", "vez", false)');
  await bia.familia(`entrar("${codigo}", "Bia")`);
  await assentar();

  await ana.familia("abrirConvites()");
  assert.equal(ana.familia("JSON.stringify(pessoasParaConvidar.map(p => p.nome))"), '["Dani","Eva"]',
    "a lista: só os amigos, sem Ana (eu), sem Bia (já está na sala) e sem Fabio (não é amigo)");
  dani.familia("escutarConvites()");
  assert.equal(await ana.familia("convidar(pessoasParaConvidar[0])"), true);
  await assentar(300);
  assert.ok(dani.perguntas.includes("Ana está te convidando para jogar!"));
  assert.equal(dani.familia("sessao && sessao.codigo"), codigo, "Dani tocou em Entrar e está na sala");
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidDani/nome`), "Dani");
  assert.equal(banco.ler(`convites/jdani/${codigo}`), null, "o convite respondido sai do banco");
  assert.ok(ana.enviados.some(e => e.url.endsWith("/convite") && e.corpo.para === "jdani" && e.corpo.codigo === codigo),
    "pediu a notificação ao servidor de avisos");

  // Eva diz "Agora não": não entra, e o convite não volta a aparecer
  eva.responder(false);
  eva.rodar('document.getElementById("janela-pergunta").hidden = true'); // (a pergunta fechou)
  eva.familia("escutarConvites()");
  await ana.familia("convidar(pessoasParaConvidar[1])");
  await assentar(300);
  assert.equal(eva.perguntas.length, 1);
  assert.equal(eva.familia("sessao"), null, "Eva não entrou");
  assert.equal(eva.familia("convitesParaMostrar().length"), 0, "não pergunta de novo");
});

test("sala simulada: o resumo da barra e o aviso da vez saindo junto com a jogada", async () => {
  const banco = new Banco();
  const { codigo, ana, bia, caio } = await salaComTres(banco);
  assert.equal(ana.familia("textoDoStatus()"), "3 jogadores · um de cada vez", "sem \"0 terminaram\"");
  ana.rodar('jogadas.push({ key: "0-0", antes: "" })'); // como o app faz ao marcar (o resumo vem daqui)
  ana.marcar("0-0", 3);
  await assentar();
  const pedido = ana.enviados.find(e => e.url.endsWith("/vez"));
  assert.ok(pedido, "pediu o aviso do próximo");
  assert.equal(pedido.corpo.casas, 1, "com as casas de agora (o servidor não precisa esperar a gravação)");
  assert.equal(pedido.corpo.codigo, codigo);
  assert.equal(pedido.corpo.texto, "Toque para jogar.", "a notificação não conta o que a Ana marcou");
  assert.equal(vezEm(bia), "uidBia");
  // na tela, os outros veem o que a Ana marcou: no aviso e na linha embaixo de "Vez de…"
  const ultimaNaBarra = cel => cel.rodar('document.getElementById("vez-ultima").textContent');
  assert.ok(bia.legendas.some(l => l[0] === "Ana marcou 3 no 1 na descida (↓)" && l[1] === "Agora é a sua vez!"), JSON.stringify(bia.legendas));
  assert.ok(caio.legendas.some(l => l[0] === "Ana marcou 3 no 1 na descida (↓)" && l[1] === "Agora é a vez de Bia."), JSON.stringify(caio.legendas));
  assert.equal(ultimaNaBarra(bia), "Ana marcou 3 no 1 na ↓", "na barra, curto, para caber numa linha");
  assert.equal(ultimaNaBarra(ana), "Você marcou 3 no 1 na ↓");
  assert.ok(!ana.legendas.some(l => /marcou/.test(l[0])), "a própria Ana não recebe o aviso");
});

test("sala simulada: partida em pausa de antes (sem os nomes) busca com quem era na sala", async () => {
  const banco = new Banco();
  const { codigo, bia } = await salaComTres(banco);
  assert.deepEqual([...await bia.familia(`lerNomesDaSala("${codigo}")`)], ["Ana", "Caio"]);
  assert.deepEqual([...await bia.familia('lerNomesDaSala("99999")')], [], "sala que não existe mais");
  assert.equal(bia.rodar('textoComQuem({ codigoSala: "12345" })'), "Sala 12345", "sem os nomes: o código da sala");
  assert.equal(bia.rodar('textoComQuem({ jogadoresSala: ["Ana", "Bia", "Caio", "Dani", "Eva"] })'), "com Ana, Bia, Caio e mais 2");
  assert.equal(bia.rodar('textoComQuem({ jogadoresSala: ["Ana", "Bia", "Caio", "Dani"] })'), "com Ana, Bia, Caio e Dani");
});

test("sala simulada: a sala expirou com Bia em pausa: a partida dela não dá mais para terminar", async () => {
  const banco = new Banco();
  const { codigo, ana, bia } = await salaComTres(banco);
  ana.marcar("0-0", 3);
  await assentar();
  bia.marcar("0-0", 2);
  await assentar();
  bia.responder(true); // Sair → Pausar
  await bia.rodar("novoJogo()");
  await assentar();
  const id = bia.rodar(`historico.find(p => p.codigoSala === "${codigo}").id`);
  delete banco.arvore.partidas[codigo]; // passou o prazo: o servidor apagou a sala

  bia.rodar("window.scrollTo = () => {}");
  await bia.rodar(`continuarPartida(${id})`);
  await assentar();
  assert.ok(bia.legendas.some(([t]) => t === `A sala ${codigo} expirou`), "avisa que expirou");
  assert.equal(bia.rodar("casasMarcadas()"), 0, "a tabela da sala não fica na tela");
  assert.equal(bia.rodar(`historico.find(p => p.id === ${id}).salaExpirou`), true);
  assert.equal(bia.rodar(`historico.find(p => p.id === ${id}).codigoSala`), codigo, "continua dizendo de que sala era");
  assert.equal(bia.rodar("partidasEmPausa().length"), 0, "não chama mais no início");
  await bia.rodar(`continuarPartida(${id})`);
  assert.equal(bia.rodar("casasMarcadas()"), 0, "tentar de novo não traz a tabela");
});

// Três jogadores jogam uma rodada inteira (cada um marca uma casa, na linha `linha`).
async function umaRodada({ ana, bia, caio }, linha = 0) {
  ana.marcar(`${linha}-0`, linha + 1);
  await assentar();
  bia.marcar(`${linha}-0`, linha + 1);
  await assentar();
  caio.marcar(`${linha}-0`, linha + 1);
  await assentar();
}

test("sala simulada: quem chega atrasado e escolhe jogar agora joga as rodadas perdidas na hora", async () => {
  const banco = new Banco();
  const sala = await salaComTres(banco);
  const { codigo, ana, bia } = sala;
  assert.ok(!bia.perguntas.includes("A partida já começou"), "antes de começar, ninguém pergunta");
  await umaRodada(sala, 0);
  await umaRodada(sala, 1);
  assert.equal(vezEm(ana), "uidAna", "rodada 3: vez de Ana");
  const dani = celular(banco, "uidDani", "Dani");
  dani.responder(true); // Jogar agora
  assert.equal(await dani.familia(`entrar("${codigo}", "Dani")`), true);
  await assentar();
  assert.ok(dani.perguntas.includes("A partida já começou"), "perguntou quando jogar as rodadas perdidas");
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidDani/base`), 0, "começa do zero");
  assert.deepEqual(banco.ler(`partidas/${codigo}/jogadores/uidDani/atraso`), { rodadas: 2, agora: true });
  assert.equal(vezEm(ana), "uidDani", "a vez vai para Dani");
  assert.ok(ana.legendas.some(l => l[0] === "Dani entrou na partida" && /agora as 2 rodadas/.test(l[1])), "os outros ficam sabendo");
  assert.ok(dani.legendas.some(l => l[0] === "Você joga as 2 rodadas que perdeu agora"));
  assert.deepEqual({ ...ana.familia("noFinal()") }, {}, "nada fica para o final");
  dani.marcar("0-0", 1);
  await assentar();
  assert.equal(vezEm(ana), "uidDani", "uma atrás da outra");
  dani.marcar("1-0", 2);
  await assentar();
  assert.equal(vezEm(ana), "uidAna", "alcançou: a vez volta para a ordem da sala");
});

test("sala simulada: quem chega atrasado e escolhe o final entra na rodada de agora", async () => {
  const banco = new Banco();
  const sala = await salaComTres(banco);
  const { codigo, ana } = sala;
  await umaRodada(sala);
  const dani = celular(banco, "uidDani", "Dani");
  dani.responder("outro"); // No final
  await dani.familia(`entrar("${codigo}", "Dani")`);
  await assentar();
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidDani/base`), 1, "conta como se tivesse jogado a rodada perdida");
  assert.equal(vezEm(ana), "uidAna", "a vez segue com Ana");
  assert.equal(ana.familia("noFinal().uidDani"), 1, "Dani joga 1 vez no final");
  assert.ok(ana.legendas.some(l => l[0] === "Dani entrou na partida" && /a que perdeu no final/.test(l[1])));
  assert.ok(dani.legendas.some(l => l[0] === "Você entrou na rodada de agora"));
});

test("sala simulada: Cancelar na pergunta do atraso não entra (nem segura o nome na sala)", async () => {
  const banco = new Banco();
  const sala = await salaComTres(banco);
  const { codigo } = sala;
  await umaRodada(sala);
  const dani = celular(banco, "uidDani", "Dani");
  dani.responder(false); // Cancelar
  await assert.rejects(dani.familia(`entrar("${codigo}", "Dani")`), e => e.cancelado === true);
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidDani`), null);
  assert.equal(banco.ler(`partidas/${codigo}/nomes/dani`), null);
  assert.equal(dani.familia("sessao"), null);
});

test("sala simulada: sala sem vez não pergunta do atraso", async () => {
  const banco = new Banco();
  const ana = celular(banco, "uidAna", "Ana");
  const codigo = await ana.familia('criar("Ana", "livre", false)');
  const bia = celular(banco, "uidBia", "Bia");
  await bia.familia(`entrar("${codigo}", "Bia")`);
  await assentar();
  await ana.familia("comecarPartida()");
  await assentar();
  ana.marcar("0-0", 3);
  bia.marcar("0-0", 2);
  await assentar();
  const caio = celular(banco, "uidCaio", "Caio");
  await caio.familia(`entrar("${codigo}", "Caio")`);
  assert.ok(!caio.perguntas.includes("A partida já começou"));
  assert.deepEqual({ ...ana.familia("noFinal()") }, {}, "sem vez, ninguém fica devendo");
});

test("sala simulada: amigos — pedir pelo nome, aceitar, ranking só com amigos e desfazer", async () => {
  const banco = new Banco();
  const ana = celular(banco, "uidAna", "Ana");
  comId(banco, ana, "jana");
  const dani = celular(banco, "uidDani", "Dani");
  comId(banco, dani, "jdani");
  const eva = celular(banco, "uidEva", "Eva");
  comId(banco, eva, "jeva");
  dani.familia("escutarAmizades()");
  await assentar();

  // pelo nome de usuário (com acento e maiúscula diferentes)
  await assert.rejects(ana.familia('pedirAmizadePeloNome("Zé Ninguém")'), /Ninguém usa o nome/);
  const r = await ana.familia('pedirAmizadePeloNome("  dani ")');
  assert.deepEqual({ ...r }, { resultado: "pedido", nome: "Dani" });
  assert.equal(banco.ler("pedidosAmizade/jdani/jana/nome"), "Ana");
  assert.equal(ana.familia("pedidosFeitos().length"), 1, "Ana vê que está esperando");
  await assentar(300);
  assert.ok(dani.perguntas.includes("Ana quer ser seu amigo"), "Dani recebe a pergunta");
  assert.equal(banco.ler("amigos/jdani/jana"), true, "Dani aceitou: os dois lados");
  assert.equal(banco.ler("amigos/jana/jdani"), true);
  assert.equal(banco.ler("pedidosAmizade/jdani/jana"), null, "o pedido sai");
  assert.equal(ana.familia("pedidosFeitos().length"), 0, "virou amigo: some da espera");

  // Eva já tinha pedido: quando Ana pede de volta, viram amigos na hora
  await eva.familia('pedirAmizade("jana", "Ana")');
  assert.equal(await ana.familia('pedirAmizade("jeva", "Eva")'), "amigos");
  assert.equal(banco.ler("amigos/jeva/jana"), true);

  // ranking: só eu e os amigos
  const linha = (nome, total, id) => ({ nome, total, data: "2026-12-01", soSala: true, id });
  banco.gravar("admin", {
    "ranking/ana": linha("Ana", 250, "jana"), "ranking/dani": linha("Dani", 300, "jdani"),
    "ranking/eva": linha("Eva", 200, "jeva"), "ranking/zeca": linha("Zeca", 400, "jzeca")
  });
  const ranking = await ana.familia("lerRanking()");
  assert.deepEqual([...ranking.map(x => x.nome)].sort(), ["Ana", "Dani", "Eva"], "sem o Zeca (não é amigo)");
  assert.equal(ranking.soAmigos, true);
  assert.equal(ranking.amigos, 2);

  // desfazer: some dos dois lados
  await ana.familia('desfazerAmizade("jdani")');
  assert.equal(banco.ler("amigos/jana/jdani"), null);
  assert.equal(banco.ler("amigos/jdani/jana"), null);
  assert.deepEqual([...(await ana.familia("lerRanking()")).map(x => x.nome)].sort(), ["Ana", "Eva"]);

  // recusar: o pedido sai e não vira amigo
  dani.responder("outro"); // Recusar
  await ana.familia('pedirAmizade("jdani", "Dani")');
  await assentar(300);
  assert.equal(banco.ler("pedidosAmizade/jdani/jana"), null);
  assert.equal(banco.ler("amigos/jana/jdani"), null);
});

test("sala simulada: amigos online — o app aberto avisa, os amigos veem online ou quando foi visto", async () => {
  const banco = new Banco();
  const ana = celular(banco, "uidAna", "Ana");
  comId(banco, ana, "jana");
  const dani = celular(banco, "uidDani", "Dani");
  comId(banco, dani, "jdani");
  await ficarAmigos(ana, "jana", dani, "jdani");
  dani.familia("escutarAmizades()");
  ana.familia("escutarAmizades()");
  await assentar(300);
  const meu = banco.ler("presenca/jdani/uidDani");
  assert.equal(meu && meu.on, true, "Dani com o app aberto: online");
  assert.ok(banco.aoCair.get("uidDani").has("presenca/jdani/uidDani"), "se a conexão cair, o Firebase grava offline");
  assert.deepEqual({ ...ana.familia('presencaDoAmigo("jdani")') }, { on: true, texto: "online" });
  // Dani fechou o app há 5 minutos
  banco.gravar("admin", { "presenca/jdani/uidDani": { on: false, em: Date.now() - 5 * 60000 } });
  await assentar();
  assert.deepEqual({ ...ana.familia('presencaDoAmigo("jdani")') }, { on: false, texto: "offline · visto há 5 min" });
  // deixou de ser amigo: para de ouvir
  await ana.familia('desfazerAmizade("jdani")');
  await assentar();
  assert.equal(ana.familia('presencaDoAmigo("jdani")'), null);
});

test("sala simulada: bloquear — sai dos amigos, pedido e mensagens dele somem; desbloquear volta", async () => {
  const banco = new Banco();
  const ana = celular(banco, "uidAna", "Ana");
  comId(banco, ana, "jana");
  const dani = celular(banco, "uidDani", "Dani");
  comId(banco, dani, "jdani");
  await ficarAmigos(ana, "jana", dani, "jdani");
  const codigo = await ana.familia('criar("Ana", "livre", false)');
  await dani.familia(`entrar("${codigo}", "Dani")`);
  await assentar();
  banco.gravar("uidDani", { [`partidas/${codigo}/jogadores/uidDani/mensagens/m1`]: { t: "oi", em: Date.now() } });
  await assentar();
  assert.equal(ana.familia("mensagensDaSala().length"), 1);

  await ana.familia('bloquear("jdani", "Dani")');
  assert.equal(banco.ler("bloqueados/jana/jdani"), true);
  assert.equal(banco.ler("amigos/jana/jdani"), null, "deixam de ser amigos");
  assert.equal(banco.ler("amigos/jdani/jana"), null);
  assert.equal(ana.familia("mensagensDaSala().length"), 0, "as mensagens dele somem do meu chat");
  banco.gravar("uidDani", { "pedidosAmizade/jana/jdani": { nome: "Dani", em: Date.now() } });
  ana.familia("pedidosAgora = { jdani: { nome: 'Dani', em: Date.now() } }");
  assert.equal(ana.familia("pedidosRecebidos().length"), 0, "o pedido dele não aparece");

  // denúncia: vai para denuncias/<dele>/<minha>, com as mensagens
  await ana.familia(`denunciar("jdani", "Dani", "mensagens", { sala: "${codigo}", uid: "uidDani" })`);
  const d = banco.ler("denuncias/jdani/jana");
  assert.equal(d.motivo, "mensagens");
  assert.equal(d.mensagens, "oi");
  assert.equal(d.sala, codigo);

  await ana.familia('desbloquear("jdani")');
  assert.equal(banco.ler("bloqueados/jana/jdani"), null);
  assert.equal(ana.familia("mensagensDaSala().length"), 1);
});

test("sala simulada: revanche convida os amigos da turma (os outros, não)", async () => {
  const banco = new Banco();
  const ana = celular(banco, "uidAna", "Ana");
  comId(banco, ana, "jana");
  const dani = celular(banco, "uidDani", "Dani");
  comId(banco, dani, "jdani");
  await ficarAmigos(ana, "jana", dani, "jdani");
  const codigo = await ana.familia('criar("Ana", "livre", false)');
  await assentar();
  const nomes = await ana.familia(`convidarTurma("${codigo}", [{ id: "jdani", nome: "Dani" }, { id: "jfabio", nome: "Fabio" }])`);
  assert.deepEqual([...nomes], ["Dani"]);
  assert.equal(banco.ler(`convites/jdani/${codigo}/de`), "Ana");
  assert.equal(banco.ler(`convites/jfabio/${codigo}`), null, "Fabio não é amigo");
});

test("sala simulada: excluir a conta apaga tudo do nome na nuvem e não registra o nome de novo sozinho", async () => {
  const banco = new Banco();
  const ana = celular(banco, "uidAna", "Ana");
  comId(banco, ana, "jana");
  const eva = celular(banco, "uidEva", "Eva");
  comId(banco, eva, "jeva");
  await ficarAmigos(ana, "jana", eva, "jeva");
  banco.gravar("admin", {
    "ranking/ana": { nome: "Ana", total: 300, data: "2026-12-01" },
    "fotos/jana": { chave: "ana", img: "", em: 1 },
    "presenca/jana/uidAnaTablet": { on: false, em: 1 }
  });
  assert.equal(await ana.familia("excluirConta()"), true);
  for (const caminho of ["usuarios/ana", "identidades/jana", "ranking/ana", "fotos/jana", "amigos/jana", "amigos/jeva/jana", "presenca/jana"]) {
    assert.equal(banco.ler(caminho), null, `${caminho} saiu`);
  }
  assert.equal(banco.ler("identidades/jeva/nome"), "Eva", "o dos outros fica");
  assert.equal(ana.rodar('localStorage.getItem("yam-usuario")'), null, "o aparelho fica sem nome de usuário");
  await ana.familia("registrarNomeSePrecisar()");
  assert.equal(banco.ler("usuarios/ana"), null, "não volta sozinho");
  await ana.familia("registrarNomeSePrecisar(true)");
  assert.equal(banco.ler("usuarios/ana/nome"), "Ana", "volta quando a pessoa escolhe o nome de novo");
});

// A internet para bem na hora de começar. Se o app percebe, nem manda a marca de quem
// começou; se não percebe, ela passa do limite (o app diz que não deu) e chega depois.
for (const semSaber of [false, true]) {
  test(`sala simulada: a internet ${semSaber ? "parou" : "caiu"} ao começar um desafio — dá para tentar de novo, e em outro aparelho continua sem dar`, async () => {
    const naHoraDeComecar = async () => {
      const banco = new Banco();
      const ana = celular(banco, "uidAna", "Ana");
      comId(banco, ana, "jana");
      const eva = celular(banco, "uidEva", "Eva");
      comId(banco, eva, "jeva");
      await ficarAmigos(ana, "jana", eva, "jeva");
      const codigo = await ana.familia('criarDesafio([{ id: "jeva", nome: "Eva" }])');
      eva.marcar("0-0", 2); // (com uma partida na tabela, o app pergunta antes: a internet para aí)
      eva.rodar("this").__perguntar = async ({ titulo }) => { if (titulo === "Começar o desafio?") banco.cair("uidEva", { semSaber }); return true; };
      await assert.rejects(eva.familia(`jogarDesafio("${codigo}")`), /network/);
      assert.equal(eva.rodar("desafioDaTabela()"), null, "ainda não viu dado nenhum");
      return { banco, eva, codigo, comecou: () => banco.ler(`desafios/${codigo}/comecou/jeva`) };
    };

    // a internet volta: a marca que chegou atrasada é deste aparelho, e a pessoa joga
    const volta = await naHoraDeComecar();
    await volta.banco.voltar("uidEva");
    assert.equal(!!volta.comecou(), semSaber, "só chega sozinha se o app não percebeu");
    assert.equal(await volta.eva.familia(`jogarDesafio("${volta.codigo}")`), true);
    assert.equal(volta.eva.rodar("desafioDaTabela().codigo"), volta.codigo);
    assert.ok(volta.comecou(), "fica marcado");

    // fechou o app antes de a internet voltar (o que estava na fila se perdeu)
    const fechou = await naHoraDeComecar();
    fechou.eva.fechar();
    await fechou.banco.voltar("uidEva", { fechou: true });
    assert.equal(fechou.comecou(), null);
    const reaberto = celular(fechou.banco, "uidEva", "Eva", { guardado: fechou.eva.armazenado });
    assert.equal(await reaberto.familia(`jogarDesafio("${fechou.codigo}")`), true);
    assert.ok(fechou.comecou(), "fica marcado");

    // enquanto isso, começou no tablet: aí é outro aparelho mesmo
    const outro = await naHoraDeComecar();
    const tablet = celular(outro.banco, "uidEvaTablet", "Eva");
    comId(outro.banco, tablet, "jeva");
    assert.equal(await tablet.familia(`jogarDesafio("${outro.codigo}")`), true);
    await outro.banco.voltar("uidEva");
    await assert.rejects(outro.eva.familia(`jogarDesafio("${outro.codigo}")`), /já começou esse desafio em outro aparelho/);
    assert.equal(outro.eva.rodar("desafioDaTabela()"), null);
  });
}

test("sala simulada: a internet caiu ao desafiar alguém — o desafio não chega sozinho depois", async () => {
  const banco = new Banco();
  const ana = celular(banco, "uidAna", "Ana");
  comId(banco, ana, "jana");
  const eva = celular(banco, "uidEva", "Eva");
  comId(banco, eva, "jeva");
  await ficarAmigos(ana, "jana", eva, "jeva");
  ana.marcar("0-0", 2);
  ana.rodar("this").__perguntar = async ({ titulo }) => { if (titulo === "Começar o desafio?") banco.cair("uidAna"); return true; };
  await assert.rejects(ana.familia('criarDesafio([{ id: "jeva", nome: "Eva" }])'), /network/);
  await banco.voltar("uidAna");
  await assentar();
  assert.equal(banco.ler("desafios"), null);
  assert.equal(banco.ler("desafiosRecebidos/jeva"), null);
  assert.match(await ana.familia('criarDesafio([{ id: "jeva", nome: "Eva" }])'), /^[a-z0-9]{8}$/, "e, com internet, dá certo");
});

test("sala simulada: desafio com os mesmos dados — quem foi desafiado vê as mesmas faces e os dois comparam", async () => {
  const banco = new Banco();
  const ana = celular(banco, "uidAna", "Ana");
  comId(banco, ana, "jana");
  const eva = celular(banco, "uidEva", "Eva");
  comId(banco, eva, "jeva");
  await ficarAmigos(ana, "jana", eva, "jeva");
  eva.familia("escutarAmizades()");
  eva.responder("fechou"); // fecha a pergunta do desafio sem jogar (no simulador, o "Depois" pergunta de novo)

  const codigo = await ana.familia('criarDesafio([{ id: "jeva", nome: "Eva" }])');
  assert.match(codigo, /^[a-z0-9]{8}$/);
  const d = banco.ler(`desafios/${codigo}`);
  assert.equal(d.de, "jana");
  assert.deepEqual(d.para, { jeva: true });
  assert.equal(d.dados, 2, "desafio novo: os números dependem do que cada um segura");
  assert.ok(d.comecou && d.comecou.jana, "quem criou já começou");
  assert.equal(ana.rodar("desafioDaTabela().dados"), 2);
  assert.equal(banco.ler(`desafiosRecebidos/jeva/${codigo}/deId`), "jana");
  assert.equal(ana.rodar("desafioDaTabela().codigo"), codigo, "a tabela da Ana é do desafio");
  await assentar(300);
  assert.ok(eva.perguntas.includes("Ana te desafiou"), "Eva recebe a pergunta: " + JSON.stringify(eva.perguntas));

  // só pelos dados; os dados de Ana
  assert.equal(ana.rodar('podeDigitarNaCasa("")'), false, "no desafio não se digita ponto");
  ana.rodar("abrirDados(); rolarDados()");
  const daAna = ana.rodar("JSON.stringify(mesa.valores)");

  // Eva joga depois: a mesma 1ª rolagem
  assert.equal(eva.rodar("JSON.stringify(desafioDaTabela())"), "null", "Eva ainda não começou: " + JSON.stringify(eva.perguntas));
  assert.equal(await eva.familia(`jogarDesafio("${codigo}")`), true);
  assert.equal(banco.ler(`desafiosRecebidos/jeva/${codigo}`), null, "sai da lista de recebidos");
  eva.rodar("abrirDados(); rolarDados()");
  assert.equal(eva.rodar("JSON.stringify(mesa.valores)"), daAna, "as mesmas faces");
  assert.equal(eva.rodar("desafioDaTabela().dados"), 2, "Eva joga do mesmo jeito");
  assert.equal(await eva.familia(`jogarDesafio("${codigo}")`), true, "tocar em Jogar de novo, no mesmo aparelho, só volta para a tabela");
  assert.ok(banco.ler(`desafios/${codigo}/comecou/jeva`), "fica marcado que Eva começou");
  // outro aparelho da Eva: não começa de novo (veria os dados num e jogaria no outro)
  const eva2 = celular(banco, "uidEva", "Eva");
  comId(banco, eva2, "jeva");
  eva2.rodar("this").__perguntar = async () => "fechou"; // (só joga quando o teste manda)
  await assert.rejects(eva2.familia(`jogarDesafio("${codigo}")`), /já começou esse desafio em outro aparelho/);
  // mas o aparelho que começou e parou antes de a tabela abrir (fechou o app) segue
  eva2.rodar(`localStorage.setItem("yam-desafios", JSON.stringify({ "${codigo}": { comecando: true } }))`);
  assert.equal(await eva2.familia(`jogarDesafio("${codigo}")`), true);
  assert.equal(eva2.rodar("desafioDaTabela().codigo"), codigo);
  eva2.fechar();

  // os resultados e o placar (o de quem jogou primeiro só aparece depois de terminar)
  await ana.familia(`resultadoDoDesafio("${codigo}", 812)`);
  await eva.familia(`lerResultadosDoDesafio("${codigo}")`);
  assert.equal(eva.familia(`textoDoDesafio("${codigo}")`), "Ana já jogou", "Eva ainda joga: sem o total da Ana");
  await eva.familia(`resultadoDoDesafio("${codigo}", 760)`);
  eva.rodar("marcarDesafioDaTabela(null)"); // (a partida dela acabou)
  await assert.rejects(eva.familia(`jogarDesafio("${codigo}")`), /já jogou/);
  assert.equal(banco.ler(`desafios/${codigo}/resultados/jana/total`), 812);
  assert.equal(banco.ler(`desafios/${codigo}/resultados/jeva/total`), 760);
  await ana.familia(`lerResultadosDoDesafio("${codigo}")`);
  assert.equal(ana.familia(`textoDoDesafio("${codigo}")`), "812 × 760 Eva");
  await eva.familia(`lerResultadosDoDesafio("${codigo}")`);
  assert.equal(eva.familia(`textoDoDesafio("${codigo}")`), "760 × 812 Ana");

  // no histórico: a partida de cada um ganha o pódio, a colocação e entra no "você contra cada um"
  const partidaDoDesafio = (cel, id, total, cod, extra = {}) => cel.rodar(`historico.unshift(${JSON.stringify(
    { id, data: new Date(id).toISOString(), total, valores: tabelaCompleta(), desafio: { codigo: cod, contra: [] }, ...extra })}); salvarHistorico()`);
  partidaDoDesafio(ana, 1700000000000, 812, codigo, { desafio: { codigo, contra: ["Eva"] } });
  partidaDoDesafio(eva, 1700000001000, 760, codigo, { desafio: { codigo, contra: ["Ana"] } });
  await ana.familia("atualizarDesafiosDoHistorico(true)");
  await eva.familia("atualizarDesafiosDoHistorico(true)");
  const desafioDe = (cel, cod) => cel.rodar(`JSON.stringify(historico.find(p => p.desafio && p.desafio.codigo === "${cod}").desafio)`);
  const daAnaNoHistorico = JSON.parse(desafioDe(ana, codigo));
  assert.equal(daAnaNoHistorico.fechado, true, "os dois jogaram");
  assert.equal(daAnaNoHistorico.posicao, 1);
  assert.deepEqual(daAnaNoHistorico.podio.terminaram.map(j => [j.nome, j.total, j.posicao, !!j.eu]), [["Ana", 812, 1, true], ["Eva", 760, 2, false]]);
  assert.equal(ana.rodar("textoDoDesafioNoHistorico(historico[0])"), "Você venceu o desafio com Eva");
  assert.equal(eva.rodar("textoDoDesafioNoHistorico(historico[0])"), "Ana venceu o desafio");
  assert.equal(ana.rodar("!!podioDaPartida(historico[0])"), true, "dá para ver (e compartilhar) o pódio");
  const contraEva = JSON.parse(ana.rodar("JSON.stringify(confrontos(historico))"));
  assert.deepEqual(contraEva.map(c => [c.id, c.vitorias, c.derrotas]), [["jeva", 1, 0]], "o desafio conta no você contra cada um");
  assert.equal(ana.rodar("confrontos(historico, 'sala').length"), 0, "e não como partida em sala");

  // o desafio vale no ranking
  await ana.familia("publicarRecorde(true)");
  const totalDoDesafio = ana.rodar("calcularTotais(historico[0].valores).geral");
  assert.equal(banco.ler("ranking/ana/total"), totalDoDesafio);

  // Desafiar da lista (tela inicial ou Amigos): um toque e o desafio começa
  const pelaLista = await ana.familia('desafiar("jeva", "Eva")');
  assert.match(pelaLista, /^[a-z0-9]{8}$/);
  assert.equal(ana.rodar("desafioDaTabela().codigo"), pelaLista);
  assert.deepEqual(banco.ler(`desafios/${pelaLista}/para`), { jeva: true });
  ana.rodar("comecarNovaPartida()"); // (larga esse: conta como desistência e não atrapalha o resto)
  await assentar(50);

  // largar um desafio no meio conta como desistência
  const outro = await ana.familia('criarDesafio([{ id: "jeva", nome: "Eva" }])');
  ana.marcar("0-3", 2);
  ana.rodar("comecarNovaPartida()");
  await assentar(50);
  assert.equal(ana.rodar("desafioDaTabela()"), null);
  assert.equal(banco.ler(`desafios/${outro}/resultados/jana/desistiu`), true);

  // Eva joga até o fim: o resultado leva a tabela (para a Ana ver no pódio)
  await assentar(300);
  // (a pergunta do desafio, no simulador, já pode ter aberto o jogo)
  if (eva.familia(`JSON.stringify(!!(meusDesafios()["${outro}"] || {}).jogado)`) !== "true") await eva.familia(`jogarDesafio("${outro}")`);
  assert.equal(eva.rodar("desafioDaTabela().codigo"), outro);
  const tabelaDaEva = tabelaCompleta({ "15-0": "0" });
  await eva.familia(`resultadoDoDesafio("${outro}", 1000, false, ${JSON.stringify(tabelaDaEva)})`);
  assert.deepEqual(banco.ler(`desafios/${outro}/resultados/jeva/valores`), tabelaDaEva);
  partidaDoDesafio(ana, 1700000002000, 2, outro, { valores: { "0-3": "2" }, desafio: { codigo: outro, contra: ["Eva"] } });
  await ana.familia("atualizarDesafiosDoHistorico(true)");
  const largado = JSON.parse(desafioDe(ana, outro));
  assert.equal(largado.fechado, true);
  assert.deepEqual(largado.podio.terminaram.map(j => [j.nome, !!j.valores]), [["Eva", true]], "com a tabela da Eva");
  assert.deepEqual(largado.podio.naoTerminaram.map(j => [j.nome, !!j.desistiu]), [["Ana", true]]);
  assert.equal(ana.rodar("textoDoDesafioNoHistorico(historico[0])"), "Desafio com Eva · você desistiu");
  assert.equal(ana.rodar("desafioLargado(historico[0])"), true, "não dá para continuar");
  const contraEvaDepois = JSON.parse(ana.rodar("JSON.stringify(confrontos(historico))"));
  assert.deepEqual(contraEvaDepois.map(c => [c.nome, c.partidas, c.vitorias, c.derrotas, c.desistencias]), [["Eva", 2, 1, 1, 1]],
    "a desistência conta como derrota");

  // desafio apagado do banco: some da lista dos dois aparelhos
  banco.arvore.desafios[codigo] = undefined;
  delete banco.arvore.desafios[codigo];
  await ana.familia(`lerResultadosDoDesafio("${codigo}")`);
  await eva.familia(`lerResultadosDoDesafio("${codigo}")`);
  assert.equal(ana.familia(`JSON.stringify(Object.keys(meusDesafios()).includes("${codigo}"))`), "false");
  assert.equal(eva.familia(`JSON.stringify(Object.keys(meusDesafios()).includes("${codigo}"))`), "false");
  assert.equal(ana.familia(`textoDoDesafio("${codigo}")`), "");
  assert.equal(ana.familia(`JSON.stringify(Object.keys(meusDesafios()).includes("${outro}"))`), "true", "os outros desafios continuam");
  assert.equal(JSON.parse(desafioDe(ana, codigo)).podio.terminaram.length, 2, "o pódio continua no histórico");
});

test("sala simulada: recusar um desafio — sai da lista, quem chamou fica sabendo, e não vale vitória nem derrota", async () => {
  const banco = new Banco();
  const ana = celular(banco, "uidAna", "Ana");
  comId(banco, ana, "jana");
  const eva = celular(banco, "uidEva", "Eva");
  comId(banco, eva, "jeva");
  const dani = celular(banco, "uidDani", "Dani");
  comId(banco, dani, "jdani");
  await ficarAmigos(ana, "jana", eva, "jeva");
  await ficarAmigos(ana, "jana", dani, "jdani");
  eva.familia("escutarAmizades()");
  await assentar();
  eva.perguntas.length = 0;
  eva.responder("outro", false); // Recusar, e depois Cancelar
  const codigo = await ana.familia('criarDesafio([{ id: "jeva", nome: "Eva" }])');
  await assentar(200);
  assert.deepEqual(eva.perguntas.slice(0, 2), ["Ana te desafiou", "Recusar o desafio de Ana?"]);
  assert.equal(eva.familia("desafiosParaJogar().length"), 1, "cancelou: continua na lista");

  assert.equal(await eva.familia(`recusarDesafio("${codigo}", "Ana")`), true);
  await assentar();
  const { em, ...resultado } = banco.ler(`desafios/${codigo}/resultados/jeva`);
  assert.equal(typeof em, "number");
  assert.deepEqual(resultado, { nome: "Eva", total: 0, desistiu: true });
  assert.equal(banco.ler(`desafiosRecebidos/jeva/${codigo}`), null);
  assert.equal(eva.familia("desafiosParaJogar().length"), 0);
  assert.equal(eva.rodar("historico.length"), 0);

  // do lado da Ana
  await ana.familia(`lerResultadosDoDesafio("${codigo}")`);
  assert.equal(ana.familia(`textoDoDesafio("${codigo}")`), "Eva recusou");
  const terminou = async (id, cod, contra) => {
    ana.rodar(`historico.unshift(${JSON.stringify({ id, data: new Date(id).toISOString(), total: 0, valores: tabelaCompleta(), desafio: { codigo: cod, contra } })}); recalcularTotaisHistorico(); salvarHistorico()`);
    await ana.familia("atualizarDesafiosDoHistorico(true)");
    return JSON.parse(ana.rodar("JSON.stringify(historico[0].desafio)"));
  };
  const d = await terminou(1700000000000, codigo, ["Eva"]);
  assert.equal(d.fechado, true);
  assert.equal(d.posicao, undefined, "jogou sozinha: sem colocação");
  assert.deepEqual(d.podio.naoTerminaram.map(j => [j.nome, !!j.recusou, !!j.desistiu]), [["Eva", true, false]]);
  assert.equal(ana.rodar("textoDoDesafioNoHistorico(historico[0])"), "Eva recusou o desafio");
  assert.equal(ana.rodar("confrontos(historico).length"), 0, "não entra no você contra cada um");

  // com três: quem recusou fica de fora, e vale contra quem jogou
  eva.responder("fechou"); // (só fecha a pergunta)
  const deTres = await ana.familia('criarDesafio([{ id: "jeva", nome: "Eva" }, { id: "jdani", nome: "Dani" }])');
  await assentar();
  await eva.familia(`recusarDesafio("${deTres}", "Ana")`);
  await dani.familia(`jogarDesafio("${deTres}")`);
  await dani.familia(`resultadoDoDesafio("${deTres}", 500)`);
  const d3 = await terminou(1700000001000, deTres, ["Eva", "Dani"]);
  assert.equal(d3.posicao, 1);
  assert.equal(ana.rodar("textoDoDesafioNoHistorico(historico[0])"), "Você venceu o desafio com Dani");
  assert.deepEqual(JSON.parse(ana.rodar("JSON.stringify(confrontos(historico).map(c => [c.nome, c.vitorias, c.derrotas]))")), [["Dani", 1, 0]]);

  // desafio de antes (não anotava quem começou): continua como desistência
  assert.equal(ana.familia('quemRecusou({ resultados: { jeva: { desistiu: true } } }, "jeva")'), false);
});

test("sala simulada: entrar numa sala com um desafio aberto pergunta antes e encerra o desafio (os dados dele não vão para a sala)", async () => {
  const banco = new Banco();
  const ana = celular(banco, "uidAna", "Ana");
  comId(banco, ana, "jana");
  const eva = celular(banco, "uidEva", "Eva");
  comId(banco, eva, "jeva");
  await ficarAmigos(ana, "jana", eva, "jeva");

  // sem nada marcado ainda: "Cancelar" deixa tudo como está
  const desafio = await ana.familia('criarDesafio([{ id: "jeva", nome: "Eva" }])');
  ana.responder(false);
  assert.equal(await ana.familia("prepararTabela()"), false);
  assert.equal(ana.perguntas.at(-1), "Começar com a tabela zerada?");
  assert.equal(ana.rodar("desafioDaTabela().codigo"), desafio, "o desafio continua");
  assert.equal(banco.ler(`desafios/${desafio}/resultados`), null);

  // seguindo em frente, o desafio fica como desistência e os dados voltam a ser sorteados
  assert.equal(await ana.familia("prepararTabela()"), true);
  await assentar(50);
  assert.equal(ana.rodar("desafioDaTabela()"), null);
  assert.equal(banco.ler(`desafios/${desafio}/resultados/jana/desistiu`), true);
  assert.equal(ana.rodar("historico.length"), 0, "uma tabela vazia não vai para o histórico");

  // tabela vazia e sem desafio: nem pergunta
  const antes = ana.perguntas.length;
  assert.equal(await ana.familia("prepararTabela()"), true);
  assert.equal(ana.perguntas.length, antes);
});

// ---------- sem internet ----------

test("sem internet: Pausar sai na hora, avisa, e a sala fica sabendo quando a conexão volta", async () => {
  const banco = new Banco();
  const { codigo, ana, bia } = await salaComTres(banco);
  ana.marcar("0-0", 3);
  await assentar();
  banco.cair("uidAna");
  assert.equal(await ana.familia("sairPerguntando()"), true, "não fica esperando a internet");
  assert.equal(ana.familia("sessao"), null, "já saiu da sala");
  assert.equal(ana.rodar("historico[0].codigoSala"), codigo, "a partida está em pausa no histórico");
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidAna/fora`), null, "a sala ainda não sabe");
  await assentar(80); // 5 s depois
  assert.equal(ana.legendas.at(-1)[0], "Você saiu, mas está sem internet");
  await banco.voltar("uidAna");
  await assentar(50);
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidAna/fora`), true);
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidAna/casas`), 1);
  assert.equal(ana.armazenado.get("yam-saidas-da-sala"), "[]", "nada mais para mandar");
  assert.equal(bia.familia("pausada()"), true, "os outros esperam por ela");
});

test("sem internet: desistiu e fechou o app; a sala fica sabendo quando ele abre de novo", async () => {
  const banco = new Banco();
  const { codigo, ana, bia } = await salaComTres(banco);
  ana.marcar("0-0", 3);
  await assentar();
  banco.cair("uidAna");
  ana.responder("outro", true); // Desistir da partida → confirma
  assert.equal(await ana.familia("sairPerguntando()"), true);
  assert.equal(ana.rodar("historico[0].salaDesistida.codigo"), codigo);
  ana.fechar();
  await banco.voltar("uidAna", { fechou: true }); // o que estava só na memória se perdeu
  assert.ok(banco.ler(`partidas/${codigo}/jogadores/uidAna`), "a sala ainda conta com ela");
  const deNovo = celular(banco, "uidAna", "Ana", { guardado: ana.armazenado });
  await assentar(50);
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidAna`), null);
  assert.equal(banco.ler(`partidas/${codigo}/nomes/ana`), null);
  assert.equal(banco.ler(`partidas/${codigo}/desistiram/uidAna/nome`), "Ana");
  assert.equal(deNovo.armazenado.get("yam-saidas-da-sala"), "[]");
  assert.equal(vezEm(bia), "uidBia", "a partida segue sem ela");
  deNovo.fechar();
});

test("sem internet: pausou e quer voltar assim que a conexão volta — a pausa vai antes, e ela entra de novo", async () => {
  const banco = new Banco();
  const { codigo, ana, bia } = await salaComTres(banco);
  ana.marcar("0-0", 3);
  await assentar();
  banco.cair("uidAna");
  await ana.familia("sairPerguntando()");
  ana.fechar();
  await banco.voltar("uidAna", { fechou: true });
  const deNovo = celular(banco, "uidAna", "Ana", { guardado: ana.armazenado });
  await deNovo.familia(`entrar("${codigo}", "Ana")`); // toca logo, com a pausa ainda para mandar
  await assentar();
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidAna/fora`), null, "está jogando de novo");
  assert.equal(deNovo.familia("sessao.codigo"), codigo);
  assert.equal(bia.familia("pausada()"), false);
  deNovo.fechar();
});

test("sem internet: abriu o app sem ver a sala e tocou em Sair — dá para pausar (o lugar não se perde)", async () => {
  const banco = new Banco();
  const { codigo, bia } = await salaComTres(banco);
  bia.fechar();
  banco.cair("uidBia");
  const deNovo = celular(banco, "uidBia", "Bia", { guardado: bia.armazenado });
  await assentar(50);
  assert.equal(deNovo.familia("partida"), null, "a sala não carregou");
  assert.equal(await deNovo.familia("sairPerguntando()"), true);
  assert.deepEqual(deNovo.perguntas, ["Sair da partida?"]);
  await banco.voltar("uidBia");
  await assentar(50);
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidBia/fora`), true);
  assert.equal(banco.ler(`partidas/${codigo}/nomes/bia`), "uidBia", "o lugar continua dela");
});

test("sem internet: Encerrar, Pular e Seguir sem quem falta avisam que não deu, e não vão sozinhos depois", async () => {
  const banco = new Banco();
  const { codigo, ana } = await salaComTres(banco);
  ana.marcar("0-0", 3);
  await assentar();
  const avisos = [];
  ana.rodar("this").__avisar = titulo => avisos.push(titulo);
  ana.rodar("perguntar = async p => { if (!p.nao) globalThis.__avisar(p.titulo); return true; }");
  banco.cair("uidAna");
  await ana.familia("encerrarPartida()");
  await ana.familia('pularVez("uidBia")');
  assert.deepEqual(avisos, ["Não deu para encerrar", "Não deu para pular"]);
  await banco.voltar("uidAna");
  await assentar(50);
  assert.equal(banco.ler(`partidas/${codigo}/encerrada`), null);
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidAna/pulos`), null);
  // com internet, vão
  await ana.familia('pularVez("uidBia")');
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidAna/pulos/uidBia`), 1);
});

test("botões da sala: não são refeitos a cada novidade (o toque não se perde)", async () => {
  const banco = new Banco();
  const tela = telaMinima();
  const ana = celular(banco, "uidAna", "Ana", { tela });
  const codigo = await ana.familia('criar("Ana", "livre", false)');
  const bia = celular(banco, "uidBia", "Bia");
  await bia.familia(`entrar("${codigo}", "Bia")`);
  await assentar();
  await ana.familia("comecarPartida()");
  await assentar();
  const barra = tela.getElementById("familia-barra");
  const botoes = barra.querySelectorAll("button");
  const texto = () => barra.children.filter(b => !b.hidden).map(b => b.textContent).join("|");
  assert.equal(texto(), `Sala ${codigo}||Convidar|Sair|2 jogadores`);

  bia.familia('gravarMensagem({ t: "oi" })');
  bia.rodar(`state = ${JSON.stringify(tabelaCompleta())}; familia.sincronizar()`);
  await assentar();
  assert.equal(texto(), `Sala ${codigo}|1|Convidar|Encerrar|Sair|2 jogadores · 1 terminou`);
  assert.ok(barra.querySelectorAll("button").every((b, i) => b === botoes[i]), "os mesmos botões de antes");

  // e tocar em Sair funciona (Pausar)
  botoes.at(-1).click();
  await assentar(50);
  assert.equal(ana.perguntas.at(-1), "Sair da partida?");
  assert.equal(barra.hidden, true);
  assert.equal(tela.getElementById("botao-sala").hidden, false);
});

test("listas de amigos: com o dedo na tela, esperam para se refazer", async () => {
  const banco = new Banco();
  const tela = telaMinima();
  const ana = celular(banco, "uidAna", "Ana", { tela });
  comId(banco, ana, "jana");
  const eva = celular(banco, "uidEva", "Eva");
  comId(banco, eva, "jeva");
  await ficarAmigos(ana, "jana", eva, "jeva");
  await ana.familia("abrirAmigos()");
  ana.rodar('mostrarTela("tela-amigos")');
  await assentar();
  const lista = tela.getElementById("lista-amigos");
  const linha = lista.children[0];
  assert.match(linha.textContent, /Eva/);
  tela.body.avisar("pointerdown");
  ana.familia("amizadesMudaram()"); // a Eva abriu o app bem nessa hora
  assert.ok(lista.children[0] === linha, "a linha ainda é a mesma, debaixo do dedo");
  tela.body.avisar("pointerup");
  // (com a máquina ocupada, a lista pode demorar um pouco mais para se refazer: espera até 2 s)
  for (let i = 0; i < 100 && lista.children[0] === linha; i++) await assentar(20);
  assert.ok(lista.children[0] !== linha, "refeita depois que o dedo saiu");
});

test("sem nome de usuário: Amigos e Desafiar têm o botão de escolher um, e depois voltam para onde a pessoa estava", async () => {
  const banco = new Banco();
  const tela = telaMinima();
  const ana = celular(banco, "uidAna", "Ana", { tela });
  await ana.familia("abrirAmigos()");
  assert.equal(tela.getElementById("amigos-criar-nome").hidden, false);
  await ana.familia("abrirDesafiar()");
  const escolher = tela.getElementById("desafiar-criar-nome");
  assert.equal(escolher.hidden, false);
  escolher.click();
  assert.equal(tela.getElementById("janela-desafiar").hidden, true);
  assert.equal(tela.getElementById("janela-nome").hidden, false);
  tela.getElementById("campo-nome").value = "Ana";
  ana.rodar("salvarNome({ preventDefault() {} })");
  await assentar(200);
  assert.ok(ana.rodar("(lerUsuario() || {}).id"), "ganhou o nome");
  assert.equal(tela.getElementById("janela-desafiar").hidden, false, "volta para Desafiar");
  assert.equal(escolher.hidden, true);
});

// Ana e Bia na mesma sala, com a tela da Ana de verdade.
async function duplaNaSala(banco) {
  const tela = telaMinima();
  const ana = celular(banco, "uidAna", "Ana", { tela });
  comId(banco, ana, "jana");
  const bia = celular(banco, "uidBia", "Bia");
  comId(banco, bia, "jbia");
  const codigo = await ana.familia('criar("Ana", "livre", false)');
  await bia.familia(`entrar("${codigo}", "Bia")`);
  await assentar();
  const mandar = (de, chave, t, em) => banco.gravar(de.uid, { [`partidas/${codigo}/jogadores/${de.uid}/mensagens/${chave}`]: { t, em } });
  return { tela, ana, bia, codigo, mandar };
}

test("chat: nome só na primeira de mensagens seguidas, com dia e hora; a linha que não mudou é a mesma; tocar abre o perfil", async () => {
  const banco = new Banco();
  const { tela, ana, bia, mandar } = await duplaNaSala(banco);
  const agora = Date.now();
  mandar(bia, "m1", "bora?", agora - 3 * 24 * 60 * 60 * 1000);
  mandar(bia, "m2", "cheguei", agora - 2);
  mandar(ana, "m1", "já vou", agora - 1);
  await assentar();
  ana.familia("abrirChat()");
  const lista = tela.getElementById("chat-lista");
  const linhas = [...lista.children];
  const parte = (li, classe) => (li.querySelector(classe) || { textContent: null }).textContent;
  assert.deepEqual(linhas.map(li => [parte(li, ".chat-nome"), parte(li, ".chat-texto")]), [["Bia", "bora?"], [null, "cheguei"], [null, "já vou"]]);
  assert.match(parte(linhas[0], ".chat-hora"), /^\d\d\/\d\d \d\d:\d\d$/, "de outro dia: com o dia");
  assert.match(parte(linhas[2], ".chat-hora"), /^\d\d:\d\d$/);
  assert.deepEqual(linhas.map(li => li.querySelector(".avatar").classList.contains("repetida")), [true, false, false], "a bolinha, só na última");
  assert.match(linhas[1].getAttribute("aria-label"), /^Bia, \d\d:\d\d: cheguei$/);

  mandar(bia, "m3", "vai", Date.now());
  await assentar();
  assert.equal(lista.childElementCount, 4);
  assert.ok(linhas.every((li, i) => li === lista.children[i]), "as de antes não foram refeitas (o toque não se perde)");

  // na sala não dá para desafiar; quem não é amigo pode ser adicionado dali
  const id = nome => tela.getElementById(nome);
  linhas[1].click();
  assert.equal(id("janela-perfil").hidden, false);
  assert.equal(id("perfil-nome").textContent, "Bia");
  assert.equal(id("perfil-desafiar").hidden, true);
  assert.equal(id("perfil-adicionar").textContent, "Adicionar aos amigos");
  bia.rodar('globalThis.__perguntar = async () => "fechou"'); // (a Bia não responde ao pedido)
  id("perfil-adicionar").click();
  await assentar();
  assert.equal(banco.ler("pedidosAmizade/jbia/jana/nome"), "Ana");
  linhas[1].click();
  assert.equal(id("perfil-adicionar").textContent, "Pedido enviado");
  assert.equal(id("perfil-adicionar").disabled, true);

  // bloquear e denunciar: em Mais opções, sem um botão mais chamativo que o outro
  ana.rodar("perguntar = async o => { globalThis.pergunta = o; return false; }");
  id("perfil-mais").click();
  await assentar();
  assert.deepEqual({ ...ana.rodar("({ titulo: pergunta.titulo, sim: pergunta.sim, outro: pergunta.outro, semPrincipal: pergunta.semPrincipal })") },
    { titulo: "Bia", sim: "Bloquear", outro: "Denunciar", semPrincipal: true });
});

test("mensagens na tela: sobem uma depois da outra, as que demorariam muito ficam só no chat, e somem no fim", async () => {
  const banco = new Banco();
  const { tela, ana } = await duplaNaSala(banco);
  const subindo = () => tela.getElementById("reacoes-voando").querySelectorAll(".reacao-mensagem");
  const esperas = () => subindo().map(el => parseInt(el.style.animationDelay, 10));
  for (let i = 0; i < 20; i++) ana.familia(`mostrarMensagemNaTela("oi ${i}", "Bia", "uidBia")`);
  const e = esperas();
  assert.equal(e[0], 0);
  assert.ok(e.slice(1).every((x, i) => x - e[i] > 900), "cada uma espera a de cima sair do lugar: " + e);
  assert.ok(e.length < 12 && e.at(-1) <= 8000, "as últimas ficam só no chat: " + e);
  await assentar(200); // (os relógios andam 100 vezes mais rápido)
  assert.equal(subindo().length, 0);

  // quem pediu menos movimento: aparecem paradas, uma de cada vez
  ana.familia("proximaMensagemEm = 0");
  ana.rodar("matchMedia = () => ({ matches: true })");
  ana.familia('mostrarMensagemNaTela("oi", "Bia", "uidBia"); mostrarMensagemNaTela("tudo bem?", "Bia", "uidBia")');
  const [primeira, segunda] = subindo();
  assert.ok(parseInt(segunda.style.animationDelay, 10) >= parseInt(primeira.style.animationDuration, 10) - 50);
});

test("link de outra sala com a pessoa já numa sala: pergunta se troca, e o da mesma sala só avisa", async () => {
  const banco = new Banco();
  const { codigo, bia } = await salaComTres(banco);
  const dani = celular(banco, "uidDani", "Dani");
  const outra = await dani.familia('criar("Dani", "livre", false)');
  await assentar();
  bia.rodar(`abrirEntrarNaSala("${codigo}")`);
  assert.equal(bia.legendas.at(-1)[0], `Você já está na sala ${codigo}`);
  bia.rodar(`abrirEntrarNaSala("${outra}")`);
  await assentar(200);
  assert.equal(bia.perguntas[0], `Trocar para a sala ${outra}?`);
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidBia/fora`), true, "a de antes ficou em pausa");
  assert.equal(bia.rodar('document.getElementById("familia-codigo").value'), outra, "com o código já preenchido");
});

test("conta com email: cadastrar num aparelho e entrar com o email no outro traz o nome, o código e as partidas", async () => {
  const banco = new Banco();
  const ana = celular(banco, "uidAna", "Ana");
  comId(banco, ana, "jana");
  ana.rodar(`historico = [{ id: 1700000000000, data: "2023-11-14T22:13:20.000Z", total: 812, valores: { "0-0": "3" } }]; salvarHistorico()`);
  await ana.familia("sincronizarHistorico()");

  // sem nome de usuário não dá para cadastrar; com, o email fica ligado à mesma conta (o mesmo uid)
  await assert.rejects(ana.familia('cadastrarEmail("ana@exemplo.com", "123")'), /pelo menos 6/);
  assert.equal(await ana.familia('cadastrarEmail("ana@exemplo.com", "senha-da-ana")'), "ana@exemplo.com");
  assert.equal(ana.familia("emailDaConta()"), "ana@exemplo.com");
  assert.equal(ana.familia("auth.currentUser.uid"), "uidAna", "a conta é a mesma: nada muda de dono");
  assert.deepEqual(banco.ler("contas/uidAna"), { chave: "ana", nome: "Ana", codigo: "1234-5678", id: "jana" });
  assert.equal(banco.ler("usuarios/ana/dono"), "uidAna");
  await assert.rejects(ana.familia('cadastrarEmail("ana@exemplo.com", "senha-da-ana")'), /já entra com email/);

  // a confirmação: o link vai ao cadastrar; depois que a pessoa toca nele, o app fica sabendo
  assert.deepEqual(banco.confirmacoes, ["ana@exemplo.com"]);
  assert.equal(ana.familia("emailConfirmado()"), false);
  await ana.familia("mandarConfirmacao()");
  assert.equal(banco.confirmacoes.length, 2, "reenviar");
  banco.emails.get("ana@exemplo.com").confirmado = true;
  assert.equal(await ana.familia("conferirEmail()"), true);

  // outro aparelho, sem nada: senha errada não entra; a certa traz tudo de volta
  const novo = celular(banco, "uidNovo", "");
  await assert.rejects(novo.familia('entrarComEmail("ana@exemplo.com", "errada")'), /não confere/);
  assert.equal(novo.rodar("lerUsuario()"), null, "senha errada não muda nada");
  const chegaram = await novo.familia('entrarComEmail("ana@exemplo.com", "senha-da-ana")');
  assert.equal(chegaram, 1, "a partida voltou");
  const u = JSON.parse(novo.rodar("JSON.stringify(lerUsuario())"));
  assert.deepEqual([u.nome, u.chave, u.codigo, u.id], ["Ana", "ana", "1234-5678", "jana"]);
  assert.equal(novo.rodar("historico.length"), 1);
  assert.equal(banco.ler("usuarios/ana/dono"), "uidAna", "a mesma conta de antes");

  // o mesmo email em outra pessoa: recusado
  const bia = celular(banco, "uidBia", "Bia");
  comId(banco, bia, "jbia");
  await assert.rejects(bia.familia('cadastrarEmail("ana@exemplo.com", "outra-senha")'), /já está cadastrado/);
  assert.equal(banco.ler("contas/uidBia"), null);

  // email digitado errado: troca pelo certo (com a senha), na mesma conta; o novo também recebe o link
  const errado = celular(banco, "uidCaio", "Caio");
  comId(banco, errado, "jcaio");
  await errado.familia('cadastrarEmail("caio@gmial.com", "senha-do-caio")');
  await assert.rejects(errado.familia('trocarEmail("caio@gmail.com", "errada")'), /senha não confere/);
  assert.equal(errado.familia("emailDaConta()"), "caio@gmial.com", "senha errada não muda nada");
  await assert.rejects(errado.familia('trocarEmail("ana@exemplo.com", "senha-do-caio")'), /já está cadastrado/);
  assert.equal(errado.familia("emailDaConta()"), "caio@gmial.com", "email dos outros: o de antes volta");
  assert.equal(await errado.familia('trocarEmail("caio@gmail.com", "senha-do-caio")'), "caio@gmail.com");
  assert.equal(errado.familia("auth.currentUser.uid"), "uidCaio", "a mesma conta");
  assert.ok(!banco.emails.has("caio@gmial.com") && banco.emails.get("caio@gmail.com").uid === "uidCaio");
  assert.equal(banco.confirmacoes[banco.confirmacoes.length - 1], "caio@gmail.com");
  const caioNovo = celular(banco, "uidCaioNovo", "");
  await caioNovo.familia('entrarComEmail("caio@gmail.com", "senha-do-caio")');
  assert.equal(JSON.parse(caioNovo.rodar("JSON.stringify(lerUsuario())")).nome, "Caio");

  // esqueci a senha: o link vai para o email
  await novo.familia('esqueciASenha("ana@exemplo.com")');
  assert.deepEqual(banco.linksDeSenha, ["ana@exemplo.com"]);
});

test("conta com email: quem trocou de nome em outro aparelho entra com o email e já vem com o nome novo", async () => {
  const banco = new Banco();
  const ana = celular(banco, "uidAna", "Ana");
  comId(banco, ana, "jana");
  await ana.familia("sincronizarHistorico()");
  await ana.familia('cadastrarEmail("ana@exemplo.com", "senha-da-ana")');
  const cofre = await ana.familia('cofreDe("jana", "1234-5678")');
  // o app sincroniza sozinho logo depois de abrir: a troca só entra quando essa sincronização acaba
  // (no meio dela, este aparelho regravaria o nome antigo). Esperar um tempo fixo não basta: com a
  // máquina ocupada, ela começa atrasada.
  do await assentar(10); while (!ana.familia("ultimaSincronizacao") || ana.familia("sincronizacao"));
  // (como o trocarNome faz noutro aparelho: a identidade, o nome novo e o perfil do cofre do histórico)
  banco.gravar("uidAna", { "identidades/jana": { nome: "Ana Lu", chave: "ana lu" }, "usuarios/ana lu": { dono: "uidAna", nome: "Ana Lu", id: "jana" },
    [`historicos/${cofre}/perfil/nome`]: "Ana Lu", [`historicos/${cofre}/perfil/chave`]: "ana lu" });
  const outro = celular(banco, "uidOutro", "");
  await outro.familia('entrarComEmail("ana@exemplo.com", "senha-da-ana")');
  assert.equal(JSON.parse(outro.rodar("JSON.stringify(lerUsuario())")).nome, "Ana Lu");
  await new Promise(r => setTimeout(r, 20));
  assert.equal(banco.ler("contas/uidAna/nome"), "Ana Lu", "a conta guarda o nome de agora");
});

test("app: os dados do desafio só dependem da semente, da vez, da jogada e do dado", () => {
  const banco = new Banco();
  const ana = celular(banco, "uidAna", "Ana");
  const faces = ana.rodar("Array.from({ length: 600 }, (_, i) => faceDoDesafio(12345, i % 52, 1 + (i % 3), i % 5))");
  assert.deepEqual(faces, ana.rodar("Array.from({ length: 600 }, (_, i) => faceDoDesafio(12345, i % 52, 1 + (i % 3), i % 5))"));
  const conta = [0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 6000; i++) conta[ana.rodar(`faceDoDesafio(${i * 7919}, ${i % 52}, 1, ${i % 5})`)]++;
  for (let f = 1; f <= 6; f++) assert.ok(conta[f] > 850 && conta[f] < 1150, `a face ${f} sai em 1/6 das vezes (${conta[f]})`);
  assert.notDeepEqual(ana.rodar("[0,1,2,3,4].map(i => faceDoDesafio(1, 0, 1, i))"), ana.rodar("[0,1,2,3,4].map(i => faceDoDesafio(2, 0, 1, i))"));
});

test("app: desafio novo (dados: 2) — na mesma situação, as mesmas faces; segurando outros, cai outra coisa", () => {
  const ana = celular(new Banco(), "uidAna", "Ana");
  const faces = (semente, valores, segurados, jogada = 2) => ana.rodar(
    `JSON.stringify([0, 1, 2, 3, 4].map(d => faceDoDesafioSegurando(${semente}, 5, ${jogada}, d, ${JSON.stringify(valores)}, ${JSON.stringify(segurados)})))`);
  const nada = [false, false, false, false, false];
  const os3 = [true, true, false, false, false];
  const o5 = [false, false, true, false, false];
  assert.equal(faces(777, [3, 3, 5, 2, 6], nada, 1), faces(777, [1, 1, 1, 1, 1], nada, 1), "a 1ª rolagem é a mesma para todos");
  assert.equal(faces(777, [3, 3, 5, 2, 6], os3), faces(777, [3, 3, 1, 4, 4], os3), "segurando os mesmos (os soltos não importam)");
  // segurando outros, os dados soltos nos dois casos (o 4º e o 5º) quase nunca caem iguais
  let iguais = 0;
  for (let s = 1; s <= 300; s++) {
    const a = JSON.parse(faces(s * 7919, [3, 3, 5, 2, 6], os3)), b = JSON.parse(faces(s * 7919, [3, 3, 5, 2, 6], o5));
    if (a[3] === b[3] && a[4] === b[4]) iguais++;
  }
  assert.ok(iguais < 30, `segurando outros, cai outra coisa (${iguais} de 300 iguais)`);
  // na mesa: o desafio novo usa o que está seguro; o de antes, não
  ana.rodar(`state = {}; marcarDesafioDaTabela({ codigo: "abcdefgh", semente: 777, contra: ["Eva"], dados: 2 })`);
  ana.rodar("mesa.valores = [3, 3, 5, 2, 6]; mesa.segurados = [true, true, false, false, false]; mesa.jogada = 2");
  assert.equal(ana.rodar("faceNova(4)"), ana.rodar("faceDoDesafioSegurando(777, 0, 2, 4, mesa.valores, mesa.segurados)"));
  ana.rodar(`marcarDesafioDaTabela({ codigo: "abcdefgh", semente: 777, contra: ["Eva"] })`);
  assert.equal(ana.rodar("faceNova(4)"), ana.rodar("faceDoDesafio(777, 0, 2, 4)"), "desafio de antes: do jeito de antes");
});

test("app: desafio — quem começou e deixou passar o prazo sem terminar, desistiu", () => {
  const ana = celular(new Banco(), "uidAna", "Ana");
  comId(new Banco(), ana, "jana");
  const podio = em => JSON.parse(ana.familia(`JSON.stringify(montarPodioDoDesafio({ de: "jana", nome: "Ana", para: { jeva: true, jbia: true },
    em: ${em}, comecou: { jeva: 1 }, resultados: {} }, { valores: {} }, "abcdefgh").podio.naoTerminaram.filter(j => !j.eu))`));
  assert.deepEqual(podio("Date.now()").map(j => [j.id, !!j.desistiu, !!j.falta]), [["jeva", false, true], ["jbia", false, true]], "no prazo: ainda podem jogar");
  assert.deepEqual(podio("Date.now() - 31 * 864e5").map(j => [j.id, !!j.desistiu, !!j.falta]), [["jeva", true, false], ["jbia", false, true]],
    "passou o prazo: quem começou desistiu; quem nem começou, não jogou");
  const fechado = em => ana.familia(`montarPodioDoDesafio({ de: "jana", nome: "Ana", para: { jeva: true }, em: ${em}, resultados: {} }, { valores: {} }, "abcdefgh").fechado`);
  assert.equal(fechado("Date.now()"), false, "Eva ainda pode jogar");
  assert.equal(fechado("Date.now() - 31 * 864e5"), true, "o prazo acabou: fecha (e entra no ranking)");
});

test("app: a dica marca a quadra no Seco, segura a quadra para buscar o YAM e marca o YAM", () => {
  const banco = new Banco();
  const ana = celular(banco, "uidAna", "Ana");
  // quatro 6 na 1ª jogada: a Quadra no Seco (que só aceita a 1ª jogada)
  ana.rodar("mesa.valores = [6, 6, 2, 6, 6]; mesa.jogada = 1; mesa.segurados = [false, false, false, false, false]");
  const d0 = ana.rodar("calcularDica()");
  assert.equal(d0.tipo, "marcar");
  assert.deepEqual([d0.linha, d0.col, d0.valor], [9, 3, 44]);
  // na 2ª jogada (sem o Seco): segurar os 6 e buscar o YAM
  ana.rodar("mesa.jogada = 2");
  const d1 = ana.rodar("calcularDica()");
  assert.equal(d1.tipo, "rolar");
  assert.deepEqual([...d1.seguro], [6, 6, 6, 6]);
  assert.equal(ana.rodar("textoDaDica(calcularDica())"), "Segure 6 6 6 6 e role o outro, buscando o YAM (6).");
  ana.rodar("dicaAgora = calcularDica(); aplicarDica()");
  assert.deepEqual(JSON.parse(ana.rodar("JSON.stringify(mesa.segurados)")), [true, true, false, true, true]);
  // YAM na 3ª jogada: marcar no YAM
  ana.rodar("mesa.valores = [5, 5, 5, 5, 5]; mesa.jogada = 3");
  const d2 = ana.rodar("calcularDica()");
  assert.equal(d2.tipo, "marcar");
  assert.equal(d2.linha, 15);
  assert.equal(d2.valor, 75);
  assert.equal(ana.rodar("dicaDisponivel()"), true);
});

test("app: a dica só aparece quando pede (Ver dica), vale só para os dados de agora, e também em sala e no desafio", () => {
  const ana = celular(new Banco(), "uidAna", "Ana");
  ana.rodar("mesa.valores = [6, 6, 2, 6, 6]; mesa.jogada = 1; mesa.segurados = [false, false, false, false, false]; desenharDados()");
  assert.equal(ana.rodar("dicaPedida()"), false, "sem pedir, não aparece");
  ana.rodar("verDica()");
  assert.equal(ana.rodar("dicaPedida()"), true);
  assert.equal(ana.rodar("textoDaDica(dicaAgora)"), "Marque 44 no Q na coluna S, sem rolar de novo.");
  // segurar dados não esconde a dica; dados novos, sim
  ana.rodar("mesa.segurados = [true, true, false, true, true]; desenharDados()");
  assert.equal(ana.rodar("dicaPedida()"), true);
  ana.rodar("mesa.valores = [1, 2, 3, 4, 6]; mesa.jogada = 2; desenharDados()");
  assert.equal(ana.rodar("dicaPedida()"), false, "rolou de novo: volta o Ver dica");
  // em sala e no desafio também dá para pedir
  ana.rodar("familia.ativa = () => true; desafioDaTabela = () => ({ codigo: 'abcdefgh' })");
  assert.equal(ana.rodar("dicaDisponivel()"), true);
  ana.rodar("verDica()");
  assert.equal(ana.rodar("dicaPedida()"), true);
});

test("sala simulada: o Papai Noel (reação de Natal) chega aos outros, com o som dele, e fica no chat", async () => {
  const banco = new Banco();
  const { codigo, ana, bia } = await salaComTres(banco);
  bia.rodar("globalThis.__sons = []; tocar = nome => { __sons.push(nome); }");
  ana.familia('reagir("🎅")');
  await assentar();
  assert.equal(banco.ler(`partidas/${codigo}/jogadores/uidAna/reacao/e`), "🎅");
  assert.ok(JSON.parse(bia.rodar("JSON.stringify(__sons)")).includes("hohoho"), "Bia ouve o ho ho ho");
  assert.ok(bia.familia('mensagensDaSala().some(m => m.emoji === "🎅")'), "e a reação fica no chat");
});
