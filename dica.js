// YAM v189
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
  // { tipo: "rolar", seguro: [faces], alvo: linha da tabela | null, sequencia } ou { tipo: "marcar", col, linha, valor }
  // (folga: só manda rolar se a média ganhar de marcar agora por mais que isso)
  function decidir(plano, faces, jogada, comAlvo = false, folga = 0) {
    const h = INDICE.get([...faces].sort((a, b) => a - b).join(""));
    const agora = jogada === 1 ? plano.melhor1[h] : plano.melhor[h];
    if (jogada < 3) {
      const [b, k] = plano.segurando(jogada === 1 ? plano.e2 : plano.e1, h);
      if (b > agora + folga + 1e-9) {
        const d = { tipo: "rolar", seguro: SEGUROS[k], alvo: null };
        if (comAlvo) {
          const a = alvoDe(plano, k, h);
          d.alvo = a ? a.linha : null;
          d.sequencia = !!(a && a.sequencia);
        }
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

  // O que a próxima rolagem mais traz de melhor (para dizer "buscando a Quadra"):
  // a linha de onde vem a maior parte do ganho de rolar (a chance de cada jeito
  // de os dados caírem vezes quanto a melhor marcação fica melhor que a de
  // agora). Contando só a chance, 2 3 4 5 na mão dava "buscando o 2" (empate com
  // a Sequência, e o 2 vem antes). { linha, sequencia } ou null; sequencia: as
  // duas Sequências servem (com 2 3 4 5, tanto o 1 quanto o 6).
  const S_MENOR = 8, S_MAIOR = 9;
  function alvoDe(plano, k, h) {
    const ganho = new Float64Array(N), agora = plano.melhor[h];
    for (let o = INICIO[k]; o < INICIO[k + 1]; o++) {
      const m = SAI_MAO[o], aMais = plano.melhor[m] - agora;
      if (aMais > 1e-9 && plano.melhorValor[m] > 0) ganho[plano.melhorCasa[m] % N] += SAI_CHANCE[o] * aMais;
    }
    let bi = -1;
    for (let i = 0; i < N; i++) if (ganho[i] > 1e-9 && (bi < 0 || ganho[i] > ganho[bi])) bi = i;
    if (bi < 0) return null;
    const outra = bi === S_MENOR ? S_MAIOR : bi === S_MAIOR ? S_MENOR : -1;
    return { linha: LINHA_DA_TABELA[bi], sequencia: outra >= 0 && ganho[outra] > 1e-9 };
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

  // ---------- olhar uma vez adiante antes de marcar ----------
  // Quanto a próxima vez rende em média (contando o que a nota diz do resto),
  // a partir da tabela do plano, jogando a vez inteira do melhor jeito.
  const VAZIO = SEGUROS.findIndex(s => s.length === 0);
  function valorDaVez(plano) {
    const v2 = new Float64Array(NM);
    for (let h = 0; h < NM; h++) v2[h] = Math.max(plano.melhor1[h], plano.segurando(plano.e2, h)[0]);
    let s = 0;
    for (let o = INICIO[VAZIO]; o < INICIO[VAZIO + 1]; o++) s += SAI_CHANCE[o] * v2[SAI_MAO[o]];
    return s;
  }

  // Os pontos que marcar v na casa dá agora (com os 30 do bônus, se fechar).
  function pontosAgora(tab, c, i, v) {
    if (i > 5) return v;
    let total1 = 0;
    for (let l = 0; l < 6; l++) total1 += Math.max(0, tab[c * N + l]);
    return total1 < META && total1 + v >= META ? v + 30 : v;
  }

  // Entre as k casas com a melhor nota para esta mão, a que rende mais quando se
  // joga a próxima vez inteira depois dela. { col, linha, valor }
  function marcarOlhando(plano, faces, primeira, fazNota, k = 3) {
    const tab = plano.tab, nota = fazNota(tab);
    const h = INDICE.get([...faces].sort((a, b) => a - b).join(""));
    const opcoes = [];
    for (let c = 0; c < COLS; c++) for (let i = 0; i < N; i++) {
      if (!vazia(tab, c, i)) continue;
      opcoes.push([nota(c, i, 0), c, i, 0]);
      const v = VALOR[h * N + i];
      if (v > 0 && podeMarcar(tab, c, i, v, primeira, plano.desc, plano.sub)) opcoes.push([nota(c, i, v), c, i, v]);
    }
    opcoes.sort((a, b) => b[0] - a[0]);
    let melhor = null, bq = -Infinity;
    const t2 = Int16Array.from(tab);
    for (const [, c, i, v] of opcoes.slice(0, k)) {
      t2[c * N + i] = v;
      const p2 = planejar(t2, fazNota(t2));
      const q = pontosAgora(tab, c, i, v) + (p2 ? valorDaVez(p2) : 0);
      t2[c * N + i] = -1;
      if (q > bq) { bq = q; melhor = { col: c, linha: LINHA_DA_TABELA[i], valor: v }; }
    }
    return melhor;
  }

  // ---------- jogar uma partida inteira (para o treino) ----------
  // fazNota(tab) -> nota; sortear() -> 1 a 6. Devolve a tabela e o total.
  // (olhar: quantas casas conferir olhando a próxima vez antes de marcar; 0 = não olhar)
  function jogarPartida(fazNota, sortear, aoMarcar = null, olhar = 0) {
    const tab = new Int16Array(COLS * N).fill(-1);
    for (let vez = 0; vez < COLS * N; vez++) {
      const plano = planejar(tab, fazNota(tab));
      const faces = [0, 0, 0, 0, 0];
      let seguro = [];
      for (let jogada = 1; ; jogada++) {
        for (let d = seguro.length; d < 5; d++) faces[d] = sortear();
        for (let d = 0; d < seguro.length; d++) faces[d] = seguro[d];
        let d = decidir(plano, faces, jogada);
        if (d.tipo === "rolar") { seguro = d.seguro; continue; }
        if (olhar > 1) d = marcarOlhando(plano, faces, jogada === 1, fazNota, olhar);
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
  const NF = 96; // quantas características da tabela a rede olha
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
    // por coluna: casas abertas em cima e embaixo, quanto falta para o bônus e a folga
    for (let c = 0; c < COLS; c++) {
      let cima = 0, baixo = 0, total1 = 0, possivel = 0;
      for (let l = 0; l < 6; l++) { const v = tab[c * N + l]; if (v >= 0) total1 += v; else { cima++; possivel += 5 * (l + 1); } }
      for (let l = 6; l < N; l++) if (tab[c * N + l] < 0) baixo++;
      x[k++] = cima / 6;
      x[k++] = baixo / 7;
      x[k++] = total1 >= META ? 0 : Math.min(1, (META - total1) / 60);
      x[k++] = total1 >= META ? 0 : Math.max(-1, Math.min(1, (total1 + possivel - META) / 60));
    }
    return x;
  }

  // rede: { nf, nh, w1t (nf × nh: os pesos de cada característica), b1, w2, b2 }
  function avaliarRede(rede, x) {
    const { nf, nh, w1t, b1, w2 } = rede;
    const h = Float32Array.from(b1);
    for (let f = 0; f < nf; f++) { const xf = x[f]; if (xf === 0) continue; const o = f * nh; for (let j = 0; j < nh; j++) h[j] += w1t[o + j] * xf; }
    let s = rede.b2;
    for (let j = 0; j < nh; j++) if (h[j] > 0) s += w2[j] * h[j];
    return s * 100; // em pontos
  }

  // A rede guardada como texto em base64: Float32 (nf, nh, w1t, b1, w2, b2), ou,
  // começando por "q16:", Float32 (nf, nh, b2 e as três escalas) e os pesos em
  // 16 bits (metade do tamanho, quase sem diferença nas notas).
  function redeDeTexto(texto) {
    const q16 = texto.startsWith("q16:");
    // base64 à mão (funciona no navegador, no Node e nos testes)
    const ALFA = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const limpo = texto.slice(q16 ? 4 : 0).replace(/=+$/, "");
    const bytes = new Uint8Array(Math.floor(limpo.length * 3 / 4));
    let acc = 0, bits = 0, n = 0;
    for (let i = 0; i < limpo.length; i++) {
      acc = (acc << 6) | ALFA.indexOf(limpo[i]); bits += 6;
      if (bits >= 8) { bits -= 8; bytes[n++] = (acc >> bits) & 255; }
    }
    if (q16) {
      const cab = new Float32Array(bytes.buffer, 0, 6), pesos = new Int16Array(bytes.buffer, 24);
      const nf = cab[0], nh = cab[1];
      let k = 0;
      const pegar = (q, escala) => Float32Array.from(pesos.subarray(k, (k += q)), w => w * escala);
      return { nf, nh, w1t: pegar(nf * nh, cab[3]), b1: pegar(nh, cab[4]), w2: pegar(nh, cab[5]), b2: cab[2] };
    }
    const tudo = new Float32Array(bytes.buffer);
    const nf = tudo[0], nh = tudo[1];
    let k = 2;
    const pegar = q => tudo.slice(k, (k += q));
    return { nf, nh, w1t: pegar(nf * nh), b1: pegar(nh), w2: pegar(nh), b2: tudo[k] };
  }

  // A conta é feita uma vez para a tabela da vez; para cada marcação possível,
  // só entram as características que mudam (bem mais rápido).
  function notaDaRede(rede) {
    const { nf, nh, w1t, b1, w2, b2 } = rede;
    if (nf !== NF) throw new Error("rede com outras características");
    const x1 = new Float32Array(nf), h = new Float32Array(nh);
    return tab => {
      const t = Int16Array.from(tab);
      const x0 = caracteristicas(t, new Float32Array(nf));
      const h0 = Float32Array.from(b1);
      for (let f = 0; f < nf; f++) { const xf = x0[f]; if (xf === 0) continue; const o = f * nh; for (let j = 0; j < nh; j++) h0[j] += w1t[o + j] * xf; }
      return (c, i, v) => {
        let pontos = v;
        if (i <= 5) {
          let total1 = 0;
          for (let l = 0; l < 6; l++) total1 += Math.max(0, t[c * N + l]);
          if (total1 < META && total1 + v >= META) pontos += 30;
        }
        const antes = t[c * N + i];
        t[c * N + i] = v;
        caracteristicas(t, x1);
        t[c * N + i] = antes;
        h.set(h0);
        for (let f = 0; f < nf; f++) {
          const d = x1[f] - x0[f];
          if (d === 0) continue;
          const o = f * nh;
          for (let j = 0; j < nh; j++) h[j] += w1t[o + j] * d;
        }
        let s = b2;
        for (let j = 0; j < nh; j++) if (h[j] > 0) s += w2[j] * h[j];
        return pontos + s * 100;
      };
    };
  }

  // A rede que o app usa (treinada com treino/treinar-rede.js e posta aqui por
  // treino/por-rede.py), em Float32 base64.
  const REDE = "q16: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";
  let notaPronta = null;
  const notaPadrao = () => notaPronta || (notaPronta = notaDaRede(redeDeTexto(REDE)));

  const Dica = { N, COLS, LINHA_DA_TABELA, MAOS, planejar, decidir, melhorAgora, marcarOlhando, valorDaVez, notaHeuristica, jogarPartida, daTabelaDoApp, totalDaTabela, podeMarcar, proximaDescida, proximaSubida,
    NF, caracteristicas, avaliarRede, redeDeTexto, notaDaRede, notaPadrao };
  if (typeof module !== "undefined" && module.exports) module.exports = Dica;
  else raiz.Dica = Dica;
})(typeof globalThis !== "undefined" ? globalThis : this);
