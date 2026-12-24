// Sala simulada: um "Firebase de mentira" na memória e vários "celulares", cada
// um com o app.js e o familia.js de verdade. Serve para testar a sala inteira
// (entrar, jogar na vez, pausar, voltar, desistir) sem internet e sem o banco real.
//
// O banco segue as regras que importam para a sala: cada um só grava no próprio
// jogador, e (com `regras: true`) jogador sem nome é recusado, como no
// firebase-regras.json. Os relógios dos celulares andam 100 vezes mais rápido
// (os 3 s para passar a vez viram 30 ms).

const { carregarApp, lerArquivo, qualquerCoisa } = require("./carregar-app.js");

const ACELERA = 100;
const copia = v => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
const partes = caminho => String(caminho).split("/").filter(Boolean);

function pegar(arvore, caminho) {
  let no = arvore;
  for (const p of partes(caminho)) {
    if (no === null || typeof no !== "object" || !(p in no)) return null;
    no = no[p];
  }
  return no === undefined ? null : no;
}

// Grava (null apaga) e limpa os galhos que ficaram vazios, como o Firebase.
function pôr(arvore, caminho, valor) {
  const ps = partes(caminho);
  const pilha = [arvore];
  let no = arvore;
  for (const p of ps.slice(0, -1)) {
    if (no[p] === null || typeof no[p] !== "object") no[p] = {};
    no = no[p];
    pilha.push(no);
  }
  const ultimo = ps[ps.length - 1];
  if (valor === null) delete no[ultimo];
  else no[ultimo] = valor;
  for (let i = ps.length - 1; i > 0; i--) {
    if (Object.keys(pilha[i]).length === 0) delete pilha[i - 1][ps[i - 1]];
  }
}

// serverTimestamp vira a hora; null dentro de objeto apaga; objeto vazio vira null
function resolver(v) {
  if (v === null || v === undefined) return null;
  if (typeof v !== "object") return v;
  if (v[".sv"] === "timestamp") return Date.now();
  const saida = {};
  for (const [k, x] of Object.entries(v)) {
    const r = resolver(x);
    if (r !== null) saida[k] = r;
  }
  return Object.keys(saida).length ? saida : null;
}

class Foto {
  constructor(valor) { this.valor = valor === undefined ? null : valor; }
  val() { return copia(this.valor); }
  exists() { return this.valor !== null; }
  child(caminho) { return new Foto(pegar(this.valor, caminho)); }
}

function erroDePermissao() {
  const e = new Error("PERMISSION_DENIED: Permission denied");
  e.code = "PERMISSION_DENIED";
  return e;
}

class Banco {
  constructor({ regras = true } = {}) {
    this.arvore = {};
    this.regras = regras;
    this.ouvintes = new Set();
    this.aoCair = new Map(); // uid -> Map(caminho -> gravação do onDisconnect)
    this.recusadas = [];
    this.emails = new Map(); // login com email: email -> { senha, uid } (o mesmo para todos os celulares)
    this.linksDeSenha = [];  // emails que pediram "esqueci a senha"
    this.confirmacoes = [];  // emails que receberam o link de confirmar
    this.semRede = new Map();  // uid -> gravações esperando a internet voltar
    this.semSaber = new Set(); // uid sem internet que ainda acha que tem
    this.conexoes = new Set(); // quem ouve .info/connected: { uid, cb }
  }

  // O celular fica sem internet: ler dá erro, e gravar fica esperando (como no
  // Firebase, só na memória do app: `voltar(uid, { fechou: true })` perde a fila).
  // semSaber: a internet parou, mas o app ainda acha que está conectado.
  cair(uid, { semSaber = false } = {}) {
    this.semRede.set(uid, []);
    if (semSaber) { this.semSaber.add(uid); return; }
    for (const c of this.conexoes) if (c.uid === uid) c.cb(new Foto(false));
  }
  async voltar(uid, { fechou = false } = {}) {
    const fila = this.semRede.get(uid) || [];
    this.semRede.delete(uid);
    this.semSaber.delete(uid);
    if (!fechou) for (const mandar of fila) await mandar();
    for (const c of [...this.conexoes]) if (c.uid === uid) c.cb(new Foto(true));
    for (const o of [...this.ouvintes]) if (o.uid === uid) o.cb(new Foto(this.ler(o.caminho)));
  }
  comRede(uid, gravar) {
    return (...a) => {
      const fila = this.semRede.get(uid);
      return fila ? new Promise((ok, erro) => fila.push(() => gravar(...a).then(ok, erro))) : gravar(...a);
    };
  }

