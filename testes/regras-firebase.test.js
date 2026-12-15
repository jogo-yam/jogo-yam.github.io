// As regras do Firebase (firebase-regras.json) de verdade, no simulador do
// Firebase. Só roda no GitHub (job "regras" em .github/workflows/testes.yml),
// onde o simulador sobe com:
//   npx firebase-tools emulators:exec --only database --project demo-yam "node --test testes/regras-firebase.test.js"
// Sem o simulador (node --test aqui no PC), os testes são pulados.
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const HOST = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
const NS = "demo-yam-default-rtdb";
const pular = !HOST && "sem o simulador do Firebase (roda no GitHub)";
const DIA = 24 * 60 * 60 * 1000;

// Login de mentira: o simulador aceita um token sem assinatura.
function tokenDe(uid) {
  const b64 = o => Buffer.from(JSON.stringify(o)).toString("base64url");
  const agora = Math.floor(Date.now() / 1000);
  return [b64({ alg: "none", typ: "JWT" }), b64({
    iss: "https://securetoken.google.com/demo-yam", aud: "demo-yam", iat: agora, exp: agora + 3600, auth_time: agora,
    sub: uid, user_id: uid, firebase: { sign_in_provider: "anonymous", identities: {} }
  }), ""].join(".");
}

async function pedir(quem, metodo, caminho, valor) {
  // admin: "Bearer owner" (passa por cima das regras); os outros, com o login no ?auth=
  const login = quem === "admin" ? "" : `&auth=${tokenDe(quem)}`;
  const r = await fetch(`http://${HOST}/${caminho}.json?ns=${NS}${login}`, {
    method: metodo,
    headers: quem === "admin" ? { Authorization: "Bearer owner" } : {},
    body: valor === undefined ? undefined : JSON.stringify(valor)
  });
  if (metodo === "GET" && r.ok) return r.json();
  return r.ok ? "ok" : r.status === 401 || r.status === 403 ? "negado" : `erro ${r.status}: ${await r.text()}`;
}
const gravar = (quem, caminho, valor) => pedir(quem, "PUT", caminho, valor);
const mudar = (quem, caminho, valor) => pedir(quem, "PATCH", caminho, valor);
const apagar = (quem, caminho) => pedir(quem, "DELETE", caminho);
const ler = (quem, caminho) => pedir(quem, "GET", caminho);

const segredo = () => crypto.randomBytes(32).toString("hex");
let n = 0;
const novoCodigo = () => String(10000 + (++n));

before(async () => {
  if (pular) return;
  const regras = fs.readFileSync(path.join(__dirname, "..", "firebase-regras.json"), "utf8");
  const r = await fetch(`http://${HOST}/.settings/rules.json?ns=${NS}`, {
    method: "PUT", headers: { Authorization: "Bearer owner" }, body: regras
  });
  assert.ok(r.ok, `carregar as regras: ${r.status} ${await r.text()}`);
});

// Sala com quem criou (Ana, nome de usuário "ana") e Bia dentro.
async function salaDaAna(extra = {}) {
  const codigo = novoCodigo();
  await gravar("admin", `usuarios/ana`, { dono: "uidAna", segredo: "a".repeat(64), nome: "Ana" });
  await gravar("admin", `partidas/${codigo}`, {
    criador: "uidAna", criadaEm: Date.now(), iniciada: true,
    nomes: { ana: "uidAna", bia: "uidBia" },
    jogadores: {
      uidAna: { nome: "Ana", chave: "ana", casas: 1, base: 0, entrouEm: 1 },
      uidBia: { nome: "Bia", chave: "bia", casas: 0, base: 0, entrouEm: 2 }
    },
    ...extra
  });
  return codigo;
}

test("regras: nome de usuário novo, recuperado só com o mesmo segredo", { skip: pular }, async () => {
  const s = segredo();
  assert.equal(await gravar("u1", "usuarios/carla", { dono: "u1", segredo: s, nome: "Carla" }), "ok");
  assert.equal(await gravar("u2", "usuarios/carla", { dono: "u2", segredo: segredo(), nome: "Carla" }), "negado", "sem o segredo");
  assert.equal(await gravar("u2", "usuarios/carla", { dono: "u2", segredo: s, nome: "Carla" }), "ok", "com o código");
  assert.equal(await gravar("u3", "usuarios/carla", { dono: "u2", segredo: s, nome: "Carla" }), "negado", "dono tem de ser quem grava");
  assert.equal(await gravar("u4", "usuarios/dora", { dono: "u4", segredo: "curto", nome: "Dora" }), "negado", "segredo de 64");
  assert.equal(await apagar("u1", "usuarios/carla"), "negado", "quem não é mais dono não apaga");
  assert.equal(await apagar("u2", "usuarios/carla"), "ok");
});

