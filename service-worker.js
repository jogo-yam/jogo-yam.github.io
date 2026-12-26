// Ao publicar mudanças, aumente a versão (mesmo para desfazer alguma): aqui, no
// VERSAO do app.js, nos ?v= do index.html e na 1ª linha do familia.js, do dica.js e
// do style.css (um teste confere). Sem isso, quem já tem o app continua com os
// arquivos de antes.
const CACHE_NAME = "yam-cache-v189";
const versaoDaCopia = nome => Number(nome.replace("yam-cache-v", ""));
const VERSAO = versaoDaCopia(CACHE_NAME);
const PAGINA = "./index.html";
const CODIGO = ["./style.css", "./dica.js", "./app.js", "./familia.js"]; // (a página pede estes com ?v=)
const FILES_TO_CACHE = [
  "./index.html",
  "./style.css",
  "./dica.js",
  "./app.js",
  "./familia.js",
  "./manifest.json",
  "./icone-lapis-192.png",
  "./icone-lapis-512.png",
  "./icone-lapis-maskable-512.png",
  "./icone-lapis-apple-180.png",
  "./icone-lapis-32.png",
  "./fontes/nunito.woff2",
  "./fontes/titan-one.woff2",
  "./sons/palmas.mp3",
  "./sons/risada.mp3",
  "./sons/bravo.mp3",
  "./sons/chorando.mp3",
  "./sons/coco.mp3",
  "./sons/surpreso.mp3",
  "./sons/festa.mp3",
  "./sons/noel.mp3"
];

// A cópia desta versão, para abrir sem internet ou com ela lenta. Logo depois de
// publicar, o servidor às vezes ainda entrega algum arquivo de antes: aí a
// instalação falha, continua a versão que já estava, e o navegador tenta de novo na
// próxima vez que o app abrir. A página entra por último: a cópia que tem ela está
// inteira. Depois disso, ninguém mexe na cópia.
async function guardarVersao() {
  const cache = await caches.open(CACHE_NAME);
  const guardar = async nome => {
    const daVersao = nome === PAGINA || CODIGO.includes(nome);
    await cache.put(nome, await conferir(await fetch(nome, { cache: "reload" }), daVersao && VERSAO));
  };
  await Promise.all(FILES_TO_CACHE.filter(nome => nome !== PAGINA).map(guardar));
  await guardar(PAGINA);
}

// Um arquivo da cópia de uma versão (sem ela, ou se o aparelho não deixar ler: nada).
async function daCopia(pedido, versao) {
  const nome = `yam-cache-v${versao}`;
  try {
    if (await caches.has(nome)) return await (await caches.open(nome)).match(pedido, { ignoreSearch: true });
  } catch {}
  return null;
}

// A versão está escrita na página e em cada arquivo do código.
async function versaoDe(resposta) {
  const escrita = (await resposta.clone().text()).match(/(?:\?v=|const VERSAO = |YAM v)(\d+)/);
  return escrita ? Number(escrita[1]) : null;
}
async function conferir(resposta, versao) {
  if (!resposta.ok || (versao && await versaoDe(resposta) !== versao)) throw new Error(`${resposta.url}: ${resposta.status}, ou não é da versão ${versao}`);
  return resposta;
}

self.addEventListener("install", event => {
  event.waitUntil(guardarVersao());
  // Ativa a nova versão sem esperar todas as abas fecharem.
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      // (fica também a versão de antes: uma página dela pode estar abrindo agora)
      .then(nomes => Promise.all(
        nomes.filter(nome => !(versaoDaCopia(nome) >= VERSAO - 1)).map(nome => caches.delete(nome))
      ))
      .then(() => self.clients.claim())
  );
});

// Aviso da vez (sala "cada um na sua vez"), mandado pelo servidor de avisos.
self.addEventListener("push", event => {
  let dados = {};
  try { dados = event.data ? event.data.json() : {}; } catch {}
  // a bolinha no ícone do app (o app, ao abrir, recalcula: chat novo + sua vez)
  try { if (self.navigator.setAppBadge) self.navigator.setAppBadge(1).catch(() => {}); } catch {}
  // "Agora é a sua vez." só no aviso da vez (os outros: convite, pausa, prazo, vez parada)
  const daVez = !dados.tipo && (!dados.titulo || dados.titulo === "Sua vez no YAM!");
  event.waitUntil(self.registration.showNotification(dados.titulo || "Sua vez no YAM!", {
    body: dados.texto ? (daVez ? `${dados.texto}\nAgora é a sua vez.` : dados.texto) : "Toque para jogar.",
    icon: "icone-lapis-192.png",
    tag: dados.tipo === "amizade" ? `amizade-${dados.de || ""}` // um aviso por pessoa
      : dados.tipo === "desafio" ? `desafio-${dados.codigo || ""}`
      : `${dados.tipo === "convite" ? "convite" : "vez"}-${dados.codigo || ""}`, // um aviso por sala: o novo substitui o antigo
    renotify: true,
    data: { url: "./" }
  }));
});

