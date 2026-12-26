// O que incomoda no celular: o teclado na frente do botão, a tela que apaga no meio
// da partida, o app que recomeça do início, e os avisos repetidos.
process.env.TZ = "America/Sao_Paulo";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { carregarApp, tabelaCompleta } = require("./carregar-app.js");
const { Banco, celular, assentar } = require("./sala-simulada.js");
const { telaMinima, abrirApp } = require("./tela-minima.js");

const MINUTO = 60 * 1000;
// espera acontecer (com a máquina ocupada os relógios atrasam: um tempo fixo dava alarme falso)
async function ate(condicao) {
  for (let i = 0; i < 150 && !condicao(); i++) await assentar(20);
  return !!condicao();
}
const usuario = (nome, id) => ({ "yam-nome": nome, "yam-usuario": JSON.stringify({ nome, chave: nome.toLowerCase(), codigo: "1234-5678", id }) });

// ---------- o teclado ----------

test("Entrar em sala com nome de usuário: só o código para digitar, e completo ele já leva ao botão", () => {
  const tela = telaMinima();
  const ana = celular(new Banco(), "uidAna", "Ana", { tela, guardado: Object.entries(usuario("Ana", "jana")) });
  ana.familia('abrir("entrar")');
  assert.equal(tela.getElementById("familia-campo-nome").hidden, true, "o nome não se digita: não ocupa a janela");
  assert.match(tela.getElementById("familia-nota-nome").textContent, /^Você joga como Ana\./);
  assert.equal(tela.activeElement.id, "familia-codigo");
  tela.getElementById("familia-codigo").digitar("4821");
  assert.equal(tela.activeElement.id, "familia-codigo", "falta um número: continua digitando");
  tela.getElementById("familia-codigo").digitar("48213");
  assert.equal(tela.activeElement.id, "familia-confirmar", "completo: o teclado fecha e o botão aparece");
  ana.familia("fecharJanela()");
  ana.familia('abrir("criar")');
  assert.notEqual(tela.activeElement.tagName, "INPUT", "criando, não há o que digitar: o teclado não abre");
});

test("sem nome de usuário: o próximo do teclado leva do nome ao código, e do código ao que faltou", () => {
  const tela = telaMinima();
  const eva = celular(new Banco(), "uidEva", "", { tela });
  eva.familia('abrir("entrar")');
  assert.equal(tela.getElementById("familia-campo-nome").hidden, false);
  assert.equal(tela.activeElement.id, "familia-nome");
  tela.getElementById("familia-nome").digitar("Eva");
  tela.tecla("Enter");
  assert.equal(tela.activeElement.id, "familia-codigo");
  tela.getElementById("familia-nome").apagar();
  tela.getElementById("familia-codigo").digitar("48213");
  assert.equal(tela.activeElement.id, "familia-nome", "sem o nome, volta para ele");
  eva.familia('abrir("criar")');
  tela.getElementById("familia-nome").digitar("Eva");
  tela.tecla("Enter");
  assert.equal(tela.activeElement.id, "familia-confirmar", "criando, o ok fecha o teclado e mostra as opções");
});

test("recuperar e email: o próximo vai para o campo que falta, sem reclamar do que ainda não foi digitado", () => {
  const { app, document, id } = abrirApp();
  app.abrirRecuperar();
  id("recuperar-nome").digitar("Ana");
  document.tecla("Enter");
  assert.equal(document.activeElement.id, "recuperar-codigo");
  id("recuperar-codigo").digitar("12345678");
  assert.equal(document.activeElement.id, "recuperar-confirmar");
  app.fecharRecuperar();
  app.abrirEmail("entrar");
  id("email-campo").digitar("ana@exemplo.com");
  document.tecla("Enter");
  assert.equal(document.activeElement.id, "email-senha");
  assert.equal(id("email-erro").textContent, "");
});

test("numa casa da tabela, o Enter confirma o número", () => {
  const { casa, document, rodar } = abrirApp();
  casa("13-2").digitar("2"); // (podia ser 2 de 20 e tantos: ainda não sai sozinho)
  assert.ok(document.activeElement === casa("13-2"));
  casa("13-2").digitar("8");
  casa("5-2").focus();
  document.tecla("Enter");
  assert.ok(document.activeElement === document.body, "saiu da casa");
  assert.equal(rodar('state["13-2"]'), "8");
});