  ler(caminho) { return copia(pegar(this.arvore, caminho)); }

  // Grava várias mudanças de uma vez (como o update), conferindo as regras.
  gravar(uid, mudancas) {
    const nova = copia(this.arvore) || {};
    for (const [caminho, valor] of Object.entries(mudancas)) pôr(nova, caminho, resolver(copia(valor)));
    for (const caminho of Object.keys(mudancas)) {
      const m = partes(caminho);
      // o nome na sala com outro aparelho: só quem é dono do nome de usuário assume
      if (this.regras && m[0] === "partidas" && m[2] === "nomes" && m[3]) {
        const antes = pegar(this.arvore, caminho);
        const dono = pegar(this.arvore, `usuarios/${m[3]}/dono`);
        if (antes !== null && antes !== uid && dono !== uid) { this.recusadas.push({ uid, caminho }); throw erroDePermissao(); }
      }
      // trocar quem criou: só o dono do nome de usuário de quem criou (outro aparelho)
      if (this.regras && m[0] === "partidas" && m[2] === "criador" && m.length === 3) {
        const antes = pegar(this.arvore, caminho);
        const chaveDoCriador = antes && pegar(this.arvore, `partidas/${m[1]}/jogadores/${antes}/chave`);
        const ok = pegar(nova, caminho) === uid &&
          (antes === null || (typeof chaveDoCriador === "string" && pegar(this.arvore, `usuarios/${chaveDoCriador}/dono`) === uid));
        if (!ok) { this.recusadas.push({ uid, caminho }); throw erroDePermissao(); }
      }
      // lista de salas abertas: só quem criou põe a sala
      if (this.regras && m[0] === "abertas" && m.length === 2 && pegar(nova, caminho) !== null &&
          pegar(this.arvore, `partidas/${m[1]}/criador`) !== uid) {
        this.recusadas.push({ uid, caminho });
        throw erroDePermissao();
      }
      // desafio: a marca de que alguém começou só entra uma vez
      if (this.regras && m[0] === "desafios" && m[2] === "comecou" && m[3] && pegar(this.arvore, caminho) !== null) {
        this.recusadas.push({ uid, caminho });
        throw erroDePermissao();
      }
      // apagar a sala inteira: só depois de 3 dias
      if (this.regras && m[0] === "partidas" && m.length === 2 && pegar(nova, caminho) === null) {
        const criada = pegar(this.arvore, `${caminho}/criadaEm`);
        if (!(typeof criada === "number" && criada < Date.now() - 3 * 24 * 60 * 60 * 1000)) {
          this.recusadas.push({ uid, caminho });
          throw erroDePermissao();
        }
      }
      if (m[0] === "partidas" && m[2] === "jogadores" && m[3]) {
        if (m[3] !== uid) { this.recusadas.push({ uid, caminho }); throw erroDePermissao(); }
        const jogador = pegar(nova, m.slice(0, 4).join("/"));
        const inteiro = (v, max) => v === undefined || (Number.isInteger(v) && v >= 0 && v <= max);
        const numerosOk = j => inteiro(j.casas, 52) && inteiro(j.base, 1000000) &&
          Object.values(j.pulos || {}).every(v => inteiro(v, 1000000));
        if (this.regras && jogador !== null && (!(typeof jogador.nome === "string" && jogador.nome) || !numerosOk(jogador))) {
          this.recusadas.push({ uid, caminho });
          throw erroDePermissao();
        }
      }
    }
    this.arvore = nova;
    const mudou = Object.keys(mudancas);
    for (const o of [...this.ouvintes]) {
      if (mudou.some(c => c.startsWith(o.caminho) || o.caminho.startsWith(c))) {
        const foto = new Foto(this.ler(o.caminho));
        Promise.resolve().then(() => { if (this.ouvintes.has(o) && !this.semRede.has(o.uid)) o.cb(foto); });
      }
    }
  }

