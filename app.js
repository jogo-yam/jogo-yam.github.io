const rows = [
  "2 / 1","4 / 2","9 / 3","12 / 4","15 / 5","18 / 6",
  "1º TOTAL","BÔNUS +30","2º TOTAL",
  "20 Q","30 F","35 S-","40 S+","X MIN","X MAX","50 YAM",
  "3º TOTAL",
  "2º + 3º TOTAL"
];
const COLUNAS = 4;

// Versão do app: igual ao número do CACHE_NAME do service-worker.js (um teste confere).
const VERSAO = 194;

// Avisos da vez com o app fechado: servidor na Cloudflare (worker/avisos.mjs).
// Sem o endereço, a opção "Avisar a minha vez" não aparece.
const AVISOS_URL = "https://yam-avisos.jogo-yam.workers.dev";
const VAPID_PUBLICA = "BKjDTbSOlrqKGROPZ2HkxqcPXUbsumI8DfVP0UUX8HW4CW1ApDoFGLLLoe9ahWpei0TeakpD7x9puO8hOn9aspM"; // a mesma do worker/wrangler.toml

// ---------- Natal ----------
// De 1º de dezembro a 6 de janeiro (Dia de Reis), todo ano, o app se enfeita
// sozinho: neve, luzinhas, gorro no logo, confete e sons de Natal. Tudo depende
// só da data: não precisa publicar nada para tirar. Quem não quiser desliga em
// Mais ("Enfeites de Natal"). Os dados e a textura de Natal são escolhas à parte:
// só aparecem na época, e depois volta o que a pessoa usava antes.
// (O começo do index.html faz a mesma conta, para não piscar ao abrir.)
function epocaDeNatal(agora = new Date()) {
  const mes = agora.getMonth();
  return mes === 11 || (mes === 0 && agora.getDate() <= 6);
}
const CHAVE_ENFEITES = "yam-enfeites"; // "0": a pessoa desligou
const enfeitesDesligados = () => { try { return localStorage.getItem(CHAVE_ENFEITES) === "0"; } catch { return false; } };
let naEpocaDeNatal = epocaDeNatal();
let enfeitado = naEpocaDeNatal && !enfeitesDesligados();
// na partida, dá para desligar só ela (quem prefere a tabela limpa)
const CHAVE_ENFEITES_JOGO = "yam-enfeites-jogo"; // "0": a pessoa desligou
const enfeitesDoJogoDesligados = () => { try { return localStorage.getItem(CHAVE_ENFEITES_JOGO) === "0"; } catch { return false; } };
let enfeitadoNoJogo = enfeitado && !enfeitesDoJogoDesligados();
// a neve (cuidarDaNeve, lá embaixo)
let flocosDeNeve = [];
let quadroDaNeve = 0;   // o requestAnimationFrame em andamento (0: parada)
let neveEm = 0;         // quando foi o último quadro
let areaDaNeve = null;  // { ctx, w, h, onde } do canvas

// "Feliz Natal" no dia 24 e no 25, "Feliz Ano Novo" no 31 e no 1º; nos outros, o olá de sempre.
function saudacaoDoInicio(nome, agora = new Date()) {
  const dia = `${agora.getDate()}/${agora.getMonth() + 1}`;
  const festa = !enfeitado ? "" : dia === "24/12" || dia === "25/12" ? "Feliz Natal"
    : dia === "31/12" || dia === "1/1" ? "Feliz Ano Novo" : "";
  if (festa) return nome ? `${festa}, ${nome}!` : `${festa}!`;
  return nome ? `Olá, ${nome}!` : "Bora jogar?";
}

// Escreve o cumprimento no balão. Nome comprido: a letra diminui (no style.css) até
// a maior palavra caber.
function cumprimentar(nome) {
  const ola = document.getElementById("inicio-ola");
  ola.textContent = saudacaoDoInicio(nome);
  ola.style.setProperty("--letras", Math.max(...ola.textContent.split(/\s+/).map(palavra => palavra.length)));
}

// Ícone desenhado (o mesmo em todo celular, ao contrário dos emojis).
function icone(nome, classe = "") {
  return `<svg class="icone${classe ? " " + classe : ""}" aria-hidden="true"><use href="#i-${nome}"/></svg>`;
}

// Face de dado válida (1 a 6); qualquer outra coisa (de um celular com defeito, ou
// alguém mexendo no banco) vira 1, em vez de quebrar a tela.
const faceValida = f => (Number.isInteger(Number(f)) && Number(f) >= 1 && Number(f) <= 6 ? Number(f) : 1);

// Dadinho desenhado com os pontos da face (barra de marcar).
// Segurado (os dados de quem está jogando, na sala): como o dado grande, com o
// tom dourado e o cadeadinho no canto.
function dadoMini(face, segurado = false) {
  const pontos = PONTOS_DO_DADO[faceValida(face)].map(p =>
    `<circle cx="${5.5 + (p % 3) * 6.5}" cy="${5.5 + Math.floor(p / 3) * 6.5}" r="2"/>`).join("");
  const trava = segurado
    ? '<g class="mini-trava"><circle cx="21.5" cy="2.5" r="5.5"/><use href="#i-cadeado" x="17.75" y="-1.25" width="7.5" height="7.5"/></g>'
    : "";
  return `<svg class="dado-mini${segurado ? " segurado" : ""}" viewBox="0 0 24 24" aria-hidden="true">` +
    `<rect x="1" y="1" width="22" height="22" rx="5"/>${pontos}${trava}</svg>`;
}

// Troca os pontos de um dadinho já desenhado (animação dos dados de quem está jogando).
function trocarFaceMini(svg, face) {
  svg.querySelectorAll(":scope > circle").forEach(c => c.remove()); // os pontos (o cadeado fica)
  svg.insertAdjacentHTML("beforeend", PONTOS_DO_DADO[faceValida(face)].map(p =>
    `<circle cx="${5.5 + (p % 3) * 6.5}" cy="${5.5 + Math.floor(p / 3) * 6.5}" r="2"/>`).join(""));
}

// Partidas antigas guardaram o título do pódio com o emoji 🏆 na frente.
const semTrofeu = texto => String(texto).replace(/^🏆\s*/u, "");

// Põe ícone + texto num botão (o texto entra como texto, nunca como HTML).
function rotular(botao, nome, texto) {
  botao.innerHTML = icone(nome);
  if (texto) botao.append(texto);
}

// Classes de cada linha (cor da seção e linha grossa no fim de cada bloco).
const CLASSES_LINHA = {
  5: "numeros fim-secao",
  6: "total",
  7: "total",
  8: "total fim-secao",
  15: "combos fim-secao",
  16: "total",
  17: "total-forte"
};

function classesDaLinha(i) {
  if (CLASSES_LINHA[i]) return CLASSES_LINHA[i];
  return i < 6 ? "numeros" : "combos";
}

// Explicação de cada linha e coluna, mostrada ao tocar no nome (com um exemplo
// em dadinhos, como em Como jogar: os que contam e quanto vale).
const LEGENDA_LINHAS = [
  ["Uns (1)", "Some os dados que caíram 1. Referência: 2 pontos.", { faces: "1,4,1,6,3", conta: "0,2", vale: "2" }],
  ["Dois (2)", "Some os dados que caíram 2. Referência: 4 pontos.", { faces: "2,5,2,3,6", conta: "0,2", vale: "4" }],
  ["Três (3)", "Some os dados que caíram 3. Referência: 9 pontos.", { faces: "3,6,3,3,1", conta: "0,2,3", vale: "9" }],
  ["Quatros (4)", "Some os dados que caíram 4. Referência: 12 pontos.", { faces: "4,4,2,4,5", conta: "0,1,3", vale: "12" }],
  ["Cincos (5)", "Some os dados que caíram 5. Referência: 15 pontos.", { faces: "5,5,3,5,1", conta: "0,1,3", vale: "15" }],
  ["Seis (6)", "Some os dados que caíram 6. Referência: 18 pontos.", { faces: "6,2,6,6,4", conta: "0,2,3", vale: "18" }],
  ["1º total", "Soma das seis linhas de cima. As referências somam 60, o necessário para o bônus."],
  ["Bônus", "Ganha 30 pontos se o 1º total for 60 ou mais. Embaixo do valor aparece quanto ainda falta, ou \"sem bônus\" quando não dá mais para chegar a 60 nem fazendo o máximo nas casas que sobraram."],
  ["2º total", "1º total + bônus."],
  ["Q – Quadra", "Exatamente quatro dados iguais (com os cinco iguais é YAM). Vale 20 + a soma dos quatro (ex.: quatro 5 = 40).", { faces: "5,5,2,5,5", conta: "0,1,3,4", vale: "40" }],
  ["F – Full", "Uma trinca e um par (ex.: 3-3-3-5-5). Vale 30 + a soma dos dados.", { faces: "3,3,3,5,5", conta: "0,1,2,3,4", vale: "49" }],
  ["S- – Sequência menor", "1-2-3-4-5. Vale 35 + 15 = 50.", { faces: "1,2,3,4,5", conta: "0,1,2,3,4", vale: "50" }],
  ["S+ – Sequência maior", "2-3-4-5-6. Vale 40 + 20 = 60.", { faces: "2,3,4,5,6", conta: "0,1,2,3,4", vale: "60" }],
  ["MIN – Mínimo", "Soma dos cinco dados, tentando fazer o menor valor. Precisa ser menor que o MAX da coluna.", { faces: "1,2,1,1,3", conta: "0,1,2,3,4", vale: "8" }],
  ["MAX – Máximo", "Soma dos cinco dados, tentando fazer o maior valor. Precisa ser maior que o MIN da coluna.", { faces: "6,6,5,6,6", conta: "0,1,2,3,4", vale: "29" }],
  ["YAM", "Os cinco dados iguais. Vale 50 + a soma dos dados (ex.: cinco 6 = 80).", { faces: "6,6,6,6,6", conta: "0,1,2,3,4", vale: "80" }],
  ["3º total", "Soma das linhas de Quadra até YAM."],
  ["2º + 3º total", "Total da coluna."]
];

const LEGENDA_COLUNAS = {
  "Jogada": ["Jogada", "Nome de cada jogada. Toque em uma linha para ver o que ela significa."],
  "↓": ["↓ – Descida", "Preencha de cima para baixo, na ordem. A casa da vez fica destacada. Para riscar, digite 0 (aparece —): pode em qualquer casa; nas casas fora da vez, use o botão “Riscar esta casa”."],
  "↑": ["↑ – Subida", "Começa depois de terminar a descida, de baixo para cima, na ordem. Para riscar, digite 0 (aparece —): pode em qualquer casa."],
  "D": ["D – Desordem", "Preencha em qualquer ordem."],
  "S": ["S – Seco", "Vale só o que sair na primeira jogada dos dados."]
};

let timerLegenda = null;
let ultimoAviso = 0;

// tipo: "" (legenda), "aviso" (casa fora da vez) ou "erro" (valor recusado).
// acao (opcional): { texto, fazer } mostra um botão dentro da caixa.
function mostrarLegenda([titulo, texto, exemplo], tipo = "", acao = null) {
  const caixa = document.getElementById("legenda");
  if (tipo === "festa") rotular(caixa.querySelector("strong"), "festa", titulo);
  else caixa.querySelector("strong").textContent = titulo;
  caixa.querySelector("span").textContent = texto;
  const lugar = caixa.querySelector(".exemplo-dados");
  lugar.replaceChildren();
  const comExemplo = !!exemplo && typeof exemplo === "object"; // (no aviso de ordem, o 3º item é a casa certa)
  lugar.hidden = !comExemplo;
  if (comExemplo) desenharExemplo(lugar, exemplo);
  const botao = caixa.querySelector("button");
  botao.hidden = !acao;
  botao.onclick = acao ? () => { caixa.hidden = true; acao.fazer(); } : null;
  if (acao) botao.textContent = acao.texto;
  caixa.classList.toggle("erro", tipo === "erro");
  caixa.classList.toggle("aviso", tipo === "aviso");
  caixa.classList.toggle("festa", tipo === "festa");
  caixa.hidden = false;
  clearTimeout(timerLegenda);
  timerLegenda = setTimeout(() => { caixa.hidden = true; }, tipo === "festa" ? 4000 : (tipo || acao) ? 7000 : 5000);
}

// ---------- valores possíveis ----------

const intervalo = (de, ate) => Array.from({ length: ate - de + 1 }, (_, i) => de + i);
const FACES = intervalo(1, 6);

// Full: trinca de um valor + par de outro, 30 + soma dos cinco dados.
const SOMAS_FULL = [...new Set(
  FACES.flatMap(a => FACES.filter(b => b !== a).map(b => 30 + 3 * a + 2 * b))
)].sort((x, y) => x - y);

// Lista de valores aceitos em cada linha (0 = riscado).
function valoresPossiveis(linha) {
  if (linha <= 5) {
    const face = linha + 1;
    return intervalo(0, 5).map(qtd => qtd * face);
  }
  switch (linha) {
    case 9:  return [0, ...FACES.map(f => 20 + 4 * f)];  // Quadra
    case 10: return [0, ...SOMAS_FULL];                  // Full
    case 11: return [0, 50];                             // Sequência menor
    case 12: return [0, 60];                             // Sequência maior
    case 13:                                             // X MIN
    case 14: return [0, ...intervalo(5, 30)];            // X MAX
    case 15: return [0, ...FACES.map(f => 50 + 5 * f)];  // YAM
  }
  return null;
}

function descreverValores(lista) {
  return lista.length > 12
    ? `${lista[0]}, ou de ${lista[1]} a ${lista[lista.length - 1]}`
    : lista.join(", ");
}

// ---------- ordem da descida (↓) e da subida (↑) ----------

// Linhas em que se marca ponto, de cima para baixo (sem os totais).
const LINHAS_JOGO = [0, 1, 2, 3, 4, 5, 9, 10, 11, 12, 13, 14, 15];
const COL_DESCIDA = 0;
const COL_SUBIDA = 1;

const preenchida = (linha, col) => (state[`${linha}-${col}`] ?? "") !== "";

// Próxima casa a jogar numa coluna com ordem, ou null se a coluna acabou.
function proximaCasa(col) {
  if (col === COL_DESCIDA) {
    return LINHAS_JOGO.find(l => !preenchida(l, COL_DESCIDA)) ?? null;
  }
  if (col === COL_SUBIDA) {
    if (proximaCasa(COL_DESCIDA) !== null) return null; // descida ainda não acabou
    return [...LINHAS_JOGO].reverse().find(l => !preenchida(l, COL_SUBIDA)) ?? null;
  }
  return null;
}

// Se marcar ponto (diferente de 0) nesta casa quebra a ordem, diz o motivo e
// qual é a casa certa ({ motivo, certa: "linha-coluna" }); senão null.
// Riscar (0) pode em qualquer casa, a qualquer hora.
function problemaDeOrdem(linha, col) {
  if (col === COL_DESCIDA) {
    const anterior = LINHAS_JOGO.slice(0, LINHAS_JOGO.indexOf(linha)).find(l => !preenchida(l, col));
    if (anterior !== undefined) {
      return {
        motivo: `A descida (↓) é preenchida de cima para baixo, e ainda falta ${siglaDaCasa(anterior)}.`,
        certa: `${anterior}-${COL_DESCIDA}`
      };
    }
  }
  if (col === COL_SUBIDA) {
    const faltaDescida = proximaCasa(COL_DESCIDA);
    if (faltaDescida !== null) {
      return {
        motivo: `A subida (↑) só começa depois que a descida (↓) termina, e na descida ainda falta ${siglaDaCasa(faltaDescida)}.`,
        certa: `${faltaDescida}-${COL_DESCIDA}`
      };
    }
    const abaixo = LINHAS_JOGO.slice(LINHAS_JOGO.indexOf(linha) + 1).reverse().find(l => !preenchida(l, col));
    if (abaixo !== undefined) {
      return {
        motivo: `A subida (↑) é preenchida de baixo para cima, e ainda falta ${siglaDaCasa(abaixo)}.`,
        certa: `${abaixo}-${COL_SUBIDA}`
      };
    }
  }
  return null;
}

function nomeDaCasa(key) {
  const [linha, col] = key.split("-").map(Number);
  return `${siglaDaCasa(linha)} na ${col === COL_DESCIDA ? "descida (↓)" : "subida (↑)"}`;
}

// Mensagem de casa fora da vez. `aoTocar`: a pessoa só tocou na casa (ainda
// pode riscar); senão, tentou marcar ponto e o valor foi recusado.
function mensagemDeOrdem(problema, aoTocar) {
  const fim = aoTocar
    ? "Aqui você só pode riscar."
    : "Para pular uma casa, risque com 0.";
  return ["Não é a vez desta casa", `${problema.motivo} Preencha em ${nomeDaCasa(problema.certa)}. ${fim}`, problema.certa];
}

// Faz a casa certa piscar e, se estiver fora da tela, rola até ela.
function piscarCasa(key) {
  const td = body.querySelector(`[data-key="${key}"]`);
  if (!td) return;
  td.classList.remove("piscar");
  void td.offsetWidth; // reinicia a animação
  td.classList.add("piscar");
  td.scrollIntoView({ block: "nearest", behavior: "smooth" });
  setTimeout(() => td.classList.remove("piscar"), 1600);
}

// Destaca a próxima casa da descida e da subida, e põe ✓ na coluna terminada.
function marcarProximas() {
  body.querySelectorAll("td.proxima").forEach(td => td.classList.remove("proxima"));
  const cabecalhos = document.querySelectorAll("#tela-jogo thead th");
  const descidaAcabou = proximaCasa(COL_DESCIDA) === null;

  for (const col of [COL_DESCIDA, COL_SUBIDA]) {
    const linha = proximaCasa(col);
    if (linha !== null) body.querySelector(`[data-key="${linha}-${col}"]`).classList.add("proxima");
    const completa = linha === null && (col === COL_DESCIDA || descidaAcabou);
    cabecalhos[col + 1].classList.toggle("completa", completa);

    // Casa vazia fora da vez: só-leitura, para o teclado não abrir ao tocar.
    for (const l of LINHAS_JOGO) {
      const input = body.querySelector(`[data-key="${l}-${col}"] input`);
      if (input) input.readOnly = !preenchida(l, col) && problemaDeOrdem(l, col) !== null;
    }
  }
}

// O número digitado já está completo? (nenhum valor aceito nesta linha
// começa com ele e é mais longo). Ex.: na linha do 4, "2" espera o "20".
function numeroCompleto(linha, texto) {
  if (texto === "") return false;
  return !valoresPossiveis(linha).map(String).some(v => v.length > texto.length && v.startsWith(texto));
}

const RISCO = "—";

// Texto mostrado na casa: vazio, o número, ou "—" quando riscada (valor 0).
function exibir(valor) {
  if (valor === undefined || valor === null || valor === "") return "";
  return Number(valor) === 0 ? RISCO : String(Number(valor));
}

// Marca as casas riscadas (valor 0) para ficarem com visual próprio.
// Riscar (0): na tabela do jogo, a casa que acabou de ser riscada ganha o risco
// "desenhado" da esquerda para a direita, com um som de risco (ao abrir o app,
// as casas já riscadas só aparecem riscadas).
let riscoAnimado = false;

function marcarRiscados(tbody, valores) {
  const doJogo = riscoAnimado && typeof body !== "undefined" && tbody === body;
  let riscou = false;
  tbody.querySelectorAll("td[data-key]").forEach(td => {
    const v = valores[td.dataset.key];
    const risco = v !== undefined && v !== "" && Number(v) === 0;
    if (doJogo && risco && !td.classList.contains("riscado")) {
      reanimar(td, "riscando");
      riscou = true;
    }
    td.classList.toggle("riscado", risco);
    if (!risco) td.classList.remove("riscando");
  });
  if (riscou) { tocar("riscar"); reagirNaPartida("triste"); }
}

// Devolve a mensagem de erro, ou null se o valor pode ficar.
function validar(key, texto) {
  if (texto === "") return null;

  const [linha, col] = key.split("-").map(Number);
  const nome = siglaDaCasa(linha);
  const valor = Number(texto);
  const possiveis = valoresPossiveis(linha);

  if (!Number.isInteger(valor) || !possiveis.includes(valor)) {
    let msg = `Valores possíveis: ${descreverValores(possiveis)}.`;
    if (linha === 10) msg = `Valores possíveis: 0 ou um destes: ${SOMAS_FULL.join(", ")}.`;
    // com um exemplo em dadinhos de uma jogada que vale ali (o mesmo da explicação da linha)
    return [`${valor} não vale em ${nome}`, msg, LEGENDA_LINHAS[linha] && LEGENDA_LINHAS[linha][2]];
  }

  if (valor !== 0) {
    const problema = problemaDeOrdem(linha, col);
    if (problema) return mensagemDeOrdem(problema, false);
  }

  if ((linha === 13 || linha === 14) && valor !== 0) {
    const outraLinha = linha === 13 ? 14 : 13;
    const outro = Number(state[`${outraLinha}-${col}`]) || 0;
    if (outro !== 0) {
      const min = linha === 13 ? valor : outro;
      const max = linha === 14 ? valor : outro;
      if (max <= min) {
        return [`${valor} não vale em ${nome}`, `Nesta coluna o MAX precisa ser maior que o MIN (MIN = ${min}, MAX = ${max}).`];
      }
    }
  }

  return null;
}

document.addEventListener("click", evento => {
  const alvo = evento.target;
  const linha = alvo.closest("tbody td.mpb");
  const coluna = alvo.closest("thead th");

  if (linha) {
    mostrarLegenda(LEGENDA_LINHAS[Number(linha.dataset.linha)]);
  } else if (coluna) {
    const legenda = LEGENDA_COLUNAS[coluna.textContent.trim()];
    if (legenda) mostrarLegenda(legenda);
  } else if (!alvo.closest("#legenda") && Date.now() - ultimoAviso > 600) {
    // (um toque fora da casa dispara o aviso de erro; não fecha esse mesmo aviso)
    document.getElementById("legenda").hidden = true;
  }
});

const CHAVE_JOGO = "yam";
const CHAVE_HISTORICO = "yam-historico";

let state = ler(CHAVE_JOGO, {});
let historico = ler(CHAVE_HISTORICO, []);
let partidaAberta = null;

// ---------- armazenamento ----------

function ler(chave, padrao) {
  try {
    return JSON.parse(localStorage.getItem(chave)) || padrao;
  } catch {
    return padrao;
  }
}

// Guarda no aparelho. Sem espaço (ou com o navegador bloqueando), o app segue com
// o que está na tela, em vez de parar no meio da jogada, e avisa (no máximo uma
// vez por minuto) que fechar agora perde a partida. Devolve se guardou.
let avisouSemEspaco = 0;
function guardarNoAparelho(chave, valor) {
  try {
    localStorage.setItem(chave, JSON.stringify(valor));
    return true;
  } catch {
    if (Date.now() - avisouSemEspaco > 60 * 1000) {
      avisouSemEspaco = ultimoAviso = Date.now();
      mostrarLegenda(["Não deu para guardar",
        "O aparelho está sem espaço. Libere espaço antes de fechar o app, senão o que mudou agora se perde."], "erro");
    }
    return false;
  }
}

function salvar() {
  guardarNoAparelho(CHAVE_JOGO, state);
}

// Cada mudança no histórico também vai para a nuvem (familia.js), se a pessoa
// tem nome de usuário.
function salvarHistorico() {
  guardarNoAparelho(CHAVE_HISTORICO, historico);
  if (window.familia && familia.historicoMudou) familia.historicoMudou();
}

// ---------- histórico na nuvem ----------
// Fica no Firebase em historicos/<cofre>/<id da partida>, e o cofre só se acha
// com o nome de usuário + código. Partida excluída vira {excluida: true} lá,
// para sumir também dos outros aparelhos. Aqui fica só a conta de juntar (o
// envio e a leitura estão no familia.js).

const CHAVE_EXCLUIDAS = "yam-historico-excluidas";
const lerExcluidas = () => ler(CHAVE_EXCLUIDAS, []);

// Como a partida vai para a nuvem: sem campos vazios (o Firebase não guarda
// undefined) e com as chaves sempre na mesma ordem (para comparar).
function partidaParaNuvem(p) {
  const limpar = v => {
    if (Array.isArray(v)) return v.map(limpar);
    if (v && typeof v === "object") {
      const saida = {};
      for (const k of Object.keys(v).sort()) {
        const x = limpar(v[k]);
        if (x !== undefined && x !== null && x !== "") saida[k] = x;
      }
      return Object.keys(saida).length ? saida : undefined; // o Firebase não guarda {} vazio
    }
    return v;
  };
  return limpar(p);
}

const mesmaPartida = (a, b) => JSON.stringify(partidaParaNuvem(a)) === JSON.stringify(partidaParaNuvem(b));

// local: o histórico deste aparelho; remoto: { id: partida | {excluida: true} }.
// Devolve o que mudar aqui e o que enviar para a nuvem.
function mesclarHistorico(local, remoto, excluidasLocais) {
  const aqui = new Map(local.map(p => [String(p.id), p]));
  const excluidas = new Set(excluidasLocais.map(String));
  const resultado = { adicionar: [], atualizar: [], remover: [], enviar: {}, excluidas: [...excluidas] };

  for (const [id, r] of Object.entries(remoto || {})) {
    if (!r || typeof r !== "object") continue;
    const p = aqui.get(id);
    if (r.excluida === true) {
      if (p) resultado.remover.push(id);
      if (!excluidas.has(id)) { excluidas.add(id); resultado.excluidas.push(id); }
      continue;
    }
    if (excluidas.has(id)) { resultado.enviar[id] = { excluida: true }; continue; }
    const daNuvem = { ...r, id: Number(id) };
    if (!partidaValida(daNuvem)) continue;
    if (!p) { resultado.adicionar.push(daNuvem); continue; }
    if (mesmaPartida(p, daNuvem)) continue;
    // a mesma partida mudou nos dois lados (ex.: o resultado da sala chegou
    // depois): fica com tudo, e o que está aqui vale mais
    const junta = { ...daNuvem, ...p, sala: p.sala || daNuvem.sala };
    if (p.desafio || daNuvem.desafio) junta.desafio = desafioQueSabeMais(p.desafio, daNuvem.desafio);
    if (!mesmaPartida(junta, p)) resultado.atualizar.push(junta);
    if (!mesmaPartida(junta, daNuvem)) resultado.enviar[id] = partidaParaNuvem(junta);
  }

  for (const [id, p] of aqui) {
    if (!(remoto && remoto[id]) && !excluidas.has(id)) resultado.enviar[id] = partidaParaNuvem(p);
  }
  for (const id of excluidas) {
    if (!(remoto && remoto[id] && remoto[id].excluida === true)) resultado.enviar[id] = { excluida: true };
  }
  return resultado;
}

// O desafio de uma partida que mudou nos dois lados: fica o que sabe mais
// (fechado, depois com o pódio); empatado, o daqui.
const pesoDoDesafio = d => (!d ? 0 : d.fechado ? 3 : d.podio ? 2 : 1);
const desafioQueSabeMais = (aqui, laFora) => (pesoDoDesafio(laFora) > pesoDoDesafio(aqui) ? laFora : aqui);

// Aplica no histórico de agora (que pode ter mudado enquanto a nuvem respondia).
function aplicarHistoricoDaNuvem({ adicionar, atualizar, remover, excluidas }) {
  const ids = new Set(historico.map(p => String(p.id)));
  const fora = new Set(remover);
  let mudou = remover.length > 0;
  historico = historico.filter(p => !fora.has(String(p.id)));
  for (const p of atualizar) {
    const i = historico.findIndex(h => String(h.id) === String(p.id));
    if (i >= 0) { historico[i] = p; mudou = true; }
  }
  for (const p of adicionar) {
    if (!ids.has(String(p.id))) { historico.push(p); mudou = true; }
  }
  try { localStorage.setItem(CHAVE_EXCLUIDAS, JSON.stringify(excluidas)); } catch {}
  if (!mudou) return 0;
  historico.sort((a, b) => b.data.localeCompare(a.data));
  recalcularTotaisHistorico(false);
  guardarNoAparelho(CHAVE_HISTORICO, historico); // sem avisar a nuvem de novo
  // se a pessoa está olhando o histórico ou as estatísticas, atualiza a tela
  try {
    if (!document.getElementById("tela-historico").hidden) abrirHistorico();
    else if (!document.getElementById("tela-estatisticas").hidden) abrirEstatisticas();
  } catch {}
  return adicionar.length;
}

// ---------- cálculo ----------

function ehLinhaCalculada(label) {
  return label.includes("TOTAL") || label.includes("BÔNUS");
}

function somaColuna(valores, col, inicio, fim) {
  let total = 0;
  for (let i = inicio; i <= fim; i++) {
    total += Number(valores[`${i}-${col}`]) || 0;
  }
  return total;
}

// Devolve os valores das linhas calculadas ({ "6-0": 45, ... }) e o total geral.
function calcularTotais(valores) {
  const calculados = {};
  let geral = 0;

  for (let col = 0; col < COLUNAS; col++) {
    const total1 = somaColuna(valores, col, 0, 5);
    const bonus = total1 >= 60 ? 30 : 0;
    const total2 = total1 + bonus;
    const total3 = somaColuna(valores, col, 9, 15);
    const total23 = total2 + total3;

    calculados[`6-${col}`] = total1;
    calculados[`7-${col}`] = bonus;
    calculados[`8-${col}`] = total2;
    calculados[`16-${col}`] = total3;
    calculados[`17-${col}`] = total23;
    geral += total23;
  }

  return { calculados, geral };
}

function partidaTemValores(valores) {
  return Object.values(valores).some(v => v !== "" && v != null);
}

// ---------- tabela ----------

// Monta a tabela dentro de `tbody`. Se `editavel`, as casas viram campos de digitação.
function montarTabela(tbody, valores, editavel) {
  tbody.innerHTML = "";

  rows.forEach((label, rowIndex) => {
    const tr = document.createElement("tr");
    const calculada = ehLinhaCalculada(label);
    tr.className = classesDaLinha(rowIndex);

    const tdLabel = document.createElement("td");
    tdLabel.className = "mpb";
    tdLabel.dataset.linha = rowIndex;
    tdLabel.textContent = label;
    tr.appendChild(tdLabel);

    for (let col = 0; col < COLUNAS; col++) {
      const key = `${rowIndex}-${col}`;
      const td = document.createElement("td");
      td.dataset.key = key;

      if (!calculada && editavel) {
        // Campo de texto com teclado numérico: permite mostrar o risco como "—"
        // e limitar a 2 dígitos (o maior valor possível é 80).
        const input = document.createElement("input");
        input.type = "text";
        input.inputMode = "numeric";
        input.maxLength = 2;
        input.autocomplete = "off";
        input.value = exibir(valores[key]);

        // Ao tocar, seleciona o conteúdo: digitar já substitui o valor ou o risco.
        // Se não é a vez desta casa (↓ ou ↑), já avisa o motivo e mostra a certa.
        // sala com vez: só digita quem está na vez (conferido ao tocar e ao digitar,
        // caso a casa já estivesse selecionada quando a vez mudou)
        let liberado = false;
        // digitou algo que ainda não entrou na tabela
        let digitando = false;

        input.addEventListener("focus", () => {
          liberado = podeJogarAgora() && podeDigitarNaCasa(state[key] ?? "");
          if (!liberado) { input.blur(); return; }
          input.select();
          const [linha, col] = key.split("-").map(Number);
          const problema = input.value === "" ? problemaDeOrdem(linha, col) : null;
          if (!problema) {
            // tocou numa casa permitida: tira o aviso de ordem que estiver aberto
            const caixa = document.getElementById("legenda");
            if (caixa.classList.contains("aviso")) caixa.hidden = true;
            return;
          }
          input.blur(); // fecha o teclado
          ultimoAviso = Date.now();
          mostrarLegenda(mensagemDeOrdem(problema, true), "aviso", {
            texto: "Riscar esta casa",
            fazer: () => {
              registrarJogada(key, "", "0");
              input.value = exibir("0");
              update(key, "0");
              avisarSala();
              verificarFimDeJogo();
            }
          });
          piscarCasa(problema.certa);
        });

        // A tabela só muda quando a pessoa termina de digitar (o número completo sai
        // da casa sozinho). Um "3" a caminho do "36" não entra, nem se o app fechar ali.
        input.addEventListener("input", () => {
          if (!liberado && !(liberado = podeJogarAgora() && podeDigitarNaCasa(state[key] ?? ""))) {
            input.value = exibir(state[key] ?? "");
            input.blur();
            return;
          }
          const limpo = input.value.replace(/\D/g, "");
          if (limpo !== input.value) input.value = limpo;
          digitando = true;
          if (numeroCompleto(Number(key.split("-")[0]), limpo)) input.blur();
        });

        // Ao sair da casa: um valor impossível não entra, e ela continua como
        // estava; senão guarda o número sem zeros à esquerda e mostra 0 como "—".
        const confirmarCasa = () => {
          if (!digitando || refazendoTabela) return;
          digitando = false;
          const antes = state[key] ?? ""; // (para o "Desfazer")
          const erro = validar(key, input.value);
          if (erro) {
            input.value = exibir(antes);
            const [titulo, texto, extra] = erro;
            const ficou = antes === "" ? "" : Number(antes) === 0 ? " A casa continua riscada." : ` A casa continua com ${exibir(antes)}.`;
            ultimoAviso = Date.now();
            mostrarLegenda([titulo, texto + ficou, extra], "erro");
            if (typeof extra === "string") piscarCasa(extra); // a casa certa (no aviso de ordem)
            return;
          }
          if (input.value === "") {
            registrarJogada(key, antes);
            update(key, "");
            avisarSala();
            return;
          }
          const numero = String(Number(input.value));
          registrarJogada(key, antes, numero);
          input.value = exibir(numero);
          update(key, numero);
          if (numero !== antes) {
            vibrar(15);
            tocar("marcar");
            comemorarJogada(key, antes, numero);
          }
          avisarSala();
          verificarFimDeJogo();
        };
        input.addEventListener("change", confirmarCasa);
        // (o "change" pode não vir quando o app mexeu no texto: sair da casa também confirma)
        input.addEventListener("blur", () => { confirmarCasa(); liberado = false; });
        td.appendChild(input);
      } else if (!calculada) {
        td.textContent = exibir(valores[key]);
      }

      tr.appendChild(td);
    }

    tbody.appendChild(tr);
  });
}

// Linhas que cada total soma: enquanto nenhuma delas tem jogada, o total
// aparece apagado ("–") em vez de um monte de zeros.
const ORIGEM_DO_TOTAL = {
  6: [0, 5], 7: [0, 5], 8: [0, 5], 16: [9, 15], 17: [0, 15]
};

function totalSemJogada(valores, linha, col) {
  const [inicio, fim] = ORIGEM_DO_TOTAL[linha];
  for (let l = inicio; l <= fim; l++) {
    if (!ehLinhaCalculada(rows[l]) && (valores[`${l}-${col}`] ?? "") !== "") return false;
  }
  return true;
}

// Totais da tabela do jogo que mudaram na última conta (piscam quando a casa é confirmada).
let totaisQueMudaram = [];

function atualizarTotais(tbody, totalCell, valores) {
  const { calculados, geral } = calcularTotais(valores);
  const mudaram = [];
  for (const [key, valor] of Object.entries(calculados)) {
    const [linha, col] = key.split("-").map(Number);
    const td = tbody.querySelector(`[data-key="${key}"]`);
    const vazio = totalSemJogada(valores, linha, col);
    td.classList.toggle("total-vazio", vazio);
    const texto = vazio ? "–" : String(valor);
    if (td.textContent !== texto) mudaram.push(td);
    td.textContent = texto;
  }
  // o TOTAL GERAL do jogo tem o olho e o "•••": o número fica num pedaço só dele
  const numero = totalCell.querySelector(".total-numero") || totalCell;
  if (numero.textContent !== String(geral)) mudaram.push(totalCell);
  numero.textContent = geral;
  if (tbody === body) totaisQueMudaram = mudaram;
  marcarRiscados(tbody, valores);
  mostrarFaltaBonus(tbody, valores);
}

// ---------- quanto falta para o bônus ----------

const META_BONUS = 60;

// Texto curto para a casa do bônus de uma coluna: "falta 12", "sem bônus"
// (nem com o máximo nas casas que sobraram dá para chegar a 60) ou null
// quando o bônus já foi conquistado.
function situacaoBonus(valores, col) {
  const total1 = somaColuna(valores, col, 0, 5);
  if (total1 >= META_BONUS) return null;

  const maximoQueFalta = [0, 1, 2, 3, 4, 5]
    .filter(l => (valores[`${l}-${col}`] ?? "") === "")
    .reduce((soma, l) => soma + 5 * (l + 1), 0);

  if (total1 + maximoQueFalta < META_BONUS) return { texto: "sem bônus", perdido: true };
  return { texto: `falta ${META_BONUS - total1}`, perdido: false, soma: total1 };
}

function mostrarFaltaBonus(tbody, valores) {
  for (let col = 0; col < COLUNAS; col++) {
    const td = tbody.querySelector(`[data-key="7-${col}"]`);
    const situacao = situacaoBonus(valores, col);
    td.classList.toggle("bonus-ok", situacao === null);
    const comecou = [0, 1, 2, 3, 4, 5].some(l => (valores[`${l}-${col}`] ?? "") !== "");
    if (!situacao || !comecou) continue;
    const dica = document.createElement("small");
    dica.className = situacao.perdido ? "dica-bonus perdido" : "dica-bonus";
    if (situacao.perdido) {
      dica.textContent = situacao.texto;
    } else {
      // barrinha enchendo até 60, com "31/60" embaixo
      const barra = document.createElement("span");
      barra.className = "barra-bonus";
      const cheio = document.createElement("i");
      cheio.style.width = `${Math.min(100, Math.round(situacao.soma / META_BONUS * 100))}%`;
      barra.appendChild(cheio);
      dica.append(barra, `${situacao.soma}/${META_BONUS}`);
      dica.setAttribute("aria-label", situacao.texto);
    }
    td.appendChild(dica);
  }
}

// ---------- jogo atual ----------

const body = document.getElementById("tableBody");
const totalGeral = document.getElementById("total-geral-final");

// ---------- ocultar o total ----------
// O olho no canto do TOTAL GERAL esconde o total (fica "•••"), para quem não
// quer ver (nem mostrar) quanto já fez. A escolha fica guardada no aparelho.
const CHAVE_TOTAL_OCULTO = "yam-total-oculto";
let totalEstaOculto = (() => {
  try { return localStorage.getItem(CHAVE_TOTAL_OCULTO) === "1"; } catch { return false; }
})();

function mostrarTotalOculto() {
  if (!totalGeral) return;
  totalGeral.classList.toggle("total-oculto", totalEstaOculto);
  const botao = document.getElementById("ocultar-total");
  if (!botao) return;
  botao.setAttribute("aria-pressed", String(totalEstaOculto));
  botao.setAttribute("aria-label", totalEstaOculto ? "Mostrar o total" : "Ocultar o total");
  const uso = botao.querySelector("use");
  if (uso) uso.setAttribute("href", totalEstaOculto ? "#i-olho-off" : "#i-olho");
}

function alternarTotalOculto() {
  totalEstaOculto = !totalEstaOculto;
  try { localStorage.setItem(CHAVE_TOTAL_OCULTO, totalEstaOculto ? "1" : "0"); } catch {}
  mostrarTotalOculto();
  mostrarRodadas(); // o que o leitor de tela fala
}

// Outra partida na tabela com o teclado ainda aberto: ao tirar a casa da página,
// o navegador avisa que ela mudou, e o número pela metade não é da partida nova.
let refazendoTabela = false;

function buildTable() {
  if (typeof sairDoModoMarcar === "function") sairDoModoMarcar();
  refazendoTabela = true;
  montarTabela(body, state, true);
  refazendoTabela = false;
  calcular();
}

function calcular() {
  atualizarTotais(body, totalGeral, state);
  marcarProximas();
  atualizarBotoesDoJogo();
  mostrarRodadas();
}

// ---------- quantas rodadas faltam ----------

// Cada rodada é uma casa marcada (ou riscada). Sozinho: as casas vazias da
// tabela. Em sala: quem está mais atrasado é quem diz quando o jogo acaba
// (familia.rodadasQueFaltam), contando quem entrou no meio ou foi pulado.
function rodadasQueFaltam() {
  const minhas = LINHAS_JOGO.reduce((n, l) => n + [0, 1, 2, 3].filter(c => !preenchida(l, c)).length, 0);
  const naSala = window.familia && window.familia.rodadasQueFaltam ? window.familia.rodadasQueFaltam() : null;
  return typeof naSala === "number" ? Math.max(minhas, naSala) : minhas;
}

// [linha de cima, pequena; linha de baixo, maior] ou null (acabou)
const textoDasRodadas = n =>
  n <= 0 ? null : n === 1 ? ["falta só", "1 rodada"] : ["faltam", `${n} rodadas`];

// Aparece no canto da linha do TOTAL GERAL (data-rodadas-*, desenhado pelo CSS).
function mostrarRodadas() {
  if (!totalGeral) return;
  const texto = textoDasRodadas(rodadasQueFaltam());
  if (texto) {
    totalGeral.dataset.rodadasCima = texto[0];
    totalGeral.dataset.rodadas = texto[1];
  } else {
    delete totalGeral.dataset.rodadasCima;
    delete totalGeral.dataset.rodadas;
  }
  const numero = totalGeral.querySelector(".total-numero") || totalGeral;
  totalGeral.setAttribute("aria-label",
    `Total geral: ${totalEstaOculto ? "oculto" : numero.textContent}${texto ? `, ${texto.join(" ")}` : ""}`);
}

// Toda a tabela tem só valores possíveis? (usado antes de avisar a sala)
function tabelaValida(valores) {
  return Object.entries(valores).every(([key, v]) => {
    if (v === "" || v == null) return true;
    const possiveis = valoresPossiveis(Number(key.split("-")[0]));
    return !possiveis || possiveis.includes(Number(v));
  });
}

// Chamado só depois que uma casa é confirmada (valor aceito, apagado, riscado ou desfeito).
function avisarSala() {
  if (window.familia) familia.sincronizar();
}

// ---------- avisos e perguntas (janelas do app) ----------
// Substituem alert/confirm do navegador. Devolvem uma Promise:
// avisar() resolve quando a pessoa toca em OK; confirmar() resolve true/false.

let respostaPendente = null;

// outroComoBotao: o "outro" vira o segundo botão, do lado do principal (duas
// escolhas do mesmo peso), e o "não" desce para o link de baixo.
// semPrincipal: os botões ficam iguais (nenhum é "o" recomendado)
// copiar: o texto é para a pessoa copiar à mão (o resto do app não se seleciona)
function perguntar({ titulo = "", texto = "", sim = "OK", nao = null, perigo = false, outro = null, outroComoBotao = false, semPrincipal = false, copiar = false }) {
  if (respostaPendente) respostaPendente(false); // só uma pergunta por vez
  document.getElementById("pergunta-titulo").textContent = titulo;
  document.getElementById("pergunta-titulo").hidden = !titulo;
  document.getElementById("pergunta-texto").textContent = texto;
  document.getElementById("pergunta-texto").classList.toggle("para-copiar", copiar);
  const botaoSim = document.getElementById("pergunta-sim");
  botaoSim.textContent = sim;
  botaoSim.className = semPrincipal ? "" : perigo ? "perigo" : "principal";
  const botaoNao = document.getElementById("pergunta-nao");
  botaoNao.textContent = nao || "";
  botaoNao.hidden = !nao;
  // terceiro botão (opcional): responde "outro"
  const botaoOutro = document.getElementById("pergunta-outro");
  botaoOutro.textContent = outro || "";
  botaoOutro.hidden = !outro;
  const fileira = botaoSim.parentElement;
  const trocar = !!(outro && outroComoBotao);
  if (trocar) { fileira.appendChild(botaoOutro); fileira.after(botaoNao); }
  else { fileira.appendChild(botaoNao); fileira.after(botaoOutro); }
  botaoOutro.className = trocar ? "" : "link";
  botaoNao.className = trocar ? "link" : "";
  // o personagem reage: assustado no que apaga, triste no que não deu certo
  mudarCara(document.getElementById("janela-pergunta"), perigo ? "susto" : /^Não|Sem /.test(titulo) ? "triste" : "feliz");
  document.getElementById("janela-pergunta").hidden = false;
  (semPrincipal && nao ? botaoNao : botaoSim).focus();
  return new Promise(resolve => {
    respostaPendente = valor => {
      respostaPendente = null;
      document.getElementById("janela-pergunta").hidden = true;
      resolve(valor);
    };
  });
}

function responder(valor) {
  if (respostaPendente) respostaPendente(valor);
}

const avisar = (texto, titulo = "", copiar = false) => perguntar({ titulo, texto, copiar });
const confirmar = (titulo, texto, sim = "Sim", perigo = false) =>
  perguntar({ titulo, texto, sim, nao: "Cancelar", perigo });

// Botão "Jogar em família" (funciona só com internet).
function abrirFamilia(modo) {
  if (window.familia) familia.abrir(modo);
  else avisar("Verifique a conexão e tente de novo.", "A sala precisa de internet");
}

// Botão "Jogar em sala": pergunta se a pessoa quer criar ou entrar numa sala.
function escolherSala(modo) {
  if (!modo) {
    document.getElementById("janela-sala").hidden = false;
    return;
  }
  fecharEscolhaSala();
  abrirFamilia(modo);
}

function fecharEscolhaSala() {
  document.getElementById("janela-sala").hidden = true;
}

function update(key, value) {
  state[key] = value;
  salvar();
  calcular();
}

// Id da entrada do histórico que corresponde à partida atual (quando ela
// já foi salva automaticamente ao terminar). Evita salvar duas vezes.
const CHAVE_PARTIDA_SALVA = "yam-partida-salva";
let partidaSalvaId = ler(CHAVE_PARTIDA_SALVA, null);

function guardarPartidaSalvaId(id) {
  partidaSalvaId = id;
  if (id === null) localStorage.removeItem(CHAVE_PARTIDA_SALVA);
  else guardarNoAparelho(CHAVE_PARTIDA_SALVA, id);
}

function entradaDaPartidaAtual() {
  return historico.find(p => p.id === partidaSalvaId) || null;
}

// Salva a partida atual no histórico; se ela já estava salva, só atualiza.
function salvarPartidaAtual() {
  const total = calcularTotais(state).geral;
  const existente = entradaDaPartidaAtual();
  // pela metade e de uma sala: guarda o código (para voltar e terminar depois)
  // e com quem era (para achar a partida no histórico sem abrir uma por uma)
  const sala = !partidaCompleta() && salaDaTabela();
  const comQuem = sala && window.familia && familia.nomesDaSala ? familia.nomesDaSala(sala.codigo) : null;
  const comOsNomes = comQuem && comQuem.length ? { jogadoresSala: comQuem } : {};
  const desafio = desafioDaTabela();
  const doDesafio = desafio ? { desafio: { codigo: desafio.codigo, contra: desafio.contra } } : {};
  if (existente) {
    existente.total = total;
    existente.valores = { ...state };
    Object.assign(existente, doDesafio);
    if (sala) { existente.codigoSala = sala.codigo; if (sala.jeito) existente.jeitoSala = sala.jeito; Object.assign(existente, comOsNomes); }
    else if (partidaCompleta()) { delete existente.codigoSala; delete existente.jeitoSala; delete existente.jogadoresSala; }
  } else {
    const id = Date.now();
    historico.unshift({ id, data: new Date().toISOString(), total, valores: { ...state }, nome: nomeJogador || undefined, ...doDesafio,
      ...(sala ? { codigoSala: sala.codigo, ...(sala.jeito ? { jeitoSala: sala.jeito } : {}), ...comOsNomes } : {}) });
    guardarPartidaSalvaId(id);
  }
  salvarHistorico();
}

const partidaCompleta = () =>
  LINHAS_JOGO.every(l => [0, 1, 2, 3].every(col => preenchida(l, col)));

// Chamado depois de cada valor aceito: se a última casa foi preenchida,
// salva a partida e mostra o resultado.
function verificarFimDeJogo() {
  if (!partidaCompleta()) return;

  // em sala: salva e espera os outros. O resultado pessoal só aparece
  // depois do pódio (ao fechar o pódio, ver aposPodio).
  if (window.familia && familia.ativa()) {
    salvarPartidaAtual();
    marcarPartidaEmSala(familia.jogadoresNaSala ? familia.jogadoresNaSala() : 0);
    if (!familia.revelada()) familia.aoTerminar();
    else familia.registrarResultado();
    return;
  }

  const recordeAnterior = recordeSemAPartidaAtual();
  const desafio = desafioDaTabela();
  salvarPartidaAtual();
  if (desafio) {
    marcarDesafioDaTabela(null);
    if (window.familia) familia.resultadoDoDesafio(desafio.codigo, calcularTotais(state).geral, false, { ...state });
  }
  atualizarBotaoDesfazer(); // desafio terminado: a tabela fechou
  mostrarFimDeJogo(recordeAnterior, desafio);
}

// (só as terminadas: uma em pausa não é recorde de ninguém)
function recordeSemAPartidaAtual() {
  const outras = historico.filter(p => p.id !== partidaSalvaId && partidaTerminada(p)).map(p => p.total);
  return outras.length ? Math.max(...outras) : null;
}

// Ao fechar o pódio da sala: mostra o resultado pessoal (se este jogador terminou).
function aposPodio() {
  if (!partidaCompleta() || !entradaDaPartidaAtual()) return;
  mostrarFimDeJogo(recordeSemAPartidaAtual());
}

// ---------- pódio ----------
// O mesmo pódio serve para a sala ao vivo (familia.js) e para uma partida em
// sala aberta no histórico (fica guardado na partida e funciona sem internet).

let podioNaTela = null;       // { titulo, terminaram, naoTerminaram } do pódio aberto
let podioDoHistorico = null;  // partida do histórico cujo pódio está aberto (null = sala ao vivo)

function tituloDoPodio(vencedores) {
  return vencedores.length === 0 ? "Partida encerrada"
    : vencedores.length === 1 ? `${vencedores[0]} venceu!`
    : `Empate: ${juntarNomesDoDesafio(vencedores)}!`;
}

// A mesa de quem está no pódio: a minha é a de agora; a dos outros, a que
// estava escolhida quando jogaram.
const corDaMesaNoPodio = j => (j.eu ? mesaAtual() : j.corMesa);

// p.terminaram: [{ nome, total, posicao, eu?, valores? }] do 1º ao último;
// p.naoTerminaram: [{ nome, eu? }]. verTabela(j) diz o que fazer ao tocar num nome.
const comoParou = j => (j.recusou ? "recusou" : j.desistiu ? "desistiu" : "não terminou");

// Os degraus, da esquerda para a direita: 2º, 1º e 3º. Com dois (ou um só), só
// os que existem, e o pódio fica centralizado.
const ordemDosDegraus = terminaram => [1, 0, 2].filter(i => terminaram[i]);

// A ficha da pessoa de pé, com pernas e braços (cada colocação com um gesto) e, no 1º
// lugar, a coroa.
function fichaDePe(ficha, posicao) {
  const n = Math.min(posicao, 3);
  const desenho = (dentro, classe = "") => `<svg${classe} viewBox="0 0 460 460" aria-hidden="true">${dentro}</svg>`;
  const el = document.createElement("div");
  el.className = "jogador";
  el.innerHTML = desenho(`<use class="braco-e" href="#ficha-be${n}"/><use class="braco-d" href="#ficha-bd${n}"/><use href="#ficha-pernas"/>`);
  el.appendChild(ficha);
  if (n === 1) el.insertAdjacentHTML("beforeend", desenho('<use href="#ficha-coroa"/>', ' class="coroa"'));
  return el;
}

function desenharPodio(p, verTabela, partidaDoHistorico = null) {
  const el = id => document.getElementById(id);
  podioNaTela = p;
  podioDoHistorico = partidaDoHistorico;
  const nomeCom = j => j.eu ? `${j.nome} (você)` : j.nome;
  const podeVer = j => j.valores && typeof j.valores === "object";

  const titulo = semTrofeu(p.titulo);
  if (titulo === "Partida encerrada") el("podio-titulo").textContent = titulo;
  else rotular(el("podio-titulo"), "trofeu", titulo);
  el("podio-data").textContent = partidaDoHistorico ? formatarData(partidaDoHistorico.data) : "";
  el("podio-data").hidden = !partidaDoHistorico;

  const degraus = el("podio-degraus");
  degraus.innerHTML = "";
  const medalhas = { 1: "ouro", 2: "prata", 3: "bronze" };
  const ordem = ordemDosDegraus(p.terminaram);
  degraus.hidden = !ordem.length;
  degraus.style.setProperty("--degraus", ordem.length);
  ordem.forEach(i => {
    const j = p.terminaram[i];
    const coluna = document.createElement("div");
    coluna.className = `degrau degrau-${i + 1}`;
    // ficha de cassino na cor da mesa da pessoa, com a borda de ouro, prata ou bronze
    const medalha = avatar(j.nome, corDaMesaNoPodio(j), `ficha ${medalhas[j.posicao] || ""}`, j.eu ? "eu" : j.id);
    if (enfeitado && j.posicao === 1) medalha.insertAdjacentHTML("beforeend",
      '<svg class="gorro-do-campeao so-natal" viewBox="0 0 40 32"><use href="#i-gorro"/></svg>');
    const nome = document.createElement(podeVer(j) ? "button" : "div");
    nome.className = "podio-nome";
    nome.textContent = nomeCom(j);
    if (podeVer(j)) nome.onclick = verTabela(j);
    const pontos = document.createElement("div");
    pontos.className = "podio-pontos";
    contarAte(pontos, j.total, n => `${n} pts`, 700 + 500 * (3 - Math.min(j.posicao, 3)));
    const bloco = document.createElement("div");
    bloco.className = "bloco-degrau";
    bloco.textContent = `${j.posicao}º`;
    coluna.append(fichaDePe(medalha, j.posicao), bloco, nome, pontos);
    coluna.classList.add(`pos-${Math.min(j.posicao, 3)}`); // altura do degrau segue a colocação (empate = mesma altura)
    if (j.eu) coluna.classList.add("eu");
    degraus.appendChild(coluna);
  });

  // do 4º em diante, e quem não terminou
  const lista = el("podio-lista");
  lista.innerHTML = "";
  const linha = (j, pos, pts, classe) => {
    const li = document.createElement("li");
    if (classe) li.className = classe;
    if (j.eu) li.classList.add("eu");
    [["pos", pos], ["nome", nomeCom(j)], ["pts", pts]].forEach(([c, texto]) => {
      const span = document.createElement("span");
      span.className = c;
      span.textContent = texto;
      if (c === "nome") li.appendChild(avatar(j.nome, corDaMesaNoPodio(j), "avatar", j.eu ? "eu" : j.id)); // fora do nome: o corte do nome comprido não pega a bolinha
      li.appendChild(span);
    });
    lista.appendChild(li);
    return li;
  };
  p.terminaram.slice(3).forEach(j => {
    const li = linha(j, `${j.posicao}º`, `${j.total} pts`);
    if (podeVer(j)) {
      li.classList.add("clicavel");
      li.onclick = verTabela(j);
    }
  });
  p.naoTerminaram.forEach(j => linha(j, "–", comoParou(j), "nao-terminou"));
  lista.hidden = lista.children.length === 0;
  el("podio-dica").hidden = !p.terminaram.some(podeVer);
  desenharDestaquesDoPodio(p.terminaram);

  // revanche só na sala ao vivo
  el("podio-revanche").hidden = !!partidaDoHistorico;
  if (partidaDoHistorico) el("podio-revanche-info").hidden = true;
  el("podio-fechar").className = partidaDoHistorico ? "principal" : "";
}

// ---------- destaques da partida (no pódio) ----------
// Curiosidades tiradas das tabelas de quem terminou: quem fez mais YAMs, a
// maior jogada, quem pegou mais bônus, o menor MIN e quem mais riscou.
const NOME_DA_JOGADA = { 9: "Quadra", 10: "Full", 11: "Sequência menor", 12: "Sequência maior", 13: "MIN", 14: "MAX", 15: "YAM" };

// comVoce: na tela, a pessoa se vê como "Você"; na imagem para o grupo, pelo nome.
function destaquesDaPartida(terminaram, comVoce = true) {
  const com = terminaram.filter(j => j.valores && typeof j.valores === "object");
  if (com.length < 2) return [];
  const valor = (j, l, c) => {
    const v = j.valores[`${l}-${c}`];
    return v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
  };
  const casas = j => LINHAS_JOGO.flatMap(l => [0, 1, 2, 3].map(c => ({ l, v: valor(j, l, c) }))).filter(x => x.v !== null);
  const quemMais = conta => {
    const n = com.map(conta), max = Math.max(...n);
    const quem = com.filter((_, i) => n[i] === max);
    // todo mundo empatado não é destaque
    return { max: quem.length === com.length ? 0 : max, quem };
  };
  const nomes = quem => {
    // na tela, empate de 3 ou mais: as bolinhas já mostram quem é
    if (comVoce && quem.length >= 3) return `${quem.length} empatados`;
    const ns = comVoce
      ? [...quem].sort((a, b) => !!b.eu - !!a.eu).map(j => (j.eu ? "Você" : j.nome)) // "Você" vem primeiro
      : quem.map(j => j.nome);
    return ns.length === 1 ? ns[0] : `${ns.slice(0, -1).join(", ")} e ${ns[ns.length - 1]}`;
  };
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const lista = [];

  const yams = quemMais(j => casas(j).filter(x => x.l === 15 && x.v > 0).length);
  if (yams.max > 0) lista.push({ titulo: "Mais YAMs", texto: `${nomes(yams.quem)} · ${plural(yams.max, "YAM", "YAMs")}`, quem: yams.quem });

  // a maior jogada de baixo (sem o MIN, em que o bom é ser pequeno)
  let maior = null;
  for (const j of com) for (const x of casas(j)) {
    if (x.l < 9 || x.l === 13 || x.v <= 0) continue;
    if (!maior || x.v > maior.v) maior = { v: x.v, l: x.l, quem: [j] };
    else if (x.v === maior.v && !maior.quem.includes(j)) maior.quem.push(j);
  }
  if (maior) lista.push({ titulo: "Maior jogada", texto: `${nomes(maior.quem)} · ${NOME_DA_JOGADA[maior.l]} de ${maior.v}`, quem: maior.quem });

  const bonus = quemMais(j => { const t = calcularTotais(j.valores).calculados; return [0, 1, 2, 3].filter(c => t[`7-${c}`] > 0).length; });
  if (bonus.max > 0) lista.push({ titulo: "Mais bônus", texto: `${nomes(bonus.quem)} · bônus em ${plural(bonus.max, "coluna", "colunas")}`, quem: bonus.quem });

  let menor = null;
  for (const j of com) for (const x of casas(j)) {
    if (x.l !== 13 || x.v <= 0) continue;
    if (!menor || x.v < menor.v) menor = { v: x.v, quem: [j] };
    else if (x.v === menor.v && !menor.quem.includes(j)) menor.quem.push(j);
  }
  if (menor) lista.push({ titulo: "Menor MIN", texto: `${nomes(menor.quem)} · ${menor.v}`, quem: menor.quem });

  const riscos = quemMais(j => casas(j).filter(x => x.v === 0).length);
  if (riscos.max > 0) lista.push({ titulo: "Quem mais riscou", texto: `${nomes(riscos.quem)} · ${plural(riscos.max, "casa", "casas")}`, quem: riscos.quem });

  return lista;
}

function desenharDestaquesDoPodio(terminaram) {
  const caixa = document.getElementById("podio-destaques");
  const lista = caixa.querySelector("ul");
  lista.innerHTML = "";
  const destaques = destaquesDaPartida(terminaram);
  caixa.hidden = destaques.length === 0;
  destaques.forEach(d => {
    const li = elemento("li");
    const fichas = elemento("span", "destaque-fichas");
    [...d.quem].sort((a, b) => !!b.eu - !!a.eu).slice(0, 3).forEach(j => fichas.appendChild(avatar(j.nome, corDaMesaNoPodio(j), "avatar", j.eu ? "eu" : j.id)));
    const texto = elemento("span", "destaque-texto");
    texto.append(elemento("strong", "", d.titulo), elemento("small", "", d.texto));
    li.append(fichas, texto);
    if (d.quem.some(j => j.eu)) li.classList.add("eu");
    lista.appendChild(li);
  });
}

// Pódio de uma partida em sala ou de um desafio, aberto no histórico.
function abrirPodioDaPartida() {
  const partida = partidaAberta;
  const podio = podioDaPartida(partida);
  if (!podio) return;
  desenharPodio(podioComNomesAtuais(podio), j => () => {
    document.getElementById("podio").hidden = true;
    abrirTabelaJogador(j.nome, j.valores, j.total, () => {
      abrirPartida(partida.id);
      abrirPodioDaPartida();
    });
  }, partida);
  document.getElementById("podio").hidden = false;
}

function fecharPodioDaTela() {
  if (podioDoHistorico) {
    podioDoHistorico = null;
    document.getElementById("podio").hidden = true;
  } else if (window.familia) {
    familia.fecharPodio();
  }
}

async function compartilharPodioDaTela() {
  if (!podioNaTela) return;
  const dataIso = podioDoHistorico ? podioDoHistorico.data : new Date().toISOString();
  await compartilharImagem(await gerarImagemPodio(podioNaTela, dataIso), dataIso);
}

// Corta o texto com "…" para caber na largura.
function caber(ctx, texto, largura) {
  if (ctx.measureText(texto).width <= largura) return texto;
  while (texto.length > 1 && ctx.measureText(texto + "…").width > largura) texto = texto.slice(0, -1);
  return texto + "…";
}

// O texto em uma linha ou, se não couber, em duas (cortando entre as palavras).
function emDuasLinhas(ctx, texto, largura) {
  const tamanho = t => ctx.measureText(t).width;
  if (tamanho(texto) <= largura) return [texto];
  const palavras = texto.split(" ");
  let melhor = [texto], menor = Infinity;
  for (let i = 1; i < palavras.length; i++) {
    const partes = [palavras.slice(0, i).join(" "), palavras.slice(i).join(" ")];
    const maior = Math.max(...partes.map(tamanho));
    if (maior < menor) [melhor, menor] = [partes, maior];
  }
  return melhor.map(t => caber(ctx, t, largura));
}

// ---------- desenhos das imagens de compartilhar ----------
// O mesmo desenho do app: parede com raios, mesa de feltro, papel com contorno de tinta
// e o personagem. As cores são fixas: a imagem sai igual no claro e no escuro.
const fonteTitulo = tam => `400 ${tam}px "Titan One", "Nunito", system-ui, sans-serif`;
const TINTA = "#2a1d0e", PAPEL = "#fffaf0", OURO = "#f2b53a", LAPIS = "#6d5b3d", LINHA_DO_PAPEL = "#e3d4b0";

// A textura da mesa (a mesma do app, desenhada maior) para pintar o feltro.
// Sem textura, ou se o celular não deixar usar o desenho: feltro liso.
async function texturaParaImagem(ctx) {
  if (!texturaLigada()) return null;
  try {
    const valor = getComputedStyle(document.documentElement).getPropertyValue("--textura-mesa");
    const url = [...valor.matchAll(/url\("([^"]+)"\)/g)].map(m => m[1]).pop();
    if (!url) return null;
    const img = new Image();
    img.src = url;
    await img.decode();
    const escala = 2.5;
    const tela = document.createElement("canvas");
    tela.width = Math.round(img.width * escala);
    tela.height = Math.round(img.height * escala);
    tela.getContext("2d").drawImage(img, 0, 0, tela.width, tela.height);
    tela.getContext("2d").getImageData(0, 0, 1, 1); // se o desenho "sujar" a imagem, dá erro aqui e fica liso
    return ctx.createPattern(tela, "repeat");
  } catch {
    return null;
  }
}

// Um desenho da página (o personagem, as pernas e os braços das fichas, a coroa) vira
// figura para pôr na imagem. Se o celular não deixar, a imagem sai sem ele.
async function figuraDaPagina(miolo, caixa, largura, altura, rindo = false) {
  try {
    const usados = new Map(), cor = nome => getComputedStyle(document.documentElement).getPropertyValue(nome).trim();
    const juntar = texto => {
      for (const [, id] of texto.matchAll(/href="#([^"]+)"/g)) {
        const peca = !usados.has(id) && !miolo.includes(`id="${id}"`) && document.getElementById(id);
        if (!peca) continue;
        usados.set(id, peca.outerHTML);
        juntar(peca.outerHTML);
      }
    };
    juntar(miolo);
    const estilo = `.vt{fill:${TINTA}}.vc{fill:${cor("--dc")}}.vs{fill:${cor("--ds")}}.vp{fill:${cor("--dp")}}.vl{fill:#fffdf6}.vm{fill:#d8c9a4}.vo{fill:#f2b53a}.vq{fill:#c4922d}.vb{fill:#fff}`
      + `.halo,.b-acena,.palpebra,${rindo ? ".rosto-n" : ".rosto-v"}${enfeitado ? "" : ",.so-natal"}{display:none}`;
    const img = new Image();
    img.src = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(largura)}" height="${Math.round(altura)}" viewBox="${caixa}"><style>${estilo}</style><defs>${[...usados.values()].join("")}</defs>${miolo}</svg>`)}`;
    await img.decode();
    const teste = document.createElement("canvas").getContext("2d");
    teste.drawImage(img, 0, 0, 1, 1);
    teste.getImageData(0, 0, 1, 1); // (o mesmo cuidado da textura)
    return img;
  } catch {
    return null;
  }
}

// Letra com contorno e "chão" de tinta, como nos títulos do app.
function letraDesenhada(ctx, texto, x, y, tam, cor) {
  ctx.font = fonteTitulo(tam);
  ctx.lineJoin = "round";
  ctx.lineWidth = tam * 0.17;
  ctx.strokeStyle = TINTA;
  for (const desce of [0.1, 0.05, 0]) ctx.strokeText(texto, x, y + tam * desce);
  ctx.fillStyle = cor;
  ctx.fillText(texto, x, y);
}

// "YAM" em letras de feltro, cada uma um pouco torta (no Natal, com neve em cima).
function marcaNaImagem(ctx, x, y, tam, cor) {
  ctx.save();
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  let ate = x;
  const letras = [["Y", -0.1], ["A", 0.08], ["M", -0.07]].map(([letra, giro]) => {
    ctx.font = fonteTitulo(tam);
    const l = { letra, giro, x: ate, w: ctx.measureText(letra).width };
    ate += l.w * 0.98;
    return l;
  });
  for (const camada of ["contorno", "letra"]) {
    for (const l of letras) {
      ctx.save();
      ctx.translate(l.x + l.w / 2, y);
      ctx.rotate(l.giro);
      if (camada === "contorno") {
        ctx.strokeStyle = TINTA;
        ctx.lineJoin = "round";
        ctx.lineWidth = tam * 0.16;
        for (const desce of [0.11, 0.055, 0]) ctx.strokeText(l.letra, -l.w / 2, tam * desce);
      } else {
        // (o fio claro separa a letra do contorno em qualquer mesa, até na preta)
        ctx.strokeStyle = mesaAtual() === "preto" ? "#e8bf55" : PAPEL;
        ctx.lineJoin = "round";
        ctx.lineWidth = tam * 0.03;
        ctx.strokeText(l.letra, -l.w / 2, 0);
        ctx.fillStyle = cor;
        ctx.fillText(l.letra, -l.w / 2, 0);
      }
      ctx.restore();
    }
  }
  ctx.restore();
}

// Peça de papel com o contorno um pouco torto e o "chão" de tinta. O que vai dentro
// (a faixa do cabeçalho, por exemplo) é pintado antes do contorno, sem passar dele.
function pecaDesenhada(ctx, x, y, w, h, cor, { raio = 26, grosso = 8, chao = 10, dentro = null } = {}) {
  const contorno = desce => {
    const a = y + desce, b = a + h, c = x + w;
    ctx.beginPath();
    ctx.moveTo(x + raio, a + 2);
    ctx.quadraticCurveTo(x + w * 0.45, a - 5, c - raio, a + 1);
    ctx.quadraticCurveTo(c, a, c - 1, a + raio);
    ctx.quadraticCurveTo(c + 4, a + h / 2, c - 2, b - raio);
    ctx.quadraticCurveTo(c, b, c - raio, b - 1);
    ctx.quadraticCurveTo(x + w * 0.55, b + 5, x + raio, b);
    ctx.quadraticCurveTo(x, b, x + 1, b - raio);
    ctx.quadraticCurveTo(x - 4, a + h / 2, x + 2, a + raio);
    ctx.quadraticCurveTo(x, a, x + raio, a + 2);
    ctx.closePath();
  };
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineWidth = grosso;
  ctx.strokeStyle = ctx.fillStyle = TINTA;
  if (chao) { contorno(chao); ctx.fill(); ctx.stroke(); }
  contorno(0);
  ctx.fillStyle = cor;
  ctx.fill();
  if (dentro) { ctx.save(); ctx.clip(); dentro(); ctx.restore(); contorno(0); }
  ctx.stroke();
  ctx.restore();
}

// Neve pousada em cima de uma peça (só no Natal). pinga: o quanto ela escorre.
function neveEmCima(ctx, x, y, w, pinga = 1) {
  if (!enfeitado) return;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x - 6, y + 14);
  ctx.quadraticCurveTo(x - 4, y - 16, x + 22, y - 16);
  ctx.lineTo(x + w - 22, y - 16);
  ctx.quadraticCurveTo(x + w + 4, y - 16, x + w + 6, y + 14);
  const ondas = Math.max(3, Math.round(w / 74)), passo = (w + 12) / ondas;
  for (let i = 0; i < ondas; i++) {
    const de = x + w + 6 - i * passo;
    ctx.quadraticCurveTo(de - passo / 2, y + 14 + (i % 2 ? 26 : 38) * pinga, de - passo, y + 14);
  }
  ctx.closePath();
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = TINTA;
  ctx.lineJoin = "round";
  ctx.lineWidth = 7;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

// O fundo das imagens: a parede com os raios, a borda de madeira e a mesa de feltro.
function cenaDaImagem(ctx, W, H, mesa, centro) {
  ctx.fillStyle = "#f4ecd8";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#ecdfbf";
  for (let i = 0; i < 15; i++) {
    const a = (i * 24 + 5) * Math.PI / 180, b = a + 12 * Math.PI / 180;
    ctx.beginPath();
    ctx.moveTo(centro[0], centro[1]);
    ctx.lineTo(centro[0] + Math.cos(a) * 2600, centro[1] + Math.sin(a) * 2600);
    ctx.lineTo(centro[0] + Math.cos(b) * 2600, centro[1] + Math.sin(b) * 2600);
    ctx.fill();
  }
  if (!enfeitado) return;
  // neve caindo, sempre nos mesmos lugares
  ctx.save();
  ctx.lineCap = "round";
  for (let i = 0; i < 40; i++) {
    const x = (i * 0.6180339 % 1) * W, y = (i * 0.7548776 % 1) * mesa, r = 9 + (i * 7 % 5) * 2;
    ctx.beginPath();
    if (i % 3) ctx.arc(x, y, r * 0.42, 0, 2 * Math.PI);
    else for (let k = 0; k < 3; k++) {
      const a = k * Math.PI / 3 + i, dx = Math.cos(a) * r, dy = Math.sin(a) * r;
      ctx.moveTo(x - dx, y - dy);
      ctx.lineTo(x + dx, y + dy);
    }
    ctx.strokeStyle = "rgba(150,122,66,0.6)";
    ctx.lineWidth = i % 3 ? 3 : 8;
    ctx.stroke();
    ctx.strokeStyle = ctx.fillStyle = "#ffffff";
    if (i % 3) ctx.fill();
    else { ctx.lineWidth = 4; ctx.stroke(); }
  }
  ctx.restore();
}

function mesaDaImagem(ctx, W, H, y, cor, textura) {
  const arco = desce => {
    ctx.beginPath();
    ctx.moveTo(-20, y + desce + 24);
    ctx.quadraticCurveTo(W * 0.48, y + desce - 24, W + 20, y + desce + 20);
    ctx.lineTo(W + 20, H + 20);
    ctx.lineTo(-20, H + 20);
    ctx.closePath();
  };
  ctx.save();
  ctx.strokeStyle = TINTA;
  ctx.lineWidth = 8;
  arco(0);
  ctx.fillStyle = "#8a5430";
  ctx.fill();
  ctx.stroke();
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#5c3417";
  ctx.beginPath();
  for (const [de, ate, desce] of [[90, 330, 17], [520, 700, 9], [810, 1010, 20]]) { ctx.moveTo(de, y + desce + 6); ctx.quadraticCurveTo((de + ate) / 2, y + desce, ate, y + desce + 4); }
  ctx.stroke();
  arco(40);
  ctx.fillStyle = cor;
  ctx.fill();
  if (textura) { ctx.fillStyle = textura; ctx.fill(); }
  ctx.strokeStyle = TINTA;
  ctx.lineWidth = 8;
  ctx.stroke();
  ctx.restore();
}

// As fotos de quem está na imagem do pódio, já carregadas (null = sem foto).
async function carregarFoto(id) {
  const dados = fotoDe(id);
  if (!dados) return null;
  try {
    const img = new Image();
    img.src = dados;
    await img.decode();
    return img;
  } catch {
    return null;
  }
}

// Foto redonda (no lugar da inicial).
function desenharFotoRedonda(ctx, img, cx, cy, r) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, 2 * Math.PI);
  ctx.clip();
  ctx.drawImage(img, cx - r, cy - r, 2 * r, 2 * r);
  ctx.restore();
}

// Ficha de cassino vista de cima: listras na borda e a letra (ou a foto) no meio.
function desenharFichaNaImagem(ctx, cx, cy, r, cor, listra, letra, foto = null) {
  ctx.save();
  ctx.fillStyle = cor;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, 2 * Math.PI);
  ctx.fill();
  ctx.fillStyle = listra;
  for (let k = 0; k < 8; k++) {
    const a1 = (k * 45 - 97.5) * Math.PI / 180, a2 = a1 + 15 * Math.PI / 180;
    ctx.beginPath();
    ctx.arc(cx, cy, r, a1, a2);
    ctx.arc(cx, cy, r * 0.76, a2, a1, true);
    ctx.closePath();
    ctx.fill();
  }
  ctx.strokeStyle = listra;
  ctx.lineWidth = r * 0.07;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.66, 0, 2 * Math.PI);
  ctx.stroke();
  ctx.strokeStyle = TINTA;
  ctx.lineWidth = Math.max(5, r * 0.08);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, 2 * Math.PI);
  ctx.stroke();
  if (foto) {
    desenharFotoRedonda(ctx, foto, cx, cy, r * 0.63);
  } else if (letra) {
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `900 ${Math.round(r * 0.8)}px "Nunito", system-ui, sans-serif`;
    ctx.fillText(letra, cx, cy + r * 0.05);
  }
  ctx.restore();
}

// Bolinha de cada um nas listas: a inicial (ou a foto), na cor da mesa da pessoa.
function bolinhaNaImagem(ctx, cx, cy, r, cor, letra, foto) {
  ctx.save();
  ctx.fillStyle = cor;
  ctx.strokeStyle = TINTA;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, 2 * Math.PI);
  ctx.fill();
  if (foto) {
    desenharFotoRedonda(ctx, foto, cx, cy, r);
  } else {
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `900 ${Math.round(r * 1.05)}px "Nunito", system-ui, sans-serif`;
    ctx.fillText(letra, cx, cy + 2);
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, 2 * Math.PI);
  ctx.stroke();
  ctx.restore();
}

// Imagem do pódio (1080 de largura, 1350 ou mais de altura): a mesma cena do app.
async function gerarImagemPodio(p, dataIso) {
  await fonteCarregada();
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const fonte = (peso, tam) => `${peso} ${tam}px "Nunito", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
  const W = 1080, LADO = 64, feltro = MESAS[mesaAtual()].cor; // feltro da mesa escolhida
  const data = new Date(dataIso).toLocaleDateString("pt-BR");
  const destaques = destaquesDaPartida(p.terminaram, false);
  const textura = await texturaParaImagem(ctx);
  const todos = [...p.terminaram, ...p.naoTerminaram];
  const fotos = new Map(await Promise.all(todos.map(async j => [j, await carregarFoto(j.eu ? "eu" : j.id)])));
  const corDe = j => MESAS[mesaDoJogador(j.nome, corDaMesaNoPodio(j))].cor;

  // quem venceu, em letra grande: uma linha ou duas, do tamanho que couber
  let tam = 118;
  const titulo = semTrofeu(p.titulo);
  const linhasDoTitulo = () => { ctx.font = fonteTitulo(tam); return emDuasLinhas(ctx, titulo, W - 2 * LADO - 20); };
  while (tam > 70 && linhasDoTitulo().join(" ") !== titulo) tam -= 6;
  const letreiro = linhasDoTitulo();

  // o pódio: o nome e os pontos vão dentro do degrau (nome comprido, em duas linhas)
  const larg = 320, ordem = ordemDosDegraus(p.terminaram), LINHA_DO_NOME = 48;
  ctx.font = fonte(900, 44);
  const nomes = new Map(p.terminaram.slice(0, 3).map(j => [j, emDuasLinhas(ctx, j.nome, larg - 36)]));
  const temDuas = [...nomes.values()].some(n => n.length > 1) ? LINHA_DO_NOME : 0;
  const alturas = { 1: 372 + temDuas, 2: 292 + temDuas, 3: 246 + temDuas };

  // do 4º em diante e quem não terminou
  const linhas = [
    ...p.terminaram.slice(3).map(j => [`${j.posicao}º`, j.nome, `${j.total} pts`, j]),
    ...p.naoTerminaram.map(j => ["–", j.nome, comoParou(j), j])
  ];
  const cabem = linhas.length > 5 ? 4 : 5, LINHA = 68;
  const alturaLista = (Math.min(linhas.length, cabem) + (linhas.length > cabem ? 1 : 0)) * LINHA;

  // destaques da partida: o título pequeno e o texto (que, se não couber, vai em duas linhas)
  const xFolha = LADO, wFolha = W - 2 * LADO, dentro = xFolha + 40;
  const textoX = n => dentro + 30 + (n - 1) * 36 + 54;
  const largura = n => xFolha + wFolha - 36 - textoX(n);
  ctx.font = fonte(900, 38);
  const linhasDe = d => {
    const n = Math.min(d.quem.length, 3);
    if (ctx.measureText(d.texto).width <= largura(n)) return [d.texto];
    const [quem, ...resto] = d.texto.split(" · ");
    return [caber(ctx, quem, largura(n)), caber(ctx, resto.join(" · "), largura(n))];
  };
  const blocos = destaques.map(d => ({ d, texto: linhasDe(d) })).map(b => ({ ...b, h: b.texto.length > 1 ? 138 : 98 }));
  const alturaDestaques = blocos.length ? 96 + blocos.reduce((s, b) => s + b.h, 0) : 0;
  const alturaFolha = alturaLista + alturaDestaques ? 36 + alturaLista + alturaDestaques + (alturaLista && alturaDestaques ? 12 : 0) + 20 : 0;

  // de cima para baixo: letreiro, pódio, folha. O que sobrar de altura vira parede
  const topoDoPodio = 250 + (letreiro.length - 1) * tam * 1.08 + 392;
  let base = topoDoPodio + alturas[1];
  const total = base + 90 + (alturaFolha ? alturaFolha + 70 : 90), H = Math.max(1350, Math.round(total));
  base += H - total;
  canvas.width = W;
  canvas.height = H;

  cenaDaImagem(ctx, W, H, base, [W / 2, base - alturas[1] - 60]);
  ctx.textBaseline = "alphabetic";
  marcaNaImagem(ctx, LADO, 126, 92, feltro);
  ctx.textAlign = "right";
  ctx.fillStyle = TINTA;
  ctx.font = fonte(900, 40);
  ctx.fillText(data, W - LADO, 112);
  ctx.textAlign = "left";
  letreiro.forEach((texto, k) => letraDesenhada(ctx, texto, LADO, 262 + k * tam * 1.08, tam, PAPEL));

  // os degraus, com quem subiu em cima deles
  const x0 = (W - ordem.length * larg) / 2;
  const LISTRAS = { 1: OURO, 2: "#dfe4ea", 3: "#cf8a4c" }; // ouro, prata e bronze na borda da ficha
  for (const [coluna, i] of ordem.entries()) {
    const j = p.terminaram[i], n = Math.min(j.posicao, 3), h = alturas[n];
    const x = x0 + coluna * larg, topo = base - h, meio = x + larg / 2, d = n === 1 ? 184 : 156;
    pecaDesenhada(ctx, x, topo, larg, h + 60, n === 1 ? OURO : feltro, { raio: 8, chao: 0, dentro: n === 1 || !textura ? null : () => { ctx.fillStyle = textura; ctx.fillRect(x, topo, larg, h + 60); } });
    neveEmCima(ctx, x, topo, larg);
    // a ficha: braços e pernas atrás, a coroa (ou o gorro) na frente
    const cy = topo - d * 0.86, lado = d * 2.3232, fx = meio - d * 1.1616, fy = cy - d * 1.2121;
    const membros = await figuraDaPagina(`<use href="#ficha-be${n}"/><use href="#ficha-bd${n}"/><use href="#ficha-pernas"/>`, "0 0 460 460", lado, lado);
    if (membros) ctx.drawImage(membros, fx, fy, lado, lado);
    desenharFichaNaImagem(ctx, meio, cy, d / 2, corDe(j), LISTRAS[n], inicialDe(j.nome), fotos.get(j));
    if (n === 1) {
      const enfeite = enfeitado ? await figuraDaPagina('<use href="#i-gorro" width="473" height="382"/>', "0 0 473 382", d * 0.74, d * 0.6) : await figuraDaPagina('<use href="#ficha-coroa"/>', "0 0 460 460", lado, lado);
      if (enfeite && enfeitado) ctx.drawImage(enfeite, meio - d * 0.36, cy - d * 0.84, d * 0.74, d * 0.6);
      else if (enfeite) ctx.drawImage(enfeite, fx, fy, lado, lado);
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = n === 1 ? TINTA : PAPEL;
    ctx.font = fonteTitulo(84);
    ctx.fillText(`${j.posicao}º`, meio, topo + 104);
    ctx.font = fonte(900, 44);
    nomes.get(j).forEach((texto, k) => ctx.fillText(texto, meio, topo + 166 + k * LINHA_DO_NOME));
    ctx.font = fonteTitulo(44);
    ctx.fillText(`${j.total} pts`, meio, topo + 222 + (nomes.get(j).length - 1) * LINHA_DO_NOME);
  }
  mesaDaImagem(ctx, W, H, base, feltro, textura);

  if (alturaFolha) {
    const yFolha = base + 90;
    pecaDesenhada(ctx, xFolha, yFolha, wFolha, alturaFolha, PAPEL);
    const separar = y => { ctx.fillStyle = LINHA_DO_PAPEL; ctx.fillRect(dentro, y, wFolha - 80, 4); };
    ctx.textBaseline = "middle";
    let y = yFolha + 20;
    linhas.slice(0, cabem).forEach(([pos, nome, pts, j], k) => {
      if (k) separar(y - 2);
      const meio = y + LINHA / 2 + 2, terminou = pos !== "–";
      ctx.textAlign = "left";
      ctx.fillStyle = TINTA;
      ctx.font = fonteTitulo(38);
      ctx.fillText(pos, dentro, meio);
      bolinhaNaImagem(ctx, dentro + 104, meio, 24, corDe(j), inicialDe(nome), fotos.get(j));
      ctx.textAlign = "right";
      ctx.fillStyle = terminou ? TINTA : LAPIS;
      ctx.font = terminou ? fonteTitulo(38) : fonte(700, 36);
      const wPontos = ctx.measureText(pts).width;
      ctx.fillText(pts, xFolha + wFolha - 40, meio);
      ctx.textAlign = "left";
      ctx.fillStyle = TINTA;
      ctx.font = fonte(700, 40);
      ctx.fillText(caber(ctx, nome, wFolha - 80 - 148 - wPontos - 20), dentro + 148, meio);
      y += LINHA;
    });
    if (linhas.length > cabem) {
      separar(y - 2);
      ctx.textAlign = "left";
      ctx.fillStyle = LAPIS;
      ctx.font = fonte(700, 38);
      ctx.fillText(`e mais ${linhas.length - cabem}`, dentro, y + LINHA / 2 + 2);
      y += LINHA;
    }
    if (blocos.length) {
      if (linhas.length) { separar(y); y += 12; }
      ctx.textAlign = "left";
      ctx.fillStyle = TINTA;
      ctx.font = fonteTitulo(48);
      ctx.fillText("Destaques da partida", dentro, y + 56);
      y += 96;
      blocos.forEach(({ d, texto, h }, k) => {
        if (k) separar(y - 2);
        const meio = y + h / 2, quem = d.quem.slice(0, 3), tx = textoX(quem.length), sobe = (texto.length - 1) * 21;
        quem.forEach((j, i) => bolinhaNaImagem(ctx, dentro + 30 + i * 36, meio, 28, corDe(j), inicialDe(j.nome), fotos.get(j)));
        ctx.textAlign = "left";
        ctx.fillStyle = LAPIS;
        ctx.font = fonte(700, 32);
        ctx.fillText(d.titulo, tx, meio - 20 - sobe);
        ctx.fillStyle = TINTA;
        ctx.font = fonte(900, 38);
        texto.forEach((t, i) => ctx.fillText(caber(ctx, t, largura(quem.length)), tx, meio + 22 - sobe + i * 42));
        y += h;
      });
    }
  }
  return new Promise(resolve => canvas.toBlob(resolve, "image/png"));
}

// Terminou numa sala: guarda na partida com quantos jogadores (o ranking geral só
// conta partidas em sala com mais gente; vale mesmo para quem sai antes do pódio).
function marcarPartidaEmSala(jogadores) {
  const entrada = entradaDaPartidaAtual();
  if (!entrada || !(jogadores >= 2) || entrada.emSala === jogadores) return;
  entrada.emSala = jogadores;
  salvarHistorico();
}

// Guarda na partida do histórico como foi o resultado da sala.
function registrarResultadoSala(sala) {
  const entrada = entradaDaPartidaAtual();
  if (!entrada || entrada.total !== sala.total) return;
  delete sala.total;
  entrada.sala = sala;
  salvarHistorico();
}

// "Você venceu (sala de 4)" / "Maria venceu · você ficou em 2º" (com o troféu na frente)
function textoDaSala(sala) {
  if (!sala) return "";
  // com o pódio guardado, os nomes são os de agora (quem trocou de nome aparece com o novo)
  let vencedores = (sala.vencedores || []).map(n => (n === sala.meuNome ? n : nomeAtual(n)));
  let eu = sala.meuNome;
  if (sala.podio && Array.isArray(sala.podio.terminaram)) {
    const p = podioComNomesAtuais(sala.podio);
    vencedores = p.terminaram.filter(j => j.posicao === 1).map(j => j.nome);
    const euNoPodio = p.terminaram.find(j => j.eu);
    if (euNoPodio) eu = euNoPodio.nome;
  }
  const outros = vencedores.filter(n => n !== eu);
  if (sala.posicao === 1) {
    return outros.length
      ? `Empate em 1º com ${juntarNomesDoDesafio(outros)}`
      : `Você venceu (sala de ${sala.jogadores})`;
  }
  return `${juntarNomesDoDesafio(vencedores)} ${vencedores.length > 1 ? "venceram" : "venceu"} · você ficou em ${sala.posicao}º`;
}

// ---------- nomes de agora ----------
// Quem troca de nome continua com a mesma identidade. A lista pública
// identidades/<id> = { nome, chave, antigos } (no Firebase, lida pelo
// familia.js) diz o nome atual de cada um; aqui o histórico e as estatísticas
// mostram esse nome no lugar do que ficou guardado. Partidas de antes da
// identidade só têm o nome: se ele é um nome antigo de alguém, vale o atual.

const CHAVE_NOMES = "yam-nomes";
let nomesAtuais = ler(CHAVE_NOMES, { porId: {}, antigos: {} });
const chaveDeNome = nome => normalizarNome(nome).replace(/[.#$[\]/]/g, "_");

// A identidade que vale para quem juntou dois nomes (segue a cadeia, com limite).
function identidadeReal(id, unidos = (nomesAtuais && nomesAtuais.unidos) || {}) {
  for (let i = 0; i < 10 && id && unidos[id]; i++) id = unidos[id];
  return id;
}

function nomeAtual(nome, id) {
  const porId = (nomesAtuais && nomesAtuais.porId) || {};
  if (id) return porId[id] || nome;
  const dono = ((nomesAtuais && nomesAtuais.antigos) || {})[chaveDeNome(nome || "")];
  return (dono && porId[dono]) || nome;
}

function podioComNomesAtuais(p) {
  if (!p) return p;
  const trocar = j => ({ ...j, nome: j.eu ? (nomeJogador || j.nome) : nomeAtual(j.nome, j.id) });
  const terminaram = (p.terminaram || []).map(trocar);
  const naoTerminaram = (p.naoTerminaram || []).map(trocar);
  const vencedores = terminaram.filter(j => j.posicao === 1).map(j => j.nome);
  return { ...p, terminaram, naoTerminaram, titulo: terminaram.length ? tituloDoPodio(vencedores) : p.titulo };
}

// A lista chegou do Firebase: guarda e, se a pessoa está olhando o histórico
// ou as estatísticas, redesenha com os nomes novos.
function guardarNomesAtuais(todos) {
  todos = todos || {};
  // nomes juntados (feito no console do Firebase: identidades/<antigo>/unidaA =
  // <id de agora> e identidades/<id de agora>/unidos/<antigo> = true): vale só
  // se os dois lados confirmam
  const unidos = {};
  for (const [id, r] of Object.entries(todos)) {
    const alvo = r && r.unidaA;
    if (typeof alvo === "string" && alvo !== id && todos[alvo] && todos[alvo].unidos && todos[alvo].unidos[id] === true) unidos[id] = alvo;
  }
  const real = id => identidadeReal(id, unidos);
  const porId = {}, antigos = {}, porChave = {};
  for (const [id, r] of Object.entries(todos)) {
    if (!r || typeof r.nome !== "string") continue;
    const dono = todos[real(id)];
    porId[id] = dono && typeof dono.nome === "string" ? dono.nome : r.nome;
    for (const chave of Object.keys(r.antigos || {})) antigos[chave] = real(id);
    if (typeof r.chave === "string") porChave[r.chave] = real(id);
  }
  const novos = { porId, antigos, unidos, porChave };
  if (JSON.stringify(novos) === JSON.stringify(nomesAtuais)) return;
  nomesAtuais = novos;
  try { localStorage.setItem(CHAVE_NOMES, JSON.stringify(novos)); } catch {}
  try {
    if (!document.getElementById("tela-historico").hidden) abrirHistorico();
    else if (!document.getElementById("tela-estatisticas").hidden) abrirEstatisticas();
  } catch {}
}

function mostrarTextoDaSala(el, sala) {
  el.textContent = textoDaSala(sala);
  if (sala) el.insertAdjacentHTML("afterbegin", icone("trofeu"));
}

// ---------- desafios no histórico ----------
// A partida do desafio guarda { codigo, contra } e, quando chegam os resultados
// (familia.js, atualizarDesafiosDoHistorico), o pódio, a colocação e se já
// está fechado (todos jogaram ou desistiram).
const podioDoDesafio = p => (p && p.desafio && p.desafio.fechado && p.desafio.podio &&
  Array.isArray(p.desafio.podio.terminaram) && p.desafio.podio.terminaram.length ? p.desafio.podio : null);
const podioDaPartida = p => (p && p.sala && p.sala.podio) || podioDoDesafio(p);

// Desafio largado no meio: não dá para voltar a ele (só ao que está na tabela agora).
function desafioLargado(p) {
  if (!p || !p.desafio || partidaTerminada(p)) return false;
  const agora = desafioDaTabela();
  return !(agora && agora.codigo === p.desafio.codigo && p.id === partidaSalvaId);
}

// "Você venceu o desafio com Bia" / "Bia venceu o desafio" / "Desafio · Bia ainda não jogou"
function textoDoDesafioNoHistorico(p) {
  const d = p.desafio;
  const podio = d.podio && Array.isArray(d.podio.terminaram) ? podioComNomesAtuais(d.podio) : null;
  const todos = podio ? [...podio.terminaram, ...podio.naoTerminaram] : [];
  const outros = todos.filter(j => !j.eu);
  const jogaram = outros.filter(j => !j.recusou);
  const nomes = podio ? (jogaram.length ? jogaram : outros).map(j => j.nome) : (Array.isArray(d.contra) ? d.contra.map(n => nomeAtual(n)) : []);
  const com = `Desafio com ${juntarNomesDoDesafio(nomes)}`;
  if (desafioLargado(p)) return `${com} · você desistiu`;
  if (!podio) return com;
  if (outros.length && !jogaram.length) return `${juntarNomesDoDesafio(nomes)} ${nomes.length === 1 ? "recusou" : "recusaram"} o desafio`;
  const faltam = outros.filter(j => j.falta).map(j => j.nome);
  if (faltam.length && !d.fechado) return `Desafio · ${juntarNomesDoDesafio(faltam)} ainda não ${faltam.length === 1 ? "jogou" : "jogaram"}`;
  const eu = podio.terminaram.find(j => j.eu);
  if (!eu) return `${com} · você desistiu`;
  if (podio.terminaram.length === 1) return `${com} · ${juntarNomesDoDesafio(nomes)} não ${nomes.length === 1 ? "terminou" : "terminaram"}`;
  const vencedores = podio.terminaram.filter(j => j.posicao === 1 && !j.eu).map(j => j.nome);
  if (eu.posicao === 1) return vencedores.length ? `Empate no desafio com ${juntarNomesDoDesafio(vencedores)}` : `Você venceu o desafio com ${juntarNomesDoDesafio(nomes)}`;
  return `${juntarNomesDoDesafio(vencedores)} ${vencedores.length === 1 ? "venceu" : "venceram"} o desafio` +
    (podio.terminaram.length > 2 ? ` · você ficou em ${eu.posicao}º` : "");
}

function mostrarTextoDoDesafio(el, p) {
  el.textContent = textoDoDesafioNoHistorico(p);
  el.insertAdjacentHTML("afterbegin", icone(podioDoDesafio(p) && p.desafio.posicao ? "trofeu" : "dado"));
}

function mostrarFimDeJogo(recordeAnterior, desafio = null) {
  const { calculados, geral } = calcularTotais(state);
  const primeira = recordeAnterior === null;
  const novoRecorde = !primeira && geral > recordeAnterior;

  document.getElementById("fim-titulo").textContent = nomeJogador ? `Fim de jogo, ${nomeJogador}!` : "Fim de jogo!";
  contarAte(document.getElementById("fim-total"), geral);
  const textoRecorde = document.getElementById("fim-recorde");
  textoRecorde.textContent =
    primeira ? "Sua primeira partida terminada!"
    : novoRecorde ? `Novo recorde! (o anterior era ${recordeAnterior})`
    : geral === recordeAnterior ? `Igualou seu recorde de ${recordeAnterior}!`
    : `Seu recorde é ${recordeAnterior}.`;
  document.getElementById("fim-colunas").textContent =
    ["↓", "↑", "D", "S"].map((c, col) => `${c} ${calculados[`17-${col}`]}`).join("  ·  ");

  if (primeira) textoRecorde.insertAdjacentHTML("afterbegin", icone("festa"));
  if (novoRecorde) textoRecorde.insertAdjacentHTML("afterbegin", icone("trofeu"));

  ultimoResultado = { valores: { ...state }, total: geral, data: new Date().toISOString(), novoRecorde };

  // desafio: como ficou (quem ainda não jogou aparece assim)
  const linhaDesafio = document.getElementById("fim-desafio");
  linhaDesafio.hidden = !desafio;
  if (desafio && window.familia) {
    const escrever = () => { linhaDesafio.textContent = `Desafio: ${familia.textoDoDesafio(desafio.codigo) || "enviado"}`; };
    escrever();
    familia.lerResultadosDoDesafio(desafio.codigo).then(escrever).catch(() => {});
  }

  const caixa = document.getElementById("fim-de-jogo");
  caixa.classList.toggle("recorde", novoRecorde);
  caixa.hidden = false;
  document.getElementById("legenda").hidden = true;
  if (novoRecorde) {
    soltarConfete();
    tocar(enfeitado ? "podioDeNatal" : "podio");
  }
}

// ---------- compartilhar resultado (imagem) ----------

let ultimoResultado = null;
const ENDERECO_APP = new URL(".", location.href).href;

// Desenha o cartão do resultado (1080 x 1350, bom para WhatsApp) e devolve um PNG.
// pelaMetade: a partida ainda não acabou, e a imagem diz isso (não parece o resultado final).
async function gerarImagemResultado(valores, total, dataIso, selo, nome = "", pelaMetade = false) {
  await fonteCarregada();
  const { calculados } = calcularTotais(valores);
  const bonus = [0, 1, 2, 3].filter(col => calculados[`7-${col}`] > 0).length;
  const yams = [0, 1, 2, 3].filter(col => Number(valores[`15-${col}`]) > 0).length;
  const data = new Date(dataIso).toLocaleDateString("pt-BR");

  const W = 1080, H = 1350, LADO = 64, MESA = 960;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  const fonte = (peso, tam) => `${peso} ${tam}px "Nunito", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
  const feltro = MESAS[mesaAtual()].cor; // feltro da mesa escolhida
  const textura = await texturaParaImagem(ctx);
  const personagem = document.querySelector("#personagem svg");
  const figura = personagem && await figuraDaPagina(personagem.innerHTML, "0 0 900 1060", 540, 636, !pelaMetade);

  cenaDaImagem(ctx, W, H, MESA, [760, 640]);
  mesaDaImagem(ctx, W, H, MESA, feltro, textura);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  marcaNaImagem(ctx, LADO, 178, 150, feltro);
  ctx.textAlign = "right";
  ctx.fillStyle = TINTA;
  ctx.font = fonte(900, 42);
  if (nome) ctx.fillText(caber(ctx, nome, 560), W - LADO, 112);
  ctx.font = fonte(700, 42);
  ctx.fillText(data, W - LADO, nome ? 166 : 140);

  // o total manda na imagem
  ctx.textAlign = "left";
  let tam = 330;
  ctx.font = fonteTitulo(tam);
  while (tam > 200 && ctx.measureText(String(total)).width > 760) ctx.font = fonteTitulo(tam -= 10);
  letraDesenhada(ctx, String(total), LADO, 520, tam, OURO);
  if (figura) ctx.drawImage(figura, W - 556, 420, 540, 636);
  ctx.fillStyle = TINTA;
  ctx.font = fonteTitulo(pelaMetade ? 56 : 76);
  ctx.fillText("pontos", LADO, 652);
  if (pelaMetade) ctx.fillText("até agora", LADO, 714);

  // selo de recorde (ou de partida que ainda não acabou): marca-texto dourado ou papel
  const frases = pelaMetade ? ["Ainda jogando", `${casasMarcadas(valores)} de ${LINHAS_JOGO.length * 4} casas`] : selo ? [selo] : [];
  if (frases.length) {
    ctx.font = fonteTitulo(46);
    const largura = Math.max(...frases.map(f => ctx.measureText(f).width)) + 60, y = pelaMetade ? 756 : 700;
    pecaDesenhada(ctx, LADO, y, largura, 32 + frases.length * 60, pelaMetade ? PAPEL : OURO, { raio: 18 });
    ctx.fillStyle = TINTA;
    frases.forEach((f, k) => ctx.fillText(f, LADO + 30, y + 62 + k * 58));
  }

  // total de cada coluna: um pedaço da folha, com o cabeçalho de feltro
  const x0 = LADO, y0 = 1062, w = W - 2 * LADO, h = 178, coluna = w / 4;
  pecaDesenhada(ctx, x0, y0, w, h, PAPEL, { dentro: () => {
    ctx.fillStyle = feltro;
    ctx.fillRect(x0 - 10, y0 - 10, w + 20, 76);
    ctx.fillStyle = TINTA;
    ctx.fillRect(x0 - 10, y0 + 62, w + 20, 7);
    ctx.fillStyle = LINHA_DO_PAPEL;
    for (let k = 1; k < 4; k++) ctx.fillRect(x0 + k * coluna - 2, y0 + 69, 4, h);
  } });
  ctx.textAlign = "center";
  ["↓", "↑", "D", "S"].forEach((rotulo, col) => {
    const meio = x0 + (col + 0.5) * coluna;
    ctx.fillStyle = PAPEL;
    if (col > 1) {
      ctx.font = fonteTitulo(44);
      ctx.fillText(rotulo, meio, y0 + 50);
    } else { // (a fonte dos títulos não tem as setas: são desenhadas, como na tabela)
      const s = col ? -1 : 1;
      ctx.save();
      ctx.translate(meio, y0 + 34);
      ctx.scale(2, 2 * s);
      ctx.beginPath();
      ctx.moveTo(0, -8); ctx.lineTo(0, 7); ctx.moveTo(-6.5, 1); ctx.lineTo(0, 7.5); ctx.lineTo(6.5, 1);
      ctx.strokeStyle = PAPEL;
      ctx.lineWidth = 3.6;
      ctx.lineCap = ctx.lineJoin = "round";
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = TINTA;
    ctx.font = fonteTitulo(68);
    ctx.fillText(String(calculados[`17-${col}`]), meio, y0 + 146);
  });
  neveEmCima(ctx, x0, y0 - 12, w, 0.4);

  // resumo
  ctx.textAlign = "left";
  ctx.fillStyle = PAPEL;
  ctx.font = fonte(900, 42);
  ctx.fillText(`Bônus em ${bonus} de 4 colunas  ·  ${yams} YAM${yams === 1 ? "" : "s"}`, LADO + 4, 1310);

  return new Promise(resolve => canvas.toBlob(resolve, "image/png"));
}

// Compartilha a imagem (WhatsApp, etc.); se o celular não deixar, baixa o arquivo.
async function compartilharImagem(blob, dataIso) {
  const nome = `yam-${diaDe(dataIso)}.png`;
  const arquivo = new File([blob], nome, { type: "image/png" });
  try {
    if (navigator.canShare && navigator.canShare({ files: [arquivo] })) {
      await navigator.share({ files: [arquivo] });
      return;
    }
  } catch (erro) {
    if (erro && erro.name === "AbortError") return; // cancelou
  }
  const url = URL.createObjectURL(arquivo);
  const link = document.createElement("a");
  link.href = url;
  link.download = nome;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function compartilharFimDeJogo() {
  if (!ultimoResultado) return;
  const r = ultimoResultado;
  const blob = await gerarImagemResultado(r.valores, r.total, r.data, r.novoRecorde ? "Novo recorde!" : "", nomeJogador);
  await compartilharImagem(blob, r.data);
}

async function compartilharPartidaAberta() {
  if (!partidaAberta) return;
  const p = partidaAberta;
  const terminou = partidaTerminada(p), terminadas = historico.filter(partidaTerminada);
  const ehRecorde = terminou && terminadas.length > 1 && p.total === Math.max(...terminadas.map(h => h.total));
  const blob = await gerarImagemResultado(p.valores, p.total, p.data, ehRecorde ? "Meu recorde!" : "", p.nome || nomeJogador, !terminou);
  await compartilharImagem(blob, p.data);
}

// Convite para novos jogadores: só o link do app.
// O link do convite abre direto em "Como jogar" (para quem nunca jogou).
const LINK_CONVITE = `${ENDERECO_APP}#bem-vindo`;

async function convidarJogadores() {
  const texto = "Vem jogar YAM com a gente! As regras e a tabela de pontos estão aqui:";
  try {
    if (navigator.share) {
      await navigator.share({ title: "YAM", text: texto, url: LINK_CONVITE });
      return;
    }
  } catch (erro) {
    if (erro && erro.name === "AbortError") return;
  }
  try {
    await navigator.clipboard.writeText(`${texto} ${LINK_CONVITE}`);
    ultimoAviso = Date.now();
    mostrarLegenda(["Link copiado", "Agora é só colar no WhatsApp."]);
  } catch {
    avisar(LINK_CONVITE, "Copie o link do app", true);
  }
}

function fecharFimDeJogo() {
  document.getElementById("fim-de-jogo").hidden = true;
}

// Quanto falta para a sala fechar (ela dura 3 dias desde que foi criada): em
// dias e, no último dia, em horas. null se já fechou (ou não se sabe).
const PRAZO_DA_SALA = 3 * 24 * 60 * 60 * 1000;
function textoDoPrazo(prazo, agora = Date.now()) {
  if (typeof prazo !== "number" || !Number.isFinite(prazo)) return null;
  const falta = prazo - agora;
  if (falta <= 0) return null;
  const hora = 60 * 60 * 1000, dia = 24 * hora;
  if (falta >= dia) { const d = Math.floor(falta / dia); return `falta${d === 1 ? "" : "m"} ${d} dia${d === 1 ? "" : "s"}`; }
  if (falta >= hora) { const h = Math.floor(falta / hora); return `falta${h === 1 ? "" : "m"} ${h} hora${h === 1 ? "" : "s"}`; }
  return "falta menos de 1 hora";
}

// Sala que expirou (passou o prazo de 3 dias e foi apagada): a partida pela
// metade fica no histórico, mas não dá mais para terminar, nem com os outros
// nem sozinho.
const PRAZO_SALA = 3 * 24 * 60 * 60 * 1000;
const AVISO_SALA_EXPIROU = codigo => [codigo ? `A sala ${codigo} expirou` : "A sala expirou",
  "A partida ficou no histórico, mas não dá mais para terminar."];

function salaExpirou(p, agora = Date.now()) {
  if (!p || partidaTerminada(p)) return false;
  if (p.salaExpirou) return true;
  if (!p.codigoSala) return false;
  const prazo = p.jeitoSala && p.jeitoSala.prazo;
  if (typeof prazo === "number" && Number.isFinite(prazo)) return prazo <= agora;
  // (de antes de a sala guardar o prazo: ela foi criada antes de a partida ir para o histórico)
  const desde = new Date(p.data).getTime();
  return Number.isFinite(desde) && agora - desde > PRAZO_SALA;
}

// A tabela de agora é de uma sala que expirou (e você não está nela)?
function tabelaExpirada(agora = Date.now()) {
  if (window.familia && familia.ativa()) return false;
  if (!partidaTemValores(state) || partidaCompleta()) return false;
  const daSala = salaDaTabela();
  if (!daSala) return false;
  const entrada = entradaDaPartidaAtual();
  if (entrada && entrada.salaExpirou) return true;
  const prazo = daSala.jeito && daSala.jeito.prazo;
  if (typeof prazo === "number" && Number.isFinite(prazo)) return prazo <= agora;
  return typeof daSala.em === "number" && agora - daSala.em > PRAZO_SALA;
}

// Tira da tela a tabela de uma sala que expirou: ela vai para o histórico
// (marcada, sem dar para terminar) e entra uma tabela nova. Devolve o código da
// sala, ou null se não era o caso.
function arquivarTabelaExpirada(forcar = false) {
  if (!forcar && !tabelaExpirada()) return null;
  const daSala = salaDaTabela();
  if (!daSala) return null;
  if (!partidaTemValores(state) || partidaCompleta()) { marcarSalaDaTabela(null); return null; }
  salvarPartidaAtual(); // (com o código da sala, para mostrar no histórico)
  const entrada = entradaDaPartidaAtual();
  if (entrada) { entrada.salaExpirou = true; salvarHistorico(); }
  comecarNovaPartida();
  return daSala.codigo;
}

// A sala não existe mais (voltarParaSala não achou): as partidas dela ficam
// marcadas e, se a tabela de agora é dela, vai para o histórico.
function marcarSalaExpirada(codigo) {
  let mudou = false;
  for (const p of historico) {
    if (p.codigoSala === codigo && !partidaTerminada(p) && !p.salaExpirou) { p.salaExpirou = true; mudou = true; }
  }
  if (mudou) salvarHistorico();
  const daTabela = salaDaTabela();
  if (daTabela && daTabela.codigo === codigo) arquivarTabelaExpirada(true);
  if (typeof atualizarInicio === "function") atualizarInicio();
}

// Ao abrir o app, ao voltar para ele e ao tentar marcar uma casa: a tabela de
// uma sala que expirou não fica na tela.
function conferirTabelaExpirada() {
  const codigo = arquivarTabelaExpirada();
  if (!codigo) return false;
  ultimoAviso = Date.now();
  mostrarLegenda(AVISO_SALA_EXPIROU(codigo));
  return true;
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && conferirTabelaExpirada()) atualizarInicio();
});

// Some com o "voltar para a sala" das partidas daquela sala (os outros já
// terminaram, ou a partida seguiu sem você): a partida fica no histórico, para
// terminar sozinho.
// Desistiu da sala (ou a sala seguiu sem quem pausou): a tabela fica sua, como
// sozinho, e a partida do histórico guarda contra quem foi (no "você contra
// cada um", conta como derrota). Sem nada marcado, não conta.
function desistiuDaSala(codigo, contra) {
  if (!partidaTemValores(state)) return;
  const daTabela = salaDaTabela();
  if (daTabela && daTabela.codigo === codigo) marcarSalaDaTabela(null);
  salvarPartidaAtual();
  const p = entradaDaPartidaAtual();
  if (!p) return;
  delete p.codigoSala;
  delete p.jeitoSala;
  if (Array.isArray(contra) && contra.length) p.salaDesistida = { codigo, contra };
  salvarHistorico();
}

function esquecerSala(codigo) {
  const daTabela = salaDaTabela();
  if (daTabela && daTabela.codigo === codigo) marcarSalaDaTabela(null);
  let mudou = false;
  for (const p of historico) {
    if (p.codigoSala === codigo) { delete p.codigoSala; delete p.jeitoSala; mudou = true; }
  }
  if (mudou) salvarHistorico();
  if (typeof atualizarInicio === "function") atualizarInicio();
}

// De que sala é a tabela de agora ({ codigo, em }): ao sair da sala ou ir para o
// histórico pela metade, a partida guarda o código para dar para voltar e terminar.
const CHAVE_SALA_DA_TABELA = "yam-sala-da-tabela";
function salaDaTabela() {
  const s = ler(CHAVE_SALA_DA_TABELA, null);
  return s && typeof s.codigo === "string" && /^\d{5}$/.test(s.codigo) ? s : null;
}
// jeito: { modo, soDados } da sala (se todos saírem, quem volta primeiro reabre do mesmo jeito)
function marcarSalaDaTabela(codigo, jeito = null) {
  try {
    if (codigo) localStorage.setItem(CHAVE_SALA_DA_TABELA, JSON.stringify({ codigo, em: Date.now(), ...(jeito ? { jeito } : {}) }));
    else localStorage.removeItem(CHAVE_SALA_DA_TABELA);
  } catch {}
}

function comecarNovaPartida() {
  desistirDoDesafio();
  marcarSalaDaTabela(null);
  state = {};
  salvar();
  limparJogadas();
  guardarPartidaSalvaId(null);
  novaVez(); // dados de uma partida não passam para a outra
  buildTable();
  fecharFimDeJogo();
}

// Confete simples de comemoração do recorde.
// As imagens compartilhadas usam a fonte do app (espera ela carregar, no máximo 1,5 s).
async function fonteCarregada() {
  try {
    await Promise.race([
      Promise.all([document.fonts.load("800 64px Nunito"), document.fonts.load("400 40px Nunito"),
        document.fonts.load('400 64px "Titan One"'), document.fonts.load("900 40px Nunito")]),
      new Promise(r => setTimeout(r, 1500))
    ]);
  } catch {}
}

// Confete caindo pela tela toda (recorde, pódio, YAM, bônus).
// Confete de papel misturado com fichas de cassino (na cor da mesa de quem
// está comemorando) e dadinhos (na cor de dados escolhida em Mais).
// No Natal: vermelho, verde e dourado, com flocos, estrelas e bolas de árvore.
const CONFETE_DE_NATAL = [
  '<svg viewBox="0 0 24 24"><path d="M12 2v20M3.3 7l17.4 10M20.7 7 3.3 17" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><path d="M9 4.5l3 2.7 3-2.7M9 19.5l3-2.7 3 2.7" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg>',
  '<svg viewBox="0 0 24 24"><path d="M12 1.5l3.2 6.7 7.3.9-5.4 5 1.4 7.2L12 17.8l-6.5 3.5 1.4-7.2-5.4-5 7.3-.9Z" fill="#f7c948" stroke="#c98a00" stroke-width=".8"/></svg>',
  '<svg viewBox="0 0 24 24"><rect x="9.5" y="1.5" width="5" height="4" rx="1" fill="#f2b53a"/><circle cx="12" cy="14" r="9" fill="#d42a35"/><path d="M7 11c.8-2.3 2.5-3.6 4.5-3.9" stroke="#fff" stroke-width="1.8" stroke-linecap="round" fill="none" opacity=".75"/></svg>',
  '<svg viewBox="0 0 24 24"><rect x="9.5" y="1.5" width="5" height="4" rx="1" fill="#f2b53a"/><circle cx="12" cy="14" r="9" fill="#1f8a4c"/><path d="M3.5 13.5h17" stroke="#f7c948" stroke-width="2.2"/></svg>'
];
// Quem pediu "Reduzir movimento" no aparelho fica sem confete e sem números girando.
const menosMovimento = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function soltarConfete(quantos = 60, mesa = mesaAtual()) {
  if (menosMovimento()) return;
  const cores = enfeitado ? ["#f2b53a", "#d42a35", "#fffdf6", "#1f8a4c", "#fffdf6"] : ["#f2b53a", "#2f8a5c", "#fffdf6", "#e8604c", "#7fcf9f"];
  const m = MESAS[mesaDoJogador("", mesa)];
  const area = document.getElementById("confete");
  // cada pedaço sai sozinho quando termina de cair: um confete novo soma ao que
  // já está caindo, em vez de apagar tudo e recomeçar lá de cima
  quantos = Math.min(quantos, Math.max(0, 160 - area.childElementCount));
  for (let i = 0; i < quantos; i++) {
    let p;
    if (i % 5 === 1) {
      p = document.createElement("span");
      p.className = "ficha ficha-caindo";
      p.style.setProperty("--cor-jogador", m.cor);
      p.style.setProperty("--listra", i % 10 === 1 ? "#f2b53a" : "#fffaf0");
    } else if (i % 8 === 3) {
      p = document.createElement("span");
      p.className = "dado-caindo";
      p.innerHTML = dadoMini(1 + Math.floor(Math.random() * 6));
    } else if (enfeitado && i % 2 === 0) {
      p = document.createElement("span");
      p.className = "natal-caindo";
      p.innerHTML = CONFETE_DE_NATAL[(i / 2) % CONFETE_DE_NATAL.length];
      p.style.setProperty("--tamanho", `${14 + Math.round(Math.random() * 10)}px`);
    } else {
      p = document.createElement("i");
      p.style.background = cores[i % cores.length];
    }
    p.style.left = Math.random() * 100 + "%";
    const atraso = Math.random() * 0.7, duracao = 1.8 + Math.random() * 1.4;
    p.style.animationDelay = atraso + "s";
    p.style.animationDuration = duracao + "s";
    p.addEventListener("animationend", () => p.remove());
    setTimeout(() => p.remove(), (atraso + duracao) * 1000 + 300); // (sem animação, sai assim mesmo)
    area.appendChild(p);
  }
}

// Chuva de confete (🎉 das reações): o primeiro 🎉 solta uma leva e começa a
// chover; cada 🎉 que chega estica a chuva, que só para um pouco depois de
// pararem de mandar (o que já está no ar termina de cair).
const CHUVA_DEPOIS_DO_ULTIMO = 1500; // ms chovendo depois do último 🎉
let chuvaDeConfeteAte = 0;
let timerChuvaDeConfete = null;

function chuvaDeConfete() {
  chuvaDeConfeteAte = Date.now() + CHUVA_DEPOIS_DO_ULTIMO;
  if (timerChuvaDeConfete) return; // já está chovendo: só estica
  soltarConfete(30);
  const pingar = () => {
    if (Date.now() >= chuvaDeConfeteAte || document.hidden) { timerChuvaDeConfete = null; return; }
    soltarConfete(7);
    timerChuvaDeConfete = setTimeout(pingar, 300);
  };
  timerChuvaDeConfete = setTimeout(pingar, 300);
}

// Vibração curta (só no Android; o iPhone não deixa sites vibrarem).
function vibrar(padrao) {
  try { if (navigator.vibrate) navigator.vibrate(padrao); } catch {}
}

// Reinicia uma animação de CSS (a mesma classe de novo).
function reanimar(el, classe) {
  el.classList.remove(classe);
  void el.offsetWidth;
  el.classList.add(classe);
}

// Depois de anotar uma casa: o número entra com um pulinho; comemora um YAM
// ou a coluna que acabou de garantir o bônus de +30.
function comemorarJogada(key, antes, depois) {
  const [linha, col] = key.split("-").map(Number);
  // o número entra na casa com um pulinho e os totais que mudaram piscam
  const casa = body.querySelector(`[data-key="${key}"]`);
  if (casa) reanimar(casa, "marcou");
  totaisQueMudaram.forEach(td => reanimar(td, "mudou"));
  totaisQueMudaram = [];
  if (!(Number(depois) > 0)) return;
  if (linha === 15) {
    festa(`YAM! +${Number(depois)}`, `Na ${NOMES_COLUNAS[col]}.`, ["YAM!", `+${Number(depois)}${enfeitado ? " · Ho ho ho!" : ""}`], [key], enfeitado ? "yamDeNatal" : "festa");
  } else if (linha <= 5) {
    const tinha = somaColuna({ ...state, [key]: antes }, col, 0, 5);
    if (tinha < META_BONUS && somaColuna(state, col, 0, 5) >= META_BONUS) {
      festa("Bônus +30 garantido!", `Na ${NOMES_COLUNAS[col]}.`, ["Bônus!", "+30 garantido"], [key, `7-${col}`]);
    }
  }
}

// Comemoração grande: um "carimbo" no meio da tela, confete e as casas brilhando.
function festa(titulo, texto, carimbo = null, casas = [], som = "festa") {
  mostrarLegenda([titulo, texto], "festa");
  soltarConfete(carimbo ? 90 : 45);
  vibrar([40, 60, 40, 60, 80]);
  tocar(som);
  if (carimbo) mostrarCarimbo(...carimbo);
  reagirNaPartida("rindo");
  for (const key of casas) {
    const td = body.querySelector(`[data-key="${key}"]`);
    if (!td) continue;
    td.classList.remove("brilhar");
    void td.offsetWidth;
    td.classList.add("brilhar");
    setTimeout(() => td.classList.remove("brilhar"), 2000);
  }
}

// Chegou a sua vez (ou ainda é, faz tempo): carimbo no meio da tela, a borda
// da tela piscando em dourado, som de campainha e vibração.
function chamarSuaVez(titulo = "Sua vez!", texto = "Toque nos dados para jogar") {
  mostrarCarimbo(titulo, texto);
  document.querySelectorAll(".alerta-vez").forEach(a => a.remove());
  const borda = document.createElement("div");
  borda.className = "alerta-vez";
  borda.setAttribute("aria-hidden", "true");
  document.body.appendChild(borda);
  setTimeout(() => borda.remove(), 2700);
  tocar("suaVez");
  vibrar([220, 100, 220, 100, 360]);
}

function mostrarCarimbo(grande, pequeno) {
  document.querySelectorAll(".carimbo").forEach(c => c.remove());
  const c = document.createElement("div");
  c.className = grande.length <= 4 ? "carimbo curto" : "carimbo"; // ("YAM!" cabe maior)
  c.setAttribute("aria-hidden", "true"); // o aviso de baixo já fala o mesmo
  const forte = document.createElement("strong");
  forte.textContent = grande;
  const sub = document.createElement("small");
  sub.textContent = pequeno;
  c.append(forte, sub);
  document.body.appendChild(c);
  setTimeout(() => c.remove(), 2000);
}

// Em que pé está a tabela: numa sala (ainda sem pódio), pela metade, terminada
// ou vazia. Decide o que o Começar outra e o Nova partida do início fazem.
function situacaoDoJogo() {
  if (window.familia && familia.ativa() && !familia.revelada()) return "sala";
  // (um desafio aberto já conta, mesmo sem nada marcado: largar ele é desistir)
  if ((partidaTemValores(state) || desafioDaTabela()) && !partidaCompleta()) return "andamento";
  return partidaTemValores(state) ? "terminada" : "vazia";
}

function atualizarBotoesDoJogo() {
  atualizarBotaoDados();
  ajustarBotoesDeBaixo();
}

// Partida acabou (tabela cheia, ou a sala já mostrou o pódio): os dados ficam
// bloqueados. Desfazer a última casa libera de novo.
function dadosBloqueados() {
  if (partidaCompleta()) return true;
  try { return !!(window.familia && familia.ativa() && familia.revelada()); } catch { return false; }
}

function atualizarBotaoDados() {
  const botao = document.querySelector(".botao-dados");
  if (!botao) return;
  const bloqueado = dadosBloqueados();
  botao.disabled = bloqueado;
  botao.setAttribute("aria-label", bloqueado ? "Dados (a partida acabou)" : "Dados");
  const janela = document.getElementById("janela-dados");
  if (bloqueado && janela && !janela.hidden) janela.hidden = true;
}

// Fileira de baixo do jogo (Desfazer e Dados): mede se o
// texto de algum botão vaza (letra maior em alguns Android).
// Vazou: aperta a fileira; vazou de novo: o Desfazer fica só com o ícone.
function ajustarBotoesDeBaixo() {
  const fileira = document.querySelector("#tela-jogo .acoes-jogo");
  if (!fileira || !fileira.offsetWidth) return;
  fileira.classList.remove("apertada", "so-icone");
  const vaza = () => [...fileira.children].some(b => b.scrollWidth > b.clientWidth + 1);
  if (vaza()) fileira.classList.add("apertada");
  if (vaza()) fileira.classList.add("so-icone");
}

// Encerra a tabela de agora (perguntando) e zera para outra partida. Devolve
// true se zerou. Na tela, vem do "Começar outra partida" do início (só aparece
// com uma partida sozinho pela metade); numa sala, pausa ou desiste antes.
async function novoJogo() {
  const temValores = partidaTemValores(state);
  const situacao = situacaoDoJogo();

  if (situacao === "sala") {
    // pausar ou desistir (como no Sair); a tabela vai para o histórico e zera
    if (!await familia.sairPerguntando({ paraOutra: true })) return false;
  } else if (situacao === "andamento") {
    if (!await confirmar("Começar outra partida?",
      desafioDaTabela() ? "O desafio fica como desistência: não dá para voltar a ele. A tabela fica zerada."
        : "Esta fica em pausa no histórico: dá para continuar depois. A tabela fica zerada.", "Começar")) return false;
  } else if (situacao === "terminada") {
    if (!await confirmar("Nova partida", "Começar uma partida nova com a tabela zerada?", "Começar")) return false;
  } else {
    return false; // tabela vazia: nada para encerrar
  }

  if (temValores) salvarPartidaAtual(); // se já estava salva, só atualiza
  comecarNovaPartida();
  return true;
}

async function comecarOutraDoInicio() {
  if (await novoJogo()) mostrarTela("tela-jogo");
}

// O botão grande do início. Com a partida terminada (fora de sala), "Nova
// partida" começa outra de verdade: a terminada já está no histórico. Senão,
// abre a tabela como está (continuar, ou a sala).
function jogarDoInicio() {
  if (situacaoDoJogo() === "terminada" && !(window.familia && familia.ativa())) {
    salvarPartidaAtual(); // se já estava salva, só atualiza
    comecarNovaPartida();
  }
  mostrarTela("tela-jogo");
}

// ---------- telas ----------

const telas = ["tela-inicio", "tela-jogo", "tela-historico", "tela-partida", "tela-estatisticas", "tela-regras", "tela-mais", "tela-ranking", "tela-amigos"];

// O último botão que teve o foco em cada tela ou janela: voltando para ela, ele
// volta para lá (veja cuidarDoFoco).
const CAMADAS = ".janela, .fim-de-jogo, .boas-vindas, section";
const focoDaCamada = new WeakMap();

// "Como jogar" abre do jogo ou do Mais; o Voltar leva de volta para lá.
let voltarDasRegrasPara = "tela-jogo";

// Os exemplos das regras: dadinhos (na cor escolhida em Mais), os que não
// contam mais apagados, e quanto vale.
function desenharExemplosDasRegras() {
  document.querySelectorAll("#tela-regras .exemplo-dados").forEach(caixa => {
    if (!caixa.childElementCount) desenharExemplo(caixa, caixa.dataset);
  });
}

// Um exemplo: { faces: "5,5,3,5,1", conta: "0,1,3", vale: "15" } (índices dos que contam).
// (rotulo: um texto no lugar do "= quanto vale", como no exemplo do desafio)
function desenharExemplo(caixa, { faces, conta, vale, rotulo }) {
  const lista = faces.split(",").map(Number);
  const contam = conta.split(",").map(Number);
  const dados = elemento("span", "exemplo-faces");
  dados.innerHTML = lista.map(f => dadoMini(f)).join("");
  dados.querySelectorAll(".dado-mini").forEach((d, i) => d.classList.toggle("nao-conta", !contam.includes(i)));
  const texto = rotulo || `= ${vale}`;
  caixa.setAttribute("role", "img");
  caixa.setAttribute("aria-label", `Exemplo: ${lista.join(", ")}${rotulo ? `, ${rotulo}` : ` = ${vale}`}`);
  caixa.append(dados, elemento("span", rotulo ? "exemplo-vale exemplo-rotulo" : "exemplo-vale", texto));
}

// ancora: o id de um bloco para abrir já nele (ex.: "regras-desafio")
function abrirRegras(ancora = null) {
  desenharExemplosDasRegras();
  const atual = telas.find(id => !document.getElementById(id).hidden);
  voltarDasRegrasPara = atual && atual !== "tela-regras" ? atual : telaPrincipal;
  mostrarTela("tela-regras");
  const caixa = document.querySelector("#tela-regras .regras");
  const alvo = typeof ancora === "string" && document.getElementById(ancora);
  caixa.scrollTop = alvo ? Math.max(0, alvo.getBoundingClientRect().top - caixa.getBoundingClientRect().top + caixa.scrollTop - 8) : 0;
}

function voltarDasRegras() {
  mostrarTela(voltarDasRegrasPara);
}

// Tela "Mais": nome, tema, como jogar, convidar e backup.
function abrirMais() {
  if (window.familia) familia.amizadesMudaram(); // (o número de pedidos de amizade)
  if (window.familia && familia.conferirEmail) familia.conferirEmail(); // (já confirmou o email?)
  mostrarUltimoBackup();
  conferirVersaoNova(); // quem abre o Mais costuma estar olhando a versão
  mostrarTela("tela-mais");
  document.querySelector("#tela-mais .mais").scrollTop = 0;
  desenharMinhaFoto();
  centralizarEscolhas();
}

// Início e jogo são as telas "principais": as outras voltam para a última delas.
let telaPrincipal = "tela-inicio";

// Quão "funda" é cada tela: indo para uma mais funda, ela entra deslizando da
// direita; voltando, da esquerda (como num aplicativo de celular). Entre telas
// do mesmo nível, só aparece.
const PROFUNDIDADE_DA_TELA = {
  "tela-inicio": 0, "tela-jogo": 0, "tela-mais": 1, "tela-historico": 1,
  "tela-ranking": 2, "tela-regras": 2, "tela-estatisticas": 2, "tela-partida": 2, "tela-amigos": 3
};

function mostrarTela(id) {
  if (id !== "tela-jogo") sairDoModoMarcar();
  if (id === "tela-inicio" || id === "tela-jogo") telaPrincipal = id;
  if (id === "tela-inicio") atualizarInicio();
  document.body.dataset.tela = id; // (o fundo: a parede no início, a mesa com borda na partida, o feltro nas outras)
  const antes = telas.find(t => !document.getElementById(t).hidden);
  telas.forEach(t => {
    const el = document.getElementById(t);
    el.hidden = t !== id;
    if (t !== id) el.classList.remove("entra", "entra-da-direita", "entra-da-esquerda"); // saiu no meio: não guarda o deslize
  });
  const nova = document.getElementById(id);
  if (antes && antes !== id) {
    const de = PROFUNDIDADE_DA_TELA[antes] ?? 0, para = PROFUNDIDADE_DA_TELA[id] ?? 0;
    nova.classList.remove("entra-da-direita", "entra-da-esquerda");
    if (para !== de) {
      void nova.offsetWidth; // recomeça a animação
      nova.classList.add(para > de ? "entra-da-direita" : "entra-da-esquerda");
    }
    if (para > de) focoDaCamada.delete(nova); // entrando (e não voltando): o foco começa do começo
  }
  window.scrollTo(0, 0);
  cuidarDaNeve(); // só cai na tela inicial e na do jogo
}

// A classe do deslize fica na tela até ela sair (mostrarTela tira). Tirar no
// fim da animação fazia o "aparecer" padrão das telas recomeçar: uma piscada.

function voltarParaPrincipal() {
  mostrarTela(telaPrincipal);
}

// ---------- tela inicial ----------

function mostrarQuantasPartidas(id, quantas) {
  const numero = document.getElementById(id);
  numero.textContent = quantas;
  numero.parentElement.querySelector("small").textContent = quantas === 1 ? "partida" : "partidas";
}

function atualizarInicio() {
  conferirTabelaExpirada();
  const nome = nomeJogador;
  cumprimentar(nome);

  // partida em andamento: continuar; senão, nova
  const casas = LINHAS_JOGO.reduce((n, l) => n + [0, 1, 2, 3].filter(c => preenchida(l, c)).length, 0);
  const noDesafio = !!desafioDaTabela();
  const emAndamento = (casas > 0 || noDesafio) && !partidaCompleta();
  document.getElementById("inicio-jogar-titulo").textContent = !emAndamento ? "Nova partida" : noDesafio ? "Continuar o desafio" : "Continuar partida";
  document.getElementById("inicio-outra").hidden = situacaoDoJogo() !== "andamento";
  document.getElementById("inicio-jogar-sub").textContent = emAndamento
    ? `${casas} de ${LINHAS_JOGO.length * 4} casas marcadas`
    : "Marque os pontos com os seus dados ou os do app";

  // numa sala: voltar para ela
  const naSala = window.familia && familia.ativa();
  const codigo = naSala && (ler("yam-familia", null) || {}).codigo;
  document.getElementById("inicio-sala-titulo").textContent = naSala ? `Voltar para a sala ${codigo || ""}`.trim() : "Jogar em sala";
  document.getElementById("inicio-sala-sub").textContent = naSala
    ? "A partida em sala continua de onde parou"
    : "Cada um no seu aparelho";

  // partida em sala que ficou pela metade
  // (a tabela de agora, se ela é de uma sala de que você saiu; senão, uma do histórico)
  const daSala = !naSala && emAndamento && salaDaTabela();
  const prazoDaSala = daSala && daSala.jeito && daSala.jeito.prazo;
  const recente = daSala && (prazoDaSala ? !!textoDoPrazo(prazoDaSala) : Date.now() - daSala.em < 3 * 24 * 60 * 60 * 1000);
  // partidas em pausa no histórico: uma, direto para ela; várias, para o histórico
  const pausadas = recente ? [] : partidasEmPausa();
  const pendente = pausadas.length === 1 && pausadas[0];
  const botaoPendente = document.getElementById("inicio-terminar");
  botaoPendente.hidden = !pausadas.length && !recente;
  if (pausadas.length > 1) {
    botaoPendente.onclick = () => abrirHistorico();
    document.getElementById("inicio-terminar-titulo").textContent = `${pausadas.length} partidas em pausa`;
    document.getElementById("inicio-terminar-sub").textContent = "Escolha no histórico qual continuar";
  } else if (recente) {
    botaoPendente.onclick = () => { mostrarTela("tela-jogo"); if (window.familia) familia.voltarParaSala(daSala.codigo); };
    document.getElementById("inicio-terminar-titulo").textContent = `Voltar para a sala ${daSala.codigo}`;
    const prazo = textoDoPrazo(prazoDaSala);
    document.getElementById("inicio-terminar-sub").textContent = prazo
      ? `Termine com os outros · ${prazo}` : "Termine a partida com os outros";
  } else if (pendente) {
    botaoPendente.onclick = () => continuarPartida(pendente.id);
    const prazo = pendente.codigoSala && textoDoPrazo(pendente.jeitoSala && pendente.jeitoSala.prazo);
    document.getElementById("inicio-terminar-titulo").textContent = prazo
      ? `Terminar a partida da sala ${pendente.codigoSala}` : `Continuar a partida de ${formatarDataCurta(pendente.data)}`;
    const comQuem = pendente.jogadoresSala ? `${textoComQuem(pendente)} · ` : "";
    document.getElementById("inicio-terminar-sub").textContent =
      `${comQuem}${casasMarcadas(pendente.valores)} de ${LINHAS_JOGO.length * 4} casas${prazo ? ` · ${prazo}` : ""}`;
  }

  // resumo das partidas terminadas
  const terminadas = historico.filter(p => partidaTerminada(p));
  document.getElementById("inicio-resumo").hidden = terminadas.length === 0;
  if (terminadas.length) {
    const totais = terminadas.map(p => calcularTotais(p.valores).geral);
    mostrarQuantasPartidas("inicio-partidas", terminadas.length);
    document.getElementById("inicio-recorde").textContent = Math.max(...totais);
    document.getElementById("inicio-media").textContent = Math.round(totais.reduce((a, b) => a + b, 0) / totais.length);
  }
}

// Colar no campo do código: aceita a mensagem inteira do convite (pega os 5 números).
document.addEventListener("paste", evento => {
  const campo = evento.target;
  if (!campo || campo.id !== "familia-codigo") return;
  const texto = (evento.clipboardData && evento.clipboardData.getData("text")) || "";
  const achado = texto.match(/\d{5}/) || [texto.replace(/\D/g, "").slice(0, 5)];
  if (!achado[0]) return;
  evento.preventDefault();
  campo.value = achado[0];
  conferirCodigoCompleto(campo);
});

// ---------- o teclado do celular ----------
// Ele cobre quase metade da tela, e o botão da janela ficava escondido atrás. Então o
// "próximo" leva ao campo que falta; o código completo (o teclado de números não tem "ok")
// já leva ao botão, e o teclado fecha; e num campo fora de formulário o "ok" fecha o
// teclado, em vez de não fazer nada.
const CAMPOS_EM_ORDEM = [
  { campos: ["familia-nome", "familia-codigo"], botao: "familia-confirmar" },
  { campos: ["recuperar-nome", "recuperar-codigo"], botao: "recuperar-confirmar" },
  { campos: ["email-campo", "email-senha"], botao: "email-confirmar" }
];
const NUMEROS_DO_CODIGO = { "familia-codigo": 5, "recuperar-codigo": 8 };
const codigoCompleto = campo => campo.value.replace(/\D/g, "").length === NUMEROS_DO_CODIGO[campo.id];

// O campo da mesma janela que ainda falta preencher (fora o de agora), ou null.
function campoQueFalta(campo, grupo) {
  return grupo.campos.filter(id => id !== campo.id).map(id => document.getElementById(id))
    .find(c => !c.closest("[hidden]") && !(NUMEROS_DO_CODIGO[c.id] ? codigoCompleto(c) : c.value.trim())) || null;
}

function conferirCodigoCompleto(campo) {
  const grupo = NUMEROS_DO_CODIGO[campo.id] && CAMPOS_EM_ORDEM.find(g => g.campos.includes(campo.id));
  if (grupo && codigoCompleto(campo)) (campoQueFalta(campo, grupo) || document.getElementById(grupo.botao)).focus();
}
document.addEventListener("input", evento => conferirCodigoCompleto(evento.target));

document.addEventListener("keydown", evento => {
  const campo = evento.target;
  if (evento.key !== "Enter" || evento.defaultPrevented || evento.isComposing || !campo.matches || !campo.matches("input")) return;
  if (["checkbox", "radio", "range", "file"].includes(campo.type)) return;
  const grupo = CAMPOS_EM_ORDEM.find(g => g.campos.includes(campo.id));
  const falta = grupo && campoQueFalta(campo, grupo);
  if (falta) { evento.preventDefault(); falta.focus(); return; }
  if (campo.form) return; // (o formulário já confirma)
  evento.preventDefault();
  if (grupo) document.getElementById(grupo.botao).focus();
  else campo.blur();
});

// ---------- continuar uma partida que ficou pela metade ----------
// A tabela volta como estava (a mesma partida do histórico, que é atualizada ao
// terminar) e, se era de uma sala que ainda está aberta, volta para a sala.
async function continuarPartida(id) {
  const p = historico.find(x => x.id === id);
  if (!p || partidaTerminada(p)) return;
  if (salaExpirou(p)) {
    ultimoAviso = Date.now();
    mostrarLegenda(AVISO_SALA_EXPIROU(p.codigoSala));
    return;
  }
  if (desafioLargado(p)) {
    ultimoAviso = Date.now();
    mostrarLegenda(["Desafio largado no meio", "Conta como desistência: não dá para voltar a ele."]);
    return;
  }
  if (p.id !== partidaSalvaId || !partidaTemValores(state)) {
    const naSala = window.familia && familia.ativa();
    if (naSala) {
      // numa sala: primeiro sai dela (pausa ou desistência); a tabela dela vai para o histórico
      if (!await familia.sairPerguntando({ paraOutra: true })) return;
    } else if (situacaoDoJogo() === "andamento" && !await confirmar("Continuar a outra partida?", desafioDaTabela()
      ? "O desafio de agora fica como desistência: não dá para voltar a ele."
      : "A tabela de agora vai para o histórico (dá para terminar depois).", "Continuar")) return;
    if (partidaTemValores(state)) salvarPartidaAtual();
    desistirDoDesafio();
    state = { ...p.valores };
    salvar();
    limparJogadas();
    guardarPartidaSalvaId(p.id);
    marcarSalaDaTabela(p.codigoSala || null, p.jeitoSala || null);
    novaVez();
    buildTable();
    fecharFimDeJogo();
  }
  mostrarTela("tela-jogo");
  if (p.codigoSala && window.familia && !familia.ativa()) familia.voltarParaSala(p.codigoSala);
}

function continuarPartidaAberta() {
  if (partidaAberta) continuarPartida(partidaAberta.id);
}

// No início: a partida em sala mais recente que ficou pela metade (de até 3 dias,
// enquanto a sala ainda existe), se não é a tabela de agora.
function partidaParaTerminar() {
  const limite = Date.now() - 3 * 24 * 60 * 60 * 1000;
  const aberta = p => (p.jeitoSala && p.jeitoSala.prazo ? !!textoDoPrazo(p.jeitoSala.prazo) : new Date(p.data).getTime() > limite);
  return historico.find(p => p.codigoSala && !partidaTerminada(p) && p.id !== partidaSalvaId && aberta(p) && !salaExpirou(p)) || null;
}

// Partidas em pausa: as que ficaram pela metade no histórico (menos a tabela de
// agora). Parada há mais de 30 dias (e sem sala aberta) é "esquecida": continua
// no histórico, mas não chama mais no início.
const PAUSA_ESQUECIDA = 30 * 24 * 60 * 60 * 1000;
const pausaEsquecida = (p, agora = Date.now()) =>
  !(p.codigoSala && p.jeitoSala && p.jeitoSala.prazo && textoDoPrazo(p.jeitoSala.prazo)) &&
  agora - new Date(p.data).getTime() > PAUSA_ESQUECIDA;

// (a de uma sala que expirou ou de um desafio largado não conta: não dá mais para terminar)
function partidasEmPausa() {
  return historico.filter(p => !partidaTerminada(p) && p.id !== partidaSalvaId && !pausaEsquecida(p) && !salaExpirou(p) && !desafioLargado(p));
}

// No histórico: tira de uma vez as partidas em pausa esquecidas.
async function limparPausasEsquecidas() {
  const velhas = historico.filter(p => !partidaTerminada(p) && p.id !== partidaSalvaId && pausaEsquecida(p));
  if (!velhas.length) return;
  const qtd = velhas.length === 1 ? "1 partida em pausa" : `${velhas.length} partidas em pausa`;
  if (!await confirmar(`Excluir ${qtd} há mais de 30 dias?`,
    "Elas não foram terminadas e saem do histórico. Não dá para desfazer.", "Excluir", true)) return;
  const ids = new Set(velhas.map(p => p.id));
  historico = historico.filter(p => !ids.has(p.id));
  // lembra que foram excluídas: somem também da nuvem e dos outros aparelhos
  try { localStorage.setItem(CHAVE_EXCLUIDAS, JSON.stringify([...new Set([...lerExcluidas(), ...[...ids].map(String)])])); } catch {}
  salvarHistorico();
  abrirHistorico();
}

// Desafiar amigos (tela inicial): a lista dos amigos, com um Desafiar em cada um.
function abrirDesafiar() {
  if (!window.familia || !familia.abrirDesafiar) {
    avisar("Para desafiar, o app precisa de internet. Confira a conexão e tente de novo.", "Sem internet");
    return;
  }
  familia.abrirDesafiar();
}

function irParaSala() {
  if (window.familia && familia.ativa()) { mostrarTela("tela-jogo"); return; }
  escolherSala();
}

// "24/11, 21:30" (deste ano) ou "24/11/2025, 21:30".
function formatarDataCurta(iso) {
  const d = new Date(iso);
  const desteAno = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleString("pt-BR", {
    day: "2-digit", month: "2-digit", ...(desteAno ? {} : { year: "numeric" }),
    hour: "2-digit", minute: "2-digit"
  });
}

function formatarData(iso) {
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit"
  });
}

// ---------- histórico ----------

function abrirHistorico() {
  mostrarUltimoBackup();
  const lista = document.getElementById("lista-historico");
  const resumo = document.getElementById("resumo-historico");
  lista.innerHTML = "";

  if (historico.length === 0) {
    resumo.hidden = true;
    const vazio = elemento("li", "item-vazio");
    vazio.appendChild(estadoVazio("Nenhuma partida ainda",
      "Quando uma partida termina, ou fica em pausa, ela aparece aqui."));
    lista.appendChild(vazio);
  } else {
    // o resumo é das terminadas, como no início e nas Estatísticas
    const totais = historico.filter(p => partidaTerminada(p)).map(p => p.total);
    const recorde = totais.length ? Math.max(...totais) : 0;
    const media = totais.length ? Math.round(totais.reduce((a, b) => a + b, 0) / totais.length) : 0;
    const maiorDiferenca = Math.max(1, ...totais.map(t => Math.abs(t - media)));

    resumo.hidden = totais.length === 0;
    mostrarQuantasPartidas("qtd-partidas", totais.length);
    document.getElementById("recorde").textContent = recorde;
    document.getElementById("media").textContent = media;

    // as em pausa vão em cima (dá para continuar qualquer uma); depois as de
    // sala que expirou e os desafios largados (não dá mais para terminar) e as terminadas
    const pelaMetade = historico.filter(p => !partidaTerminada(p));
    const grupos = [
      ["Em pausa", pelaMetade.filter(p => !salaExpirou(p) && !desafioLargado(p))],
      ["Sala expirou", pelaMetade.filter(p => salaExpirou(p))],
      ["Desafios largados", pelaMetade.filter(p => !salaExpirou(p) && desafioLargado(p))],
      ["Terminadas", historico.filter(p => partidaTerminada(p))]
    ].filter(([, lista]) => lista.length);
    const ordem = grupos.flatMap(([, lista]) => lista);
    const titulos = new Map(); // onde começa cada grupo -> título
    if (pelaMetade.length) grupos.reduce((i, [titulo, lista]) => { titulos.set(i, titulo); return i + lista.length; }, 0);
    ordem.forEach((partida, i) => {
      if (titulos.has(i)) {
        const titulo = elemento("li", "titulo-historico", titulos.get(i));
        const esquecidas = i === 0 ? pelaMetade.filter(p => p.id !== partidaSalvaId && pausaEsquecida(p)).length : 0;
        if (esquecidas) {
          const limpar = elemento("button", "link limpar-pausas", `Excluir ${esquecidas === 1 ? "a antiga" : `as ${esquecidas} antigas`}`);
          limpar.type = "button";
          limpar.addEventListener("click", limparPausasEsquecidas);
          titulo.appendChild(limpar);
        }
        lista.appendChild(titulo);
      }
      const li = document.createElement("li");
      const botao = document.createElement("button");
      botao.className = "item-historico";

      const data = document.createElement("span");
      data.textContent = formatarDataCurta(partida.data); // sem o ano, se for deste ano (cabe em celular pequeno)
      const total = document.createElement("strong");
      total.textContent = `${partida.total} pts`;

      // fichinha: dourada no recorde (com estrela), na cor da mesa nas outras;
      // em sala, com a colocação
      const terminada = partidaTerminada(partida);
      const ehRecorde = terminada && partida.total === recorde;
      const ficha = avatar("", mesaAtual(), "ficha");
      if (ehRecorde) {
        ficha.style.setProperty("--cor-jogador", "#d99a12");
        ficha.style.setProperty("--listra", "#fff3cf");
      }
      const posicao = (partida.sala && partida.sala.posicao) || (podioDoDesafio(partida) && partida.desafio.posicao);
      ficha.textContent = posicao ? `${posicao}º` : "";
      if (ehRecorde) ficha.innerHTML = icone("estrela");

      // embaixo: barrinha de quanto ficou acima ou abaixo da média, e a
      // distância até o recorde
      const sinal = n => `${n > 0 ? "+" : "−"}${Math.abs(n)}`;
      const diferenca = partida.total - media;
      const barra = elemento("span", `barra-media ${diferenca >= 0 ? "acima" : "abaixo"}`);
      const trilho = elemento("span", "trilho-media");
      const enche = elemento("span", "enche");
      enche.style.width = `${Math.round(50 * Math.min(1, Math.abs(diferenca) / maiorDiferenca))}%`;
      trilho.appendChild(enche);
      barra.append(trilho, diferenca === 0 ? "na média" : `${sinal(diferenca)} da média`);
      const doRecorde = elemento("span", ehRecorde ? "dif-recorde recorde" : "dif-recorde",
        ehRecorde ? "seu recorde" : `${sinal(partida.total - recorde)} do recorde`);
      const comparar = elemento("span", "item-comparar");
      // pela metade: no lugar da média e do recorde, quantas casas já foram
      if (!terminada) botao.classList.add("em-pausa");
      const expirou = !terminada && salaExpirou(partida);
      const largado = desafioLargado(partida);
      const prazo = !terminada && !expirou && partida.codigoSala && textoDoPrazo(partida.jeitoSala && partida.jeitoSala.prazo);
      if (terminada) comparar.append(barra, doRecorde);
      else comparar.append(elemento("span", "casas-feitas",
        `${casasMarcadas(partida.valores)} de ${LINHAS_JOGO.length * 4} casas${prazo ? ` · a sala fecha em ${prazo.replace(/^faltam? /, "")}` : ""}`));

      const esquerda = elemento("span", "item-info");
      esquerda.appendChild(data);
      if (!terminada) {
        // etiqueta: dá para continuar (o prazo da sala vai na linha de baixo),
        // ou a sala expirou e não dá mais
        const etiqueta = elemento("small", expirou || largado ? "pela-metade expirou" : "pela-metade");
        etiqueta.innerHTML = icone(expirou || largado ? "cadeado" : "ampulheta");
        etiqueta.append(expirou ? "sala expirou" : largado ? "desistiu" : partida.id === partidaSalvaId ? "na tabela agora" : "em pausa");
        esquerda.appendChild(etiqueta);
      }
      if (partida.sala) {
        const infoSala = elemento("small", partida.sala.posicao === 1 ? "sala-info venceu" : "sala-info");
        mostrarTextoDaSala(infoSala, partida.sala);
        esquerda.appendChild(infoSala);
      } else if (partida.desafio) {
        const infoDesafio = elemento("small", posicao === 1 ? "sala-info venceu" : "sala-info");
        mostrarTextoDoDesafio(infoDesafio, partida);
        esquerda.appendChild(infoDesafio);
      } else if (!terminada && (partida.jogadoresSala || partida.codigoSala)) {
        // em pausa, de uma sala: com quem era (ou, sem os nomes, o código da sala)
        const comQuem = elemento("small", "sala-info sala-com", textoComQuem(partida));
        comQuem.insertAdjacentHTML("afterbegin", icone("sala"));
        esquerda.appendChild(comQuem);
      }
      total.className = "item-total";
      botao.append(ficha, esquerda, total, comparar);
      botao.addEventListener("click", () => abrirPartida(partida.id));
      li.appendChild(botao);
      lista.appendChild(li);
    });
  }

  mostrarTela("tela-historico");
  completarNomesDasPausadas();
  // em cima, os desafios para jogar; e os resultados que faltam dos desafios jogados
  if (window.familia && familia.desenharDesafiosParaJogar) {
    familia.desenharDesafiosParaJogar();
    familia.atualizarDesafiosDoHistorico();
  }
}

// "com Gi Custodio, Isabela e Nathan" (de 4 em diante: "com Ana, Bia, Caio e mais 2");
// sem os nomes (partida pausada antes desta versão), "Sala 12345".
function textoComQuem(p) {
  const nomes = Array.isArray(p.jogadoresSala) ? p.jogadoresSala.filter(n => typeof n === "string" && n) : [];
  if (!nomes.length) return p.codigoSala ? `Sala ${p.codigoSala}` : "";
  const lista = nomes.length > 4 ? [...nomes.slice(0, 3), `mais ${nomes.length - 3}`] : nomes;
  return `com ${lista.length === 1 ? lista[0] : `${lista.slice(0, -1).join(", ")} e ${lista[lista.length - 1]}`}`;
}

// Partidas em pausa guardadas antes de o app anotar com quem eram: busca os
// nomes na sala (se ela ainda existe), uma vez por sala, e mostra.
const salasJaProcuradas = new Set();
function completarNomesDasPausadas() {
  if (!window.familia || !familia.lerNomesDaSala) return;
  const faltam = historico.filter(p => !partidaTerminada(p) && p.codigoSala && !p.jogadoresSala && !salasJaProcuradas.has(p.codigoSala));
  if (!faltam.length) return;
  const codigos = [...new Set(faltam.map(p => p.codigoSala))];
  codigos.forEach(c => salasJaProcuradas.add(c));
  Promise.all(codigos.map(c => familia.lerNomesDaSala(c).then(nomes => [c, nomes]).catch(() => [c, null]))).then(achados => {
    let mudou = false;
    for (const [codigo, nomes] of achados) {
      if (!nomes || !nomes.length) continue;
      for (const p of historico) {
        if (p.codigoSala === codigo && !partidaTerminada(p) && !p.jogadoresSala) { p.jogadoresSala = nomes; mudou = true; }
      }
    }
    if (!mudou) return;
    salvarHistorico();
    try {
      if (!document.getElementById("tela-historico").hidden) abrirHistorico();
      atualizarInicio();
    } catch {}
  });
}

// A tela da partida mostra uma partida do histórico ou, no pódio, a tabela
// de outro jogador da sala (sem compartilhar/excluir; "Voltar" volta ao pódio).
let voltarPara = null;

function voltarDaPartida() {
  if (voltarPara) {
    const voltar = voltarPara;
    voltarPara = null;
    voltar();
  } else {
    abrirHistorico();
  }
}

let voltasDaTabelaAberta = 0; // a tela de antes, o pódio e a tabela

function abrirTabelaJogador(nome, valores, total, aoVoltar) {
  voltasDaTabelaAberta = voltasAteOInicio() + 2;
  voltarPara = aoVoltar;
  partidaAberta = null;
  document.getElementById("titulo-partida").textContent = `Tabela de ${nome}`;
  const info = document.getElementById("sala-partida");
  info.textContent = `${total} pontos`;
  info.hidden = false;
  document.getElementById("acoes-partida").hidden = true;
  document.getElementById("continuar-partida").hidden = true; // (tabela de outra pessoa)
  document.getElementById("prazo-partida").hidden = true;
  const tbody = document.getElementById("tableBody-partida");
  montarTabela(tbody, valores, false);
  atualizarTotais(tbody, document.getElementById("total-geral-partida"), valores);
  mostrarTela("tela-partida");
}

function abrirPartida(id) {
  partidaAberta = historico.find(p => p.id === id);
  if (!partidaAberta) return;
  voltarPara = null;
  document.getElementById("acoes-partida").hidden = false;

  document.getElementById("titulo-partida").textContent = formatarDataCurta(partidaAberta.data);
  const infoSala = document.getElementById("sala-partida");
  if (!partidaAberta.sala && partidaAberta.desafio) mostrarTextoDoDesafio(infoSala, partidaAberta);
  else mostrarTextoDaSala(infoSala, partidaAberta.sala);
  infoSala.hidden = !partidaAberta.sala && !partidaAberta.desafio;
  document.getElementById("ver-podio-partida").hidden = !podioDaPartida(partidaAberta);
  // só partida que ficou pela metade sai do histórico; terminada fica (recorde, ranking, estatísticas)
  document.getElementById("excluir-partida").hidden = partidaTerminada(partidaAberta);
  // pela metade: dá para continuar (e voltar para a sala, se era de uma),
  // menos se a sala expirou
  const expirou = salaExpirou(partidaAberta);
  document.getElementById("continuar-partida").hidden = partidaTerminada(partidaAberta) || expirou || desafioLargado(partidaAberta);
  const prazo = !partidaTerminada(partidaAberta) && !expirou && partidaAberta.codigoSala &&
    textoDoPrazo(partidaAberta.jeitoSala && partidaAberta.jeitoSala.prazo);
  const avisoPrazo = document.getElementById("prazo-partida");
  avisoPrazo.hidden = !prazo && !expirou;
  avisoPrazo.classList.toggle("expirou", expirou);
  if (expirou) avisoPrazo.textContent = `${partidaAberta.codigoSala ? `A sala ${partidaAberta.codigoSala}` : "A sala"} expirou · não dá mais para terminar`;
  else if (prazo) avisoPrazo.textContent = `Sala ${partidaAberta.codigoSala} · ${prazo} para terminar com os outros`;
  const tbody = document.getElementById("tableBody-partida");
  montarTabela(tbody, partidaAberta.valores, false);
  atualizarTotais(tbody, document.getElementById("total-geral-partida"), partidaAberta.valores);

  mostrarTela("tela-partida");
}

async function excluirPartida() {
  if (!partidaAberta || partidaTerminada(partidaAberta)) return; // terminada não sai
  const { id } = partidaAberta;
  // a que está na tabela agora sai de lá também (senão, voltaria ao histórico ao
  // terminar); a de uma sala, os outros estão esperando: primeiro, sair da sala
  const naTabela = id === partidaSalvaId;
  if (naTabela && window.familia && familia.ativa()) {
    avisar("Ela está sendo jogada na sala. Para excluir, saia da sala antes.", "Partida em andamento");
    return;
  }
  if (!await confirmar("Excluir partida?", `Ela não foi terminada e sai do histórico${naTabela ? " e da tabela" : ""}.` +
    `${naTabela && desafioDaTabela() ? " O desafio fica como desistência." : ""} Não dá para desfazer.`, "Excluir", true)) return;

  historico = historico.filter(p => p.id !== id);
  // lembra que foi excluída: some também da nuvem e dos outros aparelhos
  try { localStorage.setItem(CHAVE_EXCLUIDAS, JSON.stringify([...new Set([...lerExcluidas(), String(id)])])); } catch {}
  salvarHistorico();
  if (naTabela) comecarNovaPartida();
  partidaAberta = null;
  abrirHistorico();
}

// ---------- estatísticas ----------

// Nome da casa em textos (mensagens e estatísticas): a sigla da tabela sem o
// número de pontos na frente ("50 YAM" -> "YAM", "40 S+" -> "S+") e sem o X
// ("X MIN" -> "MIN"; o X só aparece na tabela). O primeiro bloco fica como na
// tabela ("2 / 1", "4 / 2"...).
function siglaDaCasa(linha) {
  return linha <= 5 ? rows[linha] : rows[linha].replace(/^(\d+|X)\s+/, "");
}

const partidaEstaCompleta = valores =>
  LINHAS_JOGO.every(l => [0, 1, 2, 3].every(col => (valores[`${l}-${col}`] ?? "") !== ""));

function elemento(tag, classe, texto) {
  const el = document.createElement(tag);
  if (classe) el.className = classe;
  if (texto !== undefined) el.textContent = texto;
  return el;
}

// Tela vazia (Histórico, Estatísticas): o personagem dormindo, título, texto e um atalho para jogar.
function estadoVazio(titulo, texto) {
  const caixa = elemento("div", "estado-vazio");
  caixa.innerHTML = document.querySelector(".logo-dado").outerHTML;
  mudarCara(caixa, "dorme");
  caixa.appendChild(elemento("h3", "", titulo));
  caixa.appendChild(elemento("p", "", texto));
  const botao = elemento("button", "principal", "Começar a jogar");
  botao.onclick = () => mostrarTela("tela-jogo");
  caixa.appendChild(botao);
  return caixa;
}

function bloco(titulo, subtitulo) {
  const b = elemento("div", "bloco");
  b.appendChild(elemento("h2", "", titulo));
  if (subtitulo) b.appendChild(elemento("p", "subtitulo", subtitulo));
  return b;
}

// Abre do início ou do Histórico; o Voltar leva de volta para lá.
let voltarDasEstatisticasPara = "tela-historico";

function voltarDasEstatisticas() {
  if (voltarDasEstatisticasPara === "tela-historico") abrirHistorico(); // (pode ter chegado partida enquanto isso)
  else mostrarTela(voltarDasEstatisticasPara);
}

function abrirEstatisticas() {
  const atual = telas.find(id => !document.getElementById(id).hidden);
  if (atual && atual !== "tela-estatisticas") voltarDasEstatisticasPara = atual; // (já aberta, só se redesenha)
  const area = document.getElementById("estatisticas");
  area.innerHTML = "";
  if (window.familia && familia.atualizarDesafiosDoHistorico) familia.atualizarDesafiosDoHistorico(); // ("você contra cada um")

  if (historico.length === 0) {
    area.appendChild(estadoVazio("Sem estatísticas ainda", "Termine uma partida para ver médias, recordes e destaques."));
    mostrarTela("tela-estatisticas");
    return;
  }

  // só partidas completas: as abandonadas no meio distorcem totais e médias
  const cronologico = [...historico].sort((a, b) => a.data.localeCompare(b.data));
  const completas = cronologico.filter(p => partidaEstaCompleta(p.valores));
  const fora = cronologico.length - completas.length;
  const aviso = fora === 0 ? "" :
    `Considerando ${completas.length === 1 ? "a única partida completa" : `as ${completas.length} partidas completas`} (${fora} incompleta${fora === 1 ? "" : "s"} não entra${fora === 1 ? "" : "m"}).`;

  if (completas.length === 0) {
    area.appendChild(estadoVazio("Falta uma partida completa",
      "As estatísticas usam só partidas terminadas. Termine uma para ver médias, recordes e destaques."));
    mostrarTela("tela-estatisticas");
    return;
  }

  const totais = completas.map(p => p.total);
  const media = Math.round(totais.reduce((a, b) => a + b, 0) / totais.length);

  // números principais
  const numeros = elemento("div", "numeros-estat");
  [[totais.length === 1 ? "partida" : "partidas", totais.length], ["média", media], ["recorde", Math.max(...totais)], ["menor", Math.min(...totais)]]
    .forEach(([rotulo, valor]) => {
      const tile = elemento("div", "tile");
      tile.appendChild(elemento("span", "", String(valor)));
      tile.appendChild(elemento("small", "", rotulo));
      numeros.appendChild(tile);
    });
  area.appendChild(numeros);
  if (aviso) area.appendChild(elemento("p", "aviso-estat", aviso));

  // evolução
  const evolucao = bloco("Evolução dos pontos", "Total de cada partida, da mais antiga à mais recente. Toque no gráfico para ver cada uma.");
  if (completas.length < 2) {
    evolucao.appendChild(elemento("p", "vazio", "Jogue mais uma partida para ver a evolução."));
  } else {
    evolucao.appendChild(graficoEvolucao(completas));
  }
  area.appendChild(evolucao);

  // o resto vai numa folha só, com as partes separadas por linhas
  const folha = elemento("div", "folha");
  area.appendChild(folha);

  // média por coluna
  const porColuna = bloco("Média por coluna");
  const mediasCol = [0, 1, 2, 3].map(col =>
    Math.round(completas.reduce((s, p) => s + calcularTotais(p.valores).calculados[`17-${col}`], 0) / completas.length));
  porColuna.appendChild(barras(["↓ Descida", "↑ Subida", "D Desordem", "S Seco"], mediasCol));
  folha.appendChild(porColuna);

  // destaques
  const destaques = bloco("Destaques");
  const lista = elemento("ul", "destaques");
  const colunasTotal = completas.length * 4;
  const comBonus = completas.reduce((s, p) => {
    const c = calcularTotais(p.valores).calculados;
    return s + [0, 1, 2, 3].filter(col => c[`7-${col}`] > 0).length;
  }, 0);
  const yams = completas.reduce((s, p) => s + [0, 1, 2, 3].filter(col => Number(p.valores[`15-${col}`]) > 0).length, 0);
  const partidasComYam = completas.filter(p => [0, 1, 2, 3].some(col => Number(p.valores[`15-${col}`]) > 0)).length;
  const pct = (a, b) => Math.round((100 * a) / b);

  const itens = [];
  const emSala = completas.filter(p => p.sala);
  if (emSala.length) {
    const vitorias = emSala.filter(p => p.sala.posicao === 1).length;
    const podios = emSala.filter(p => p.sala.posicao <= 3).length;
    itens.push(["trofeu", `${vitorias} vitória${vitorias === 1 ? "" : "s"} em sala`,
      `em ${emSala.length} partida${emSala.length === 1 ? "" : "s"} em sala · ${podios} pódio${podios === 1 ? "" : "s"}`]);
  }
  itens.push(
    ["alvo", `Bônus em ${pct(comBonus, colunasTotal)}% das colunas`, `${comBonus} de ${colunasTotal}`],
    ["dado", `${yams} YAM${yams === 1 ? " feito" : "s feitos"}`, `em ${partidasComYam} de ${completas.length} partida${completas.length === 1 ? "" : "s"}`],
  );

  // jogadas mais riscadas
  const riscos = LINHAS_JOGO.map(l => ({
    linha: l,
    vezes: completas.reduce((s, p) => s + [0, 1, 2, 3].filter(col => Number(p.valores[`${l}-${col}`]) === 0).length, 0)
  })).sort((a, b) => b.vezes - a.vezes).filter(r => r.vezes > 0).slice(0, 3);
  if (riscos.length) {
    itens.push(["riscar", "Mais riscadas", riscos.map(r => `${siglaDaCasa(r.linha)} (${pct(r.vezes, colunasTotal)}%)`).join(" · ")]);
  }

  itens.forEach(([nomeIcone, titulo, detalhe]) => {
    const li = elemento("li");
    const simbolo = elemento("span", "destaque-icone");
    simbolo.innerHTML = icone(nomeIcone);
    li.appendChild(simbolo);
    const texto = elemento("div");
    texto.appendChild(elemento("strong", "", titulo));
    texto.appendChild(elemento("small", "", detalhe));
    li.appendChild(texto);
    lista.appendChild(li);
  });
  destaques.appendChild(lista);
  folha.appendChild(destaques);

  folha.appendChild(blocoPorCasa(completas));
  folha.appendChild(blocoConquistas(historico));

  const contra = blocoConfrontos(historico);
  if (contra) folha.appendChild(contra);

  mostrarTela("tela-estatisticas");
}

// ---------- média por casa ----------
// Para cada casa da tabela: a média de pontos (contando as riscadas como 0) e
// em quantas das colunas ela foi riscada.
function blocoPorCasa(completas) {
  const b = bloco("Média por casa", "Nas 4 colunas de cada partida. Riscada conta como 0.");
  const tabela = elemento("table", "tabela-casas");
  const cabeca = elemento("tr");
  ["Casa", "Média", "Riscou"].forEach(t => cabeca.appendChild(elemento("th", "", t)));
  tabela.appendChild(elemento("thead")).appendChild(cabeca);
  const corpo = elemento("tbody");
  const vezes = completas.length * 4;
  const linhas = LINHAS_JOGO.map(l => {
    let soma = 0, riscou = 0;
    for (const p of completas) for (const c of [0, 1, 2, 3]) {
      const v = Number(p.valores[`${l}-${c}`]) || 0;
      soma += v;
      if (v === 0) riscou++;
    }
    return { l, media: soma / vezes, riscou: Math.round((100 * riscou) / vezes) };
  });
  const maisRiscada = Math.max(...linhas.map(x => x.riscou));
  for (const x of linhas) {
    const tr = elemento("tr");
    tr.appendChild(elemento("td", "", siglaDaCasa(x.l)));
    tr.appendChild(elemento("td", "", x.media.toFixed(1).replace(".", ",")));
    tr.appendChild(elemento("td", x.riscou && x.riscou === maisRiscada ? "mais-riscada" : "", `${x.riscou}%`));
    corpo.appendChild(tr);
  }
  tabela.appendChild(corpo);
  b.appendChild(tabela);
  return b;
}

// ---------- conquistas ----------
// Calculadas do histórico deste aparelho (as partidas completas). Cada uma:
// [ícone, título, como ganha, quanto já tem, meta].
function listaDeConquistas(partidas) {
  const completas = partidas.filter(p => partidaEstaCompleta(p.valores));
  const n = completas.length;
  const yamsNa = p => [0, 1, 2, 3].filter(c => Number(p.valores[`15-${c}`]) > 0).length;
  const bonusNa = p => { const c = calcularTotais(p.valores).calculados; return [0, 1, 2, 3].filter(col => c[`7-${col}`] > 0).length; };
  const maior = f => (n ? Math.max(...completas.map(f)) : 0);
  const yams = completas.reduce((s, p) => s + yamsNa(p), 0);
  const recorde = maior(p => p.total || 0);
  const vitorias = completas.filter(p => p.sala && p.sala.posicao === 1).length;
  const pessoas = confrontos(partidas).length;
  // (sem riscar nenhuma das 52 casas é praticamente impossível; jogando pela dica, o normal é riscar umas 20)
  const riscadasNa = p => LINHAS_JOGO.reduce((s, l) => s + [0, 1, 2, 3].filter(c => Number(p.valores[`${l}-${c}`]) === 0).length, 0);
  const poucoRisco = completas.some(p => riscadasNa(p) <= 12) ? 1 : 0;
  // terminou uma partida no dia 24 ou 25 de dezembro (de qualquer ano); quem não
  // tem só a vê na época, quando dá para ganhar
  const noNatal = completas.filter(p => { const d = new Date(dataDaPartida(p)); return d.getMonth() === 11 && (d.getDate() === 24 || d.getDate() === 25); }).length;
  return [
    ...(noNatal || naEpocaDeNatal ? [["presente", "Partida de Natal", "Termine uma partida no dia 24 ou 25 de dezembro", noNatal, 1]] : []),
    ["dado", "Primeira partida", "Termine uma partida", n, 1],
    ["dado", "Viciado em dados", "Termine 10 partidas", n, 10],
    ["dado", "Veterano", "Termine 50 partidas", n, 50],
    ["dado", "Lenda do YAM", "Termine 100 partidas", n, 100],
    ["estrela", "Primeiro YAM", "Faça um YAM", yams, 1],
    ["estrela", "Chuva de YAM", "Faça 25 YAMs", yams, 25],
    ["estrela", "YAM em tudo", "YAM nas 4 colunas da mesma partida", maior(yamsNa), 4],
    ["alvo", "Bônus garantido", "Ganhe o bônus de uma coluna", maior(bonusNa), 1],
    ["alvo", "Bônus completo", "Bônus nas 4 colunas da mesma partida", maior(bonusNa), 4],
    ["alvo", "Pouco risco", "Termine uma partida riscando no máximo 12 casas", poucoRisco, 1],
    ["grafico", "700 pontos", "Faça 700 pontos numa partida", recorde, 700],
    ["grafico", "900 pontos", "Faça 900 pontos numa partida", recorde, 900],
    ["grafico", "1.100 pontos", "Faça 1.100 pontos numa partida", recorde, 1100],
    ["trofeu", "Primeira vitória", "Ganhe uma partida em sala", vitorias, 1],
    ["trofeu", "Campeão", "Ganhe 10 partidas em sala", vitorias, 10],
    ["sala", "Turma grande", "Jogue com 5 pessoas diferentes, em sala ou em desafio", pessoas, 5]
  ].map(([icone, titulo, como, tem, meta]) => ({ icone, titulo, como, tem: Math.min(tem, meta), meta, feita: tem >= meta }));
}

function blocoConquistas(partidas) {
  const lista = listaDeConquistas(partidas);
  const feitas = lista.filter(c => c.feita).length;
  const b = bloco("Conquistas", `${feitas} de ${lista.length}`);
  const ul = elemento("ul", "conquistas");
  // as que faltam: primeiro as mais perto de sair
  const ordem = [...lista].sort((a, c) => (c.feita - a.feita) || (c.tem / c.meta - a.tem / a.meta));
  for (const c of ordem) {
    const li = elemento("li", c.feita ? "feita" : "");
    const simbolo = elemento("span", "conquista-icone");
    simbolo.innerHTML = icone(c.icone);
    const texto = elemento("div");
    texto.appendChild(elemento("strong", "", c.titulo));
    texto.appendChild(elemento("small", "", c.feita || c.meta === 1 ? c.como : `${c.como} · ${c.tem.toLocaleString("pt-BR")}/${c.meta.toLocaleString("pt-BR")}`));
    li.append(simbolo, texto);
    li.setAttribute("aria-label", `${c.titulo}: ${c.feita ? "conquistada" : `falta, ${c.tem} de ${c.meta}`}`);
    ul.appendChild(li);
  }
  b.appendChild(ul);
  return b;
}

// Gráfico de linha (uma série) em SVG, com o recorde marcado. Tocar (ou passar o
// dedo) em qualquer lugar dele mostra a partida mais perto dali. Com muitas
// partidas, as bolinhas se amontoavam: aí fica só a linha.
const BOLINHAS_NO_GRAFICO = 30;
function graficoEvolucao(partidas) {
  const NS = "http://www.w3.org/2000/svg";
  const W = 340, H = 190, M = { cima: 22, baixo: 22, esq: 38, dir: 14 };
  const totais = partidas.map(p => p.total);
  let min = Math.min(...totais), max = Math.max(...totais);
  if (min === max) { min -= 10; max += 10; }
  const folga = (max - min) * 0.1;
  min = Math.max(0, Math.floor((min - folga) / 10) * 10);
  max = Math.ceil((max + folga) / 10) * 10;

  const x = i => M.esq + (i * (W - M.esq - M.dir)) / (partidas.length - 1);
  const y = v => M.cima + ((max - v) * (H - M.cima - M.baixo)) / (max - min);

  const caixa = elemento("div", "grafico");
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `Evolução dos pontos em ${partidas.length} partidas: de ${Math.min(...totais)} a ${Math.max(...totais)}`);
  const muitas = partidas.length > BOLINHAS_NO_GRAFICO;
  svg.classList.toggle("muitas", muitas);
  const novo = (tag, attrs) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.appendChild(el);
    return el;
  };

  // grade: 3 linhas com os valores
  for (let i = 0; i <= 2; i++) {
    const v = Math.round(min + ((max - min) * i) / 2);
    novo("line", { x1: M.esq, x2: W - M.dir, y1: y(v), y2: y(v), class: "grade" });
    const t = novo("text", { x: M.esq - 6, y: y(v) + 4, class: "eixo", "text-anchor": "end" });
    t.textContent = v;
  }

  // área suave + linha
  const pontos = partidas.map((p, i) => `${x(i)},${y(p.total)}`);
  novo("polygon", { points: `${M.esq},${y(min)} ${pontos.join(" ")} ${x(partidas.length - 1)},${y(min)}`, class: "area" });
  novo("polyline", { points: pontos.join(" "), class: "linha" });

  // a média: linha tracejada dourada (o número fica embaixo: em cima da linha, não dava para ler)
  const media = Math.round(totais.reduce((a, b) => a + b, 0) / totais.length);
  novo("line", { x1: M.esq, x2: W - M.dir, y1: y(media), y2: y(media), class: "media" });

  // pontos; o recorde vira uma ficha dourada
  const recorde = Math.max(...totais);
  const iRecorde = totais.lastIndexOf(recorde);
  if (!muitas) partidas.forEach((p, i) => {
    if (i !== iRecorde) novo("circle", { cx: x(i), cy: y(p.total), r: 4, class: "ponto" });
  });
  const ficha = document.createElementNS(NS, "g");
  ficha.setAttribute("class", "ficha-recorde");
  ficha.setAttribute("transform", `translate(${x(iRecorde)} ${y(recorde)})`);
  ficha.innerHTML = '<circle r="9" class="ficha-corpo"/><circle r="7.5" class="ficha-listras"/><circle r="4.5" class="ficha-anel"/>';
  svg.appendChild(ficha);
  // o nome fica em cima da ficha; perto da beirada, encosta nela por dentro (senão sai cortado)
  const xRecorde = x(iRecorde), lado = xRecorde > W - 54 ? "end" : xRecorde < M.esq + 50 ? "start" : "middle";
  const rotulo = novo("text", {
    x: lado === "end" ? W - 3 : lado === "start" ? M.esq + 3 : xRecorde, y: y(recorde) - 13,
    class: "rotulo-recorde", "text-anchor": lado
  });
  rotulo.textContent = `Recorde ${recorde}`;

  // a partida mais perto do dedo (ou do mouse): marcada na linha, com a dica em cima
  const mira = novo("line", { y1: M.cima - 6, y2: H - M.baixo, class: "mira" });
  const escolhida = novo("circle", { r: 5.5, class: "ponto" });
  const desenho = elemento("div", "grafico-desenho"), dica = elemento("div", "dica-grafico");
  const mostrar = i => {
    const nenhuma = i === null;
    for (const el of [mira, escolhida]) el.style.display = nenhuma ? "none" : "";
    dica.hidden = nenhuma;
    if (nenhuma) return;
    const p = partidas[i];
    mira.setAttribute("x1", x(i));
    mira.setAttribute("x2", x(i));
    escolhida.setAttribute("cx", x(i));
    escolhida.setAttribute("cy", y(p.total));
    dica.textContent = `${new Date(p.data).toLocaleDateString("pt-BR")} · ${p.total} pts`;
    const largura = desenho.clientWidth, meia = dica.offsetWidth / 2; // (sem sair pelos lados)
    dica.style.left = `${Math.min(Math.max((largura * x(i)) / W, meia), largura - meia)}px`;
    dica.style.top = `${(100 * y(p.total)) / H}%`;
  };
  const maisPerto = evento => {
    const area = svg.getBoundingClientRect();
    const i = Math.round((((evento.clientX - area.left) * W) / area.width - M.esq) / (x(1) - x(0)));
    mostrar(Math.min(Math.max(i, 0), partidas.length - 1));
  };
  svg.addEventListener("pointerdown", maisPerto);
  svg.addEventListener("pointermove", maisPerto);
  svg.addEventListener("pointerleave", evento => { if (evento.pointerType === "mouse") mostrar(null); });
  mostrar(null);

  desenho.append(svg, dica);
  caixa.append(desenho, elemento("p", "legenda-media", `média ${media}`));
  return caixa;
}

// Barras horizontais simples, com o valor no fim de cada uma.
function barras(rotulos, valores) {
  const maior = Math.max(...valores, 1);
  const lista = elemento("div", "barras");
  rotulos.forEach((rotulo, i) => {
    const linha = elemento("div", "barra-linha");
    linha.appendChild(elemento("span", "barra-rotulo", rotulo));
    const trilho = elemento("div", "barra-trilho");
    const barra = elemento("div", "barra-cheia");
    barra.style.width = `${(100 * valores[i]) / maior}%`;
    trilho.appendChild(barra);
    linha.appendChild(trilho);
    linha.appendChild(elemento("span", "barra-valor", String(valores[i])));
    lista.appendChild(linha);
  });
  return lista;
}

// ---------- desfazer ----------

const CHAVE_JOGADAS = "yam-jogadas";
const MAX_JOGADAS = 30;
let jogadas = ler(CHAVE_JOGADAS, []);  // [{ key, antes, dados? }], a última no fim

// Guarda o que a casa tinha antes da mudança. `depois` evita registrar
// quando nada mudou (ex.: tocou e saiu sem alterar). comDados: marcou com os
// dados do app (aí o Desfazer só volta a jogada desta vez).
function registrarJogada(key, antes, depois = "", comDados = false) {
  if ((antes ?? "") === (depois ?? "")) return;
  dadosParaNovaVez = true; // anotou na tabela: os dados começam uma vez nova
  guardarMesa();
  atualizarBotaoDesfazer();
  jogadas.push(comDados ? { key, antes: antes ?? "", dados: true } : { key, antes: antes ?? "" });
  if (jogadas.length > MAX_JOGADAS) jogadas.shift();
  guardarNoAparelho(CHAVE_JOGADAS, jogadas);
  atualizarBotaoDesfazer();
}

function limparJogadas() {
  jogadas = [];
  localStorage.removeItem(CHAVE_JOGADAS);
  atualizarBotaoDesfazer();
}

function atualizarBotaoDesfazer() {
  let bloqueado = false;
  try { bloqueado = !podeDesfazerNaSala() || desfazerVoltariaUmaVez(); } catch {} // no começo do app a sala ainda não carregou
  document.getElementById("botao-desfazer").disabled = jogadas.length === 0 || bloqueado;
}

// Com os dados do app (também jogando sozinho): só dá para desfazer a jogada
// desta vez, antes de rolar de novo. Desfazendo mais, a casa de uma vez que já
// passou ficaria vazia e daria para jogá-la de novo, com dados novos.
function desfazerVoltariaUmaVez() {
  const ultima = jogadas[jogadas.length - 1];
  return !!ultima && ultima.dados === true && !dadosParaNovaVez;
}

const NOMES_COLUNAS = ["descida (↓)", "subida (↑)", "coluna D", "coluna S"];

function desfazer() {
  if (partidaFechada()) {
    ultimoAviso = Date.now();
    mostrarLegenda(AVISO_PARTIDA_FECHADA);
    return;
  }
  if (!podeDesfazerNaSala()) {
    ultimoAviso = Date.now();
    mostrarLegenda(["Não dá para desfazer", desafioDaTabela()
      ? "No desafio, só dá para desfazer a última jogada, antes de rolar os dados de novo."
      : tabelaDeSalaFora() || (familia.podeDesfazer() && !dadosParaNovaVez)
      ? "Na sala, só dá para desfazer a última jogada, antes de rolar os dados de novo."
      : "A vez já passou para o próximo jogador."]);
    return;
  }
  if (desfazerVoltariaUmaVez()) {
    ultimoAviso = Date.now();
    mostrarLegenda(["Não dá para desfazer",
      "Com os dados do app, só dá para desfazer a jogada desta vez, antes de rolar os dados de novo."]);
    return;
  }
  const jogada = jogadas.pop();
  if (!jogada) return;
  guardarNoAparelho(CHAVE_JOGADAS, jogadas);
  if (dadosParaNovaVez) {
    dadosParaNovaVez = false; // os dados daquela vez voltam (não dá para rolar de novo)
    guardarMesa();
  }

  const desfeito = state[jogada.key] ?? "";
  if (jogada.antes === "") delete state[jogada.key];
  else state[jogada.key] = jogada.antes;
  salvar();
  buildTable();
  avisarSala();
  atualizarBotaoDesfazer();

  // se a partida já tinha sido salva ao terminar, mantém o histórico em dia
  if (entradaDaPartidaAtual() && partidaCompleta()) salvarPartidaAtual();

  const [linha, col] = jogada.key.split("-").map(Number);
  const de = exibir(desfeito) || "vazia";
  const para = exibir(jogada.antes) || "vazia";
  ultimoAviso = Date.now();
  mostrarLegenda(["Desfeito", `${siglaDaCasa(linha)} na ${NOMES_COLUNAS[col]}: ${de} → ${para}.`]);
  piscarCasa(jogada.key);
}

// ---------- nome do jogador ----------

const CHAVE_NOME = "yam-nome";
const TAMANHO_MAX_NOME = 20;
let nomeJogador = ler(CHAVE_NOME, "");

function mostrarNome() {
  const botao = document.getElementById("botao-nome");
  rotular(botao, "pessoa", nomeJogador || "Seu nome");
  botao.classList.toggle("sem-nome", !nomeJogador);
}

// Abre a janelinha para digitar o nome.
function editarNome() {
  if (window.familia && familia.ativa()) {
    avisar("Para trocar o nome, saia da sala primeiro.", "Você está numa sala");
    return;
  }
  const campo = document.getElementById("campo-nome");
  campo.value = nomeJogador;
  document.getElementById("nome-erro").textContent = "";
  document.getElementById("nome-explica").textContent = lerUsuario()
    ? "É o seu nome de usuário (único). Trocar libera o nome antigo; o código continua o mesmo."
    : "Use seu nome de verdade (ou o apelido que a família e os amigos conhecem): assim todo mundo sabe quem é quem no pódio.";
  document.getElementById("janela-nome").hidden = false;
  campo.focus();
  campo.select();
}

// Usado pela partida em família ao entrar com um nome.
function definirNome(nome) {
  nomeJogador = nome;
  guardarNoAparelho(CHAVE_NOME, nomeJogador);
  mostrarNome();
}

// Amigos e Desafiar precisam do nome de usuário: a pessoa escolhe na hora e volta
// para onde estava.
let depoisDoNome = null;
function criarNomeDeUsuario(depois) {
  editarNome();
  depoisDoNome = depois;
}

function fecharJanelaNome() {
  document.getElementById("janela-nome").hidden = true;
  depoisDoNome = null;
}

async function salvarNome(evento) {
  evento.preventDefault();
  const digitado = document.getElementById("campo-nome").value.trim().replace(/\s+/g, " ").slice(0, TAMANHO_MAX_NOME);
  const erro = document.getElementById("nome-erro");

  // com nome de usuário: trocar o nome troca o registro (precisa de internet)
  if (lerUsuario()) {
    if (!digitado) { erro.textContent = "Digite o novo nome."; return; }
    if (digitado === lerUsuario().nome) { fecharJanelaNome(); return; }
    if (!window.familia) { erro.textContent = "Precisa de internet para trocar o nome de usuário."; return; }
    erro.textContent = "Trocando o nome…";
    try {
      await familia.trocarNome(digitado);
      fecharJanelaNome();
      ultimoAviso = Date.now();
      mostrarLegenda(["Nome trocado", `Agora seu nome de usuário é ${digitado}. O código de recuperação continua o mesmo.`]);
    } catch (e) {
      erro.textContent = e.message;
    }
    return;
  }

  nomeJogador = digitado;
  if (nomeJogador) guardarNoAparelho(CHAVE_NOME, nomeJogador);
  else localStorage.removeItem(CHAVE_NOME);
  mostrarNome();
  const depois = depoisDoNome;
  fecharJanelaNome();
  if (!nomeJogador || !window.familia) return;
  if (depois) { ultimoAviso = Date.now(); mostrarLegenda([`Oi, ${nomeJogador}!`, "Criando o seu nome de usuário…"]); }
  await familia.registrarNomeSePrecisar(true);
  if (!depois) return;
  if (!lerUsuario() && navigator.onLine === false) avisar("Seu nome ficou guardado neste aparelho. O nome de usuário é criado quando a internet voltar.", "Você está sem internet");
  depois();
}

// ---------- nome de usuário ----------
// Para jogar em sala, o nome é único: fica registrado no Firebase como deste
// celular. O código de recuperação leva o nome para outro celular (também vai
// no backup). A parte que fala com o Firebase está no familia.js.

const CHAVE_USUARIO = "yam-usuario"; // { nome, chave, codigo }
const lerUsuario = () => ler(CHAVE_USUARIO, null);

function guardarUsuario(u) {
  if (u) {
    guardarNoAparelho(CHAVE_USUARIO, u);
    definirNome(u.nome);
    if (!document.getElementById("janela-instalar").hidden) mostrarPassoDoCodigo(); // o código chegou agora
  } else {
    localStorage.removeItem(CHAVE_USUARIO);
  }
  mostrarUsuario();
}

function mostrarUsuario() {
  const u = lerUsuario();
  document.getElementById("codigo-recuperacao").hidden = !u;
  document.getElementById("botao-excluir-conta").hidden = !u;
  document.getElementById("explica-codigo").hidden = !u;
  document.getElementById("link-recuperar").hidden = !!u;
  if (u) document.getElementById("codigo-valor").textContent = u.codigo;
  // entrar também com email (precisa do familia.js, que sabe se este aparelho já entra com email)
  const email = u && window.familia && familia.emailDaConta ? familia.emailDaConta() : undefined;
  document.getElementById("botao-cadastrar-email").hidden = email !== null;
  document.getElementById("email-ligado").hidden = typeof email !== "string";
  if (typeof email === "string") document.getElementById("email-valor").textContent = email;
  document.getElementById("email-pendente").hidden = typeof email !== "string" || familia.emailConfirmado();
}

// ---------- entrar com email e senha ----------
// Por cima do nome de usuário + código (familia.js): quem tem nome de usuário
// cadastra em Mais; em outro aparelho, entra pela janela de recuperar.
try { localStorage.removeItem("yam-email-teste"); } catch {} // (o sinal da fase de teste)

const pareceEmail = texto => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(texto);
let modoEmail = "entrar";

// modo: "cadastrar" (em Mais, quem tem nome de usuário), "entrar" (outro
// aparelho) ou "trocar" (em Mais, o email foi digitado errado)
const JANELA_EMAIL = {
  cadastrar: ["Entrar também com email", "Se trocar de aparelho ou perder o código, você entra com o email e a senha, e seu nome e suas partidas voltam. O código continua valendo.", "Cadastrar"],
  entrar: ["Entrar com email", "Use o email e a senha que você cadastrou em Mais, no outro aparelho: seu nome e suas partidas voltam.", "Entrar"],
  trocar: ["Trocar o email", "Digite o email certo e a sua senha (ela continua a mesma). Vamos mandar um link para confirmar o email novo.", "Trocar"]
};
function abrirEmail(modo) {
  modoEmail = modo;
  const [titulo, dica, botao] = JANELA_EMAIL[modo];
  const porCima = !document.getElementById("boas-vindas").hidden;
  fecharRecuperar();
  document.getElementById("email-titulo").textContent = titulo;
  document.getElementById("email-dica").textContent = dica;
  document.getElementById("email-senha").setAttribute("autocomplete", modo === "cadastrar" ? "new-password" : "current-password");
  document.getElementById("email-senha").placeholder = modo === "cadastrar" ? "Pelo menos 6 letras ou números" : "Sua senha";
  document.getElementById("email-confirmar").textContent = botao;
  document.getElementById("email-esqueci").hidden = modo !== "entrar";
  document.getElementById("email-campo").value = "";
  document.getElementById("email-senha").value = "";
  document.getElementById("email-erro").textContent = "";
  const janela = document.getElementById("janela-email");
  janela.classList.toggle("por-cima", porCima);
  janela.hidden = false;
  document.getElementById("email-campo").focus();
}

function fecharEmail() {
  const janela = document.getElementById("janela-email");
  janela.hidden = true;
  janela.classList.remove("por-cima");
}

async function confirmarEmail(evento) {
  evento.preventDefault();
  const email = document.getElementById("email-campo").value.trim();
  const senha = document.getElementById("email-senha").value;
  const erro = document.getElementById("email-erro");
  if (!pareceEmail(email)) { erro.textContent = "Digite seu email."; return; }
  if (senha.length < 6) { erro.textContent = "A senha precisa ter pelo menos 6 letras ou números."; return; }
  if (!window.familia) { erro.textContent = "Precisa de internet. Confira a conexão e tente de novo."; return; }
  const botao = document.getElementById("email-confirmar");
  botao.disabled = true;
  erro.textContent = { cadastrar: "Cadastrando…", entrar: "Entrando…", trocar: "Trocando…" }[modoEmail];
  try {
    if (modoEmail === "cadastrar") {
      await familia.cadastrarEmail(email, senha);
      fecharEmail();
      mostrarUsuario();
      avisar(`Mandamos um link para ${email}: toque nele para confirmar que o email é seu (olhe também o spam). ` +
        "Em outro aparelho, toque em \"Já tem nome de usuário?\" e depois em Entrar com email e senha. O código continua valendo.", "Email cadastrado!");
    } else if (modoEmail === "trocar") {
      await familia.trocarEmail(email, senha);
      fecharEmail();
      mostrarUsuario();
      avisar(`Agora você entra com ${email}. Mandamos um link para ele: toque para confirmar (olhe também o spam).`, "Email trocado");
    } else {
      const chegaram = await familia.entrarComEmail(email, senha);
      const nasBoasVindas = !document.getElementById("boas-vindas").hidden;
      fecharEmail();
      await depoisDeRecuperar(chegaram, nasBoasVindas);
    }
  } catch (e) {
    erro.textContent = e.message;
  } finally {
    botao.disabled = false;
  }
}

async function esqueciSenha() {
  const email = document.getElementById("email-campo").value.trim();
  const erro = document.getElementById("email-erro");
  if (!pareceEmail(email)) { erro.textContent = "Digite o email cadastrado e toque de novo em Esqueci a senha."; return; }
  if (!window.familia) { erro.textContent = "Precisa de internet. Confira a conexão e tente de novo."; return; }
  erro.textContent = "Mandando o link…";
  try {
    await familia.esqueciASenha(email);
    erro.textContent = "Se esse email está cadastrado, chegou nele um link para criar uma senha nova (olhe também o spam).";
  } catch (e) {
    erro.textContent = e.message;
  }
}

// Em Mais: o link de confirmar o email, de novo.
async function reenviarConfirmacao() {
  const email = window.familia && familia.emailDaConta ? familia.emailDaConta() : null;
  if (!email) return;
  try {
    await familia.mandarConfirmacao();
    avisar(`Mandamos de novo para ${email}. Olhe também o spam. Se o email estiver errado, toque em Trocar o email.`, "Link enviado");
  } catch (e) {
    avisar(e.message, "Não deu para mandar o link");
  }
}

// Voltou ao app (talvez depois de tocar no link do email): confere a confirmação.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && window.familia && familia.conferirEmail) familia.conferirEmail();
});

// Em Mais, quem já entra com email: o link para criar uma senha nova vai para o email.
async function mudarSenha() {
  const email = window.familia && familia.emailDaConta ? familia.emailDaConta() : null;
  if (!email) return;
  if (!await confirmar("Mudar a senha?", `Vamos mandar para ${email} um link para criar uma senha nova.`, "Mandar o link")) return;
  try {
    await familia.esqueciASenha(email);
    avisar("Olhe seu email (e o spam) e toque no link para criar a senha nova.", "Link enviado");
  } catch (e) {
    avisar(e.message, "Não deu para mandar o link");
  }
}

// Excluir a conta: tudo do nome de usuário sai da nuvem (familia.excluirConta).
async function excluirMinhaConta() {
  const u = lerUsuario();
  if (!u) return;
  if (!window.familia) { avisar("Precisa de internet para excluir a conta.", "Sem internet"); return; }
  if (!await confirmar("Excluir sua conta?",
    `Sai da nuvem tudo do nome "${u.nome}": o nome de usuário e o código, a foto, o histórico guardado na nuvem, ` +
    "o ranking, os amigos e os pedidos de amizade. As partidas salvas neste aparelho continuam aqui. Não dá para desfazer.",
    "Excluir conta", true)) return;
  if (!await pedirNomeParaExcluir(u.nome)) return; // segunda trava: digitar o próprio nome de usuário
  const botao = document.getElementById("botao-excluir-conta");
  botao.disabled = true;
  botao.textContent = "Excluindo…";
  try {
    await familia.excluirConta();
    ultimoAviso = Date.now();
    mostrarLegenda(["Conta excluída", "Seu nome de usuário e tudo dele saíram da nuvem."]);
  } catch (e) {
    avisar((e && e.message) || "Confira a internet e tente de novo.", "Não deu para excluir");
  } finally {
    botao.disabled = false;
    botao.textContent = "Excluir minha conta";
    mostrarUsuario();
  }
}

// "Tem certeza?": o botão de excluir só acende com o nome de usuário digitado
// (maiúsculas e acentos não importam). Devolve true (excluir) ou false.
let respostaExcluir = null;

function pedirNomeParaExcluir(nome) {
  if (respostaExcluir) respostaExcluir(false);
  document.getElementById("excluir-nome").textContent = nome;
  const campo = document.getElementById("excluir-digitado");
  campo.value = "";
  document.getElementById("excluir-sim").disabled = true;
  document.getElementById("janela-excluir-conta").hidden = false;
  campo.focus();
  return new Promise(resolve => {
    respostaExcluir = valor => {
      respostaExcluir = null;
      document.getElementById("janela-excluir-conta").hidden = true;
      resolve(valor);
    };
  });
}

function conferirNomeParaExcluir() {
  const u = lerUsuario();
  const digitado = document.getElementById("excluir-digitado").value;
  document.getElementById("excluir-sim").disabled = !u || normalizarNome(digitado) !== normalizarNome(u.nome);
}

function responderExcluir(valor) {
  if (valor && document.getElementById("excluir-sim").disabled) return;
  if (respostaExcluir) respostaExcluir(valor);
}

async function copiarCodigo() {
  const u = lerUsuario();
  if (!u) return;
  const texto = `YAM · nome de usuário: ${u.nome} · código de recuperação: ${u.codigo}`;
  try {
    await navigator.clipboard.writeText(texto);
    ultimoAviso = Date.now();
    mostrarLegenda(["Código copiado", "Guarde num lugar seguro, por exemplo mandando para você mesmo no WhatsApp."]);
  } catch {
    avisar(texto, "Anote seu código", true);
  }
}

function abrirRecuperar(nome = "") {
  document.getElementById("janela-familia").hidden = true;
  document.getElementById("recuperar-nome").value = String(nome || "").trim();
  document.getElementById("recuperar-codigo").value = "";
  document.getElementById("recuperar-erro").textContent = "";
  document.getElementById("janela-recuperar").hidden = false;
  document.getElementById(nome ? "recuperar-codigo" : "recuperar-nome").focus();
}

function fecharRecuperar() {
  const janela = document.getElementById("janela-recuperar");
  janela.hidden = true;
  janela.classList.remove("por-cima");
}

// Boas-vindas: quem já tem nome de usuário (de outro aparelho) entra com o código
function recuperarNasBoasVindas() {
  abrirRecuperar(document.getElementById("bv-nome").value);
  document.getElementById("janela-recuperar").classList.add("por-cima");
}

// O nome voltou (pelo código ou pelo email): conta quantas partidas chegaram.
async function depoisDeRecuperar(chegaram, nasBoasVindas) {
  const texto = `Agora você é ${lerUsuario().nome} neste aparelho. ` + (
    chegaram > 0 ? `${chegaram} partida${chegaram === 1 ? "" : "s"} do seu histórico ${chegaram === 1 ? "voltou" : "voltaram"}.`
    : chegaram === 0 ? "Daqui para a frente, suas partidas ficam guardadas com seu nome."
    : "Suas partidas chegam assim que a internet ajudar.");
  if (!nasBoasVindas) {
    avisar(texto, "Nome recuperado!");
    return;
  }
  fecharBoasVindas(false);
  await avisar(texto, `Que bom te ver de novo, ${lerUsuario().nome}!`);
  if (deveMostrarGuiaInstalar()) abrirInstalar(true);
}

async function recuperarNome(evento) {
  evento.preventDefault();
  const nome = document.getElementById("recuperar-nome").value.trim().replace(/\s+/g, " ").slice(0, TAMANHO_MAX_NOME);
  const codigo = document.getElementById("recuperar-codigo").value.replace(/\D/g, "");
  const erro = document.getElementById("recuperar-erro");
  if (!nome) { erro.textContent = "Digite seu nome de usuário."; return; }
  if (codigo.length !== 8) { erro.textContent = "O código tem 8 números (0000-0000)."; return; }
  if (!window.familia) { erro.textContent = "Precisa de internet para recuperar o nome."; return; }
  erro.textContent = "Recuperando…";
  const botao = document.getElementById("recuperar-confirmar");
  botao.disabled = true;
  try {
    const chegaram = await familia.recuperar(nome, codigo);
    const nasBoasVindas = !document.getElementById("boas-vindas").hidden;
    fecharRecuperar();
    await depoisDeRecuperar(chegaram, nasBoasVindas);
  } catch (e) {
    erro.textContent = e.message;
  } finally {
    botao.disabled = false;
  }
}

// ---------- tema claro / escuro ----------

const sistemaEscuro = window.matchMedia("(prefers-color-scheme: dark)");

function temaAtual() {
  const escolhido = document.documentElement.dataset.theme;
  if (escolhido === "light" || escolhido === "dark") return escolhido;
  return sistemaEscuro.matches ? "dark" : "light";
}

function atualizarBotaoTema() {
  const escuro = temaAtual() === "dark";
  document.getElementById("botao-tema").setAttribute("aria-checked", escuro);
  pintarBarra();
}

// A barra do celular tem a cor do topo da tela: a parede no início e nas telas
// cheias (boas-vindas, espera, fim e pódio), a borda de madeira na partida e o
// feltro da mesa nas outras.
function pintarBarra() {
  const tela = document.body.dataset.tela;
  const naParede = tela === "tela-inicio"
    || [...document.querySelectorAll(".fim-de-jogo, .boas-vindas")].some(el => !el.hidden);
  const mesa = !naParede && typeof getComputedStyle === "function"
    && getComputedStyle(document.documentElement).getPropertyValue(tela === "tela-jogo" ? "--madeira-clara" : "--destaque").trim();
  document.querySelectorAll('meta[name="theme-color"]').forEach(meta => {
    meta.content = mesa || (temaAtual() === "dark" ? "#1d1813" : "#f4ecd8");
  });
}

function alternarTema() {
  const novo = temaAtual() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = novo;
  try { localStorage.setItem("yam-tema", novo); } catch {}
  atualizarBotaoTema();
}

sistemaEscuro.addEventListener("change", atualizarBotaoTema);
atualizarBotaoTema();

// ---------- mesas (skins) ----------
// A cor do feltro que cada pessoa escolhe em Mais. Fica neste aparelho; as
// cores de cada mesa (claro e escuro) estão no style.css. "cor" é o feltro do
// modo claro, usado nas bolinhas de escolher e nas imagens de compartilhar.
const MESAS = {
  verde: { nome: "Feltro verde", cor: "#1f6b47", borda: "#124a30" },
  turquesa: { nome: "Feltro turquesa", cor: "#146a6a", borda: "#0b4747" },
  azul: { nome: "Feltro azul", cor: "#1d5a8a", borda: "#123d61" },
  roxo: { nome: "Feltro roxo", cor: "#5b2f86", borda: "#3d1f5c" },
  rosa: { nome: "Feltro rosa", cor: "#8e3462", borda: "#612143" },
  vinho: { nome: "Feltro vinho", cor: "#7a1f33", borda: "#521423" },
  terracota: { nome: "Feltro terracota", cor: "#9a4320", borda: "#6b2d14" },
  madeira: { nome: "Madeira", cor: "#7a4a24", borda: "#533117" },
  grafite: { nome: "Grafite", cor: "#3b4248", borda: "#23282c" },
  preto: { nome: "Preto e dourado", cor: "#1f1d1a", borda: "#b8871c" }
};
// Quem não tem mesa conhecida ganha uma cor tirada do nome, entre as mesas que
// já existiam (com as novas, essas pessoas não mudam de cor).
const MESAS_DO_NOME = ["verde", "azul", "vinho", "roxo", "madeira", "preto"];
const CHAVE_COR_MESA = "yam-cor-mesa";
const CHAVE_COR_MESA_EM = "yam-cor-mesa-em"; // quando foi escolhida (vale a mais recente entre os aparelhos)

const mesaValida = nome => Object.prototype.hasOwnProperty.call(MESAS, nome);

function mesaAtual() {
  const m = document.documentElement.dataset.mesa;
  return mesaValida(m) ? m : "verde";
}

const CHAVE_TEXTURA = "yam-textura"; // o nome da textura ("0", antigo, = lisa)

// Texturas da mesa, qualquer uma em qualquer cor; "nao" é o feltro liso.
const TEXTURAS = { feltro: "Feltro", natal: "Natal", tecido: "Tecido", couro: "Couro", madeira: "Madeira", losangos: "Losangos", nao: "Lisa" };
const texturaValida = t => Object.prototype.hasOwnProperty.call(TEXTURAS, t);

// Nomes de antes: "padrao" seguia a mesa (veios na madeira, losangos dourados
// na preta, feltro nas outras) e "dourado" virou os losangos. Quem nunca
// escolheu fica com o que já via. (O começo do index.html faz o mesmo.)
function texturaDe(nome, mesa) {
  if (nome === "0") return "nao";
  if (nome === "dourado") return "losangos";
  if (texturaValida(nome)) return nome;
  return mesa === "madeira" ? "madeira" : mesa === "preto" ? "losangos" : "feltro";
}

function texturaAtual() {
  const t = document.documentElement.dataset.textura;
  return texturaValida(t) ? t : "feltro";
}

const texturaLigada = () => texturaAtual() !== "nao";

// A mesa deste aparelho (cor, textura e cor dos dados) e
// quando foi escolhida (0 = nunca escolheu aqui).
function mesaGuardada() {
  let em = 0;
  try { em = Number(localStorage.getItem(CHAVE_COR_MESA_EM)) || 0; } catch {}
  return { mesa: mesaAtual(), textura: texturaLigada(), texturaNome: texturaAtual(), dados: dadosAtuais(), em };
}

// Mudou algo da aparência: vale a partir de agora, aqui e (com nome) na nuvem.
function aparenciaMudou() {
  try { localStorage.setItem(CHAVE_COR_MESA_EM, String(Date.now())); } catch {}
  if (window.familia && lerUsuario()) familia.historicoMudou();
}

function mostrarTextura(nome) {
  document.documentElement.dataset.textura = texturaValida(nome) ? nome : "feltro";
  desenharEscolhaTextura();
}

// Os dados e a textura "natal" só valem na época: ao escolher, guarda o que a
// pessoa usava (chave + "-antes"), para voltar sozinho em janeiro.
const DE_NATAL = "natal";
function guardarEscolha(chave, nome, antes) {
  try {
    if (nome !== DE_NATAL) localStorage.removeItem(`${chave}-antes`);
    else if (antes !== DE_NATAL) localStorage.setItem(`${chave}-antes`, antes);
    localStorage.setItem(chave, nome);
  } catch {}
}
// O que dá para escolher agora (a de Natal, só na época).
const naVitrine = ([chave]) => chave !== DE_NATAL || naEpocaDeNatal;

// Passou a época: volta o que a pessoa usava. (Não conta como escolha nova: não
// passa por cima de uma escolha feita em outro aparelho.)
function voltarDoNatal(chave, padrao, valida, mostrar) {
  try {
    if (localStorage.getItem(chave) !== DE_NATAL) return;
    const antes = localStorage.getItem(`${chave}-antes`);
    const nome = valida(antes) && antes !== DE_NATAL ? antes : padrao;
    guardarEscolha(chave, nome, nome);
    mostrar(nome);
  } catch {}
}

// Escolher a textura: como a cor, acompanha o nome de usuário.
function escolherTextura(nome) {
  if (!texturaValida(nome)) return;
  guardarEscolha(CHAVE_TEXTURA, nome, texturaAtual());
  mostrarTextura(nome);
  aparenciaMudou();
}

function desenharEscolhaTextura() {
  const caixa = document.getElementById("escolha-textura");
  if (!caixa) return;
  const atual = texturaAtual();
  caixa.replaceChildren(...Object.entries(TEXTURAS).filter(naVitrine).map(([chave, nome]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "pilula-textura";
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", chave === atual);
    b.textContent = nome;
    b.style.setProperty("--amostra", chave === "nao" ? "none" : `var(--textura-${chave})`);
    b.addEventListener("click", () => escolherTextura(chave));
    return b;
  }));
}

// A textura que veio da nuvem: o nome (app novo) ou só ligada/desligada (app antigo).
function texturaDaNuvem(ligada, nome, mesa) {
  const conhecido = texturaValida(nome) || nome === "padrao" || nome === "dourado";
  if (conhecido && (typeof ligada !== "boolean" || ligada === (nome !== "nao"))) return texturaDe(nome, mesa);
  if (typeof ligada === "boolean") return ligada ? texturaDe("padrao", mesa) : "nao";
  return null;
}

function mostrarMesa(nome) {
  if (nome === "verde") delete document.documentElement.dataset.mesa;
  else document.documentElement.dataset.mesa = nome;
  pintarBarra();
  desenharEscolhaMesa();
  desenharEscolhaTextura(); // as amostras de textura ficam na cor nova
  desenharMinhaFoto(); // a bolinha da foto (em Mais) fica na cor nova na hora
  if (window.familia) familia.corDaMesaMudou(); // na sala, os outros veem a cor nova na hora
}

function guardarCorDaMesa(nome, em) {
  try {
    localStorage.setItem(CHAVE_COR_MESA, nome);
    localStorage.setItem(CHAVE_COR_MESA_EM, String(em));
  } catch {}
}

// Tocou numa bolinha: muda aqui e, com nome de usuário, vai para a nuvem.
function escolherMesa(nome) {
  if (!mesaValida(nome)) return;
  mostrarMesa(nome);
  guardarCorDaMesa(nome, Date.now());
  if (window.familia && lerUsuario()) familia.historicoMudou();
}

// A nuvem tem uma escolha mais nova (feita em outro aparelho com o mesmo nome).
function aplicarMesaDaNuvem(nome, em, textura, dados, texturaNome) {
  if (!mesaValida(nome)) return;
  mostrarMesa(nome);
  guardarCorDaMesa(nome, em);
  // (a de Natal, fora da época: este aparelho fica com a que já tinha)
  const t = texturaDaNuvem(textura, texturaNome, nome);
  if (t && (t !== DE_NATAL || naEpocaDeNatal)) {
    guardarEscolha(CHAVE_TEXTURA, t, texturaAtual());
    mostrarTextura(t);
  }
  if (dadosValidos(dados) && (dados !== DE_NATAL || naEpocaDeNatal)) {
    guardarEscolha(CHAVE_COR_DADOS, dados, dadosAtuais());
    mostrarDados(dados);
  }
}

function desenharEscolhaMesa() {
  const caixa = document.getElementById("escolha-mesa");
  if (!caixa) return;
  const atual = mesaAtual();
  caixa.replaceChildren(...Object.entries(MESAS).map(([chave, m]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "bolinha-mesa";
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", chave === atual);
    b.setAttribute("aria-label", m.nome);
    b.title = m.nome;
    b.style.setProperty("--cor-mesa", m.cor);
    b.style.setProperty("--borda-mesa", m.borda);
    b.addEventListener("click", () => escolherMesa(chave));
    return b;
  }));
}
desenharEscolhaMesa();
mostrarTextura(texturaAtual());

// ---------- cor dos dados ----------
// Como a mesa: escolha em Mais, acompanha o nome. As cores estão no style.css
// (data-dados); aqui só o que aparece no botão de escolher.
const DADOS = {
  marfim: { nome: "Marfim", cor: "#fffdf6", borda: "#c9bfa5", pinta: "#2a1d0e", brilho: "#ffffff" },
  natal: { nome: "Natal, vermelho com neve", cor: "#b8131f", borda: "#5c0710", pinta: "#ffd873", brilho: "#ee5560" },
  classico: { nome: "Branco com pintas vermelhas", cor: "#fffdf6", borda: "#c9bfa5", pinta: "#c8202f", brilho: "#ffffff" },
  vermelho: { nome: "Vermelho de cassino", cor: "#c8202f", borda: "#6e0b14", pinta: "#fffaf0", brilho: "#f0606b" },
  rosa: { nome: "Rosa", cor: "#c2417f", borda: "#5e1638", pinta: "#fffaf0", brilho: "#ec86b6" },
  roxo: { nome: "Roxo", cor: "#5b2f9a", borda: "#2a1252", pinta: "#fffaf0", brilho: "#9b6fe0" },
  azul: { nome: "Azul de cassino", cor: "#1f4fae", borda: "#0b2155", pinta: "#fffaf0", brilho: "#5f8fe8" },
  verde: { nome: "Verde", cor: "#1e7a48", borda: "#0b3a21", pinta: "#fffaf0", brilho: "#5cbf86" },
  preto: { nome: "Preto com pintas douradas", cor: "#22201d", borda: "#000000", pinta: "#e8bf55", brilho: "#4a453e" }
};
const CHAVE_COR_DADOS = "yam-cor-dados";
const dadosValidos = nome => Object.prototype.hasOwnProperty.call(DADOS, nome);

function dadosAtuais() {
  const d = document.documentElement.dataset.dados;
  return dadosValidos(d) ? d : "marfim";
}

function mostrarDados(nome) {
  if (nome === "marfim") delete document.documentElement.dataset.dados;
  else document.documentElement.dataset.dados = nome;
  desenharEscolhaDados();
  if (window.familia) familia.corDaMesaMudou(); // na sala, os outros veem os seus dados na cor nova
}

// Os dadinhos de quem está jogando (na barra da vez), na cor que essa pessoa
// escolheu. Sem cor conhecida (app antigo): marfim, o de todo mundo.
function pintarDadosDoOutro(caixa, nome) {
  const d = dadosValidos(nome) && nome !== "marfim" ? DADOS[nome] : null;
  caixa.style.setProperty("--dado", d ? d.cor : "var(--marfim)");
  caixa.style.setProperty("--dado-sombra", d ? d.borda : "var(--marfim-sombra)");
  caixa.style.setProperty("--dado-pinta", d ? d.pinta : "var(--pinta)");
  caixa.style.setProperty("--tom-segurado", d && nome !== "classico" ? "0%" : "20%"); // (o mesmo do style.css)
}

function escolherDados(nome) {
  if (!dadosValidos(nome)) return;
  guardarEscolha(CHAVE_COR_DADOS, nome, dadosAtuais());
  mostrarDados(nome);
  aparenciaMudou();
}

function desenharEscolhaDados() {
  const caixa = document.getElementById("escolha-dados");
  if (!caixa) return;
  const atual = dadosAtuais();
  caixa.replaceChildren(...Object.entries(DADOS).filter(naVitrine).map(([chave, d]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `bolinha-mesa bolinha-dado${chave === DE_NATAL ? " dado-com-neve" : ""}`;
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", chave === atual);
    b.setAttribute("aria-label", d.nome);
    b.title = d.nome;
    b.style.setProperty("--cor-mesa", d.cor);
    b.style.setProperty("--borda-mesa", d.borda);
    b.style.setProperty("--pinta-dado", d.pinta);
    b.innerHTML = "<i></i><i></i><i></i>"; // o três do dado
    b.addEventListener("click", () => escolherDados(chave));
    return b;
  }));
}
desenharEscolhaDados();

// ---------- fileiras de mesa, dados e textura (rolam para o lado) ----------
const FILEIRAS_DE_ESCOLHA = ["escolha-mesa", "escolha-dados", "escolha-textura"];

// Esmaece a borda do lado onde ainda tem opção escondida.
function marcarBordasDaFileira(caixa) {
  const falta = caixa.scrollWidth - caixa.clientWidth - caixa.scrollLeft;
  caixa.toggleAttribute("data-antes", caixa.scrollLeft > 2);
  caixa.toggleAttribute("data-depois", falta > 2);
}

// Ao abrir Mais: cada fileira já mostra a opção escolhida, no meio.
function centralizarEscolhas() {
  for (const id of FILEIRAS_DE_ESCOLHA) {
    const caixa = document.getElementById(id);
    if (!caixa || !caixa.clientWidth) continue;
    const b = caixa.querySelector('[aria-checked="true"]');
    if (b) caixa.scrollLeft = b.offsetLeft + b.offsetWidth / 2 - caixa.clientWidth / 2;
    marcarBordasDaFileira(caixa);
  }
}

for (const id of FILEIRAS_DE_ESCOLHA) {
  const caixa = document.getElementById(id);
  if (caixa) caixa.addEventListener("scroll", () => marcarBordasDaFileira(caixa), { passive: true });
}
window.addEventListener("resize", () => {
  for (const id of FILEIRAS_DE_ESCOLHA) {
    const caixa = document.getElementById(id);
    if (caixa) marcarBordasDaFileira(caixa);
  }
});

// ---------- avatar (bolinha com a inicial) ----------
// Na cor da mesa que a pessoa escolheu; sem saber a mesa dela, uma cor fixa
// tirada do nome (a mesma pessoa sempre com a mesma cor).
function mesaDoJogador(nome, mesa) {
  if (mesaValida(mesa)) return mesa;
  const chaves = MESAS_DO_NOME;
  let h = 0;
  for (const c of normalizarNome(String(nome || ""))) h = (h * 31 + c.codePointAt(0)) >>> 0;
  return chaves[h % chaves.length];
}

function inicialDe(nome) {
  const primeira = Array.from(String(nome || "").trim())[0] || "?";
  return primeira.toLocaleUpperCase("pt-BR");
}

// classe: "avatar" (bolinha) ou "ficha" (ficha de cassino, no pódio e no ranking).
// id: a identidade da pessoa ("eu" = quem usa este aparelho): com foto de perfil,
// a foto entra no lugar da inicial.
function avatar(nome, mesa, classe = "avatar", id = null) {
  const m = MESAS[mesaDoJogador(nome, mesa)];
  const el = document.createElement("span");
  el.className = classe;
  el.setAttribute("aria-hidden", "true");
  el.style.setProperty("--cor-jogador", m.cor);
  el.style.setProperty("--borda-jogador", m.borda);
  el.textContent = inicialDe(nome);
  if (id) {
    el.dataset.fotoId = id;
    aplicarFoto(el);
  }
  return el;
}

// ---------- foto de perfil ----------
// A foto vai pequena (128 x 128, JPEG) para a nuvem em fotos/<identidade>, e
// todo mundo a vê no lugar da inicial. Sem nome de usuário, fica só aqui.
const CHAVE_FOTO = "yam-foto";   // { img, em } deste aparelho (img "" = sem foto)
const CHAVE_FOTOS = "yam-fotos"; // as dos outros (identidade -> img), para aparecer já ao abrir
let fotosPorId = ler(CHAVE_FOTOS, {});

function minhaFotoGuardada() {
  const f = ler(CHAVE_FOTO, null);
  return f && typeof f.img === "string" ? { img: f.img, em: Number(f.em) || 0 } : { img: "", em: 0 };
}

function fotoDe(id) {
  if (!id) return "";
  const u = lerUsuario();
  if (id === "eu" || (u && id === u.id)) return minhaFotoGuardada().img;
  return fotosPorId[identidadeReal(id)] || "";
}

// Foto de perfil aceita: JPEG em base64, só com os caracteres do base64.
function fotoValida(img) {
  return typeof img === "string" && img.length <= 20000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(img);
}

function aplicarFoto(el) {
  const img = fotoValida(fotoDe(el.dataset.fotoId)) ? fotoDe(el.dataset.fotoId) : "";
  el.classList.toggle("com-foto", !!img);
  if (img) el.style.setProperty("--foto", `url("${img}")`);
  else el.style.removeProperty("--foto");
}

function atualizarFotosNaTela() {
  document.querySelectorAll("[data-foto-id]").forEach(aplicarFoto);
  desenharMinhaFoto();
}

// Chegaram as fotos da nuvem (todas, de quem tem foto).
function guardarFotos(todas) {
  const novas = {};
  for (const [id, f] of Object.entries(todas || {})) {
    if (f && fotoValida(f.img)) novas[id] = f.img;
  }
  if (JSON.stringify(novas) === JSON.stringify(fotosPorId)) return;
  fotosPorId = novas;
  try { localStorage.setItem(CHAVE_FOTOS, JSON.stringify(novas)); } catch {}
  atualizarFotosNaTela();
}

// A foto de outro aparelho com o mesmo nome é mais nova: vale ela.
function aplicarMinhaFotoDaNuvem(img, em) {
  try { localStorage.setItem(CHAVE_FOTO, JSON.stringify({ img, em })); } catch {}
  atualizarFotosNaTela();
}

function escolherFoto() {
  document.getElementById("campo-foto").click();
}

async function fotoEscolhida(campo) {
  const arquivo = campo.files && campo.files[0];
  campo.value = "";
  if (!arquivo) return;
  try {
    await abrirRecorte(arquivo);
  } catch {
    fecharRecorte();
    avisar("Não deu para abrir essa foto. Tente outra.", "Foto de perfil");
  }
}

// ---------- ajustar a foto no círculo (como no WhatsApp) ----------
// A foto aparece num quadrado com o círculo por cima: arrastar move, dois dedos
// (ou a barrinha, ou a rodinha do mouse) aproximam. O que fica dentro do
// círculo vira a foto de perfil (128 x 128).
const recorte = { url: "", base: 1, zoom: 1, x: 0, y: 0, ponteiros: new Map(), pinca: null };
const ZOOM_MAXIMO = 4;

async function abrirRecorte(arquivo) {
  const img = document.getElementById("recorte-img");
  recorte.url = URL.createObjectURL(arquivo);
  img.src = recorte.url;
  await img.decode();
  if (!img.naturalWidth || !img.naturalHeight) throw new Error("vazia");
  document.getElementById("janela-foto").hidden = false;
  const lado = document.getElementById("recorte-area").clientWidth;
  recorte.base = Math.max(lado / img.naturalWidth, lado / img.naturalHeight); // a foto cobre o quadrado
  recorte.zoom = 1;
  recorte.x = (lado - img.naturalWidth * recorte.base) / 2; // começa centralizada
  recorte.y = (lado - img.naturalHeight * recorte.base) / 2;
  recorte.ponteiros.clear();
  recorte.pinca = null;
  document.getElementById("recorte-zoom").value = "1";
  desenharRecorte();
}

function fecharRecorte() {
  document.getElementById("janela-foto").hidden = true;
  const img = document.getElementById("recorte-img");
  img.removeAttribute("src");
  if (recorte.url) URL.revokeObjectURL(recorte.url);
  recorte.url = "";
}

// Mantém a foto cobrindo o círculo inteiro (sem sobrar canto vazio).
function desenharRecorte() {
  const img = document.getElementById("recorte-img");
  const lado = document.getElementById("recorte-area").clientWidth;
  const escala = recorte.base * recorte.zoom;
  const largura = img.naturalWidth * escala, altura = img.naturalHeight * escala;
  recorte.x = Math.min(0, Math.max(lado - largura, recorte.x));
  recorte.y = Math.min(0, Math.max(lado - altura, recorte.y));
  img.style.width = `${largura}px`;
  img.style.height = `${altura}px`;
  img.style.transform = `translate(${recorte.x}px, ${recorte.y}px)`;
}

// Aproxima ou afasta mantendo parado o ponto (cx, cy) do quadrado.
function zoomRecorte(novo, cx, cy) {
  const lado = document.getElementById("recorte-area").clientWidth;
  if (cx === undefined) { cx = lado / 2; cy = lado / 2; }
  novo = Math.min(ZOOM_MAXIMO, Math.max(1, novo));
  const fator = novo / recorte.zoom;
  recorte.x = cx - (cx - recorte.x) * fator;
  recorte.y = cy - (cy - recorte.y) * fator;
  recorte.zoom = novo;
  document.getElementById("recorte-zoom").value = String(novo);
  desenharRecorte();
}

function confirmarRecorte() {
  const img = document.getElementById("recorte-img");
  const lado = document.getElementById("recorte-area").clientWidth;
  const escala = recorte.base * recorte.zoom;
  const T = 128;
  const tela = document.createElement("canvas");
  tela.width = tela.height = T;
  const ctx = tela.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, -recorte.x / escala, -recorte.y / escala, lado / escala, lado / escala, 0, 0, T, T);
  let dados = "";
  for (const q of [0.82, 0.7, 0.55, 0.4]) {
    dados = tela.toDataURL("image/jpeg", q);
    if (dados.length <= 18000) break;
  }
  fecharRecorte();
  if (dados.length > 18000) { avisar("Não deu para usar essa foto. Tente outra.", "Foto de perfil"); return; }
  guardarMinhaFoto(dados);
}

(function prepararRecorte() {
  const area = document.getElementById("recorte-area");
  if (!area) return;
  const ponto = e => {
    const r = area.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  area.addEventListener("pointerdown", e => {
    area.setPointerCapture(e.pointerId);
    recorte.ponteiros.set(e.pointerId, ponto(e));
    recorte.pinca = null;
  });
  area.addEventListener("pointermove", e => {
    if (!recorte.ponteiros.has(e.pointerId)) return;
    const antes = recorte.ponteiros.get(e.pointerId);
    const agora = ponto(e);
    recorte.ponteiros.set(e.pointerId, agora);
    if (recorte.ponteiros.size === 1) {
      recorte.x += agora.x - antes.x; // arrastar move a foto
      recorte.y += agora.y - antes.y;
      desenharRecorte();
    } else if (recorte.ponteiros.size === 2) {
      const [a, b] = [...recorte.ponteiros.values()];
      const distancia = Math.hypot(a.x - b.x, a.y - b.y);
      const meio = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (recorte.pinca && recorte.pinca.distancia > 0) {
        recorte.x += meio.x - recorte.pinca.meio.x; // os dois dedos também arrastam
        recorte.y += meio.y - recorte.pinca.meio.y;
        zoomRecorte(recorte.zoom * (distancia / recorte.pinca.distancia), meio.x, meio.y);
      }
      recorte.pinca = { distancia, meio };
    }
  });
  const soltar = e => {
    recorte.ponteiros.delete(e.pointerId);
    recorte.pinca = null;
  };
  area.addEventListener("pointerup", soltar);
  area.addEventListener("pointercancel", soltar);
  area.addEventListener("wheel", e => {
    e.preventDefault();
    const p = ponto(e);
    zoomRecorte(recorte.zoom * (1 - e.deltaY * 0.0015), p.x, p.y);
  }, { passive: false });
  document.getElementById("recorte-zoom").addEventListener("input", e => zoomRecorte(Number(e.target.value)));
})();

function guardarMinhaFoto(img) {
  try { localStorage.setItem(CHAVE_FOTO, JSON.stringify({ img, em: Date.now() })); } catch {}
  atualizarFotosNaTela();
  if (window.familia && lerUsuario()) familia.fotoMudou();
}

async function removerFoto() {
  if (await confirmar("Remover a sua foto?", "No lugar dela, volta a inicial do seu nome.", "Remover", true)) guardarMinhaFoto("");
}

function desenharMinhaFoto() {
  const caixa = document.getElementById("minha-foto");
  if (!caixa) return;
  caixa.replaceChildren(avatar(nomeJogador || "?", mesaAtual(), "avatar avatar-grande", "eu"));
  const tem = !!minhaFotoGuardada().img;
  document.getElementById("botao-foto").textContent = tem ? "Trocar foto" : "Escolher foto";
  document.getElementById("botao-remover-foto").hidden = !tem;
}

// O número sobe de 0 até o total, como num placar (sem animação: já aparece pronto).
function contarAte(el, total, formato = n => String(n), duracao = 900) {
  const fim = Number(total) || 0;
  if (fim <= 0 || menosMovimento()) { el.textContent = formato(fim); return; }
  const inicio = performance.now();
  el.textContent = formato(0);
  const passo = () => {
    const t = Math.min(1, Math.max(0, (performance.now() - inicio) / duracao));
    el.textContent = formato(Math.round(fim * (1 - Math.pow(1 - t, 3))));
    if (t < 1 && el.isConnected) requestAnimationFrame(passo);
  };
  requestAnimationFrame(passo);
  setTimeout(() => { el.textContent = formato(fim); }, duracao + 200); // aba em segundo plano: termina mesmo assim
}
atualizarBotaoDesfazer();
mostrarNome();

// O total guardado de cada partida é sempre refeito a partir da tabela dela,
// para nunca ficar diferente do TOTAL GERAL mostrado ao abrir a partida.
function recalcularTotaisHistorico(salvarDepois = true) {
  let mudou = false;
  for (const p of historico) {
    const total = calcularTotais(p.valores || {}).geral;
    if (p.total !== total) { p.total = total; mudou = true; }
  }
  if (mudou && salvarDepois) salvarHistorico();
}
recalcularTotaisHistorico();

// ---------- backup do histórico ----------

const CHAVE_ULTIMO_BACKUP = "yam-ultimo-backup";

function mostrarUltimoBackup() {
  document.getElementById("dica-backup").textContent = lerUsuario()
    ? "Suas partidas ficam guardadas na nuvem, com seu nome de usuário: em outro aparelho, é só entrar com o " +
      "nome e o código. O arquivo de backup continua aqui, como garantia extra."
    : "As partidas ficam guardadas só neste aparelho. Exporte um arquivo de vez em quando (e mande para você " +
      "mesmo no WhatsApp ou e-mail) para não perder o histórico se trocar de aparelho.";
  const quando = ler(CHAVE_ULTIMO_BACKUP, null);
  document.getElementById("ultimo-backup").textContent =
    quando ? `Último backup exportado: ${formatarData(quando)}` : "Nenhum backup exportado ainda.";
}

// Gera o arquivo de backup (histórico + partida em andamento) e oferece para
// compartilhar (WhatsApp, e-mail, Arquivos...) ou baixar.
async function exportarHistorico() {
  const agora = new Date();
  const dados = {
    app: "yam",
    versao: 1,
    exportadoEm: agora.toISOString(),
    historico,
    partidaAtual: state,
    usuario: lerUsuario() // nome de usuário e código de recuperação
  };
  const nome = `yam-backup-${diaDe(agora)}.json`;
  const arquivo = new File([JSON.stringify(dados, null, 2)], nome, { type: "application/json" });

  try {
    if (navigator.canShare && navigator.canShare({ files: [arquivo] })) {
      await navigator.share({ files: [arquivo], title: "Backup do YAM" });
    } else {
      const url = URL.createObjectURL(arquivo);
      const link = document.createElement("a");
      link.href = url;
      link.download = nome;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  } catch (erro) {
    if (erro && erro.name === "AbortError") return; // a pessoa cancelou o compartilhamento
    avisar("Não foi possível exportar o backup. Tente de novo.");
    return;
  }

  guardarNoAparelho(CHAVE_ULTIMO_BACKUP, agora.toISOString());
  mostrarUltimoBackup();
}

function partidaValida(p) {
  return p && typeof p.id === "number" && typeof p.data === "string" &&
    typeof p.total === "number" && p.valores && typeof p.valores === "object";
}

// Lê um arquivo de backup e junta as partidas com as que já estão aqui
// (não apaga nem duplica nada).
async function importarHistorico(campo) {
  const arquivo = campo.files[0];
  campo.value = "";
  if (!arquivo) return;

  let dados;
  try {
    dados = JSON.parse(await arquivo.text());
  } catch {
    avisar("Escolha o arquivo .json exportado pelo botão Exportar.", "Esse arquivo não é um backup do YAM");
    return;
  }

  const lista = Array.isArray(dados) ? dados : dados && dados.historico;
  if (!Array.isArray(lista) || !lista.every(partidaValida)) {
    avisar("Escolha o arquivo .json exportado pelo botão Exportar.", "Esse arquivo não é um backup do YAM");
    return;
  }

  // num celular novo, o nome de usuário volta junto (vale na próxima sala)
  const doBackup = dados && dados.usuario;
  if (!lerUsuario() && doBackup && typeof doBackup.nome === "string" && typeof doBackup.chave === "string" &&
      /^\d{4}-\d{4}$/.test(doBackup.codigo)) {
    guardarUsuario({ nome: doBackup.nome, chave: doBackup.chave, codigo: doBackup.codigo,
      ...(typeof doBackup.id === "string" ? { id: doBackup.id } : {}) });
  }

  const ids = new Set(historico.map(p => p.id));
  // vindas de arquivo: ficam no histórico, mas não valem para o ranking (o
  // arquivo é texto: daria para inventar ou trazer partidas de outra pessoa).
  // As suas mesmo voltam pela nuvem, com o nome de usuário.
  const novas = lista.filter(p => !ids.has(p.id)).map(p => ({ ...p, importada: true }));
  const quando = dados.exportadoEm ? ` de ${formatarData(dados.exportadoEm)}` : "";

  if (novas.length === 0) {
    avisar(!lista.length ? `O backup${quando} não tem nenhuma partida.`
      : lista.length === 1 ? `A única partida desse backup${quando} já está neste aparelho.`
      : `Todas as ${lista.length} partidas desse backup${quando} já estão neste aparelho.`, "Nada novo para importar");
    return;
  }
  if (!await confirmar("Importar backup?",
    `${novas.length} partida${novas.length === 1 ? "" : "s"} do backup${quando} entra${novas.length === 1 ? "" : "m"} no histórico (sem valer para o ranking). As que já estão aqui continuam.`,
    "Importar")) return;

  historico = [...historico, ...novas].sort((a, b) => b.data.localeCompare(a.data));
  recalcularTotaisHistorico();
  salvarHistorico();
  abrirHistorico();
  avisar(`${novas.length} partida${novas.length === 1 ? "" : "s"} importada${novas.length === 1 ? "" : "s"}.`, "Pronto!");
}

// Link de convite: abre nas boas-vindas (também se o app já estava aberto).
// "#como-jogar" é o endereço dos convites mandados antes; vai para o mesmo lugar.
function verificarLinkConvite() {
  if (location.hash !== "#bem-vindo" && location.hash !== "#como-jogar") return;
  history.replaceState(null, "", location.pathname + location.search);
  abrirBoasVindas();
}
window.addEventListener("hashchange", verificarLinkConvite);
setTimeout(verificarLinkConvite, 0);

// ---------- dados virtuais ----------
// 5 dados, até 3 jogadas por vez; entre as jogadas, toque num dado para segurá-lo.

const mesa = { valores: [1, 2, 3, 4, 5], segurados: [false, false, false, false, false], jogada: 0 };
let dadosParaNovaVez = false;

// A mesa fica guardada: fechar os dados, recarregar ou fechar o app não dá
// dados novos. Uma vez nova só começa depois de anotar na tabela.
const CHAVE_MESA = "yam-mesa";

function guardarMesa() {
  try {
    localStorage.setItem(CHAVE_MESA, JSON.stringify({ ...mesa, novaVez: dadosParaNovaVez }));
  } catch {}
}

(() => {
  const salva = ler(CHAVE_MESA, null);
  if (!salva || !Array.isArray(salva.valores) || salva.valores.length !== 5) return;
  if (!salva.valores.every(f => Number.isInteger(f) && f >= 1 && f <= 6)) return;
  mesa.valores = salva.valores;
  mesa.segurados = Array.isArray(salva.segurados) && salva.segurados.length === 5
    ? salva.segurados.map(Boolean) : [false, false, false, false, false];
  mesa.jogada = Math.min(3, Math.max(0, Number(salva.jogada) || 0));
  dadosParaNovaVez = salva.novaVez === true;
  if (typeof salva.dona === "string") mesa.dona = salva.dona;
  if (Number.isInteger(salva.casas)) mesa.casas = salva.casas;
})();

// ---------- os dados são da tabela ----------
// Os dados de uma vez pela metade valem só para a tabela em que foram rolados
// (mesa.dona: "sala:<código>", "desafio:<código>" ou "" sozinho) e com as
// casas que ela tinha (mesa.casas). Rolar sozinho e entrar na sala não leva os
// dados junto; e a vez pela metade de uma sala fica guardada (aqui e na
// própria sala): trocar de partida, pausar, continuar em outro aparelho ou
// voltar para a sala não dá dados novos para a mesma vez.
const CHAVE_DADOS_DAS_SALAS = "yam-dados-das-salas";
function chaveDaMesa() {
  const d = desafioDaTabela();
  if (d) return `desafio:${d.codigo}`;
  const s = salaDaTabela();
  return s ? `sala:${s.codigo}` : "";
}
const vezPelaMetade = () => mesa.jogada > 0 && !dadosParaNovaVez;
const dadosDaVez = () => ({ valores: [...mesa.valores], segurados: [...mesa.segurados], jogada: mesa.jogada, casas: mesa.casas });
// (do banco, a lista pode chegar como objeto { 0: …, 1: … })
const comoLista = v => (Array.isArray(v) ? v : v && typeof v === "object" ? [0, 1, 2, 3, 4].map(i => v[i]) : null);
const vezGuardadaValida = d => {
  const valores = d && typeof d === "object" ? comoLista(d.valores) : null;
  return !!valores && valores.length === 5 && valores.every(f => Number.isInteger(f) && f >= 1 && f <= 6) &&
    Number.isInteger(d.jogada) && d.jogada >= 1 && d.jogada <= 3 && Number.isInteger(d.casas);
};

// A mesa de agora é de outra tabela (ou de antes de marcar algo por fora)?
function mesaDeOutraTabela() {
  if (!vezPelaMetade()) return false;
  if (mesa.dona === undefined) { mesa.dona = chaveDaMesa(); mesa.casas = casasMarcadas(); return false; } // (guardada antes desta versão)
  return mesa.dona !== chaveDaMesa() || mesa.casas !== casasMarcadas();
}

function guardarDadosDaSala() {
  if (!vezPelaMetade() || !/^sala:/.test(mesa.dona || "")) return;
  const todas = ler(CHAVE_DADOS_DAS_SALAS, {});
  for (const [codigo, d] of Object.entries(todas)) if (!d || !(Date.now() - d.em < 7 * 24 * 60 * 60 * 1000)) delete todas[codigo];
  todas[mesa.dona.slice(5)] = { ...dadosDaVez(), em: Date.now() };
  try { localStorage.setItem(CHAVE_DADOS_DAS_SALAS, JSON.stringify(todas)); } catch {}
}

// Voltando para a tabela de uma sala no meio da vez: os dados de antes (os
// guardados aqui ou os que a sala guardou), o que estiver mais adiante.
// daSala: os que a sala guardou (um, ou uma lista).
function retomarDadosDaSala(daSala = null) {
  if (!/^sala:/.test(mesa.dona || "")) return;
  const codigo = mesa.dona.slice(5);
  const todas = ler(CHAVE_DADOS_DAS_SALAS, {});
  const casas = casasMarcadas();
  const achados = [...[].concat(daSala), todas[codigo]].filter(d => vezGuardadaValida(d) && d.casas === casas).sort((a, b) => b.jogada - a.jogada);
  if (todas[codigo]) {
    delete todas[codigo];
    try { localStorage.setItem(CHAVE_DADOS_DAS_SALAS, JSON.stringify(todas)); } catch {}
  }
  const d = achados[0];
  if (!d) return;
  mesa.valores = [...comoLista(d.valores)];
  const segurados = comoLista(d.segurados);
  mesa.segurados = segurados ? segurados.map(Boolean) : [false, false, false, false, false];
  mesa.jogada = d.jogada;
  mesa.casas = casas;
}

// Entrando (ou voltando) numa sala: a vez pela metade desta sala continua (a
// deste aparelho ou a que a sala guardou, a que estiver mais adiante); dados de
// outra tabela não entram.
function dadosAoEntrarNaSala(daSala = null) {
  const aqui = vezPelaMetade() && mesa.dona === chaveDaMesa() && mesa.casas === casasMarcadas();
  if (aqui && ![].concat(daSala).some(d => vezGuardadaValida(d) && d.casas === mesa.casas && d.jogada > mesa.jogada)) return;
  novaVez(daSala);
}
let rolandoDados = false;
const PONTOS_DO_DADO = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

// ---------- desafio com os mesmos dados (a partida deste aparelho) ----------
// Enquanto a tabela é de um desafio, cada dado sai da semente do desafio, da vez
// (quantas casas já foram marcadas), da jogada (1ª a 3ª) e da posição do dado:
// quem segura os mesmos dados vê as mesmas faces. Só pelos dados do app, e o
// Desfazer só vale antes de rolar de novo (como na sala).
const CHAVE_DESAFIO_DA_TABELA = "yam-desafio-da-tabela";
function desafioDaTabela() {
  const d = ler(CHAVE_DESAFIO_DA_TABELA, null);
  return d && typeof d.codigo === "string" && typeof d.semente === "number" ? d : null;
}
function marcarDesafioDaTabela(d) {
  try {
    if (d) localStorage.setItem(CHAVE_DESAFIO_DA_TABELA, JSON.stringify(d));
    else localStorage.removeItem(CHAVE_DESAFIO_DA_TABELA);
  } catch {}
  atualizarFaixaDoDesafio();
}

const juntarNomesDoDesafio = nomes => {
  const l = (nomes || []).filter(Boolean);
  return l.length > 1 ? `${l.slice(0, -1).join(", ")} e ${l[l.length - 1]}` : (l[0] || "um amigo");
};

function atualizarFaixaDoDesafio() {
  const faixa = document.getElementById("faixa-desafio");
  if (!faixa) return;
  const d = desafioDaTabela();
  faixa.hidden = !d;
  if (d) faixa.innerHTML = `${icone("dado")}<span>Desafio com <strong></strong> · os mesmos dados para vocês</span>${icone("ajuda")}`;
  if (d) faixa.querySelector("strong").textContent = juntarNomesDoDesafio(d.contra);
}
atualizarFaixaDoDesafio(); // (ao abrir o app no meio de um desafio)

// Mistura de números (murmur3): o mesmo pedido dá sempre a mesma face.
function faceDoDesafio(semente, vez, jogada, dado) {
  let h = (semente ^ Math.imul(vez + 1, 0x9E3779B1) ^ Math.imul(jogada + 1, 0x85EBCA77) ^ Math.imul(dado + 1, 0xC2B2AE3D)) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x85EBCA6B);
  h ^= h >>> 13; h = Math.imul(h, 0xC2B2AE35);
  h ^= h >>> 16;
  return 1 + ((h >>> 0) % 6);
}

// Desafios novos (dados: 2): o número também depende de como a pessoa está
// (quais dados segurou, e com que números). Na mesma situação, cai igual para
// todos, e a 1ª rolagem de cada vez é sempre a mesma; segurando outros, cai
// outra coisa. Antes, o número de cada dado só dependia da vez e da jogada:
// quem jogava primeiro rolando todos os dados via tudo o que ia cair, e uma
// segunda conta (ou um amigo avisado) jogava sabendo o futuro.
function faceDoDesafioSegurando(semente, vez, jogada, dado, valores, segurados) {
  const situacao = segurados.reduce((s, seg, i) => s + (seg ? valores[i] : 0) * 7 ** i, 0);
  return faceDoDesafio((semente ^ Math.imul(situacao + 1, 0x27D4EB2F)) >>> 0, vez, jogada, dado);
}

function faceNova(dado) {
  const d = desafioDaTabela();
  if (!d) return sortearFace();
  if (d.dados === 2) return faceDoDesafioSegurando(d.semente, casasMarcadas(), mesa.jogada, dado, mesa.valores, mesa.segurados);
  return faceDoDesafio(d.semente, casasMarcadas(), mesa.jogada, dado);
}

// Antes de começar um desafio: não dá numa sala; a partida de agora vai para o
// histórico (pergunta antes). Devolve true se pode começar.
async function prepararParaDesafio() {
  const situacao = situacaoDoJogo();
  if (situacao === "sala") { await avisar("Saia da sala antes de jogar um desafio.", "Você está numa sala"); return false; }
  if (situacao === "andamento") {
    if (!await confirmar("Começar o desafio?", desafioDaTabela()
      ? "O desafio de agora fica como desistência: não dá para voltar a ele."
      : "A partida de agora fica em pausa no histórico: dá para continuar depois.", "Começar")) return false;
  }
  if (partidaTemValores(state)) salvarPartidaAtual();
  comecarNovaPartida();
  return true;
}

function iniciarDesafio({ codigo, semente, contra, dados }) {
  marcarDesafioDaTabela({ codigo, semente, contra: (contra || []).filter(Boolean), em: Date.now(), ...(dados === 2 ? { dados: 2 } : {}) });
  fecharFimDeJogo();
  mostrarTela("tela-jogo");
  ultimoAviso = Date.now();
  mostrarLegenda([`Desafio com ${juntarNomesDoDesafio(contra)}`,
    "Os dados são os mesmos para vocês: segurando os mesmos, cai igual. Só pelos dados do app (o Desfazer vale antes de rolar de novo)."],
    "", { texto: "Como funciona", fazer: () => abrirRegras("regras-desafio") });
}

// Largou o desafio pela metade (nova partida, sala…): conta como desistência.
function desistirDoDesafio() {
  const d = desafioDaTabela();
  if (!d) return;
  marcarDesafioDaTabela(null);
  if (partidaCompleta()) return;
  if (window.familia) familia.resultadoDoDesafio(d.codigo, calcularTotais(state).geral, true);
}

// ---------- dica de jogada ----------
// Em qualquer partida (sozinho, em sala ou no desafio), quem toca em "Ver dica"
// na janela dos dados fica sabendo o que fazer com os dados de agora: segurar
// quais e rolar de novo, ou marcar onde. A conta fica no dica.js: para cada um
// dos 252 jeitos de os dados caírem, o melhor em cada jogada; o resto da
// partida entra por uma rede neural que estima quantos pontos a tabela ainda
// rende (treinada em milhões de partidas simuladas: ver treino/), e antes de
// marcar a dica ainda olha a próxima vez inteira nas melhores casas.
const ALVO_DA_LINHA = { 9: "a Quadra", 10: "o Full", 11: "a Sequência menor", 12: "a Sequência maior", 13: "o MIN", 14: "o MAX", 15: "o YAM" };

function dicaDisponivel() {
  try {
    return mesa.jogada > 0 && !rolandoDados && !partidaCompleta();
  } catch { return false; }
}

// A dica só aparece quando a pessoa pede, e vale só para os dados de agora:
// rolou de novo ou marcou, volta o "Ver dica".
const chaveDaDica = () => `${mesa.valores.join("")}|${mesa.jogada}|${JSON.stringify(state)}`;
let dicaPedidaPara = "";
const dicaPedida = () => dicaDisponivel() && dicaPedidaPara === chaveDaDica();
function verDica() {
  if (!dicaDisponivel() || rolandoDados) return;
  dicaPedidaPara = chaveDaDica();
  desenharDados();
}

// O plano da vez (o melhor para cada jeito de os dados caírem) só muda com a tabela.
let planoDaDica = null;
let planoDaDicaPara = "";
function planoDaVez() {
  const para = JSON.stringify(state);
  if (para !== planoDaDicaPara) {
    const tab = Dica.daTabelaDoApp(state);
    planoDaDica = Dica.planejar(tab, Dica.notaPadrao()(tab));
    planoDaDicaPara = para;
  }
  return planoDaDica;
}

// Onde marcar estes dados: entre as 6 casas com a melhor nota, a que rende mais
// contando a próxima vez inteira depois dela (olhar adiante: 1 a 2 pontos a mais por partida).
const CASAS_OLHADAS = 6;
let marcacaoDaDicaPara = "", marcacaoDaDica = null;
function ondeMarcar(plano) {
  const para = `${planoDaDicaPara}|${mesa.valores.join("")}|${mesa.jogada === 1}`;
  if (para !== marcacaoDaDicaPara) {
    marcacaoDaDica = Dica.marcarOlhando(plano, mesa.valores, mesa.jogada === 1, Dica.notaPadrao(), CASAS_OLHADAS);
    marcacaoDaDicaPara = para;
  }
  return marcacaoDaDica;
}

// { tipo: "rolar", seguro, alvo } ou { tipo: "marcar", linha, col, valor } (ou null)
function calcularDica() {
  const plano = planoDaVez();
  if (!plano) return null;
  const d = Dica.decidir(plano, mesa.valores, mesa.jogada, true);
  return d.tipo === "marcar" ? { tipo: "marcar", ...ondeMarcar(plano) } : d;
}

function textoDaDica(d) {
  if (!d) return "";
  if (d.tipo === "rolar") {
    const resto = 5 - d.seguro.length;
    const alvo = d.alvo === null || d.alvo === undefined ? "" : `, ${textoDoAlvo(d, resto)}`;
    return d.seguro.length
      ? `Segure ${d.seguro.join(" ")} e role ${resto === 1 ? "o outro" : `os outros ${resto}`}${alvo}.`
      : `Role os 5 de novo${alvo}.`;
  }
  const casa = d.linha <= 5 ? String(d.linha + 1) : siglaDaCasa(d.linha);
  if (d.valor === 0) return `Risque o ${casa} na ${NOMES_COLUNAS[d.col]}: é o que menos perde agora.`;
  const garante = d.linha <= 5 && riscoParaOBonus(d.linha, d.col, d.valor).nivel === -1;
  return `Marque ${d.valor} no ${casa} na ${NOMES_COLUNAS[d.col]}${garante ? ": garante o bônus" : mesa.jogada < 3 ? ", sem rolar de novo" : ""}.`;
}

// O fim da dica de rolar: "para a linha do 5" (não "buscando o 5", que parecia
// pedir um dado 5), "buscando a Quadra" e, rolando um dado só, os números que
// servem: "buscando uma Sequência (1 ou 6)".
function textoDoAlvo(d, resto) {
  if (d.alvo <= 5) return `para a linha do ${d.alvo + 1}`;
  const linhas = d.sequencia ? [11, 12] : [d.alvo];
  const nome = d.sequencia ? "uma Sequência" : ALVO_DA_LINHA[d.alvo];
  if (resto !== 1 || d.alvo === 13 || d.alvo === 14) return `buscando ${nome}`;
  const servem = [1, 2, 3, 4, 5, 6].filter(f => linhas.some(l => valorDaJogada(l, [...d.seguro, f]) !== null));
  if (!servem.length || servem.length === 6) return `buscando ${nome}`;
  const lista = servem.length === 1 ? String(servem[0]) : `${servem.slice(0, -1).join(", ")} ou ${servem[servem.length - 1]}`;
  return `buscando ${nome} (${lista})`;
}

let dicaAgora = null;
let dicaCalculadaPara = "";

// A dica na janela dos dados: o botão da lâmpada (ao lado do Rolar) ou, depois
// de tocar nele, a dica. Só refaz a conta quando os dados ou a tabela mudam.
function desenharDica() {
  const caixa = document.getElementById("dados-dica");
  const ver = document.getElementById("dados-ver-dica");
  ver.hidden = dicaPedida();
  if (!dicaPedida()) {
    caixa.hidden = true;
    return;
  }
  const para = chaveDaDica();
  if (para !== dicaCalculadaPara) {
    dicaAgora = calcularDica();
    dicaCalculadaPara = para;
  }
  caixa.hidden = !dicaAgora;
  if (!dicaAgora) return;
  caixa.replaceChildren(icone_("lampada"), elemento("span", "", textoDaDica(dicaAgora)));
  if (dicaAgora.tipo === "rolar" && !jaSeguraADica()) {
    const usar = elemento("button", "link", "Segurar assim");
    usar.onclick = aplicarDica;
    caixa.appendChild(usar);
  }
}

const icone_ = nome => { const s = document.createElement("span"); s.className = "dica-icone"; s.innerHTML = icone(nome); return s; };

// Os dados segurados agora já são os da dica?
function jaSeguraADica() {
  const seguros = mesa.valores.filter((_, i) => mesa.segurados[i]).sort((a, b) => a - b).join("");
  return seguros === dicaAgora.seguro.join("");
}

function aplicarDica() {
  if (!dicaAgora || dicaAgora.tipo !== "rolar" || rolandoDados) return;
  const falta = [...dicaAgora.seguro];
  mesa.segurados = mesa.valores.map(f => {
    const i = falta.indexOf(f);
    if (i < 0) return false;
    falta.splice(i, 1);
    return true;
  });
  guardarMesa();
  desenharDados();
  avisarMesa();
}

function sortearFace() {
  const n = new Uint32Array(1);
  crypto.getRandomValues(n);
  return 1 + (n[0] % 6);
}

// Abrir os dados só mostra os dados (no começo da vez, a pessoa toca em Rolar).
function abrirDados() {
  if (dadosBloqueados()) return;
  if (!podeJogarAgora()) return;
  sairDoModoMarcar();
  if (dadosParaNovaVez || mesaDeOutraTabela()) novaVez();
  desenharDados();
  document.getElementById("janela-dados").hidden = false;
  ajustarBotoesDosDados();
}

function fecharDados() {
  document.getElementById("janela-dados").hidden = true;
}

function novaVez(daSala = null) {
  sairDoModoMarcar();
  guardarDadosDaSala(); // a vez pela metade de uma sala fica guardada
  mesa.jogada = 0;
  mesa.segurados = [false, false, false, false, false];
  dadosParaNovaVez = false;
  mesa.dona = chaveDaMesa();
  mesa.casas = casasMarcadas();
  retomarDadosDaSala(daSala);
  guardarMesa();
  atualizarBotaoDesfazer();
  desenharDados();
  avisarMesa();
}

// Quem já segurou um dado alguma vez não precisa mais do "toque nos dados..."
const CHAVE_JA_SEGUROU = "yam-ja-segurou";
function jaSegurouUmDado() {
  try { return localStorage.getItem(CHAVE_JA_SEGUROU) === "1"; } catch { return true; }
}

function segurarDado(i) {
  if (rolandoDados || mesa.jogada === 0) return; // depois da 3ª também (não muda nada, mas fica à vontade)
  if (!mesa.segurados[i] && !jaSegurouUmDado()) try { localStorage.setItem(CHAVE_JA_SEGUROU, "1"); } catch {}
  mesa.segurados[i] = !mesa.segurados[i];
  guardarMesa();
  desenharDados();
  avisarMesa();
}

// Sala com vez: os outros veem os dados de quem está jogando.
function avisarMesa() {
  if (window.familia) familia.mesaMudou();
}

function rolarDados() {
  if (rolandoDados) return;
  if (mesaDeOutraTabela()) novaVez();
  if (mesa.jogada >= 3) return;
  const soltos = [0, 1, 2, 3, 4].filter(i => !mesa.segurados[i]);
  if (soltos.length === 0) return;
  rolandoDados = true;
  dadosParaNovaVez = false;
  mesa.jogada++;
  mesa.dona = chaveDaMesa();
  mesa.casas = casasMarcadas();
  // o resultado sai já no começo e fica guardado (recarregar no meio não rola de novo)
  const resultado = mesa.valores.map((f, i) => (soltos.includes(i) ? faceNova(i) : f));
  try {
    localStorage.setItem(CHAVE_MESA, JSON.stringify({ ...mesa, valores: resultado, novaVez: false }));
  } catch {}
  if (window.familia) familia.mesaMudou(resultado); // na sala, os outros já começam a ver rolar
  // o cubo de cada dado gira no ar até a face sorteada ficar de frente
  mesa.valores = [...resultado];
  desenharDados(soltos);
  vibrar([12, 50, 12, 50, 12]);
  tocar("rolar");
  setTimeout(() => {
    rolandoDados = false;
    guardarMesa();
    desenharDados();
    vibrar(30);
    avisarMesa();
  }, 700); // 0,62 s da queda + até 40 ms de atraso de cada dado
}

// Quanto os dados valem numa linha da tabela (mesmas regras de valoresPossiveis);
// null quando não valem nada ali (aí só riscando).
function valorDaJogada(linha, dados) {
  const qtd = [0, 0, 0, 0, 0, 0, 0];
  dados.forEach(f => qtd[f]++);
  const soma = dados.reduce((a, b) => a + b, 0);
  const iguais = n => qtd.findIndex((q, f) => f > 0 && q === n);
  const ordenados = [...dados].sort().join("");
  if (linha <= 5) return qtd[linha + 1] ? (linha + 1) * qtd[linha + 1] : null;
  switch (linha) {
    case 9:  return iguais(4) > 0 ? 20 + 4 * iguais(4) : null; // Quadra: exatamente 4 iguais
    case 10: return qtd.includes(3) && qtd.includes(2) ? 30 + soma : null;
    case 11: return ordenados === "12345" ? 50 : null;
    case 12: return ordenados === "23456" ? 60 : null;
    case 13:
    case 14: return soma;
    case 15: return iguais(5) > 0 ? 50 + 5 * iguais(5) : null;
  }
  return null;
}

// Casas onde dá para marcar estes dados agora: { "linha-coluna": valor }.
function casasParaMarcar(dados) {
  const casas = {};
  for (const linha of LINHAS_JOGO) {
    const valor = valorDaJogada(linha, dados);
    if (valor === null) continue;
    for (const col of colunasLivres(linha, valor)) casas[`${linha}-${col}`] = valor;
  }
  return casas;
}

// ---------- marcar pelos dados ----------
// "Marcar" fecha os dados e destaca na tabela as casas onde a jogada pode ir,
// já com o valor de cada uma. Um toque na casa marca (como se tivesse digitado).
// "— Riscar" troca os destaques pelas casas vazias: um toque risca (0, aparece —).
// Se a jogada não cabe em lugar nenhum, já abre riscando.

let casasMarcaveis = null; // { "linha-coluna": valor } enquanto a pessoa escolhe
let riscandoPelosDados = false;

// Casas vazias que dá para riscar (riscar pode em qualquer casa, a qualquer hora).
function casasParaRiscar() {
  const casas = {};
  for (const linha of LINHAS_JOGO) {
    for (let col = 0; col < COLUNAS; col++) if (!preenchida(linha, col)) casas[`${linha}-${col}`] = 0;
  }
  return casas;
}

function marcarPelosDados(riscar = false) {
  const valores = casasParaMarcar(mesa.valores);
  const temValores = Object.keys(valores).length > 0;
  riscar = riscar || !temValores;
  const casas = riscar ? casasParaRiscar() : valores;
  if (!Object.keys(casas).length) return; // tabela cheia
  fecharDados();
  casasMarcaveis = casas;
  riscandoPelosDados = riscar;

  // a casa da dica fica mais forte, se a pessoa pediu a dica para estes dados
  const daDica = dicaPedida() && planoDaVez() ? ondeMarcar(planoDaVez()) : null;
  const naDica = daDica && `${daDica.linha}-${daDica.col}`;
  const sugerida = naDica && (daDica.valor === 0) === riscar && casas[naDica] !== undefined ? naDica : null;
  destacarCasasMarcaveis(sugerida);

  const dadosNaBarra = document.getElementById("marcar-dados");
  dadosNaBarra.innerHTML = mesa.valores.map(f => dadoMini(f)).join("");
  dadosNaBarra.setAttribute("aria-label", `Dados: ${mesa.valores.join(", ")}`);
  document.getElementById("marcar-texto").textContent = riscar ? "Riscar qual?" : "Onde marcar?";
  const trocar = document.getElementById("marcar-trocar");
  rotular(trocar, riscar ? "lapis" : "riscar", riscar ? "Valores" : "Riscar");
  trocar.hidden = riscar && !temValores; // nada para marcar: só dá para riscar
  const barra = document.getElementById("barra-marcar");
  barra.classList.toggle("riscando", riscar);
  barra.hidden = false;
  const alvo = body.querySelector(sugerida ? `[data-key="${sugerida}"]` : "td.pode-marcar");
  if (alvo) alvo.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

// Botão da barra: alterna entre marcar valores e riscar.
function trocarMarcarRiscar() {
  marcarPelosDados(!riscandoPelosDados);
}

function destacarCasasMarcaveis(sugerida = null) {
  body.classList.toggle("modo-marcar", !!casasMarcaveis);
  body.querySelectorAll("td[data-key]").forEach(td => {
    const valor = casasMarcaveis ? casasMarcaveis[td.dataset.key] : undefined;
    td.classList.toggle("pode-marcar", valor !== undefined);
    td.classList.toggle("riscar", valor !== undefined && riscandoPelosDados);
    td.classList.toggle("sugerida", valor !== undefined && td.dataset.key === sugerida);
    const input = td.querySelector("input");
    if (input) input.placeholder = valor === undefined ? "" : exibir(String(valor));
  });
}

function sairDoModoMarcar() {
  if (!casasMarcaveis) return;
  casasMarcaveis = null;
  riscandoPelosDados = false;
  destacarCasasMarcaveis();
  document.getElementById("barra-marcar").hidden = true;
}

function marcarCasa(key, valor) {
  const numero = String(valor);
  const antes = state[key] ?? "";
  sairDoModoMarcar();
  registrarJogada(key, antes, numero, true);
  update(key, numero);
  const input = body.querySelector(`[data-key="${key}"] input`);
  if (input) input.value = exibir(numero);
  piscarCasa(key);
  vibrar(15);
  tocar("marcar");
  comemorarJogada(key, antes, numero);
  avisarSala();
  verificarFimDeJogo();
}

body.addEventListener("click", evento => {
  if (!casasMarcaveis) return;
  if (mesaDeOutraTabela()) { sairDoModoMarcar(); return; } // (dados de outra tabela)
  const td = evento.target.closest("td[data-key]");
  if (td && td.dataset.key in casasMarcaveis) marcarCasa(td.dataset.key, casasMarcaveis[td.dataset.key]);
});

// Colunas onde dá para marcar `valor` na linha agora: casa vazia, na ordem da
// descida/subida, MIN < MAX, e o Seco (S) só na 1ª jogada.
function colunasLivres(linha, valor) {
  return [0, 1, 2, 3].filter(col =>
    !preenchida(linha, col) &&
    (col !== 3 || mesa.jogada === 1) &&
    validar(`${linha}-${col}`, String(valor)) === null);
}

// Referência de cada número (soma 60): com ela em todas as linhas, o bônus sai certinho.
const REFERENCIA_BONUS = [2, 4, 9, 12, 15, 18];

// Quanto marcar `valor` na linha (1 a 6) da coluna arrisca o bônus de +30.
// nivel: -1 garante o bônus, 0 nada a perder (já garantido ou já perdido),
// 1 continua em dia com a referência, 2 fica atrás dela, 3 perde o bônus.
// folga: quanto fica acima (+) ou abaixo (-) da referência.
function riscoParaOBonus(linha, col, valor) {
  const total1 = somaColuna(state, col, 0, 5);
  const outras = [0, 1, 2, 3, 4, 5].filter(l => l !== linha && !preenchida(l, col));
  const maximo = outras.reduce((s, l) => s + 5 * (l + 1), 0);
  if (total1 >= META_BONUS || total1 + maximo + 5 * (linha + 1) < META_BONUS) return { nivel: 0, folga: 0 };
  const depois = total1 + valor;
  if (depois >= META_BONUS) return { nivel: -1, folga: 0 };
  if (depois + maximo < META_BONUS) return { nivel: 3, folga: depois + maximo - META_BONUS };
  const folga = depois + outras.reduce((s, l) => s + REFERENCIA_BONUS[l], 0) - META_BONUS;
  return { nivel: folga >= 0 ? 1 : 2, folga };
}

// ---------- dados em 3D ----------
// Cada dado é um cubo com as seis faces; a do número sorteado fica de frente.
// O giro de cada dado (graus) fica guardado: a próxima rolagem continua dele.
const FACE_DE_FRENTE = { 1: [0, 0], 2: [-90, 0], 3: [0, -90], 4: [0, 90], 5: [90, 0], 6: [0, 180] };
const giroDosDados = [0, 1, 2, 3, 4].map(() => ({ x: 0, y: 0, z: 0 }));
const proximoQuadro = f => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(f) : setTimeout(f, 16));
const agoraMs = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());

// O dado girando é desenhado pelo próprio app, quadro a quadro, num canvas: um
// cubo de quinas redondas (o mesmo arredondado do dado parado) feito de faces
// retas, arestas curvas e cantos. Como só os lados virados para quem olha são
// desenhados, não sobra fresta nem lado sumido, em qualquer navegador.
// Coordenadas a partir do centro do dado: x para a direita, y para baixo, z
// para quem olha (as mesmas do CSS).
const LADO_DO_DADO = 54, RAIO_DA_QUINA = 14, PARTES_DA_CURVA = 4;
const MALHA_DO_DADO = (() => {
  const h = LADO_DO_DADO / 2, R = RAIO_DA_QUINA, M = h - R, P = PARTES_DA_CURVA;
  const mais = (a, b) => a.map((v, i) => v + b[i]);
  const menos = (a, b) => a.map((v, i) => v - b[i]);
  const vezes = (a, k) => a.map(v => v * k);
  const cruz = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const ponto3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = a => vezes(a, 1 / Math.hypot(...a));
  const poligonos = [];
  const juntar = pts => {
    const centro = vezes(pts.reduce(mais, [0, 0, 0]), 1 / pts.length);
    let n = unit(cruz(menos(pts[1], pts[0]), menos(pts[2], pts[0])));
    if (ponto3(n, centro) < 0) n = vezes(n, -1);
    poligonos.push({ pts, n, centro });
  };
  // as faces, do mesmo jeito que o CSS as põe (lado-1 a lado-6): ponto (u, v) da face
  const FACES = {
    1: (u, v) => [u, v, h], 6: (u, v) => [-u, v, -h], 3: (u, v) => [h, v, -u],
    4: (u, v) => [-h, v, u], 2: (u, v) => [u, -h, v], 5: (u, v) => [u, h, -v]
  };
  const pontos = {};
  const passo = (LADO_DO_DADO - 16) / 3; // a grade dos pontos do dado parado (38 px em 3)
  for (const [f, F] of Object.entries(FACES)) {
    juntar([F(-M, -M), F(M, -M), F(M, M), F(-M, M)]);
    const eu = menos(F(1, 0), F(0, 0)), ev = menos(F(0, 1), F(0, 0));
    pontos[f] = PONTOS_DO_DADO[f].map(p => {
      const c = F(((p % 3) - 1) * passo, (Math.floor(p / 3) - 1) * passo);
      return [...Array(14)].map((_, k) => {
        const g = (k / 14) * 2 * Math.PI;
        return mais(c, mais(vezes(eu, 4.5 * Math.cos(g)), vezes(ev, 4.5 * Math.sin(g))));
      });
    });
  }
  const sinais = [-1, 1];
  const angulos = [...Array(P + 1)].map((_, k) => Math.atan2(k, P - k));
  // arestas: ao longo do eixo a, na quina dos sinais sb (eixo b) e sc (eixo c)
  for (let a = 0; a < 3; a++) {
    const [b, c] = [0, 1, 2].filter(e => e !== a);
    for (const sb of sinais) for (const sc of sinais) {
      const p = (va, g) => { const q = [0, 0, 0]; q[a] = va; q[b] = sb * (M + R * Math.cos(g)); q[c] = sc * (M + R * Math.sin(g)); return q; };
      for (let k = 0; k < P; k++) juntar([p(-M, angulos[k]), p(M, angulos[k]), p(M, angulos[k + 1]), p(-M, angulos[k + 1])]);
    }
  }
  // cantos: o pedaço de esfera entre as três arestas, numa malha de triângulos
  for (const sx of sinais) for (const sy of sinais) for (const sz of sinais) {
    const O = [sx * M, sy * M, sz * M];
    const no = (i, j) => mais(O, vezes(unit([sx * (P - i - j), sy * i, sz * j]), R));
    for (let i = 0; i < P; i++) for (let j = 0; i + j < P; j++) {
      juntar([no(i, j), no(i + 1, j), no(i, j + 1)]);
      if (i + j < P - 1) juntar([no(i + 1, j), no(i + 1, j + 1), no(i, j + 1)]);
    }
  }
  return { poligonos, pontos, faces: Object.fromEntries(Object.entries(FACES).map(([f, F]) => [f, unit(F(0, 0))])) };
})();

// Gira um ponto como o CSS faria com rotateZ(z) rotateX(x) rotateY(y).
function matrizDoGiro(g) {
  const r = v => (v * Math.PI) / 180;
  const [cz, sz, cx, sx, cy, sy] = [Math.cos(r(g.z)), Math.sin(r(g.z)), Math.cos(r(g.x)), Math.sin(r(g.x)), Math.cos(r(g.y)), Math.sin(r(g.y))];
  const Z = [[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]], X = [[1, 0, 0], [0, cx, -sx], [0, sx, cx]], Y = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]];
  const vezesM = (A, B) => A.map(l => [0, 1, 2].map(j => l[0] * B[0][j] + l[1] * B[1][j] + l[2] * B[2][j]));
  const m = vezesM(vezesM(Z, X), Y);
  return p => [0, 1, 2].map(i => m[i][0] * p[0] + m[i][1] * p[1] + m[i][2] * p[2]);
}

// Desenha o dado no giro g; "tom" (0 a 1) é quanto aparece a luz e sombra do volume.
const TELA_DO_DADO = 100, DISTANCIA_DO_OLHO = 400;
const LUZ_DO_DADO = (() => { const l = [-0.35, -0.55, 0.76], n = Math.hypot(...l); return l.map(v => v / n); })();
function desenharDadoGirando(ctx, g, cores, tom) {
  const h = LADO_DO_DADO / 2, meio = TELA_DO_DADO / 2, D = DISTANCIA_DO_OLHO;
  const girar = matrizDoGiro(g);
  const tela = p => { const q = girar(p); const s = D / (D - (q[2] - h)); return [meio + q[0] * s, meio + q[1] * s, q[2] - h]; };
  const olhando = (n, c) => { const nq = girar(n), cq = girar(c); return nq[0] * -cq[0] + nq[1] * -cq[1] + nq[2] * (D + h - cq[2]) > 0; };
  ctx.clearRect(0, 0, TELA_DO_DADO, TELA_DO_DADO);
  ctx.lineJoin = "round";
  ctx.lineWidth = 0.8; // o contorno na mesma cor cobre a emenda entre as partes
  const caminho = pts => { ctx.beginPath(); pts.forEach((p, k) => { const [x, y] = tela(p); if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.closePath(); };
  for (const pol of MALHA_DO_DADO.poligonos) {
    if (!olhando(pol.n, pol.centro)) continue;
    const nq = girar(pol.n);
    const escuro = tom * 0.13 * (1 - Math.max(0, nq[0] * LUZ_DO_DADO[0] + nq[1] * LUZ_DO_DADO[1] + nq[2] * LUZ_DO_DADO[2]));
    const cor = `rgb(${cores.dado.map(v => Math.round(v * (1 - escuro))).join(",")})`;
    caminho(pol.pts);
    ctx.fillStyle = cor;
    ctx.strokeStyle = cor;
    ctx.fill();
    ctx.stroke();
  }
  // os pontos: só nos lados bem virados para quem olha (aparecem aos poucos,
  // para não riscarem a borda quando o lado está quase de perfil)
  ctx.fillStyle = cores.pinta;
  for (const [f, n] of Object.entries(MALHA_DO_DADO.faces)) {
    const nq = girar(n), cq = girar(n.map(v => v * h));
    const olho = [-cq[0], -cq[1], D + h - cq[2]], dist = Math.hypot(...olho);
    const frente = (nq[0] * olho[0] + nq[1] * olho[1] + nq[2] * olho[2]) / dist;
    if (frente < 0.2) continue;
    ctx.globalAlpha = Math.min(1, (frente - 0.2) / 0.25);
    for (const pip of MALHA_DO_DADO.pontos[f]) { caminho(pip); ctx.fill(); }
  }
  ctx.globalAlpha = 1;
}

// As cores do dado (as mesmas do CSS: marfim, vermelho, preto ou azul, claro ou escuro).
function coresDoDado(ctx, el) {
  const estilo = typeof getComputedStyle === "function" ? getComputedStyle(el) : { getPropertyValue: () => "" };
  const rgb = css => {
    ctx.fillStyle = "#000";
    ctx.fillStyle = (css || "").trim() || "#fffdf6";
    const hex = String(ctx.fillStyle);
    const m = hex.match(/^#([0-9a-f]{6})$/i);
    if (m) return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
    const n = hex.match(/[\d.]+/g);
    return n && n.length >= 3 ? n.slice(0, 3).map(Number) : [255, 253, 246];
  };
  return { dado: rgb(estilo.getPropertyValue("--dado")), pinta: (estilo.getPropertyValue("--dado-pinta") || "#2a1d0e").trim() };
}

// Faz o dado girar de "de" até "ate" em "duracao" ms (depois de "atraso" ms).
function animarDadoGirando(tela, de, ate, atraso, duracao) {
  try {
    desenharGiroNaTela(tela, de, ate, atraso, duracao);
  } catch {} // se o desenho falhar, a jogada segue (o dado aparece quando assenta)
}

function desenharGiroNaTela(tela, de, ate, atraso, duracao) {
  const ctx = tela.getContext && tela.getContext("2d");
  if (!ctx) return;
  const dpr = Math.min(3, (typeof devicePixelRatio === "number" && devicePixelRatio) || 1);
  tela.width = TELA_DO_DADO * dpr;
  tela.height = TELA_DO_DADO * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const cores = coresDoDado(ctx, tela);
  const calmo = menosMovimento();
  const inicio = agoraMs() + atraso;
  const quadro = () => {
    if (!tela.isConnected && agoraMs() > inicio) return;
    const t = calmo ? 1 : Math.min(1, Math.max(0, (agoraMs() - inicio) / duracao));
    const e = 1 - Math.pow(1 - t, 3); // começa rápido e assenta devagar
    const g = { x: de.x + (ate.x - de.x) * e, y: de.y + (ate.y - de.y) * e, z: de.z + (ate.z - de.z) * e };
    try { desenharDadoGirando(ctx, g, cores, 1 - Math.max(0, (t - 0.55) / 0.45)); } catch { return; } // a sombra some no fim
    if (t < 1) proximoQuadro(quadro);
  };
  quadro();
}

// O giro mais perto do atual que deixa a face de frente (com voltas inteiras a mais ao rolar).
function giroParaFace(face, atual, voltas = { x: 0, y: 0, z: 0 }) {
  const [ax, ay] = FACE_DE_FRENTE[face];
  const perto = (de, alvo) => alvo + 360 * Math.round((de - alvo) / 360);
  return {
    x: perto(atual.x, ax) + 360 * voltas.x,
    y: perto(atual.y, ay) + 360 * voltas.y,
    z: 360 * Math.round(atual.z / 360) + 360 * voltas.z
  };
}

// Quando o cubo termina de girar (já de face para cima, ainda no ar) e vira o
// dado de sempre, que termina a queda e quica (o giro de 0,25 s, no CSS).
const GIRO_ATE_TROCAR = 255;

// (pelo teclado) quem apertou Rolar volta para ele quando os dados param
let focoNoRolar = false;

function desenharDados(rolando = []) {
  const area = document.getElementById("dados-mesa");
  const comFoco = [...area.children].indexOf(document.activeElement); // o dado com o foco: continua com ele
  area.innerHTML = "";
  const pontos = (alvo, face) => {
    for (let p = 0; p < 9; p++) {
      const ponto = document.createElement("i");
      if (PONTOS_DO_DADO[face].includes(p)) ponto.className = "on";
      alvo.appendChild(ponto);
    }
  };
  const novoDado = (valor, i) => {
    const dado = document.createElement("button");
    dado.className = "dado";
    if (mesa.segurados[i]) {
      dado.classList.add("segurado");
      dado.insertAdjacentHTML("beforeend", `<span class="dado-trava" aria-hidden="true">${icone("cadeado")}</span>`);
    }
    if (mesa.jogada === 0) dado.classList.add("parado");
    dado.setAttribute("aria-label", `Dado ${valor}${mesa.segurados[i] ? ", segurado" : ""}`);
    dado.onclick = () => segurarDado(i);
    return dado;
  };
  mesa.valores.forEach((valor, i) => {
    const dado = novoDado(valor, i);
    const antes = giroDosDados[i];

    if (!rolando.includes(i)) {
      // parado: o desenho de sempre, só a face do número
      giroDosDados[i] = giroParaFace(valor, antes);
      pontos(dado, valor);
      area.appendChild(dado);
      return;
    }

    // rolando: o dado em 3D, desenhado quadro a quadro, sai do giro de antes e dá
    // voltas no ar até a face sorteada ficar de frente (mesa.valores já é o resultado)
    const sombra = document.createElement("span");
    sombra.className = "dado-sombra";
    const pulo = document.createElement("span");
    pulo.className = "dado-pulo";
    const tela = document.createElement("canvas");
    tela.className = "dado-tela";
    tela.setAttribute("aria-hidden", "true");
    pulo.appendChild(tela);
    dado.append(sombra, pulo);

    const lado = () => (Math.random() < 0.5 ? -1 : 1);
    const voltas = { x: lado(), y: Math.random() < 0.6 ? lado() : 0, z: Math.random() < 0.5 ? 0 : lado() };
    giroDosDados[i] = giroParaFace(valor, antes, voltas);
    const atraso = Math.floor(Math.random() * 40);
    dado.classList.add("rolando");
    dado.style.setProperty("--de-x", `${Math.round(Math.random() * 60 - 30)}px`); // vem de cima, um pouco de lado
    dado.style.setProperty("--atraso", `${atraso}ms`); // cada dado num tempo
    area.appendChild(dado);
    animarDadoGirando(tela, antes, giroDosDados[i], atraso, GIRO_ATE_TROCAR - 5);
    // parou de girar, de face para cima: vira o dado de sempre, que termina a queda e quica
    setTimeout(() => {
      if (!dado.isConnected) return;
      const assentado = novoDado(valor, i);
      assentado.classList.add("quicando");
      assentado.style.setProperty("--de-x", dado.style.getPropertyValue("--de-x"));
      pontos(assentado, valor);
      const tinhaFoco = document.activeElement === dado;
      dado.replaceWith(assentado);
      if (tinhaFoco) assentado.focus({ preventScroll: true });
    }, atraso + GIRO_ATE_TROCAR);
  });

  // uma linha só (a janela é baixa, para a tabela aparecer): a jogada e a soma;
  // "toque nos dados..." só até a pessoa segurar um dado pela primeira vez
  const status = document.getElementById("dados-status");
  const botao = document.getElementById("dados-rolar");
  if (rolando.length && document.activeElement === botao) focoNoRolar = true; // (rolando, ele fica desligado)
  if (mesa.jogada === 0) {
    status.textContent = "Toque em Rolar para começar a sua vez.";
    rotular(botao, "dado", "Rolar");
  } else {
    const soma = rolando.length ? "" : ` · soma ${mesa.valores.reduce((a, b) => a + b, 0)}`;
    const jogada = mesa.jogada === 1 ? "1ª jogada · vale no Seco" : `${mesa.jogada}ª jogada de 3`;
    const ensinar = mesa.jogada < 3 && !jaSegurouUmDado() ? "\nToque nos dados que quer segurar." : "";
    status.textContent = jogada + soma + ensinar;
    if (mesa.jogada < 3) {
      rotular(botao, "dado", "Rolar");
      botao.appendChild(elemento("span", "rolar-qual", ` (${mesa.jogada + 1}ª)`));
    } else botao.textContent = "Fim da vez";
  }
  botao.disabled = mesa.jogada >= 3 || rolandoDados || mesa.segurados.every(Boolean);
  reagirNosDados(rolando.length > 0);

  // Marcar: depois de rolar (se a jogada não cabe em lugar nenhum, vira
  // "— Riscar"); vira o botão principal quando não dá mais para rolar (3ª jogada)
  const marcar = document.getElementById("dados-marcar");
  marcar.hidden = mesa.jogada === 0 || rolando.length > 0 || !Object.keys(casasParaRiscar()).length;
  if (!marcar.hidden) {
    if (Object.keys(casasParaMarcar(mesa.valores)).length) rotular(marcar, "lapis", "Marcar");
    else rotular(marcar, "riscar", "Riscar");
  }
  const fim = mesa.jogada >= 3;
  marcar.className = fim ? "principal" : "";
  botao.className = fim ? "" : "principal";
  botao.hidden = fim && !marcar.hidden;

  // a dica (ou o botão da lâmpada, ao lado do Rolar)
  if (dicaDisponivel() && !rolando.length) desenharDica();
  else {
    document.getElementById("dados-dica").hidden = true;
    document.getElementById("dados-ver-dica").hidden = true;
  }
  ajustarBotoesDosDados();

  if (comFoco >= 0 && area.children[comFoco]) area.children[comFoco].focus({ preventScroll: true });
  if (focoNoRolar && !rolando.length) {
    focoNoRolar = false;
    const livre = [botao, marcar].find(b => !b.hidden && !b.disabled), ativo = document.activeElement;
    if (livre && (!ativo || ativo === document.body || ativo === botao)) livre.focus({ preventScroll: true });
  }
}

// Rolar, Marcar e a lâmpada numa fileira: se o texto não cabe (celular estreito,
// letra maior), tira os ícones; se nem assim, o "(2ª)" do Rolar.
function ajustarBotoesDosDados() {
  const fileira = document.querySelector("#janela-dados .fim-acoes");
  if (!fileira || !fileira.offsetWidth) return;
  fileira.classList.remove("apertada", "mais-apertada");
  const vaza = () => [...fileira.children].some(b => !b.hidden && b.scrollWidth > b.clientWidth + 1);
  if (vaza()) fileira.classList.add("apertada");
  if (vaza()) fileira.classList.add("mais-apertada");
  subirAFolha();
}

// Com a bandeja aberta, a folha sobe o quanto precisar (o CSS só usa isto no celular)
// para a última casa jogável, a do YAM, não ficar atrás dela.
function subirAFolha() {
  const tela = document.getElementById("tela-jogo"), caixa = document.querySelector("#janela-dados .caixa-dados");
  const folha = tela.querySelector(".tabela"), linha = body.children[15];
  if (!caixa || !caixa.offsetHeight || !folha || !linha) return;
  const cabe = folha.scrollHeight <= folha.clientHeight + 1; // (a que rola, a pessoa rola)
  const fimDaCasa = tela.offsetTop + folha.offsetTop + linha.offsetTop + linha.offsetHeight;
  const sobe = cabe ? Math.max(0, Math.min(folha.offsetTop, fimDaCasa - caixa.offsetTop + 10)) : 0;
  tela.style.setProperty("--sobe", `${Math.round(sobe)}px`);
}

// A cara do personagem num lugar da tela: feliz, rindo, bravo, triste, susto ou dorme.
function mudarCara(caixa, cara) {
  const desenho = caixa && caixa.querySelector("use");
  if (desenho && desenho.getAttribute("href") !== `#cara-${cara}`) desenho.setAttribute("href", `#cara-${cara}`);
}

// O recado do Ranking e de Amigos sai da boca do personagem: esperando, dormindo
// (ainda não tem nada) ou triste (deu erro).
function falar(onde, texto) {
  document.getElementById(`${onde}-status`).textContent = texto;
  mudarCara(document.getElementById(`${onde}-cara`),
    /^Carregando/.test(texto) ? "feliz" : /internet|servidor|Não deu|de novo/.test(texto) ? "triste" : "dorme");
}

// Na bandeja, ele torce enquanto os dados rolam, ri no YAM e fica triste quando
// não sobrou onde marcar.
function reagirNosDados(rolando) {
  const caixa = document.getElementById("espia-dados");
  if (!caixa) return;
  const yam = mesa.jogada > 0 && mesa.valores.every(v => v === mesa.valores[0]);
  const semLugar = mesa.jogada >= 3 && !Object.keys(casasParaMarcar(mesa.valores)).length;
  const cara = rolando ? "susto" : yam ? "rindo" : semLugar ? "triste" : "feliz";
  mudarCara(caixa, cara);
  if (yam && !rolando) reanimar(caixa, "pulando");
}

// ---------- sem zoom ----------
// O CSS (touch-action) não basta em todo lugar, principalmente no iPhone, que
// também não obedece ao user-scalable=no no Safari. Com dois dedos, ele avisa pelos
// eventos "gesture…": barrados aqui, a tela não amplia nem encolhe. O recorte da
// foto não usa esses eventos, e continua aproximando com dois dedos.
for (const gesto of ["gesturestart", "gesturechange", "gestureend"]) {
  document.addEventListener(gesto, evento => evento.preventDefault(), { passive: false });
}

// Toque duplo: um 2º toque rápido no mesmo ponto ainda dava zoom. Aqui esse 2º
// toque vira um clique normal, sem zoom. Campos de digitar ficam de fora (não dão
// zoom: letra de 16px ou mais), e arrastar para rolar não muda nada.
let ultimoToque = 0;
let inicioDoToque = null;

document.addEventListener("touchstart", evento => {
  const t = evento.touches;
  inicioDoToque = t.length === 1 ? { x: t[0].clientX, y: t[0].clientY } : null;
}, { passive: true });

document.addEventListener("touchend", evento => {
  const t = evento.changedTouches[0];
  const parado = inicioDoToque && t && evento.touches.length === 0 &&
    Math.hypot(t.clientX - inicioDoToque.x, t.clientY - inicioDoToque.y) < 10;
  const agora = Date.now();
  const segundoToque = parado && agora - ultimoToque < 350;
  ultimoToque = parado ? agora : 0;
  const alvo = evento.target;
  if (!segundoToque || !(alvo instanceof Element) || alvo.closest("input, textarea, select")) return;
  evento.preventDefault(); // sem zoom...
  if (typeof alvo.click === "function") alvo.click(); // ...mas o toque conta
  else alvo.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}, { passive: false });

// ---------- a página sempre no lugar ----------
// A página não rola, mas ao tocar numa casa o iPhone empurra tudo um pouco para
// cima (para mostrar o teclado) e às vezes não devolve. Com a página "rolada",
// o iPhone embaça a faixa logo abaixo da hora e da bateria, justo onde fica o
// topo do jogo. Quando o teclado fecha (ou a página sai do lugar sem ninguém
// digitando), ela volta para o lugar.
function digitandoTexto() {
  const ativo = document.activeElement;
  return !!ativo && ativo.matches("input, textarea, select");
}

function voltarPaginaAoLugar() {
  if (digitandoTexto()) return;
  if (window.scrollY || window.scrollX || document.documentElement.scrollTop || document.body.scrollTop) {
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }
}

document.addEventListener("focusout", () => setTimeout(voltarPaginaAoLugar, 60));
document.addEventListener("touchend", () => setTimeout(voltarPaginaAoLugar, 400), { passive: true });
window.addEventListener("scroll", voltarPaginaAoLugar, { passive: true });
if (window.visualViewport) window.visualViewport.addEventListener("resize", () => setTimeout(voltarPaginaAoLugar, 60));
window.addEventListener("pageshow", voltarPaginaAoLugar);
document.addEventListener("visibilitychange", () => { if (!document.hidden) voltarPaginaAoLugar(); });

// Pede ao navegador para não apagar os dados do app por falta de espaço ou de uso.
if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persist().catch(() => {});
}

mostrarTotalOculto();
buildTable();

// ---------- versão nova ----------
// Com o app aberto (ou deixado em segundo plano), confere se saiu versão nova
// ao voltar para ele e a cada 2 min; se saiu, oferece atualizar com um toque.
async function conferirVersaoNova() {
  if (navigator.onLine === false) return;
  try {
    const resposta = await fetch(`service-worker.js?v=${Date.now()}`, { cache: "no-store" });
    const nova = Number((String(await resposta.text()).match(/yam-cache-v(\d+)/) || [])[1]);
    if (nova > VERSAO) document.getElementById("aviso-versao").hidden = false;
  } catch {}
}

// Ao voltar para o app, confere na hora e de novo uns segundos depois (logo ao
// voltar, a internet do celular às vezes ainda não está pronta).
function conferirAoVoltar() {
  conferirVersaoNova();
  setTimeout(conferirVersaoNova, 5000);
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") conferirAoVoltar();
});
window.addEventListener("pageshow", evento => { if (evento.persisted) conferirAoVoltar(); });
window.addEventListener("online", conferirVersaoNova);
window.addEventListener("focus", conferirVersaoNova);
// com o app aberto na tela, confere a cada 2 min (o arquivo é pequeno); e logo depois
// de abrir: com a internet lenta, ele abre da cópia guardada, que pode ser a de antes
const timersVersao = [
  setInterval(() => { if (document.visibilityState !== "hidden") conferirVersaoNova(); }, 2 * 60 * 1000),
  setTimeout(conferirVersaoNova, 6000)
];

// "Atualizar": busca a versão nova do service worker e abre o app num endereço
// novo. Os arquivos têm a versão no endereço (app.js?v=57), então a página nova
// nunca usa uma cópia velha guardada no celular. Antes de recarregar, espera a
// versão nova terminar de se instalar: recarregar no meio da troca deixava o
// iPhone sem o app.js (tela com a tabela vazia). O endereço leva a versão que
// estava aberta: instalada, a nova abre da cópia dela, mesmo com a internet lenta.
async function atualizarApp() {
  const botao = document.getElementById("botao-atualizar");
  botao.disabled = true;
  rotular(botao, "atualizar", "Atualizando…");
  const ate = ms => new Promise(r => setTimeout(r, ms));
  try {
    const registro = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (registro) {
      await Promise.race([registro.update(), ate(4000)]);
      await Promise.race([versaoNovaInstalada(registro), ate(10000)]);
    }
  } catch {}
  await tirarEntradas();
  location.replace(`${location.pathname}?atualizado=${VERSAO}&em=${Date.now()}`);
}

function versaoNovaInstalada(registro) {
  const nova = registro.installing || registro.waiting;
  if (!nova) return Promise.resolve();
  return new Promise(pronto => {
    const ver = () => { if (nova.state === "activated" || nova.state === "redundant") pronto(); };
    nova.addEventListener("statechange", ver);
    ver();
  });
}

// voltou de "Atualizar": limpa o endereço
try {
  if (new URLSearchParams(location.search).has("atualizado")) history.replaceState(null, "", location.pathname);
} catch {}
for (const timer of timersVersao) if (timer && timer.unref) timer.unref(); // (nos testes, não seguram o fim)
document.getElementById("versao-app").textContent = VERSAO;

// ---------- instalar o app ----------
// Android/Chrome: o navegador avisa que dá para instalar e o botão chama a
// instalação. iPhone: não tem esse aviso, então o botão explica o caminho.

let pedidoDeInstalar = null;

function appInstalado() {
  try {
    return matchMedia("(display-mode: standalone)").matches === true || navigator.standalone === true;
  } catch { return false; }
}

function ehIphone() {
  try {
    const ua = String(navigator.userAgent || "");
    return /iphone|ipad|ipod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  } catch { return false; }
}

function ehAndroid() {
  try { return /android/i.test(String(navigator.userAgent || "")); } catch { return false; }
}

// "Instalar agora" (só Android/Chrome, quando o navegador oferece)
function mostrarBotaoInstalar() {
  const sistema = document.querySelector("#instalar-sistema [aria-checked='true']");
  document.getElementById("instalar-agora").hidden =
    !pedidoDeInstalar || appInstalado() || !sistema || sistema.dataset.sistema === "ios";
}

window.addEventListener("beforeinstallprompt", evento => {
  evento.preventDefault();
  pedidoDeInstalar = evento;
  mostrarBotaoInstalar();
  // sugere uma vez só (depois fica no Mais). No primeiro uso quem explica é o
  // passo a passo, que vem depois das boas-vindas.
  try {
    if (localStorage.getItem("yam-sugeriu-instalar")) return;
    localStorage.setItem("yam-sugeriu-instalar", "1");
    if (!localStorage.getItem(CHAVE_GUIA_INSTALAR) || !document.getElementById("janela-instalar").hidden) return;
  } catch { return; }
  mostrarLegenda(["Instale o YAM", "Fica com ícone na tela inicial e abre como app, até sem internet."], "",
    { texto: "Instalar", fazer: instalarApp });
});

window.addEventListener("appinstalled", () => {
  pedidoDeInstalar = null;
  mostrarBotaoInstalar();
});

async function instalarApp() {
  if (!pedidoDeInstalar) { abrirInstalar(); return; }
  const pedido = pedidoDeInstalar;
  pedidoDeInstalar = null;
  pedido.prompt();
  try { await pedido.userChoice; } catch {}
  mostrarBotaoInstalar();
}

// ---------- como instalar (passo a passo para iPhone ou Android) ----------
// Aparece sozinho uma vez, no primeiro uso, logo depois das boas-vindas (se o
// app ainda não estiver instalado). Depois fica em Mais → Como instalar o app.

const CHAVE_GUIA_INSTALAR = "yam-guia-instalar";

function escolherSistema(sistema) {
  document.querySelectorAll("#instalar-sistema button").forEach(b =>
    b.setAttribute("aria-checked", String(b.dataset.sistema === sistema)));
  for (const s of ["ios", "android", "computador"]) document.getElementById(`passos-${s}`).hidden = sistema !== s;
  const fim = document.getElementById("instalar-fim");
  fim.hidden = !sistema;
  fim.textContent = sistema === "computador"
    ? "Pronto! O YAM abre numa janela própria, com ícone na área de trabalho."
    : "Pronto! Agora é só abrir o YAM pelo ícone na tela inicial.";
  mostrarBotaoInstalar();
}

function abrirInstalar(primeiraVez = false) {
  escolherSistema(ehIphone() ? "ios" : ehAndroid() ? "android" : "computador");
  document.getElementById("instalar-dica").textContent = appInstalado()
    ? "O YAM já está instalado aqui. Se alguém precisar de ajuda, o passo a passo está aqui."
    : "Ele ganha um ícone próprio, abre como um app e funciona até sem internet.";
  document.getElementById("instalar-fechar").textContent = primeiraVez ? "Agora não" : "Fechar";
  mostrarPassoDoCodigo();
  document.getElementById("janela-instalar").hidden = false;
}

// No iPhone, o app da Tela de Início começa do zero (não vê o que ficou no
// Safari): sem entrar com o código, a pessoa acabava criando outro nome.
function mostrarPassoDoCodigo() {
  const passo = document.getElementById("passo-ios-codigo");
  const u = lerUsuario();
  passo.hidden = appInstalado();
  // partes: texto comum e [texto em negrito]
  const partes = u && u.codigo
    ? ["Abra o YAM pelo ícone novo e toque em ", ["Já tem nome de usuário? Entrar"], ". Use o nome ",
       [u.nome], " e o código ", [u.codigo], ": assim seu histórico vai junto."]
    : ["Abra o YAM pelo ícone novo. Se você já jogou aqui no Safari, toque em ",
       ["Já tem nome de usuário? Entrar"], " (o código fica em Mais) para o histórico ir junto."];
  passo.replaceChildren(...partes.map(p => {
    if (!Array.isArray(p)) return document.createTextNode(p);
    const forte = document.createElement("strong");
    forte.textContent = p[0];
    return forte;
  }));
}

function fecharInstalar() {
  document.getElementById("janela-instalar").hidden = true;
}

// primeiro uso: depois das boas-vindas, uma vez só
function deveMostrarGuiaInstalar() {
  try {
    if (localStorage.getItem(CHAVE_GUIA_INSTALAR)) return false;
    localStorage.setItem(CHAVE_GUIA_INSTALAR, "1");
  } catch { return false; }
  return !appInstalado();
}

// ---------- sons ----------
// Feitos na hora (sem arquivos de áudio). No iPhone respeitam a chave do
// silencioso e não param a música que estiver tocando.

const CHAVE_SOM = "yam-som";
let somLigado = true;
try { somLigado = localStorage.getItem(CHAVE_SOM) !== "0"; } catch {}
let audio = null;

// (aparelhos antigos não devolvem promessa no resume/close)
const semErro = p => { if (p && typeof p.catch === "function") p.catch(() => {}); };

function contextoDeAudio() {
  if (!somLigado) return null;
  try {
    if (!audio) {
      const Contexto = window.AudioContext || window.webkitAudioContext;
      if (typeof Contexto !== "function") return null;
      if (navigator.audioSession) navigator.audioSession.type = "ambient";
      audio = new Contexto();
    }
    // no iPhone, depois de minimizar, o estado fica "interrupted" (não só
    // "suspended"): qualquer um que não seja "running" tenta retomar
    if (audio.state === "closed") { audio = null; return contextoDeAudio(); }
    if (audio.state !== "running") semErro(audio.resume());
    return audio;
  } catch { return null; }
}

// Ao minimizar e voltar, o iPhone às vezes devolve o áudio dizendo que está
// tocando ("running"), mas mudo para sempre (só fechando o app ele voltava), e
// às vezes o resume() nem termina. Então, no primeiro toque depois de voltar, o
// app não confia no áudio antigo: cria um novo dentro do toque (o iPhone só
// libera som novo num toque) e fecha o antigo logo depois. Os sons gravados
// servem nos dois.
let renovarAudio = false;
let conferindoAudio = null;

function trocarAudio() {
  const velho = audio;
  audio = null;
  // fecha depois: um som que já começou no antigo termina de tocar
  if (velho) setTimeout(() => { try { semErro(velho.close()); } catch {} }, 1500);
  const novo = contextoDeAudio();
  if (!novo) return;
  try { // um instante de silêncio: a saída de som já começa a andar neste toque
    const fonte = novo.createBufferSource();
    fonte.buffer = novo.createBuffer(1, 1, novo.sampleRate);
    fonte.connect(novo.destination);
    fonte.start();
  } catch {}
  conferirAudio(novo);
}

// Pouco depois do toque, o áudio tem que estar andando (o relógio dele avança).
// Se não estiver, o próximo toque troca por um novo de novo.
function conferirAudio(ctx) {
  clearTimeout(conferindoAudio);
  const relogio = ctx.currentTime;
  conferindoAudio = setTimeout(() => {
    if (audio !== ctx || document.visibilityState !== "visible") return;
    if (ctx.state !== "running" || ctx.currentTime <= relogio) renovarAudio = true;
  }, 600);
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") { if (audio) renovarAudio = true; return; }
  // antes do primeiro toque (o som da jogada de alguém na sala), tenta o antigo
  if (audio && audio.state !== "running") { try { semErro(audio.resume()); } catch {} }
});
window.addEventListener("pagehide", () => { if (audio) renovarAudio = true; });
// Os toques que o iPhone aceita para liberar som (o pointerdown do dedo não
// conta). Vêm antes do clique que toca o som, então o som já sai no áudio novo.
["touchend", "click", "keydown"].forEach(tipo => document.addEventListener(tipo, () => {
  if (!somLigado) return;
  if (renovarAudio) { renovarAudio = false; trocarAudio(); }
  else if (audio && audio.state !== "running") {
    try { semErro(audio.resume()); } catch {}
    conferirAudio(audio);
  }
}, { capture: true, passive: true }));

function nota(ctx, freq, inicio, duracao, { tipo = "triangle", volume = 0.16 } = {}) {
  const osc = ctx.createOscillator();
  const ganho = ctx.createGain();
  const t = ctx.currentTime + inicio;
  osc.type = tipo;
  osc.frequency.value = freq;
  ganho.gain.setValueAtTime(0.0001, t);
  ganho.gain.exponentialRampToValueAtTime(volume, t + 0.012);
  ganho.gain.exponentialRampToValueAtTime(0.0001, t + duracao);
  osc.connect(ganho).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + duracao + 0.03);
}

// batidinha de dado: um estalo curto de ruído, em tom aleatório
function estalo(ctx, inicio, volume) {
  const n = Math.floor(ctx.sampleRate * 0.035);
  const buffer = ctx.createBuffer(1, n, ctx.sampleRate);
  const dados = buffer.getChannelData(0);
  for (let i = 0; i < n; i++) dados[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3);
  const fonte = ctx.createBufferSource();
  fonte.buffer = buffer;
  const filtro = ctx.createBiquadFilter();
  filtro.type = "bandpass";
  filtro.frequency.value = 1400 + Math.random() * 1800;
  filtro.Q.value = 1.3;
  const ganho = ctx.createGain();
  ganho.gain.value = volume;
  fonte.connect(filtro).connect(ganho).connect(ctx.destination);
  fonte.start(ctx.currentTime + inicio);
}

// Som com o tom deslizando (de -> ate), com vibrato e filtro opcionais.
function tom(ctx, { tipo = "sine", de, ate = de, inicio = 0, dur, volume = 0.14, vibrato = 0, velVibrato = 6, filtro = 0 }) {
  const t = ctx.currentTime + inicio;
  const osc = ctx.createOscillator();
  osc.type = tipo;
  osc.frequency.setValueAtTime(de, t);
  osc.frequency.exponentialRampToValueAtTime(ate, t + dur);
  if (vibrato) {
    const lfo = ctx.createOscillator();
    const fundo = ctx.createGain();
    lfo.frequency.value = velVibrato;
    fundo.gain.value = vibrato;
    lfo.connect(fundo).connect(osc.frequency);
    lfo.start(t);
    lfo.stop(t + dur + 0.05);
  }
  const ganho = ctx.createGain();
  ganho.gain.setValueAtTime(0.0001, t);
  ganho.gain.exponentialRampToValueAtTime(volume, t + 0.02);
  ganho.gain.setValueAtTime(volume, t + dur * 0.7);
  ganho.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  let saida = osc;
  if (filtro) {
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = filtro;
    saida = osc.connect(f);
  }
  saida.connect(ganho).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + dur + 0.05);
}

// Ruído curto filtrado (palma, sopro).
function ruido(ctx, { inicio = 0, dur = 0.06, volume = 0.5, freq = 1500, q = 1, tipoFiltro = "bandpass" }) {
  const n = Math.floor(ctx.sampleRate * dur);
  const buffer = ctx.createBuffer(1, n, ctx.sampleRate);
  const dados = buffer.getChannelData(0);
  for (let i = 0; i < n; i++) dados[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2);
  const fonte = ctx.createBufferSource();
  fonte.buffer = buffer;
  const filtro = ctx.createBiquadFilter();
  filtro.type = tipoFiltro;
  filtro.frequency.value = freq;
  filtro.Q.value = q;
  const ganho = ctx.createGain();
  ganho.gain.value = volume;
  fonte.connect(filtro).connect(ganho).connect(ctx.destination);
  fonte.start(ctx.currentTime + inicio);
}

// Guizos de trenó: chiados bem agudos e curtinhos, em cada tempo.
function guizos(ctx, tempos, volume = 0.1) {
  for (const t of tempos) {
    ruido(ctx, { inicio: t, dur: 0.09, volume, freq: 7600, q: 3 });
    ruido(ctx, { inicio: t + 0.015, dur: 0.07, volume: volume * 0.8, freq: 5400, q: 5 });
  }
}
// Melodia de sininhos: [frequência, quando, quanto dura]; o brilho é a nota lá em cima.
function sinos(ctx, notas) {
  for (const [freq, inicio, dur] of notas) {
    nota(ctx, freq, inicio, dur + 0.22, { tipo: "triangle", volume: 0.15 });
    nota(ctx, freq * 3, inicio, Math.min(0.2, dur + 0.05), { tipo: "sine", volume: 0.035 });
  }
}

const SONS = {
  // reações: cada emoji com o seu som (tudo sintetizado, sem arquivos)
  palmas(ctx) {
    [0, 0.11, 0.2, 0.31, 0.4, 0.5].forEach((t, i) =>
      ruido(ctx, { inicio: t + Math.random() * 0.02, dur: 0.05, volume: 0.55 - i * 0.05, freq: 1100 + Math.random() * 600, q: 0.9 }));
  },
  risada(ctx) {
    // "hi-hi-ha-ha-ha": agudo, rápido, descendo a cada sílaba
    [0, 0.1, 0.2, 0.31, 0.42, 0.53].forEach((t, i) =>
      tom(ctx, { tipo: "triangle", de: 700 - i * 45, ate: 600 - i * 45, inicio: t, dur: 0.075, volume: 0.15, filtro: 3000 }));
  },
  bravo(ctx) {
    // "grr-GRRR": dois rosnados ásperos, o segundo mais forte
    [[0, 0.22, 0.09, 150], [0.3, 0.38, 0.13, 125]].forEach(([inicio, dur, volume, freq]) => {
      const t = ctx.currentTime + inicio;
      const osc = ctx.createOscillator();
      osc.type = "square";
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.linearRampToValueAtTime(freq * 0.8, t + dur);
      const tremor = ctx.createGain();           // o "rrrr": volume batendo 32 vezes por segundo
      tremor.gain.value = 0.5;
      const lfo = ctx.createOscillator();
      lfo.type = "square";
      lfo.frequency.value = 32;
      const fundo = ctx.createGain();
      fundo.gain.value = 0.5;
      lfo.connect(fundo).connect(tremor.gain);
      const filtro = ctx.createBiquadFilter();
      filtro.type = "lowpass";
      filtro.frequency.value = 1400;
      const ganho = ctx.createGain();
      ganho.gain.setValueAtTime(0.0001, t);
      ganho.gain.exponentialRampToValueAtTime(volume, t + 0.03);
      ganho.gain.setValueAtTime(volume, t + dur * 0.75);
      ganho.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(tremor).connect(filtro).connect(ganho).connect(ctx.destination);
      osc.start(t); lfo.start(t);
      osc.stop(t + dur + 0.05); lfo.stop(t + dur + 0.05);
    });
  },
  chorando(ctx) {
    // "buáá" duas vezes, descendo
    tom(ctx, { tipo: "triangle", de: 620, ate: 380, dur: 0.5, volume: 0.13, vibrato: 18, velVibrato: 7 });
    tom(ctx, { tipo: "triangle", de: 560, ate: 330, inicio: 0.55, dur: 0.55, volume: 0.12, vibrato: 20, velVibrato: 7 });
  },
  coco(ctx) {
    // "pffrrrt... ploc": pum tremido e, no fim, um "ploc" agudo caindo
    tom(ctx, { tipo: "sawtooth", de: 85, ate: 60, dur: 0.42, volume: 0.15, vibrato: 30, velVibrato: 40, filtro: 450 });
    ruido(ctx, { dur: 0.3, volume: 0.2, freq: 300, q: 0.7, tipoFiltro: "lowpass" });
    tom(ctx, { tipo: "sine", de: 1100, ate: 180, inicio: 0.5, dur: 0.12, volume: 0.2 });
  },
  festaReacao(ctx) {
    ruido(ctx, { dur: 0.08, volume: 0.6, freq: 2200, q: 0.6 }); // pá!
    tom(ctx, { tipo: "square", de: 420, ate: 880, inicio: 0.08, dur: 0.35, volume: 0.07, filtro: 2200 });
    [523.25, 659.25, 783.99].forEach((f, i) => nota(ctx, f, 0.45 + i * 0.07, 0.18, { volume: 0.09 }));
  },
  surpreso(ctx) {
    // "uuuu?" subindo, como um apito
    tom(ctx, { tipo: "sine", de: 380, ate: 1150, dur: 0.38, volume: 0.13 });
    tom(ctx, { tipo: "sine", de: 1150, ate: 1050, inicio: 0.38, dur: 0.15, volume: 0.09 });
  },
  rolar(ctx) {
    for (let i = 0; i < 9; i++) estalo(ctx, i * 0.045 + Math.random() * 0.02, 0.35 + Math.random() * 0.3);
  },
  marcar(ctx) {
    nota(ctx, 660, 0, 0.09, { tipo: "sine", volume: 0.14 });
    nota(ctx, 990, 0.06, 0.13, { tipo: "sine", volume: 0.11 });
  },
  festa(ctx) {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => nota(ctx, f, i * 0.09, 0.3));
  },
  // campainha de três notas, duas vezes: dá para ouvir mesmo distraído
  suaVez(ctx) {
    for (const atraso of [0, 0.62]) {
      nota(ctx, 784, atraso, 0.18, { tipo: "triangle", volume: 0.26 });
      nota(ctx, 1046.5, atraso + 0.14, 0.18, { tipo: "triangle", volume: 0.26 });
      nota(ctx, 1568, atraso + 0.28, 0.32, { tipo: "triangle", volume: 0.24 });
    }
  },
  // caneta riscando o papel: dois traços rápidos
  riscar(ctx) {
    ruido(ctx, { inicio: 0, dur: 0.13, volume: 0.32, freq: 2600, q: 0.7 });
    ruido(ctx, { inicio: 0.11, dur: 0.16, volume: 0.26, freq: 1900, q: 0.7 });
  },
  reacao(ctx) {
    nota(ctx, 880, 0, 0.07, { tipo: "sine", volume: 0.07 });
    nota(ctx, 1320, 0.05, 0.1, { tipo: "sine", volume: 0.05 });
  },
  // Natal: guizos de trenó e as melodias (as duas antigas, de domínio público):
  // Jingle Bells no YAM e We Wish You a Merry Christmas no pódio.
  guizos(ctx) { guizos(ctx, [0, 0.13, 0.26, 0.39, 0.52]); },
  hohoho(ctx) { SONS.guizos(ctx); }, // (o "ho ho ho" é voz gravada; enquanto ela não carregou, só os guizos)
  yamDeNatal(ctx) {
    const mi = 659.25, sol = 783.99, doh = 523.25, re = 587.33;
    sinos(ctx, [[mi, 0, 0.17], [mi, 0.17, 0.17], [mi, 0.34, 0.34], [mi, 0.68, 0.17], [mi, 0.85, 0.17], [mi, 1.02, 0.34],
      [mi, 1.36, 0.17], [sol, 1.53, 0.17], [doh, 1.7, 0.25], [re, 1.96, 0.09], [mi, 2.04, 0.7]]);
    guizos(ctx, [0, 0.34, 0.68, 1.02, 1.36, 1.7, 2.04], 0.06);
  },
  podioDeNatal(ctx) {
    const sol = 392, doh = 523.25, re = 587.33, si = 493.88, la = 440;
    sinos(ctx, [[sol, 0, 0.26], [doh, 0.26, 0.26], [doh, 0.52, 0.13], [re, 0.65, 0.13], [doh, 0.78, 0.13], [si, 0.91, 0.13],
      [la, 1.04, 0.26], [la, 1.3, 0.26], [la, 1.56, 0.26], [re, 1.82, 0.26], [re, 2.08, 0.13], [659.25, 2.21, 0.13],
      [re, 2.34, 0.13], [doh, 2.47, 0.13], [si, 2.6, 0.26], [sol, 2.86, 0.7]]);
    guizos(ctx, [0.26, 0.78, 1.04, 1.56, 1.82, 2.34, 2.6], 0.05);
  },
  podio(ctx) {
    [392, 523.25, 659.25, 783.99, 1046.5].forEach((f, i) => nota(ctx, f, i * 0.1, 0.35, { volume: 0.14 }));
    nota(ctx, 1046.5, 0.55, 0.7, { volume: 0.12 });
    nota(ctx, 1318.5, 0.55, 0.7, { volume: 0.09 });
  }
};

// Sons gravados das reações (BigSoundBank e Freesound, CC0), cortados e com volume
// igualado. Ficam no cache do app (funcionam sem internet). Enquanto o arquivo
// não carregou (ou se não der para tocar), vai o som sintetizado de SONS.
const SONS_GRAVADOS = {
  palmas: "sons/palmas.mp3", risada: "sons/risada.mp3", bravo: "sons/bravo.mp3",
  chorando: "sons/chorando.mp3", coco: "sons/coco.mp3", surpreso: "sons/surpreso.mp3",
  festaReacao: "sons/festa.mp3", hohoho: "sons/noel.mp3"
};
const gravados = {}; // nome -> AudioBuffer (ou a promessa de carregar)

function carregarSom(ctx, nome) {
  if (gravados[nome]) return gravados[nome];
  gravados[nome] = fetch(SONS_GRAVADOS[nome])
    .then(r => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
    .then(dados => new Promise((ok, erro) => ctx.decodeAudioData(dados, ok, erro)))
    .then(buffer => { gravados[nome] = buffer; return buffer; })
    .catch(() => { gravados[nome] = null; return null; }); // fica no sintetizado
  return gravados[nome];
}

// Carrega todos de uma vez (ao entrar numa sala), para o primeiro já sair gravado.
function precarregarSons() {
  const ctx = contextoDeAudio();
  if (ctx) Object.keys(SONS_GRAVADOS).forEach(nome => { if (!(nome in gravados)) carregarSom(ctx, nome); });
}

function tocar(nome) {
  const ctx = contextoDeAudio();
  if (!ctx) return;
  const gravado = SONS_GRAVADOS[nome] ? gravados[nome] : undefined;
  if (gravado instanceof AudioBuffer) {
    try {
      const fonte = ctx.createBufferSource();
      fonte.buffer = gravado;
      const ganho = ctx.createGain();
      ganho.gain.value = 0.8;
      fonte.connect(ganho).connect(ctx.destination);
      fonte.start();
      return;
    } catch {}
  }
  if (SONS_GRAVADOS[nome] && gravado === undefined) carregarSom(ctx, nome);
  if (!SONS[nome]) return;
  try { SONS[nome](ctx); } catch {}
}

// ---------- letra maior ----------

const CHAVE_LETRA = "yam-letra";

function atualizarBotaoLetra() {
  document.getElementById("botao-letra")
    .setAttribute("aria-checked", document.documentElement.dataset.letra === "grande");
}

function alternarLetra() {
  const grande = document.documentElement.dataset.letra !== "grande";
  if (grande) document.documentElement.dataset.letra = "grande";
  else delete document.documentElement.dataset.letra;
  try { localStorage.setItem(CHAVE_LETRA, grande ? "grande" : "normal"); } catch {}
  atualizarBotaoLetra();
}

function atualizarBotaoSom() {
  document.getElementById("botao-som").setAttribute("aria-checked", somLigado);
}

function alternarSom() {
  somLigado = !somLigado;
  try { localStorage.setItem(CHAVE_SOM, somLigado ? "1" : "0"); } catch {}
  if (!somLigado && audio) { // ao ligar de novo, vem um áudio novo (dentro deste toque)
    const velho = audio;
    audio = null;
    renovarAudio = false;
    try { semErro(velho.close()); } catch {}
  }
  atualizarBotaoSom();
  tocar("marcar"); // amostra ao ligar
}

atualizarBotaoSom();
atualizarBotaoLetra();
mostrarUsuario();

// ---------- a tabela cabe na tela ----------
// As linhas têm 30px no mínimo. Se faltarem só alguns pixels para a tabela
// caber (iPhone no navegador, celular baixinho), elas encolhem até 25px em vez
// de a tabela dar uma roladinha à toa. Se nem assim couber, rola normalmente.

const LINHA_NORMAL = 30, LINHA_APERTADA = 25;

// Mede de verdade (a altura mínima de cada linha muda com o celular e a letra):
// tenta 30px, 29px, ... até 25px e fica com a primeira que cabe.
function caberNaTela(moldura) {
  if (!moldura || !moldura.clientHeight) return;
  for (let linha = LINHA_NORMAL; linha >= LINHA_APERTADA; linha--) {
    moldura.style.setProperty("--linha", `${linha}px`);
    if (moldura.scrollHeight <= moldura.clientHeight) return;
  }
  moldura.style.setProperty("--linha", `${LINHA_NORMAL}px`); // não cabe nem apertando: rola
}

if (typeof ResizeObserver === "function") {
  const fileira = document.querySelector("#tela-jogo .acoes-jogo");
  if (fileira) new ResizeObserver(() => ajustarBotoesDeBaixo()).observe(fileira);
}
try { Promise.resolve(document.fonts && document.fonts.ready).then(() => ajustarBotoesDeBaixo()).catch(() => {}); } catch {}

if (typeof ResizeObserver === "function") {
  const observador = new ResizeObserver(mudancas => {
    new Set(mudancas.map(m => m.target.closest(".tabela"))).forEach(caberNaTela);
  });
  document.querySelectorAll(".tabela").forEach(moldura => {
    observador.observe(moldura);
    observador.observe(moldura.querySelector("table"));
  });
}

// ---------- novidades (uma vez, depois de uma atualização grande) ----------
// Quem já usava o app vê uma janelinha com o que mudou; quem está chegando agora
// vê as boas-vindas (e as novidades ficam marcadas como vistas).
const CHAVE_NOVIDADES = "yam-novidades";
// As levas de novidades, da mais antiga para a mais nova: cada item da janela
// diz a sua (data-desde), e quem já viu uma leva vê só os itens das seguintes.
// Novidade nova: uma leva nova no fim e os itens com ela.
const ORDEM_DAS_NOVIDADES = ["desafio-2026-12", "email-2026-12", "desafiar-2026-12", "como-desafio-2026-12", "natal-2026-12"];
const NOVIDADES = ORDEM_DAS_NOVIDADES[ORDEM_DAS_NOVIDADES.length - 1];

function fecharNovidades() {
  try { localStorage.setItem(CHAVE_NOVIDADES, NOVIDADES); } catch {}
  document.getElementById("janela-novidades").hidden = true;
}

function mostrarNovidadesSePrecisar(tentativa = 0) {
  let vistas = null;
  try { vistas = localStorage.getItem(CHAVE_NOVIDADES); } catch { return; }
  if (vistas === NOVIDADES) return;
  if (deveMostrarBoasVindas() || !document.getElementById("boas-vindas").hidden) { fecharNovidades(); return; }
  // não por cima de outra janela, pergunta ou pódio: tenta de novo daqui a pouco
  const aberta = document.querySelector(".janela:not([hidden]), .fim-de-jogo:not([hidden])");
  if (aberta) {
    if (tentativa < 12) { const t = setTimeout(() => mostrarNovidadesSePrecisar(tentativa + 1), 5000); if (t && t.unref) t.unref(); }
    return;
  }
  const vista = ORDEM_DAS_NOVIDADES.indexOf(vistas); // -1: nunca viu (ou só levas bem antigas): tudo
  let alguma = false;
  document.querySelectorAll("#janela-novidades li[data-desde]").forEach(li => {
    li.hidden = ORDEM_DAS_NOVIDADES.indexOf(li.dataset.desde) <= vista ||
      (li.hasAttribute("data-so-natal") && !naEpocaDeNatal); // as boas festas, só na época
    if (!li.hidden) alguma = true;
  });
  if (!alguma) { fecharNovidades(); return; } // só tinha as de Natal, e já passou
  document.getElementById("janela-novidades").hidden = false;
}

// ---------- boas-vindas (primeiro uso) ----------

const CHAVE_BOAS_VINDAS = "yam-boas-vindas";
let slideAtual = 0;

// Só para quem nunca usou: sem partidas, sem nome e sem jogo em andamento.
function deveMostrarBoasVindas() {
  try { if (localStorage.getItem(CHAVE_BOAS_VINDAS)) return false; } catch { return false; }
  return historico.length === 0 && !nomeJogador && !partidaTemValores(state);
}

function mostrarSlide(n) {
  const slides = [...document.querySelectorAll(".bv-slide")];
  slideAtual = Math.max(0, Math.min(n, slides.length - 1));
  slides.forEach((s, i) => s.classList.toggle("atual", i === slideAtual));
  document.querySelectorAll("#bv-pontos i").forEach((p, i) => p.classList.toggle("atual", i === slideAtual));
  const ultimo = slideAtual === slides.length - 1;
  document.getElementById("bv-proximo").textContent = ultimo ? "Começar" : "Próximo";
  document.getElementById("bv-pular").hidden = ultimo;
}

function abrirBoasVindas() {
  const registrado = lerUsuario();
  document.getElementById("bv-nome").value = registrado ? registrado.nome : (nomeJogador || "");
  document.getElementById("bv-nome").readOnly = !!registrado; // nome de usuário: troca em Mais
  document.getElementById("bv-recuperar").hidden = !!lerUsuario();
  mostrarSlide(0);
  document.getElementById("boas-vindas").hidden = false;
}

function proximaBoasVindas() {
  if (slideAtual < document.querySelectorAll(".bv-slide").length - 1) {
    mostrarSlide(slideAtual + 1);
    return;
  }
  const nome = document.getElementById("bv-nome").value.trim().replace(/\s+/g, " ").slice(0, TAMANHO_MAX_NOME);
  if (lerUsuario()) { fecharBoasVindas(); return; } // já tem nome de usuário (link de convite)
  if (nome) definirNome(nome);
  fecharBoasVindas();
  // ganha o nome de usuário (e o código) para o histórico ir para a nuvem
  if (nome) setTimeout(() => { if (window.familia) familia.registrarNomeSePrecisar(true); }, 1000);
}

function fecharBoasVindas(comGuia = true) {
  try { localStorage.setItem(CHAVE_BOAS_VINDAS, "1"); } catch {}
  document.getElementById("bv-nome").blur();
  document.getElementById("boas-vindas").hidden = true;
  if (comGuia && deveMostrarGuiaInstalar()) setTimeout(() => abrirInstalar(true), 300);
}

// arrastar para o lado troca de tela; Enter no nome começa
(() => {
  let inicioX = null;
  const area = document.getElementById("bv-slides");
  area.addEventListener("touchstart", e => { inicioX = e.touches[0].clientX; }, { passive: true });
  area.addEventListener("touchend", e => {
    if (inicioX === null) return;
    const dx = e.changedTouches[0].clientX - inicioX;
    inicioX = null;
    if (Math.abs(dx) > 50) mostrarSlide(slideAtual + (dx < 0 ? 1 : -1));
  }, { passive: true });
  document.getElementById("bv-nome").addEventListener("keydown", e => {
    if (e.key === "Enter") proximaBoasVindas();
  });
})();

try { if (deveMostrarBoasVindas()) abrirBoasVindas(); } catch {}

// ---------- sala "cada um na sua vez" ----------

// De quem é a vez: de quem, na ordem de entrada (quem criou começa), jogou
// menos vezes. Vezes = casas marcadas + "base" (quem entrou no meio começa na
// rodada atual) + vezes que o criador pulou. Quem terminou sai da roda.
// Jogador de verdade tem nome (gravado ao entrar). Sem nome é "fantasma": quem
// saiu e, depois, uma gravação atrasada do celular dele (o "app fechou" que o
// Firebase grava quando a conexão cai) recriou só um pedaço. Não joga nem conta.
const ehJogadorDeVerdade = j => !!j && typeof j.nome === "string" && j.nome !== "";

// Os jogadores que valem: sem fantasmas e, se a mesma pessoa (mesma chave de
// nome) está duas vezes porque continuou a partida em outro aparelho, só o lugar
// assumido por último (maior "assumiuEm"). (O servidor de avisos faz o mesmo.)
function jogadoresValidos(lista) {
  const reais = lista.filter(ehJogadorDeVerdade);
  const ultimo = {};
  for (const j of reais) {
    if (typeof j.chave !== "string") continue;
    const em = typeof j.assumiuEm === "number" ? j.assumiuEm : 0;
    if (!(j.chave in ultimo) || em > ultimo[j.chave]) ultimo[j.chave] = em;
  }
  return reais.filter(j => typeof j.chave !== "string" || (typeof j.assumiuEm === "number" ? j.assumiuEm : 0) === ultimo[j.chave]);
}

function vezDaSala(jogadores, pulos = {}) {
  const naRoda = jogadoresValidos(jogadores).filter(j => !j.terminou)
    .sort((a, b) => (a.entrouEm || 0) - (b.entrouEm || 0) || String(a.uid).localeCompare(String(b.uid)));
  if (!naRoda.length) return null;
  const n = v => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const vezes = j => Math.max(0, n(j.casas)) + Math.max(0, n(j.base)) + Math.max(0, n((pulos || {})[j.uid]));
  const menor = Math.min(...naRoda.map(vezes));
  return naRoda.find(j => vezes(j) === menor).uid;
}

// Casas da tabela já marcadas (com número ou riscadas).
const casasMarcadas = (valores = state) =>
  LINHAS_JOGO.reduce((n, l) => n + [0, 1, 2, 3].filter(c => (valores[`${l}-${c}`] ?? "") !== "").length, 0);

// A última casa marcada (para os outros verem o que você fez).
function ultimaJogadaFeita() {
  for (let i = jogadas.length - 1; i >= 0; i--) {
    const valor = state[jogadas[i].key] ?? "";
    if (valor !== "") return { key: jogadas[i].key, valor: Number(valor) };
  }
  return null;
}

// "Maria marcou 18 no 6 na descida (↓)" / "Maria riscou o F na coluna D"
// (na barra da vez, onde cabe pouco: "Maria marcou 18 no 6 na ↓")
function textoDaJogada(nome, key, valor, naBarra = false) {
  const [linha, col] = key.split("-").map(Number);
  const casa = linha <= 5 ? String(linha + 1) : siglaDaCasa(linha);
  const coluna = naBarra && col < 2 ? "↓↑"[col] : NOMES_COLUNAS[col];
  return Number(valor) === 0 ? `${nome} riscou o ${casa} na ${coluna}` : `${nome} marcou ${valor} no ${casa} na ${coluna}`;
}

// Anti-trapaça na sala: com "só os dados do app" ninguém digita pontos; e uma
// casa já marcada não muda (errou agora? Desfazer, só a última jogada).
function podeDigitarNaCasa(valorAtual) {
  if (partidaFechada()) {
    ultimoAviso = Date.now();
    mostrarLegenda(AVISO_PARTIDA_FECHADA);
    return false;
  }
  if (desafioDaTabela() && !partidaCompleta()) {
    ultimoAviso = Date.now();
    mostrarLegenda(["No desafio, só pelos dados do app", "Toque no dado lá embaixo, role e use Marcar (ou Riscar)."]);
    return false;
  }
  const salaFora = tabelaDeSalaFora();
  if (!salaFora && (!window.familia || !familia.ativa() || familia.revelada())) return true;
  ultimoAviso = Date.now();
  if (salaFora ? !!(salaFora.jeito && salaFora.jeito.soDados) : familia.soDadosDoApp()) {
    mostrarLegenda(["Nesta sala, só pelos dados do app",
      "Toque no dado lá embaixo, role e use Marcar (ou Riscar)."]);
    return false;
  }
  if (valorAtual !== "") {
    mostrarLegenda(["Casa já marcada", "Na sala, uma casa marcada não muda. Errou agora? Use Desfazer."]);
    return false;
  }
  return true;
}

// A tabela é de uma sala, mas você está fora dela (pausou, ou ficou sem
// internet ao voltar): continua valendo a regra da sala (só pelos dados do app,
// se era assim; casa marcada não muda; Desfazer só a última). Senão, daria para
// pausar, mexer à vontade na tabela, voltar e terminar valendo para o ranking.
function tabelaDeSalaFora() {
  if (window.familia && familia.ativa()) return null;
  if (partidaCompleta()) return null;
  return salaDaTabela();
}

// Terminou uma partida que vale para o ranking (um desafio, ou uma sala com
// mais gente depois do pódio): o resultado já foi para os amigos e para o
// ranking, então a tabela não muda mais. Senão, desfazendo (ou digitando por
// cima), daria para jogar de novo e subir no ranking com outro total.
// (O desafio deixa de ser "o desafio da tabela" assim que acaba: quem diz que
// era um é a partida no histórico.)
function partidaFechada() {
  if (!partidaCompleta()) return false;
  if (window.familia && familia.ativa() && !familia.revelada()) return false; // os outros ainda jogam: regras da sala
  return partidaDisputada(entradaDaPartidaAtual());
}
const AVISO_PARTIDA_FECHADA = ["Partida encerrada",
  "Ela já valeu para o ranking (e para quem jogou com você): a tabela não muda mais."];

// Desfazer na sala: só a última jogada e antes de rolar os dados de novo.
function podeDesfazerNaSala() {
  if (partidaFechada()) return false;
  if (desafioDaTabela()) return dadosParaNovaVez;
  if (tabelaDeSalaFora()) return dadosParaNovaVez; // fora da sala, a regra dela: só a última, antes de rolar de novo
  if (!window.familia || !familia.ativa() || familia.revelada()) return true;
  return dadosParaNovaVez && familia.podeDesfazer();
}

// Tabela e dados só na sua vez (fora de sala, ou sala livre, sempre pode).
function podeJogarAgora() {
  if (conferirTabelaExpirada()) return false;
  if (!window.familia || !familia.ativa() || familia.podeJogar()) return true;
  ultimoAviso = Date.now();
  mostrarLegenda(familia.porQueNaoPode());
  return false;
}

// ---------- você contra cada um ----------
// Nas partidas em sala e nos desafios do histórico, quantas vezes você ficou na
// frente de cada pessoa. Desistir conta como derrota para quem desistiu (e
// vitória para quem terminou), sem pontos na média. tipo: "sala", "desafio" ou os dois.

const normalizarNome = nome => String(nome).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().trim().replace(/\s+/g, " ");

// Cada pessoa é achada pela identidade (que não muda quando ela troca de nome).
// Partidas de antes da identidade só têm o nome: se esse nome já apareceu com
// uma identidade em outra partida, contam para a mesma pessoa.
// A partida de quem desistiu da sala (ou foi dispensado): perdeu de quem estava lá.
function podioDaSalaDesistida(p) {
  const d = p && p.salaDesistida;
  if (!d || !Array.isArray(d.contra) || !d.contra.length) return null;
  return { terminaram: d.contra.filter(j => j && typeof j.nome === "string").map(j => ({ nome: j.nome, ...(j.id ? { id: j.id } : {}) })),
    naoTerminaram: [{ nome: "", eu: true, desistiu: true }] };
}

function confrontos(partidas, tipo = "todos") {
  const podioDe = p => (tipo !== "desafio" && ((p.sala && p.sala.podio) || podioDaSalaDesistida(p))) ||
    (tipo !== "sala" && !p.sala && podioDoDesafio(p)) || null;
  const fora = podio => (Array.isArray(podio.naoTerminaram) ? podio.naoTerminaram : []);
  // contra quem foi (e como): terminei → contra quem terminou (pontos) e quem desistiu (venci);
  // desisti → perdi de quem terminou
  const adversarios = podio => {
    if (!podio || !Array.isArray(podio.terminaram)) return null;
    const eu = podio.terminaram.find(j => j.eu);
    if (eu) {
      return { eu, contra: [...podio.terminaram.filter(j => !j.eu).map(j => ({ outro: j, pontos: true })),
        ...fora(podio).filter(j => !j.eu && j.desistiu).map(j => ({ outro: j, venci: true }))] };
    }
    if (!fora(podio).some(j => j.eu && j.desistiu)) return null;
    return { eu: null, contra: podio.terminaram.filter(j => !j.eu).map(j => ({ outro: j, venci: false })) };
  };
  const identidadeDoNome = new Map();
  for (const p of partidas) {
    const a = adversarios(podioDe(p));
    if (a) for (const { outro: j } of a.contra) if (j.id) identidadeDoNome.set(normalizarNome(j.nome), identidadeReal(j.id));
  }
  const porPessoa = new Map();
  for (const p of partidas) {
    const a = adversarios(podioDe(p));
    if (!a) continue;
    for (const { outro, pontos, venci } of a.contra) {
      const chave = identidadeReal(outro.id) || identidadeDoNome.get(normalizarNome(outro.nome)) ||
        identidadeReal(((nomesAtuais && nomesAtuais.antigos) || {})[chaveDeNome(outro.nome || "")]) || `nome:${normalizarNome(outro.nome)}`;
      const c = porPessoa.get(chave) ||
        { nome: outro.nome, partidas: 0, vitorias: 0, derrotas: 0, empates: 0, meus: 0, deles: 0, comPontos: 0, desistencias: 0, data: "",
          id: chave.startsWith("nome:") ? null : chave, corMesa: null };
      c.partidas++;
      if (pontos) {
        c.comPontos++;
        c.meus += a.eu.total;
        c.deles += outro.total;
        if (a.eu.total > outro.total) c.vitorias++;
        else if (a.eu.total < outro.total) c.derrotas++;
        else c.empates++;
      } else {
        c.desistencias++; // (alguém desistiu: sem pontos)
        if (venci) c.vitorias++; else c.derrotas++;
      }
      if ((p.data || "") >= c.data) { c.nome = outro.nome; c.data = p.data || ""; c.corMesa = outro.corMesa || c.corMesa; } // o mais recente
      porPessoa.set(chave, c);
    }
  }
  for (const [chave, c] of porPessoa) c.nome = nomeAtual(c.nome, chave.startsWith("nome:") ? undefined : chave);
  return [...porPessoa.values()].sort((a, b) => b.partidas - a.partidas || a.nome.localeCompare(b.nome));
}

function blocoConfrontos(partidas) {
  const lista = confrontos(partidas);
  if (!lista.length) return null;
  const caixa = elemento("div", "bloco confrontos"); // div: "section" no app é uma tela inteira
  caixa.appendChild(elemento("h2", "", "Você contra cada um"));
  caixa.appendChild(elemento("p", "subtitulo", "Nas partidas em sala e nos desafios. Placar: você × a pessoa."));
  const ul = elemento("ul", "lista-confrontos");
  const meuNome = (lerUsuario() || {}).nome || nomeJogador || "Você";
  for (const c of lista) {
    // você (ficha à esquerda) × a pessoa (ficha à direita), o placar no meio
    const li = elemento("li", "confronto");
    const lado = (nome, mesa, id, rotulo, vencendo) => {
      const el = elemento("span", `confronto-lado${vencendo ? " vencendo" : ""}`);
      el.appendChild(avatar(nome, mesa, "ficha", id));
      el.appendChild(elemento("strong", "", rotulo));
      return el;
    };
    li.appendChild(lado(meuNome, mesaAtual(), "eu", "Você", c.vitorias > c.derrotas));
    const placar = elemento("span", "placar" + (c.vitorias > c.derrotas ? " ganhando" : c.vitorias < c.derrotas ? " perdendo" : ""));
    placar.appendChild(elemento("b", "", String(c.vitorias)));
    placar.appendChild(elemento("span", "", "×"));
    placar.appendChild(elemento("b", "", String(c.derrotas)));
    placar.setAttribute("aria-label", `Você ${c.vitorias}, ${c.nome} ${c.derrotas}`);
    li.appendChild(placar);
    li.appendChild(lado(c.nome, c.corMesa, c.id, c.nome, c.derrotas > c.vitorias));
    const media = n => Math.round(n / c.comPontos);
    li.appendChild(elemento("small", "confronto-info",
      `${c.partidas} partida${c.partidas === 1 ? "" : "s"}${c.empates ? ` · ${c.empates} empate${c.empates === 1 ? "" : "s"}` : ""}` +
      (c.desistencias ? ` · ${c.desistencias} com desistência` : "") +
      (c.comPontos ? ` · média ${media(c.meus)} × ${media(c.deles)}` : "")));
    ul.appendChild(li);
  }
  caixa.appendChild(ul);
  return caixa;
}

// ---------- lembrete de backup ----------
// Com 3 partidas ou mais e sem backup há mais de 30 dias, lembra (no máximo a
// cada 14 dias) que as partidas ficam só neste celular.

const CHAVE_LEMBRETE_BACKUP = "yam-lembrete-backup";

function precisaLembrarBackup(agora = Date.now()) {
  if (historico.length < 3 || lerUsuario()) return false; // com nome de usuário, já está na nuvem
  const dias = iso => (iso ? (agora - new Date(iso).getTime()) / (24 * 60 * 60 * 1000) : Infinity);
  return dias(ler(CHAVE_ULTIMO_BACKUP, null)) > 30 && dias(ler(CHAVE_LEMBRETE_BACKUP, null)) > 14;
}

const timerBackup = setTimeout(() => {
  try {
    if (!precisaLembrarBackup() || !document.getElementById("boas-vindas").hidden) return;
    localStorage.setItem(CHAVE_LEMBRETE_BACKUP, JSON.stringify(new Date().toISOString()));
    ultimoAviso = Date.now();
    mostrarLegenda(["Que tal um backup?",
      "Suas partidas ficam só neste aparelho. Um arquivo de backup evita perder o histórico se trocar de aparelho."],
      "", { texto: "Fazer backup", fazer: exportarHistorico });
  } catch {}
}, 4000);
if (timerBackup && timerBackup.unref) timerBackup.unref();

// ---------- avisos da vez (notificação com o app fechado) ----------
// Na sala "cada um na sua vez", quem passa a vez pede ao servidor de avisos
// que mande uma notificação para o próximo (só se ele ligou os avisos e não
// está com o app aberto). No iPhone, só com o app instalado na tela inicial.

const CHAVE_AVISOS = "yam-avisos"; // "1" ligado, "0" desligado

function avisosSuportados() {
  try {
    return !!AVISOS_URL && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  } catch { return false; }
}

function avisosLigados() {
  try {
    return avisosSuportados() && localStorage.getItem(CHAVE_AVISOS) === "1" && Notification.permission === "granted";
  } catch { return false; }
}

function bytesDeB64url(texto) {
  const s = atob(texto.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((texto.length + 3) % 4));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}

// Inscrição deste celular no push ({ endpoint, p256dh, auth }).
async function inscricaoPush() {
  const reg = await navigator.serviceWorker.ready;
  const chave = bytesDeB64url(VAPID_PUBLICA);
  let inscricao = await reg.pushManager.getSubscription();
  // inscrição feita com outra chave (o servidor trocou de chave): refaz
  if (inscricao && inscricao.options && inscricao.options.applicationServerKey) {
    const atual = new Uint8Array(inscricao.options.applicationServerKey);
    if (atual.length !== chave.length || atual.some((b, i) => b !== chave[i])) {
      await inscricao.unsubscribe();
      inscricao = null;
    }
  }
  if (!inscricao) inscricao = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chave });
  const j = inscricao.toJSON();
  return { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth };
}

function atualizarBotaoAvisos() {
  document.getElementById("bloco-avisos").hidden = !AVISOS_URL;
  if (!AVISOS_URL) return;
  const suportado = avisosSuportados();
  const botao = document.getElementById("botao-avisos");
  botao.disabled = !suportado;
  botao.setAttribute("aria-checked", String(avisosLigados()));
  let permissao = "default";
  try { permissao = Notification.permission; } catch {}
  document.getElementById("avisos-dica").textContent =
    !suportado ? (ehIphone() && !appInstalado()
      ? "No iPhone, os avisos só funcionam com o app instalado na tela inicial (Mais opções → Como instalar o app)."
      : "Este navegador não recebe avisos.")
    : permissao === "denied" ? "Os avisos estão bloqueados nos ajustes do celular (ou do navegador) para este app."
    : "Na sala \u201ccada um na sua vez\u201d, chega uma notificação quando for a sua vez, mesmo com o app fechado.";
}

// Abriu o app: os avisos que ele mandou já cumpriram o papel e saem da central do celular
// (o iPhone não troca o aviso antigo pelo novo, e eles iam se juntando).
function limparAvisosDaCentral() {
  if (document.hidden || !avisosLigados()) return;
  navigator.serviceWorker.ready.then(reg => reg.getNotifications())
    .then(avisos => avisos.forEach(aviso => aviso.close())).catch(() => {});
}
document.addEventListener("visibilitychange", limparAvisosDaCentral);
limparAvisosDaCentral();

// Precisa vir de um toque (o celular só pergunta depois de um toque).
async function ligarAvisos() {
  if (!avisosSuportados()) { atualizarBotaoAvisos(); return false; }
  const permissao = await Notification.requestPermission();
  if (permissao !== "granted") {
    guardarNoAparelho(CHAVE_AVISOS, 0);
    atualizarBotaoAvisos();
    ultimoAviso = Date.now();
    mostrarLegenda(["Avisos desligados", "Sem permissão para notificações. Dá para liberar nos ajustes do celular ou do navegador."]);
    return false;
  }
  try {
    await inscricaoPush();
  } catch {
    ultimoAviso = Date.now();
    mostrarLegenda(["Não deu para ligar os avisos", "Confira a internet e tente de novo."], "erro");
    return false;
  }
  guardarNoAparelho(CHAVE_AVISOS, 1);
  atualizarBotaoAvisos();
  if (window.familia) familia.avisosMudaram();
  ultimoAviso = Date.now();
  mostrarLegenda(["Avisos ligados", "Quando for a sua vez numa sala, chega uma notificação."]);
  return true;
}

function desligarAvisos() {
  guardarNoAparelho(CHAVE_AVISOS, 0);
  atualizarBotaoAvisos();
  if (window.familia) familia.avisosMudaram();
}

async function alternarAvisos() {
  if (avisosLigados()) desligarAvisos();
  else await ligarAvisos();
}

atualizarBotaoAvisos();

// ---------- link de convite para a sala (?sala=12345) ----------
// Abre "Entrar em sala" já com o código. No iPhone, um link sempre abre no
// navegador (nunca no app da tela inicial), onde o nome e as partidas da pessoa
// não estão: aí o app avisa que dá para abrir o app instalado e usar o código.

function abrirEntrarNaSala(codigo, tentativas = 0) {
  const tentarDepois = () => setTimeout(() => abrirEntrarNaSala(codigo, tentativas + 1), 250);
  if (!window.familia) {
    if (tentativas < 40) tentarDepois();
    return;
  }
  if (familia.ativa()) { // já está numa sala: pergunta se troca (quando a sala de agora carregar)
    if (!familia.carregada() && tentativas < 40) tentarDepois();
    else familia.entrarPeloConvite(codigo);
    return;
  }
  familia.abrir("entrar");
  document.getElementById("familia-codigo").value = codigo;
}

async function verificarLinkDaSala() {
  let codigo = null;
  try { codigo = new URLSearchParams(location.search).get("sala"); } catch {}
  if (!codigo || !/^\d{5}$/.test(codigo)) return;
  history.replaceState(null, "", location.pathname);
  document.getElementById("boas-vindas").hidden = true; // quem veio pelo link vai direto para a sala
  if (appInstalado()) { abrirEntrarNaSala(codigo); return; }
  const aqui = await perguntar({
    titulo: `Convite para a sala ${codigo}`,
    texto: `Já tem o YAM instalado na tela inicial? Abra o app e toque em Jogar em sala → Entrar em sala, ` +
      `com o código ${codigo}: lá estão seu nome e suas partidas. Se não tem, dá para jogar aqui no navegador.`,
    sim: "Jogar aqui no navegador", nao: "Vou abrir o app"
  });
  if (aqui) abrirEntrarNaSala(codigo);
}

setTimeout(verificarLinkDaSala, 0);
const timerNovidades = setTimeout(() => { try { mostrarNovidadesSePrecisar(); } catch {} }, 1500);
if (timerNovidades && timerNovidades.unref) timerNovidades.unref();

// Ao abrir: quem está numa sala, ou estava jogando até meia hora atrás, volta direto para o
// jogo (o celular fecha o app sozinho quando a pessoa sai para responder uma mensagem); os
// outros veem a tela inicial.
const CHAVE_ESTAVA_JOGANDO = "yam-estava-jogando"; // a hora em que saiu do app com o jogo aberto (0: saiu de outra tela)
function anotarSeEstavaJogando() {
  try { localStorage.setItem(CHAVE_ESTAVA_JOGANDO, document.getElementById("tela-jogo").hidden ? 0 : Date.now()); } catch {}
}
document.addEventListener("visibilitychange", () => { if (document.hidden) anotarSeEstavaJogando(); });
window.addEventListener("pagehide", anotarSeEstavaJogando);
const estavaJogando = () => Date.now() - ler(CHAVE_ESTAVA_JOGANDO, 0) < 30 * 60 * 1000 &&
  !conferirTabelaExpirada() && situacaoDoJogo() === "andamento";
try { mostrarTela(ler("yam-familia", null) || estavaJogando() ? "tela-jogo" : "tela-inicio"); } catch {}

// Atalhos do ícone (segurar o ícone do app): ?abrir=dados ou ?abrir=historico
try {
  const atalho = new URLSearchParams(location.search).get("abrir");
  if (atalho === "dados") { mostrarTela("tela-jogo"); abrirDados(); }
  else if (atalho === "historico") abrirHistorico();
  if (atalho) history.replaceState(null, "", location.pathname);
} catch {}

// ---------- a tela acesa no meio da partida ----------
// Esperando a vez dos outros, ou jogando com os dados de verdade, a pessoa passa um tempo sem
// tocar no celular, e ele apagava a tela no meio do jogo. Com uma partida aberta, a tela fica
// acesa até 5 minutos depois do último toque (ou da última jogada da sala, que o familia.js
// avisa): esquecido na mesa, o celular apaga como sempre.
const TELA_ACESA_POR = 5 * 60 * 1000;
let telaAcesa = null, pedindoTelaAcesa = false, telaAcesaAte = 0, timerTelaAcesa = null;

const jogandoAgora = () => !document.hidden && !document.getElementById("tela-jogo").hidden &&
  ["sala", "andamento"].includes(situacaoDoJogo());

function cuidarDaTelaAcesa(alguemMexeu = true) {
  if (!navigator.wakeLock) return;
  if (alguemMexeu) telaAcesaAte = Date.now() + TELA_ACESA_POR;
  clearTimeout(timerTelaAcesa);
  if (!jogandoAgora() || Date.now() >= telaAcesaAte) {
    const acesa = telaAcesa;
    telaAcesa = null;
    if (acesa) acesa.release().catch(() => {});
    return;
  }
  timerTelaAcesa = setTimeout(() => cuidarDaTelaAcesa(false), telaAcesaAte - Date.now());
  if (telaAcesa || pedindoTelaAcesa) return;
  pedindoTelaAcesa = true;
  navigator.wakeLock.request("screen").then(acesa => {
    telaAcesa = acesa;
    acesa.addEventListener("release", () => { if (telaAcesa === acesa) telaAcesa = null; }); // (saiu do app: o celular solta sozinho)
  }).catch(() => {}) // (pouca bateria, ou ainda sem nenhum toque: tenta de novo no próximo)
    .then(() => { pedindoTelaAcesa = false; if (!jogandoAgora()) cuidarDaTelaAcesa(false); });
}
["click", "keydown"].forEach(tipo => document.addEventListener(tipo, () => cuidarDaTelaAcesa()));
document.addEventListener("visibilitychange", () => cuidarDaTelaAcesa(!document.hidden));

// ---------- ranking ----------
// A maior pontuação de cada jogador (uma por nome de usuário), de uma partida
// terminada: você e os seus amigos. Cada aparelho publica o recorde do próprio
// histórico (familia.js, que também filtra os amigos); aqui ficam a conta e a tela.

const MAIOR_PONTUACAO = 1948; // a tabela inteira no máximo (o Firebase recusa mais que isso)

function partidaTerminada(p) {
  return !!(p && p.valores && LINHAS_JOGO.every(l => [0, 1, 2, 3].every(c => (p.valores[`${l}-${c}`] ?? "") !== "")));
}

// Partida jogada contra alguém: numa sala com mais gente ou num desafio.
function partidaDisputada(p) {
  return !!p && ((p.sala && p.sala.jogadores >= 2) || p.emSala >= 2 ||
    !!(p.desafio && Array.isArray(p.desafio.contra) && p.desafio.contra.length));
}

// Desafio que alguém ainda pode jogar: fica fora do ranking até todos jogarem
// (ou o prazo acabar), para o total de quem jogou primeiro não aparecer (no
// ranking ou no perfil) antes de os outros terminarem. Os de antes desta regra
// continuam valendo como estavam.
const DESAFIO_ESPERA_DESDE = "2026-12-14";
const desafioEmAberto = p => !!(p && p.desafio && !p.desafio.fechado && String(p.data || "") >= DESAFIO_ESPERA_DESDE);

// Vale para o ranking a partida jogada numa sala com mais alguém ou num desafio
// (lá, só com os dados do app). Sozinho, dá para digitar qualquer ponto: fica
// no histórico e no recorde pessoal. Importada de um arquivo de backup, não vale.
function valeParaRanking(p) {
  return partidaDisputada(p) && !p.importada && !desafioEmAberto(p);
}

// A partida que vai para o ranking: a de maior total; empate, a mais antiga.
function melhorPartida(lista) {
  let melhor = null;
  for (const p of lista || []) {
    if (!partidaTerminada(p) || !valeParaRanking(p)) continue;
    const total = calcularTotais(p.valores).geral;
    if (!Number.isFinite(total) || total < 0 || total > MAIOR_PONTUACAO) continue;
    const data = dataDaPartida(p);
    if (!melhor || total > melhor.total || (total === melhor.total && data < melhor.data)) {
      melhor = { total, data };
    }
  }
  return melhor;
}

// Quando a partida terminou: pela hora do servidor (sala e desafio), para o
// relógio do aparelho não mudar de que mês ela é; senão, a data guardada.
function dataDaPartida(p) {
  return typeof p.terminouEm === "number" && Number.isFinite(p.terminouEm) ? new Date(p.terminouEm).toISOString() : p.data;
}

// A sala (ou o desafio) disse a hora do servidor em que esta partida terminou.
function anotarQuandoTerminou(em, codigoDesafio = null) {
  if (typeof em !== "number" || !Number.isFinite(em)) return;
  const p = codigoDesafio
    ? historico.find(x => x.desafio && x.desafio.codigo === codigoDesafio && partidaTerminada(x))
    : partidaCompleta() && window.familia && familia.ativa() ? entradaDaPartidaAtual() : null;
  if (!p || p.terminouEm === em) return;
  p.terminouEm = em;
  salvarHistorico();
}

// O nome para os lugares apertados (a barra da vez): só as primeiras palavras, se
// for comprido e mais ninguém da lista ficar igual ("Guilhermina Albuquer" vira
// "Guilhermina"; "Zé Carlos da Padaria", "Zé Carlos").
function nomeCurto(nome, outros = []) {
  const cortar = texto => {
    const palavras = String(texto || "").split(" ");
    let curto = palavras.shift();
    while (palavras.length && `${curto} ${palavras[0]}`.length <= 14) curto += ` ${palavras.shift()}`;
    return palavras.length ? curto.replace(/( (d[aeo]s?|e))+$/i, "") : curto;
  };
  const curto = cortar(nome);
  return outros.some(o => o !== nome && cortar(o) === curto) ? nome : curto;
}

// "2026-11": o mês de uma data (no fuso do aparelho).
function mesDe(data) {
  const d = new Date(data);
  return Number.isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

// "2026-11-05": o dia de uma data, também no fuso do aparelho (o toISOString dá o
// de Londres: depois das 21h, já é o dia seguinte).
const diaDe = data => `${mesDe(data)}-${String(new Date(data).getDate()).padStart(2, "0")}`;

const NOMES_DOS_MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto",
  "setembro", "outubro", "novembro", "dezembro"];
const nomeDoMes = mes => NOMES_DOS_MESES[Number(String(mes).slice(5, 7)) - 1] || "este mês";

// A melhor partida em sala ou desafio de um mês (para o ranking do mês).
function melhorPartidaDoMes(lista, mes) {
  return melhorPartida((lista || []).filter(p => p && mesDe(dataDaPartida(p)) === mes));
}

// "2026-10" para "2026-11"; "2025-12" para "2026-01".
function mesAnterior(mes) {
  const [a, m] = String(mes).split("-").map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
}

// A melhor partida em sala de um mês guardada no recorde: no campo do mês
// (mes/totalMes) ou do mês passado (mesPassado/totalMesPassado).
function doMesNoRecorde(r, mes) {
  const ok = (total, data) => typeof total === "number" && total >= 0 && total <= MAIOR_PONTUACAO && typeof data === "string";
  if (!r || !mes) return null;
  if (r.mes === mes && ok(r.totalMes, r.dataMes)) return { total: r.totalMes, data: r.dataMes };
  if (r.mesPassado === mes && ok(r.totalMesPassado, r.dataMesPassado)) return { total: r.totalMesPassado, data: r.dataMesPassado };
  return null;
}

// Ranking de um mês: quem tem partida em sala nele, com a melhor delas.
function rankingDoMes(lista, mes) {
  return (lista || []).map(r => ({ r, m: doMesNoRecorde(r, mes) })).filter(x => x.m)
    .map(({ r, m }) => ({ ...r, total: m.total, data: m.data }));
}

// Quem venceu um mês (empate: todos com a maior pontuação).
function campeoesDoMes(lista, mes) {
  const ranking = ordenarRanking(rankingDoMes(lista, mes));
  return ranking.filter(r => r.total === (ranking[0] && ranking[0].total));
}

// Ordem do ranking: mais pontos primeiro; empate, quem chegou antes.
function ordenarRanking(lista) {
  return [...lista].sort((a, b) => b.total - a.total || String(a.data).localeCompare(String(b.data)));
}

let voltarDoRankingPara = "tela-mais";

// Aba do ranking: "sempre" (recorde de sempre) ou "mes" (melhor do mês); fica lembrada.
const CHAVE_PERIODO_RANKING = "yam-ranking-periodo";
let periodoRanking = "sempre";
try { if (localStorage.getItem(CHAVE_PERIODO_RANKING) === "mes") periodoRanking = "mes"; } catch {}
let rankingCarregado = null; // o que veio da nuvem (trocar de aba não carrega de novo)

function escolherPeriodoRanking(periodo) {
  periodoRanking = periodo === "mes" ? "mes" : "sempre";
  try { localStorage.setItem(CHAVE_PERIODO_RANKING, periodoRanking); } catch {}
  mostrarPeriodoRanking();
  if (rankingCarregado) desenharRanking();
}

function mostrarPeriodoRanking() {
  const mes = nomeDoMes(mesDe(new Date()));
  document.querySelectorAll("#ranking-periodo button").forEach(b =>
    b.setAttribute("aria-checked", String(b.dataset.periodo === periodoRanking)));
  document.getElementById("ranking-dica").textContent = periodoRanking === "mes"
    ? `A melhor partida em sala ou desafio de você e dos seus amigos em ${mes}. Recomeça todo dia 1º.`
    : "A maior pontuação de você e dos seus amigos nas partidas em sala, com mais gente, e nos desafios. Partidas sozinho não contam.";
}

async function abrirRanking(de = "tela-mais") {
  voltarDoRankingPara = de;
  const lista = document.getElementById("lista-ranking");
  const meu = document.getElementById("ranking-meu");
  const podio = document.getElementById("ranking-podio");
  lista.innerHTML = "";
  podio.replaceChildren();
  podio.hidden = true;
  meu.hidden = true;
  document.getElementById("ranking-campeao").hidden = true;
  document.getElementById("ranking-sem-amigos").hidden = true;
  rankingCarregado = null;
  mostrarPeriodoRanking();
  falar("ranking", "Carregando o ranking…");
  mostrarTela("tela-ranking");
  if (!window.familia) { falar("ranking", "O ranking precisa de internet. Confira a conexão e tente de novo."); return; }

  let carregado;
  try {
    carregado = await familia.lerRanking();
  } catch {
    falar("ranking", "Não deu para carregar o ranking. Confira a internet e tente de novo.");
    return;
  }
  if (document.getElementById("tela-ranking").hidden) return; // saiu enquanto carregava
  rankingCarregado = carregado;
  desenharRanking();
}

function desenharRanking() {
  const lista = document.getElementById("lista-ranking");
  const meu = document.getElementById("ranking-meu");
  const podio = document.getElementById("ranking-podio");
  lista.innerHTML = "";
  podio.replaceChildren();
  meu.hidden = true;
  const doMes = periodoRanking === "mes";
  const mes = mesDe(new Date());
  const todos = ordenarRanking(doMes ? rankingDoMes(rankingCarregado, mes) : rankingCarregado || []);
  desenharCampeaoDoMes(doMes ? campeoesDoMes(rankingCarregado, mesAnterior(mes)) : [], mesAnterior(mes));

  const u = lerUsuario();
  const minhaPosicao = u ? todos.findIndex(r => r.chave === u.chave) : -1;
  const MOSTRAR = 100;
  desenharPilhasDoRanking(podio, todos.slice(0, 3), minhaPosicao);
  todos.slice(3, MOSTRAR).forEach((r, i) => lista.appendChild(linhaDoRanking(r, i + 3, i + 3 === minhaPosicao)));

  if (minhaPosicao >= MOSTRAR) {
    meu.hidden = false;
    meu.textContent = `Você está em ${minhaPosicao + 1}º, com ${todos[minhaPosicao].total} pontos.`;
  }
  const tenho = doMes ? melhorPartidaDoMes(historico, mes) : melhorPartida(historico);
  // só você e os amigos (com o banco ainda sem as regras dos amigos, todos)
  const soAmigos = !!(rankingCarregado && rankingCarregado.soAmigos);
  const semAmigos = soAmigos && !rankingCarregado.amigos;
  document.getElementById("ranking-sem-amigos").hidden = !semAmigos || !u;
  const quem = soAmigos ? " entre você e seus amigos" : "";
  falar("ranking", semAmigos && u
    ? "Adicione amigos para ver o ranking com eles. Só você e os seus amigos aparecem aqui."
    : !todos.length && !tenho
    ? (doMes ? `Ninguém${quem} terminou uma partida em sala ou um desafio em ${nomeDoMes(mes)} ainda. Seja o primeiro!`
      : `Ninguém${quem} entrou no ranking ainda. Termine uma partida em sala ou um desafio para ser o primeiro!`)
    : minhaPosicao >= 0 ? ""
    : !u ? "Para entrar no ranking, coloque seu nome em Mais e termine uma partida em sala ou um desafio."
    : tenho ? "Sua pontuação entra no ranking assim que a internet ajudar."
    : doMes ? `Termine uma partida em sala (com mais alguém) ou um desafio em ${nomeDoMes(mes)} para entrar.`
    : "Termine uma partida em sala (com mais alguém) ou um desafio para entrar no ranking.");
}

// Aba "Este mês": quem venceu o mês passado, numa faixa em cima.
function desenharCampeaoDoMes(campeoes, mes) {
  const caixa = document.getElementById("ranking-campeao");
  caixa.replaceChildren();
  caixa.hidden = !campeoes.length;
  if (!campeoes.length) return;
  const u = lerUsuario();
  const ehEu = r => !!u && r.chave === u.chave;
  caixa.insertAdjacentHTML("beforeend", '<svg class="icone" aria-hidden="true"><use href="#i-trofeu"/></svg>');
  const bolinhas = elemento("span", "campeao-avatares");
  campeoes.slice(0, 3).forEach(r => bolinhas.appendChild(avatar(r.nome, r.corMesa, "avatar", ehEu(r) ? "eu" : idDoRanking(r))));
  const nomes = campeoes.map(r => (ehEu(r) ? `${r.nome} (você)` : r.nome));
  const texto = elemento("span", "campeao-texto");
  texto.appendChild(elemento("small", "", `${campeoes.length > 1 ? "Empataram" : "Venceu"} em ${nomeDoMes(mes)}`));
  texto.appendChild(elemento("strong", "", nomes.length > 1 ? `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}` : nomes[0]));
  caixa.append(bolinhas, texto, elemento("span", "campeao-pontos", `${campeoes[0].total} pts`));
}

// Os três primeiros: pilhas de fichas de cassino na cor de cada um (a do 1º
// mais alta, no meio), com a inicial na ficha de cima.
function desenharPilhasDoRanking(caixa, tres, minhaPosicao) {
  const ALTURA = [7, 5, 3];
  caixa.hidden = !tres.length;
  [1, 0, 2].forEach(i => {
    const r = tres[i];
    const coluna = elemento("div", `pilha-coluna pilha-${i + 1}${r ? "" : " vazio"}${i === minhaPosicao ? " eu" : ""}`);
    if (r) {
      const pilha = elemento("div", "pilha");
      const m = MESAS[mesaDoJogador(r.nome, r.corMesa)];
      pilha.style.setProperty("--cor-jogador", m.cor);
      pilha.style.setProperty("--borda-jogador", m.borda);
      for (let k = 0; k < ALTURA[i]; k++) pilha.appendChild(elemento("span", "pilha-ficha"));
      pilha.appendChild(fichaDePe(avatar(r.nome, r.corMesa, `ficha ${["ouro", "prata", "bronze"][i]}`, i === minhaPosicao ? "eu" : idDoRanking(r)), i + 1));
      coluna.appendChild(elemento("span", "pilha-posicao", `${i + 1}º`));
      coluna.appendChild(pilha);
      coluna.appendChild(elemento("strong", "pilha-nome", i === minhaPosicao ? `${r.nome} (você)` : r.nome));
      const pontos = elemento("span", "pilha-pontos");
      contarAte(pontos, r.total, n => `${n} pts`);
      coluna.appendChild(pontos);
    }
    caixa.appendChild(coluna);
  });
}

// A identidade de quem está no ranking (para a foto): os recordes novos já vêm
// com ela; os antigos, pela chave do nome.
const idDoRanking = r => r.id || ((nomesAtuais && nomesAtuais.porChave) || {})[r.chave] || null;

function linhaDoRanking(r, i, eu) {
  const li = elemento("li", `item-ranking${eu ? " eu" : ""}${i < 3 ? ` podio-${i + 1}` : ""}`);
  li.appendChild(elemento("span", "ranking-posicao", `${i + 1}º`));
  li.appendChild(avatar(r.nome, r.corMesa, "avatar", eu ? "eu" : idDoRanking(r)));
  const info = elemento("span", "ranking-info");
  info.appendChild(elemento("strong", "", eu ? `${r.nome} (você)` : r.nome));
  if (r.data) info.appendChild(elemento("small", "", new Date(r.data).toLocaleDateString("pt-BR")));
  li.appendChild(info);
  li.appendChild(elemento("span", "ranking-pontos", String(r.total)));
  return li;
}

// ---------- amigos ----------
// A tela fica no familia.js (precisa do banco); aqui, abrir e voltar.
let voltarDosAmigosPara = "tela-mais";

function abrirAmigos(de = null) {
  const atual = telas.find(id => !document.getElementById(id).hidden);
  voltarDosAmigosPara = de || (atual && atual !== "tela-amigos" ? atual : "tela-mais");
  mostrarTela("tela-amigos");
  if (window.familia) { familia.abrirAmigos(); return; }
  document.getElementById("amigos-adicionar").hidden = true;
  falar("amigos", "Os amigos precisam de internet. Confira a conexão e tente de novo.");
  ["amigos-pedidos", "amigos-meus", "amigos-esperando", "amigos-sugestoes"].forEach(id => { document.getElementById(id).hidden = true; });
}

function voltarDosAmigos() {
  if (voltarDosAmigosPara === "tela-ranking") abrirRanking(voltarDoRankingPara); // (a lista de amigos pode ter mudado)
  else if (voltarDosAmigosPara === "tela-mais") abrirMais();
  else if (voltarDosAmigosPara === "tela-historico") abrirHistorico();
  else mostrarTela(voltarDosAmigosPara);
}

function voltarDoRanking() {
  if (voltarDoRankingPara === "tela-historico") abrirHistorico();
  else if (voltarDoRankingPara === "tela-mais") abrirMais();
  else if (voltarDoRankingPara === "tela-inicio") mostrarTela("tela-inicio");
  else mostrarTela(voltarDoRankingPara);
}

// ---------- Natal: a neve e a chave dos enfeites ----------
// A neve cai num canvas dentro da tela inicial e da tela do jogo (um em cada), a
// uns 30 quadros por segundo, e para quando a tela sai, o app vai para o fundo ou
// o celular pede menos movimento. No jogo ela é rala, miúda e meio transparente,
// para não atrapalhar ler a tabela.
const NEVE_DA_TELA = {
  "tela-inicio": { canvas: "neve", espaco: 7500, tamanho: 1, forca: 1 },
  "tela-jogo": { canvas: "neve-jogo", espaco: 10000, tamanho: 0.9, forca: 0.75 }
};

// Em que tela a neve cai agora (null: em nenhuma).
function telaDaNeve() {
  if (!enfeitado || typeof requestAnimationFrame !== "function" || document.visibilityState === "hidden" ||
    menosMovimento()) return null;
  if (!document.getElementById("tela-inicio").hidden) return "tela-inicio";
  return enfeitadoNoJogo && !document.getElementById("tela-jogo").hidden ? "tela-jogo" : null;
}

function cuidarDaNeve() {
  const onde = telaDaNeve();
  if (!onde || !medirNeve(onde)) {
    if (quadroDaNeve) cancelAnimationFrame(quadroDaNeve);
    quadroDaNeve = 0;
    return;
  }
  if (quadroDaNeve) return;
  neveEm = 0;
  quadroDaNeve = requestAnimationFrame(cairNeve);
}

// O canvas do tamanho da tela, com flocos na conta do espaço.
function medirNeve(onde) {
  const { canvas, espaco } = NEVE_DA_TELA[onde];
  const tela = document.getElementById(canvas);
  const w = tela.clientWidth, h = tela.clientHeight;
  if (!w || !h) return false;
  const antes = areaDaNeve && areaDaNeve.onde === onde ? areaDaNeve : null;
  if (antes && antes.w === w && antes.h === h) return true;
  const nitidez = Math.min(2, window.devicePixelRatio || 1);
  tela.width = Math.round(w * nitidez);
  tela.height = Math.round(h * nitidez);
  const ctx = tela.getContext("2d");
  ctx.setTransform(nitidez, 0, 0, nitidez, 0, 0);
  areaDaNeve = { ctx, w, h, onde };
  const quantos = Math.min(80, Math.round(w * h / espaco));
  // mudou de tamanho (girou, o teclado abriu): os mesmos flocos se ajeitam, sem pular
  flocosDeNeve = antes ? flocosDeNeve.slice(0, quantos) : [];
  for (const f of flocosDeNeve) { f.x *= w / antes.w; f.y *= h / antes.h; }
  while (flocosDeNeve.length < quantos) flocosDeNeve.push(novoFloco(Math.random() * h));
  return true;
}

// perto (1) cai rápido e é grande; longe (0) é um pontinho devagar
function novoFloco(y = -8, daNevasca = false) {
  const perto = Math.random() ** 1.6;
  return { x: Math.random() * areaDaNeve.w, y, perto, daNevasca, r: (1.1 + perto * 2.7) * NEVE_DA_TELA[areaDaNeve.onde].tamanho,
    cai: (16 + perto * 34) * (daNevasca ? 4 : 1), balanco: 6 + Math.random() * 14, fase: Math.random() * 6.3, gira: Math.random() * 3 };
}

function cairNeve(agora) {
  quadroDaNeve = requestAnimationFrame(cairNeve);
  if (neveEm && agora - neveEm < 30) return;
  const dt = neveEm ? Math.min(0.1, (agora - neveEm) / 1000) : 0;
  neveEm = agora;
  const { ctx, w, h, onde } = areaDaNeve;
  const { forca } = NEVE_DA_TELA[onde];
  const claro = temaAtual() === "light"; // no papel creme, o branco precisa de um contorno azulado
  ctx.clearRect(0, 0, w, h);
  ctx.lineCap = "round";
  flocosDeNeve = flocosDeNeve.filter(f => {
    f.y += f.cai * dt;
    f.fase += dt * 0.9;
    f.gira += dt * 0.5;
    if (f.y < h + 8) return true;
    if (f.daNevasca) return false; // a nevasca passa
    Object.assign(f, novoFloco());
    return true;
  });
  for (const f of flocosDeNeve) {
    const x = f.x + Math.sin(f.fase) * f.balanco;
    ctx.globalAlpha = (0.55 + f.perto * 0.4) * forca;
    ctx.beginPath();
    if (f.perto > 0.6) { // os de perto têm as seis pontas
      for (let k = 0; k < 3; k++) {
        const a = f.gira + k * Math.PI / 3, dx = Math.cos(a) * f.r * 1.5, dy = Math.sin(a) * f.r * 1.5;
        ctx.moveTo(x - dx, f.y - dy);
        ctx.lineTo(x + dx, f.y + dy);
      }
      if (claro) { ctx.strokeStyle = "#8fb0cc"; ctx.lineWidth = 2.6; ctx.stroke(); }
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.4;
      ctx.stroke();
    } else {
      ctx.arc(x, f.y, f.r, 0, 6.2832);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      if (claro) { ctx.strokeStyle = "#9dbad3"; ctx.lineWidth = 0.8; ctx.stroke(); }
    }
  }
  ctx.globalAlpha = 1;
}

// ---------- o personagem ----------
// Ele pisca, olha em volta e, no início, acena, batuca o lápis ou faz um dado do cartão
// pular. Nada roda quadro a quadro: de tempos em tempos, um relógio muda uma variável ou
// uma classe do desenho (o style.css faz o movimento). Para com o app no fundo ou se o
// aparelho pede menos movimento.
let relogioDoPersonagem = 0;
const entre = (de, ate) => de + Math.random() * (ate - de);

function cuidarDoPersonagem() {
  clearTimeout(relogioDoPersonagem);
  if (document.visibilityState === "hidden" || menosMovimento()) return;
  relogioDoPersonagem = setTimeout(() => { mexerPersonagem(); cuidarDoPersonagem(); }, entre(1700, 3600));
  if (relogioDoPersonagem && relogioDoPersonagem.unref) relogioDoPersonagem.unref(); // (nos testes, não segura o fim)
}

function mexerPersonagem() {
  const caras = [...document.querySelectorAll(".heroi, .logo-dado, .espiando svg")]
    .filter(c => c.getClientRects().length && !c.querySelector('[href="#cara-dorme"]'));
  if (!caras.length) return;
  const mudar = (propriedades, volta) => {
    const ajustar = sim => caras.forEach(c => Object.entries(propriedades).forEach(([nome, valor]) =>
      sim ? c.style.setProperty(nome, valor) : c.style.removeProperty(nome)));
    ajustar(true);
    setTimeout(() => ajustar(false), volta);
  };
  const sorte = Math.random(), noInicio = !document.getElementById("tela-inicio").hidden;
  if (noInicio && sorte > 0.72) {
    const personagem = document.getElementById("personagem"), dados = document.querySelectorAll(".espiando svg");
    if (sorte > 0.92 && dados.length) reanimar(dados[Math.floor(Math.random() * dados.length)], "pulinho");
    else if (sorte > 0.8 && window.innerWidth < 900) sorrir(personagem, 1100); // (no celular, o balão cobre a mão que acena)
    else fazerGesto(personagem, sorte > 0.8 ? "acenando" : "batucando");
  } else if (sorte > 0.5) {
    const [x, y] = [[4, -20], [-13, 0], [8, 17], [10, -6]][Math.floor(Math.random() * 4)];
    mudar({ "--olha-x": `${x}px`, "--olha-y": `${y}px` }, entre(700, 1500));
  } else mudar({ "--olho": "0.06" }, 130);
}

function fazerGesto(personagem, gesto) {
  personagem.classList.remove("acenando", "batucando");
  reanimar(personagem, gesto);
  clearTimeout(fazerGesto.volta);
  fazerGesto.volta = setTimeout(() => personagem.classList.remove(gesto), 1600);
}

// No alto da partida, ele ri do YAM e do bônus e fica triste com a casa riscada.
function reagirNaPartida(cara) {
  const rosto = document.querySelector("#tela-jogo .logo-dado");
  mudarCara(rosto, cara);
  reanimar(rosto, "pulando");
  clearTimeout(reagirNaPartida.volta);
  reagirNaPartida.volta = setTimeout(() => mudarCara(rosto, "feliz"), 2400);
}

// Tocou no personagem do início: ele pula e ri.
function brincarComPersonagem() {
  const personagem = document.getElementById("personagem");
  reanimar(personagem, "pulando");
  sorrir(personagem, 1400);
}

function sorrir(personagem, tempo) {
  personagem.classList.add("ri");
  clearTimeout(sorrir.volta);
  sorrir.volta = setTimeout(() => personagem.classList.remove("ri"), tempo);
}

// Tocou no boneco de neve: ele pula, os guizos tocam e vem uma nevasca.
function nevasca() {
  reanimar(document.getElementById("boneco-de-neve"), "pulando");
  tocar("guizos");
  vibrar(30);
  if (!quadroDaNeve || !areaDaNeve) return;
  const cabem = Math.max(0, 260 - flocosDeNeve.length); // tocando sem parar, não empilha sem fim
  for (let i = 0; i < Math.min(90, cabem); i++) flocosDeNeve.push(novoFloco(-8 - Math.random() * areaDaNeve.h * 0.9, true));
}

// Confere a data e a chave: enfeita (ou desenfeita) e, passada a época, devolve
// os dados e a textura de antes. Vale também para o app aberto na virada do dia.
function conferirNatal() {
  naEpocaDeNatal = epocaDeNatal();
  enfeitado = naEpocaDeNatal && !enfeitesDesligados();
  document.documentElement.toggleAttribute("data-natal", enfeitado);
  document.getElementById("linha-enfeites").hidden = !naEpocaDeNatal;
  document.getElementById("botao-enfeites").setAttribute("aria-checked", enfeitado);
  enfeitadoNoJogo = enfeitado && !enfeitesDoJogoDesligados();
  document.documentElement.toggleAttribute("data-natal-jogo", enfeitadoNoJogo);
  document.getElementById("linha-enfeites-jogo").hidden = !enfeitado; // sem enfeite nenhum, não há o que escolher
  document.getElementById("botao-enfeites-jogo").setAttribute("aria-checked", enfeitadoNoJogo);
  if (!naEpocaDeNatal) {
    voltarDoNatal(CHAVE_COR_DADOS, "marfim", dadosValidos, mostrarDados);
    voltarDoNatal(CHAVE_TEXTURA, texturaDe(null, mesaAtual()), texturaValida, mostrarTextura);
  }
  desenharEscolhaDados(); // a opção de Natal entra ou sai da vitrine
  desenharEscolhaTextura();
  cuidarDaNeve();
}

function alternarEnfeites() {
  try { localStorage.setItem(CHAVE_ENFEITES, enfeitado ? "0" : "1"); } catch {}
  conferirNatal();
  if (enfeitado) tocar("guizos"); // amostra ao ligar
}

// "Natal na partida", em Mais: a neve e as luzinhas da tela do jogo.
function alternarEnfeitesDoJogo() {
  try { localStorage.setItem(CHAVE_ENFEITES_JOGO, enfeitadoNoJogo ? "0" : "1"); } catch {}
  conferirNatal();
}

// "Escolher agora", nas novidades: abre Mais já nas cores.
function verEscolhasDeNatal() {
  abrirMais();
  document.getElementById("rotulo-dados").scrollIntoView({ block: "center" });
}

document.addEventListener("visibilitychange", () => {
  cuidarDoPersonagem();
  if (document.visibilityState === "hidden") { cuidarDaNeve(); return; }
  if (epocaDeNatal() !== naEpocaDeNatal) conferirNatal();
  if (enfeitado) cumprimentar(nomeJogador); // virou o dia
  cuidarDaNeve();
});
window.addEventListener("resize", () => { if (quadroDaNeve) cuidarDaNeve(); });
conferirNatal();

// ---------- fechar e voltar ----------
// As janelas, da que fica por cima para a que fica por baixo, e como fechar cada
// uma: serve para o Esc (computador) e para o voltar do Android.
const JANELAS = [
  ["janela-pergunta", () => responder(false)],
  ["janela-perfil", () => window.familia && familia.fecharPerfil()],
  ["janela-excluir-conta", () => responderExcluir(false)],
  ["vez-reacoes", () => window.familia && familia.alternarReacoes(false)],
  ["janela-chat", () => window.familia && familia.fecharChat()],
  ["janela-convidar", () => window.familia && familia.fecharConvites()],
  ["janela-recuperar", () => fecharRecuperar()],
  ["janela-email", () => fecharEmail()],
  ["boas-vindas", () => fecharBoasVindas()],
  ["janela-desafiar", () => window.familia && familia.fecharDesafiar()],
  ["janela-foto", () => fecharRecorte()],
  ["janela-nome", () => fecharJanelaNome()],
  ["janela-instalar", () => fecharInstalar()],
  ["janela-novidades", () => fecharNovidades()],
  ["janela-familia", () => window.familia && familia.fecharJanela()],
  ["janela-sala", () => fecharEscolhaSala()],
  ["janela-dados", () => fecharDados()],
  ["podio", () => fecharPodioDaTela()],
  ["familia-espera", () => window.familia && familia.fecharEspera()],
  ["fim-de-jogo", () => fecharFimDeJogo()],
  ["sala-espera", () => window.familia && familia.confirmarSair()], // (só fecha saindo da sala: pergunta antes)
  ["barra-marcar", () => sairDoModoMarcar()]
];
const estaAberta = id => { const el = document.getElementById(id); return !!el && !el.hidden; };
const janelaDeCima = () => JANELAS.find(([id]) => estaAberta(id));

document.addEventListener("keydown", evento => {
  if (evento.key !== "Escape" || evento.defaultPrevented) return;
  const aberta = janelaDeCima();
  if (!aberta) return;
  evento.preventDefault();
  aberta[1]();
});

// ---------- voltar do Android ----------
// O botão (ou o gesto) de voltar gasta uma entrada do histórico do navegador e,
// sem nenhuma, fecha o app. Então cada tela ou janela que abre vira uma entrada:
// voltar fecha a de cima, e o que fecha pelo próprio app leva a entrada junto. Na
// tela inicial não sobra nenhuma, e voltar sai do app, como em qualquer outro.

// Para que tela o "Voltar" de cada uma leva, e o que ele faz.
const VOLTAR_DA_TELA = {
  "tela-jogo": [() => "tela-inicio", () => mostrarTela("tela-inicio")],
  "tela-mais": [() => telaPrincipal, () => voltarParaPrincipal()],
  "tela-historico": [() => telaPrincipal, () => voltarParaPrincipal()],
  "tela-estatisticas": [() => voltarDasEstatisticasPara, () => voltarDasEstatisticas()],
  "tela-partida": [() => "tela-historico", () => voltarDaPartida()],
  "tela-regras": [() => voltarDasRegrasPara, () => voltarDasRegras()],
  "tela-ranking": [() => voltarDoRankingPara, () => voltarDoRanking()],
  "tela-amigos": [() => voltarDosAmigosPara, () => voltarDosAmigos()]
};

// Quantas vezes dá para voltar até a tela inicial, sem nenhuma janela.
function voltasAteOInicio() {
  let voltas = JANELAS.filter(([id]) => estaAberta(id)).length;
  if (estaAberta("boas-vindas")) voltas += slideAtual; // (volta um passo por vez)
  let tela = telas.find(estaAberta);
  if (tela === "tela-partida" && voltarPara) return voltas + voltasDaTabelaAberta;
  for (const vistas = new Set(); VOLTAR_DA_TELA[tela] && !vistas.has(tela); tela = VOLTAR_DA_TELA[tela][0]()) {
    vistas.add(tela);
    voltas++;
  }
  return voltas;
}

function voltarUmPasso() {
  const aberta = janelaDeCima();
  if (aberta && aberta[0] === "boas-vindas" && slideAtual > 0) mostrarSlide(slideAtual - 1);
  else if (aberta) aberta[1]();
  else {
    const tela = VOLTAR_DA_TELA[telas.find(estaAberta)];
    if (tela) tela[1]();
  }
}

let usaEntradas = /Android/i.test(String(navigator.userAgent || "")) && typeof MutationObserver === "function";
let entradas = usaEntradas ? Number(history.state && history.state.voltas) || 0 : 0; // (recarregou com telas abertas: continuam lá)
let tirandoEntradas = null; // o navegador ainda está tirando as que sobraram

function acertarEntradas() {
  if (!usaEntradas || tirandoEntradas) return;
  const voltas = voltasAteOInicio();
  while (entradas < voltas) history.pushState({ voltas: ++entradas }, "");
  if (entradas > voltas) {
    tirandoEntradas = setTimeout(() => { tirandoEntradas = null; }, 1000); // (se ele não avisar, segue assim mesmo)
    history.go(voltas - entradas);
  }
}

window.addEventListener("popstate", evento => {
  if (!usaEntradas) return;
  const foiOApp = !!tirandoEntradas;
  clearTimeout(tirandoEntradas);
  tirandoEntradas = null;
  entradas = Number(evento.state && evento.state.voltas) || 0;
  if (!foiOApp && entradas < voltasAteOInicio()) voltarUmPasso();
  acertarEntradas();
});

// Antes de trocar de página (Atualizar): as entradas das telas abertas são da
// página velha, e voltar cairia nela.
function tirarEntradas() {
  const quantas = entradas;
  if (!usaEntradas) return Promise.resolve();
  usaEntradas = false;
  if (!quantas) return Promise.resolve();
  return new Promise(pronto => {
    window.addEventListener("popstate", pronto, { once: true });
    setTimeout(pronto, 1000);
    history.go(-quantas);
  });
}

// O contorno de foco é de quem usa o teclado: com o dedo ele sai, e volta com o Tab ou as setas.
document.addEventListener("pointerdown", evento => {
  if (evento.pointerType === "mouse") delete document.documentElement.dataset.dedo;
  else document.documentElement.dataset.dedo = "";
}, { capture: true, passive: true });
document.addEventListener("keydown", evento => {
  if (evento.key === "Tab" || String(evento.key).startsWith("Arrow")) delete document.documentElement.dataset.dedo;
});

// ---------- o foco (teclado e leitor de tela) ----------
// A janela que abre recebe o foco (o leitor de tela lê o título dela) e, quando
// fecha, ele volta para o botão de onde a pessoa saiu. Digitando, ninguém tira o
// foco do campo; e ele nunca volta sozinho para um campo (abriria o teclado).
const aparece = el => !!el && el.isConnected && el.getClientRects().length > 0;

document.addEventListener("focusin", evento => {
  const camada = evento.target.closest && evento.target.closest(CAMADAS);
  if (camada) focoDaCamada.set(camada, evento.target);
});

function cuidarDoFoco() {
  const ativo = document.activeElement;
  const perdido = !aparece(ativo) || ativo === document.body;
  if (!perdido && digitandoTexto()) return;
  const janela = JANELAS.map(([id]) => document.getElementById(id)).find(el => el && !el.hidden && el.matches(CAMADAS));
  if (janela ? !perdido && janela.contains(ativo) : !perdido) return;
  const antes = focoDaCamada.get(janela || document.getElementById(telas.find(estaAberta)));
  if (aparece(antes) && !antes.matches("input, textarea, select")) antes.focus({ preventScroll: true });
  else if (janela) {
    const caixa = janela.matches("[role]") ? janela : janela.querySelector('[role="dialog"], [role="alertdialog"]');
    if (!caixa) return;
    caixa.tabIndex = -1;
    caixa.focus({ preventScroll: true });
  }
}

if (typeof MutationObserver === "function") {
  const abertas = new Set();
  const observador = new MutationObserver(mudancas => {
    for (const { target: el } of mudancas) {
      if (el.hidden) abertas.delete(el);
      else if (!abertas.has(el)) {
        abertas.add(el);
        // abriu de novo: o foco começa do começo (e não de onde parou da outra vez)
        if (el.matches(".janela, .fim-de-jogo, .boas-vindas") && !el.contains(document.activeElement)) focoDaCamada.delete(el);
      }
    }
    cuidarDoFoco();
    acertarEntradas();
    pintarBarra();
  });
  [...JANELAS.map(([id]) => id), ...telas].forEach(id => {
    observador.observe(document.getElementById(id), { attributes: true, attributeFilter: ["hidden"] });
  });
  observador.observe(document.getElementById("bv-pontos"), { subtree: true, attributes: true, attributeFilter: ["class"] }); // os passos das boas-vindas
  acertarEntradas();
}

cuidarDoPersonagem();
{ const t = setTimeout(() => document.getElementById("tela-inicio").classList.remove("entra"), 3000); if (t && t.unref) t.unref(); } // (a abertura já passou)

// chegou até aqui: o app carregou inteiro (o index.html confere)
window.yamCarregado = true;
riscoAnimado = true; // daqui em diante, riscar uma casa desenha o risco
