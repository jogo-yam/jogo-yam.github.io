// O service-worker.js de verdade, com um servidor, um cache e um relógio de mentira:
// abrir com internet boa, lenta ou nenhuma, e a troca de versão.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { lerArquivo } = require("./carregar-app.js");

const SITE = "https://jogo-yam.github.io/";
const FONTE = lerArquivo("service-worker.js");
const ATUAL = Number(FONTE.match(/yam-cache-v(\d+)/)[1]);
const NOVA = ATUAL + 1;
const CODIGO = ["style.css", "dica.js", "app.js", "familia.js"];
const naVersao = (texto, versao) => texto.replaceAll(new RegExp(`(\\?v=|const VERSAO = |YAM v|yam-cache-v)${ATUAL}\\b`, "g"), `$1${versao}`);
const versaoNo = texto => Number((texto.match(/(?:\?v=|const VERSAO = |YAM v)(\d+)/) || [])[1]);
const inteiro = versao => Array(5).fill(versao); // a página e os 4 arquivos

// O tempo só passa quando não há mais nada andando: pula para o próximo horário marcado.
class Relogio {
  constructor() { Object.assign(this, { agora: 0, marcados: new Map(), ultimo: 0 }); }
  marcar(f, ms) { this.marcados.set(++this.ultimo, { em: this.agora + ms, f }); return this.ultimo; }
  async ate(promessa) {
    let fim = false;
    promessa.then(() => { fim = true; }, () => { fim = true; });
    for (;;) {
      for (let i = 0; i < 30 && !fim; i++) await new Promise(setImmediate);
      if (fim) return promessa;
      const [proximo] = [...this.marcados].sort(([, a], [, b]) => a.em - b.em);
      assert.ok(proximo, "parou para sempre");
      this.marcados.delete(proximo[0]);
      this.agora = proximo[1].em;
      proximo[1].f();
    }
  }
}

// Um aparelho e o servidor do site: o cache, o relógio e o service worker que está valendo.
//   publicada: a versão que está no servidor; atrasados: arquivo -> versão que ele ainda entrega
//   demoram: arquivo -> ms (ou Infinity, a internet parada); caiu: sem internet; status: 503…
class Aparelho {
  constructor(site = SITE) {
    Object.assign(this, { site, publicada: ATUAL, atrasados: {}, demoram: {}, caiu: false, status: 200,
      relogio: new Relogio(), copias: new Map(), pedidos: [], ativo: null, instalando: false, cacheQuebrado: false });
  }
  endereco(p) { return new URL(typeof p === "string" ? p : p.url, this.site).href; }

  async servidor(pedido, { signal } = {}) {
    const endereco = this.endereco(pedido), nome = new URL(endereco).pathname.slice(1) || "index.html";
    this.pedidos.push(endereco.replace(this.site, "/"));
    const { caiu, status, publicada, atrasados, demoram: { [nome]: demora } } = this;
    if (demora) {
      await new Promise((chegou, erro) => {
        if (demora !== Infinity) this.relogio.marcar(chegou, demora);
        if (signal) signal.addEventListener("abort", () => erro(signal.reason));
      });
    }
    if (caiu) throw new TypeError("Failed to fetch");
    if (status !== 200) return new Response("(página de erro)", { status });
    return new Response(/\.(html|css|js|json)$/.test(nome) ? naVersao(lerArquivo(nome), atrasados[nome] || publicada) : `(${nome})`);
  }

  caches() {
    const { copias } = this;
    const pode = f => async (...a) => { if (this.cacheQuebrado) throw new Error("o aparelho não deixa ler"); return f(...a); };
    return {
      has: pode(nome => copias.has(nome)),
      keys: pode(() => [...copias.keys()]),
      delete: pode(nome => copias.delete(nome)),
      open: pode(nome => {
        if (!copias.has(nome)) copias.set(nome, new Map());
        const copia = copias.get(nome);
        return {
          put: async (p, resposta) => { assert.ok(this.instalando, "a cópia não muda depois de instalada"); copia.set(this.endereco(p), resposta); },
          match: async (p, { ignoreSearch } = {}) => {
            const sem = u => (ignoreSearch ? u.split("?")[0] : u);
            const achado = [...copia].find(([u]) => sem(u) === sem(this.endereco(p)));
            return achado && achado[1].clone();
          }
        };
      })
    };
  }

  // o navegador instala o service worker que está no servidor (se der erro, continua valendo o de antes)
  async instalar({ ativar = true } = {}) {
    const ouvintes = {}, { site, relogio } = this;
    const self = { location: new URL("service-worker.js", site), addEventListener: (tipo, f) => { ouvintes[tipo] = f; }, skipWaiting() {}, clients: { claim() {} } };
    vm.runInContext(naVersao(FONTE, this.publicada), vm.createContext({
      self, caches: this.caches(), fetch: (...a) => this.servidor(...a), URL, Response, AbortController, Error,
      setTimeout: (f, ms) => relogio.marcar(f, ms), clearTimeout: id => relogio.marcados.delete(id)
    }));
    const passo = tipo => new Promise((ok, erro) => ouvintes[tipo]({ waitUntil: p => p.then(ok, erro) }));
    this.instalando = true;
    try { await relogio.ate(passo("install")); } finally { this.instalando = false; }
    if (!ativar) return;
    await relogio.ate(passo("activate"));
    this.ativo = ouvintes;
  }

