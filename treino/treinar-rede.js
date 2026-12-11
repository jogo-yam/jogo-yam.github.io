// Treina a rede da dica jogando partidas: cada tabela (depois de cada marcação)
// aprende quantos pontos vieram depois dela, misturando o que de fato veio com o
// que a própria rede estimava nas tabelas seguintes (TD-lambda: menos ruído).
// Sem rede inicial, começa imitando as partidas da heurística.
// node treino/treinar-rede.js <heuristica.json> <saida> <minutos> [rede inicial]
// Ambiente: NUCLEOS, NEURONIOS (128), JOGOS_VOLTA (8000), TAXA (0.0003), LAMBDA (0.8), VOLTA_INICIAL
const { Worker, isMainThread, parentPort, workerData } = require("worker_threads");
const fs = require("fs");
const os = require("os");
const Dica = require("../dica.js");
const R = require("./rede-motor.js");
const { NF } = R;
const LAMBDA = Number(process.env.LAMBDA ?? 0.8);

function sorteador(semente) {
  let s = semente >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return 1 + (s % 6); };
}

// ---------- o que cada processo faz: joga e devolve as amostras ----------
function jogar({ jogos, heuristica, rede, semente }) {
  const aRede = rede ? R.deTexto(rede) : null;
  const fazNota = aRede ? R.notaDaRede(aRede) : Dica.notaHeuristica(heuristica);
  const h = new Float32Array(aRede ? aRede.nh : 1);
  const sortear = sorteador(semente);
  const X = new Float32Array(jogos * 52 * NF), Y = new Float32Array(jogos * 52);
  const x = new Float32Array(NF);
  let n = 0, soma = 0;
  for (let j = 0; j < jogos; j++) {
    const recompensas = [], inicio = n;
    const r = Dica.jogarPartida(fazNota, sortear, (tab, c, i, v) => {
      let pontos = v;
      if (i <= 5) {
        let total1 = 0;
        for (let l = 0; l < 6; l++) total1 += Math.max(0, tab[c * 13 + l]);
        if (total1 < 60 && total1 + v >= 60) pontos += 30;
      }
      recompensas.push(pontos);
      const antes = tab[c * 13 + i];
      tab[c * 13 + i] = v;
      X.set(R.caracteristicas(tab, x), n * NF);
      tab[c * 13 + i] = antes;
      n++;
    });
    // o alvo de cada tabela: o que veio depois dela (sem rede: tudo o que de fato
    // veio; com rede: o que veio na marcação seguinte mais, em parte, o que a rede
    // estimava para a tabela seguinte)
    const T = recompensas.length;
    let alvo = 0;
    for (let t = T - 1; t >= 0; t--) {
      Y[inicio + t] = alvo;
      const v = !aRede || t === T - 1 ? 0 : R.avaliar(aRede, X.subarray((inicio + t) * NF, (inicio + t + 1) * NF), h);
      alvo = aRede ? recompensas[t] + (1 - LAMBDA) * v + LAMBDA * alvo : recompensas[t] + alvo;
    }
    soma += r.total;
  }
  return { X, Y, n, soma, jogos };
}

