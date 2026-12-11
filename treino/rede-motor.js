// A rede da dica: estima quantos pontos ainda dá para fazer a partir de uma
// tabela (depois de uma marcação). Vai para dentro do dica.js quando pronta.
"use strict";
const N = 13, COLS = 4, MIN_I = 10, MAX_I = 11, META = 60;
const REF_CIMA = [2, 4, 9, 12, 15, 18];
const NF = 80;   // características da tabela
const NH = 64;   // neurônios escondidos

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

// rede: { w1: Float32Array(NH*NF), b1: Float32Array(NH), w2: Float32Array(NH), b2: number }
function avaliar(rede, x, h = null) {
  let saida = rede.b2;
  for (let j = 0; j < NH; j++) {
    let s = rede.b1[j];
    const o = j * NF;
    for (let f = 0; f < NF; f++) s += rede.w1[o + f] * x[f];
    if (h) h[j] = s;
    if (s > 0) saida += rede.w2[j] * s;
  }
  return saida * 100; // em pontos
}

function novaRede(semente = 1) {
  let s = semente;
  const aleatorio = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff - 0.5; };
  const w1 = new Float32Array(NH * NF), b1 = new Float32Array(NH), w2 = new Float32Array(NH);
  for (let i = 0; i < w1.length; i++) w1[i] = aleatorio() * 2 * Math.sqrt(6 / (NF + NH));
  for (let j = 0; j < NH; j++) { w2[j] = aleatorio() * 0.2; b1[j] = 0.05; }
  return { w1, b1, w2, b2: 0 };
}

// A nota de cada marcação pela rede: os pontos de agora (com o bônus, se fechar)
// mais o que a rede estima para depois.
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
      const futuro = avaliar(rede, caracteristicas(t, x));
      t[c * N + i] = antes;
      return pontos + futuro;
    };
  };
}

// Para guardar a rede no dica.js (Float32 em base64).
function paraTexto(rede) {
  const tudo = new Float32Array(NH * NF + NH + NH + 1);
  tudo.set(rede.w1, 0); tudo.set(rede.b1, NH * NF); tudo.set(rede.w2, NH * NF + NH); tudo[tudo.length - 1] = rede.b2;
  return Buffer.from(tudo.buffer).toString("base64");
}
function deTexto(texto) {
  const b = Buffer.from(texto, "base64");
  const tudo = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
  return { w1: tudo.slice(0, NH * NF), b1: tudo.slice(NH * NF, NH * NF + NH), w2: tudo.slice(NH * NF + NH, NH * NF + 2 * NH), b2: tudo[tudo.length - 1] };
}

module.exports = { NF, NH, caracteristicas, avaliar, novaRede, notaDaRede, paraTexto, deTexto };