// ---------- a tela acesa ----------

function telaQueAcende() {
  const pedidos = [];
  const wakeLock = {
    request: async () => {
      const ouvintes = [];
      const acesa = { ligada: true, addEventListener: (_, f) => ouvintes.push(f), release: async () => { acesa.ligada = false; ouvintes.forEach(f => f()); } };
      pedidos.push(acesa);
      return acesa;
    }
  };
  return { wakeLock, pedidos, acesa: () => pedidos.some(p => p.ligada) };
}

test("a tela fica acesa durante a partida, e apaga como sempre fora dela ou 5 minutos sem ninguém mexer", async () => {
  const luz = telaQueAcende();
  const { app, rodar, id, casa, document } = abrirApp({ navigator: { wakeLock: luz.wakeLock } });
  const tocar = async em => { em.avisar("click"); await assentar(5); };
  await tocar(id("tela-jogo"));
  assert.equal(luz.acesa(), false, "tabela vazia: ainda não é uma partida");
  casa("9-2").digitar("44");
  await tocar(id("tela-jogo"));
  assert.equal(luz.acesa(), true);
  await tocar(id("tela-jogo"));
  assert.equal(luz.pedidos.length, 1, "já acesa: não pede de novo a cada toque");

  app.mostrarTela("tela-inicio");
  await tocar(document.body);
  assert.equal(luz.acesa(), false, "saiu do jogo");
  app.mostrarTela("tela-jogo");
  await tocar(document.body);
  assert.equal(luz.acesa(), true);

  rodar(`{ const agora = Date.now() + ${4 * MINUTO}; Date.now = () => agora; } cuidarDaTelaAcesa(false)`);
  assert.equal(luz.acesa(), true, "4 minutos: pode ser a vez dos outros");
  rodar(`{ const agora = Date.now() + ${2 * MINUTO}; Date.now = () => agora; } cuidarDaTelaAcesa(false)`);
  assert.equal(luz.acesa(), false, "esquecido na mesa: apaga");
});

test("saiu do app e voltou no meio da partida: a tela volta a ficar acesa", async () => {
  const luz = telaQueAcende();
  const { rodar, id, casa, document } = abrirApp({ navigator: { wakeLock: luz.wakeLock } });
  casa("9-2").digitar("44");
  id("tela-jogo").avisar("click");
  await assentar(5);
  document.hidden = true;
  await luz.pedidos[0].release(); // (o celular solta sozinho)
  rodar("cuidarDaTelaAcesa(false)");
  await assentar(5);
  assert.equal(luz.acesa(), false);
  document.hidden = false;
  rodar("cuidarDaTelaAcesa()");
  await assentar(5);
  assert.equal(luz.acesa(), true);
});

test("na sala, a jogada de outra pessoa conta como movimento, e o sinal de presença não", async () => {
  const banco = new Banco();
  const eva = celular(banco, "uidEva", "Eva"); // (quem cria começa)
  const codigo = await eva.familia('criar("Eva", "vez", false)');
  const ana = celular(banco, "uidAna", "Ana", { tela: telaMinima() });
  ana.rodar("globalThis.mexeram = 0; cuidarDaTelaAcesa = () => { mexeram++; }");
  await ana.familia(`entrar("${codigo}", "Ana")`);
  await eva.familia("comecarPartida()");
  assert.ok(await ate(() => ana.familia("comVez()") && ana.familia("partida.iniciada")), "começou");

  const daEva = campo => ana.familia(`partida.jogadores.uidEva.${campo}`);
  const antes = [daEva("vistoEm"), ana.familia("jogadasDaSala"), ana.rodar("mexeram")];
  eva.rodar("avisosLigados = () => true");
  eva.familia("marcarVisto()");
  assert.ok(await ate(() => daEva("vistoEm") !== antes[0]), "o sinal chegou");
  assert.deepEqual([ana.familia("jogadasDaSala"), ana.rodar("mexeram")], antes.slice(1), "só o sinal de que está com o app aberto");

  eva.marcar("9-2", 44);
  assert.ok(await ate(() => daEva("casas") === 1), "a jogada chegou");
  assert.ok(ana.rodar("mexeram") > antes[2], "a partida andou");
});