  // O celular perdeu a conexão: o servidor faz o que ele deixou combinado.
  derrubar(uid) {
    const combinadas = this.aoCair.get(uid);
    this.aoCair.delete(uid);
    for (const [caminho, valor] of combinadas || []) {
      try { this.gravar(uid, Object.fromEntries(Object.entries(valor).map(([k, v]) => [`${caminho}/${k}`, v]))); }
      catch { /* recusada pelas regras */ }
    }
  }

  // As funções do Firebase que o familia.js usa, para o celular `uid`.
  firebaseDe(uid) {
    const banco = this;
    const usuario = { uid, getIdToken: async () => `token-${uid}`, providerData: [] };
    const auth = { currentUser: usuario };
    const erroDeLogin = codigo => Object.assign(new Error(codigo), { code: codigo });
    const comEmail = (u, email) => Object.assign(u, { email, emailVerified: !!(banco.emails.get(email) || {}).confirmado,
      providerData: [{ providerId: "password", email }] });
    const caminhoDe = r => partes(r.caminho).join("/");
    const comoUpdate = (r, valores) => {
      const mudancas = {};
      for (const [k, v] of Object.entries(valores)) mudancas[[caminhoDe(r), k].filter(Boolean).join("/")] = v;
      return mudancas;
    };
    const fb = {
      initializeApp: () => ({}),
      getAuth: () => auth,
      signInAnonymously: async () => {
        if (!auth.currentUser) auth.currentUser = { uid: `${uid}-anonimo`, getIdToken: async () => `token-${uid}`, providerData: [] };
        return { user: auth.currentUser };
      },
      // login com email: liga o email à conta anônima (o mesmo uid) ou entra na conta de outro aparelho
      EmailAuthProvider: { credential: (email, senha) => ({ email, senha }) },
      linkWithCredential: async (user, cred) => {
        if (banco.emails.has(cred.email)) throw erroDeLogin("auth/email-already-in-use");
        if (String(cred.senha).length < 6) throw erroDeLogin("auth/weak-password");
        banco.emails.set(cred.email, { senha: cred.senha, uid: user.uid });
        return { user: comEmail(user, cred.email) };
      },
      signInWithEmailAndPassword: async (_, email, senha) => {
        const c = banco.emails.get(email);
        if (!c || c.senha !== senha) throw erroDeLogin("auth/invalid-credential");
        auth.currentUser = comEmail({ uid: c.uid, getIdToken: async () => `token-${c.uid}` }, email);
        return { user: auth.currentUser };
      },
      sendPasswordResetEmail: async (_, email) => { banco.linksDeSenha.push(email); },
      sendEmailVerification: async user => { banco.confirmacoes.push(user.email); },
      reload: async user => { if (user.email) user.emailVerified = !!(banco.emails.get(user.email) || {}).confirmado; },
      reauthenticateWithCredential: async (user, cred) => {
        const c = banco.emails.get(cred.email);
        if (!c || c.uid !== user.uid || c.senha !== cred.senha) throw erroDeLogin("auth/invalid-credential");
        return { user };
      },
      unlink: async (user, provedor) => {
        if (provedor === "password") banco.emails.delete(user.email);
        return Object.assign(user, { email: null, emailVerified: false, providerData: [] });
      },
      deleteUser: async user => {
        for (const [email, c] of banco.emails) if (c.uid === user.uid) banco.emails.delete(email);
        auth.currentUser = null;
      },
      onAuthStateChanged: (_, cb) => { Promise.resolve().then(() => cb(usuario)); return () => {}; },
      getDatabase: () => ({}),
      ref: (_, caminho = "") => ({ caminho: String(caminho) }),
      serverTimestamp: () => ({ ".sv": "timestamp" }),
      get: async r => {
        if (banco.semRede.has(uid)) throw new Error("Client is offline.");
        const valor = banco.ler(caminhoDe(r));
        if (!r.filtros || !valor) return new Foto(valor);
        // consulta: orderByChild + startAt/endAt + limitToFirst
        const f = Object.assign({}, ...r.filtros);
        const val = x => (x && typeof x === "object" ? x[f.ordem] : undefined) ?? null;
        const filhos = Object.entries(valor)
          .filter(([, x]) => (f.de === undefined || (val(x) !== null && val(x) >= f.de)) && (f.ate === undefined || val(x) === null || val(x) <= f.ate))
          .sort(([, a], [, b]) => (val(a) ?? -Infinity) - (val(b) ?? -Infinity))
          .slice(0, f.limite ?? Infinity);
        return new Foto(filhos.length ? Object.fromEntries(filhos) : null);
      },
      query: (r, ...filtros) => ({ caminho: r.caminho, filtros }),
      orderByChild: ordem => ({ ordem }),
      startAt: de => ({ de }),
      endAt: ate => ({ ate }),
      limitToFirst: limite => ({ limite }),
      set: banco.comRede(uid, async (r, v) => banco.gravar(uid, { [caminhoDe(r)]: v })),
      update: banco.comRede(uid, async (r, v) => banco.gravar(uid, comoUpdate(r, v))),
      remove: banco.comRede(uid, async r => banco.gravar(uid, { [caminhoDe(r)]: null })),
      runTransaction: banco.comRede(uid, async (r, fn) => {
        const novo = fn(banco.ler(caminhoDe(r)));
        if (novo === undefined) return { committed: false, snapshot: new Foto(banco.ler(caminhoDe(r))) };
        banco.gravar(uid, { [caminhoDe(r)]: novo });
        return { committed: true, snapshot: new Foto(banco.ler(caminhoDe(r))) };
      }),
      onValue: (r, cb) => {
        if (caminhoDe(r) === ".info/connected") {
          const c = { uid, cb };
          banco.conexoes.add(c);
          Promise.resolve().then(() => { if (banco.conexoes.has(c)) cb(new Foto(!banco.semRede.has(uid) || banco.semSaber.has(uid))); });
          return () => banco.conexoes.delete(c);
        }
        const o = { uid, caminho: caminhoDe(r), cb };
        banco.ouvintes.add(o);
        Promise.resolve().then(() => { if (banco.ouvintes.has(o) && !banco.semRede.has(uid)) cb(new Foto(banco.ler(o.caminho))); });
        return () => banco.ouvintes.delete(o);
      },
      onDisconnect: r => ({
        update: banco.comRede(uid, async v => {
          if (!banco.aoCair.has(uid)) banco.aoCair.set(uid, new Map());
          banco.aoCair.get(uid).set(caminhoDe(r), v);
        }),
        cancel: banco.comRede(uid, async () => { if (banco.aoCair.has(uid)) banco.aoCair.get(uid).delete(caminhoDe(r)); })
      })
    };
    return fb;
  }
}

