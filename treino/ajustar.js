// Ajuste fino da heurística: mexe num número de cada vez e fica com o que sobe a média.
// As comparações usam as mesmas sementes (os mesmos dados, enquanto as decisões não mudam).
const fs = require("fs");
const path = require("path");
const simular = require("./simular.js");
const [, , entrada, saida, minutos = "30", jogos = "6000"] = process.argv;
let p = JSON.parse(fs.readFileSync(entrada, "utf8"));
const fim = Date.now() + Number(minutos) * 60000;
let semente = 12345;
const nota = async q => (await simular(Number(jogos), q, semente)).media;
const copiar = q => JSON.parse(JSON.stringify(q));
(async () => {
  let atual = await nota(p);
  console.log(`começo: ${atual.toFixed(1)}`);
  const nomes = ["pesoBonus", "minFolgado", "maxFolgado", "empurrao"];
  for (const l of Object.keys(p.rende)) for (let c = 0; c < 4; c++) nomes.push(`${l}:${c}`);
  for (let volta = 1; Date.now() < fim; volta++) {
    semente += 1000; atual = await nota(p); // sementes novas a cada volta (não decorar os mesmos dados)
    let melhorou = 0;
    for (const nome of nomes.sort(() => Math.random() - 0.5)) {
      if (Date.now() > fim) break;
      const ler = q => (nome.includes(":") ? q.rende[nome.split(":")[0]][Number(nome.split(":")[1])] : q[nome]);
      const pôr = (q, v) => { if (nome.includes(":")) q.rende[nome.split(":")[0]][Number(nome.split(":")[1])] = v; else q[nome] = v; };
      const v = ler(p);
      const passo = nome.includes(":") ? Math.max(1, Math.abs(v) * 0.15) : nome === "pesoBonus" ? 4 : 1;
      for (const s of [passo, -passo]) {
        const q = copiar(p); pôr(q, Math.round((v + s) * 10) / 10);
        const n = await nota(q);
        if (n > atual + 0.3) { p = q; atual = n; melhorou++; console.log(`  ${nome}: ${v} -> ${ler(q)}  (${n.toFixed(1)})`); break; }
      }
    }
    console.log(`volta ${volta}: ${atual.toFixed(1)}, ${melhorou} mudanças`);
    fs.writeFileSync(saida, JSON.stringify(p));
  }
})();