test("regras: cada um só grava no próprio jogador, sempre com nome e números inteiros", { skip: pular }, async () => {
  const codigo = await salaDaAna();
  const eu = `partidas/${codigo}/jogadores/uidBia`;
  assert.equal(await mudar("uidBia", eu, { casas: 2 }), "ok");
  assert.equal(await mudar("uidAna", eu, { casas: 3 }), "negado", "no jogador dos outros, não");
  assert.equal(await mudar("uidBia", eu, { casas: -1 }), "negado");
  assert.equal(await mudar("uidBia", eu, { casas: 53 }), "negado");
  assert.equal(await mudar("uidBia", eu, { base: 1.5 }), "negado");
  assert.equal(await mudar("uidBia", eu, { pulos: { uidAna: -2 } }), "negado");
  assert.equal(await gravar("uidBia", eu, { casas: 1 }), "negado", "sem nome é fantasma");
  assert.equal(await apagar("uidBia", eu), "ok", "sair da sala");
});

test("regras: quem desiste da sala fica marcado (só o próprio, uma vez, com o nome dele na sala)", { skip: pular }, async () => {
  const codigo = await salaDaAna();
  const em = { ".sv": "timestamp" };
  const desistiu = uid => `partidas/${codigo}/desistiram/${uid}`;
  assert.equal(await mudar("uidBia", `partidas/${codigo}/jogadores/uidBia`, { dadosDaVez: { valores: [1, 2, 3, 4, 5], segurados: [true, false, false, false, false], jogada: 2, casas: 0 } }),
    "ok", "a sala guarda os dados da vez");
  assert.equal(await gravar("uidAna", desistiu("uidBia"), { nome: "Bia", em }), "negado", "não marca os outros");
  assert.equal(await gravar("uidBia", desistiu("uidBia"), { nome: "Outra", em }), "negado", "com o nome dela na sala");
  assert.equal(await gravar("uidBia", desistiu("uidBia"), { nome: "Bia", em: 5 }), "negado", "com a hora do servidor");
  assert.equal(await gravar("uidBia", desistiu("uidBia"), { nome: "Bia", em, extra: 1 }), "negado");
  assert.equal(await gravar("uidX", desistiu("uidX"), { nome: "X", em }), "negado", "só quem está na sala");
  assert.equal(await gravar("uidBia", desistiu("uidBia"), { nome: "Bia", id: "jbia", em }), "ok");
  assert.equal(await gravar("uidBia", desistiu("uidBia"), { nome: "Bia", em }), "negado", "uma vez só");
  assert.equal(await apagar("uidBia", desistiu("uidBia")), "negado", "nem apaga");
  assert.equal(await apagar("uidBia", `partidas/${codigo}/jogadores/uidBia`), "ok", "e sai da sala");
  assert.equal(await ler("uidAna", `${desistiu("uidBia")}/nome`), "Bia", "quem fica vê");
});

test("regras: o nome na sala é de quem é dono do nome de usuário (e passa para o outro aparelho)", { skip: pular }, async () => {
  const codigo = await salaDaAna();
  const nome = `partidas/${codigo}/nomes/ana`;
  assert.equal(await gravar("uidX", nome, "uidX"), "negado", "outro aparelho sem o nome de usuário");
  assert.equal(await gravar("uidX", `partidas/${codigo}/nomes/xis`, "uidX"), "negado", "entrar sem nome de usuário");
  await gravar("admin", "usuarios/ana/dono", "uidAnaTablet"); // Ana recuperou o nome no tablet
  assert.equal(await gravar("uidAnaTablet", nome, "uidAnaTablet"), "ok", "o tablet assume o nome");
  assert.equal(await gravar("uidAna", nome, "uidAna"), "negado", "o celular antigo não toma de volta");
  assert.equal(await gravar("uidAnaTablet", nome, "uidX"), "negado", "nem grava o nome para outra pessoa");
  assert.equal(await apagar("uidX", nome), "negado");
  assert.equal(await apagar("uidAnaTablet", nome), "ok");
});