// ---------- voltar para o app ----------

// A tela em que o app abre, com o que estava guardado no celular.
function telaAoAbrir(armazenado) {
  const document = telaMinima();
  const solto = f => (...a) => { const t = f(...a); t.unref(); return t; };
  const { rodar } = carregarApp({ armazenado, extras: { document, performance, scrollTo() {}, requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    setTimeout: solto(setTimeout), setInterval: solto(setInterval) } });
  return rodar("telas.find(t => !document.getElementById(t).hidden)");
}

test("o celular fechou o app no meio da partida: ele abre na partida, se faz pouco tempo", () => {
  const pelaMetade = { "yam": JSON.stringify({ "9-2": "44" }) };
  const ha = minutos => ({ "yam-estava-jogando": String(Date.now() - minutos * MINUTO) });
  assert.equal(telaAoAbrir({ ...pelaMetade, ...ha(3) }), "tela-jogo");
  assert.equal(telaAoAbrir({ ...pelaMetade, ...ha(45) }), "tela-inicio", "faz tempo: a tela inicial, com o Continuar partida");
  assert.equal(telaAoAbrir({ ...pelaMetade, "yam-estava-jogando": "0" }), "tela-inicio", "saiu de outra tela");
  assert.equal(telaAoAbrir(pelaMetade), "tela-inicio");
  assert.equal(telaAoAbrir({ "yam": JSON.stringify(tabelaCompleta()), ...ha(3) }), "tela-inicio", "a partida já tinha terminado");
  assert.equal(telaAoAbrir(ha(3)), "tela-inicio", "sem nada marcado");
});

test("ao sair do app, fica anotado se a pessoa estava no jogo", () => {
  const r = abrirApp();
  r.app.anotarSeEstavaJogando();
  assert.ok(Date.now() - Number(r.armazenado.get("yam-estava-jogando")) < 5000);
  r.app.mostrarTela("tela-inicio");
  r.app.anotarSeEstavaJogando();
  assert.equal(r.armazenado.get("yam-estava-jogando"), "0");
});

// ---------- avisos ----------

test("a sugestão de ligar os avisos não volta a cada sala: no máximo uma vez por semana, e só com o jogo aberto", async () => {
  const ana = celular(new Banco(), "uidAna", "Ana", { tela: telaMinima() });
  ana.rodar('avisosSuportados = () => true; globalThis.Notification = { permission: "default" }');
  const sugestoes = () => ana.legendas.filter(l => /Quer ser avisado/.test(l[0])).length;
  const novaSala = async (tela = "tela-jogo") => {
    await ana.familia('criar("Ana", "vez", true)');
    ana.app.mostrarTela(tela);
    await assentar();
    ana.familia("largarSala()");
  };
  await novaSala("tela-inicio");
  assert.equal(sugestoes(), 0, "na tela inicial a caixa ficaria em cima dos botões");
  await novaSala();
  assert.ok(await ate(() => sugestoes() === 1));
  await novaSala();
  assert.equal(sugestoes(), 1, "outra sala no mesmo dia: não pergunta de novo");
  ana.armazenado.set("yam-sugeriu-avisos", String(Date.now() - 8 * 24 * 60 * MINUTO));
  await novaSala();
  assert.ok(await ate(() => sugestoes() === 2), "passada a semana, sugere de novo");
});

test("ao abrir o app, os avisos que ele mandou saem da central do celular", async () => {
  let naCentral = 3;
  const serviceWorker = { ready: Promise.resolve({ getNotifications: async () => Array.from({ length: naCentral }, () => ({ close() { naCentral--; } })) }),
    register: async () => ({}), addEventListener() {} };
  const extras = { navigator: { serviceWorker }, PushManager: {}, Notification: { permission: "granted" } };
  abrirApp({ armazenado: { "yam-avisos": "0" }, ...extras });
  await assentar(10);
  assert.equal(naCentral, 3, "avisos desligados: não mexe");
  abrirApp({ armazenado: { "yam-avisos": "1" }, ...extras });
  await assentar(10);
  assert.equal(naCentral, 0);
});