// O familia.js é um módulo (com escopo próprio); aqui ele roda dentro de uma
// função, sem os imports (as funções do Firebase vêm do banco de mentira).
function fonteDoFamilia() {
  const fonte = lerArquivo("familia.js").replace(/^import\s*\{[^}]*\}\s*from\s*"[^"]+";\s*$/gm, "");
  if (/^import /m.test(fonte)) throw new Error("sobrou import no familia.js");
  const nomes = ["initializeApp", "getAuth", "signInAnonymously", "onAuthStateChanged", "EmailAuthProvider", "linkWithCredential",
    "signInWithEmailAndPassword", "sendPasswordResetEmail", "deleteUser", "sendEmailVerification", "reload",
    "reauthenticateWithCredential", "unlink", "getDatabase", "ref", "get", "set",
    "update", "remove", "onValue", "onDisconnect", "runTransaction", "serverTimestamp",
    "query", "orderByChild", "startAt", "endAt", "limitToFirst"];
  // (o app.js tem funções com alguns desses nomes: por isso vêm como parâmetros)
  return `(function (fb) {"use strict";\nconst { ${nomes.join(", ")} } = fb;\n${fonte}\n;globalThis.__noFamilia = codigo => eval(codigo);\n})(globalThis.__firebase);`;
}