test("regras: quem criou a sala passa para o outro aparelho só pelo dono do nome de usuário", { skip: pular }, async () => {
  const codigo = await salaDaAna();
  const criador = `partidas/${codigo}/criador`;
  assert.equal(await gravar("uidBia", criador, "uidBia"), "negado", "outra pessoa não vira quem criou");
  assert.equal(await mudar("uidBia", `partidas/${codigo}`, { encerrada: true }), "negado", "nem encerra");
  assert.equal(await gravar("uidAnaTablet", criador, "uidAnaTablet"), "negado", "antes de recuperar o nome de usuário");
  await gravar("admin", "usuarios/ana/dono", "uidAnaTablet");
  assert.equal(await gravar("uidAnaTablet", criador, "uidBia"), "negado", "só para si mesmo");
  assert.equal(await gravar("uidAnaTablet", criador, "uidAnaTablet"), "ok", "o tablet da Ana vira quem criou");
  assert.equal(await gravar("uidAna", criador, "uidAna"), "negado", "o celular antigo não volta a ser");
  assert.equal(await gravar("uidAnaTablet", `partidas/${codigo}/iniciada`, false), "ok", "e o tablet manda na sala");
  assert.equal(await gravar("uidAnaTablet", `partidas/${codigo}/encerrada`, true), "ok");
  assert.equal(await apagar("uidAnaTablet", criador), "negado", "ninguém apaga quem criou");
  // sala nova: o primeiro a gravar é quem criou
  const nova = novoCodigo();
  assert.equal(await gravar("uidZ", `partidas/${nova}/criador`, "uidZ"), "ok");
  assert.equal(await gravar("uidZ", `partidas/${nova}/criadaEm`, { ".sv": "timestamp" }), "ok");
  assert.equal(await gravar("uidW", `partidas/${nova}/criadaEm`, 1), "negado", "a data não muda");
});

test("regras: a sala inteira só pode ser apagada depois de 3 dias", { skip: pular }, async () => {
  const nova = await salaDaAna();
  assert.equal(await apagar("uidAna", `partidas/${nova}`), "negado");
  const velha = await salaDaAna({ criadaEm: Date.now() - 3 * DIA - 60000 });
  assert.equal(await apagar("uidQualquer", `partidas/${velha}`), "ok", "qualquer um apaga a vencida");
});

test("regras: lista de salas abertas (só quem criou põe; sai quando a sala vence ou some)", { skip: pular }, async () => {
  const codigo = await salaDaAna();
  assert.equal(await gravar("uidBia", `abertas/${codigo}`, true), "negado", "quem não criou não põe");
  assert.equal(await gravar("uidAna", `abertas/${codigo}`, "x"), "negado", "só true");
  assert.equal(await gravar("uidAna", `abertas/${codigo}`, true), "ok");
  assert.equal(await gravar("uidAna", "abertas/123", true), "negado", "código de 5 números");
  assert.deepEqual(Object.keys(await ler("uidQualquer", "abertas")).includes(codigo), true, "qualquer um com login lê a lista");
  assert.equal(await apagar("uidBia", `abertas/${codigo}`), "negado", "sala aberta fica na lista");
  await gravar("admin", `partidas/${codigo}/criadaEm`, Date.now() - 3 * DIA - 60000);
  assert.equal(await apagar("uidQualquer", `abertas/${codigo}`), "ok", "vencida: sai da lista");
  const outra = await salaDaAna();
  assert.equal(await gravar("uidAna", `abertas/${outra}`, true), "ok");
  await apagar("admin", `partidas/${outra}`);
  assert.equal(await apagar("uidQualquer", `abertas/${outra}`), "ok", "sala que sumiu: sai da lista");
});

test("regras: ranking só do dono do nome de usuário, com total possível", { skip: pular }, async () => {
  await gravar("admin", "usuarios/eva", { dono: "uidEva", segredo: "e".repeat(64), nome: "Eva" });
  const linha = total => ({ nome: "Eva", total, data: "2026-11-26" });
  assert.equal(await gravar("uidEva", "ranking/eva", linha(300)), "ok");
  assert.equal(await gravar("uidX", "ranking/eva", linha(300)), "negado");
  assert.equal(await gravar("uidEva", "ranking/eva", linha(5000)), "negado", "acima do máximo");
});

test("regras: histórico na nuvem só em cofre de 64 letras", { skip: pular }, async () => {
  const cofre = "f".repeat(64);
  assert.equal(await gravar("u1", `historicos/${cofre}/123`, { id: 123, data: "2026-11-26", total: 200 }), "ok");
  assert.equal(await gravar("u1", "historicos/curto/123", { id: 123, data: "2026-11-26", total: 200 }), "negado");
  assert.equal(await gravar("u1", `historicos/${cofre}/abc`, { id: 1, data: "x", total: 1 }), "negado", "id só números");
});

test("regras: sem login, nada", { skip: pular }, async () => {
  const r = await fetch(`http://${HOST}/abertas.json?ns=${NS}`);
  assert.equal(r.ok, false);
});

