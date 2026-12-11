// Ajudantes do treino da rede. A rede em si (as características, a conta e a
// nota de cada marcação) fica no dica.js, o mesmo código que o app usa.
"use strict";
const Dica = require("../dica.js");
const NF = Dica.NF;

function aleatorios(semente) {
  let s = semente;
  return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff - 0.5; };
}

function novaRede(nh = 128, semente = 1) {
  const aleatorio = aleatorios(semente);
  const w1t = new Float32Array(NF * nh), b1 = new Float32Array(nh).fill(0.05), w2 = new Float32Array(nh);
  for (let i = 0; i < w1t.length; i++) w1t[i] = aleatorio() * 2 * Math.sqrt(6 / (NF + nh));
  for (let j = 0; j < nh; j++) w2[j] = aleatorio() * 0.2;
  return { nf: NF, nh, w1t, b1, w2, b2: 0 };
}

// A rede publicada na v154 (80 características, 64 neurônios, pesos por neurônio)
// como ponto de partida de uma rede maior: os neurônios novos começam com peso
// de saída zero, então a rede nova começa decidindo igual à antiga.
function deRedeAntiga(texto, nh = 128, semente = 3) {
  const b = Buffer.from(texto, "base64");
  const velho = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
  const NFV = 80, NHV = 64;
  if (velho.length !== NHV * NFV + 2 * NHV + 1) throw new Error("não é a rede antiga");
  const rede = novaRede(nh, semente);
  for (let j = 0; j < NHV; j++) {
    for (let f = 0; f < NF; f++) rede.w1t[f * nh + j] = f < NFV ? velho[j * NFV + f] : 0;
    rede.b1[j] = velho[NHV * NFV + j];
    rede.w2[j] = velho[NHV * NFV + NHV + j];
  }
  for (let j = NHV; j < nh; j++) rede.w2[j] = 0;
  rede.b2 = velho[velho.length - 1];
  return rede;
}

// A conta da rede guardando os neurônios escondidos (para aprender).
function avaliar(rede, x, h) {
  const { nf, nh, w1t, b1, w2 } = rede;
  h.set(b1);
  for (let f = 0; f < nf; f++) { const xf = x[f]; if (xf === 0) continue; const o = f * nh; for (let j = 0; j < nh; j++) h[j] += w1t[o + j] * xf; }
  let s = rede.b2;
  for (let j = 0; j < nh; j++) if (h[j] > 0) s += w2[j] * h[j];
  return s * 100;
}

function paraTexto(rede) {
  const { nf, nh } = rede;
  const tudo = new Float32Array(2 + nf * nh + 2 * nh + 1);
  tudo[0] = nf; tudo[1] = nh;
  tudo.set(rede.w1t, 2); tudo.set(rede.b1, 2 + nf * nh); tudo.set(rede.w2, 2 + nf * nh + nh); tudo[tudo.length - 1] = rede.b2;
  return Buffer.from(tudo.buffer).toString("base64");
}

// A mesma rede com os pesos em 16 bits (é o que vai para o dica.js).
function paraTextoCompacto(rede) {
  const { nf, nh } = rede;
  const partes = [rede.w1t, rede.b1, rede.w2];
  const escalas = partes.map(p => Math.max(1e-12, ...Array.from(p, Math.abs)) / 32767);
  const cab = new Float32Array([nf, nh, rede.b2, ...escalas]);
  const pesos = new Int16Array(nf * nh + 2 * nh);
  let k = 0;
  partes.forEach((p, q) => { for (const w of p) pesos[k++] = Math.round(w / escalas[q]); });
  return "q16:" + Buffer.concat([Buffer.from(cab.buffer), Buffer.from(pesos.buffer)]).toString("base64");
}

module.exports = { NF, novaRede, deRedeAntiga, avaliar, paraTexto, paraTextoCompacto, deTexto: Dica.redeDeTexto, caracteristicas: Dica.caracteristicas, notaDaRede: Dica.notaDaRede };