if (!isMainThread) {
  parentPort.postMessage(jogar(workerData));
} else {
  const [, , arqHeur, saida, minutos = "60", inicial] = process.argv;
  const heuristica = JSON.parse(fs.readFileSync(arqHeur, "utf8"));
  // (NUCLEOS: quantos processos; usar todos esquenta o PC por horas)
  const nucleos = Number(process.env.NUCLEOS || Math.max(1, Math.floor(os.cpus().length / 2)));
  const fim = Date.now() + Number(minutos) * 60000;

  async function partidas(jogos, rede) {
    const partes = Array.from({ length: nucleos }, (_, i) => Math.floor(jogos / nucleos) + (i < jogos % nucleos ? 1 : 0)).filter(Boolean);
    return Promise.all(partes.map((n, i) => new Promise((ok, erro) => {
      const w = new Worker(__filename, { workerData: { jogos: n, heuristica, rede: rede ? R.paraTexto(rede) : null, semente: (Math.random() * 2 ** 32) ^ (i * 2654435761) } });
      w.on("message", ok); w.on("error", erro);
    })));
  }

  // ---------- aprender (Adam, erro quadrático, em centenas de pontos) ----------
  const rede = inicial ? R.deTexto(fs.readFileSync(inicial, "utf8").trim()) : R.novaRede(Number(process.env.NEURONIOS || 128), 7);
  const NH = rede.nh;
  const params = [rede.w1t, rede.b1, rede.w2];
  const m = params.map(p => new Float32Array(p.length)), v = params.map(p => new Float32Array(p.length));
  let mb2 = 0, vb2 = 0, passo = 0;
  const g = params.map(p => new Float32Array(p.length));
  const h = new Float32Array(NH), dh = new Float32Array(NH);

  function aprender(lotes, taxa, epocas, tamanho = 512) {
    const X = [], Y = [];
    for (const l of lotes) for (let i = 0; i < l.n; i++) { X.push(l.X.subarray(i * NF, (i + 1) * NF)); Y.push(l.Y[i] / 100); }
    let erro = 0, contas = 0;
    for (let e = 0; e < epocas; e++) {
      const ordem = Array.from(Y.keys());
      for (let i = ordem.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ordem[i], ordem[j]] = [ordem[j], ordem[i]]; }
      for (let ini = 0; ini < ordem.length; ini += tamanho) {
        g.forEach(a => a.fill(0));
        let gb2 = 0;
        const lote = ordem.slice(ini, ini + tamanho);
        for (const k of lote) {
          const x = X[k];
          const y = R.avaliar(rede, x, h) / 100;
          const d = (y - Y[k]) * 2 / lote.length;
          erro += (y - Y[k]) ** 2; contas++;
          gb2 += d;
          for (let j = 0; j < NH; j++) {
            if (h[j] <= 0) { dh[j] = 0; continue; }
            g[2][j] += d * h[j];
            dh[j] = d * rede.w2[j];
            g[1][j] += dh[j];
          }
          for (let f = 0; f < NF; f++) {
            const xf = x[f];
            if (xf === 0) continue;
            const o = f * NH, g0 = g[0];
            for (let j = 0; j < NH; j++) g0[o + j] += dh[j] * xf;
          }
        }
        passo++;
        const b1c = 1 - 0.9 ** passo, b2c = 1 - 0.999 ** passo;
        params.forEach((p, q) => {
          const gq = g[q], mq = m[q], vq = v[q];
          for (let i = 0; i < p.length; i++) {
            mq[i] = 0.9 * mq[i] + 0.1 * gq[i];
            vq[i] = 0.999 * vq[i] + 0.001 * gq[i] * gq[i];
            p[i] -= taxa * (mq[i] / b1c) / (Math.sqrt(vq[i] / b2c) + 1e-8);
          }
        });
        mb2 = 0.9 * mb2 + 0.1 * gb2; vb2 = 0.999 * vb2 + 0.001 * gb2 * gb2;
        rede.b2 -= taxa * (mb2 / b1c) / (Math.sqrt(vb2 / b2c) + 1e-8);
      }
    }
    return Math.sqrt(erro / contas) * 100;
  }

  (async () => {
    const t0 = Date.now();
    const log = txt => console.log(`[${((Date.now() - t0) / 60000).toFixed(1)} min] ${txt}`);
    let anteriores = [];
    if (!inicial) {
      // 1) imitar o valor das partidas da heurística
      const lotes = await partidas(Number(process.env.JOGOS_INICIO || 16000), null);
      const media = lotes.reduce((s, l) => s + l.soma, 0) / lotes.reduce((s, l) => s + l.jogos, 0);
      log(`heurística: média ${media.toFixed(1)}`);
      log(`erro ${aprender(lotes, 0.002, 3).toFixed(1)} pontos`);
      anteriores = lotes;
    }
    // a melhor média até agora fica guardada (para retomar o treino se parar no meio)
    const arqMelhor = `${saida}-melhor.json`;
    let melhor = fs.existsSync(arqMelhor) ? JSON.parse(fs.readFileSync(arqMelhor, "utf8")).media : -Infinity;
    for (let volta = Number(process.env.VOLTA_INICIAL || 1); Date.now() < fim; volta++) {
      // 2) joga com a rede de agora e aprende com essas partidas (e as da volta anterior)
      const lotes = await partidas(Number(process.env.JOGOS_VOLTA || 8000), rede);
      const jogou = R.paraTexto(rede); // a rede que jogou estas partidas
      const media = lotes.reduce((s, l) => s + l.soma, 0) / lotes.reduce((s, l) => s + l.jogos, 0);
      const base = Number(process.env.TAXA || 0.0003);
      const taxa = volta < 30 ? base : volta < 60 ? base / 2 : base / 4;
      const erro = aprender([...lotes, ...anteriores], taxa, 1);
      anteriores = lotes;
      log(`volta ${volta}: média ${media.toFixed(1)}, erro ${erro.toFixed(1)}`);
      fs.writeFileSync(`${saida}-ultima.txt`, R.paraTexto(rede));
      if (volta % 10 === 0) fs.writeFileSync(`${saida}-volta${volta}.txt`, R.paraTexto(rede));
      if (media > melhor) { melhor = media; fs.writeFileSync(`${saida}.txt`, jogou); fs.writeFileSync(arqMelhor, JSON.stringify({ media, volta })); }
    }
  })();
}