test("regras: convite só de quem está na sala, com o próprio nome, e de amigo; quem foi convidado lê e apaga", { skip: pular }, async () => {
  const codigo = await salaDaAna();
  await gravar("admin", "identidades/jcaio", { nome: "Caio", chave: "caio" });
  await gravar("admin", "usuarios/caio", { dono: "uidCaio", segredo: "c".repeat(64), nome: "Caio" });
  await gravar("admin", "identidades/jbia", { nome: "Bia", chave: "bia" });
  await gravar("admin", "usuarios/bia", { dono: "uidBia", segredo: "b".repeat(64), nome: "Bia" });
  const convite = (de, uid, extra = {}) => ({ de, deUid: uid, em: { ".sv": "timestamp" }, deId: "jbia", ...extra });
  assert.equal(await gravar("uidBia", `convites/jcaio/${codigo}`, convite("Bia", "uidBia")), "negado", "Bia ainda não é amiga do Caio");
  await gravar("admin", "amigos/jcaio/jbia", true);
  await gravar("admin", "amigos/jbia/jcaio", true);
  assert.equal(await gravar("uidBia", `convites/jcaio/${codigo}`, convite("Bia", "uidBia", { deId: undefined })), "negado", "sem dizer quem convida, não");
  await gravar("admin", "identidades/jana", { nome: "Ana", chave: "ana" });
  await gravar("admin", "amigos/jcaio/jana", true);
  assert.equal(await gravar("uidBia", `convites/jcaio/${codigo}`, convite("Bia", "uidBia", { deId: "jana" })), "negado", "com a identidade de outra pessoa, não");
  const caminho = `convites/jcaio/${codigo}`;
  assert.equal(await gravar("uidX", caminho, convite("Xis", "uidX")), "negado", "quem não está na sala não convida");
  assert.equal(await gravar("uidBia", caminho, convite("Ana", "uidBia")), "negado", "com o nome de outra pessoa, não");
  assert.equal(await gravar("uidBia", caminho, convite("Bia", "uidAna")), "negado", "deUid tem de ser quem grava");
  assert.equal(await gravar("uidBia", caminho, { ...convite("Bia", "uidBia"), em: 5 }), "negado", "a hora é a do servidor");
  assert.equal(await gravar("uidBia", caminho, convite("Bia", "uidBia", { lixo: 1 })), "negado", "só os campos do convite");
  assert.equal(await gravar("uidBia", `convites/jninguem/${codigo}`, convite("Bia", "uidBia")), "negado", "só para quem tem nome no app");
  assert.equal(await gravar("uidBia", caminho, convite("Bia", "uidBia")), "ok");
  assert.equal((await ler("uidQualquer", caminho)).de, "Bia", "com login, lê");
  assert.equal(await apagar("uidX", caminho), "negado", "outra pessoa não apaga um convite novo");
  assert.equal(await apagar("uidCaio", caminho), "ok", "quem foi convidado (dono do nome) apaga");
  assert.equal(await gravar("uidBia", caminho, convite("Bia", "uidBia")), "ok");
  assert.equal(await apagar("uidBia", caminho), "ok", "quem convidou desfaz");
  // sala que já acabou: não convida
  const acabou = await salaDaAna({ revelada: true });
  assert.equal(await gravar("uidBia", `convites/jcaio/${acabou}`, convite("Bia", "uidBia")), "negado");
  // convite velho (mais de 6 h): qualquer um tira (o servidor limpa todo dia)
  await gravar("admin", caminho, { de: "Bia", deUid: "uidBia", em: Date.now() - 7 * 60 * 60 * 1000 });
  assert.equal(await apagar("uidX", caminho), "ok");
});

test("regras: avisos do convite só no próprio aparelho, de quem é dono do nome", { skip: pular }, async () => {
  await gravar("admin", "identidades/jdani", { nome: "Dani", chave: "dani" });
  await gravar("admin", "usuarios/dani", { dono: "uidDani", segredo: "d".repeat(64), nome: "Dani" });
  const inscricao = { endpoint: "https://fcm.googleapis.com/wp/x", p256dh: "BAbc", auth: "xyz", em: { ".sv": "timestamp" } };
  assert.equal(await gravar("uidDani", "avisos/jdani/uidDani", inscricao), "ok");
  assert.equal(await gravar("uidX", "avisos/jdani/uidX", inscricao), "negado", "quem não é dono do nome");
  assert.equal(await gravar("uidX", "avisos/jdani/uidDani", inscricao), "negado", "no aparelho dos outros");
  assert.equal(await gravar("uidDani", "avisos/jdani/uidDani", { ...inscricao, endpoint: "http://x" }), "negado", "só https");
  assert.equal(await gravar("uidDani", "avisos/jdani/uidDani", { ...inscricao, lixo: 1 }), "negado");
  assert.equal((await ler("uidQualquer", "avisos/jdani")).uidDani.endpoint, inscricao.endpoint, "com login, lê (o servidor de avisos)");
  await gravar("admin", "usuarios/dani/dono", "uidDaniTablet"); // o nome foi para o tablet
  assert.equal(await apagar("uidDani", "avisos/jdani/uidDani"), "ok", "o próprio aparelho sempre pode apagar");
});

