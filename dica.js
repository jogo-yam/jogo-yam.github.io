// Motor da dica de jogada, sem tela: o app usa para a dica, e o treino
// (treino/) usa para jogar milhões de partidas simuladas.
//
// A tabela aqui é uma lista de 52 números: tab[col * 13 + i], com col 0 ↓, 1 ↑,
// 2 D, 3 S, e i a linha de jogo na ordem (0 a 5: números; 6 Q, 7 F, 8 S-, 9 S+,
// 10 MIN, 11 MAX, 12 YAM). -1 é casa vazia; 0, riscada.
//
// A conta de uma vez é exata: para cada um dos 252 jeitos de os dados caírem
// (sem contar a ordem), o melhor a fazer em cada jogada, e a média de cada jeito
// de segurar. O que fica para depois da vez entra por uma "nota" de cada
// marcação (quanto ela rende para a partida), que vem de fora: a heurística ou
// a rede treinada.
(function (raiz) {
  "use strict";

  const N = 13, COLS = 4;
  const DESC = 0, SUB = 1, SECO = 3;
  const MIN_I = 10, MAX_I = 11;
  const LINHA_DA_TABELA = [0, 1, 2, 3, 4, 5, 9, 10, 11, 12, 13, 14, 15];
  const META = 60;

  // ---------- as mãos ----------
  const MAOS = [];          // [faces ordenadas]
  const INDICE = new Map(); // "11234" -> índice
  (function montar(a, de) {
    if (a.length === 5) { INDICE.set(a.join(""), MAOS.length); MAOS.push(a); return; }
    for (let f = de; f <= 6; f++) montar([...a, f], f);
  })([], 1);
  const NM = MAOS.length; // 252

  function valorNaLinha(i, mao) {
    const qtd = [0, 0, 0, 0, 0, 0, 0];
    let soma = 0;
    for (const f of mao) { qtd[f]++; soma += f; }
    if (i <= 5) return qtd[i + 1] ? (i + 1) * qtd[i + 1] : -1;
    const iguais = n => qtd.findIndex((q, f) => f > 0 && q === n);
    const ord = mao.join("");
    switch (i) {
      case 6: return iguais(4) > 0 ? 20 + 4 * iguais(4) : -1;            // Quadra (exatamente 4)
      case 7: return qtd.includes(3) && qtd.includes(2) ? 30 + soma : -1; // Full
      case 8: return ord === "12345" ? 50 : -1;
      case 9: return ord === "23456" ? 60 : -1;
      case 10: case 11: return soma;
      case 12: return iguais(5) > 0 ? 50 + 5 * iguais(5) : -1;
    }
    return -1;
  }
  const VALOR = new Int16Array(NM * N); // VALOR[h * 13 + i]: -1 = não vale ali
  for (let h = 0; h < NM; h++) for (let i = 0; i < N; i++) VALOR[h * N + i] = valorNaLinha(i, MAOS[h]);

  // ---------- segurar e rolar ----------
  // Os jeitos de segurar (de 0 a 4 dados): para cada um, as mãos que podem sair e a chance.
  const fat = n => (n <= 1 ? 1 : n * fat(n - 1));
  const SEGUROS = [];            // [faces seguradas]
  const SEGURO = new Map();      // "113" -> índice
  const inicio = [0], saiMao = [], saiChance = [];
  (function () {
    const multis = k => { const l = []; (function m(a, de) { if (a.length === k) { l.push(a); return; } for (let f = de; f <= 6; f++) m([...a, f], f); })([], 1); return l; };
    const rolar = [0, 1, 2, 3, 4, 5].map(k => multis(k).map(a => {
      const qtd = [0, 0, 0, 0, 0, 0, 0];
      a.forEach(f => qtd[f]++);
      return [a, fat(k) / qtd.reduce((p, q) => p * fat(q), 1) / 6 ** k];
    }));
    for (let j = 0; j <= 4; j++) {
      for (const s of multis(j)) {
        SEGURO.set(s.join(""), SEGUROS.length);
        SEGUROS.push(s);
        for (const [novos, chance] of rolar[5 - j]) {
          saiMao.push(INDICE.get([...s, ...novos].sort((a, b) => a - b).join("")));
          saiChance.push(chance);
        }
        inicio.push(saiMao.length);
      }
    }
  })();
  const NS = SEGUROS.length; // 126 (de 0 a 4 dados)
  const INICIO = Int32Array.from(inicio), SAI_MAO = Int16Array.from(saiMao), SAI_CHANCE = Float64Array.from(saiChance);
  // de cada mão, os jeitos diferentes de segurar (sem segurar os 5)
  const SEGUROS_DA_MAO = [];
  for (let h = 0; h < NM; h++) {
    const vistos = new Set();
    for (let m = 0; m < 31; m++) vistos.add(SEGURO.get(MAOS[h].filter((_, i) => m & (1 << i)).join("")));
    SEGUROS_DA_MAO.push(Int16Array.from(vistos));
  }

  // ---------- regras da tabela ----------
  const vazia = (tab, c, i) => tab[c * N + i] < 0;
  function proximaDescida(tab) { for (let i = 0; i < N; i++) if (tab[i] < 0) return i; return -1; }
  function proximaSubida(tab) { for (let i = N - 1; i >= 0; i--) if (tab[N + i] < 0) return i; return -1; }

  // Dá para marcar ponto (diferente de 0) com `v` nesta casa? (riscar pode sempre)
  function podeMarcar(tab, c, i, v, primeira, desc, sub) {
    if (!vazia(tab, c, i)) return false;
    if (c === DESC && i !== desc) return false;
    if (c === SUB && (desc !== -1 || i !== sub)) return false;
    if (c === SECO && !primeira) return false;
    if (i === MIN_I) { const mx = tab[c * N + MAX_I]; if (mx > 0 && v >= mx) return false; }
    if (i === MAX_I) { const mn = tab[c * N + MIN_I]; if (mn > 0 && v <= mn) return false; }
    return true;
  }

  function totalDaColuna(tab, c) {
    let cima = 0, baixo = 0;
    for (let i = 0; i < 6; i++) cima += Math.max(0, tab[c * N + i]);
    for (let i = 6; i < N; i++) baixo += Math.max(0, tab[c * N + i]);
    return cima + (cima >= META ? 30 : 0) + baixo;
  }
  const totalDaTabela = tab => [0, 1, 2, 3].reduce((s, c) => s + totalDaColuna(tab, c), 0);

  // ---------- a conta de uma vez ----------
  // nota(c, i, v): quanto marcar v na casa rende para a partida (v = 0 é riscar).
  // Devolve o plano da vez: o melhor de cada mão em cada jogada.
  function planejar(tab, nota) {
    const desc = proximaDescida(tab), sub = proximaSubida(tab);
    const cache = new Float64Array(COLS * N * 81).fill(NaN);
    const notaDe = (c, i, v) => {
      const k = (c * N + i) * 81 + v;
      let u = cache[k];
      if (u !== u) { u = nota(c, i, v); cache[k] = u; }
      return u;
    };
    // riscar: a mesma conta para qualquer mão
    let risca = -Infinity, riscaCasa = -1;
    const abertas = [], secas = [];
    for (let c = 0; c < COLS; c++) {
      for (let i = 0; i < N; i++) {
        if (!vazia(tab, c, i)) continue;
        const u = notaDe(c, i, 0);
        if (u > risca) { risca = u; riscaCasa = c * N + i; }
        if (c === SECO) secas.push(i);
        else if ((c === DESC && i === desc) || (c === SUB && desc === -1 && i === sub) || c === 2) abertas.push(c * N + i);
      }
    }
    if (riscaCasa < 0) return null; // tabela cheia
    // melhor marcação de cada mão: sem o Seco (2ª e 3ª jogadas) e com ele (1ª)
    const melhor = new Float64Array(NM), melhorCasa = new Int16Array(NM), melhorValor = new Int16Array(NM);
    const melhor1 = new Float64Array(NM), melhor1Casa = new Int16Array(NM), melhor1Valor = new Int16Array(NM);
    for (let h = 0; h < NM; h++) {
      let b = risca, bc = riscaCasa, bv = 0;
      for (const ci of abertas) {
        const c = (ci / N) | 0, i = ci - c * N, v = VALOR[h * N + i];
        if (v <= 0 || !podeMarcar(tab, c, i, v, false, desc, sub)) continue;
        const u = notaDe(c, i, v);
        if (u > b) { b = u; bc = ci; bv = v; }
      }
      melhor[h] = b; melhorCasa[h] = bc; melhorValor[h] = bv;
      for (const i of secas) {
        const v = VALOR[h * N + i];
        if (v <= 0 || !podeMarcar(tab, SECO, i, v, true, desc, sub)) continue;
        const u = notaDe(SECO, i, v);
        if (u > b) { b = u; bc = SECO * N + i; bv = v; }
      }
      melhor1[h] = b; melhor1Casa[h] = bc; melhor1Valor[h] = bv;
    }
    const media = valores => {
      const e = new Float64Array(NS);
      for (let k = 0; k < NS; k++) {
        let s = 0;
        for (let o = INICIO[k]; o < INICIO[k + 1]; o++) s += SAI_CHANCE[o] * valores[SAI_MAO[o]];
        e[k] = s;
      }
      return e;
    };
    const segurando = (e, h) => {
      let b = -Infinity, bk = -1;
      for (const k of SEGUROS_DA_MAO[h]) if (e[k] > b) { b = e[k]; bk = k; }
      return [b, bk];
    };
    const e1 = media(melhor);              // segurando, com 1 jogada depois
    const v1 = new Float64Array(NM);       // valor de cada mão com 1 jogada sobrando
    for (let h = 0; h < NM; h++) v1[h] = Math.max(melhor[h], segurando(e1, h)[0]);
    const e2 = media(v1);                  // segurando, com 2 jogadas depois
    return { tab, desc, sub, melhor, melhorCasa, melhorValor, melhor1, melhor1Casa, melhor1Valor, e1, e2, segurando };
  }

  // O que fazer com esta mão (faces) nesta jogada (1 a 3).
  // { tipo: "rolar", seguro: [faces], alvo: linha da tabela | null } ou { tipo: "marcar", col, linha, valor }
  // (folga: só manda rolar se a média ganhar de marcar agora por mais que isso)
  function decidir(plano, faces, jogada, comAlvo = false, folga = 0) {
    const h = INDICE.get([...faces].sort((a, b) => a - b).join(""));
    const agora = jogada === 1 ? plano.melhor1[h] : plano.melhor[h];
    if (jogada < 3) {
      const [b, k] = plano.segurando(jogada === 1 ? plano.e2 : plano.e1, h);
      if (b > agora + folga + 1e-9) {
        const d = { tipo: "rolar", seguro: SEGUROS[k], alvo: null };
        if (comAlvo) d.alvo = alvoDe(plano, k, h);
        return d;
      }
    }
    const ci = jogada === 1 ? plano.melhor1Casa[h] : plano.melhorCasa[h];
    const c = (ci / N) | 0;
    return { tipo: "marcar", col: c, linha: LINHA_DA_TABELA[ci - c * N], valor: jogada === 1 ? plano.melhor1Valor[h] : plano.melhorValor[h] };
  }

  // A melhor casa para marcar esta mão agora: { col, linha, valor } (valor 0 = riscar).
  function melhorAgora(plano, faces, primeira) {
    const h = INDICE.get([...faces].sort((a, b) => a - b).join(""));
    const ci = primeira ? plano.melhor1Casa[h] : plano.melhorCasa[h];
    const c = (ci / N) | 0;
    return { col: c, linha: LINHA_DA_TABELA[ci - c * N], valor: primeira ? plano.melhor1Valor[h] : plano.melhorValor[h] };
  }

  // O que a próxima rolagem mais traz de melhor (para dizer "buscando a Quadra").
  function alvoDe(plano, k, h) {
    const chances = new Float64Array(N);
    for (let o = INICIO[k]; o < INICIO[k + 1]; o++) {
      const m = SAI_MAO[o], ci = plano.melhorCasa[m], v = plano.melhorValor[m];
      if (v <= 0) continue;
      const i = ci % N, ja = VALOR[h * N + i];
      if (ja < 0 || v > ja) chances[i] += SAI_CHANCE[o];
    }
    let bi = -1;
    for (let i = 0; i < N; i++) if (chances[i] > 0 && (bi < 0 || chances[i] > chances[bi])) bi = i;
    return bi < 0 ? null : LINHA_DA_TABELA[bi];
  }

  // ---------- a nota pela heurística (quanto cada casa costuma render) ----------
  // p: { rende: { linha: [↓, ↑, D, S] }, pesoBonus, minFolgado, maxFolgado, empurrao }
  function notaHeuristica(p) {
    return tab => (c, i, v) => {
      let u = v - p.rende[LINHA_DA_TABELA[i]][c];
      if (i <= 5) {
        let total1 = 0, maximo = 0;
        for (let l = 0; l < 6; l++) {
          const x = tab[c * N + l];
          if (x >= 0) total1 += x; else if (l !== i) maximo += 5 * (l + 1);
        }
        if (!(total1 >= META || total1 + maximo + 5 * (i + 1) < META)) {
          const depois = total1 + v;
          if (depois >= META) u += p.pesoBonus;
          else if (depois + maximo < META) u -= p.pesoBonus;
        }
      } else if (i === MIN_I && v > 0 && vazia(tab, c, MAX_I)) u -= Math.max(0, v - p.minFolgado) * 3;
      else if (i === MAX_I && v > 0 && vazia(tab, c, MIN_I)) u -= Math.max(0, p.maxFolgado - v) * 2;
      if (c === DESC) u += p.empurrao;
      return u;
    };
  }

  // ---------- jogar uma partida inteira (para o treino) ----------
  // fazNota(tab) -> nota; sortear() -> 1 a 6. Devolve a tabela e o total.
  function jogarPartida(fazNota, sortear, aoMarcar = null) {
    const tab = new Int16Array(COLS * N).fill(-1);
    for (let vez = 0; vez < COLS * N; vez++) {
      const plano = planejar(tab, fazNota(tab));
      const faces = [0, 0, 0, 0, 0];
      let seguro = [];
      for (let jogada = 1; ; jogada++) {
        for (let d = seguro.length; d < 5; d++) faces[d] = sortear();
        for (let d = 0; d < seguro.length; d++) faces[d] = seguro[d];
        const d = decidir(plano, faces, jogada);
        if (d.tipo === "rolar") { seguro = d.seguro; continue; }
        const i = LINHA_DA_TABELA.indexOf(d.linha);
        if (aoMarcar) aoMarcar(tab, d.col, i, d.valor);
        tab[d.col * N + i] = d.valor;
        break;
      }
    }
    return { tab, total: totalDaTabela(tab) };
  }

  // A tabela do app ({ "linha-col": "valor" }) no formato daqui.
  function daTabelaDoApp(valores) {
    const tab = new Int16Array(COLS * N).fill(-1);
    for (let c = 0; c < COLS; c++) for (let i = 0; i < N; i++) {
      const x = valores[`${LINHA_DA_TABELA[i]}-${c}`];
      if (x !== undefined && x !== null && x !== "") tab[c * N + i] = Number(x) || 0;
    }
    return tab;
  }

  const Dica = { N, COLS, LINHA_DA_TABELA, MAOS, planejar, decidir, melhorAgora, notaHeuristica, jogarPartida, daTabelaDoApp, totalDaTabela, podeMarcar, proximaDescida, proximaSubida };
  if (typeof module !== "undefined" && module.exports) module.exports = Dica;
  else raiz.Dica = Dica;
})(typeof globalThis !== "undefined" ? globalThis : this);
