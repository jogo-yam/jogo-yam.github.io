// Uma tela de mentira para os testes que precisam dos elementos de verdade
// (digitar numa casa, ler o que ficou escrito, tocar num botão, fechar uma
// janela). Lê o index.html e faz o que o app usa; não desenha nada. O que não
// existe aqui (canvas, medidas) aceita qualquer coisa e não faz nada.
const { carregarApp, qualquerCoisa, lerArquivo } = require("./carregar-app.js");

const PEDACOS = /<!--[\s\S]*?-->|<!doctype[^>]*>|<(script|style)\b[\s\S]*?<\/\1>|<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[\w:@-]+(?:\s*=\s*"[^"]*")?)*)\s*(\/?)>|[^<]+/gi;
const SEM_FIM = new Set(["meta", "link", "input", "br", "img", "hr"]); // não têm </fim>
const SINAIS = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&nbsp;": "\u00a0" };
const semSinais = t => t.replace(/&\w+;/g, s => SINAIS[s] ?? s);
const traco = nome => nome.replace(/[A-Z]/g, l => `-${l.toLowerCase()}`);
const ESTADOS = ["hidden", "disabled", "checked"]; // no HTML são atributos; no app, propriedades

// "td.proxima", '[data-key="6-0"]', "button:not([disabled])", ":scope"
function combinaUm(el, parte, escopo) {
  const naoTem = [...parte.matchAll(/:not\(([^)]+)\)/g)].map(m => m[1]);
  let resto = parte.replace(/:not\([^)]+\)/g, "");
  if (resto === ":scope") return el === escopo;
  for (const m of resto.matchAll(/\[([\w-]+)(?:=["']([^"']*)["'])?\]|([.#]?)([\w-]+)|\*|(:[\w-]+)/g)) {
    const [, atributo, valor, tipo, nome, estranho] = m;
    if (estranho) throw new Error(`a tela de mentira não conhece "${parte}"`);
    if (atributo ? !el.hasAttribute(atributo) || (valor !== undefined && el.getAttribute(atributo) !== valor)
      : tipo === "." ? !el.classList.contains(nome)
      : tipo === "#" ? el.id !== nome
      : nome && el.tagName !== nome.toUpperCase()) return false;
  }
  return naoTem.every(n => !combinaUm(el, n, escopo));
}
function combina(el, seletor, escopo) {
  return seletor.split(",").some(s => {
    const partes = s.trim().replace(/\s*>\s*/g, " > ").split(/\s+/);
    const daqui = (alvo, i) => {
      if (!alvo || !combinaUm(alvo, partes[i], escopo)) return false;
      if (i === 0) return true;
      if (partes[i - 1] === ">") return daqui(alvo.parentElement, i - 2);
      for (let p = alvo.parentElement; p; p = p.parentElement) if (daqui(p, i - 1)) return true;
      return false;
    };
    return daqui(el, partes.length - 1);
  });
}

function telaMinima() {
  const porId = new Map(), ouvintesDaPagina = {};
  const doc = { ativo: null, rodar: null, hidden: false, visibilityState: "visible" };

  // quem observa "hidden" e "class" dos elementos (MutationObserver)
  const observados = [];
  class MutationObserver {
    constructor(avisar) { Object.assign(this, { avisar, fila: [] }); }
    observe(alvo, opcoes) { observados.push({ alvo, opcoes, quem: this }); }
  }
  function mudou(el, atributo) {
    for (const { alvo, opcoes, quem } of observados) {
      if (!opcoes.attributeFilter.includes(atributo) || !(alvo === el || (opcoes.subtree && alvo.contains(el)))) continue;
      if (!quem.fila.length) queueMicrotask(() => quem.avisar(quem.fila.splice(0)));
      quem.fila.push({ target: el, attributeName: atributo });
    }
  }
  const semFoco = () => !doc.ativo || !doc.ativo.isConnected || !!doc.ativo.closest("[hidden]"); // saiu da página, ou não aparece mais

  function criar(tag) {
    const ouvintes = {}, atributos = new Map(), classes = new Set();
    let nos = [], id = ""; // nos: textos e elementos, na ordem
    const tirar = f => { nos = nos.filter(n => n !== f); f.parentElement = null; };
    const soltar = f => { if (f.parentElement) f.parentElement.tirar(f); f.parentElement = proxy; return f; };
    const el = {
      tagName: tag.toUpperCase(), parentElement: null, hidden: false, disabled: false, checked: false, value: "",
      scrollTop: 0, scrollWidth: 0, scrollHeight: 0, clientWidth: 0, clientHeight: 0, offsetWidth: 0, offsetHeight: 0, onclick: null, tirar,
      style: { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; }, getPropertyValue(k) { return this[k] || ""; } },
      dataset: new Proxy({}, {
        get: (_, k) => (typeof k === "string" ? atributos.get(`data-${traco(k)}`) : undefined),
        set: (_, k, v) => { atributos.set(`data-${traco(k)}`, String(v)); return true; },
        deleteProperty: (_, k) => { atributos.delete(`data-${traco(k)}`); return true; },
        has: (_, k) => atributos.has(`data-${traco(k)}`)
      }),
      classList: {
        add: (...c) => { c.forEach(x => classes.add(x)); mudou(proxy, "class"); },
        remove: (...c) => { c.forEach(x => classes.delete(x)); mudou(proxy, "class"); },
        contains: c => classes.has(c),
        toggle: (c, sim = !classes.has(c)) => { if (sim) classes.add(c); else classes.delete(c); mudou(proxy, "class"); return !!sim; }
      },
      get id() { return id; }, set id(v) { id = String(v); porId.set(id, proxy); },
      get className() { return [...classes].join(" "); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach(c => classes.add(c)); },
      get children() { return nos.filter(n => typeof n !== "string"); },
      get childElementCount() { return el.children.length; },
      get firstChild() { return nos[0] ?? null; }, get firstElementChild() { return el.children[0] || null; },
      get lastElementChild() { return el.children.at(-1) || null; },
      get isConnected() { return html.contains(proxy); },
      get form() { return el.closest("form"); },
      get textContent() { return nos.map(n => (typeof n === "string" ? n : n.textContent)).join(""); },
      set textContent(v) {
        // tirar da página o campo com o cursor avisa "change", se o texto mudou (como no Chrome)
        const campo = doc.ativo;
        if (campo && campo !== proxy && el.contains(campo) && campo.value !== campo.aoEntrar && campo.semChange !== true) campo.avisar("change");
        el.children.forEach(tirar);
        nos = v === null || v === "" ? [] : [String(v)];
      },
      get innerHTML() { return el.textContent; }, set innerHTML(v) { el.textContent = ""; ler(String(v), proxy); },
      insertAdjacentHTML: (lugar, v) => {
        const antes = nos;
        if (lugar === "afterbegin") nos = [];
        ler(String(v), proxy);
        if (lugar === "afterbegin") nos = [...nos, ...antes];
      },
      setAttribute: (k, v) => {
        if (k === "id") el.id = v; else if (k === "class") el.className = v; else if (k === "value") el.value = String(v);
        else if (ESTADOS.includes(k)) el[k] = true; else atributos.set(k, String(v));
      },
      getAttribute: k => (k === "id" ? id || null : k === "class" ? el.className || null : ESTADOS.includes(k) ? (el[k] ? "" : null) : atributos.get(k) ?? null),
      hasAttribute: k => el.getAttribute(k) !== null,
      removeAttribute: k => { if (ESTADOS.includes(k)) el[k] = false; else atributos.delete(k); },
      toggleAttribute: (k, sim = !el.hasAttribute(k)) => { if (sim) el.setAttribute(k, ""); else el.removeAttribute(k); return !!sim; },
      append: (...fs) => fs.forEach(f => nos.push(f && typeof f === "object" ? soltar(f) : String(f))),
      prepend: (...fs) => { nos = [...fs.map(f => (typeof f === "object" ? soltar(f) : String(f))), ...nos]; },
      appendChild: f => { el.append(f); return f; },
      replaceChildren: (...fs) => { el.textContent = ""; el.append(...fs); },
      depois: (irmao, fs) => { const novos = fs.map(f => (typeof f === "object" ? soltar(f) : String(f))); nos.splice(nos.indexOf(irmao) + 1, 0, ...novos); },
      after: (...fs) => el.parentElement.depois(proxy, fs),
      replaceWith: (...fs) => { const pai = el.parentElement; pai.depois(proxy, fs); pai.tirar(proxy); },
      remove: () => { if (el.parentElement) el.parentElement.tirar(proxy); },
      contains: x => { for (let p = x; p; p = p.parentElement) if (p === proxy) return true; return false; },
      matches: s => combina(proxy, s, proxy),
      closest: s => { for (let p = proxy; p; p = p.parentElement) if (combina(p, s, p)) return p; return null; },
      querySelectorAll: s => {
        const achados = [], ver = x => x.children.forEach(f => { if (combina(f, s, proxy)) achados.push(f); ver(f); });
        ver(proxy);
        return achados;
      },
      querySelector: s => el.querySelectorAll(s)[0] || null,
      scrollIntoView() {}, select() {}, getClientRects: () => (el.isConnected && !el.closest("[hidden]") ? [{}] : []),
      getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }),
      addEventListener: (tipo, f) => { (ouvintes[tipo] ||= []).push(f); },
      removeEventListener: (tipo, f) => { ouvintes[tipo] = (ouvintes[tipo] || []).filter(o => o !== f); },
      ouvir: evento => {
        for (const f of ouvintes[evento.type] || []) f.call(proxy, evento);
        const noHtml = atributos.get(`on${evento.type}`); // onclick="…" do index.html
        if (el[`on${evento.type}`]) el[`on${evento.type}`].call(proxy, evento);
        else if (noHtml && doc.rodar) doc.rodar(`(function (event) { ${noHtml} })`).call(proxy, evento);
      },
      // avisa este elemento e, como no navegador, os que o contêm (menos focus e blur)
      avisar: (tipo, dados = {}) => {
        let parou = false;
        const evento = { type: tipo, target: proxy, defaultPrevented: false, stopPropagation() { parou = true; }, ...dados };
        evento.preventDefault = () => { evento.defaultPrevented = true; };
        for (let p = proxy; p && !parou; p = p.parentElement) { p.ouvir(evento); if (tipo === "focus" || tipo === "blur") return evento; }
        if (!parou) (ouvintesDaPagina[tipo] || []).forEach(f => f(evento));
        return evento;
      },
      click: () => {
        if (el.disabled) return;
        if (atributos.get("type") === "checkbox") { el.checked = !el.checked; el.avisar("change"); }
        el.avisar("click");
      },
      focus: () => {
        if (doc.ativo === proxy || el.disabled || !el.isConnected || el.closest("[hidden]")) return; // (o que não aparece não recebe foco)
        if (!semFoco()) doc.ativo.blur();
        doc.ativo = proxy;
        el.aoEntrar = el.value;
        el.avisar("focus");
        el.avisar("focusin");
      },
      // ao sair: "change" (se o texto mudou desde que entrou) e "blur"
      blur: () => {
        if (doc.ativo !== proxy) return;
        doc.ativo = null;
        if (el.value !== el.aoEntrar && !el.semChange) el.avisar("change");
        el.avisar("blur");
      },
      // a pessoa digita, uma tecla por vez, por cima do que estava selecionado
      digitar: teclas => {
        el.focus();
        let v = "";
        for (const t of teclas) {
          if (doc.ativo !== proxy) return;
          el.value = v += t;
          el.avisar("input");
        }
      },
      apagar: () => { el.focus(); el.value = ""; el.avisar("input"); }
    };
    const proxy = new Proxy(el, {
      get: (alvo, k) => (k in alvo ? alvo[k] : typeof k === "symbol" || k === "then" || /^on/.test(k) ? undefined : qualquerCoisa()),
      set: (alvo, k, v) => { alvo[k] = v; if (k === "hidden") mudou(proxy, "hidden"); return true; }
    });
    return proxy;
  }

  function ler(fonte, dentro) {
    const pilha = [dentro];
    for (const [pedaco, , fim, tag, atributos, semFilhos] of fonte.matchAll(PEDACOS)) {
      if (fim) { if (pilha.length > 1 && pilha.at(-1).tagName === fim.toUpperCase()) pilha.pop(); continue; }
      if (!tag) { if (pedaco[0] !== "<") pilha.at(-1).append(semSinais(pedaco)); continue; }
      const novo = criar(tag);
      for (const [, nome, valor = ""] of atributos.matchAll(/([\w:@-]+)(?:\s*=\s*"([^"]*)")?/g)) novo.setAttribute(nome, semSinais(valor));
      pilha.at(-1).append(novo);
      if (!semFilhos && !SEM_FIM.has(tag.toLowerCase())) pilha.push(novo);
    }
  }

  const html = criar("html");
  ler(lerArquivo("index.html").replace(/^[\s\S]*?<html[^>]*>/, "").replace(/<\/html>[\s\S]*$/, ""), html);
  const body = html.children.find(f => f.tagName === "BODY");
  Object.assign(doc, {
    MutationObserver, documentElement: html, body, head: html.children.find(f => f.tagName === "HEAD"),
    createElement: criar, createElementNS: (_, tag) => criar(tag),
    getElementById: id => { const el = porId.get(id); return el && el.isConnected ? el : null; },
    querySelector: html.querySelector, querySelectorAll: html.querySelectorAll,
    addEventListener: (tipo, f) => { (ouvintesDaPagina[tipo] ||= []).push(f); }, removeEventListener() {},
    // uma tecla (Esc, Enter…) no que está com o foco
    tecla: (key, dados = {}) => doc.activeElement.avisar("keydown", { key, ...dados })
  });
  Object.defineProperty(doc, "activeElement", { get: () => (semFoco() ? body : doc.ativo) });
  return new Proxy(doc, {
    get: (alvo, k) => (k in alvo ? alvo[k] : typeof k === "symbol" || k === "then" ? undefined : qualquerCoisa()),
    set: (alvo, k, v) => { alvo[k] = v; return true; }
  });
}

// (os relógios do app não seguram o fim do teste)
const solto = f => (...a) => { const t = f(...a); t.unref(); return t; };

// O app aberto na tela do jogo, com atalhos para olhar e tocar nas coisas. As
// perguntas ficam em `perguntas` e são respondidas com `resposta`.
function abrirApp({ armazenado = {}, document = telaMinima(), ...extras } = {}) {
  const r = carregarApp({ armazenado, extras: { document, performance, scrollTo() {}, requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    setTimeout: solto(setTimeout), setInterval: solto(setInterval), ...extras } });
  document.rodar = r.rodar; // (os onclick="…" do index.html)
  const id = nome => document.getElementById(nome);
  const casa = key => id("tableBody").querySelector(`[data-key="${key}"] input`);
  r.rodar(`globalThis.perguntas = []; globalThis.resposta = true;
    perguntar = async p => { perguntas.push(p); return resposta; };
    mostrarTela("tela-jogo");`);
  return { ...r, id, casa, document, total: () => id("total-geral-final").querySelector(".total-numero").textContent,
    aviso: () => id("legenda").querySelector("span").textContent };
}

module.exports = { telaMinima, abrirApp };
