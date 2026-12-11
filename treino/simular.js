// Joga partidas com a dica, em paralelo (um processo por núcleo).
// node treino/simular.js <jogos> '<parametros json>'  ->  média, erro, riscadas, média de cada casa
// node treino/simular.js <jogos> treino/rede.txt [k]   ->  o mesmo, jogando com a rede (k: olhar adiante)
const { Worker, isMainThread, parentPort, workerData } = require("worker_threads");
const os = require("os");
const Dica = require("../dica.js");

function sorteador(semente) {
  let s = semente >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return 1 + (s % 6); };
}

function jogar({ jogos, p, semente }) {
  const nota = p.rede ? Dica.notaDaRede(Dica.redeDeTexto(p.rede)) : Dica.notaHeuristica(p);
  const sortear = sorteador(semente);
  const soma = new Float64Array(52);
  let total = 0, total2 = 0, riscadas = 0;
  for (let j = 0; j < jogos; j++) {
    const r = Dica.jogarPartida(nota, sortear, null, p.olhar || 0);
    total += r.total; total2 += r.total * r.total;
    for (let k = 0; k < 52; k++) { soma[k] += r.tab[k]; if (r.tab[k] === 0) riscadas++; }
  }
  return { jogos, total, total2, riscadas, soma: Array.from(soma) };
}

if (!isMainThread) {
  parentPort.postMessage(jogar(workerData));
} else {
  module.exports = async function simular(jogos, p, semente = null, nucleos = Number(process.env.NUCLEOS || os.cpus().length)) {
    const partes = Array.from({ length: nucleos }, (_, i) => Math.floor(jogos / nucleos) + (i < jogos % nucleos ? 1 : 0)).filter(Boolean);
    const res = await Promise.all(partes.map((n, i) => new Promise((ok, erro) => {
      const w = new Worker(__filename, { workerData: { jogos: n, p, semente: semente === null ? (Math.random() * 2 ** 32) ^ (i * 2654435761) : (semente + i * 7919) >>> 0 } });
      w.on("message", ok); w.on("error", erro);
    })));
    const n = res.reduce((s, r) => s + r.jogos, 0);
    const t = res.reduce((s, r) => s + r.total, 0), t2 = res.reduce((s, r) => s + r.total2, 0);
    const media = t / n, dp = Math.sqrt(t2 / n - media * media);
    const soma = new Array(52).fill(0);
    for (const r of res) r.soma.forEach((v, k) => { soma[k] += v; });
    const rende = {};
    Dica.LINHA_DA_TABELA.forEach((l, i) => { rende[l] = [0, 1, 2, 3].map(c => Math.round(soma[c * 13 + i] / n * 10) / 10); });
    return { media, erro: dp / Math.sqrt(n), riscadas: res.reduce((s, r) => s + r.riscadas, 0) / n, rende };
  };
  if (require.main === module) {
    const jogos = Number(process.argv[2] || 1000);
    const arg = process.argv[3];
    const p = arg.endsWith(".txt") ? { rede: require("fs").readFileSync(arg, "utf8").trim() } : JSON.parse(arg);
    p.olhar = Number(process.argv[4] || 0); // quantas casas conferir olhando a próxima vez
    const t = Date.now();
    module.exports(jogos, p, process.env.SEMENTE ? Number(process.env.SEMENTE) : null).then(r => {
      console.log(`${jogos} partidas em ${((Date.now() - t) / 1000).toFixed(1)} s: média ${r.media.toFixed(1)} ±${r.erro.toFixed(1)}, riscadas ${r.riscadas.toFixed(1)}`);
    });
  }
}
