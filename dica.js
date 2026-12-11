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

  // ---------- a nota pela rede (treinada em partidas simuladas: treino/) ----------
  // A rede olha a tabela depois de uma marcação e estima quantos pontos ainda dá
  // para fazer até o fim. A nota de uma marcação é o que ela vale agora (com os
  // 30 do bônus, se fechar) mais essa estimativa.
  const NF = 80, NH = 64;
  const REF_CIMA = [2, 4, 9, 12, 15, 18];

  // As características da tabela (todas perto de 0 a 1).
  function caracteristicas(tab, x) {
    let k = 0, abertas = 0;
    for (let c = 0; c < COLS; c++) for (let i = 0; i < N; i++) { const a = tab[c * N + i] < 0 ? 1 : 0; x[k++] = a; abertas += a; }
    for (let c = 0; c < COLS; c++) {
      let total1 = 0, possivel = 0, ref = 0;
      for (let l = 0; l < 6; l++) {
        const v = tab[c * N + l];
        if (v >= 0) total1 += v; else { possivel += 5 * (l + 1); ref += REF_CIMA[l]; }
      }
      x[k++] = Math.min(total1, 90) / 60;
      x[k++] = total1 >= META ? 1 : 0;
      x[k++] = total1 < META && total1 + possivel >= META ? 1 : 0;
      x[k++] = total1 >= META ? 0 : Math.max(-2, Math.min(2, (total1 + ref - META) / 30));
      const mn = tab[c * N + MIN_I], mx = tab[c * N + MAX_I];
      x[k++] = mn > 0 ? mn / 30 : 0;
      x[k++] = mx > 0 ? mx / 30 : 0;
    }
    let desc = -1;
    for (let i = 0; i < N; i++) if (tab[i] < 0) { desc = i; break; }
    let sub = 0;
    for (let i = 0; i < N; i++) if (tab[N + i] < 0) sub++;
    x[k++] = desc < 0 ? 1 : desc / N;
    x[k++] = desc < 0 ? 1 : 0;
    x[k++] = sub / N;
    x[k++] = abertas / 52;
    return x;
  }

  function avaliarRede(rede, x) {
    let saida = rede.b2;
    for (let j = 0; j < NH; j++) {
      let s = rede.b1[j];
      const o = j * NF;
      for (let f = 0; f < NF; f++) s += rede.w1[o + f] * x[f];
      if (s > 0) saida += rede.w2[j] * s;
    }
    return saida * 100; // em pontos
  }

  // A rede guardada como texto (Float32 em base64).
  function redeDeTexto(texto) {
    // base64 à mão (funciona no navegador, no Node e nos testes)
    const ALFA = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const limpo = texto.replace(/=+$/, "");
    const bytes = new Uint8Array(Math.floor(limpo.length * 3 / 4));
    let acc = 0, bits = 0, n = 0;
    for (let i = 0; i < limpo.length; i++) {
      acc = (acc << 6) | ALFA.indexOf(limpo[i]); bits += 6;
      if (bits >= 8) { bits -= 8; bytes[n++] = (acc >> bits) & 255; }
    }
    const tudo = new Float32Array(bytes.buffer);
    return { w1: tudo.slice(0, NH * NF), b1: tudo.slice(NH * NF, NH * NF + NH), w2: tudo.slice(NH * NF + NH, NH * NF + 2 * NH), b2: tudo[tudo.length - 1] };
  }

  function notaDaRede(rede) {
    const x = new Float32Array(NF);
    return tab => {
      const t = Int16Array.from(tab);
      return (c, i, v) => {
        let pontos = v;
        if (i <= 5) {
          let total1 = 0;
          for (let l = 0; l < 6; l++) total1 += Math.max(0, t[c * N + l]);
          if (total1 < META && total1 + v >= META) pontos += 30;
        }
        const antes = t[c * N + i];
        t[c * N + i] = v;
        const futuro = avaliarRede(rede, caracteristicas(t, x));
        t[c * N + i] = antes;
        return pontos + futuro;
      };
    };
  }

  // A rede que o app usa (treinada com treino/treinar-rede.js e posta aqui por
  // treino/por-rede.py), em Float32 base64.
  const REDE = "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";
  let notaPronta = null;
  const notaPadrao = () => notaPronta || (notaPronta = notaDaRede(redeDeTexto(REDE)));

  const Dica = { N, COLS, LINHA_DA_TABELA, MAOS, planejar, decidir, melhorAgora, notaHeuristica, jogarPartida, daTabelaDoApp, totalDaTabela, podeMarcar, proximaDescida, proximaSubida,
    NF, NH, caracteristicas, avaliarRede, redeDeTexto, notaDaRede, notaPadrao };
  if (typeof module !== "undefined" && module.exports) module.exports = Dica;
  else raiz.Dica = Dica;
})(typeof globalThis !== "undefined" ? globalThis : this);