test("regras: amigos — pedir, aceitar (os dois lados), recusar, cancelar e desfazer, só o dono do nome", { skip: pular }, async () => {
  await gravar("admin", "identidades/jgil", { nome: "Gil", chave: "gil" });
  await gravar("admin", "usuarios/gil", { dono: "uidGil", segredo: "1".repeat(64), nome: "Gil" });
  await gravar("admin", "identidades/jhel", { nome: "Hel", chave: "hel" });
  await gravar("admin", "usuarios/hel", { dono: "uidHel", segredo: "2".repeat(64), nome: "Hel" });
  const pedido = (nome = "Gil", extra = {}) => ({ nome, em: { ".sv": "timestamp" }, ...extra });

  // sem pedido, ninguém vira amigo sozinho
  assert.equal(await gravar("uidGil", "amigos/jgil/jhel", true), "negado");
  assert.equal(await gravar("uidGil", "amigos/jhel/jgil", true), "negado");
  // o pedido: só o dono do nome, com o próprio nome e a hora do servidor
  assert.equal(await gravar("uidX", "pedidosAmizade/jhel/jgil", pedido()), "negado", "quem não é o Gil");
  assert.equal(await gravar("uidGil", "pedidosAmizade/jhel/jgil", pedido("Outro")), "negado", "com outro nome");
  assert.equal(await gravar("uidGil", "pedidosAmizade/jhel/jgil", pedido("Gil", { em: 5 })), "negado", "a hora é a do servidor");
  assert.equal(await gravar("uidGil", "pedidosAmizade/jhel/jgil", pedido("Gil", { lixo: 1 })), "negado", "só os campos do pedido");
  assert.equal(await gravar("uidGil", "pedidosAmizade/jgil/jgil", pedido()), "negado", "para si mesmo");
  assert.equal(await gravar("uidGil", "pedidosAmizade/jninguem/jgil", pedido()), "negado", "para quem não tem nome no app");
  assert.equal(await gravar("uidGil", "pedidosAmizade/jhel/jgil", pedido()), "ok");
  assert.equal((await ler("uidQualquer", "pedidosAmizade/jhel")).jgil.nome, "Gil", "com login, lê");
  // quem pediu não aceita o próprio pedido
  assert.equal(await gravar("uidGil", "amigos/jgil/jhel", true), "negado");
  // quem recebeu aceita: os dois lados de uma vez, e o pedido sai
  const aceitar = { "amigos/jhel/jgil": true, "amigos/jgil/jhel": true, "pedidosAmizade/jhel/jgil": null, "pedidosAmizade/jgil/jhel": null };
  assert.equal(await mudar("uidX", "", aceitar), "negado", "outra pessoa não aceita");
  assert.equal(await mudar("uidHel", "", aceitar), "ok");
  assert.equal(await ler("uidGil", "amigos/jgil/jhel"), true);
  assert.equal(await gravar("uidGil", "pedidosAmizade/jhel/jgil", pedido()), "negado", "já são amigos");
  assert.equal(await gravar("uidGil", "amigos/jgil/jhel", true), "ok", "regravar o próprio lado (o outro já tem)");
  // desfazer: só um dos dois, e apaga os dois lados
  assert.equal(await apagar("uidX", "amigos/jgil/jhel"), "negado");
  assert.equal(await mudar("uidGil", "", { "amigos/jgil/jhel": null, "amigos/jhel/jgil": null }), "ok");
  assert.equal(await gravar("uidGil", "amigos/jgil/jhel", true), "negado", "desfeito: não volta sozinho");
  // recusar (quem recebeu) e cancelar (quem pediu)
  assert.equal(await gravar("uidGil", "pedidosAmizade/jhel/jgil", pedido()), "ok");
  assert.equal(await apagar("uidX", "pedidosAmizade/jhel/jgil"), "negado");
  assert.equal(await apagar("uidHel", "pedidosAmizade/jhel/jgil"), "ok", "Hel recusa");
  assert.equal(await gravar("uidGil", "pedidosAmizade/jhel/jgil", pedido()), "ok");
  assert.equal(await apagar("uidGil", "pedidosAmizade/jhel/jgil"), "ok", "Gil cancela");
  // o nome foi para outro aparelho: o antigo não mexe mais
  await gravar("admin", "usuarios/gil/dono", "uidGilTablet");
  assert.equal(await gravar("uidGil", "pedidosAmizade/jhel/jgil", pedido()), "negado");
  assert.equal(await gravar("uidGilTablet", "pedidosAmizade/jhel/jgil", pedido()), "ok");
});

