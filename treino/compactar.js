// Passa uma rede do treino para 16 bits (o que vai para o dica.js) e confere
// que as notas quase não mudam.  node treino/compactar.js <rede.txt> <saida.txt>
const fs = require("fs");
const R = require("./rede-motor.js");
const [, , entrada, saida] = process.argv;
const rede = R.deTexto(fs.readFileSync(entrada, "utf8").trim());
const texto = R.paraTextoCompacto(rede);
const a = R.notaDaRede(rede), b = R.notaDaRede(R.deTexto(texto));
let pior = 0;
for (let k = 0; k < 3000; k++) {
  const tab = new Int16Array(52).fill(-1);
  const p = Math.random();
  for (let q = 0; q < 52; q++) if (Math.random() < p) tab[q] = Math.random() < 0.3 ? 0 : Math.floor(Math.random() * 25);
  const na = a(tab), nb = b(tab);
  for (let c = 0; c < 4; c++) for (let i = 0; i < 13; i++) if (tab[c * 13 + i] < 0) {
    const v = Math.floor(Math.random() * 20);
    pior = Math.max(pior, Math.abs(na(c, i, v) - nb(c, i, v)));
  }
}
fs.writeFileSync(saida, texto);
console.log(`${texto.length} caracteres (antes ${fs.readFileSync(entrada, "utf8").trim().length}); maior diferença numa nota: ${pior.toFixed(3)} ponto`);