  pedir(caminho, { mode = "no-cors", quem = this.ativo } = {}) {
    let resposta;
    quem.fetch({ request: { url: this.endereco(caminho), method: "GET", mode }, respondWith: p => { resposta = p; } });
    return resposta;
  }
  async versao(caminho, opcoes) { return versaoNo(await (await this.relogio.ate(this.pedir(caminho, opcoes))).text()); }

  // abre o app: a página e, com a versão que ela pede, cada arquivo do código
  async abrir(caminho = "", { quem = this.ativo, arquivosCom = null } = {}) {
    const inicio = this.relogio.agora, abertas = [await this.versao(caminho, { mode: "navigate", quem })];
    this.esperou = this.relogio.agora - inicio;
    for (const nome of CODIGO) abertas.push(await this.versao(`${nome}?v=${abertas[0]}`, { quem: arquivosCom || this.ativo }));
    return abertas;
  }
}
async function comOApp(mudou = {}, site) {
  const aparelho = new Aparelho(site);
  await aparelho.instalar();
  aparelho.pedidos.length = 0;
  return Object.assign(aparelho, mudou);
}

test("abrir: com internet boa, a página vem do servidor e o resto sai da cópia, sem baixar de novo", async () => {
  const aparelho = await comOApp();
  assert.deepEqual(await aparelho.abrir("?sala=12345"), inteiro(ATUAL));
  assert.equal(await (await aparelho.pedir("sons/festa.mp3")).text(), "(sons/festa.mp3)");
  assert.deepEqual(aparelho.pedidos, ["/?sala=12345"]);
});

test("abrir: saiu versão nova, já abre nela, inteira; e, instalada, ela abre sem internet", async () => {
  const aparelho = await comOApp({ publicada: NOVA });
  assert.deepEqual(await aparelho.abrir(), inteiro(NOVA));
  await aparelho.instalar();
  aparelho.caiu = true;
  assert.deepEqual(await aparelho.abrir(), inteiro(NOVA));
  // a de antes ainda fica por uma versão; as mais velhas saem
  Object.assign(aparelho, { caiu: false, publicada: NOVA + 1 });
  await aparelho.instalar();
  assert.deepEqual([...aparelho.copias.keys()], [`yam-cache-v${NOVA}`, `yam-cache-v${NOVA + 1}`]);
});

test("abrir: com a internet parada, espera 4 s e abre a cópia guardada", async () => {
  for (const publicada of [ATUAL, NOVA]) {
    const aparelho = await comOApp({ publicada, demoram: { "index.html": Infinity } });
    assert.deepEqual(await aparelho.abrir(), inteiro(ATUAL));
    assert.equal(aparelho.esperou, 4000);
  }
});

test("abrir: os 4 s valem para a página nova e os arquivos dela, juntos", async () => {
  const aparelho = await comOApp({ publicada: NOVA, demoram: { "index.html": 1500, "app.js": 2000 } });
  assert.deepEqual(await aparelho.abrir(), inteiro(NOVA));
  assert.equal(aparelho.esperou, 3500);
  aparelho.demoram = { "index.html": 2500, "app.js": 2500 };
  assert.deepEqual(await aparelho.abrir(), inteiro(ATUAL));
  assert.equal(aparelho.esperou, 4000);
});

test("abrir: a página nova chegou, mas um arquivo dela não: abre a guardada inteira, nunca metade de cada", async () => {
  for (const nome of CODIGO) {
    for (const problema of [{ demoram: { [nome]: Infinity } }, { atrasados: { [nome]: ATUAL } }]) {
      const aparelho = await comOApp({ publicada: NOVA, ...problema });
      assert.deepEqual(await aparelho.abrir(), inteiro(ATUAL), `${nome} ${JSON.stringify(problema)}`);
    }
  }
});

test("abrir: sem internet, com o servidor fora do ar ou ainda entregando a versão de antes, a cópia abre na hora", async () => {
  for (const problema of [{ caiu: true }, { status: 503 }, { status: 404 }, { publicada: ATUAL - 1 }]) {
    const aparelho = await comOApp(problema);
    assert.deepEqual(await aparelho.abrir(), inteiro(ATUAL), JSON.stringify(problema));
    assert.equal(aparelho.esperou, 0);
  }
});