// Tocar no aviso abre o app (ou traz para a frente, se já estava aberto).
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(janelas => {
      const aberta = janelas.find(j => "focus" in j);
      return aberta ? aberta.focus() : self.clients.openWindow("./");
    })
  );
});

self.addEventListener("fetch", event => {
  const pedido = event.request;
  if (pedido.method !== "GET") return;
  // só cuida dos arquivos do próprio app (Firebase e afins vão direto para a rede)
  if (new URL(pedido.url).origin !== self.location.origin) return;
  event.respondWith(pedido.mode === "navigate" ? pagina(pedido) : arquivo(pedido));
});

const ESPERA = 4000;              // com o app guardado no aparelho, quanto esperar pelo servidor
const ESPERA_ATUALIZANDO = 15000; // quem tocou em Atualizar espera mais

// A página: com internet, a do servidor (a versão nova chega assim que o app
// abre). Sem internet, ou se ela demorar, a guardada; o app avisa da nova depois.
async function pagina(pedido) {
  const copia = await paginaGuardada();
  if (!copia) return fetch(pedido, { cache: "no-cache" });
  // "Atualizar" manda a versão que estava aberta: se já tem uma mais nova aqui, é ela que a pessoa quer
  const antes = Number(new URL(pedido.url).searchParams.get("atualizado"));
  if (antes && antes < copia.versao) return copia.pagina;
  const controle = new AbortController();
  const prazo = setTimeout(() => controle.abort(), antes ? ESPERA_ATUALIZANDO : ESPERA);
  try {
    return await paginaDoServidor(pedido, copia.versao, { cache: "no-cache", signal: controle.signal });
  } catch {
    return (await paginaGuardada() || copia).pagina; // (a nova pode ter se instalado enquanto isso)
  } finally {
    clearTimeout(prazo);
  }
}

// A da versão mais nova que já está inteira no aparelho.
async function paginaGuardada() {
  const nomes = await caches.keys().catch(() => []);
  for (const versao of nomes.map(versaoDaCopia).filter(v => v >= VERSAO).sort((a, b) => b - a)) {
    const pagina = await daCopia(PAGINA, versao);
    if (pagina) return { pagina, versao };
  }
  return null;
}

const daNova = new Map(); // endereço -> arquivo da versão nova, até a página dela pedir
async function paginaDoServidor(pedido, guardada, opcoes) {
  const resposta = await fetch(pedido, opcoes), versao = await versaoDe(resposta);
  if (resposta.status >= 400 || (versao && versao < guardada)) throw new Error("servidor com problema, ou atrasado");
  // Saiu versão nova: a página dela só abre com todos os arquivos na mão. Se a
  // internet falhar no meio, vale a guardada, em vez de metade de cada uma.
  if (versao > guardada) {
    await Promise.all(CODIGO.map(async nome => {
      const { href } = new URL(`${nome}?v=${versao}`, self.location);
      daNova.set(href, await daCopia(href, versao) || await conferir(await fetch(href, opcoes), versao));
    }));
  }
  return resposta;
}

// Os arquivos: cada página só recebe os da versão dela (?v=). Saem da cópia dessa
// versão; sem ela, da rede; e, se o servidor já estiver em outra, erro: a página
// recarrega sozinha (fim do index.html), já na nova.
const NO_PC = /^(localhost|127\.0\.0\.1)$/.test(self.location.hostname); // mexendo no app: sempre o arquivo de agora
async function arquivo(pedido) {
  const { href, searchParams } = new URL(pedido.url), v = searchParams.get("v");
  const novo = daNova.get(href);
  if (novo) { daNova.delete(href); return novo; }
  const guardado = await daCopia(pedido, v || VERSAO);
  if (guardado && !NO_PC) return guardado;
  const doCodigo = CODIGO.some(nome => href === new URL(`${nome}?v=${v}`, self.location).href);
  try {
    const resposta = await fetch(pedido, { cache: "no-cache" });
    return doCodigo ? await conferir(resposta, Number(v)) : resposta;
  } catch {
    return guardado || Response.error();
  }
}