test("regras: presença (online) só no próprio aparelho, de quem é dono do nome; com login, lê", { skip: pular }, async () => {
  await gravar("admin", "identidades/jivo", { nome: "Ivo", chave: "ivo" });
  await gravar("admin", "usuarios/ivo", { dono: "uidIvo", segredo: "3".repeat(64), nome: "Ivo" });
  const agora = { on: true, em: { ".sv": "timestamp" } };
  assert.equal(await gravar("uidIvo", "presenca/jivo/uidIvo", agora), "ok");
  assert.equal(await mudar("uidIvo", "presenca/jivo/uidIvo", { on: false }), "ok", "minimizou");
  assert.equal(await gravar("uidX", "presenca/jivo/uidX", agora), "negado", "quem não é dono do nome");
  assert.equal(await gravar("uidX", "presenca/jivo/uidIvo", agora), "negado", "no aparelho dos outros");
  assert.equal(await gravar("uidIvo", "presenca/jivo/uidIvo", { on: "sim", em: 1 }), "negado");
  assert.equal(await gravar("uidIvo", "presenca/jivo/uidIvo", { ...agora, lixo: 1 }), "negado");
  assert.equal((await ler("uidQualquer", "presenca/jivo")).uidIvo.on, false, "com login, lê");
  await gravar("admin", "usuarios/ivo/dono", "uidIvoTablet");
  assert.equal(await gravar("uidIvo", "presenca/jivo/uidIvo", agora), "negado", "o nome foi para o tablet");
  assert.equal(await apagar("uidIvo", "presenca/jivo/uidIvo"), "ok", "o próprio aparelho sempre pode apagar");
});

test("regras: bloquear (só o dono do nome lê e grava) barra pedido de amizade e convite", { skip: pular }, async () => {
  await gravar("admin", "identidades/jjo", { nome: "Jo", chave: "jo" });
  await gravar("admin", "usuarios/jo", { dono: "uidJo", segredo: "4".repeat(64), nome: "Jo" });
  await gravar("admin", "identidades/jka", { nome: "Ka", chave: "ka" });
  await gravar("admin", "usuarios/ka", { dono: "uidKa", segredo: "5".repeat(64), nome: "Ka" });
  assert.equal(await gravar("uidKa", "bloqueados/jjo/jka", true), "negado", "só o dono bloqueia");
  assert.equal(await gravar("uidJo", "bloqueados/jjo/jjo", true), "negado", "a si mesmo, não");
  assert.equal(await gravar("uidJo", "bloqueados/jjo/jka", true), "ok");
  assert.equal(await ler("uidKa", "bloqueados/jjo"), "negado", "a lista é só de quem bloqueou");
  assert.deepEqual(await ler("uidJo", "bloqueados/jjo"), { jka: true });
  const pedido = { nome: "Ka", em: { ".sv": "timestamp" } };
  assert.equal(await gravar("uidKa", "pedidosAmizade/jjo/jka", pedido), "negado", "bloqueado não pede amizade");
  assert.equal(await apagar("uidJo", "bloqueados/jjo/jka"), "ok", "desbloquear");
  assert.equal(await gravar("uidKa", "pedidosAmizade/jjo/jka", pedido), "ok");
});

test("regras: denúncia — do dono do nome, com motivo; ninguém lê pelo app", { skip: pular }, async () => {
  await gravar("admin", "identidades/jle", { nome: "Le", chave: "le" });
  await gravar("admin", "usuarios/le", { dono: "uidLe", segredo: "6".repeat(64), nome: "Le" });
  const denuncia = { motivo: "mensagens", nome: "Mau", sala: "12345", mensagens: "xingou", em: { ".sv": "timestamp" } };
  assert.equal(await gravar("uidLe", "denuncias/jmau/jle", denuncia), "ok");
  assert.equal(await gravar("uidX", "denuncias/jmau/jle", denuncia), "negado", "em nome de outro");
  assert.equal(await gravar("uidLe", "denuncias/jmau/jle", { ...denuncia, motivo: "qualquer" }), "negado");
  assert.equal(await gravar("uidLe", "denuncias/jle/jle", denuncia), "negado", "a si mesmo");
  assert.equal(await ler("uidLe", "denuncias/jmau"), "negado");
  assert.equal(await apagar("uidLe", "denuncias/jmau/jle"), "negado", "não apaga a denúncia");
});