test("abrir: a versão nova terminou de se instalar enquanto a página esperava: abre a nova, inteira", async () => {
  const aparelho = await comOApp({ publicada: NOVA, demoram: { "index.html": Infinity } });
  const antigo = aparelho.ativo;
  for (const ativar of [false, true]) {
    const abrindo = aparelho.pedir("", { mode: "navigate", quem: antigo }); // (fica esperando o servidor)
    await new Promise(setImmediate);
    aparelho.demoram = {};
    await aparelho.instalar({ ativar });
    aparelho.caiu = true;
    const pagina = versaoNo(await (await aparelho.relogio.ate(abrindo)).text());
    assert.equal(pagina, NOVA);
    // os arquivos, tanto por quem respondeu a página quanto por quem assumiu
    for (const quem of [antigo, aparelho.ativo]) {
      for (const nome of CODIGO) assert.equal(await aparelho.versao(`${nome}?v=${NOVA}`, { quem }), NOVA, nome);
    }
    Object.assign(aparelho, { caiu: false, demoram: { "index.html": Infinity } });
  }
});

test("arquivos: a página de uma versão nunca recebe o arquivo de outra", async () => {
  // uma página da versão de antes, ainda abrindo quando a nova assumiu: os dela continuam aqui
  const aparelho = await comOApp({ publicada: NOVA });
  await aparelho.instalar();
  for (const nome of CODIGO) assert.equal(await aparelho.versao(`${nome}?v=${ATUAL}`), ATUAL, nome);
  // de uma versão que não está mais aqui nem no servidor: erro (e a página recarrega sozinha)
  for (const nome of CODIGO) assert.equal((await aparelho.pedir(`${nome}?v=${ATUAL - 1}`)).type, "error", nome);
  // de uma mais nova que a daqui: do servidor
  aparelho.publicada = NOVA + 1;
  assert.equal(await aparelho.versao(`app.js?v=${NOVA + 1}`), NOVA + 1);
});

test("arquivos: o que não está guardado vem da rede; sem ela, erro (nunca outro arquivo no lugar)", async () => {
  const aparelho = await comOApp({ publicada: NOVA });
  // o app confere a versão por este endereço: sempre no servidor
  assert.match(await (await aparelho.pedir("service-worker.js?v=1790000000000")).text(), new RegExp(`yam-cache-v${NOVA}`));
  assert.equal(await (await aparelho.pedir("abertura/outra.png")).text(), "(abertura/outra.png)");
  aparelho.caiu = true;
  for (const caminho of [`app.js?v=${NOVA}`, "service-worker.js?v=1790000000001", "abertura/outra.png"]) {
    assert.equal((await aparelho.pedir(caminho)).type, "error", caminho);
  }
});

test("Atualizar: com a nova instalada, abre dela na hora, mesmo com a internet parada; sem ela, espera até 15 s", async () => {
  const endereco = `?atualizado=${ATUAL}&em=1790000000000`;
  const aparelho = await comOApp({ publicada: NOVA, demoram: { "index.html": 9000 } });
  assert.deepEqual(await aparelho.abrir(endereco), inteiro(NOVA));
  assert.equal(aparelho.esperou, 9000);
  aparelho.demoram = { "index.html": Infinity };
  assert.deepEqual(await aparelho.abrir(endereco), inteiro(ATUAL));
  assert.equal(aparelho.esperou, 15000);
  const antigo = aparelho.ativo;
  aparelho.demoram = {};
  await aparelho.instalar();
  aparelho.demoram = { "index.html": Infinity };
  for (const quem of [aparelho.ativo, antigo]) {
    assert.deepEqual(await aparelho.abrir(endereco, { quem, arquivosCom: quem }), inteiro(NOVA));
    assert.equal(aparelho.esperou, 0);
  }
});

test("instalar: se o servidor ainda entrega algum arquivo de antes, não instala, e continua a versão que já estava", async () => {
  for (const nome of ["index.html", ...CODIGO]) {
    const aparelho = await comOApp({ publicada: NOVA, atrasados: { [nome]: ATUAL } });
    await assert.rejects(aparelho.instalar(), new RegExp(`não é da versão ${NOVA}`), nome);
    aparelho.caiu = true;
    assert.deepEqual(await aparelho.abrir(), inteiro(ATUAL), nome);
    Object.assign(aparelho, { caiu: false, atrasados: {} });
    await aparelho.instalar(); // na próxima vez, dá certo
    aparelho.caiu = true;
    assert.deepEqual(await aparelho.abrir(), inteiro(NOVA), nome);
  }
});

test("abrir: sem a cópia (o aparelho apagou, ou não deixa ler), espera o servidor", async () => {
  for (const problema of [{ copias: new Map() }, { cacheQuebrado: true }]) {
    const aparelho = await comOApp({ demoram: { "index.html": 9000 } });
    if (problema.copias) aparelho.copias.clear(); else aparelho.cacheQuebrado = true;
    assert.deepEqual(await aparelho.abrir(), inteiro(ATUAL));
    assert.equal(aparelho.esperou, 9000);
  }
});

test("no computador (localhost), mexendo no app: os arquivos vêm sempre do servidor", async () => {
  const aparelho = await comOApp({}, "http://localhost:8765/");
  assert.deepEqual(await aparelho.abrir(), inteiro(ATUAL));
  assert.equal(aparelho.pedidos.length, 1 + CODIGO.length);
  aparelho.caiu = true;
  assert.deepEqual(await aparelho.abrir(), inteiro(ATUAL));
});
