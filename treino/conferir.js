// Confere que o motor (dica.js) decide igual à dica do app, em situações aleatórias.
const path = require("path");
const Dica = require("../dica.js");
const { Banco, celular } = require(path.join(__dirname, "..", "testes", "sala-simulada.js"));
const c = celular(new Banco(), "uidX", "X");
const p = JSON.parse(c.rodar(`JSON.stringify({ rende: RENDE_A_CASA, pesoBonus: PESO_DO_BONUS, minFolgado: MIN_FOLGADO, maxFolgado: MAX_FOLGADO, empurrao: EMPURRAO_DESCIDA })`));
const nota = Dica.notaHeuristica(p);
let iguais = 0, total = 0;
const difs = [];
for (let n = 0; n < Number(process.argv[2] || 300); n++) {
  const valores = {};
  const chance = Math.random();
  for (const l of Dica.LINHA_DA_TABELA) for (let col = 0; col < 4; col++) {
    if (Math.random() > chance) continue;
    const poss = JSON.parse(c.rodar(`JSON.stringify(valoresPossiveis(${l}))`));
    valores[`${l}-${col}`] = String(Math.random() < 0.3 ? 0 : poss[Math.floor(Math.random() * poss.length)]);
  }
  if (Object.keys(valores).length >= 52) continue;
  const faces = [1, 2, 3, 4, 5].map(() => 1 + Math.floor(Math.random() * 6));
  const jogada = 1 + Math.floor(Math.random() * 3);
  c.rodar(`state = ${JSON.stringify(valores)}; mesa.valores = ${JSON.stringify(faces)}; mesa.jogada = ${jogada}`);
  const app = JSON.parse(c.rodar("JSON.stringify(calcularDica())"));
  const tab = Dica.daTabelaDoApp(valores);
  const m = Dica.decidir(Dica.planejar(tab, nota(tab)), faces, jogada, false, 0.5);
  total++;
  const igual = app.tipo === m.tipo && (app.tipo === "rolar" ? app.seguro.join("") === m.seguro.join("") : app.linha === m.linha && app.col === m.col && app.valor === m.valor);
  if (igual) iguais++; else if (difs.length < 5) difs.push({ faces, jogada, app, motor: m });
}
console.log(`iguais: ${iguais} de ${total}`);
for (const d of difs) console.log(JSON.stringify(d));