test("regras: excluir a conta — o dono apaga tudo do nome numa gravação só", { skip: pular }, async () => {
  await gravar("admin", "usuarios/mi", { dono: "uidMi", segredo: "7".repeat(64), nome: "Mi", id: "jmi" });
  await gravar("admin", "identidades/jmi", { nome: "Mi", chave: "mi" });
  await gravar("admin", "identidades/jno", { nome: "No", chave: "no" });
  await gravar("admin", "fotos/jmi", { chave: "mi", img: "", em: 1 });
  await gravar("admin", "ranking/mi", { nome: "Mi", total: 300, data: "2026-12-01" });
  await gravar("admin", "amigos/jmi/jno", true);
  await gravar("admin", "amigos/jno/jmi", true);
  await gravar("admin", "avisos/jmi/uidMiTablet", { endpoint: "https://x", p256dh: "a", auth: "b", em: 1 });
  await gravar("admin", "presenca/jmi/uidMiTablet", { on: false, em: 1 });
  await gravar("admin", "bloqueados/jmi/jzz", true);
  const cofre = "c".repeat(64);
  await gravar("admin", `historicos/${cofre}/123`, { id: 123, data: "2026-12-01", total: 300 });
  const tudo = {
    "usuarios/mi": null, "ranking/mi": null, "identidades/jmi": null, "fotos/jmi": null,
    "amigos/jmi/jno": null, "amigos/jno/jmi": null, "avisos/jmi/uidMiTablet": null,
    "presenca/jmi/uidMiTablet": null, "bloqueados/jmi/jzz": null, [`historicos/${cofre}/123`]: null
  };
  assert.equal(await mudar("uidX", "", tudo), "negado", "quem não é o dono");
  assert.equal(await apagar("uidX", "identidades/jmi"), "negado");
  assert.equal(await mudar("uidMi", "", tudo), "ok");
  assert.equal(await ler("admin", "usuarios/mi"), null);
  assert.equal(await ler("admin", "identidades/jmi"), null);
  assert.equal(await ler("admin", "amigos/jno"), null, "sai também da lista do amigo");
});

test("regras: presença parada há mais de 30 dias, qualquer um com login apaga (a limpeza do servidor)", { skip: pular }, async () => {
  await gravar("admin", "presenca/jpa/velho", { on: false, em: Date.now() - 40 * 24 * 60 * 60 * 1000 });
  await gravar("admin", "presenca/jpa/novo", { on: true, em: Date.now() - 60000 });
  assert.equal(await apagar("uidServidor", "presenca/jpa/velho"), "ok");
  assert.equal(await apagar("uidServidor", "presenca/jpa/novo"), "negado");
});

test("regras: conta com email — só a própria conta lê e grava, e só com o nome de que é dona", { skip: pular }, async () => {
  await gravar("admin", "usuarios/lu", { dono: "uidLu", segredo: "7".repeat(64), nome: "Lu", id: "jlu" });
  const conta = { chave: "lu", nome: "Lu", codigo: "1234-5678", id: "jlu" };
  assert.equal(await gravar("uidLu", "contas/uidLu", conta), "ok");
  assert.equal(await ler("uidLu", "contas/uidLu/codigo"), "1234-5678");
  assert.equal(await ler("uidZe", "contas/uidLu"), "negado", "a conta dos outros não se lê");
  assert.equal(await gravar("uidZe", "contas/uidLu", conta), "negado", "nem se grava");
  assert.equal(await gravar("uidZe", "contas/uidZe", conta), "negado", "só com o nome de que é dona");
  assert.equal(await gravar("uidLu", "contas/uidLu", { ...conta, codigo: "12345678" }), "negado", "código no formato 0000-0000");
  assert.equal(await gravar("uidLu", "contas/uidLu", { ...conta, senha: "x" }), "negado", "nada além do combinado");
  assert.equal(await apagar("uidLu", "contas/uidLu"), "ok");
});