// A tela de mentira, com o que a sala precisa de verdade: o app na tela
// (visibilityState) e os data-* da página (cor da mesa, dos dados, textura).
function documentoDeMentira() {
  const dataset = {};
  const raiz = new Proxy(qualquerCoisa(), { get: (t, p) => (p === "dataset" ? dataset : t[p]) });
  // cada elemento lembra o que o app gravou nele (texto, hidden, disabled...);
  // o resto (classList, append...) aceita tudo e não faz nada
  const elementos = new Map();
  const elemento = id => {
    if (!elementos.has(id)) {
      const guardado = { disabled: false, hidden: false, value: "", textContent: "" };
      elementos.set(id, new Proxy(qualquerCoisa(), {
        get: (t, p) => (p in guardado ? guardado[p] : t[p]),
        set: (t, p, v) => { guardado[p] = v; return true; }
      }));
    }
    return elementos.get(id);
  };
  return new Proxy(qualquerCoisa(), {
    get: (t, p) => (p === "documentElement" ? raiz : p === "visibilityState" ? "visible"
      : p === "getElementById" ? elemento
      // nenhuma janela aberta por cima (o app confere antes de perguntar algo)
      : p === "querySelector" ? s => (/:not\(\[hidden\]\)/.test(s) ? null : qualquerCoisa())
      : t[p])
  });
}

// Um celular: app.js + familia.js, com o próprio localStorage e as respostas
// que a pessoa daria nas perguntas (fila; sem resposta = "sim").
// tela: uma telaMinima(), para olhar e tocar nos elementos do index.html.
function celular(banco, uid, nome, { guardado = null, tela = null } = {}) {
  const fb = banco.firebaseDe(uid);
  const enviados = []; // pedidos ao servidor de avisos
  const perguntas = [];
  const respostas = [];
  const timer = f => (fn, ms, ...a) => { const t = f(fn, Math.min(Number(ms) || 0, 10 * 60 * 1000) / ACELERA, ...a); if (t && t.unref) t.unref(); return t; };
  const legendas = []; // os avisos que apareceram na tela ([título, texto])
  const { rodar, app, armazenado } = carregarApp({
    armazenado: guardado ? Object.fromEntries(guardado) : { "yam-nome": nome },
    extras: {
      __firebase: fb,
      document: tela || documentoDeMentira(),
      scrollTo() {},
      performance, // (o pódio anima: confete, contagem)
      requestAnimationFrame: fn => { const t = setTimeout(() => fn(performance.now()), 16); if (t.unref) t.unref(); return t; },
      cancelAnimationFrame: t => clearTimeout(t),
      setTimeout: timer(setTimeout), setInterval: timer(setInterval),
      fetch: async (url, opcoes = {}) => { enviados.push({ url, corpo: JSON.parse(opcoes.body || "null") }); return { ok: true, status: 200 }; }
    }
  });
  rodar(`nomeJogador = ${JSON.stringify(nome)}`);
  if (tela) tela.rodar = rodar; // (os onclick="…" do index.html)
  // (com o botão, se tiver: aviso.acao.fazer() é tocar nele)
  rodar("this").__legenda = (l, acao) => legendas.push(Object.assign([...l], { acao }));
  rodar("mostrarLegenda = (l, tipo, acao) => globalThis.__legenda(l, acao)");
  rodar(fonteDoFamilia());
  // as janelas de pergunta: responde sozinho e anota o que foi perguntado
  rodar("globalThis.__perguntar = null");
  const ctx = rodar("this");
  ctx.__perguntar = async opcoes => { perguntas.push(opcoes.titulo); return respostas.length ? respostas.shift() : true; };
  rodar("perguntar = o => globalThis.__perguntar(o)");
  const familia = codigo => rodar(`globalThis.__noFamilia(${JSON.stringify(codigo)})`);
  return {
    uid, nome, app, rodar, familia, enviados, perguntas, legendas, armazenado,
    // fechar o app (para de ouvir a sala; o que está guardado no celular fica)
    fechar: () => familia("pararDeEscutar()"),
    responder: (...r) => respostas.push(...r),
    // marca uma casa (como digitar na tabela e confirmar)
    marcar: (casa, valor) => rodar(`state[${JSON.stringify(casa)}] = ${JSON.stringify(String(valor))}; avisarSala();`)
  };
}

// Espera os relógios acelerados e as respostas do banco assentarem.
const assentar = (ms = 120) => new Promise(r => setTimeout(r, ms));

module.exports = { Banco, celular, assentar, ACELERA };