test("regras: desafio — só o dono cria, para amigos; cada um grava o próprio resultado uma vez", { skip: pular }, async () => {
  await gravar("admin", "usuarios/ra", { dono: "uidRa", segredo: "8".repeat(64), nome: "Ra", id: "jra" });
  await gravar("admin", "identidades/jra", { nome: "Ra", chave: "ra" });
  await gravar("admin", "usuarios/sa", { dono: "uidSa", segredo: "9".repeat(64), nome: "Sa", id: "jsa" });
  await gravar("admin", "identidades/jsa", { nome: "Sa", chave: "sa" });
  await gravar("admin", "identidades/jte", { nome: "Te", chave: "te" });
  await gravar("admin", "amigos/jra/jsa", true);
  const em = { ".sv": "timestamp" };
  const desafio = { de: "jra", nome: "Ra", semente: 123456, em, para: { jsa: true } };
  const recebido = { deId: "jra", nome: "Ra", em };
  assert.equal(await mudar("uidSa", "", { "desafios/abcd2345": desafio }), "negado", "em nome de outro");
  assert.equal(await mudar("uidRa", "", { "desafios/abcd2345": { ...desafio, para: { jte: true } } }), "negado", "só para amigos");
  assert.equal(await mudar("uidRa", "", { "desafios/ABCD": desafio }), "negado", "código fora do jeito");
  assert.equal(await mudar("uidRa", "", { "desafios/abcd2345": desafio, "desafiosRecebidos/jsa/abcd2345": recebido }), "ok");
  assert.equal(await mudar("uidRa", "", { "desafios/abcd2345": desafio }), "negado", "não troca a semente depois");
  assert.equal(await gravar("uidRa", "desafiosRecebidos/jte/abcd2345", recebido), "negado", "só a quem foi desafiado");
  assert.equal(await ler("uidSa", "desafiosRecebidos/jsa/abcd2345/deId"), "jra");
  assert.equal(await ler("uidRa", "desafiosRecebidos/jsa"), "negado", "a lista é só de quem recebeu");
  const resultado = { nome: "Sa", total: 700, em };
  assert.equal(await gravar("uidRa", "desafios/abcd2345/resultados/jsa", resultado), "negado", "o resultado é de cada um");
  assert.equal(await gravar("uidSa", "desafios/abcd2345/resultados/jsa", { ...resultado, total: 5000 }), "negado");
  assert.equal(await gravar("uidSa", "desafios/abcd2345/resultados/jsa", resultado), "ok");
  assert.equal(await gravar("uidSa", "desafios/abcd2345/resultados/jsa", { ...resultado, total: 900 }), "negado", "uma vez só");
  assert.equal(await gravar("uidRa", "desafios/abcd2345/resultados/jra", { nome: "Ra", total: 650, em, valores: { "x": "1" } }), "negado", "tabela com casa estranha");
  assert.equal(await gravar("uidRa", "desafios/abcd2345/resultados/jra", { nome: "Ra", total: 650, em, valores: { "15-3": "80a" } }), "negado", "tabela com valor estranho");
  assert.equal(await gravar("uidRa", "desafios/abcd2345/resultados/jra", { nome: "Ra", total: 650, em, valores: { "0-0": "3", "15-3": "80" } }), "ok", "com a tabela");
  assert.equal(await apagar("uidSa", "desafiosRecebidos/jsa/abcd2345"), "ok");
  assert.equal(await apagar("uidSa", "desafios/abcd2345"), "negado", "só quem criou apaga");
  assert.equal(await apagar("uidRa", "desafios/abcd2345"), "ok");
});

test("regras: desafio — o jeito novo dos dados e quem já começou (uma vez, cada um o seu)", { skip: pular }, async () => {
  await gravar("admin", "usuarios/ra", { dono: "uidRa", segredo: "8".repeat(64), nome: "Ra", id: "jra" });
  await gravar("admin", "identidades/jra", { nome: "Ra", chave: "ra" });
  await gravar("admin", "usuarios/sa", { dono: "uidSa", segredo: "9".repeat(64), nome: "Sa", id: "jsa" });
  await gravar("admin", "identidades/jsa", { nome: "Sa", chave: "sa" });
  await gravar("admin", "usuarios/te", { dono: "uidTe", segredo: "7".repeat(64), nome: "Te", id: "jte" });
  await gravar("admin", "identidades/jte", { nome: "Te", chave: "te" });
  await gravar("admin", "amigos/jra/jsa", true);
  const em = { ".sv": "timestamp" };
  const desafio = { de: "jra", nome: "Ra", semente: 99, em, para: { jsa: true } };
  assert.equal(await mudar("uidRa", "", { "desafios/efgh2345": { ...desafio, dados: 3 } }), "negado", "jeito dos dados que não existe");
  assert.equal(await mudar("uidRa", "", { "desafios/efgh2345": { ...desafio, dados: 2, comecou: { jsa: em } } }), "negado", "quem criou não marca pelos outros");
  assert.equal(await mudar("uidRa", "", { "desafios/efgh2345": { ...desafio, dados: 2, comecou: { jra: em } } }), "ok", "cria já tendo começado");
  assert.equal(await ler("uidSa", "desafios/efgh2345/dados"), 2);
  assert.equal(await gravar("uidRa", "desafios/efgh2345/comecou/jra", em), "negado", "não começa de novo");
  assert.equal(await apagar("uidRa", "desafios/efgh2345/comecou/jra"), "negado", "nem apaga a marca");
  assert.equal(await gravar("uidRa", "desafios/efgh2345/comecou/jsa", em), "negado", "o de cada um");
  assert.equal(await gravar("uidTe", "desafios/efgh2345/comecou/jte", em), "negado", "só quem foi desafiado");
  assert.equal(await gravar("uidSa", "desafios/efgh2345/comecou/jsa", 5), "negado", "com a hora do servidor");
  assert.equal(await gravar("uidSa", "desafios/efgh2345/comecou/jsa", em), "ok");
  assert.equal(await gravar("uidSa", "desafios/efgh2345/comecou/jsa", em), "negado", "outro aparelho: já começou");
  assert.equal(await apagar("uidSa", "desafios/efgh2345/comecou/jsa"), "negado");
  assert.equal(await gravar("uidSa", "desafios/efgh2345/resultados/jsa", { nome: "Sa", total: 700, em }), "ok", "o resultado continua igual");
  assert.equal(await apagar("uidRa", "desafios/efgh2345"), "ok", "quem criou apaga tudo");
});
