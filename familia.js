// YAM v191
// Partida em família: cada um joga no próprio celular e os placares só
// aparecem para todos quando o último jogador termina (pódio).
// Usa Firebase (login anônimo, ou com email e senha ligados a ele, + Realtime Database).

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, signInAnonymously, onAuthStateChanged, EmailAuthProvider, linkWithCredential,
  signInWithEmailAndPassword, sendPasswordResetEmail, deleteUser, sendEmailVerification, reload,
  reauthenticateWithCredential, unlink
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getDatabase, ref, get, set, update, remove, onValue, onDisconnect, runTransaction, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

// Configuração do projeto "yam-familia". Não é segredo: o que protege o banco
// são as regras de segurança configuradas no console do Firebase.
const firebaseConfig = {
  apiKey: "AIzaSyAG_-doO1gG3E_y6eKmAf51ez1luLLTLOM",
  authDomain: "yam-familia.firebaseapp.com",
  databaseURL: "https://yam-familia-default-rtdb.firebaseio.com",
  projectId: "yam-familia",
  storageBucket: "yam-familia.firebasestorage.app",
  messagingSenderId: "71560505019",
  appId: "1:71560505019:web:bc0e4f91bc25638ebeeb9e"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

const CHAVE_SESSAO = "yam-familia";   // { codigo, chave } da partida em família atual
let sessao = lerSessao();
let partida = null;                    // último estado recebido do banco
let pararEscuta = null;
let ultimoEnvio = "";
let podioMostrado = false;
let resultadoSala = null;              // colocação deste jogador no último pódio
let bolinhaNoIcone = -1;               // número mostrado no ícone do app (-1: ainda não conferido)
const CHAVE_MODO = "yam-modo-sala";    // última escolha ao criar: "livre" ou "vez"
let modoEscolhido = localStorage.getItem(CHAVE_MODO) === "vez" ? "vez" : "livre";
const CHAVE_SO_DADOS = "yam-so-dados"; // última escolha de "só os dados do app" ("0" = desmarcado)

// ---------- utilidades ----------

function lerSessao() {
  try { return JSON.parse(localStorage.getItem(CHAVE_SESSAO)); } catch { return null; }
}

function guardarSessao(s) {
  sessao = s;
  if (s) guardarNoAparelho(CHAVE_SESSAO, s);
  else localStorage.removeItem(CHAVE_SESSAO);
}

// "Daví  Carvalho" e "davi carvalho" viram a mesma chave: nomes não podem repetir.
function chaveDoNome(nome) {
  return nome.normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().trim().replace(/\s+/g, " ").replace(/[.#$[\]/]/g, "_");
}

async function usuario() {
  if (auth.currentUser) return auth.currentUser;
  await new Promise(pronto => { const parar = onAuthStateChanged(auth, () => { parar(); pronto(); }); });
  if (auth.currentUser) return auth.currentUser;
  return (await signInAnonymously(auth)).user;
}

const ehErroDeConexao = erro => /network|offline|unavailable/i.test(String((erro && (erro.code || erro.message)) || erro));

function mensagemDeErro(erro) {
  const texto = String((erro && (erro.code || erro.message)) || erro);
  if (/permission/i.test(texto)) return "O banco recusou o acesso. Atualize o app (feche e abra) e tente de novo.";
  if (ehErroDeConexao(erro)) {
    return `Não deu para falar com o servidor das salas. Confira a internet e tente de novo em alguns segundos. (${texto.slice(0, 60)})`;
  }
  return (erro && erro.message) || "Algo deu errado. Tente de novo.";
}

// Espera a conexão com o banco abrir (até `ms`). Ao voltar do segundo plano, o
// celular leva alguns segundos para reconectar.
function esperarConexao(ms) {
  return new Promise(pronto => {
    let parar = null;
    let acabou = false;
    const terminar = valor => {
      if (acabou) return;
      acabou = true;
      clearTimeout(limite);
      if (parar) parar();
      pronto(valor);
    };
    const limite = setTimeout(() => terminar(false), ms);
    parar = onValue(ref(db, ".info/connected"), snap => { if (snap.val() === true) terminar(true); });
    if (acabou && parar) parar();
  });
}

// Gravações esperam o servidor sem limite: aqui, depois de `ms`, desiste com erro de conexão.
function comLimite(promessa, ms = 15000) {
  return Promise.race([
    promessa,
    new Promise((_, falhou) => setTimeout(() => falhou(new Error("network: o servidor não respondeu")), ms))
  ]);
}

// Antes de criar ou entrar: espera a conexão (até 8 s); sem ela, avisa em vez de travar.
async function precisaDeConexao() {
  if (!await esperarConexao(8000)) throw new Error("network: sem conexão com o banco");
}

// O que muda a partida de todos (encerrar, pular…) só vai com conexão: sem ela,
// dá erro em vez de ficar esperando, e de ir sozinho bem depois.
async function comConexao(mandar) {
  const demora = setTimeout(() => {
    ultimoAviso = Date.now();
    mostrarLegenda(["Conectando…", "Esperando a internet para falar com a sala."]);
  }, 700);
  try { await precisaDeConexao(); } finally { clearTimeout(demora); }
  return comLimite(mandar());
}

// get() falha na hora ("client is offline") se a conexão ainda está abrindo:
// espera conectar e tenta de novo (até 3 vezes) antes de desistir.
async function lerDoBanco(caminho) {
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    try {
      return await get(ref(db, caminho));
    } catch (e) {
      if (!ehErroDeConexao(e)) throw e;
      await esperarConexao(5000);
    }
  }
  return get(ref(db, caminho));
}

// (sem os "fantasmas" de quem saiu, e cada pessoa uma vez só: ver jogadoresValidos, no app.js)
const jogadoresDe = p => jogadoresValidos(Object.entries((p && p.jogadores) || {}).map(([uid, j]) => ({ uid, ...j })));
const $ = id => document.getElementById(id);

// ---------- criar / entrar / sair ----------

async function entrar(codigo, nome, modo = null, soDados = null) {
  const user = await usuario();
  await comLimite(mandarSaidas()); // (saí sem internet: a sala fica sabendo antes de eu voltar)
  const raiz = `partidas/${codigo}`;
  const snap = await comLimite(lerDoBanco(raiz));
  if (!snap.exists() || !snap.child("criador").exists()) throw new Error("Não existe sala com esse código.");
  if (snap.child("revelada").val() || snap.child("encerrada").val()) throw new Error("A partida dessa sala já terminou.");

  const chave = chaveDoNome(nome);
  const jaTemNome = () => new Error(`Já tem alguém chamado "${nome}" nesta sala. Use outro nome (pode ser com sobrenome ou apelido).`);
  // Partida com vez já começada, e eu não estava nela: escolho quando jogo as
  // rodadas que perdi (antes de pegar o nome na sala: "Cancelar" não deixa rastro)
  const atraso = await perguntarAtraso(snap.val(), user.uid, chave, modo);
  // O nome está com outro aparelho, mas o nome de usuário é meu (recuperado com o
  // código): sou eu em outro aparelho e assumo o meu lugar. As regras só deixam
  // se este aparelho é o dono do nome de usuário agora.
  const meuNomeDeUsuario = (lerUsuario() || {}).chave === chave;
  let assumido = null;
  let resultado;
  try {
    resultado = await comLimite(runTransaction(ref(db, `${raiz}/nomes/${chave}`), atual => {
      assumido = null;
      if (atual === null || atual === user.uid) return user.uid;
      if (meuNomeDeUsuario) { assumido = atual; return user.uid; }
      return undefined;
    }));
  } catch (e) {
    if (assumido && negado(e)) throw jaTemNome();
    throw e;
  }
  if (!resultado.committed) throw jaTemNome();

  // se esse celular já estava na partida com outro nome, libera o nome antigo
  const chaveAntiga = snap.child(`jogadores/${user.uid}/chave`).val();
  if (chaveAntiga && chaveAntiga !== chave) await comLimite(remove(ref(db, `${raiz}/nomes/${chaveAntiga}`)));

  // sala com vez: o modo vem de quem criou; quem entra no meio começa na rodada atual
  const sala = snap.val();
  // sala que todos deixaram para terminar depois: sem ninguém dentro, o jeito dela
  // (com vez, só dados) vem do que este celular guardou junto com a tabela
  const daTabela = salaDaTabela();
  const lembrado = !jogadoresDe(sala).length && daTabela && daTabela.codigo === codigo && daTabela.jeito;
  const modoDaSalaAgora = modo || (lembrado && (lembrado.modo === "vez" ? "vez" : "livre")) || modoDaSala(sala);
  const soDadosAgora = soDados !== null ? soDados : lembrado ? !!lembrado.soDados : soDadosDaSala(sala);
  const pulos = pulosDe(sala);
  // quem entra começa na rodada de agora (ou do zero, se escolheu jogar as
  // perdidas agora). Quem volta com a tabela começada (para terminar a partida)
  // já tem casas marcadas: elas contam como as rodadas que jogou.
  const minhasCasas = casasMarcadas(), meusPulos = pulos[user.uid] || 0;
  const rodadaAgora = rodadasJogadas(sala, user.uid);
  // Quem chega atrasado e escolheu "Jogar agora" começa do zero: tem menos
  // vezes que todos, então joga as rodadas perdidas uma atrás da outra.
  const base = minhasCasas > 0 ? Math.max(0, rodadaAgora - minhasCasas - meusPulos - 1)
    : atraso && atraso.agora ? 0 : rodadaAgora;
  const jaEstava = snap.child(`jogadores/${user.uid}/entrouEm`).exists();
  if (snap.child(`desistiram/${user.uid}`).exists()) throw new Error("Você desistiu desta partida: não dá para voltar a ela.");
  // assumindo o lugar do outro aparelho: mesma ordem na vez e a mesma rodada
  const antigo = assumido ? snap.child(`jogadores/${assumido}`).val() : null;
  if (antigo && dispensadosDe(sala)[assumido]) {
    esquecerSala(codigo);
    desistiuDaSala(codigo, adversariosNaSala(sala, assumido));
    throw new Error("A partida dessa sala continuou sem você.");
  }
  if (antigo && antigo.terminou) throw new Error("Você já terminou esta partida no outro aparelho.");
  const baseAssumida = antigo
    ? Math.max(0, (antigo.casas || 0) + (antigo.base || 0) + (pulos[assumido] || 0) - minhasCasas) : null;
  const voltouDaPausa = (jaEstava && snap.child(`jogadores/${user.uid}/fora`).val() === true) || !!(antigo && antigo.fora === true);
  if (jaEstava && dispensadosDe(sala)[user.uid]) {
    esquecerSala(codigo);
    desistiuDaSala(codigo, adversariosNaSala(sala, user.uid));
    throw new Error("A partida dessa sala continuou sem você.");
  }

  const identidade = (lerUsuario() || {}).id || null; // as estatísticas dos outros acham a pessoa por ela
  await comLimite(update(ref(db, `${raiz}/jogadores/${user.uid}`), {
    nome, chave, id: identidade, corMesa: mesaAtual(), corDados: dadosAtuais(), terminou: false, total: null, colunas: null, valores: null,
    modo: modoDaSalaAgora, soDados: soDadosAgora, fora: null, // (voltou da pausa)
    casas: casasMarcadas(),
    base: antigo ? baseAssumida : jaEstava ? (sala.jogadores[user.uid].base || 0) : base,
    ...(antigo && typeof antigo.entrouEm === "number" ? { entrouEm: antigo.entrouEm }
      : jaEstava ? {} : { entrouEm: serverTimestamp() }), // a ordem da vez não muda se entrar de novo
    ...(assumido ? { assumiu: assumido, assumiuEm: serverTimestamp() } : {}),
    ...(voltouDaPausa ? { voltouEm: serverTimestamp() } : {}), // (a vez recomeça a contar)
    ...(atraso ? { atraso: { rodadas: atraso.rodadas, agora: atraso.agora } } : {}), // (os outros ficam sabendo)
    // quem criou a sala: o que só quem criou guarda (pulos e quem foi dispensado) vem junto
    ...(antigo && sala.criador === assumido ? { pulos: antigo.pulos || null, dispensados: antigo.dispensados || null } : {})
  }));
  // e este aparelho passa a ser quem criou (as regras deixam só o dono do nome de usuário)
  if (antigo && sala.criador === assumido) await comLimite(set(ref(db, `${raiz}/criador`), user.uid)).catch(() => {});
  guardarSessao({ codigo, chave });
  guardarSalaCriada(codigo); // (para apagar a sala depois de 3 dias, se ninguém apagou)
  if (voltouDaPausa) chamarQuemPausou("voltou"); // quem ainda está fora fica sabendo
  // a tabela é desta sala (se sair, dá para voltar e terminar enquanto ela não fechar)
  const prazo = typeof sala.criadaEm === "number" ? sala.criadaEm + PRAZO_DA_SALA : null;
  marcarSalaDaTabela(codigo, { modo: modoDaSalaAgora, soDados: !!soDadosAgora, ...(prazo ? { prazo } : {}) });
  // os dados: a vez pela metade desta sala continua; de outra tabela, não entram
  dadosAoEntrarNaSala([snap.child(`jogadores/${user.uid}/dadosDaVez`).val(), antigo && antigo.dadosDaVez]);
  ultimoEnvio = "";
  podioMostrado = false;
  reiniciarVez();
  escutar();
  if (atraso) {
    const n = atraso.rodadas;
    ultimoAviso = Date.now();
    mostrarLegenda(atraso.agora
      ? [n === 1 ? "Você joga a rodada que perdeu agora" : `Você joga as ${n} rodadas que perdeu agora`,
        n === 1 ? "Depois, a vez segue a ordem da sala." : "Uma atrás da outra. Depois, a vez segue a ordem da sala."]
      : ["Você entrou na rodada de agora",
        n === 1 ? "A rodada que você perdeu fica para o final." : `As ${n} rodadas que você perdeu ficam para o final.`]);
  }
  return true;
}

// Quantas rodadas a partida já andou (a de quem está mais atrás), sem contar
// quem já terminou: é o que quem entra agora perdeu.
function rodadasJogadas(sala, uid) {
  const pulos = pulosDe(sala);
  const outros = jogadoresDe(sala).filter(j => j.uid !== uid && !j.terminou);
  return outros.length ? Math.min(...outros.map(j => (j.casas || 0) + (j.base || 0) + (pulos[j.uid] || 0))) : 0;
}

// Entrando numa partida com vez que já começou (sem estar nela antes e com a
// tabela zerada): pergunta se joga as rodadas perdidas agora ou no final.
// Devolve { rodadas, agora } ou null (não é o caso); "Cancelar" desiste de entrar.
async function perguntarAtraso(sala, uid, chave, modo = null) {
  if (!sala || sala.iniciada === false || casasMarcadas() > 0) return null;
  if (sala.jogadores && sala.jogadores[uid] && sala.jogadores[uid].entrouEm) return null; // já estava
  const dono = sala.nomes && sala.nomes[chave];
  if (dono && dono !== uid) return null; // assumindo o lugar do outro aparelho (ou nome de outro)
  if ((modo || modoDaSala(sala)) !== "vez" || !jogadoresDe(sala).length) return null;
  const n = rodadasJogadas(sala, uid);
  if (n <= 0) return null;
  const resposta = await perguntar({
    titulo: "A partida já começou",
    texto: (n === 1 ? "Os outros já jogaram 1 rodada. Quando você quer jogar a sua?"
      : `Os outros já jogaram ${n} rodadas. Quando você quer jogar as suas ${n}?`) + "\n" +
      (n === 1 ? "Agora: você joga a rodada já, e os outros esperam." : `Agora: você joga as ${n} em seguida, e os outros esperam.`) + "\n" +
      "No final: você entra na rodada de agora e joga " + (n === 1 ? "a que perdeu" : `as ${n} que perdeu`) + " quando os outros terminarem.",
    sim: "Jogar agora", outro: "No final", nao: "Cancelar", outroComoBotao: true
  });
  if (resposta !== true && resposta !== "outro") {
    const e = new Error("cancelado");
    e.cancelado = true;
    throw e;
  }
  return { rodadas: n, agora: resposta === true };
}

// Salas com mais de 3 dias são apagadas pelo celular que as criou: cada celular
// guarda os códigos das salas que criou e, ao abrir o app ou criar outra sala,
// apaga as que já passaram de 3 dias. As regras do Firebase só deixam apagar
// uma sala inteira quando ela tem mais de 3 dias (aqui: 3,5 dias, de folga
// caso o relógio do celular esteja adiantado).
const DIA = 24 * 60 * 60 * 1000;
const CHAVE_CRIADAS = "yam-salas-criadas"; // [{ codigo, em }]

function salasCriadas() {
  try { return JSON.parse(localStorage.getItem(CHAVE_CRIADAS)) || []; } catch { return []; }
}

// Toda sala em que este aparelho entrou (não só as que criou): depois de 3 dias,
// quem abrir o app primeiro apaga a sala (quem criou pode nunca mais voltar).
function guardarSalaCriada(codigo) {
  if (salasCriadas().some(s => s.codigo === codigo)) return;
  gravarJson(CHAVE_CRIADAS, [...salasCriadas(), { codigo, em: Date.now() }]);
}

// Ao abrir o app, uma vez por dia, apaga as salas vencidas da lista.
const CHAVE_LIMPEZA = "yam-limpeza-salas";
function limparSalasAoAbrir() {
  try { if (Date.now() - (Number(localStorage.getItem(CHAVE_LIMPEZA)) || 0) < DIA) return; } catch { return; }
  limparSalasAntigas().then(() => { try { localStorage.setItem(CHAVE_LIMPEZA, String(Date.now())); } catch {} }).catch(() => {});
}

// Salas criadas antes da lista de abertas (até a versão 136): quem criou põe a
// sala na lista, uma vez, para o servidor de avisos cuidar dela também.
const CHAVE_NA_LISTA = "yam-salas-na-lista";
async function porSalasAntigasNaLista() {
  try { if (localStorage.getItem(CHAVE_NA_LISTA) === "1") return 0; } catch { return 0; }
  let postas = 0;
  try {
    const user = await usuario();
    for (const s of salasCriadas()) {
      if ((await lerDoBanco(`partidas/${s.codigo}/criador`)).val() !== user.uid) continue;
      await set(ref(db, `abertas/${s.codigo}`), true);
      postas++;
    }
    localStorage.setItem(CHAVE_NA_LISTA, "1");
  } catch { /* sem conexão: tenta na próxima vez que abrir */ }
  return postas;
}

async function limparSalasAntigas() {
  const limite = Date.now() - 3.5 * DIA;
  const antigas = salasCriadas().filter(s => s.em < limite);
  if (!antigas.length) return [];
  try { await usuario(); } catch { return []; }
  const apagadas = [];
  for (const sala of antigas) {
    if (sessao && sessao.codigo === sala.codigo) continue; // ainda estou nela
    try {
      const existe = (await lerDoBanco(`partidas/${sala.codigo}/criadaEm`)).exists();
      if (existe) await remove(ref(db, `partidas/${sala.codigo}`));
      await remove(ref(db, `abertas/${sala.codigo}`)).catch(() => {});
      apagadas.push(sala.codigo); // apagada agora ou já não existia
    } catch {
      // sem conexão ou ainda não pode: tenta de novo outra vez (desiste depois de 30 dias)
      if (sala.em < Date.now() - 30 * DIA) apagadas.push(sala.codigo);
    }
  }
  gravarJson(CHAVE_CRIADAS, salasCriadas().filter(s => !apagadas.includes(s.codigo)));
  return apagadas;
}

async function criar(nome, modo = "livre", soDados = false) {
  const user = await usuario();
  for (let tentativa = 0; tentativa < 6; tentativa++) {
    const codigo = String(Math.floor(10000 + Math.random() * 90000));
    const r = await comLimite(runTransaction(ref(db, `partidas/${codigo}/criador`),
      atual => atual === null ? user.uid : undefined));
    if (r.committed) {
      await comLimite(update(ref(db, `partidas/${codigo}`), { criadaEm: serverTimestamp() }));
      // na lista de salas abertas: todo dia o servidor de avisos avisa quem pausou
      // no último dia e apaga as salas vencidas (com as regras antigas, fica de fora)
      await comLimite(set(ref(db, `abertas/${codigo}`), true)).catch(() => {});
      // sala de espera: só começa quando quem criou tocar em Começar (com as regras
      // antigas a gravação é recusada e a sala começa na hora, como antes)
      await comLimite(update(ref(db, `partidas/${codigo}`), { iniciada: false })).catch(() => {});
      await entrar(codigo, nome, modo, soDados);
      guardarSalaCriada(codigo);
      limparSalasAntigas(); // em segundo plano
      return codigo;
    }
  }
  throw new Error("Não foi possível criar a sala. Tente de novo.");
}

function pararDeEscutar() {
  if (pararEscuta) pararEscuta();
  pararEscuta = null;
}

// Sair, pausar e desistir valem na hora neste aparelho, com ou sem internet.
function largarSala() {
  pararDeMarcarAberto();
  pararDeEscutar();
  guardarSessao(null);
  partida = null;
  reiniciarVez();
  atualizarBarra();
  fecharEspera();
}

// O que a sala precisa saber de quem saiu fica anotado até o servidor confirmar:
// sem internet, vai quando ela voltar, mesmo que a pessoa feche o app antes.
const CHAVE_SAIDAS = "yam-saidas-da-sala"; // [{ em, gravacoes: [["set" | "update" | "remove", caminho, valor]] }]
let saidas = null; // (a lista daqui; a do aparelho vale ao abrir o app de novo)
let mandandoSaidas = null;

function avisarSaida(gravacoes) {
  saidas = [...(saidas || lerJson(CHAVE_SAIDAS, [])), { em: Date.now(), gravacoes }];
  gravarJson(CHAVE_SAIDAS, saidas);
  comLimite(mandarSaidas(), 5000).catch(() => {
    ultimoAviso = Date.now();
    mostrarLegenda(["Você saiu, mas está sem internet", "A sala só fica sabendo quando a conexão voltar."]);
  });
}

function mandarSaidas() {
  const mandar = { set, update, remove };
  return mandandoSaidas ||= (async () => {
    saidas ||= lerJson(CHAVE_SAIDAS, []);
    while (saidas.length) {
      const { em, gravacoes } = saidas[0];
      if (Date.now() - em < PRAZO_DA_SALA) for (const [como, caminho, ...valor] of gravacoes) {
        try { await mandar[como](ref(db, caminho), ...valor); }
        catch (e) { if (ehErroDeConexao(e)) return; } // recusada: a sala já não me espera mais
      }
      saidas = saidas.slice(1);
      gravarJson(CHAVE_SAIDAS, saidas);
    }
  })().finally(() => { mandandoSaidas = null; });
}

function sair(antes = []) {
  if (!sessao) return;
  const { codigo, chave } = sessao;
  const uid = minhaUid();
  largarSala();
  if (uid) avisarSaida([...antes, ["remove", `partidas/${codigo}/jogadores/${uid}`], ["remove", `partidas/${codigo}/nomes/${chave}`]]);
}

// Continuar uma partida pela metade que era desta sala: se ela ainda está aberta,
// abre "Entrar em sala" com o código (e entra direto, com nome de usuário).
async function voltarParaSala(codigo) {
  let sala = null;
  try {
    await usuario();
    sala = (await comLimite(lerDoBanco(`partidas/${codigo}`))).val();
  } catch {
    ultimoAviso = Date.now();
    mostrarLegenda(["Sem conexão", `Continue aqui. Para voltar à sala ${codigo}, entre com o código quando tiver internet.`]);
    return;
  }
  const uid = minhaUid();
  if (sala && uid && sala.jogadores && sala.jogadores[uid] && dispensadosDe(sala)[uid]) {
    esquecerSala(codigo);
    desistiuDaSala(codigo, adversariosNaSala(sala, uid));
    ultimoAviso = Date.now();
    mostrarLegenda(["A partida continuou sem você", "Termine a sua tabela aqui, sozinho."]);
    return;
  }
  if (!sala || !sala.criador) {
    // a sala expirou (passou o prazo e foi apagada): a partida não dá mais para terminar
    marcarSalaExpirada(codigo);
    ultimoAviso = Date.now();
    mostrarLegenda(AVISO_SALA_EXPIROU(codigo));
    abrirHistorico(); // lá ela aparece com o cadeado
    return;
  }
  if (sala.revelada || sala.encerrada) {
    esquecerSala(codigo);
    ultimoAviso = Date.now();
    mostrarLegenda([`A sala ${codigo} fechou`, "Os outros já terminaram. Termine a sua aqui, sozinho."]);
    return;
  }
  abrir("entrar");
  $("familia-titulo").textContent = "Voltar para a sala";
  $("familia-explica").textContent = `Sua tabela continua de onde parou, na sala ${codigo}.`;
  $("familia-codigo").value = codigo;
  if ($("familia-nome").value && lerUsuario()) acaoJanela("entrar");
}

// ---------- nome de usuário ----------
// usuarios/<chave do nome> = { dono, segredo, nome }. As regras deixam gravar
// um nome livre, regravar o próprio e "pegar" um nome de outro celular só com
// o mesmo segredo (o resumo SHA-256 do código de recuperação). Da lista só dá
// para ler o campo "nome" (para conferir se existe); o segredo e o dono, não.
// Um nome tomado aparece como "permissão negada" ao tentar gravar.

const formatarCodigo = digitos => `${digitos.slice(0, 4)}-${digitos.slice(4, 8)}`;

function gerarCodigo() {
  const n = new Uint32Array(1);
  crypto.getRandomValues(n);
  return formatarCodigo(String(n[0] % 100000000).padStart(8, "0"));
}

async function segredoDe(chave, codigo) {
  const digitos = String(codigo).replace(/\D/g, "");
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`yam:${chave}:${digitos}`));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");
}

const negado = e => /permission/i.test(String((e && (e.code || e.message)) || e));

// Identidade do jogador: fixa, não muda quando ele troca de nome. Fica em
// usuarios/<chave>/id (todos podem ler) e é por ela que o histórico na nuvem e
// as estatísticas de quem jogou contra ele acham a pessoa.
function gerarId() {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return "j" + [...b].map(x => x.toString(16).padStart(2, "0")).join("");
}

// A identidade registrada para um nome: o id, null (sem identidade ainda) ou
// undefined (o banco ainda está com as regras antigas e não deixa ler).
async function idPublicoDe(chave) {
  try {
    return (await comLimite(lerDoBanco(`usuarios/${chave}/id`))).val() || null;
  } catch (e) {
    if (negado(e)) return undefined;
    throw e;
  }
}

// update (e não set): sem `id`, a identidade que já estava no nome continua lá
async function gravarNome(nome, codigo, id) {
  const user = await usuario();
  const chave = chaveDoNome(nome);
  const cod = formatarCodigo(String(codigo).replace(/\D/g, ""));
  await comLimite(update(ref(db, `usuarios/${chave}`), {
    dono: user.uid, segredo: await segredoDe(chave, cod), nome, em: serverTimestamp(), ...(id ? { id } : {})
  }));
  return { nome, chave, codigo: cod, ...(id ? { id } : {}) };
}

function nomeTomado(nome) {
  const erro = new Error(`Já existe alguém com o nome "${nome}". Escolha outro nome ` +
    "(pode ser com sobrenome ou apelido). Se é você em outro aparelho, recupere com o código.");
  erro.tomado = true;
  return erro;
}

// Antes de criar ou entrar numa sala. Devolve true se registrou agora (nome novo).
async function garantirUsuario(nome) {
  const local = lerUsuario();
  const mesmo = !!local && local.chave === chaveDoNome(nome);
  try {
    // o mesmo nome continua com a mesma identidade; um nome novo ganha uma nova
    const u = await gravarNome(nome, mesmo ? local.codigo : gerarCodigo(), mesmo ? local.id : gerarId());
    guardarUsuario(mesmo ? { ...local, ...u } : u);
    if (!mesmo) historicoMudou(); // nome novo: o histórico daqui sobe para a nuvem
    return !mesmo;
  } catch (e) {
    if (negado(e)) throw nomeTomado(nome);
    throw e;
  }
}

// Outro aparelho: o nome volta com o código certo. Antes confere se o nome
// existe (senão um erro de digitação criaria um nome novo). As regras deixam ler
// só o campo "nome" de cada usuário; com as regras antigas a leitura é negada e
// segue como antes.
async function recuperar(nome, codigo) {
  await usuario();
  let existe = true;
  try {
    existe = (await comLimite(lerDoBanco(`usuarios/${chaveDoNome(nome)}/nome`))).exists();
  } catch (e) {
    if (!negado(e)) throw new Error(mensagemDeErro(e));
  }
  if (!existe) {
    throw new Error(`Não existe o nome de usuário "${nome}". Confira como ele está escrito em Mais, no outro aparelho.`);
  }
  try {
    // a identidade que já está no nome vem junto (gravarNome não mexe nela)
    const id = await idPublicoDe(chaveDoNome(nome)).catch(() => null);
    guardarUsuario(await gravarNome(nome, codigo, id || undefined));
  } catch (e) {
    if (negado(e)) throw new Error("Nome ou código não confere. Confira e tente de novo.");
    throw new Error(mensagemDeErro(e));
  }
  return sincronizarHistorico(); // as partidas da nuvem voltam (devolve quantas)
}

// Trocar o nome de usuário: o nome novo fica com o mesmo código e a mesma
// identidade, então o histórico na nuvem (guardado pela identidade) não muda de
// lugar. O cofre passa a dizer o nome novo, e os outros aparelhos da pessoa
// trocam sozinhos (seguirTrocaDeNome). Só então o nome antigo é liberado.
async function trocarNome(novo) {
  await sincronizarHistorico(); // garante a identidade e o histórico em dia antes
  const antigo = lerUsuario();
  const id = antigo.id || gerarId();
  let u;
  try {
    u = await gravarNome(novo, antigo.codigo, id);
  } catch (e) {
    if (negado(e)) throw nomeTomado(novo);
    throw new Error(mensagemDeErro(e));
  }
  if (antigo.chave !== u.chave) {
    const cofre = await cofreDe(id, u.codigo);
    await comLimite(update(ref(db, `historicos/${cofre}`), { "perfil/nome": u.nome, "perfil/chave": u.chave })).catch(() => {});
    // a lista pública de nomes: o de agora e os que a pessoa já usou
    await comLimite(update(ref(db, `identidades/${id}`), {
      nome: u.nome, chave: u.chave, [`antigos/${antigo.chave}`]: true
    })).catch(() => {});
    // só o aparelho dono do nome pode apagá-lo: com o código, o nome antigo volta para cá antes
    await gravarNome(antigo.nome, antigo.codigo, id).catch(() => {});
    await remove(ref(db, `ranking/${antigo.chave}`)).catch(() => {}); // o recorde volta no nome novo
    await remove(ref(db, `usuarios/${antigo.chave}`)).catch(() => {});
  }
  guardarUsuario({ ...antigo, ...u });
  historicoMudou();
  guardarConta().catch(() => {});
}

// ---------- entrar com email e senha ----------
// Opcional, por cima do nome de usuário + código (que continua valendo). O
// email fica ligado à conta do Firebase que já está neste aparelho (o mesmo
// uid: nada muda de dono nem de lugar) e contas/<uid> = { chave, nome, codigo,
// id } guarda o nome e o código, que só essa conta lê. Em outro aparelho,
// entrar com o email traz o nome e o código e faz a mesma recuperação do
// código (recuperar). Esqueceu a senha: o Firebase manda um link por email.
// Para saber que o email é dela mesmo, ao cadastrar vai um link de confirmação
// (entrar funciona sem confirmar; Mais fica lembrando, e dá para trocar o email).

function emailDaConta() {
  const user = auth.currentUser;
  const p = user && (user.providerData || []).find(x => x && x.providerId === "password");
  return p ? p.email || user.email || "" : null;
}

// Guarda (ou atualiza) o nome e o código na conta com email deste aparelho.
async function guardarConta() {
  const u = lerUsuario();
  if (!u || !auth.currentUser || emailDaConta() === null) return false;
  await comLimite(set(ref(db, `contas/${auth.currentUser.uid}`), {
    chave: u.chave, nome: u.nome, codigo: u.codigo, ...(u.id ? { id: u.id } : {})
  }), 8000);
  return true;
}

function erroDoEmail(e) {
  const c = String((e && (e.code || e.message)) || e);
  if (/invalid-email|missing-email/.test(c)) return "Esse email não parece certo. Confira e tente de novo.";
  if (/weak-password|missing-password/.test(c)) return "A senha precisa ter pelo menos 6 letras ou números.";
  if (/email-already-in-use|credential-already-in-use/.test(c)) {
    return "Esse email já está cadastrado no YAM (talvez por você, em outro aparelho). Se for seu, ele já vale para entrar: não precisa cadastrar de novo.";
  }
  if (/wrong-password|invalid-credential|invalid-login-credentials|user-not-found/.test(c)) {
    return "Email ou senha não confere. Confira e tente de novo, ou toque em Esqueci a senha.";
  }
  if (/too-many-requests/.test(c)) return "Muitas tentativas seguidas. Espere alguns minutos e tente de novo.";
  if (/operation-not-allowed|admin-restricted/.test(c)) return "O login com email ainda não está ligado no servidor do YAM.";
  if (/provider-already-linked/.test(c)) return "Este aparelho já entra com email.";
  if (/user-disabled/.test(c)) return "Essa conta foi desativada.";
  if (/requires-recent-login/.test(c)) return "Por segurança, entre de novo com o email e a senha e tente outra vez.";
  return mensagemDeErro(e);
}

// Liga o email e a senha à conta deste aparelho (com nome de usuário).
async function cadastrarEmail(email, senha) {
  const local = lerUsuario();
  if (!local) throw new Error("Primeiro escolha seu nome de usuário.");
  if (emailDaConta() !== null) throw new Error(erroDoEmail("provider-already-linked"));
  const user = await usuario();
  await precisaDeConexao();
  await garantirUsuario(local.nome); // este aparelho é o dono do nome (as regras pedem para guardar a conta)
  try {
    await linkWithCredential(user, EmailAuthProvider.credential(String(email).trim(), String(senha)));
  } catch (e) {
    throw new Error(erroDoEmail(e));
  }
  try {
    await guardarConta();
  } catch {
    // o email já vale; o nome e o código vão na próxima vez que o app abrir com internet
  }
  await mandarConfirmacao().catch(() => {}); // (dá para reenviar em Mais)
  mostrarUsuario();
  return emailDaConta();
}

const emailConfirmado = () => !!(auth.currentUser && auth.currentUser.emailVerified);

// O link "confirme seu email" (de novo, se a pessoa pedir).
async function mandarConfirmacao() {
  const user = auth.currentUser;
  if (!user || emailDaConta() === null) throw new Error("Este aparelho ainda não entra com email.");
  auth.languageCode = "pt-BR";
  try {
    await sendEmailVerification(user);
  } catch (e) {
    throw new Error(erroDoEmail(e));
  }
}

// A pessoa já tocou no link? (o Firebase só conta depois de recarregar a conta)
async function conferirEmail() {
  const user = auth.currentUser;
  if (!user || emailDaConta() === null || user.emailVerified) return emailConfirmado();
  try { await reload(user); } catch {}
  mostrarUsuario();
  return emailConfirmado();
}

// Email digitado errado: confere a senha, solta o email de antes e liga o
// certo (a mesma conta, o mesmo uid; a senha continua a mesma). Se o novo não
// der, o de antes volta.
async function trocarEmail(novo, senha) {
  const user = auth.currentUser;
  const antigo = emailDaConta();
  if (!user || antigo === null) throw new Error("Este aparelho ainda não entra com email.");
  novo = String(novo).trim();
  if (novo.toLowerCase() === antigo.toLowerCase()) throw new Error("Esse já é o email cadastrado.");
  await precisaDeConexao();
  try {
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(antigo, String(senha)));
  } catch (e) {
    if (/wrong-password|invalid-credential|invalid-login-credentials/.test(String((e && e.code) || e))) {
      throw new Error("A senha não confere. Confira e tente de novo.");
    }
    throw new Error(erroDoEmail(e));
  }
  try {
    await unlink(user, "password");
  } catch (e) {
    throw new Error(erroDoEmail(e));
  }
  try {
    await linkWithCredential(user, EmailAuthProvider.credential(novo, String(senha)));
  } catch (e) {
    await linkWithCredential(user, EmailAuthProvider.credential(antigo, String(senha))).catch(() => {});
    mostrarUsuario();
    throw new Error(erroDoEmail(e));
  }
  await mandarConfirmacao().catch(() => {});
  guardarConta().catch(() => {});
  mostrarUsuario();
  return emailDaConta();
}

// Outro aparelho: entra com o email e a senha, e o nome e o código voltam
// (pelo mesmo caminho do "Recuperar com o código"). Devolve quantas partidas chegaram.
async function entrarComEmail(email, senha) {
  await precisaDeConexao();
  let user;
  try {
    user = (await signInWithEmailAndPassword(auth, String(email).trim(), String(senha))).user;
  } catch (e) {
    throw new Error(erroDoEmail(e));
  }
  const conta = (await comLimite(lerDoBanco(`contas/${user.uid}`), 8000)).val();
  if (!conta || typeof conta.nome !== "string" || typeof conta.codigo !== "string") {
    throw new Error("Esse email ainda não tem nome de usuário guardado. Entre com o nome e o código, e cadastre o email de novo em Mais.");
  }
  // quem trocou de nome em outro aparelho: o nome de agora vem da identidade (o código é o mesmo)
  let nome = conta.nome;
  if (typeof conta.id === "string") {
    try {
      const ident = (await comLimite(lerDoBanco(`identidades/${conta.id}`), 8000)).val();
      if (ident && typeof ident.nome === "string" && ident.nome) nome = ident.nome;
    } catch {}
  }
  const chegaram = await recuperar(nome, conta.codigo);
  guardarConta().catch(() => {}); // (com o nome de agora)
  mostrarUsuario();
  return chegaram;
}

async function esqueciASenha(email) {
  auth.languageCode = "pt-BR";
  try {
    await sendPasswordResetEmail(auth, String(email).trim());
  } catch (e) {
    throw new Error(erroDoEmail(e));
  }
}

// ---------- histórico na nuvem ----------
// historicos/<cofre>/<id> = a partida (ou {excluida: true}), e
// historicos/<cofre>/perfil = { nome, chave, mesa, mesaEm } (o nome atual da
// pessoa e a mesa que ela escolheu, com quando escolheu). O cofre
// é o resumo SHA-256 de "yam-historico:<identidade>:<código>": só quem tem o
// nome e o código acha, em qualquer aparelho, e trocar de nome não muda o
// cofre. Antes da identidade, o cofre era pelo nome ("cofre antigo"): ele é
// lido uma vez em cada aparelho e as partidas passam para o cofre novo.
// A conta de juntar está no app.js (mesclarHistorico).

async function resumo(texto) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");
}
const digitosDe = codigo => String(codigo).replace(/\D/g, "");
const cofreDe = (id, codigo) => resumo(`yam-historico:${id}:${digitosDe(codigo)}`);
const cofreAntigoDe = (chave, codigo) => resumo(`yam-historico:${chave}:${digitosDe(codigo)}`);

// Outro aparelho trocou o nome? O cofre diz o nome atual; troca aqui também se
// o nome novo é mesmo desta pessoa (mesma identidade).
async function seguirTrocaDeNome(u) {
  const perfil = (await comLimite(lerDoBanco(`historicos/${await cofreDe(u.id, u.codigo)}/perfil`))).val();
  if (!perfil || !perfil.chave || perfil.chave === u.chave || typeof perfil.nome !== "string") return u;
  if (await idPublicoDe(perfil.chave) !== u.id) return u;
  const novo = { ...u, nome: perfil.nome, chave: perfil.chave };
  guardarUsuario(novo);
  ultimoAviso = Date.now();
  mostrarLegenda(["Seu nome mudou", `Você trocou o nome para ${perfil.nome} em outro aparelho. Aqui também já está assim.`]);
  return novo;
}

// A identidade que vale é a registrada no nome. Nome antigo, sem identidade
// ainda: este aparelho cria (e, se dois criarem juntos, todos ficam com a do banco).
async function garantirIdentidade(u) {
  const publico = await idPublicoDe(u.chave);
  if (publico === undefined) return null; // regras antigas: segue com o cofre antigo
  if (publico) {
    if (publico !== u.id) { u = { ...u, id: publico }; guardarUsuario(u); }
    return u;
  }
  if (!(await comLimite(lerDoBanco(`usuarios/${u.chave}/nome`))).exists()) return null; // o nome não existe mais
  const gravado = await gravarNome(u.nome, u.codigo, u.id || gerarId());
  u = { ...u, ...gravado };
  guardarUsuario(u);
  return u;
}

// O cofre antigo (pelo nome) é lido uma vez neste aparelho: o que tiver lá
// entra no histórico daqui e, daí, vai para o cofre novo.
async function trazerCofreAntigo(u) {
  const cofre = await cofreAntigoDe(u.chave, u.codigo);
  if (localStorage.getItem("yam-cofre-antigo-lido") === cofre) return 0;
  const antigo = (await comLimite(lerDoBanco(`historicos/${cofre}`))).val();
  let chegaram = 0;
  if (antigo) {
    const r = mesclarHistorico(historico, antigo, lerExcluidas());
    chegaram = aplicarHistoricoDaNuvem({ ...r, enviar: {} });
  }
  try { localStorage.setItem("yam-cofre-antigo-lido", cofre); } catch {}
  return chegaram;
}

async function sincronizarCofre(cofre, u) {
  const remoto = { ...((await comLimite(lerDoBanco(`historicos/${cofre}`))).val() || {}) };
  const perfil = remoto.perfil;
  delete remoto.perfil;
  const r = mesclarHistorico(historico, remoto, lerExcluidas());
  const enviar = { ...r.enviar };
  if (u && (!perfil || perfil.nome !== u.nome || perfil.chave !== u.chave)) {
    enviar["perfil/nome"] = u.nome; // por partes: o resto do perfil (a mesa) fica
    enviar["perfil/chave"] = u.chave;
  }
  // a mesa acompanha o nome: vale a escolhida por último, neste ou em outro aparelho
  if (u) {
    const aqui = mesaGuardada();
    const la = { ...(perfil || {}), em: Number(perfil && perfil.mesaEm) || 0 };
    if (la.em > aqui.em && mesaValida(la.mesa)) aplicarMesaDaNuvem(la.mesa, la.em, la.textura, la.dados, la.texturaNome);
    else if (aqui.em > la.em) {
      enviar["perfil/mesa"] = aqui.mesa;
      enviar["perfil/textura"] = aqui.textura; // ligada/desligada: o app antigo só entende isso
      enviar["perfil/texturaNome"] = aqui.texturaNome;
      enviar["perfil/dados"] = aqui.dados;
      enviar["perfil/mesaEm"] = aqui.em;
    }
  }
  if (Object.keys(enviar).length) await comLimite(update(ref(db, `historicos/${cofre}`), enviar));
  if (u) publicarIdentidade(u).catch(() => {});
  if (u) sincronizarFoto(u).catch(() => {});
  return aplicarHistoricoDaNuvem(r);
}

// ---------- nomes de agora ----------
// identidades/<id> = { nome, chave, antigos: { <chave>: true } }: todos leem, e
// só o dono do nome grava (com o nome igual ao registrado). O app de cada um
// usa a lista para mostrar o nome atual de quem trocou (app.js: nomeAtual).

async function publicarIdentidade(u) {
  const atual = (await comLimite(lerDoBanco(`identidades/${u.id}`))).val();
  if (atual && atual.nome === u.nome && atual.chave === u.chave) return;
  await comLimite(update(ref(db, `identidades/${u.id}`), { nome: u.nome, chave: u.chave }));
}

let nomesLidosEm = 0;
async function atualizarNomes() {
  if (navigator.onLine === false || Date.now() - nomesLidosEm < 5 * 60 * 1000) return;
  nomesLidosEm = Date.now();
  try {
    await usuario();
    guardarNomesAtuais((await comLimite(lerDoBanco("identidades"))).val() || {});
  } catch {
    nomesLidosEm = 0; // tenta de novo na próxima
  }
}

// O nome deste aparelho foi juntado a outro da mesma pessoa (ex.: um nome
// criado sem querer no app instalado do iPhone, que não vê o do Safari). Aqui o
// nome antigo para de valer, senão ele voltaria a existir; as partidas ficam e
// vão junto quando a pessoa entrar com o nome de agora e o código dele.
async function nomeFoiJuntado(u) {
  if (!u.id) return false;
  const eu = (await comLimite(lerDoBanco(`identidades/${u.id}`))).val();
  const alvo = eu && typeof eu.unidaA === "string" ? eu.unidaA : "";
  if (!alvo || alvo === u.id) return false;
  const outro = (await comLimite(lerDoBanco(`identidades/${alvo}`))).val();
  if (!outro || !outro.unidos || outro.unidos[u.id] !== true || typeof outro.nome !== "string") return false;
  guardarUsuario(null);
  definirNome(outro.nome);
  try { atualizarInicio(); } catch {}
  try { localStorage.setItem("yam-nome-tomado", chaveDoNome(outro.nome)); } catch {} // sem o aviso de "nome de outra pessoa"
  ultimoAviso = Date.now();
  mostrarLegenda([`Agora você é ${outro.nome}`,
    `O nome ${u.nome} foi juntado ao ${outro.nome}. Para continuar neste aparelho, entre com o nome ${outro.nome} ` +
    "e o código dele em Mais (Já tem nome de usuário?)."]);
  return true;
}

async function sincronizarAgora() {
  let u = lerUsuario();
  if (!u || !u.chave || !u.codigo || navigator.onLine === false) return null;
  await usuario();
  if (await nomeFoiJuntado(u).catch(() => false)) return null;
  if (u.id) u = await seguirTrocaDeNome(u).catch(() => u);
  const comIdentidade = await garantirIdentidade(u);
  if (!comIdentidade) return sincronizarCofre(await cofreAntigoDe(u.chave, u.codigo), null); // como antes
  u = comIdentidade;
  const doAntigo = await trazerCofreAntigo(u).catch(() => 0);
  return doAntigo + await sincronizarCofre(await cofreDe(u.id, u.codigo), u);
}

let sincronizacao = null;
let sincronizarDeNovo = false;

// Devolve quantas partidas chegaram da nuvem (ou null se não deu para falar com ela).
async function sincronizarHistorico() {
  if (sincronizacao) { sincronizarDeNovo = true; return sincronizacao; }
  sincronizacao = sincronizarAgora().catch(() => null); // sem internet: fica para depois
  let resultado = null;
  try {
    resultado = await sincronizacao;
    return resultado;
  } finally {
    sincronizacao = null;
    publicarRecorde(resultado !== null).catch(() => {});
    atualizarNomes();
    if (sincronizarDeNovo) { sincronizarDeNovo = false; historicoMudou(); }
  }
}

// ---------- ranking geral ----------
// ranking/<chave do nome> = { nome, total, data }: o recorde de cada jogador
// (só o dono do nome grava). Publica o melhor do histórico deste aparelho; se o
// histórico não veio inteiro da nuvem (sem internet), só sobe, nunca desce.

let recordeConferido = null; // "total|data" já publicado por este aparelho

async function publicarRecorde(historicoCompleto) {
  const u = lerUsuario();
  if (!u || navigator.onLine === false) return;
  const melhor = melhorPartida(historico);
  if (!melhor) {
    // nenhuma partida em sala com mais gente nem desafio: sai do ranking (só com o histórico inteiro em mãos)
    const nenhum = `${u.chave}|nenhum`;
    if (!historicoCompleto || recordeConferido === nenhum) return;
    await usuario();
    if ((await comLimite(lerDoBanco(`ranking/${u.chave}`))).val()) {
      await garantirUsuario(u.nome);
      await comLimite(remove(ref(db, `ranking/${u.chave}`)));
    }
    recordeConferido = nenhum;
    return;
  }
  const mes = mesDe(new Date());
  const passado = mesAnterior(mes);
  const doMes = melhorPartidaDoMes(historico, mes);
  const doPassado = melhorPartidaDoMes(historico, passado);
  const chave = JSON.stringify([u.chave, u.nome, u.id || null, mesaAtual(), melhor, mes, doMes, doPassado]);
  if (recordeConferido === chave) return;
  await usuario();
  const atual = (await comLimite(lerDoBanco(`ranking/${u.chave}`))).val();
  // sem o histórico inteiro (a nuvem não respondeu), só sobe, nunca desce; mas só
  // vale manter o que já foi refeito com partidas em sala (soSala)
  const confiavel = !historicoCompleto && atual && atual.soSala === true;
  const manterTotal = !!(confiavel && typeof atual.total === "number" && typeof atual.data === "string" && atual.total > melhor.total);
  // de um mês: fica o que o banco já tem, se for maior (só sem o histórico inteiro)
  const manter = (m, daqui) => {
    const b = confiavel ? doMesNoRecorde(atual, m) : null;
    return b && (!daqui || b.total > daqui.total) ? b : null;
  };
  const mantidoMes = manter(mes, doMes);
  const mantidoPassado = manter(passado, doPassado);
  const recorde = manterTotal ? { total: atual.total, data: atual.data } : melhor;
  const domes = mantidoMes || doMes;
  const dopassado = mantidoPassado || doPassado;
  // soSala: refeito só com o que vale para o ranking (em sala ou desafio; o ranking só mostra esses);
  // mes/totalMes/dataMes: a melhor partida em sala ou desafio deste mês (ranking do mês);
  // mesPassado/...: a do mês passado (quem venceu o mês, na aba "Este mês")
  const novo = {
    nome: u.nome, total: recorde.total, data: recorde.data, corMesa: mesaAtual(), ...(u.id ? { id: u.id } : {}), soSala: true,
    ...(domes ? { mes, totalMes: domes.total, dataMes: domes.data } : {}),
    ...(dopassado ? { mesPassado: passado, totalMesPassado: dopassado.total, dataMesPassado: dopassado.data } : {})
  };
  const campos = ["nome", "total", "data", "corMesa", "id", "soSala", "mes", "totalMes", "dataMes",
    "mesPassado", "totalMesPassado", "dataMesPassado"];
  const igual = atual && campos.every(k => atual[k] === novo[k]); // a cor da ficha (e a foto) acompanham
  if (!igual) {
    // o nome precisa ser deste aparelho para gravar (com o código, ele volta para cá)
    await garantirUsuario(u.nome);
    await comLimite(set(ref(db, `ranking/${u.chave}`), { ...novo, em: serverTimestamp() }));
  }
  if (!manterTotal && !mantidoMes && !mantidoPassado) recordeConferido = chave; // mantido: confere de novo com o histórico inteiro
}

// O ranking: eu e os meus amigos (com o banco ainda sem as regras dos amigos,
// todos). A lista volta com soAmigos (true: filtrada) e amigos (quantos).
async function lerRanking() {
  await usuario();
  await publicarRecorde(false).catch(() => {}); // o seu recorde já entra atualizado
  const [snap, amigos] = await Promise.all([comLimite(lerDoBanco("ranking")), lerAmigos().catch(() => null)]);
  const u = lerUsuario();
  const meus = amigos === null ? null : idsDosAmigos(amigos);
  const porChave = (nomesAtuais && nomesAtuais.porChave) || {};
  const vale = (chave, r) => meus === null || (u && chave === u.chave) ||
    meus.has(identidadeReal(typeof r.id === "string" ? r.id : porChave[chave]));
  // só os recordes já refeitos com partidas em sala (os antigos podiam vir de partida sozinho)
  const lista = Object.entries(snap.val() || {})
    .filter(([chave, r]) => r && vale(chave, r))
    .filter(([, r]) => r && r.soSala === true && typeof r.nome === "string" && typeof r.total === "number")
    .map(([chave, r]) => ({ chave, nome: r.nome, total: r.total, data: r.data, corMesa: mesaValida(r.corMesa) ? r.corMesa : null,
      id: typeof r.id === "string" ? r.id : null,
      mes: typeof r.mes === "string" ? r.mes : null,
      totalMes: typeof r.totalMes === "number" ? r.totalMes : null,
      dataMes: typeof r.dataMes === "string" ? r.dataMes : null,
      mesPassado: typeof r.mesPassado === "string" ? r.mesPassado : null,
      totalMesPassado: typeof r.totalMesPassado === "number" ? r.totalMesPassado : null,
      dataMesPassado: typeof r.dataMesPassado === "string" ? r.dataMesPassado : null }));
  lista.soAmigos = meus !== null;
  lista.amigos = meus === null ? 0 : meus.size;
  return lista;
}

let timerHistorico = null;
function historicoMudou() {
  clearTimeout(timerHistorico);
  timerHistorico = setTimeout(sincronizarHistorico, 1500);
}

// Quem tem só o nome (nunca jogou em sala) ganha um nome de usuário, com
// código, para o histórico ir para a nuvem. Se o nome já é de outra pessoa,
// avisa uma vez e segue só neste aparelho.
async function registrarNomeSePrecisar(pedido = false) {
  if (lerUsuario() || !nomeJogador || navigator.onLine === false) return;
  try {
    if (!pedido && localStorage.getItem(CHAVE_SEM_CONTA)) return; // excluiu a conta: só se escolher um nome de novo
    if (pedido) localStorage.removeItem(CHAVE_SEM_CONTA);
  } catch {}
  try {
    await usuario();
    // só registra nome que ainda não existe: um nome que já existe é de outra
    // pessoa ou é seu com o código guardado em outro aparelho (nunca troca o código)
    const existe = (await comLimite(lerDoBanco(`usuarios/${chaveDoNome(nomeJogador)}/nome`))).exists();
    if (existe) throw nomeTomado(nomeJogador);
    await garantirUsuario(nomeJogador);
    historicoMudou();
  } catch (e) {
    if (!e.tomado) return; // sem internet: tenta na próxima vez
    const chave = chaveDoNome(nomeJogador);
    try {
      if (!pedido && localStorage.getItem("yam-nome-tomado") === chave) return;
      localStorage.setItem("yam-nome-tomado", chave);
    } catch { return; }
    ultimoAviso = Date.now();
    mostrarLegenda([`O nome ${nomeJogador} já é de outra pessoa`,
      "Se é você em outro aparelho, entre com o código em Mais. Senão, troque o nome (pode ser com sobrenome) " +
      "para guardar suas partidas na nuvem."]);
  }
}

let ultimaSincronizacao = 0;
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || Date.now() - ultimaSincronizacao < 60000) return;
  ultimaSincronizacao = Date.now();
  if (lerUsuario()) sincronizarHistorico(); else registrarNomeSePrecisar();
});
window.addEventListener("online", () => { if (lerUsuario()) historicoMudou(); });

// ---------- acompanhar a partida ----------

function escutar() {
  pararDeEscutar();
  if (!sessao) return;
  pararEscuta = onValue(ref(db, `partidas/${sessao.codigo}`), snap => {
    partida = snap.val();
    const uid = auth.currentUser && auth.currentUser.uid;
    // continuei esta partida em outro aparelho (o lugar foi assumido lá): saio daqui
    const eu = partida && partida.jogadores && partida.jogadores[uid];
    if (eu && ehJogadorDeVerdade(eu) && !jogadoresDe(partida).some(j => j.uid === uid)) {
      marcarSalaDaTabela(null);
      largarSala();
      ultimoAviso = Date.now();
      mostrarLegenda(["Partida continuada em outro aparelho", "Você assumiu o seu lugar na sala por outro aparelho. Por aqui, a tabela fica como estava."]);
      return;
    }
    if (eu && eu.terminou === true && typeof eu.atualizadoEm === "number") anotarQuandoTerminou(eu.atualizadoEm);
    if (!partida || !partida.jogadores || !partida.jogadores[uid]) {
      // a partida sumiu ou este jogador saiu em outro lugar
      largarSala();
      return;
    }
    marcarAberto();
    sincronizar();
    avisarDaVez();
    verSeJogaram();
    sugerirAvisos();
    verMensagens();
    atualizarBarra();
    verReacoes();
    atualizarEspera();
    verificarRevelacao();
    if (podioMostrado) atualizarRevanche();
  }, erro => {
    console.warn("familia:", erro);
    atualizarBarra(mensagemDeErro(erro));
  });
}

// Envia só "terminou / total" quando a tabela fica completa (nunca os pontos no meio do jogo).
function sincronizar() {
  if (!sessao || !partida || partida.revelada || !auth.currentUser) {
    atualizarBarraVez();
    return;
  }
  acompanharVez();
  // só conta como terminada se todas as casas têm valores possíveis
  const completa = partidaCompleta() && tabelaValida(state);
  const { calculados, geral } = calcularTotais(state);
  const valores = {};
  if (completa) {
    for (const l of LINHAS_JOGO) for (const c of [0, 1, 2, 3]) valores[`${l}-${c}`] = String(state[`${l}-${c}`]);
  }
  const dados = completa
    ? { terminou: true, total: geral, colunas: [0, 1, 2, 3].map(c => calculados[`17-${c}`]), valores }
    : { terminou: false, total: null, colunas: null, valores: null };
  const assinatura = JSON.stringify(dados);
  if (assinatura === ultimoEnvio) return;
  ultimoEnvio = assinatura;
  update(ref(db, `partidas/${sessao.codigo}/jogadores/${auth.currentUser.uid}`),
    { ...dados, atualizadoEm: serverTimestamp() })
    .catch(() => { ultimoEnvio = ""; });
}

function verificarRevelacao() {
  const dispensados = dispensadosDe(partida);
  const jogadores = jogadoresDe(partida).filter(j => !dispensados[j.uid]);
  const todosTerminaram = jogadores.length > 0 && jogadores.every(j => j.terminou);
  const revelar = partida.revelada || partida.encerrada || todosTerminaram;
  if (!revelar) return;
  if (!partida.revelada) update(ref(db, `partidas/${sessao.codigo}`), { revelada: true }).catch(() => {});
  if (!podioMostrado) mostrarPodio();
}

// ---------- barra da partida em família (acima da tabela) ----------

// A bolinha no ícone do app (na tela de início do celular): mensagens novas do
// chat + 1 se é a sua vez. Fora de sala, sem bolinha. (No iPhone, só aparece no
// app instalado e com as notificações permitidas; onde não dá, não faz nada.)
function atualizarBolinhaDoIcone() {
  let n = 0;
  if (sessao && partida && partida.jogadores) {
    n = naoLidas();
    if (comVez() && !antesDeComecar() && !pausada() && !partida.revelada && !partida.encerrada &&
      daVez() === minhaUid() && !esperandoPassar()) n += 1;
  }
  if (n === bolinhaNoIcone) return;
  bolinhaNoIcone = n;
  try {
    if (n > 0 && navigator.setAppBadge) navigator.setAppBadge(n).catch(() => {});
    else if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
  } catch { /* sem bolinha neste aparelho */ }
}

function atualizarBarra(erro) {
  try { atualizarBolinhaDoIcone(); } catch {}
  try { mostrarRodadas(); } catch {}
  try { escutarConvites(); } catch {}
  try { escutarAmizades(); } catch {}
  const barra = $("familia-barra");
  if (!barra) return;

  // fora de sala: só o botão "Jogar em sala" no topo, ao lado do YAM
  $("botao-sala").hidden = !!sessao;
  barra.hidden = !sessao;
  atualizarBotoesDoJogo();
  atualizarBotaoDesfazer();
  atualizarEsperaDaSala(); // também ao sair: a sala de espera tem que sumir
  if (!sessao) return;

  const { titulo, chat, contador, encerrar, status } = partesDaBarra ||= montarBarra(barra);
  titulo.textContent = `Sala ${sessao.codigo}`;
  const novas = partida ? naoLidas() : 0;
  chat.setAttribute("aria-label", novas ? `Conversa da sala, ${novas} nova${novas === 1 ? "" : "s"}` : "Conversa da sala");
  contador.textContent = novas > 9 ? "9+" : novas || "";
  encerrar.hidden = !(partida && partida.criador === minhaUid() && !partida.revelada && jogadoresDe(partida).some(j => j.terminou));
  status.textContent = erro || textoDoStatus();
}

// Os botões da barra são feitos uma vez só: refeitos a cada novidade da sala, um
// toque bem nessa hora se perdia (o botão sumia de baixo do dedo).
let partesDaBarra = null;
function montarBarra(barra) {
  const botao = (fazer, classe = "") => { const b = elemento("button", classe); b.onclick = fazer; return b; };
  const titulo = elemento("strong", ""), contador = elemento("span", "chat-contador");
  const chat = botao(abrirChat, "botao-chat"), convidar = botao(abrirConvites), encerrar = botao(encerrarPartida), sairDaqui = botao(confirmarSair);
  chat.title = "Conversa da sala";
  rotular(chat, "chat");
  chat.append(contador);
  rotular(convidar, "enviar", "Convidar");
  encerrar.textContent = "Encerrar";
  sairDaqui.textContent = "Sair";
  // o resumo vai numa linha só dele, embaixo dos botões (no celular não cabia
  // ao lado deles e ficava cortado com "…")
  const info = elemento("div", "familia-info"), status = elemento("small", "familia-status");
  info.append(titulo);
  barra.replaceChildren(info, chat, convidar, encerrar, sairDaqui, status);
  return { titulo, chat, contador, encerrar, status };
}

// "3 jogadores · 1 terminou · um de cada vez · só dados do app" (quem foi
// dispensado não conta; "0 terminaram" não aparece)
function textoDoStatus() {
  if (!partida) return "Conectando…";
  const dispensados = dispensadosDe(partida);
  const jogadores = jogadoresDe(partida).filter(j => !dispensados[j.uid]);
  const terminaram = jogadores.filter(j => j.terminou).length;
  return [
    `${jogadores.length} jogador${jogadores.length === 1 ? "" : "es"}`,
    terminaram ? `${terminaram} ${terminaram === 1 ? "terminou" : "terminaram"}` : null,
    modoDaSala() === "vez" ? "um de cada vez" : null,
    soDadosDaSala() ? "só dados do app" : null
  ].filter(Boolean).join(" · ");
}

// ---------- sala de espera ----------
// Sala nova começa com iniciada: false. Até quem criou tocar em Começar,
// ninguém marca nem rola: todos veem quem já entrou, convidam e conversam.

let estavaEsperando = false;
let estavaPausada = false;
let jogandoSemPausa = false; // eu estava jogando (para avisar quando outro pausar)
const chegaramNaEspera = new Set(); // quem já apareceu na lista (só os novos dão o pulinho)

function atualizarEsperaDaSala() {
  const caixa = $("sala-espera");
  if (!caixa) return;
  const pausadaAgora = !!sessao && pausada();
  const esperando = !!sessao && (antesDeComecar() || pausadaAgora);
  // a pausa acabou: todos voltaram
  if (estavaPausada && !pausadaAgora && sessao && partida && !partida.revelada && !partida.encerrada) {
    ultimoAviso = Date.now();
    const minha = comVez() && daVez() === minhaUid();
    mostrarLegenda(["Todos voltaram!", comVez() ? (minha ? "A partida continua, e é a sua vez." : `A partida continua. Vez de ${nomeDe(daVez())}.`) : "A partida continua de onde parou."]);
    tocar("suaVez");
    estavaEsperando = esperando;
  }
  // alguém pausou agora (eu estava jogando)
  if (!estavaPausada && pausadaAgora && jogandoSemPausa) {
    ultimoAviso = Date.now();
    const fora = quemEstaFora().map(j => j.nome);
    mostrarLegenda(["Partida pausada", `${juntarNomes(fora)} ${fora.length > 1 ? "saíram" : "saiu"}. Continua quando todos voltarem.`]);
  }
  estavaPausada = pausadaAgora;
  jogandoSemPausa = !!sessao && !!partida && !esperando;
  // começou agora: quem estava esperando vê o aviso
  if (estavaEsperando && !esperando && sessao && partida && partida.iniciada === true) {
    ultimoAviso = Date.now();
    mostrarLegenda(["A partida começou!", comVez() ? `Quem começa: ${daVez() === minhaUid() ? "você" : nomeDe(daVez())}.` : "Boa sorte!"]);
    tocar("suaVez");
  }
  estavaEsperando = esperando;
  caixa.hidden = !esperando;
  if (!esperando) { chegaramNaEspera.clear(); return; }

  const eu = minhaUid();
  const souCriador = partida.criador === eu;
  const fora = pausadaAgora ? quemEstaFora() : [];
  const foraUids = new Set(fora.map(j => j.uid));
  $("sala-espera-titulo").textContent = pausadaAgora ? "Partida pausada" : "Sala";
  $("sala-espera-codigo").textContent = sessao.codigo; // grande, como uma ficha, para ler em voz alta
  $("sala-espera-modo").textContent = [comVez() ? "Cada um na sua vez" : "Todos ao mesmo tempo",
    soDadosDaSala() ? "só os dados do app" : ""].filter(Boolean).join(" · ");
  // na pausa: quanto falta para a sala fechar (dias; no último dia, horas)
  const prazo = pausadaAgora && textoDoPrazo(prazoDaSala());
  $("sala-espera-prazo").hidden = !prazo;
  if (prazo) $("sala-espera-prazo").innerHTML = `${icone("ampulheta")}${prazo[0].toUpperCase() + prazo.slice(1)} para terminar`;
  $("sala-espera-rotulo").textContent = pausadaAgora ? "Quem está na partida" : "Quem já entrou";
  const dispensados = dispensadosDe(partida);
  const jogadores = jogadoresDe(partida).filter(j => !dispensados[j.uid]).sort((a, b) => (a.entrouEm || 0) - (b.entrouEm || 0));
  const lista = $("sala-espera-jogadores");
  const finais = noFinal();
  lista.innerHTML = "";
  for (const j of jogadores) {
    const li = document.createElement("li");
    if (!chegaramNaEspera.has(j.uid)) { li.classList.add("chegou"); chegaramNaEspera.add(j.uid); } // entra com um pulinho
    const quem = document.createElement("span");
    quem.className = "jogador-sala";
    quem.append(comPontinho(avatar(j.nome, j.uid === eu ? mesaAtual() : j.corMesa, "avatar", j.uid === eu ? "eu" : j.id), estaAberto(j)),
      elemento("span", "nome-sala", j.nome + (j.uid === eu ? " (você)" : ""))); // nome comprido: corta com "…"
    li.appendChild(quem);
    const extra = finais[j.uid];
    if (foraUids.has(j.uid)) {
      li.classList.add("fora");
      const falta = document.createElement("small");
      falta.textContent = "ainda não voltou" + (extra ? ` · ${textoNoFinal(extra)}` : "");
      li.appendChild(falta);
    } else if (extra) {
      li.appendChild(elemento("small", "no-final", textoNoFinal(extra)));
    } else if (j.uid === partida.criador) {
      const criou = document.createElement("small");
      criou.textContent = "criou a sala";
      li.appendChild(criou);
    }
    lista.appendChild(li);
  }
  $("sala-espera-sem-eles").hidden = !(pausadaAgora && souCriador);
  if (pausadaAgora) {
    $("sala-espera-dica").textContent = `Esperando ${juntarNomes(fora.map(j => j.nome))}. ` +
      "Para voltar: tela inicial → “Voltar para a sala”.";
    $("sala-espera-comecar").hidden = true;
    const novasP = naoLidas();
    $("sala-espera-novas").textContent = novasP > 9 ? "9+" : novasP || "";
    return;
  }
  // quem criou saiu antes de começar: só ele podia começar, então a sala não anda
  const criadorSaiu = !partida.jogadores[partida.criador];
  $("sala-espera-dica").textContent = souCriador
    ? (jogadores.length < 2 ? `Passe o código ${sessao.codigo} (botão Convidar). Quando todos chegarem, toque em Começar.`
      : `${jogadores.length} na sala. Toque em Começar quando todos chegarem.`)
    : criadorSaiu ? "Quem criou a sala saiu antes de começar. Saia e crie uma sala nova para jogar."
    : `Esperando ${nomeDe(partida.criador)} começar a partida…`;
  $("sala-espera-comecar").hidden = !souCriador;
  const novas = naoLidas();
  $("sala-espera-novas").textContent = novas > 9 ? "9+" : novas || "";
}

async function comecarPartida() {
  if (!sessao || !partida || partida.criador !== minhaUid() || !antesDeComecar()) return;
  if (jogadoresDe(partida).length < 2 && !await confirmar("Começar só com você?",
    "Ninguém mais entrou ainda. Quem entrar depois escolhe se joga as rodadas que perdeu na hora ou no final.", "Começar")) return;
  try {
    await comConexao(() => update(ref(db, `partidas/${sessao.codigo}`), { iniciada: true }));
    marcarHoraDaVez("comecouEm");
  } catch (e) {
    avisar(mensagemDeErro(e), "Não deu para começar");
  }
}

async function compartilharCodigo() {
  const codigo = sessao.codigo;
  // só o código (sem link): fácil de copiar e colar em "Entrar em sala" (o campo
  // aceita colar a mensagem inteira, pega só os números)
  const texto = `Vem jogar YAM comigo! Código da sala: ${codigo}`;
  try {
    if (navigator.share) { await navigator.share({ text: texto }); return; }
  } catch (e) { if (e && e.name === "AbortError") return; }
  avisar(`Passe este código para os outros jogadores: ${codigo}`, "Código da sala", true);
}

async function encerrarPartida() {
  const dispensados = dispensadosDe(partida);
  const faltam = jogadoresDe(partida).filter(j => !j.terminou && !dispensados[j.uid]).map(j => j.nome);
  if (!await confirmar("Encerrar a partida?",
    `O resultado aparece agora. Quem ainda não terminou (${faltam.join(", ")}) fica fora do pódio.`, "Encerrar")) return;
  try { await comConexao(() => update(ref(db, `partidas/${sessao.codigo}`), { encerrada: true })); }
  catch (e) { avisar(mensagemDeErro(e), "Não deu para encerrar"); }
}

// Sair da sala (pelo Sair, pelo botão de baixo ou para continuar outra partida):
// com a partida andando, pergunta se é pausa ou desistência. paraOutra: a tabela
// vai para o histórico e outra entra no lugar. Devolve se saiu.
// ---------- amigos ----------
// amigos/<identidade>/<identidade do amigo> = true: a lista de cada um. Quem
// aceita grava os dois lados de uma vez (e quem desfaz apaga os dois).
// pedidosAmizade/<para quem>/<de quem> = { nome, em }: o pedido esperando a
// resposta. Só os amigos podem convidar para a sala, e o ranking mostra só você
// e eles. As regras só deixam mexer o dono do nome de usuário (este aparelho
// volta a ser o dono antes, com o código). Sem as regras dos amigos no banco
// (ainda não publicadas), tudo funciona como antes: todos aparecem.

const CHAVE_PEDIDOS_FEITOS = "yam-pedidos-feitos";   // { <identidade>: { nome, em } }: os que eu pedi
const CHAVE_PEDIDOS_VISTOS = "yam-pedidos-vistos";   // { "<identidade>:<em>": quando respondeu }
function lerJsonCedo(chave) { try { return JSON.parse(localStorage.getItem(chave)) || {}; } catch { return {}; } }
let amizadesDe = null;       // a identidade cujos amigos este aparelho ouve
let pararAmigos = null;
let pararPedidos = null;
let amizadesFalharamEm = 0;
let amigosAgora = null;      // { <identidade>: true } (null: ainda não leu, ou o banco não deixa)
let pedidosAgora = {};       // { <identidade de quem pediu>: { nome, em } }
const CHAVE_BLOQUEADOS = "yam-bloqueados"; // cópia daqui de bloqueados/<eu> (vale sem internet)
let bloqueadosAgora = lerJsonCedo(CHAVE_BLOQUEADOS);  // { <identidade>: true }: quem eu bloqueei
let pararBloqueados = null;
let pedidoNaTela = false;
const nomesDosAmigos = {};   // identidade -> nome (lido do banco)

const minhaIdentidade = () => { const u = lerUsuario(); return u && u.id ? u.id : null; };
// Eu bloqueei essa pessoa? (pedidos, convites, sugestões e mensagens dela somem daqui)
const ehBloqueado = id => !!id && !!(bloqueadosAgora[id] || bloqueadosAgora[identidadeReal(id)]);
function guardarBloqueados(lista) {
  bloqueadosAgora = Object.fromEntries(Object.keys(lista || {}).filter(k => lista[k] === true).map(k => [k, true]));
  gravarJson(CHAVE_BLOQUEADOS, bloqueadosAgora);
}
const lerJson = (chave, padrao) => { try { return JSON.parse(localStorage.getItem(chave)) || padrao; } catch { return padrao; } };
const gravarJson = (chave, valor) => { try { localStorage.setItem(chave, JSON.stringify(valor)); } catch {} };

// As identidades dos amigos, já com as juntadas (a mesma pessoa com dois nomes).
const idsDosAmigos = (amigos = amigosAgora) => new Set(Object.keys(amigos || {}).map(k => identidadeReal(k)));
const ehAmigo = (id, amigos = amigosAgora) => !!id && idsDosAmigos(amigos).has(identidadeReal(id));

// A lista de amigos no banco ({ <identidade>: true }), ou null se o banco ainda
// não deixa ler (regras antigas: aí todos aparecem, como antes).
async function lerAmigos() {
  const id = minhaIdentidade();
  if (!id) return {};
  await usuario();
  try {
    const lista = (await comLimite(lerDoBanco(`amigos/${id}`))).val() || {};
    const amigos = Object.fromEntries(Object.keys(lista).filter(k => lista[k] === true).map(k => [k, true]));
    if (minhaIdentidade() === id) amigosAgora = amigos;
    return amigos;
  } catch (e) {
    if (negado(e)) return null;
    throw e;
  }
}

// Ouve a minha lista de amigos e os pedidos que chegam (com o app aberto).
let contaConferida = false;
function escutarAmizades() {
  publicarPresenca();
  if (!contaConferida && auth.currentUser && lerUsuario() && emailDaConta() !== null) {
    contaConferida = true;
    guardarConta().catch(() => { contaConferida = false; });
  }
  const id = minhaIdentidade();
  if (id === amizadesDe || !auth.currentUser) return;
  if (Date.now() - amizadesFalharamEm < 5 * 60 * 1000) return;
  pararDeOuvirAmizades();
  amizadesDe = id;
  if (!id) return;
  const falhou = () => { pararDeOuvirAmizades(); amizadesDe = null; amizadesFalharamEm = Date.now(); };
  pararAmigos = onValue(ref(db, `amigos/${id}`), snap => {
    const lista = snap.val() || {};
    amigosAgora = Object.fromEntries(Object.keys(lista).filter(k => lista[k] === true).map(k => [k, true]));
    escutarPresencaDosAmigos();
    amizadesMudaram();
  }, falhou);
  pararPedidos = onValue(ref(db, `pedidosAmizade/${id}`), snap => {
    pedidosAgora = snap.val() || {};
    amizadesMudaram();
    mostrarPedidoDeAmizade();
  }, falhou);
  // (só o dono do nome lê: em outro aparelho fica a cópia daqui)
  pararBloqueados = onValue(ref(db, `bloqueados/${id}`), snap => {
    guardarBloqueados(snap.val() || {});
    amizadesMudaram();
  }, () => { pararBloqueados = null; });
  escutarDesafios(id);
}

function pararDeOuvirAmizades() {
  if (pararAmigos) pararAmigos();
  if (pararPedidos) pararPedidos();
  if (pararBloqueados) pararBloqueados();
  if (pararDesafios) pararDesafios();
  pararAmigos = pararPedidos = pararBloqueados = pararDesafios = null;
  desafiosRecebidosAgora = {};
  amigosAgora = null;
  pedidosAgora = {};
  escutarPresencaDosAmigos();
}

// ---------- quem está online ----------
// presenca/<identidade>/<aparelho> = { on, em }. Com o app aberto e à vista,
// on = true; ao minimizar (ou cair a conexão: o próprio Firebase grava, pelo
// onDisconnect), on = false e em = quando saiu. Os amigos veem "online" (com o
// pontinho verde) ou "visto há 2 h". As regras só deixam o dono do nome gravar.
let presencaDe = null;       // a identidade que este aparelho está publicando
let presencaRef = null;
let pararConectado = null;
const presencaDosAmigos = {}; // identidade -> { on, em }
const ouvintesDePresenca = new Map(); // identidade -> parar de ouvir
let presencaNegada = false;  // o banco ainda sem as regras da presença: não mostra nada

function publicarPresenca() {
  const id = minhaIdentidade();
  if (id === presencaDe || !auth.currentUser) return;
  pararPresenca();
  presencaDe = id;
  if (!id) return;
  const meu = ref(db, `presenca/${id}/${auth.currentUser.uid}`);
  presencaRef = meu;
  pararConectado = onValue(ref(db, ".info/connected"), snap => {
    if (snap.val() !== true || presencaRef !== meu) return;
    onDisconnect(meu).update({ on: false, em: serverTimestamp() })
      .then(() => marcarPresenca())
      .catch(() => {}); // (outro aparelho é o dono do nome, ou o banco sem as regras)
  });
}

function marcarPresenca() {
  if (!presencaRef) return;
  update(presencaRef, { on: document.visibilityState !== "hidden", em: serverTimestamp() }).catch(() => {});
}

function pararPresenca() {
  if (pararConectado) pararConectado();
  pararConectado = null;
  if (presencaRef) {
    const velho = presencaRef;
    update(velho, { on: false, em: serverTimestamp() }).catch(() => {});
    onDisconnect(velho).cancel().catch(() => {});
  }
  presencaRef = null;
  presencaDe = null;
}

document.addEventListener("visibilitychange", marcarPresenca);

// Ouve a presença de cada amigo (e para de ouvir quem deixou de ser amigo).
function escutarPresencaDosAmigos() {
  const ids = new Set(presencaNegada ? [] : Object.keys(amigosAgora || {}));
  for (const [id, parar] of ouvintesDePresenca) {
    if (ids.has(id)) continue;
    parar();
    ouvintesDePresenca.delete(id);
    delete presencaDosAmigos[id];
  }
  for (const id of ids) {
    if (ouvintesDePresenca.has(id)) continue;
    ouvintesDePresenca.set(id, onValue(ref(db, `presenca/${id}`), snap => {
      presencaDosAmigos[id] = resumoDaPresenca(snap.val());
      amizadesMudaram();
    }, () => { presencaNegada = true; escutarPresencaDosAmigos(); amizadesMudaram(); }));
  }
}

// Os aparelhos da pessoa: online se algum está; "visto" é a saída mais recente.
function resumoDaPresenca(v) {
  let on = false, em = 0;
  for (const d of Object.values(v || {})) {
    if (!d || typeof d !== "object") continue;
    if (d.on === true) on = true;
    if (typeof d.em === "number" && d.em > em) em = d.em;
  }
  return { on, em };
}

// null (não sabe), ou { on, texto }: "online", "visto há 5 min", "offline"...
function presencaDoAmigo(id) {
  const p = presencaDosAmigos[id];
  if (!p) return null;
  if (p.on) return { on: true, texto: "online" };
  if (!p.em) return { on: false, texto: "offline" };
  const min = Math.max(0, Math.round((Date.now() - p.em) / 60000));
  const quando = min < 2 ? "agora há pouco" : min < 60 ? `há ${min} min`
    : min < 24 * 60 ? `há ${Math.round(min / 60)} h`
    : min < 48 * 60 ? "ontem" : `há ${Math.min(30, Math.round(min / (24 * 60)))} dias`;
  return { on: false, texto: `offline · visto ${quando}` };
}

// Os pedidos que valem: com nome, de outra pessoa, e de quem ainda não é amigo.
function pedidosRecebidos() {
  const eu = minhaIdentidade();
  return Object.entries(pedidosAgora || {})
    .filter(([id, p]) => id !== eu && p && typeof p.nome === "string" && p.nome && !ehAmigo(id) && !ehBloqueado(id))
    .sort(([, a], [, b]) => (b.em || 0) - (a.em || 0));
}

// Os que eu pedi e ainda esperam resposta (some quando vira amigo).
function pedidosFeitos() {
  const feitos = lerJson(CHAVE_PEDIDOS_FEITOS, {});
  return Object.entries(feitos).filter(([id, p]) => p && typeof p.nome === "string" && !ehAmigo(id));
}

function anotarPedidoFeito(id, nome) {
  const feitos = lerJson(CHAVE_PEDIDOS_FEITOS, {});
  if (nome) feitos[id] = { nome, em: Date.now() };
  else delete feitos[id];
  gravarJson(CHAVE_PEDIDOS_FEITOS, feitos);
}

// Com o dedo na tela, as listas esperam: refeitas no meio de um toque (um amigo
// abriu o app, por exemplo), o botão sumia de baixo do dedo e o toque se perdia.
let dedoDesde = 0, listasEsperando = false;
document.addEventListener("pointerdown", () => { dedoDesde = Date.now(); }, { capture: true, passive: true });
for (const tipo of ["pointerup", "pointercancel"]) {
  document.addEventListener(tipo, () => setTimeout(() => { // (o toque só vale um instante depois de o dedo sair)
    dedoDesde = 0;
    if (listasEsperando) amizadesMudaram();
  }, 50), { capture: true, passive: true });
}

// Mudou a lista ou chegou um pedido: o número no botão Amigos (pedidos de
// amizade) e no Histórico (desafios para jogar), e a tela, se aberta.
function amizadesMudaram() {
  listasEsperando = Date.now() - dedoDesde < 3000;
  if (listasEsperando) return;
  const contar = (seletor, n) => document.querySelectorAll(seletor).forEach(el => { el.textContent = n > 9 ? "9+" : n || ""; });
  contar(".amigos-contador", pedidosRecebidos().length);
  contar(".desafios-contador", desafiosParaJogar().length);
  if ($("tela-amigos") && !$("tela-amigos").hidden && !carregandoAmigos) desenharAmigos();
  if ($("tela-historico") && !$("tela-historico").hidden) desenharDesafiosParaJogar();
  // a lista de convidar, aberta e já carregada: o online de cada um muda na hora
  if ($("janela-convidar") && !$("janela-convidar").hidden && pessoasParaConvidar.length) desenharConvites();
  if ($("janela-desafiar") && !$("janela-desafiar").hidden && desafiarPronto) desenharDesafiar();
}

// Este aparelho como dono do nome de usuário (as regras só deixam o dono mexer
// nos amigos), com a identidade publicada. Devolve o usuário, com a identidade.
async function prepararAmizade() {
  const local = lerUsuario();
  if (!local) throw new Error("Para ter amigos, você precisa de um nome de usuário. Coloque seu nome em Mais.");
  await usuario();
  await precisaDeConexao();
  await garantirUsuario(local.nome);
  const u = await garantirIdentidade(lerUsuario());
  if (!u || !u.id) throw new Error("Não deu para preparar o seu nome de usuário. Tente de novo.");
  await publicarIdentidade(u);
  return u;
}

// Pede para ser amigo de alguém (pela identidade). Se a pessoa já tinha me
// pedido, vira amigo na hora. Devolve "amigos" ou "pedido".
async function pedirAmizade(id, nome) {
  const u = await prepararAmizade();
  if (!id || identidadeReal(id) === identidadeReal(u.id)) throw new Error("Esse é você.");
  const amigos = await lerAmigos();
  if (amigos === null) throw new Error("Os amigos ainda estão chegando ao servidor do YAM. Tente de novo daqui a pouco.");
  if (ehAmigo(id, amigos)) return "amigos";
  if ((await comLimite(lerDoBanco(`pedidosAmizade/${u.id}/${id}`))).exists()) {
    await aceitarAmizade(id);
    return "amigos";
  }
  await comLimite(set(ref(db, `pedidosAmizade/${id}/${u.id}`), { nome: u.nome, em: serverTimestamp() }));
  anotarPedidoFeito(id, nome || "");
  avisarPedido(id, u.id);
  return "pedido";
}

// Pede ao servidor de avisos a notificação do pedido (ele confere no banco).
async function avisarPedido(para, de) {
  if (!AVISOS_URL || !auth.currentUser) return;
  try {
    const token = await auth.currentUser.getIdToken();
    await fetch(`${AVISOS_URL}/amizade`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ token, para, de }),
      keepalive: true
    });
  } catch { /* sem notificação: o pedido aparece quando a pessoa abrir o app */ }
}

// Pelo nome de usuário que a pessoa digitou (do jeito que o amigo usa no app).
async function pedirAmizadePeloNome(texto) {
  const nome = String(texto || "").trim().replace(/\s+/g, " ").slice(0, 20);
  if (!nome) throw new Error("Digite o nome de usuário do seu amigo.");
  await usuario();
  const chave = chaveDoNome(nome);
  const id = await idPublicoDe(chave);
  const registrado = id ? (await comLimite(lerDoBanco(`usuarios/${chave}/nome`))).val() : null;
  if (!id || !registrado) {
    throw new Error(`Ninguém usa o nome "${nome}" no app. Confira com o seu amigo como está escrito (ele aparece em Mais).`);
  }
  const resultado = await pedirAmizade(identidadeReal(id), registrado);
  return { resultado, nome: registrado };
}

async function aceitarAmizade(id) {
  const u = await prepararAmizade();
  // os dois lados de uma vez, e o pedido sai (o meu para ela também, se eu tinha pedido)
  try {
    await comLimite(update(ref(db), {
      [`amigos/${u.id}/${id}`]: true,
      [`amigos/${id}/${u.id}`]: true,
      [`pedidosAmizade/${u.id}/${id}`]: null,
      [`pedidosAmizade/${id}/${u.id}`]: null
    }));
  } catch (e) {
    // já tinha aceitado (pela pergunta e pela tela, ou em outro aparelho): o pedido já saiu
    if (!negado(e) || (await comLimite(lerDoBanco(`amigos/${u.id}/${id}`))).val() !== true) throw e;
  }
  anotarPedidoFeito(id, null);
  if (amigosAgora) amigosAgora = { ...amigosAgora, [id]: true };
}

async function recusarAmizade(id) {
  const u = await prepararAmizade();
  await comLimite(remove(ref(db, `pedidosAmizade/${u.id}/${id}`)));
}

async function cancelarPedido(id) {
  const u = await prepararAmizade();
  await comLimite(remove(ref(db, `pedidosAmizade/${id}/${u.id}`)));
  anotarPedidoFeito(id, null);
}

async function desfazerAmizade(id) {
  const u = await prepararAmizade();
  await comLimite(update(ref(db), { [`amigos/${u.id}/${id}`]: null, [`amigos/${id}/${u.id}`]: null }));
  if (amigosAgora) { const resto = { ...amigosAgora }; delete resto[id]; amigosAgora = resto; }
}

// ---------- bloquear e denunciar ----------
// bloqueados/<eu>/<outro> = true: a pessoa sai dos meus amigos, os pedidos e
// convites dela não passam (as regras conferem) e as mensagens dela somem do meu
// chat. Só eu leio a minha lista. denuncias/<denunciado>/<eu> = { motivo, nome,
// em, sala?, mensagens? }: ninguém lê pelo app; quem cuida do YAM olha no console.

async function bloquear(id, nome = "") {
  const u = await prepararAmizade();
  if (!id || identidadeReal(id) === identidadeReal(u.id)) throw new Error("Esse é você.");
  await comLimite(update(ref(db), {
    [`bloqueados/${u.id}/${id}`]: true,
    [`amigos/${u.id}/${id}`]: null,
    [`amigos/${id}/${u.id}`]: null,
    [`pedidosAmizade/${u.id}/${id}`]: null,
    [`pedidosAmizade/${id}/${u.id}`]: null
  }));
  guardarBloqueados({ ...bloqueadosAgora, [id]: true });
  if (nome) nomesDosAmigos[id] = nome;
  anotarPedidoFeito(id, null);
  if (amigosAgora) { const resto = { ...amigosAgora }; delete resto[id]; amigosAgora = resto; }
  for (const [codigo, c] of Object.entries(convitesRecebidos || {})) {
    if (c && c.deId === id) esquecerConvite(codigo, c);
  }
}

async function desbloquear(id) {
  const u = await prepararAmizade();
  await comLimite(remove(ref(db, `bloqueados/${u.id}/${id}`)));
  const resto = { ...bloqueadosAgora };
  delete resto[id];
  delete resto[identidadeReal(id)];
  guardarBloqueados(resto);
}

// motivo: "nome-foto", "mensagens" ou "outro"; contexto: { sala, uid } (do chat)
async function denunciar(id, nome, motivo, contexto = {}) {
  const u = await prepararAmizade();
  if (!id || identidadeReal(id) === identidadeReal(u.id)) throw new Error("Esse é você.");
  const extra = {};
  if (contexto.sala && /^\d{5}$/.test(contexto.sala)) extra.sala = contexto.sala;
  if (contexto.uid && motivo === "mensagens") {
    const delas = mensagensDaSalaDe(contexto.uid).slice(-10).join("\n").slice(-1500);
    if (delas) extra.mensagens = delas;
  }
  await comLimite(set(ref(db, `denuncias/${id}/${u.id}`), {
    motivo, nome: String(nome || "").slice(0, 20), em: serverTimestamp(), ...extra
  }));
}

// As últimas mensagens de alguém na sala (para a denúncia), mesmo bloqueado.
function mensagensDaSalaDe(uid) {
  const j = partida && partida.jogadores && partida.jogadores[uid];
  return Object.values((j && j.mensagens) || {})
    .filter(m => m && typeof m.t === "string")
    .sort((a, b) => (a.em || 0) - (b.em || 0))
    .map(m => m.t.slice(0, 200));
}

// O "⋯" de cada pessoa (Amigos, perfil): Bloquear (ou Desbloquear) e Denunciar.
async function opcoesDaPessoa(id, nome, contexto = {}) {
  nome = nome || "Alguém";
  const bloqueado = ehBloqueado(id);
  const resposta = await perguntar({
    titulo: nome,
    texto: bloqueado ? "Você bloqueou esta pessoa. Desbloqueando, ela volta a poder te pedir amizade."
      : "Bloquear: a pessoa sai dos seus amigos, não consegue mais te pedir amizade nem te convidar, e as mensagens dela somem do seu chat.\n" +
        "Denunciar: manda para quem cuida do YAM olhar (nome, foto ou mensagens ofensivas).",
    sim: bloqueado ? "Desbloquear" : "Bloquear", outro: "Denunciar", nao: "Fechar", outroComoBotao: true, semPrincipal: true
  });
  try {
    if (resposta === true && bloqueado) {
      await desbloquear(id);
      ultimoAviso = Date.now();
      mostrarLegenda([`Você desbloqueou ${nome}`, "Essa pessoa pode te pedir amizade de novo."]);
    } else if (resposta === true) {
      if (!await confirmar(`Bloquear ${nome}?`, "Vocês deixam de ser amigos. Dá para desbloquear depois, em Amigos.", "Bloquear", true)) return;
      await bloquear(id, nome);
      ultimoAviso = Date.now();
      mostrarLegenda([`Você bloqueou ${nome}`, "Os pedidos, convites e mensagens dessa pessoa não chegam mais para você."]);
    } else if (resposta === "outro") {
      const motivo = await perguntar({
        titulo: `Denunciar ${nome}`, texto: "O que está errado?",
        sim: "Nome ou foto", outro: "Mensagens", nao: "Cancelar", outroComoBotao: true, semPrincipal: true
      });
      if (motivo !== true && motivo !== "outro") return;
      await denunciar(id, nome, motivo === true ? "nome-foto" : "mensagens", contexto);
      if (!ehBloqueado(id) && await confirmar("Denúncia enviada", `Obrigado por avisar. Quer bloquear ${nome} também?`, "Bloquear", true)) {
        await bloquear(id, nome);
        ultimoAviso = Date.now();
        mostrarLegenda(["Denúncia enviada", `Você também bloqueou ${nome}.`]);
      } else {
        ultimoAviso = Date.now();
        mostrarLegenda(["Denúncia enviada", "Obrigado por avisar."]);
      }
    }
  } catch (e) {
    avisar(mensagemDeErro(e), "Não deu");
  } finally {
    amizadesMudaram();
    if (chatAberto) desenharChat();
  }
}

// ---------- excluir a conta ----------
// Apaga da nuvem tudo do nome de usuário: o nome, a identidade, a foto, o
// histórico, o ranking, os amigos (dos dois lados), os pedidos, os convites, os
// avisos e a presença. As partidas guardadas neste aparelho ficam. Tudo numa
// gravação só: ou sai tudo, ou nada.
const CHAVE_SEM_CONTA = "yam-conta-excluida"; // não registra o nome de novo sozinho

async function excluirConta() {
  const local = lerUsuario();
  if (!local) throw new Error("Você não tem nome de usuário.");
  await usuario();
  await precisaDeConexao();
  await garantirUsuario(local.nome); // este aparelho é o dono do nome
  const u = lerUsuario();
  const filhos = async caminho => {
    try { return Object.keys((await comLimite(lerDoBanco(caminho), 8000)).val() || {}); } catch { return []; }
  };
  const apagar = { [`usuarios/${u.chave}`]: null, [`ranking/${u.chave}`]: null,
    ...(emailDaConta() !== null ? { [`contas/${auth.currentUser.uid}`]: null } : {}) };
  const cofres = [await cofreAntigoDe(u.chave, u.codigo), ...(u.id ? [await cofreDe(u.id, u.codigo)] : [])];
  for (const cofre of cofres) for (const k of await filhos(`historicos/${cofre}`)) apagar[`historicos/${cofre}/${k}`] = null;
  if (u.id) {
    const id = u.id;
    apagar[`identidades/${id}`] = null;
    apagar[`fotos/${id}`] = null;
    for (const k of await filhos(`amigos/${id}`)) { apagar[`amigos/${id}/${k}`] = null; apagar[`amigos/${k}/${id}`] = null; }
    for (const k of await filhos(`pedidosAmizade/${id}`)) apagar[`pedidosAmizade/${id}/${k}`] = null;
    for (const [k] of pedidosFeitos()) apagar[`pedidosAmizade/${k}/${id}`] = null;
    for (const k of await filhos(`desafiosRecebidos/${id}`)) apagar[`desafiosRecebidos/${id}/${k}`] = null;
    for (const [codigo, d] of Object.entries(meusDesafios())) {
      if (d.meu && d.deId === id) apagar[`desafios/${codigo}`] = null;
      else if (d.jogado) apagar[`desafios/${codigo}/resultados/${id}`] = null;
    }
    for (const nome of ["convites", "avisos", "presenca", "bloqueados"]) {
      for (const k of await filhos(`${nome}/${id}`)) apagar[`${nome}/${id}/${k}`] = null;
    }
  }
  pararPresenca();
  await comLimite(update(ref(db), apagar));
  pararDeOuvirAmizades();
  try {
    localStorage.setItem(CHAVE_SEM_CONTA, u.chave);
    for (const chave of [CHAVE_PEDIDOS_FEITOS, CHAVE_PEDIDOS_VISTOS, CHAVE_BLOQUEADOS, CHAVE_DESAFIOS, CHAVE_DESAFIOS_VISTOS]) localStorage.removeItem(chave);
  } catch {}
  bloqueadosAgora = {};
  guardarUsuario(null);
  // com email: o login também sai (o email fica livre); o aparelho volta a ser anônimo
  if (emailDaConta() !== null) {
    try { await deleteUser(auth.currentUser); } catch {}
    try { await usuario(); } catch {}
    mostrarUsuario();
  }
  escutarConvites();
  escutarAmizades();
  return true;
}

// O nome de agora de cada identidade (identidades/<id>/nome), com o que já se sabe antes.
async function nomesDe(ids) {
  const porId = (nomesAtuais && nomesAtuais.porId) || {};
  await Promise.all([...new Set(ids)].map(async id => {
    try {
      const r = (await comLimite(lerDoBanco(`identidades/${id}`), 8000)).val();
      if (r && typeof r.nome === "string" && r.nome) nomesDosAmigos[id] = r.nome;
    } catch { /* fica o nome que já se sabia */ }
  }));
  return Object.fromEntries(ids.map(id => [id, nomesDosAmigos[id] || porId[id] || ""]));
}

// --- quem recebe o pedido: uma pergunta, como o convite ---

function pedidosVistos() { return lerJson(CHAVE_PEDIDOS_VISTOS, {}); }
function marcarPedidoVisto(id, p) {
  const vistos = pedidosVistos();
  vistos[`${id}:${p.em}`] = Date.now();
  for (const [k, quando] of Object.entries(vistos)) if (!(Date.now() - quando < 30 * DIA)) delete vistos[k];
  gravarJson(CHAVE_PEDIDOS_VISTOS, vistos);
}

function mostrarPedidoDepois(ms) {
  const t = setTimeout(mostrarPedidoDeAmizade, ms);
  if (t && t.unref) t.unref();
}

async function mostrarPedidoDeAmizade() {
  if (pedidoNaTela) return;
  const vistos = pedidosVistos();
  const novo = pedidosRecebidos().find(([id, p]) => !vistos[`${id}:${p.em}`]);
  if (!novo) return;
  // outra janela aberta (uma pergunta, um convite…): pergunta depois
  if (document.querySelector(".janela:not([hidden]), .boas-vindas:not([hidden])")) { mostrarPedidoDepois(4000); return; }
  const [id, p] = novo;
  pedidoNaTela = true;
  let deNovo = true;
  try {
    const resposta = await perguntar({
      titulo: `${p.nome} quer ser seu amigo`,
      texto: "Amigos podem convidar um ao outro para jogar em sala e aparecem no ranking um do outro.",
      sim: "Aceitar", outro: "Recusar", nao: "Agora não"
    });
    // a pergunta foi trocada por outra (não foi a pessoa que respondeu): pergunta de novo depois
    if (resposta === false && !$("janela-pergunta").hidden) { deNovo = false; mostrarPedidoDepois(4000); return; }
    marcarPedidoVisto(id, p);
    if (resposta === true) {
      await aceitarAmizade(id);
      ultimoAviso = Date.now();
      mostrarLegenda([`Você e ${p.nome} agora são amigos`, "Um pode convidar o outro para a sala, e os dois aparecem no ranking."]);
    } else if (resposta === "outro") {
      await recusarAmizade(id);
    }
  } catch (e) {
    deNovo = false;
    avisar(mensagemDeErro(e), "Não deu para responder");
  } finally {
    pedidoNaTela = false;
    amizadesMudaram();
    if (deNovo) mostrarPedidoDepois(600);
  }
}

// --- a tela Amigos ---

let carregandoAmigos = false;

async function abrirAmigos() {
  $("amigo-nome").value = "";
  $("amigos-erro").textContent = "";
  const u = lerUsuario();
  $("amigos-meu-nome").textContent = u ? u.nome : "";
  $("amigos-eu").hidden = !u;
  $("amigos-criar-nome").hidden = !!u;
  if (!u) { desenharAmigos("Para ter amigos, você precisa de um nome de usuário."); return; }
  carregandoAmigos = true;
  desenharAmigos("Carregando…");
  try {
    await usuario();
    if (!u.id) await garantirIdentidade(u).catch(() => null); // nome de antes da identidade: ganha uma agora
    const eu = lerUsuario();
    if (!eu || !eu.id) throw new Error("Não deu para preparar o seu nome de usuário. Confira a internet e tente de novo.");
    escutarAmizades();
    const amigos = await lerAmigos();
    if (amigos === null) { carregandoAmigos = false; desenharAmigos("Os amigos ainda estão chegando ao servidor do YAM. Tente de novo daqui a pouco."); return; }
    pedidosAgora = (await comLimite(lerDoBanco(`pedidosAmizade/${eu.id}`))).val() || {};
    // os que eu pedi: some quem recusou (o pedido saiu do banco sem virar amigo)
    const feitos = pedidosFeitos();
    const ainda = await Promise.all(feitos.map(async ([id]) => {
      try { return (await comLimite(lerDoBanco(`pedidosAmizade/${id}/${eu.id}`), 8000)).exists(); } catch { return true; }
    }));
    feitos.forEach(([id], i) => { if (!ainda[i]) anotarPedidoFeito(id, null); });
    await nomesDe([...Object.keys(amigos), ...Object.keys(pedidosAgora), ...Object.keys(bloqueadosAgora)]);
    carregandoAmigos = false;
    desenharAmigos();
  } catch (e) {
    carregandoAmigos = false;
    desenharAmigos(mensagemDeErro(e));
  }
}

// Quem já jogou comigo (nas partidas em sala deste aparelho) e quem está na
// sala agora: sugestões de amigos, sem quem já é amigo ou já tem pedido.
function sugestoesDeAmigos() {
  const eu = identidadeReal(minhaIdentidade());
  const ja = new Set([...idsDosAmigos(), ...pedidosRecebidos().map(([id]) => identidadeReal(id)),
    ...pedidosFeitos().map(([id]) => identidadeReal(id))]);
  const lista = new Map();
  const naSala = partida ? jogadoresDe(partida).filter(j => typeof j.id === "string" && j.id) : [];
  for (const j of naSala) lista.set(identidadeReal(j.id), { id: identidadeReal(j.id), nome: j.nome, partidas: 0 });
  for (const c of confrontos(historico)) {
    if (!c.id) continue;
    const id = identidadeReal(c.id);
    lista.set(id, { id, nome: c.nome, partidas: c.partidas });
  }
  return [...lista.values()].filter(p => p.id && p.id !== eu && !ja.has(p.id) && !ehBloqueado(p.id));
}

// presenca: { on, texto } (amigos) ou null
function linhaDePessoa(id, nome, detalhe = "", presenca = null) {
  const li = document.createElement("li");
  const quem = document.createElement("span");
  quem.className = "jogador-sala";
  const texto = elemento("span", "nome-amigo");
  texto.append(elemento("span", "nome-sala", nome || "Alguém"));
  if (presenca) texto.append(elemento("small", presenca.on ? "presenca on" : "presenca", presenca.texto));
  else if (detalhe) texto.append(elemento("small", "", detalhe));
  const bolinha = avatar(nome || "?", null, "avatar", id);
  quem.append(presenca ? comPontinho(bolinha, presenca.on) : bolinha, texto);
  if (presenca && presenca.on) bolinha.title = "Online agora";
  li.appendChild(quem);
  return li;
}

const botaoDePessoa = (texto, classe, acao, rotulo) => {
  const b = document.createElement("button");
  b.className = classe;
  b.textContent = texto;
  if (rotulo) b.setAttribute("aria-label", rotulo);
  b.onclick = async () => {
    b.disabled = true;
    try { await acao(); } catch (e) { b.disabled = false; avisar(mensagemDeErro(e), "Não deu"); return; }
    desenharAmigos();
  };
  return b;
}

function desenharAmigos(mensagem = "") {
  if (!$("tela-amigos")) return;
  falar("amigos", mensagem);
  const mostrar = !mensagem && !carregandoAmigos;
  $("amigos-adicionar").hidden = !lerUsuario() || (!!mensagem && !carregandoAmigos);
  for (const id of ["amigos-pedidos", "amigos-meus", "amigos-esperando", "amigos-sugestoes", "amigos-bloqueados"]) $(id).hidden = !mostrar;
  if (!mostrar) return;
  const porId = (nomesAtuais && nomesAtuais.porId) || {};
  const nomeDaPessoa = (id, reserva = "") => nomesDosAmigos[id] || porId[id] || reserva;

  // pedidos que chegaram
  const recebidos = pedidosRecebidos();
  const listaPedidos = $("lista-pedidos");
  listaPedidos.innerHTML = "";
  for (const [id, p] of recebidos) {
    const li = linhaDePessoa(id, nomeDaPessoa(id, p.nome), "quer ser seu amigo");
    const botoes = elemento("span", "botoes-amigo");
    botoes.append(
      botaoDePessoa("Recusar", "link", () => recusarAmizade(id).then(() => { delete pedidosAgora[id]; }), `Recusar o pedido de ${p.nome}`),
      botaoDePessoa("Aceitar", "principal", () => aceitarAmizade(id).then(() => { delete pedidosAgora[id]; }), `Aceitar o pedido de ${p.nome}`),
      botaoMaisDaPessoa(id, nomeDaPessoa(id, p.nome)));
    li.appendChild(botoes);
    listaPedidos.appendChild(li);
  }
  $("amigos-pedidos").hidden = !recebidos.length;

  // os amigos
  // (quem está online primeiro)
  const amigos = Object.keys(amigosAgora || {})
    .map(id => ({ id, nome: nomeDaPessoa(id) || nomeDaPessoa(identidadeReal(id)), presenca: presencaDoAmigo(id) }))
    .sort((a, b) => (b.presenca && b.presenca.on ? 1 : 0) - (a.presenca && a.presenca.on ? 1 : 0) ||
      a.nome.localeCompare(b.nome, "pt-BR"));
  const listaAmigos = $("lista-amigos");
  listaAmigos.innerHTML = "";
  const online = amigos.filter(a => a.presenca && a.presenca.on).length;
  for (const a of amigos) {
    const li = linhaDePessoa(identidadeReal(a.id), a.nome, "", a.presenca);
    // tocar no amigo abre o perfil (recorde, placar de vocês e desafiar)
    const quem = li.firstElementChild;
    quem.classList.add("tocavel");
    quem.setAttribute("role", "button");
    quem.tabIndex = 0;
    quem.setAttribute("aria-label", `Ver o perfil de ${a.nome}`);
    quem.onclick = () => abrirPerfil(a.id, a.nome);
    quem.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); abrirPerfil(a.id, a.nome); } };
    const desafio = elemento("button", "principal botao-desafiar", "Desafiar");
    desafio.setAttribute("aria-label", `Desafiar ${a.nome}`);
    desafio.onclick = () => desafiar(a.id, a.nome);
    li.appendChild(desafio);
    li.appendChild(botaoMaisDaPessoa(a.id, a.nome));
    listaAmigos.appendChild(li);
  }
  listaAmigos.hidden = !amigos.length;
  $("amigos-vazio").hidden = !!amigos.length;
  $("amigos-titulo-lista").textContent = !amigos.length ? "Seus amigos"
    : online ? `Seus amigos (${amigos.length}, ${online} online)` : `Seus amigos (${amigos.length})`;

  // os que eu pedi
  const feitos = pedidosFeitos();
  const listaFeitos = $("lista-esperando");
  listaFeitos.innerHTML = "";
  for (const [id, p] of feitos) {
    const li = linhaDePessoa(id, nomeDaPessoa(id, p.nome), "ainda não aceitou");
    li.appendChild(botaoDePessoa("Cancelar", "link", () => cancelarPedido(id), `Cancelar o pedido para ${p.nome}`));
    listaFeitos.appendChild(li);
  }
  $("amigos-esperando").hidden = !feitos.length;

  // sugestões: quem já jogou comigo
  const sugestoes = sugestoesDeAmigos();
  const listaSugestoes = $("lista-sugestoes");
  listaSugestoes.innerHTML = "";
  for (const s of sugestoes.slice(0, 30)) {
    const nome = nomeDaPessoa(s.id, s.nome);
    const li = linhaDePessoa(s.id, nome, s.partidas ? `${s.partidas} ${s.partidas === 1 ? "partida" : "partidas"} com você` : "na sala com você");
    li.appendChild(botaoDePessoa("Adicionar", "principal", () => pedirAmizade(s.id, nome).then(r => {
      ultimoAviso = Date.now();
      mostrarLegenda(r === "amigos" ? [`Você e ${nome} agora são amigos`, "Um pode convidar o outro para a sala."]
        : ["Pedido enviado", `Quando ${nome} aceitar, vocês viram amigos.`]);
    }), `Adicionar ${nome}`));
    listaSugestoes.appendChild(li);
  }
  $("amigos-sugestoes").hidden = !sugestoes.length;

  // quem eu bloqueei
  const bloqueados = Object.keys(bloqueadosAgora).filter(id => identidadeReal(id) === id || !bloqueadosAgora[identidadeReal(id)]);
  const listaBloqueados = $("lista-bloqueados");
  listaBloqueados.innerHTML = "";
  for (const id of bloqueados) {
    const nome = nomeDaPessoa(id, "Alguém");
    const li = linhaDePessoa(id, nome, "bloqueado");
    li.appendChild(botaoDePessoa("Desbloquear", "link", () => desbloquear(id), `Desbloquear ${nome}`));
    listaBloqueados.appendChild(li);
  }
  $("amigos-bloqueados").hidden = !bloqueados.length;
}

// O "⋯" ao lado de uma pessoa: Bloquear / Denunciar.
function botaoMaisDaPessoa(id, nome) {
  const b = document.createElement("button");
  b.className = "mais-pessoa";
  b.textContent = "⋯";
  b.setAttribute("aria-label", `Bloquear ou denunciar ${nome}`);
  b.title = "Bloquear ou denunciar";
  b.onclick = () => opcoesDaPessoa(id, nome);
  return b;
}

// O campo "nome de usuário" da tela Amigos.
async function adicionarAmigo() {
  const campo = $("amigo-nome");
  const erro = $("amigos-erro");
  const botao = $("amigo-adicionar");
  erro.textContent = "";
  botao.disabled = true;
  try {
    const { resultado, nome } = await pedirAmizadePeloNome(campo.value);
    campo.value = "";
    ultimoAviso = Date.now();
    mostrarLegenda(resultado === "amigos" ? [`Você e ${nome} agora são amigos`, "Um pode convidar o outro para a sala."]
      : ["Pedido enviado", `Quando ${nome} aceitar, vocês viram amigos.`]);
    await nomesDe(Object.keys(amigosAgora || {}));
    desenharAmigos();
  } catch (e) {
    erro.textContent = mensagemDeErro(e);
  } finally {
    botao.disabled = false;
  }
}

// ---------- convites (para quem já tem o app) ----------
// convites/<identidade de quem é convidado>/<código da sala> = { de, deUid, deId, em }.
// Quem está na sala escolhe a pessoa numa lista (os seus amigos); o app dela
// mostra "Fulano está te convidando para jogar!" com o botão de entrar, sem
// digitar código. Com os avisos ligados, chega também uma notificação com o app
// fechado: o servidor de avisos manda para os aparelhos em
// avisos/<identidade>/<aparelho>. As regras só deixam convidar quem está na
// sala, com o próprio nome, e só um amigo.

const VALIDADE_DO_CONVITE = 6 * 60 * 60 * 1000; // convite mais velho que isso não aparece
let pessoasParaConvidar = []; // [{ id, nome, partidas }]
let convidarSoAmigos = true;  // false: o banco ainda sem as regras dos amigos (todos aparecem)
const convidadosAgora = new Set(); // "<código>:<identidade>" já convidados daqui

// Os amigos (ou, com o banco sem as regras dos amigos, todos com nome de
// usuário), menos eu e quem já está na sala. Primeiro quem já jogou comigo
// (mais partidas antes), depois por ordem alfabética.
function quemDaParaConvidar(todos, p = partida) {
  const u = lerUsuario();
  const eu = u && u.id ? identidadeReal(u.id) : null;
  const naSala = new Set(jogadoresDe(p).map(j => (typeof j.id === "string" ? identidadeReal(j.id) : null)).filter(Boolean));
  const jogaram = new Map(confrontos(historico).filter(c => c.id).map(c => [c.id, c.partidas]));
  const lista = [];
  for (const [id, r] of Object.entries(todos || {})) {
    if (!r || typeof r.nome !== "string" || !r.nome || typeof r.chave !== "string") continue;
    if (identidadeReal(id) !== id) continue; // nome juntado a outro: vale o outro
    if (id === eu || naSala.has(id) || ehBloqueado(id)) continue;
    lista.push({ id, nome: r.nome, partidas: jogaram.get(id) || 0 });
  }
  const on = p => (presencaDosAmigos[p.id] && presencaDosAmigos[p.id].on ? 1 : 0);
  return lista.sort((a, b) => on(b) - on(a) || b.partidas - a.partidas || a.nome.localeCompare(b.nome, "pt-BR"));
}

async function abrirConvites() {
  if (!sessao) return;
  $("convidar-codigo").textContent = sessao.codigo;
  $("convidar-busca").value = "";
  pessoasParaConvidar = [];
  $("janela-convidar").hidden = false;
  desenharConvites("Procurando quem tem o app…");
  try {
    await usuario();
    const amigos = await lerAmigos();
    convidarSoAmigos = amigos !== null;
    let todos;
    if (amigos === null) { // (o banco ainda sem as regras dos amigos: como antes)
      todos = (await comLimite(lerDoBanco("identidades"))).val() || {};
      guardarNomesAtuais(todos); // (aproveita: os nomes de agora)
    } else {
      const ids = Object.keys(amigos);
      const lidos = await Promise.all(ids.map(id => comLimite(lerDoBanco(`identidades/${id}`), 8000).then(s => s.val()).catch(() => null)));
      todos = Object.fromEntries(ids.map((id, i) => [id, lidos[i]]).filter(([, r]) => r));
    }
    pessoasParaConvidar = quemDaParaConvidar(todos);
    desenharConvites();
  } catch (e) {
    desenharConvites(mensagemDeErro(e));
  }
}

function fecharConvites() {
  $("janela-convidar").hidden = true;
}

function filtrarConvites() {
  desenharConvites();
}

function desenharConvites(mensagem = "") {
  const lista = $("convidar-lista");
  lista.innerHTML = "";
  const busca = chaveDoNome($("convidar-busca").value || "");
  const mostrar = mensagem ? [] : pessoasParaConvidar.filter(p => !busca || chaveDoNome(p.nome).includes(busca));
  const on = p => (convidarSoAmigos && presencaDosAmigos[p.id] && presencaDosAmigos[p.id].on ? 1 : 0);
  mostrar.sort((a, b) => on(b) - on(a)); // (quem está online primeiro; o resto na ordem de antes)
  $("convidar-busca").hidden = pessoasParaConvidar.length < 8;
  for (const p of mostrar) {
    const li = document.createElement("li");
    const presenca = convidarSoAmigos ? presencaDoAmigo(p.id) : null;
    const quem = linhaDePessoa(p.id, p.nome, "", presenca).firstChild;
    const botao = document.createElement("button");
    const feito = !!sessao && convidadosAgora.has(`${sessao.codigo}:${p.id}`);
    botao.className = feito ? "convidado" : "principal";
    botao.textContent = feito ? "Convidado" : "Convidar";
    botao.disabled = feito;
    botao.setAttribute("aria-label", feito ? `${p.nome} já foi convidado` : `Convidar ${p.nome}`);
    botao.onclick = () => convidar(p, botao);
    li.append(quem, botao);
    lista.appendChild(li);
  }
  lista.hidden = !mostrar.length;
  const vazio = $("convidar-vazio");
  vazio.hidden = !!mostrar.length;
  vazio.textContent = mensagem || (pessoasParaConvidar.length ? "Ninguém com esse nome."
    : convidarSoAmigos ? "Só os seus amigos aparecem aqui, e nenhum está fora da sala. Adicione amigos ou mande o código por mensagem."
    : "Ainda não tem mais ninguém com nome de usuário no app. Mande o código por mensagem.");
  $("convidar-amigos").hidden = !!mensagem || !convidarSoAmigos;
  $("convidar-amigos").className = `${mostrar.length ? "link" : "principal"} convidar-amigos`;
  const online = mensagem ? [] : onlineParaConvidar();
  const botaoOnline = $("convidar-online");
  botaoOnline.hidden = online.length < 2; // (com um só, o botão dele já está ali)
  if (!botaoOnline.disabled) botaoOnline.textContent = `Convidar os ${online.length} online`;
}

async function convidar(p, botao = {}) {
  if (!sessao || !partida) return false;
  const eu = partida.jogadores && partida.jogadores[minhaUid()];
  if (!eu || !eu.nome) return false;
  const codigo = sessao.codigo;
  botao.disabled = true;
  botao.textContent = "Convidando…";
  const u = lerUsuario();
  try {
    if (u && convidarSoAmigos) await garantirUsuario(u.nome); // (as regras conferem que o convite é meu, de amigo)
    await gravarConvite(codigo, eu.nome, p.id);
  } catch (e) {
    botao.disabled = false;
    botao.textContent = "Convidar";
    avisar(mensagemDeErro(e), "Não deu para convidar");
    return false;
  }
  botao.className = "convidado";
  botao.textContent = "Convidado";
  if (typeof botao.setAttribute === "function") botao.setAttribute("aria-label", `${p.nome} foi convidado`);
  return true;
}

// O convite no banco (de: o meu nome na sala) e a notificação.
async function gravarConvite(codigo, meuNome, id) {
  const u = lerUsuario();
  await comLimite(set(ref(db, `convites/${id}/${codigo}`), {
    de: meuNome, deUid: minhaUid(), ...(u && u.id ? { deId: u.id } : {}), em: serverTimestamp()
  }));
  convidadosAgora.add(`${codigo}:${id}`);
  avisarConvidado(codigo, id);
}

// Os amigos online (e ainda não convidados para esta sala).
function onlineParaConvidar() {
  if (!sessao || !convidarSoAmigos) return [];
  return pessoasParaConvidar.filter(p => presencaDosAmigos[p.id] && presencaDosAmigos[p.id].on &&
    !convidadosAgora.has(`${sessao.codigo}:${p.id}`));
}

async function convidarOnline() {
  const botao = $("convidar-online");
  const alvos = onlineParaConvidar();
  if (!alvos.length) return 0;
  botao.disabled = true;
  botao.textContent = "Convidando…";
  let feitos = 0;
  for (const p of alvos) if (await convidar(p)) feitos++;
  botao.disabled = false;
  desenharConvites();
  if (feitos) {
    ultimoAviso = Date.now();
    mostrarLegenda([feitos === 1 ? "1 amigo convidado" : `${feitos} amigos convidados`, "Quem aceitar entra direto na sala."]);
  }
  return feitos;
}

// Pede ao servidor de avisos a notificação do convite (ele confere no banco).
async function avisarConvidado(codigo, id) {
  if (!AVISOS_URL || !auth.currentUser) return;
  try {
    const token = await auth.currentUser.getIdToken();
    await fetch(`${AVISOS_URL}/convite`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ codigo, token, para: id }),
      keepalive: true
    });
  } catch { /* sem notificação: o convite aparece quando a pessoa abrir o app */ }
}

// --- quem recebe ---

let convitesDe = null;        // a identidade cujos convites este aparelho ouve
let pararConvites = null;
let convitesFalharamEm = 0;   // regras antigas (sem convites): tenta de novo mais tarde
let convitesRecebidos = {};
let conviteNaTela = false;
const CHAVE_CONVITES_VISTOS = "yam-convites-vistos"; // { "<código>:<em>": quando respondeu }

function escutarConvites() {
  const u = lerUsuario();
  const id = u && u.id ? u.id : null;
  if (id === convitesDe || !auth.currentUser) return;
  if (Date.now() - convitesFalharamEm < 5 * 60 * 1000) return;
  if (pararConvites) pararConvites();
  pararConvites = null;
  convitesDe = id;
  convitesRecebidos = {};
  if (!id) return;
  pararConvites = onValue(ref(db, `convites/${id}`), snap => {
    convitesRecebidos = snap.val() || {};
    mostrarConvite();
  }, () => {
    convitesDe = null;
    pararConvites = null;
    convitesFalharamEm = Date.now();
  });
}

function convitesVistos() {
  try { return JSON.parse(localStorage.getItem(CHAVE_CONVITES_VISTOS)) || {}; } catch { return {}; }
}

function marcarConviteVisto(codigo, c) {
  const vistos = convitesVistos();
  vistos[`${codigo}:${c.em}`] = Date.now();
  for (const [k, quando] of Object.entries(vistos)) if (!(Date.now() - quando < 2 * DIA)) delete vistos[k];
  try { localStorage.setItem(CHAVE_CONVITES_VISTOS, JSON.stringify(vistos)); } catch {}
}

function esquecerConvite(codigo, c) {
  marcarConviteVisto(codigo, c);
  if (convitesDe) remove(ref(db, `convites/${convitesDe}/${codigo}`)).catch(() => {});
}

// Os convites que valem: recentes, ainda não respondidos e de outra sala (o mais novo primeiro).
function convitesParaMostrar(agora = Date.now()) {
  const vistos = convitesVistos();
  return Object.entries(convitesRecebidos || {})
    .filter(([codigo, c]) => /^\d{5}$/.test(codigo) && c && typeof c.de === "string" && typeof c.em === "number" &&
      agora - c.em < VALIDADE_DO_CONVITE && !vistos[`${codigo}:${c.em}`] && !(sessao && sessao.codigo === codigo) &&
      !(typeof c.deId === "string" && ehBloqueado(c.deId)))
    .sort(([, a], [, b]) => b.em - a.em);
}

function mostrarConviteDepois(ms) {
  const t = setTimeout(mostrarConvite, ms);
  if (t && t.unref) t.unref();
}

async function mostrarConvite() {
  if (conviteNaTela) return;
  const candidatos = convitesParaMostrar();
  if (!candidatos.length) return;
  // outra janela aberta (uma pergunta, criar sala, boas-vindas…): mostra depois
  if (document.querySelector(".janela:not([hidden]), .boas-vindas:not([hidden])")) { mostrarConviteDepois(4000); return; }
  const [codigo, c] = candidatos[0];
  conviteNaTela = true;
  let deNovo = true;
  try {
    const sala = (await comLimite(lerDoBanco(`partidas/${codigo}`))).val();
    const u = lerUsuario();
    const dispensados = dispensadosDe(sala);
    const naSala = sala ? jogadoresDe(sala).filter(j => !dispensados[j.uid]) : [];
    const jaEstou = naSala.some(j => u && j.chave === u.chave && j.fora !== true);
    if (!sala || !sala.criador || sala.revelada || sala.encerrada || jaEstou) {
      esquecerConvite(codigo, c); // a sala acabou (ou já estou nela por outro aparelho)
      return;
    }
    const comoJoga = modoDaSala(sala) === "vez" ? "cada um na sua vez" : "todos ao mesmo tempo";
    const resposta = await perguntar({
      titulo: `${c.de} está te convidando para jogar!`,
      texto: `Sala ${codigo} · ${comoJoga} · ${sala.iniciada === false ? "esperando começar" : "a partida já começou"}.` +
        (naSala.length ? `\nNa sala: ${juntarNomes(naSala.map(j => j.nome))}.` : ""),
      sim: "Entrar na partida", nao: "Agora não"
    });
    // a pergunta foi trocada por outra (não foi a pessoa que respondeu): pergunta de novo depois
    if (resposta === false && !$("janela-pergunta").hidden) {
      deNovo = false;
      mostrarConviteDepois(4000);
      return;
    }
    esquecerConvite(codigo, c);
    if (resposta === true) await entrarPeloConvite(codigo);
  } catch {
    deNovo = false; // sem conexão: aparece na próxima mudança dos convites
  } finally {
    conviteNaTela = false;
    if (deNovo && convitesParaMostrar().length) mostrarConviteDepois(600);
  }
}

// Entrar pelo convite (ou pelo link, já estando em outra sala): como "Entrar em
// sala", com o código já preenchido.
async function entrarPeloConvite(codigo) {
  if (sessao) {
    if (sessao.codigo === codigo) {
      ultimoAviso = Date.now();
      mostrarLegenda([`Você já está na sala ${codigo}`, "É só continuar jogando."]);
      return;
    }
    if (!await sairPerguntando({ paraOutra: true, sala: codigo })) return;
  }
  abrir("entrar");
  $("familia-codigo").value = codigo;
  await acaoJanela("entrar");
}

// avisos/<identidade>/<aparelho> = a inscrição de push deste aparelho, para o
// convite chegar com o app fechado. Só grava quem é o dono do nome agora (as
// regras conferem); renova uma vez por semana. Avisos desligados: apaga.
const CHAVE_AVISOS_CONVITE = "yam-avisos-convite"; // { marca: "<identidade>|<endpoint>", em }
async function publicarAvisosDoConvite() {
  const u = lerUsuario();
  if (!u || !u.id || !auth.currentUser) return;
  let guardado = null;
  try { guardado = JSON.parse(localStorage.getItem(CHAVE_AVISOS_CONVITE)); } catch {}
  try {
    if (!avisosLigados()) {
      if (guardado && guardado.marca) {
        await comLimite(remove(ref(db, `avisos/${guardado.marca.split("|")[0]}/${minhaUid()}`)));
        localStorage.removeItem(CHAVE_AVISOS_CONVITE);
      }
      return;
    }
    const inscricao = await inscricaoPush();
    const marca = `${u.id}|${inscricao.endpoint}`;
    if (guardado && guardado.marca === marca && Date.now() - (Number(guardado.em) || 0) < 7 * DIA) return;
    await comLimite(set(ref(db, `avisos/${u.id}/${minhaUid()}`), { ...inscricao, em: serverTimestamp() }));
    localStorage.setItem(CHAVE_AVISOS_CONVITE, JSON.stringify({ marca, em: Date.now() }));
  } catch { /* não é o dono do nome agora, ou sem conexão: tenta na próxima */ }
}

async function sairPerguntando({ paraOutra = false, sala = null } = {}) {
  await comLimite(usuario(), 3000).catch(() => {}); // (o app acabou de abrir)
  // sem conseguir ver a sala (sem internet), vale como partida andando: dá para guardar o lugar
  const emAndamento = !partida || (!antesDeComecar() && !partida.revelada && !partida.encerrada);
  const eu = partida && partida.jogadores && partida.jogadores[minhaUid()];
  const titulo = sala ? `Trocar para a sala ${sala}?` : null;
  if (emAndamento && eu && eu.terminou) {
    // já terminei: saio, mas meu resultado continua na sala (e no pódio)
    if (!await confirmar(titulo || "Sair da sala?", "Seu resultado fica no pódio.", "Sair")) return false;
    pausar();
  } else if (emAndamento) {
    const prazo = textoDoPrazo(prazoDaSala());
    const resposta = await perguntar({
      titulo: titulo || "Sair da partida?",
      texto: (sala ? `Você está na partida da sala ${sessao.codigo}.\n` : "") + `Pausar: todos esperam você voltar${prazo ? ` (a sala fecha em ${prazo.replace(/^faltam? /, "")})` : ""}` +
        (paraOutra ? ", e ela fica em pausa no seu histórico" : "") + ".\n" +
        "Desistir: os outros seguem sem você.",
      sim: "Pausar", nao: "Cancelar", outro: "Desistir da partida"
    });
    if (resposta === "outro") {
      if (!await confirmar("Desistir da partida?", "Você sai do resultado e não volta mais a esta partida. No \"você contra cada um\", conta como derrota.", "Desistir", true)) return false;
      if (!sessao) return true; // (a sala fechou enquanto perguntava)
      const codigo = sessao.codigo;
      const contra = adversariosNaSala(partida, minhaUid());
      sair(minhaDesistencia());
      marcarSalaDaTabela(null);
      desistiuDaSala(codigo, contra);
    } else if (resposta === true) {
      pausar();
    } else return false;
  } else {
    if (!await confirmar(titulo || "Sair da sala?", paraOutra
      ? "Você sai da sala e fica fora do resultado dela."
      : "Sua tabela fica aqui, mas você sai do resultado da sala.", "Sair")) return false;
    sair();
    marcarSalaDaTabela(null); // a tabela deixa de ser da sala (fica sua, como sozinho)
  }
  return true;
}

// Quem estava na partida comigo (sem quem foi dispensado): contra eles, a desistência conta como derrota.
function adversariosNaSala(p, uid) {
  const dispensados = dispensadosDe(p);
  return jogadoresDe(p).filter(j => j.uid !== uid && !dispensados[j.uid])
    .map(j => ({ nome: j.nome, ...(typeof j.id === "string" && j.id ? { id: j.id } : {}) }));
}

// A sala guarda quem desistiu (desistiram/<uid>): no pódio, a pessoa aparece
// como "desistiu" e quem terminou ganha dela no "você contra cada um".
function minhaDesistencia() {
  const uid = minhaUid();
  const eu = partida && partida.jogadores && partida.jogadores[uid];
  if (!eu || typeof eu.nome !== "string") return [];
  return [["set", `partidas/${sessao.codigo}/desistiram/${uid}`,
    { nome: eu.nome, ...(typeof eu.id === "string" && eu.id ? { id: eu.id } : {}), em: serverTimestamp() }]];
}

async function confirmarSair() {
  if (await sairPerguntando()) mostrarTela("tela-inicio"); // fora da sala, volta para o começo
}

// Pausar: sai da sala mas guarda o lugar (fora: true). Enquanto alguém está fora,
// ninguém joga; quando todos voltam, a partida segue de onde parou.
function pausar() {
  if (!sessao) return;
  const { codigo } = sessao;
  const uid = minhaUid();
  const casas = casasMarcadas(); // vai junto o que já marquei (se a vez ainda não tinha passado)
  // a tabela vai para o histórico (em pausa, com a sala): com nome de usuário, ela
  // sobe para a nuvem e dá para continuar de outro aparelho
  if (partidaTemValores(state)) salvarPartidaAtual();
  largarSala();
  if (uid) avisarSaida([["update", `partidas/${codigo}/jogadores/${uid}`, { fora: true, aberto: false, visivel: false, casas, mesa: null }]]);
}

// Quem criou a sala segue sem quem não voltou: eles ficam fora do pódio (e da vez).
async function continuarSemQuemFalta() {
  if (!sessao || !partida || partida.criador !== minhaUid()) return;
  const fora = quemEstaFora();
  if (!fora.length) return;
  const nomes = juntarNomes(fora.map(j => j.nome));
  if (!await confirmar(`Seguir sem ${nomes}?`, "Quem não voltou fica fora da partida e do pódio.", "Seguir sem", true)) return;
  const mudar = {};
  for (const j of fora) {
    mudar[`dispensados/${j.uid}`] = true;
    mudar[`pulos/${j.uid}`] = 100000; // na vez, nunca mais chega a vez de quem foi dispensado
  }
  try { await comConexao(() => update(ref(db, `partidas/${sessao.codigo}/jogadores/${minhaUid()}`), mudar)); }
  catch (e) { avisar(mensagemDeErro(e), "Não deu para continuar"); }
}

const juntarNomes = ns => (ns.length <= 1 ? ns.join("") : `${ns.slice(0, -1).join(", ")} e ${ns[ns.length - 1]}`);
const prazoDaSala = (p = partida) => (p && typeof p.criadaEm === "number" ? p.criadaEm + PRAZO_DA_SALA : null);

// ---------- janela de criar / entrar ----------

let modoJanela = "criar";

// modo "criar": só o nome. modo "entrar": nome + código.
function abrir(modo = "criar") {
  modoJanela = modo;
  const entrar = modo === "entrar";
  $("familia-titulo").textContent = entrar ? "Entrar em sala" : "Criar sala";
  $("familia-explica").textContent = entrar
    ? "Digite o código que quem criou a sala te passou."
    : "Cada um joga no próprio aparelho. Os pontos de todos aparecem juntos, num pódio, quando o último terminar.";
  $("familia-campo-codigo").hidden = !entrar;
  $("familia-modo").hidden = entrar;
  $("familia-so-dados").hidden = entrar;
  $("familia-so-dados-campo").checked = localStorage.getItem(CHAVE_SO_DADOS) !== "0";
  escolherModo(modoEscolhido);
  $("familia-confirmar").textContent = entrar ? "Entrar na sala" : "Criar sala";
  const registrado = lerUsuario();
  $("familia-nome").value = registrado ? registrado.nome : nomeJogador;
  $("familia-nome").enterKeyHint = entrar ? "next" : "done";
  $("familia-campo-nome").hidden = !!registrado; // (com nome de usuário não há o que digitar: a janela fica curta, e o botão não some atrás do teclado)
  $("familia-nota-nome").textContent = registrado
    ? `Você joga como ${registrado.nome}. Para trocar o nome, vá em Mais opções.`
    : "Vai ser o seu nome de usuário, só seu. Use seu nome de verdade (ou o apelido que a família e os amigos conhecem): assim todo mundo sabe quem é quem no pódio.";
  $("familia-recuperar").hidden = true;
  $("familia-codigo").value = "";
  $("familia-erro").textContent = "";
  $("janela-familia").hidden = false;
  if (entrar && $("familia-nome").value) $("familia-codigo").focus();
  else if (!registrado) $("familia-nome").focus();
}

function fecharJanela() {
  $("janela-familia").hidden = true;
}

// A partida em família começa com a tabela zerada.
async function prepararTabela(codigo = null) {
  const desafio = desafioDaTabela(); // (aberto, mesmo sem nada marcado: os dados dele não entram na sala)
  if (!partidaTemValores(state) && !desafio) return true;
  // voltando para terminar a partida desta mesma sala: a tabela fica como está
  const daSala = salaDaTabela();
  if (codigo && daSala && daSala.codigo === codigo && !partidaCompleta()) return true;
  if (!await confirmar("Começar com a tabela zerada?", "Para jogar em sala, sua tabela começa zerada. " + (desafio
    ? "O desafio de agora fica como desistência: não dá para voltar a ele."
    : "A partida atual vai para o histórico."), "Continuar")) return false;
  if (partidaTemValores(state)) salvarPartidaAtual();
  comecarNovaPartida();
  return true;
}

async function acaoJanela(tipo = modoJanela) {
  const erro = $("familia-erro");
  const nome = $("familia-nome").value.trim().replace(/\s+/g, " ").slice(0, 20);
  const codigo = $("familia-codigo").value.replace(/\D/g, "");
  if (!nome) { erro.textContent = "Digite seu nome para entrar na sala."; $("familia-nome").focus(); return; }
  if (tipo === "entrar" && codigo.length !== 5) { erro.textContent = "O código tem 5 números."; $("familia-codigo").focus(); return; }
  $("familia-recuperar").hidden = true;

  // o nome de usuário tem que ser deste celular (registra na primeira vez)
  erro.textContent = "Conectando…";
  let registrouAgora = false;
  try {
    await usuario();
    await precisaDeConexao();
    erro.textContent = "Conferindo seu nome…";
    registrouAgora = await garantirUsuario(nome);
  } catch (e) {
    erro.textContent = e.tomado ? e.message : mensagemDeErro(e);
    $("familia-recuperar").hidden = !e.tomado;
    return;
  }
  if (!await prepararTabela(tipo === "entrar" ? codigo : null)) { erro.textContent = ""; return; }

  erro.textContent = tipo === "criar" ? "Criando a sala…" : "Entrando na sala…";
  document.querySelectorAll("#janela-familia button").forEach(b => { b.disabled = true; });
  try {
    const soDados = $("familia-so-dados-campo").checked;
    if (tipo === "criar") gravarJson(CHAVE_SO_DADOS, soDados ? 1 : 0);
    if (tipo === "criar") await criar(nome, modoEscolhido, soDados);
    else await entrar(codigo, nome);
    definirNome(nome); // só depois de entrar (nome aceito na sala)
    fecharJanela();
    mostrarTela("tela-jogo"); // podia estar na tela inicial
    atualizarBarra();
    publicarAvisosDoConvite(); // agora este aparelho é o dono do nome
    if (registrouAgora) {
      avisar(`"${nome}" agora é o seu nome de usuário: ninguém mais pode usar. ` +
        `Se trocar de aparelho, recupere com o código ${lerUsuario().codigo}. ` +
        "Ele fica em Mais opções e vai junto no backup.", "Guarde seu código");
    } else if (tipo === "criar" && !antesDeComecar()) { // com sala de espera, ela mesma mostra o código
      ultimoAviso = Date.now();
      mostrarLegenda(["Sala criada!", `Passe o código ${sessao.codigo} para os outros jogadores (botão Convidar).`]);
    }
  } catch (e) {
    erro.textContent = e && e.cancelado ? "" : mensagemDeErro(e);
  } finally {
    document.querySelectorAll("#janela-familia button").forEach(b => { b.disabled = false; });
  }
}

// ---------- esperando os outros ----------

function aoTerminar() {
  sincronizar();
  if (podioMostrado) return; // o envio já revelou o pódio (era o último a terminar)
  $("familia-espera").hidden = false;
  atualizarEspera();
}

function atualizarEspera() {
  const caixa = $("familia-espera");
  if (!caixa || caixa.hidden || !partida) return;
  const { geral } = calcularTotais(state);
  $("espera-total").textContent = geral;
  // sem quem foi dispensado; quem pausou aparece como "(pausou)"
  const dispensados = dispensadosDe(partida);
  const finais = noFinal();
  const faltam = jogadoresDe(partida).filter(j => !j.terminou && !dispensados[j.uid])
    .map(j => (j.fora ? `${j.nome} (pausou)` : finais[j.uid] ? `${j.nome} (${textoNoFinal(finais[j.uid])})` : j.nome));
  $("espera-faltam").textContent = faltam.length
    ? `Esperando: ${faltam.join(", ")}`
    : "Todos terminaram!";
}

function fecharEspera() {
  const caixa = $("familia-espera");
  if (caixa) caixa.hidden = true;
}

// ---------- pódio ----------

function mostrarPodio() {
  podioMostrado = true;
  fecharEspera();
  document.getElementById("fim-de-jogo").hidden = true;

  const uid = auth.currentUser && auth.currentUser.uid;
  const jogadores = jogadoresDe(partida);
  // anti-trapaça: o total é refeito a partir da tabela que cada um enviou; quem
  // mandou tabela incompleta ou com valores impossíveis fica fora do pódio
  for (const j of jogadores) {
    const tabelaOk = j.valores && typeof j.valores === "object" &&
      partidaEstaCompleta(j.valores) && tabelaValida(j.valores);
    j.total = j.terminou && tabelaOk ? calcularTotais(j.valores).geral : null;
  }
  const terminaram = jogadores.filter(j => j.terminou && typeof j.total === "number")
    .sort((a, b) => b.total - a.total);
  const naoTerminaram = jogadores.filter(j => !(j.terminou && typeof j.total === "number"));
  // quem desistiu (saiu da sala) ou foi dispensado (pausou e não voltou): "desistiu"
  const dispensados = dispensadosDe(partida);
  const desistentes = Object.entries(partida.desistiram || {})
    .filter(([u, d]) => d && typeof d.nome === "string" && d.nome && !(partida.jogadores || {})[u]);

  // empate fica na mesma posição (1º, 1º, 3º...)
  const posicao = j => 1 + terminaram.filter(o => o.total > j.total).length;
  const vencedores = terminaram.filter(j => posicao(j) === 1);
  const euSou = j => (j.uid === uid ? { eu: true } : {});

  // o pódio inteiro (com as tabelas de quem enviou) fica guardado na partida do histórico
  const podio = {
    titulo: tituloDoPodio(vencedores.map(v => v.nome)),
    terminaram: terminaram.map(j => ({
      nome: j.nome, total: j.total, posicao: posicao(j), ...euSou(j), ...(typeof j.id === "string" ? { id: j.id } : {}),
      ...(mesaValida(j.corMesa) ? { corMesa: j.corMesa } : {}),
      ...(j.valores && typeof j.valores === "object" ? { valores: j.valores } : {})
    })),
    naoTerminaram: [
      ...naoTerminaram.map(j => ({ nome: j.nome, ...euSou(j), ...(typeof j.id === "string" ? { id: j.id } : {}),
        ...(mesaValida(j.corMesa) ? { corMesa: j.corMesa } : {}), ...(dispensados[j.uid] ? { desistiu: true } : {}) })),
      ...desistentes.map(([u, d]) => ({ nome: d.nome, ...euSou({ uid: u }), ...(typeof d.id === "string" && d.id ? { id: d.id } : {}), desistiu: true }))
    ]
  };

  // tocar no nome abre a tabela daquela pessoa
  desenharPodio(podio, j => () => {
    $("podio").hidden = true;
    abrirTabelaJogador(j.nome, j.valores, j.total, () => {
      mostrarTela("tela-jogo");
      $("podio").hidden = false;
    });
  });

  // guarda na partida do histórico deste jogador como foi a sala
  const eu = terminaram.find(j => j.uid === uid);
  resultadoSala = eu ? {
    codigo: sessao.codigo, total: eu.total, posicao: posicao(eu), meuNome: eu.nome,
    jogadores: jogadores.length, vencedores: vencedores.map(v => v.nome), podio
  } : null;
  registrarResultado();

  atualizarRevanche();
  $("podio").hidden = false;
  // as fichas caem na cor da mesa de quem venceu
  const campeao = terminaram.find(j => posicao(j) === 1);
  confetePodio(campeao && (campeao.uid === uid ? mesaAtual() : mesaDoJogador(campeao.nome, campeao.corMesa)));
}

// ---------- revanche ----------
// Quem toca em "Jogar de novo" cria uma sala nova e marca o código dela no
// próprio jogador da sala antiga. Quem ainda está no pódio vê "Entrar na revanche".

function revancheDeOutro() {
  const uid = auth.currentUser && auth.currentUser.uid;
  const j = jogadoresDe(partida).find(j => j.revanche && j.uid !== uid);
  return j ? { codigo: j.revanche, nome: j.nome } : null;
}

function atualizarRevanche() {
  const convite = partida ? revancheDeOutro() : null;
  const botao = $("podio-revanche");
  if (!botao.disabled) rotular(botao, "repetir", convite ? "Entrar na revanche" : "Jogar de novo");
  const info = $("podio-revanche-info");
  info.textContent = convite ? `${convite.nome} chamou para uma revanche!` : "";
  info.hidden = !convite;
}

// Sai da sala antiga sem mostrar o resultado pessoal (ele já está no histórico).
function sairDoPodio() {
  $("podio").hidden = true;
  pararDeMarcarAberto();
  pararDeEscutar();
  guardarSessao(null);
  partida = null;
  reiniciarVez();
}

// Convida para a sala nova os amigos que jogaram a partida (os outros, as
// regras não deixam). Devolve os nomes de quem foi convidado.
async function convidarTurma(codigo, turma) {
  const amigos = await lerAmigos().catch(() => null);
  if (!amigos) return [];
  const nomes = [];
  const vistos = new Set();
  for (const j of turma) {
    const id = identidadeReal(j.id);
    if (vistos.has(id) || !ehAmigo(id, amigos) || ehBloqueado(id)) continue;
    vistos.add(id);
    try { await gravarConvite(codigo, nomeJogador, id); nomes.push(j.nome); } catch { /* segue com os outros */ }
  }
  return nomes;
}

async function jogarDeNovo() {
  const botao = $("podio-revanche");
  if (botao.disabled) return;
  const convite = revancheDeOutro();
  const antigo = sessao && sessao.codigo;
  const modo = modoDaSala();
  const soDados = soDadosDaSala(partida);
  const uid = auth.currentUser && auth.currentUser.uid;
  // a turma (com nome de usuário): os amigos ganham convite para a revanche
  const turma = partida ? jogadoresDe(partida).filter(j => j.uid !== uid && typeof j.id === "string" && j.id) : [];
  botao.disabled = true;
  botao.textContent = convite ? "Entrando…" : "Criando sala…";
  try {
    await precisaDeConexao(); // (sem internet, o pódio continua aberto)
    // a partida que acabou já está no histórico: começa uma tabela nova
    if (partidaTemValores(state) && !entradaDaPartidaAtual()) salvarPartidaAtual();
    comecarNovaPartida();
    sairDoPodio();
    await garantirUsuario(nomeJogador);
    if (convite) {
      await entrar(convite.codigo, nomeJogador);
      ultimoAviso = Date.now();
      mostrarLegenda(["Revanche!", `Você entrou na sala ${convite.codigo}. Boa sorte!`]);
    } else {
      const codigo = await criar(nomeJogador, modo, soDados);
      // avisa quem ainda está no pódio da sala antiga
      if (antigo && uid) update(ref(db, `partidas/${antigo}/jogadores/${uid}`), { revanche: codigo }).catch(() => {});
      const convidados = await convidarTurma(codigo, turma);
      ultimoAviso = Date.now();
      mostrarLegenda(["Revanche criada!", convidados.length
        ? `${juntarNomes(convidados)} ${convidados.length === 1 ? "recebeu" : "receberam"} convite. Quem ainda está no pódio vê o botão para entrar; para os outros, passe o código ${codigo}.`
        : `Quem ainda está no pódio vê o botão para entrar. Para os outros, passe o código ${codigo} (botão Convidar).`]);
    }
  } catch (e) {
    ultimoAviso = Date.now();
    mostrarLegenda(["Não deu para começar a revanche", mensagemDeErro(e)], "erro");
  } finally {
    botao.disabled = false;
    atualizarBarra();
  }
}

// O pódio pode abrir antes de a partida ir para o histórico (último a terminar):
// por isso o app chama isto de novo depois de salvar.
function registrarResultado() {
  if (resultadoSala) registrarResultadoSala({ ...resultadoSala });
}

function confetePodio(mesa) {
  soltarConfete(80, mesa);
  vibrar([40, 60, 40, 60, 120]);
  tocar(enfeitado ? "podioDeNatal" : "podio");
}

// Fechar o pódio encerra a partida em família neste celular.
function fecharPodio() {
  $("podio").hidden = true;
  pararDeMarcarAberto();
  pararDeEscutar();
  guardarSessao(null);
  partida = null;
  reiniciarVez();
  atualizarBarra();
  aposPodio(); // depois do pódio, o resultado pessoal
}

// ---------- cada um na sua vez ----------
// A vez não fica guardada num lugar só: as regras do banco só deixam cada um
// escrever no próprio jogador. Cada um publica quantas casas já marcou
// ("casas") e todos calculam de quem é a vez (vezDaSala, no app.js). Ao marcar,
// a vez passa depois de 3 s (dá para desfazer antes). O criador pode pular a
// vez de alguém: guarda "pulos" no próprio jogador.

const ESPERA_PASSAR = 3000;
let casasPublicadas = null;   // casas que este celular já publicou na sala
let timerVez = null;
let vezAnterior;              // de quem era a vez no último retrato da sala
let jogadasVistas = null;     // uid -> número da última jogada já avisada
let pulosVistos = null;       // quantas vezes já fui pulado (para avisar)
let avisosPublicados = null;  // inscrição de push já gravada nesta sala ("" = nenhuma)
let perguntouAvisos = false;  // já sugeriu ligar os avisos nesta sala
let timerVisto = null;
let rolagemVista = null;      // { uid, jogada }: a última rolagem de quem está jogando já mostrada

function escolherModo(modo) {
  modoEscolhido = modo === "vez" ? "vez" : "livre";
  try { localStorage.setItem(CHAVE_MODO, modoEscolhido); } catch {}
  document.querySelectorAll("#familia-modo button").forEach(b => {
    b.setAttribute("aria-checked", String(b.dataset.modo === modoEscolhido));
  });
}

function modoDaSala(p = partida) {
  if (!p || !p.jogadores) return "livre";
  const criador = p.jogadores[p.criador];
  if (criador && criador.modo) return criador.modo;
  return jogadoresDe(p).some(j => j.modo === "vez") ? "vez" : "livre";
}

// "Só os dados do app": vem de quem criou a sala (cada um copia ao entrar).
function soDadosDaSala(p = partida) {
  if (!p || !p.jogadores) return false;
  const criador = p.jogadores[p.criador];
  if (criador && typeof criador.soDados === "boolean") return criador.soDados;
  return jogadoresDe(p).some(j => j.soDados === true);
}

// Quem quem criou a sala dispensou (seguiu sem eles).
function dispensadosDe(p) {
  const criador = p && p.jogadores && p.jogadores[p.criador];
  return (criador && criador.dispensados) || {};
}

// Quem pausou e ainda não voltou (com a partida em andamento).
function quemEstaFora(p = partida) {
  if (!p || !p.jogadores || p.iniciada === false || p.revelada || p.encerrada) return [];
  const dispensados = dispensadosDe(p);
  return jogadoresDe(p).filter(j => j.fora === true && !j.terminou && !dispensados[j.uid]);
}
const pausada = () => !!(sessao && partida) && quemEstaFora().length > 0;

function pulosDe(p) {
  const criador = p && p.jogadores && p.jogadores[p.criador];
  return (criador && criador.pulos) || {};
}

const minhaUid = () => auth.currentUser && auth.currentUser.uid;
const comVez = () => !!(sessao && partida && !partida.revelada && !partida.encerrada &&
  partida.jogadores && partida.jogadores[minhaUid()] && modoDaSala() === "vez");
const daVez = (p = partida) => vezDaSala(jogadoresDe(p), pulosDe(p));
const nomeDe = uid => (uid && partida && partida.jogadores[uid] && partida.jogadores[uid].nome) || "";
const esperandoPassar = () => casasPublicadas !== null && casasMarcadas() > casasPublicadas;

function reiniciarVez() {
  clearTimeout(timerVez);
  timerVez = null;
  casasPublicadas = null;
  vezAnterior = undefined;
  rolagemVista = null;
  reacoesVistas = null;
  alternarReacoes(false);
  mensagensVistas = null;
  if (chatAberto) fecharChat();
  jogadasVistas = null;
  pulosVistos = null;
  avisosPublicados = null;
  perguntouAvisos = false;
  clearInterval(timerVisto);
  timerVisto = null;
  clearInterval(timerVezParada);
  timerVezParada = null;
  vezParada = { chave: null, desde: 0 };
  atualizarBarraVez();
}

// O app pergunta antes de deixar mexer na tabela ou nos dados.
const antesDeComecar = () => !!(partida && partida.iniciada === false && !partida.revelada && !partida.encerrada);

function podeJogar() {
  if (antesDeComecar() || pausada()) return false;
  return !comVez() || (daVez() === minhaUid() && !esperandoPassar());
}

function porQueNaoPode() {
  if (antesDeComecar()) {
    return partida.criador === minhaUid()
      ? ["A partida ainda não começou", "Toque em Começar partida quando todos estiverem na sala."]
      : ["A partida ainda não começou", `Espere ${nomeDe(partida.criador)} tocar em Começar.`];
  }
  if (pausada()) {
    const fora = quemEstaFora().map(j => j.nome);
    return ["Partida pausada", `Esperando ${juntarNomes(fora)} ${fora.length > 1 ? "voltarem" : "voltar"}.`];
  }
  if (esperandoPassar()) return ["Você já jogou", "A vez está passando para o próximo. Para trocar, use Desfazer."];
  return ["Não é a sua vez", `Agora é a vez de ${nomeDe(daVez())}. Avisamos quando chegar a sua.`];
}

// Desfazer só antes de a vez passar (depois, a jogada já é dos outros).
function podeDesfazer() {
  return !comVez() || esperandoPassar();
}

// Marcou uma casa na sua vez: espera 3 s e passa a vez.
function acompanharVez() {
  if (!comVez()) {
    clearTimeout(timerVez);
    timerVez = null;
    atualizarBarraVez();
    return;
  }
  const eu = partida.jogadores[minhaUid()];
  if (casasPublicadas === null) casasPublicadas = typeof eu.casas === "number" ? eu.casas : 0;
  guardarToken(); // para passar a vez mesmo se o app for minimizado
  const agora = casasMarcadas();
  if (agora > casasPublicadas) {
    if (!timerVez) timerVez = setTimeout(passarVez, ESPERA_PASSAR);
  } else {
    clearTimeout(timerVez);
    timerVez = null;
    if (agora < casasPublicadas) {
      // a tabela ficou com menos casas (zerada, ou um backup importado): a sala acompanha
      casasPublicadas = agora;
      update(ref(db, `partidas/${sessao.codigo}/jogadores/${minhaUid()}`), { casas: agora }).catch(() => {});
    }
  }
  atualizarBarraVez();
}

// A notificação de quem joga em seguida (o título é "Sua vez no YAM!"): sem o
// que a pessoa de antes marcou.
const TEXTO_DA_VEZ = "Toque para jogar.";

// semAviso: o servidor de avisos já foi chamado (app minimizado), não pede de novo.
function passarVez(semAviso = false) {
  timerVez = null;
  if (!comVez()) return;
  // ainda digitando o número: espera terminar
  const ativo = document.activeElement;
  if (ativo && ativo.tagName === "INPUT" && $("tableBody").contains(ativo)) {
    timerVez = setTimeout(passarVez, 800);
    return;
  }
  const agora = casasMarcadas();
  if (agora <= casasPublicadas) return;
  const anterior = casasPublicadas;
  casasPublicadas = agora;
  const ultima = ultimaJogadaFeita();
  // o aviso do próximo sai junto com a gravação, sem esperar o banco confirmar:
  // vai junto quantas casas eu tenho agora, e o servidor já conta com elas
  if (!semAviso) avisarProximo(TEXTO_DA_VEZ, agora);
  update(ref(db, `partidas/${sessao.codigo}/jogadores/${minhaUid()}`), {
    casas: agora, mesa: null,
    ultima: ultima ? { ...ultima, n: agora, em: serverTimestamp() } : null
  }).catch(() => { casasPublicadas = anterior; acompanharVez(); }); // sem conexão: tenta de novo
  atualizarBarraVez();
}

// Minimizou o app (ou trocou de app) com a jogada marcada: passa a vez na hora.
// Em segundo plano o celular pausa o app e os 3 s não chegariam ao fim. Além da
// gravação normal (que pode não dar tempo), pede ao servidor de avisos que grave
// a vez e avise o próximo, num envio que o celular termina mesmo com o app pausado.
let tokenGuardado = null;

function guardarToken() {
  if (auth.currentUser) auth.currentUser.getIdToken().then(t => { tokenGuardado = t; }).catch(() => {});
}

function passarVezAgora() {
  if (!comVez() || daVez() !== minhaUid()) return;
  // estava digitando: termina a casa (o "sair da casa" confirma o número)
  const ativo = document.activeElement;
  if (ativo && ativo.tagName === "INPUT" && $("tableBody").contains(ativo)) ativo.blur();
  if (!esperandoPassar()) return;
  clearTimeout(timerVez);
  timerVez = null;
  const agora = casasMarcadas();
  const ultima = ultimaJogadaFeita();
  const peloServidor = !!(tokenGuardado && sessao && AVISOS_URL);
  passarVez(peloServidor); // gravação normal (sem pedir aviso de novo se o servidor já vai avisar)
  if (!peloServidor) return;
  try {
    fetch(`${AVISOS_URL}/vez`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({
        codigo: sessao.codigo, token: tokenGuardado, esperar: true,
        gravar: { casas: agora, ultima: ultima ? { key: ultima.key, valor: ultima.valor, n: agora } : null },
        texto: TEXTO_DA_VEZ
      }),
      keepalive: true
    }).catch(() => {});
  } catch { /* sem envio extra: a gravação normal passa a vez ao voltar */ }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") passarVezAgora();
});
window.addEventListener("pagehide", passarVezAgora);

// ---------- avisos com o app fechado ----------

// Pede ao servidor de avisos que chame quem pausou: "voltou" (eu voltei da pausa).
// Ele confere tudo no banco e só
// avisa quem está fora e ligou os avisos.
async function chamarQuemPausou(motivo) {
  if (!AVISOS_URL || !auth.currentUser || !sessao) return;
  try {
    const token = await auth.currentUser.getIdToken();
    await fetch(`${AVISOS_URL}/pausa`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ codigo: sessao.codigo, token, motivo }),
      keepalive: true
    });
  } catch { /* sem aviso desta vez */ }
}

// (Partida pausada no último dia da sala: o servidor de avisos chama quem está
// fora, uma vez por dia; ver avisarPrazos, no worker.)

// Pede ao servidor de avisos que avise quem está na vez agora (ele confere tudo no
// banco). casas: quantas casas eu tenho com a jogada que acabei de fazer (a
// gravação dela pode chegar ao banco depois deste pedido).
async function avisarProximo(texto, casas) {
  if (!AVISOS_URL || !auth.currentUser || !sessao) return;
  const codigo = sessao.codigo;
  try {
    const token = await auth.currentUser.getIdToken(); // (vem da memória; só vai à rede perto de vencer)
    await fetch(`${AVISOS_URL}/vez`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ codigo, token, texto, ...(Number.isInteger(casas) ? { casas } : {}) }),
      keepalive: true
    });
  } catch { /* sem aviso desta vez; o jogo segue */ }
}

// Grava (ou apaga) na sala a inscrição de push deste celular.
async function avisosMudaram() {
  publicarAvisosDoConvite();
  if (!sessao || !partida || !comVez()) return;
  const caminho = `partidas/${sessao.codigo}/jogadores/${minhaUid()}`;
  if (!avisosLigados()) {
    if (avisosPublicados !== "") {
      avisosPublicados = "";
      update(ref(db, caminho), { push: null, visivel: null, vistoEm: null }).catch(() => { avisosPublicados = null; });
    }
    clearInterval(timerVisto);
    timerVisto = null;
    return;
  }
  try {
    const inscricao = await inscricaoPush();
    if (avisosPublicados !== inscricao.endpoint) {
      avisosPublicados = inscricao.endpoint;
      await update(ref(db, caminho), { push: inscricao });
    }
  } catch { avisosPublicados = null; }
  guardarToken();
  marcarVisto();
  if (!timerVisto) timerVisto = setInterval(marcarVisto, 30 * 1000);
}

// ---------- quem está com o app aberto (pontinho verde na bolinha) ----------
// jogadores/<uid>/aberto: true com o app na tela; false ao minimizar, e o
// próprio Firebase grava false se o app fechar ou cair a conexão (onDisconnect).
let abertoGravado = null; // { codigo, aberto } do que já foi gravado

function marcarAberto() {
  if (!sessao || !partida || !auth.currentUser) return;
  const aberto = document.visibilityState === "visible";
  if (abertoGravado && abertoGravado.codigo === sessao.codigo && abertoGravado.aberto === aberto) return;
  const caminho = ref(db, `partidas/${sessao.codigo}/jogadores/${minhaUid()}`);
  abertoGravado = { codigo: sessao.codigo, aberto };
  if (aberto) onDisconnect(caminho).update({ aberto: false }).catch(() => {});
  update(caminho, { aberto }).catch(() => { abertoGravado = null; });
}

function pararDeMarcarAberto() {
  if (!sessao || !auth.currentUser) return;
  abertoGravado = null;
  onDisconnect(ref(db, `partidas/${sessao.codigo}/jogadores/${minhaUid()}`)).cancel().catch(() => {});
}

// Está com o app aberto agora? (eu: sempre)
function estaAberto(j) {
  if (!j) return false;
  if (j.uid === minhaUid()) return true;
  return j.aberto === true && j.fora !== true;
}

// Pontinho verde na bolinha de quem está com o app aberto.
function comPontinho(el, online) {
  el.classList.toggle("online", !!online);
  if (online) el.title = "Com o app aberto agora";
  return el;
}

document.addEventListener("visibilitychange", () => marcarAberto());
window.addEventListener("pageshow", () => marcarAberto());

// "Estou com o app aberto": o servidor não manda notificação para quem está olhando.
// (De 30 em 30 s enquanto o app está na tela; o servidor só confia por 75 s.)
function marcarVisto() {
  if (!sessao || !auth.currentUser || !avisosLigados() || !comVez()) return;
  const visivel = document.visibilityState === "visible";
  const caminho = `partidas/${sessao.codigo}/jogadores/${minhaUid()}`;
  update(ref(db, caminho), { visivel, vistoEm: serverTimestamp() }).catch(() => {});
  // Saindo do app, o celular congela a página logo: a gravação acima pode não
  // sair, e o servidor acharia que você ainda está olhando (e não avisaria a
  // sua vez). Esta vai mesmo com a página congelada (keepalive). É um POST
  // simples, que o navegador não precisa perguntar antes (o PATCH vai no endereço).
  if (!visivel && tokenGuardado) {
    try {
      fetch(`${firebaseConfig.databaseURL}/${caminho}.json?auth=${encodeURIComponent(tokenGuardado)}&x-http-method-override=PATCH`, {
        method: "POST",
        body: JSON.stringify({ visivel: false, vistoEm: { ".sv": "timestamp" } }),
        keepalive: true
      }).catch(() => {});
    } catch { /* sem isso, vale a gravação normal */ }
  }
}

document.addEventListener("visibilitychange", marcarVisto);

// Numa sala com vez, sugere ligar os avisos: no máximo uma vez por semana (a cada sala, a
// caixa voltava para cima da tabela de quem já não quis).
const CHAVE_SUGERIU_AVISOS = "yam-sugeriu-avisos"; // quando sugeriu pela última vez
function sugerirAvisos() {
  if (perguntouAvisos || !comVez()) return;
  perguntouAvisos = true;
  if (avisosLigados()) { avisosMudaram(); return; }
  let permissao = "default";
  try { permissao = Notification.permission; } catch {}
  if (!avisosSuportados() || localStorage.getItem(CHAVE_AVISOS) === "0" || permissao === "denied") return;
  if (Date.now() - lerJson(CHAVE_SUGERIU_AVISOS, 0) < 7 * 24 * 60 * 60 * 1000) return;
  setTimeout(() => {
    if ($("tela-jogo").hidden) return; // (na tela inicial, a caixa ficaria em cima dos botões)
    gravarJson(CHAVE_SUGERIU_AVISOS, Date.now());
    ultimoAviso = Date.now();
    mostrarLegenda(["Quer ser avisado da sua vez?",
      "Chega uma notificação quando for a sua vez, mesmo com o app fechado."], "",
      { texto: "Avisar minha vez", fazer: ligarAvisos });
  }, 1500);
}

// Na sua vez, os dados vão para a sala (os outros veem rolando).
// Ao rolar, vai já o resultado (sorteado no começo): os outros veem a rolagem
// junto com quem rolou, não só depois que os dados param.
// E, com ou sem vez, a sala guarda os dados da vez de cada um (dadosDaVez, com
// as casas marcadas): voltando à sala (de outro aparelho, ou depois de trocar
// de partida), a vez continua com os mesmos dados, sem rolar de novo.
function mesaMudou(valores = mesa.valores) {
  atualizarPulsoDaVez(); // rolou: o botão dos dados para de pulsar
  const uid = minhaUid();
  if (!sessao || !uid || !partida || !partida.jogadores || !partida.jogadores[uid]) return;
  const dados = { valores: [...valores], segurados: [...mesa.segurados], jogada: mesa.jogada };
  const mudar = { dadosDaVez: { ...dados, casas: Number.isInteger(mesa.casas) ? mesa.casas : casasMarcadas() } };
  if (comVez() && daVez() === uid && !esperandoPassar()) mudar.mesa = dados;
  update(ref(db, `partidas/${sessao.codigo}/jogadores/${uid}`), mudar).catch(() => {});
}

async function pularVez(uid, jaConfirmou = false) {
  const nome = nomeDe(uid);
  if (!jaConfirmou && !await confirmar(`Pular a vez de ${nome}?`,
    `A vez passa para o próximo, e ${nome} joga essa vez no final da partida.`, "Pular")) return;
  if (daVez() !== uid) return; // a vez mudou enquanto perguntava
  try {
    const r = await comConexao(() => runTransaction(ref(db, `partidas/${sessao.codigo}/jogadores/${minhaUid()}/pulos/${uid}`), n => (n || 0) + 1));
    marcarHoraDaVez("pulouEm");
    avisarProximo(`${nomeJogador} pulou a vez de ${nome}.`);
    // por alguns segundos dá para desfazer (tocou sem querer), se ninguém jogou ainda
    const pulo = { codigo: sessao.codigo, uid, n: r.snapshot.val(), casas: casasDaSala() };
    ultimoAviso = Date.now();
    mostrarLegenda([`Você pulou a vez de ${nome}`, `${nome} joga essa vez no final da partida.`], "",
      { texto: "Desfazer", fazer: () => desfazerPulo(pulo) });
  } catch (e) { avisar(mensagemDeErro(e), "Não deu para pular"); }
}

// Quantas vezes cada um joga no final: teve a vez pulada, ou chegou atrasado e
// deixou as rodadas perdidas para o final (a "base"), mais que os outros que
// ainda jogam. Quem foi dispensado ou já terminou não conta.
function noFinal(p = partida) {
  const dispensados = dispensadosDe(p);
  const pulos = pulosDe(p);
  const comVezAqui = modoDaSala(p) === "vez"; // (sem vez, ninguém espera ninguém)
  const ativos = jogadoresDe(p).filter(j => !j.terminou && !dispensados[j.uid]);
  if (!ativos.length) return {};
  const inteiro = v => (Number.isInteger(v) && v > 0 ? v : 0);
  const devendo = j => inteiro(pulos[j.uid]) + (comVezAqui ? inteiro(j.base) : 0);
  const menor = Math.min(...ativos.map(devendo));
  const saida = {};
  for (const j of ativos) if (devendo(j) > menor) saida[j.uid] = devendo(j) - menor;
  return saida;
}
// Rodadas que faltam para a partida da sala acabar: as casas vazias de quem
// está mais atrasado (quem já terminou ou foi dispensado não conta; para mim,
// a minha tabela de agora). Fora de sala ou com a partida revelada: null.
function rodadasQueFaltam(p = partida) {
  if (!sessao || !p || p.revelada || p.encerrada) return null;
  const total = LINHAS_JOGO.length * 4;
  const eu = minhaUid();
  const dispensados = dispensadosDe(p);
  const faltas = jogadoresDe(p).filter(j => !j.terminou && !dispensados[j.uid]).map(j => {
    const casas = j.uid === eu ? casasMarcadas() : (typeof j.casas === "number" && Number.isFinite(j.casas) ? j.casas : 0);
    return Math.max(0, total - casas);
  });
  return faltas.length ? Math.max(...faltas) : null;
}
const textoNoFinal = n => `+${n} no final`;

// Quantas casas a sala toda já marcou (mudou: alguém jogou).
const casasDaSala = () => jogadoresDe(partida).reduce((n, j) => n + (j.casas || 0), 0);

async function desfazerPulo(pulo) {
  if (!sessao || sessao.codigo !== pulo.codigo || !partida) return;
  const nome = nomeDe(pulo.uid);
  if (casasDaSala() !== pulo.casas || (pulosDe(partida)[pulo.uid] || 0) !== pulo.n) {
    avisar(`Alguém já jogou depois do pulo. ${nome} joga essa vez no final da partida.`, "Não dá mais para desfazer");
    return;
  }
  try {
    const r = await comConexao(() => runTransaction(ref(db, `partidas/${sessao.codigo}/jogadores/${minhaUid()}/pulos/${pulo.uid}`),
      n => (n === pulo.n ? Math.max(0, n - 1) : undefined)));
    if (!r.committed) { avisar("O pulo mudou enquanto desfazia.", "Não deu para desfazer"); return; }
    marcarHoraDaVez("pulouEm");
    ultimoAviso = Date.now();
    mostrarLegenda(["Pulo desfeito", `A vez voltou para ${nome}.`]);
    avisarProximo(`${nomeJogador} desfez o pulo: a vez voltou para você.`);
  } catch (e) { avisar(mensagemDeErro(e), "Não deu para desfazer"); }
}

// A vez parada: se a vez de alguém fica parada 5 min com essa pessoa fora do app,
// quem criou a sala (o único que pode pular) recebe a pergunta, uma vez por jogada.
const VEZ_PARADA = 5 * 60 * 1000;
let vezParada = { chave: null, desde: 0 };
let sugeriuPular = null;
let timerVezParada = null;

// A vez muda quando alguém joga, quando quem criou começa a partida ou pula/desfaz
// um pulo e quando alguém volta da pausa: cada um grava a hora no próprio
// jogador. A mais recente é desde quando a vez de agora está parada (o servidor
// de avisos usa a mesma conta para avisar quem criou).
function marcarHoraDaVez(campo) {
  if (!sessao || !minhaUid()) return;
  update(ref(db, `partidas/${sessao.codigo}/jogadores/${minhaUid()}`), { [campo]: serverTimestamp() }).catch(() => {});
}
function desdeDaVez(p = partida) {
  let desde = null;
  for (const j of jogadoresDe(p)) {
    for (const t of [j.ultima && j.ultima.em, j.voltouEm, j.pulouEm, j.comecouEm]) {
      if (typeof t === "number" && (desde === null || t > desde)) desde = t;
    }
  }
  return desde;
}

function chaveDaVezParada() {
  if (!comVez() || antesDeComecar() || pausada()) return null;
  const vez = daVez();
  if (!vez) return null;
  const j = partida.jogadores[vez] || {};
  return `${vez}:${j.casas || 0}:${pulosDe(partida)[vez] || 0}`;
}

function vigiarVezParada() {
  const chave = chaveDaVezParada();
  if (chave !== vezParada.chave) {
    // parada desde antes de abrir o app (veio pela notificação, por exemplo): vale a hora do banco
    const noBanco = desdeDaVez();
    vezParada = { chave, desde: Math.min(Date.now(), noBanco || Date.now()) };
  }
  const vigiar = !!chave && partida.criador === minhaUid() && daVez() !== minhaUid();
  if (vigiar && !timerVezParada) {
    timerVezParada = setInterval(sugerirPular, 30 * 1000);
    setTimeout(sugerirPular, 1500); // já parada há tempo: pergunta logo
  }
  if (!vigiar && timerVezParada) { clearInterval(timerVezParada); timerVezParada = null; }
}

async function sugerirPular() {
  if (!sessao || !partida || document.visibilityState === "hidden") return;
  const chave = chaveDaVezParada();
  if (!chave || chave !== vezParada.chave || sugeriuPular === chave) return;
  if (Date.now() - vezParada.desde < VEZ_PARADA) return;
  const vez = daVez();
  if (estaAberto({ ...partida.jogadores[vez], uid: vez })) return; // está no app: só pensando
  if (document.querySelector(".janela:not([hidden]), .fim-de-jogo:not([hidden])")) return; // não por cima de outra
  sugeriuPular = chave;
  const nome = nomeDe(vez);
  if (!await confirmar(`Pular a vez de ${nome}?`,
    `A vez de ${nome} está parada há mais de 5 minutos, com o app fechado. Pulando, a vez passa para o próximo e ${nome} joga essa vez no final da partida.`,
    "Pular")) return;
  if (chaveDaVezParada() !== chave) return; // a pessoa jogou enquanto perguntava
  pularVez(vez, true);
}

// Quantas vezes a minha vez já foi pulada em cada sala, do que este celular viu
// (para avisar quem volta). Guarda as 10 salas mais recentes.
const CHAVE_PULOS_VISTOS = "yam-pulos-vistos";
function pulosVistosGuardados(codigo) {
  try {
    const n = (JSON.parse(localStorage.getItem(CHAVE_PULOS_VISTOS)) || {})[codigo];
    return typeof n === "number" ? n : null;
  } catch { return null; }
}
function guardarPulosVistos(codigo, n) {
  try {
    const todos = JSON.parse(localStorage.getItem(CHAVE_PULOS_VISTOS)) || {};
    if (todos[codigo] === n) return;
    delete todos[codigo];
    todos[codigo] = n; // por último = mais recente
    const salas = Object.keys(todos);
    for (const velha of salas.slice(0, Math.max(0, salas.length - 10))) delete todos[velha];
    localStorage.setItem(CHAVE_PULOS_VISTOS, JSON.stringify(todos));
  } catch { /* sem guardar: só não avisa ao voltar */ }
}

// Alguém entrou, rolou ou marcou: a partida está andando, e a tela de quem espera continua acesa.
// (O sinal de "estou aqui", que cada um manda de tempo em tempo, não conta.)
let jogadasDaSala = "";
function verSeJogaram() {
  const jogadas = jogadoresDe(partida).map(j => [j.uid, j.casas, j.terminou, j.ultima && j.ultima.n, j.mesa && j.mesa.jogada].join()).join(";");
  if (jogadas === jogadasDaSala) return;
  jogadasDaSala = jogadas;
  cuidarDaTelaAcesa();
}

// Avisos: o que quem jogou marcou, "Sua vez!", quem entrou atrasado e a vez pulada.
// (A notificação de quem joga em seguida continua só "Toque para jogar.")
function avisarDaVez() {
  if (!comVez()) return;
  const uid = minhaUid();
  const vez = daVez();

  const vistas = {};
  for (const j of jogadoresDe(partida)) {
    const n = j.ultima ? j.ultima.n : 0;
    vistas[j.uid] = n;
    // chegou agora, atrasado: quando ele joga as rodadas que perdeu
    if (jogadasVistas && !(j.uid in jogadasVistas) && j.uid !== uid && j.atraso && j.atraso.rodadas > 0) {
      const r = j.atraso.rodadas;
      ultimoAviso = Date.now();
      mostrarLegenda([`${j.nome} entrou na partida`, j.atraso.agora
        ? (r === 1 ? "Vai jogar agora a rodada que perdeu. Depois, a vez segue." : `Vai jogar agora as ${r} rodadas que perdeu. Depois, a vez segue.`)
        : (r === 1 ? "Começa na rodada de agora e joga a que perdeu no final." : `Começa na rodada de agora e joga as ${r} que perdeu no final.`)]);
    }
    if (jogadasVistas && j.uid !== uid && j.ultima && j.ultima.key && n > (jogadasVistas[j.uid] || 0)) {
      ultimoAviso = Date.now();
      mostrarLegenda([textoDaJogada(j.nome, j.ultima.key, j.ultima.valor),
        vez === uid ? "Agora é a sua vez!" : `Agora é a vez de ${nomeDe(vez)}.`]);
    }
  }
  jogadasVistas = vistas;

  // vez pulada: com o app aberto, avisa na hora; com ele fechado, ao voltar (o
  // celular guarda quantos pulos já viu em cada sala)
  const meusPulos = pulosDe(partida)[uid] || 0;
  const vistosAntes = pulosVistos !== null ? pulosVistos : pulosVistosGuardados(sessao.codigo);
  if (vistosAntes !== null && meusPulos > vistosAntes) {
    const n = meusPulos - vistosAntes;
    const vezes = n === 1 ? "a sua vez" : `a sua vez ${n} vezes`;
    const noFinal = n === 1 ? "Você joga essa vez no final da partida." : "Você joga essas vezes no final da partida.";
    ultimoAviso = Date.now();
    mostrarLegenda(pulosVistos !== null
      ? ["Sua vez foi pulada", `${nomeDe(partida.criador)} passou ${vezes}. ${noFinal}`]
      : ["Sua vez foi pulada", `Enquanto você estava fora, ${nomeDe(partida.criador)} passou ${vezes}. ${noFinal}`]);
  }
  pulosVistos = meusPulos;
  guardarPulosVistos(sessao.codigo, meusPulos);

  if (pausada()) return; // pausada: ninguém joga (o aviso vem quando todos voltarem)
  if (vez === uid && vezAnterior !== uid && !esperandoPassar()) {
    // a vez acabou de chegar: aviso grande (ao abrir o app, só o som)
    if (vezAnterior !== undefined) chamarSuaVez();
    else { vibrar([60, 50, 60]); tocar("suaVez"); }
    if (vezAnterior !== undefined && Date.now() - ultimoAviso > 800) {
      ultimoAviso = Date.now();
      mostrarLegenda(["Sua vez!", "Role os dados ou marque na tabela."]);
    }
  }
  vezAnterior = vez;
}

// Faixa acima da tabela: de quem é a vez, os dados dela e a última jogada.
function atualizarBarraVez() {
  atualizarBotaoDesfazer(); // o Desfazer depende de a vez ter passado ou não
  const barra = $("barra-vez");
  if (!barra) return;
  if (!comVez()) { barra.hidden = true; alternarReacoes(false); return; }
  barra.hidden = false;
  $("vez-reagir").hidden = jogadoresDe(partida).length < 2; // reagir: só com mais alguém na sala
  const uid = minhaUid();
  const vez = daVez();
  const curto = nome => nomeCurto(nome, jogadoresDe(partida).map(j => j.nome || ""));
  const quem = $("vez-quem"), dados = $("vez-dados"), acao = $("vez-acao");
  const passando = esperandoPassar();
  barra.classList.toggle("minha", vez === uid && !passando);
  dados.innerHTML = "";
  acao.hidden = true;
  vigiarVezParada();
  $("vez-avatar").replaceChildren(); // passando a vez: sem bolinha
  atualizarPulsoDaVez();

  if (passando) {
    // quem vem depois de mim
    const simulado = jogadoresDe(partida).map(j => (j.uid === uid ? { ...j, casas: casasMarcadas() } : j));
    quem.textContent = `Passando a vez para ${curto(nomeDe(vezDaSala(simulado, pulosDe(partida)))) || "o próximo"}…`;
    acao.hidden = false;
    rotular(acao, "desfazer", "Desfazer");
    acao.onclick = () => desfazer();
  } else if (vez === uid) {
    quem.textContent = "Sua vez!";
    $("vez-avatar").replaceChildren(avatar(nomeDe(uid), mesaAtual(), "avatar", "eu"));
    rolagemVista = { uid: vez, jogada: 0 };
  } else {
    const j = partida.jogadores[vez];
    const nomeDaVez = elemento("span", "vez-nome");
    nomeDaVez.append(elemento("span", "vez-de", "Vez de "), curto(nomeDe(vez)));
    quem.replaceChildren(nomeDaVez);
    const extraDaVez = noFinal()[vez];
    if (extraDaVez && jogadoresDe(partida).filter(o => !o.terminou && !dispensadosDe(partida)[o.uid]).length === 1) {
      nomeDaVez.append(" · a vez que foi pulada"); // os outros já terminaram: é a vez que ficou para o final
    }
    if (j && j.mesa && j.mesa.jogada > 0 && Array.isArray(j.mesa.valores)) {
      quem.append(elemento("span", "vez-jogada", ` · ${j.mesa.jogada}ª jogada`)); // (se faltar espaço, corta o nome, não isto)
      const segurados = j.mesa.segurados || [];
      dados.innerHTML = j.mesa.valores.map((f, i) => dadoMini(f, !!segurados[i])).join("");
      pintarDadosDoOutro(dados, j.corDados); // na cor de dados que a pessoa escolheu
      dados.setAttribute("aria-label", `Dados de ${j.nome}: ${j.mesa.valores.join(", ")} (${j.mesa.jogada}ª jogada)`);
      // rolou agora (não é só alguém segurando um dado, nem o app abrindo): som e animação
      const rolouAgora = rolagemVista !== null &&
        (rolagemVista.uid !== vez || j.mesa.jogada > rolagemVista.jogada);
      rolagemVista = { uid: vez, jogada: j.mesa.jogada };
      if (rolouAgora) animarRolagemDoOutro(dados, j.mesa);
    } else {
      rolagemVista = { uid: vez, jogada: 0 };
    }
    $("vez-avatar").replaceChildren(comPontinho(avatar(nomeDe(vez), j && j.corMesa, "avatar", j && j.id), estaAberto(j && { ...j, uid: vez })));
    if (partida.criador === uid) {
      acao.hidden = false;
      acao.textContent = "Pular";
      acao.onclick = () => pularVez(vez);
    }
  }

  // a jogada mais recente da sala
  const ultima = jogadoresDe(partida).filter(j => j.ultima && j.ultima.key)
    .sort((a, b) => (b.ultima.em || 0) - (a.ultima.em || 0))[0];
  $("vez-ultima").textContent = ultima
    ? textoDaJogada(ultima.uid === uid ? "Você" : curto(ultima.nome), ultima.ultima.key, ultima.ultima.valor, true)
    : (vez === uid ? "Você começa." : "Ninguém jogou ainda.");
}

// Os dados de quem está jogando rolam aqui também: mesmo som da sua rolagem, e
// os dados que não estavam segurados pulam, giram e trocam de face até parar no
// resultado. Com o app em segundo plano, nada (ninguém está vendo).
function animarRolagemDoOutro(caixa, mesaDoOutro) {
  if (document.visibilityState === "hidden") return;
  tocar("rolar");
  const segurados = mesaDoOutro.segurados || [];
  const rolaram = [...caixa.children].map((svg, i) => ({ svg, final: mesaDoOutro.valores[i] }))
    .filter((_, i) => !segurados[i]);
  // com "menos animação" no sistema (comum no Windows), o CSS tira o pulo e o
  // giro, mas as faces continuam trocando, como nos seus próprios dados
  rolaram.forEach(({ svg }) => {
    svg.style.setProperty("--giro", `${(Math.random() < 0.5 ? -1 : 1) * (Math.random() < 0.5 ? 360 : 720)}deg`);
    svg.style.animationDelay = `${Math.floor(Math.random() * 40)}ms`;
    svg.classList.add("rolando");
  });
  let passos = 0;
  const timer = setInterval(() => {
    const acabou = ++passos >= 8;
    rolaram.forEach(({ svg, final }) => {
      if (!svg.isConnected) return; // a barra foi redesenhada: já está com o resultado
      trocarFaceMini(svg, acabou ? final : 1 + Math.floor(Math.random() * 6));
      if (acabou) { svg.classList.remove("rolando"); svg.classList.add("assentou"); }
    });
    if (acabou) clearInterval(timer);
  }, 60);
}

// ---------- lembrete da vez ----------
// Na sala "cada um na sua vez": se é a sua vez e você passa 30 s sem jogar
// (sem rolar, segurar dado nem marcar), o app lembra com som, vibração, aviso
// e a barra da vez piscando. Repete a cada 30 s. Com o app fechado, não.

const LEMBRAR_A_CADA = 30000;
let paradoDesde = 0;
let jeitoDaVez = "";

// Enquanto é a sua vez e você ainda não rolou, o botão dos dados fica pulsando.
function atualizarPulsoDaVez() {
  const minha = !!(sessao && partida && comVez() && !antesDeComecar() && !pausada() && !partida.revelada &&
    !partida.encerrada && daVez() === minhaUid() && !esperandoPassar());
  const botao = document.querySelector(".botao-dados");
  if (botao) botao.classList.toggle("sua-vez", minha && mesa.jogada === 0);
}

function conferirLembrete() {
  atualizarPulsoDaVez();
  try { atualizarBolinhaDoIcone(); } catch {}
  const minhaVezAgora = !!(sessao && partida && comVez() && !antesDeComecar() && !pausada() && !partida.revelada &&
    !partida.encerrada && daVez() === minhaUid() && !esperandoPassar());
  if (!minhaVezAgora) { paradoDesde = 0; return; }
  // qualquer jogada (rolar, segurar, marcar) recomeça a contagem
  const jeito = `${mesa.jogada}|${mesa.segurados.join()}|${casasMarcadas()}`;
  if (!paradoDesde || jeito !== jeitoDaVez) { paradoDesde = Date.now(); jeitoDaVez = jeito; return; }
  if (document.visibilityState === "hidden" || Date.now() - paradoDesde < LEMBRAR_A_CADA) return;
  paradoDesde = Date.now();
  ultimoAviso = Date.now();
  mostrarLegenda(["Ainda é a sua vez!", "Os outros estão esperando você jogar."]);
  chamarSuaVez("Ainda é a sua vez!", "Os outros estão esperando");
  const barra = $("barra-vez");
  barra.classList.remove("chamando");
  void barra.offsetWidth; // recomeça a animação
  barra.classList.add("chamando");
}
setInterval(conferirLembrete, 5000);

// ---------- reações ----------
// Na barra da vez, um toque manda uma reação (👏 😂 …) e ela sobe na tela de
// todos da sala, com o nome de quem mandou. Vai no próprio jogador
// (jogadores/<uid>/reacao), que cada um já pode gravar: não precisa de regra nova.

const REACOES = ["👏", "😂", "😡", "😭", "💩", "😮", "🎉", "🎅"]; // 🎅: o botão só aparece no Natal
// Quem está numa versão diferente do app pode mandar um emoji que não está na
// lista daqui: mostra assim mesmo (qualquer emoji curto), só sem som próprio.
const ehEmoji = e => typeof e === "string" && e.length <= 8 && /\p{Extended_Pictographic}/u.test(e);
// cada emoji tem um som e um jeito de se mexer (style.css: .reacao-<nome>)
const JEITO_DA_REACAO = { "👏": "palmas", "😂": "risada", "😡": "bravo", "😭": "chorando", "💩": "coco", "😮": "surpreso", "🎉": "festa", "🎅": "natal" };
let reacoesVistas = null;     // uid -> id da última reação já mostrada (null: ainda não olhou a sala)
let ultimaReacaoEnviada = 0;

function alternarReacoes(abrir) {
  const caixa = $("vez-reacoes"), botao = $("vez-reagir");
  if (!caixa || !botao) return;
  const aberta = typeof abrir === "boolean" ? abrir : caixa.hidden;
  caixa.hidden = !aberta;
  botao.setAttribute("aria-expanded", String(aberta));
}

function reagir(emoji) {
  if (!sessao || !partida || !REACOES.includes(emoji)) return;
  // a fileira continua aberta: só fecha no botão das reações (dá para mandar várias)
  const agora = Date.now();
  if (agora - ultimaReacaoEnviada < 700) return; // sem metralhadora de reações
  ultimaReacaoEnviada = agora;
  const id = agora.toString(36) + Math.random().toString(36).slice(2, 6);
  mostrarReacao(emoji, "Você", minhaUid());
  update(ref(db, `partidas/${sessao.codigo}/jogadores/${minhaUid()}`), {
    reacao: { e: emoji, id, em: serverTimestamp() }
  }).catch(() => {});
  gravarMensagem({ e: emoji }); // a reação também fica no chat
}

// ---------- chat da sala ----------
// Cada um guarda as próprias mensagens no seu jogador
// (jogadores/<uid>/mensagens/<id> = { t: texto } ou { e: emoji }, com a hora);
// o app junta as de todos em ordem. Não precisa de regra nova: cada um já
// grava no próprio jogador. A sala (e o chat) some depois de 3 dias.

let chatAberto = false;
let mensagensVistas = null; // mensagens já vistas neste aparelho (null: ainda não olhou a sala)
let ultimaMensagemEnviada = 0;

function mensagensDaSala() {
  const lista = [];
  for (const j of jogadoresDe(partida)) {
    if (j.uid !== minhaUid() && typeof j.id === "string" && ehBloqueado(j.id)) continue; // bloqueado: as mensagens somem
    for (const [id, m] of Object.entries(j.mensagens || {})) {
      if (!m || (typeof m.t !== "string" && typeof m.e !== "string")) continue;
      lista.push({ chave: `${j.uid}/${id}`, uid: j.uid, nome: j.nome || "Alguém", id: typeof j.id === "string" ? j.id : null,
        texto: typeof m.t === "string" ? m.t.slice(0, 200) : null,
        emoji: ehEmoji(m.e) ? m.e : null,
        em: typeof m.em === "number" ? m.em : Date.now() });
    }
  }
  return lista.filter(m => m.texto || m.emoji).sort((a, b) => a.em - b.em || a.chave.localeCompare(b.chave));
}

const chaveChatVisto = () => `yam-chat-visto-${sessao ? sessao.codigo : ""}`;

function naoLidas() {
  const visto = Number(localStorage.getItem(chaveChatVisto()) || 0);
  return mensagensDaSala().filter(m => m.uid !== minhaUid() && m.em > visto).length;
}

function marcarLidas() {
  const ms = mensagensDaSala();
  try { localStorage.setItem(chaveChatVisto(), String(ms.length ? ms[ms.length - 1].em : Date.now())); } catch {}
  try { atualizarBolinhaDoIcone(); } catch {}
}

function abrirChat() {
  if (!sessao) return;
  chatAberto = true;
  $("janela-chat").hidden = false;
  desenharChat(true);
  marcarLidas();
  atualizarBarra();
  atualizarEsperaDaSala();
  if (matchMedia("(pointer: fine)").matches) $("chat-texto").focus(); // no celular, o teclado só sobe quando a pessoa toca
}

function fecharChat() {
  chatAberto = false;
  $("janela-chat").hidden = true;
  $("chat-texto").blur();
}

// "14:05" (ou "22/12 14:05", se não é de hoje)
function horaDaMensagem(em) {
  const d = new Date(em);
  const hora = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return diaDe(d) === diaDe(new Date()) ? hora : `${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} ${hora}`;
}

function desenharChat(paraOFim = false) {
  const lista = $("chat-lista");
  const noFim = lista.scrollHeight - lista.scrollTop - lista.clientHeight < 60;
  const ms = mensagensDaSala().slice(-150);
  if (!ms.length) {
    const vazio = elemento("li", "chat-vazio");
    vazio.innerHTML = document.querySelector(".logo-dado").outerHTML;
    vazio.append(elemento("span", "chat-balao", "Nenhuma mensagem ainda. Diga oi!"));
    lista.replaceChildren(vazio);
    return;
  }
  // só refaz as linhas que mudaram: assim o toque numa mensagem não se perde
  // quando chega outra
  const linhas = [...lista.children];
  ms.forEach((m, i) => {
    const jogador = partida && partida.jogadores && partida.jogadores[m.uid];
    const linha = {
      m, cor: m.uid === minhaUid() ? mesaAtual() : (jogador && jogador.corMesa) || null,
      primeira: !ms[i - 1] || ms[i - 1].uid !== m.uid, // em mensagens seguidas da mesma pessoa, o nome vai só na primeira…
      ultima: !ms[i + 1] || ms[i + 1].uid !== m.uid, //   …e a bolinha, só na última
      hora: horaDaMensagem(m.em)
    };
    const jeito = JSON.stringify(linha);
    if (linhas[i] && linhas[i].dataset.jeito === jeito) return;
    const li = linhaDoChat(linha);
    li.dataset.jeito = jeito;
    if (linhas[i]) linhas[i].replaceWith(li);
    else lista.appendChild(li);
  });
  linhas.slice(ms.length).forEach(li => li.remove());
  if (paraOFim || noFim) lista.scrollTop = lista.scrollHeight;
}

// Uma mensagem: a bolinha (foto ou inicial) ao lado do balão, com o nome em cima
// (nas dos outros) e a hora. Tocar na mensagem de alguém abre o perfil da pessoa.
function linhaDoChat({ m, cor, primeira, ultima, hora }) {
  const minha = m.uid === minhaUid();
  const texto = m.emoji || m.texto;
  const li = elemento("li", `chat-msg${minha ? " eu" : ""}${m.emoji ? " so-emoji" : ""}`);
  li.setAttribute("aria-label", `${minha ? "Você" : m.nome}, ${hora}: ${texto}`);
  const bolinha = avatar(m.nome || "?", cor, "avatar", minha ? "eu" : m.id);
  if (!ultima) bolinha.classList.add("repetida");
  const balao = elemento("span", "chat-balao");
  if (!minha && primeira) balao.append(elemento("strong", "chat-nome", m.nome));
  balao.append(elemento("span", "chat-texto", texto), elemento("small", "chat-hora", hora));
  li.append(bolinha, balao);
  if (!minha && m.id) {
    li.classList.add("tocavel");
    li.title = `Ver o perfil de ${m.nome}`;
    li.onclick = () => abrirPerfil(m.id, m.nome, { sala: sessao && sessao.codigo, uid: m.uid });
  }
  return li;
}

function gravarMensagem(m) {
  if (!sessao) return;
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  update(ref(db, `partidas/${sessao.codigo}/jogadores/${minhaUid()}/mensagens/${id}`), { ...m, em: serverTimestamp() })
    .catch(() => {});
}

function enviarMensagem() {
  const campo = $("chat-texto");
  const texto = campo.value.trim().replace(/\s+/g, " ").slice(0, 200);
  if (!texto || !sessao || Date.now() - ultimaMensagemEnviada < 500) return;
  ultimaMensagemEnviada = Date.now();
  campo.value = "";
  gravarMensagem({ t: texto });
  mostrarMensagemNaTela(texto, "Você", minhaUid()); // quem mandou também vê subir
}

// A cada retrato da sala: chat aberto, redesenha; fechado, avisa a mensagem nova
// (as reações já sobem na tela, não precisam de aviso).
function verMensagens() {
  if (!partida) return;
  const ms = mensagensDaSala();
  if (mensagensVistas === null) {
    mensagensVistas = new Set(ms.map(m => m.chave));
  } else {
    const novas = ms.filter(m => !mensagensVistas.has(m.chave));
    novas.forEach(m => mensagensVistas.add(m.chave));
    const deOutros = novas.filter(m => m.uid !== minhaUid() && m.texto);
    if (deOutros.length && !chatAberto && document.visibilityState !== "hidden") {
      deOutros.slice(-3).forEach(m => mostrarMensagemNaTela(m.texto, m.nome, m.uid));
    }
  }
  if (chatAberto) { desenharChat(); marcarLidas(); }
}

// A cada retrato da sala: mostra as reações novas dos outros. No primeiro
// retrato (entrou na sala, abriu o app) só anota as que já estavam lá.
function verReacoes() {
  if (!partida || !partida.jogadores) return;
  precarregarSons(); // os sons gravados das reações (só carrega na primeira vez)
  const eu = minhaUid();
  const primeira = reacoesVistas === null;
  if (primeira) reacoesVistas = {};
  for (const [uid, j] of Object.entries(partida.jogadores)) {
    const r = j && j.reacao;
    if (!r || !r.id || uid === eu || reacoesVistas[uid] === r.id) continue;
    reacoesVistas[uid] = r.id;
    const recente = typeof r.em !== "number" || Math.abs(Date.now() - r.em) < 60000;
    if (!primeira && recente && ehEmoji(r.e) && document.visibilityState !== "hidden") {
      mostrarReacao(r.e, j.nome || "Alguém", uid);
    }
  }
}

// A bolinha (foto ou inicial) de quem mandou uma reação ou mensagem que sobe na tela.
function bolinhaDeQuemMandou(nome, uid) {
  const minha = !!uid && uid === minhaUid();
  const j = uid && partida && partida.jogadores && partida.jogadores[uid];
  const nomeDaBolinha = minha ? ((lerUsuario() || {}).nome || nomeJogador || nome) : nome;
  return avatar(nomeDaBolinha, minha ? mesaAtual() : j && j.corMesa, "avatar", minha ? "eu" : j && j.id);
}

function mostrarReacao(emoji, nome, uid = null) {
  const area = $("reacoes-voando");
  if (!area) return;
  const el = document.createElement("div");
  el.className = "reacao";
  el.style.setProperty("--x", `${Math.round((Math.random() - 0.5) * 140)}px`);
  el.style.setProperty("--deriva", `${Math.round((Math.random() - 0.5) * 60)}px`);
  // o mesmo emoji do botão (o do celular), com animação própria e som próprio
  const jeito = JEITO_DA_REACAO[emoji] || "";
  const simbolo = document.createElement("span");
  simbolo.className = `reacao-emoji${jeito ? ` reacao-${jeito}` : ""}`;
  simbolo.textContent = emoji;
  // embaixo do emoji, a bolinha de quem reagiu (no lugar do nome)
  el.setAttribute("aria-label", `${nome}: ${emoji}`);
  el.append(simbolo, bolinhaDeQuemMandou(nome, uid));
  area.appendChild(el);
  setTimeout(() => el.remove(), 2800);
  tocar(jeito === "festa" ? "festaReacao" : jeito === "natal" ? "hohoho" : jeito || "reacao");
  // 🎉 (e o 🎅): chove confete enquanto continuarem mandando
  if ((jeito === "festa" || jeito === "natal") && !menosMovimento()) chuvaDeConfete();
}

// Mensagem do chat subindo na tela, como as reações (com o chat fechado), num
// balão e com a bolinha de quem mandou (foto ou inicial) do lado. Sobem em fila:
// a próxima só sai quando a de cima já deu lugar, para uma não cobrir a outra.
const SUBIDA_POR_SEGUNDO = 50; // px (todas na mesma velocidade)
const FILA_DE_MENSAGENS = 8000; // ms: com mais espera que isso, a mensagem fica só no chat
let proximaMensagemEm = 0;

function mostrarMensagemNaTela(texto, nome, uid = null) {
  const area = $("reacoes-voando");
  const espera = Math.max(0, proximaMensagemEm - Date.now());
  if (!area || espera > FILA_DE_MENSAGENS) return;
  const el = elemento("div", "reacao reacao-mensagem");
  const linha = elemento("span", "reacao-linha"), balao = elemento("span", "reacao-balao");
  balao.append(elemento("span", "reacao-texto", texto.length > 120 ? `${texto.slice(0, 117)}…` : texto));
  linha.append(bolinhaDeQuemMandou(nome, uid), balao);
  el.setAttribute("aria-label", `${nome}: ${texto}`);
  el.append(linha);
  area.appendChild(el);
  // quanto mais texto, mais tempo na tela
  const dura = 3400 + Math.min(texto.length, 120) * 25;
  const parada = menosMovimento(); // (não sobe: a próxima espera esta sumir)
  proximaMensagemEm = Date.now() + espera + (parada ? dura : (1000 * ((el.offsetHeight || 40) + 10)) / SUBIDA_POR_SEGUNDO);
  const folga = Math.max(0, (area.clientWidth - el.offsetWidth) / 2 - 8) || 0; // (sem sair pelos lados)
  const lado = Math.round((Math.random() - 0.5) * 2 * Math.min(30, folga));
  el.style.setProperty("--x", `${lado}px`);
  el.style.setProperty("--deriva", `${-lado}px`);
  el.style.setProperty("--sobe", `${-Math.round((SUBIDA_POR_SEGUNDO * dura) / 1000)}px`);
  el.style.animationDuration = `${dura}ms`;
  el.style.animationDelay = `${espera}ms`;
  setTimeout(() => tocar("reacao"), espera);
  setTimeout(() => el.remove(), espera + dura + 100);
}

// ---------- ligação com o resto do app ----------

// ---------- foto de perfil ----------
// fotos/<identidade> = { chave, img, em }: todos leem; só o dono do nome grava.
// Vale a mais recente entre os aparelhos com o mesmo nome (img "" = tirou a foto).
async function sincronizarFoto(u) {
  if (!u || !u.id) return;
  await usuario();
  const aqui = minhaFotoGuardada();
  const la = (await comLimite(lerDoBanco(`fotos/${u.id}`))).val();
  const emLa = Number(la && la.em) || 0;
  if (la && emLa > aqui.em && typeof la.img === "string") aplicarMinhaFotoDaNuvem(la.img, emLa);
  else if (aqui.em > emLa) await comLimite(set(ref(db, `fotos/${u.id}`), { chave: u.chave, img: aqui.img, em: aqui.em }));
}

function fotoMudou() {
  const u = lerUsuario();
  if (u) sincronizarFoto(u).catch(() => {});
}

// As fotos de todo mundo, ao vivo: quem troca a foto aparece na hora para os outros.
let escutandoFotos = false;
function escutarFotos() {
  if (escutandoFotos) return;
  escutandoFotos = true;
  onValue(ref(db, "fotos"), snap => guardarFotos(snap.val()), () => { escutandoFotos = false; });
}

// Trocou a cor da mesa ou dos dados: quem está na sala já vê a bolinha, a ficha
// e os dadinhos na cor nova.
function corDaMesaMudou() {
  const uid = minhaUid();
  if (!sessao || !uid || !partida || !partida.jogadores || !partida.jogadores[uid]) return;
  const eu = partida.jogadores[uid];
  if (eu.corMesa === mesaAtual() && eu.corDados === dadosAtuais()) return;
  update(ref(db, `partidas/${sessao.codigo}/jogadores/${uid}`), { corMesa: mesaAtual(), corDados: dadosAtuais() }).catch(() => {});
}

// Com quem é a partida desta sala (menos eu), na ordem em que entraram: vai junto
// da tabela para o histórico quando ela fica em pausa.
function nomesDaSala(codigo) {
  if (!sessao || sessao.codigo !== codigo || !partida) return null;
  return nomesSemMim(jogadoresDe(partida));
}

const nomesSemMim = jogadores => {
  const eu = minhaUid();
  const minhaChave = nomeJogador ? chaveDoNome(nomeJogador) : null;
  return jogadores.filter(j => j.uid !== eu && !(minhaChave && j.chave === minhaChave))
    .sort((a, b) => (a.entrouEm || 0) - (b.entrouEm || 0)).map(j => j.nome);
};

// O mesmo, lendo a sala no banco (para as partidas em pausa de antes de o app
// anotar os nomes). Sala que já fechou: lista vazia.
async function lerNomesDaSala(codigo) {
  if (!/^\d{5}$/.test(String(codigo))) return [];
  await usuario();
  const snap = await comLimite(lerDoBanco(`partidas/${codigo}/jogadores`));
  return nomesSemMim(jogadoresDe({ jogadores: snap.val() || {} }));
}

// ---------- desafio com os mesmos dados ----------
// Um joga quando puder, o outro depois: as rolagens saem da mesma semente
// (faceDoDesafio, no app.js), então quem segura os mesmos dados vê as mesmas
// faces. desafios/<codigo> = { de, nome, semente, em, para: { <id>: true },
// resultados: { <id>: { nome, total, em, desistiu?, valores? } } }; quem foi desafiado
// recebe desafiosRecebidos/<id>/<codigo> = { deId, nome, em }.
// Neste aparelho: yam-desafios = { <codigo>: { semente, deId, nomeDe, contra: [{ id, nome }], meu, em,
//   jogado?, resultado?: { total, desistiu, valores? }, enviado? } }.
// A partida de cada um fica no histórico (com desafio: { codigo, contra }) e
// ganha lá o pódio quando chegam os resultados (ver "desafios no histórico").
const CHAVE_DESAFIOS = "yam-desafios";
const CHAVE_DESAFIOS_VISTOS = "yam-desafios-vistos";
const PRAZO_DESAFIO = 30 * 24 * 60 * 60 * 1000;
let desafiosRecebidosAgora = {};
let pararDesafios = null;
let desafioNaTela = false;
const resultadosDosDesafios = {}; // codigo -> { <id>: resultado } (lido do banco)

const meusDesafios = () => lerJsonCedo(CHAVE_DESAFIOS);
function guardarDesafio(codigo, dados) {
  const todos = meusDesafios();
  todos[codigo] = { ...(todos[codigo] || {}), ...dados };
  try { localStorage.setItem(CHAVE_DESAFIOS, JSON.stringify(todos)); } catch {}
  return todos[codigo];
}
function esquecerDesafio(codigo) {
  const todos = meusDesafios();
  delete todos[codigo];
  try { localStorage.setItem(CHAVE_DESAFIOS, JSON.stringify(todos)); } catch {}
}

function novoCodigoDeDesafio() {
  const letras = "abcdefghijkmnpqrstuvwxyz23456789"; // 32: cada byte cai certinho
  return [...crypto.getRandomValues(new Uint8Array(8))].map(b => letras[b % 32]).join("");
}

// Desafia amigos: grava o desafio e começa a partida (os dados vêm da semente).
async function criarDesafio(pessoas) {
  pessoas = (pessoas || []).filter(p => p && p.id);
  if (!pessoas.length) throw new Error("Escolha quem desafiar.");
  const u = await prepararAmizade();
  if (!await prepararParaDesafio()) return null; // (a partida de agora vai para o histórico)
  await precisaDeConexao(); // (caiu durante a pergunta: nem manda, senão o desafio chegaria sozinho depois)
  const semente = crypto.getRandomValues(new Uint32Array(1))[0];
  const codigo = novoCodigoDeDesafio();
  const desafio = { de: u.id, nome: u.nome, semente, em: serverTimestamp(),
    para: Object.fromEntries(pessoas.map(p => [identidadeReal(p.id), true])) };
  const recebidos = {};
  for (const p of pessoas) recebidos[`desafiosRecebidos/${identidadeReal(p.id)}/${codigo}`] = { deId: u.id, nome: u.nome, em: serverTimestamp() };
  // dados: 2 = os números dependem do que cada um segura (ver faceDoDesafioSegurando);
  // comecou: quem já começou (não dá para começar de novo em outro aparelho)
  let dados = 2;
  try {
    await comLimite(update(ref(db), { [`desafios/${codigo}`]: { ...desafio, dados, comecou: { [u.id]: serverTimestamp() } }, ...recebidos }));
  } catch (e) {
    if (!ehRecusa(e)) throw e;
    dados = undefined; // o banco ainda não aceita os campos novos: do jeito de antes
    await comLimite(update(ref(db), { [`desafios/${codigo}`]: desafio, ...recebidos }));
  }
  avisarDesafio(codigo);
  const contra = pessoas.map(p => ({ id: identidadeReal(p.id), nome: p.nome || "" }));
  guardarDesafio(codigo, { semente, deId: u.id, nomeDe: u.nome, contra, meu: true, em: Date.now() });
  iniciarDesafio({ codigo, semente, contra: contra.map(p => p.nome), dados });
  return codigo;
}

const ehRecusa = e => !!(e && /permission/i.test(String(e.code || e.message)));

// Marca no banco que esta pessoa começou o desafio. Se já tinha começado (em
// outro aparelho), não deixa começar de novo: daria para ver os dados num e
// jogar no outro sabendo o que vem.
// Com a internet lenta, a marca pode passar do limite e chegar depois: a próxima
// tentativa espera por ela mesma, em vez de achar que foi outro aparelho.
const marcasDeComeco = new Map(); // codigo -> a marca que este aparelho mandou
async function marcarQueComecou(codigo, id) {
  if (!marcasDeComeco.has(codigo)) {
    await precisaDeConexao(); // (sem internet, nem manda)
    guardarDesafio(codigo, { comecando: true });
    const marca = set(ref(db, `desafios/${codigo}/comecou/${id}`), serverTimestamp());
    marcasDeComeco.set(codigo, marca);
    marca.catch(() => { marcasDeComeco.delete(codigo); guardarDesafio(codigo, { comecando: false }); });
  }
  try {
    await comLimite(marcasDeComeco.get(codigo));
  } catch (e) {
    if (!ehRecusa(e)) throw e;
    // recusou: ou já começou, ou o banco ainda não conhece a marca (aí segue)
    if ((await comLimite(lerDoBanco(`desafios/${codigo}/comecou/${id}`))).exists()) throw new Error(JA_COMECOU);
  }
}
const JA_COMECOU = "Você já começou esse desafio em outro aparelho. Não dá para começar de novo.";

// Pede ao servidor de avisos a notificação do desafio (ele confere no banco).
async function avisarDesafio(codigo) {
  if (!AVISOS_URL || !auth.currentUser) return;
  try {
    const token = await auth.currentUser.getIdToken();
    await fetch(`${AVISOS_URL}/desafio`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ token, codigo }),
      keepalive: true
    });
  } catch { /* sem o aviso, a pessoa vê o desafio ao abrir o app */ }
}

// Aceita um desafio que chegou: confere que ainda não jogou e começa.
// Começando o mesmo desafio duas vezes neste aparelho ao mesmo tempo (dois
// toques, ou a pergunta e a lista): a segunda espera a primeira, em vez de
// achar que ele foi começado em outro aparelho.
const desafiosComecando = new Map();
function jogarDesafio(codigo) {
  if (!desafiosComecando.has(codigo)) {
    desafiosComecando.set(codigo, comecarDesafioRecebido(codigo).finally(() => desafiosComecando.delete(codigo)));
  }
  return desafiosComecando.get(codigo);
}

async function comecarDesafioRecebido(codigo) {
  const u = await prepararAmizade();
  const d = (await comLimite(lerDoBanco(`desafios/${codigo}`))).val();
  if (!d || typeof d.semente !== "number") {
    await remove(ref(db, `desafiosRecebidos/${u.id}/${codigo}`)).catch(() => {});
    throw new Error("Esse desafio não existe mais.");
  }
  const local = meusDesafios()[codigo];
  // começou neste aparelho e ele está na tabela: só volta para ela
  const naTabela = desafioDaTabela();
  if (naTabela && naTabela.codigo === codigo) {
    await remove(ref(db, `desafiosRecebidos/${u.id}/${codigo}`)).catch(() => {});
    mostrarTela("tela-jogo");
    return true;
  }
  if ((d.resultados && d.resultados[u.id]) || (local && local.jogado)) {
    await remove(ref(db, `desafiosRecebidos/${u.id}/${codigo}`)).catch(() => {});
    throw new Error("Você já jogou esse desafio.");
  }
  // começou neste aparelho, mas parou antes de a tabela abrir (sem ver dado nenhum): pode seguir
  const marcado = !!(d.comecou && d.comecou[u.id]);
  if (marcado && !(local && local.comecando)) {
    await remove(ref(db, `desafiosRecebidos/${u.id}/${codigo}`)).catch(() => {});
    throw new Error(JA_COMECOU);
  }
  const nomeDe = nomesDosAmigos[d.de] || d.nome || "";
  if (!await prepararParaDesafio()) return false;
  guardarDesafio(codigo, { semente: d.semente, deId: d.de, nomeDe, contra: [{ id: d.de, nome: nomeDe }], meu: false,
    em: typeof d.em === "number" ? d.em : Date.now() });
  // (com a deste aparelho ainda a caminho, a que está lá pode ser de outro: espera a resposta)
  if (!marcado || marcasDeComeco.has(codigo)) await marcarQueComecou(codigo, u.id);
  iniciarDesafio({ codigo, semente: d.semente, contra: [nomeDe], dados: d.dados === 2 ? 2 : undefined });
  guardarDesafio(codigo, { jogado: true });
  delete desafiosRecebidosAgora[codigo];
  await remove(ref(db, `desafiosRecebidos/${u.id}/${codigo}`)).catch(() => {});
  amizadesMudaram();
  return true;
}

// Recusar um desafio que chegou: no banco, é uma desistência de quem nem começou
// (por isso não precisa de regra nova). Quem desafiou vê "recusou", e não conta
// como derrota (ver quemRecusou).
async function recusarDesafio(codigo, nome) {
  if (!await confirmar(`Recusar o desafio de ${nome || "quem te chamou"}?`,
    "A pessoa fica sabendo, e não dá para jogar esse desafio depois. Não conta como derrota.", "Recusar", true)) return false;
  const u = await prepararAmizade();
  await precisaDeConexao();
  try {
    await comLimite(set(ref(db, `desafios/${codigo}/resultados/${u.id}`), { nome: u.nome, total: 0, desistiu: true, em: serverTimestamp() }));
  } catch (e) {
    if (!ehRecusa(e)) throw e; // (já tinha resultado, ou o desafio não existe mais: só sai da lista)
  }
  delete desafiosRecebidosAgora[codigo];
  await remove(ref(db, `desafiosRecebidos/${u.id}/${codigo}`)).catch(() => {});
  amizadesMudaram();
  return true;
}

// Desistiu sem ter começado: recusou. (Os desafios de antes não anotavam quem
// começou: neles, é desistência.)
const quemRecusou = (d, id) => {
  const r = d && d.resultados && d.resultados[id];
  return !!(r && r.desistiu && d.comecou && !d.comecou[id]);
};

// A partida do desafio acabou (ou a pessoa desistiu): o resultado vai para o
// banco (sem internet, fica guardado e vai depois).
async function resultadoDoDesafio(codigo, total, desistiu = false, valores = null) {
  if (!meusDesafios()[codigo]) return;
  // a tabela inteira vai junto (para o outro ver no pódio); de quem desistiu, não
  const tabela = !desistiu && valores && partidaEstaCompleta(valores) ? tabelaDoDesafio(valores) : null;
  guardarDesafio(codigo, { jogado: true, resultado: { total, desistiu, ...(tabela ? { valores: tabela } : {}) }, enviado: false });
  await enviarResultadosDosDesafios();
  atualizarDesafiosDoHistorico(true);
}

// Só as casas do jogo, como texto (o jeito que o banco aceita).
function tabelaDoDesafio(valores) {
  const t = {};
  for (const l of LINHAS_JOGO) for (const c of [0, 1, 2, 3]) {
    const v = valores[`${l}-${c}`];
    if (v !== undefined && v !== null && v !== "") t[`${l}-${c}`] = String(v);
  }
  return t;
}

async function enviarResultadosDosDesafios() {
  const u = lerUsuario();
  if (!u || !u.id || !auth.currentUser) return;
  for (const [codigo, d] of Object.entries(meusDesafios())) {
    if (!d.resultado || d.enviado) continue;
    try {
      const r = { nome: u.nome, total: Math.max(0, Math.min(1948, Math.round(d.resultado.total) || 0)), em: serverTimestamp(),
        ...(d.resultado.desistiu ? { desistiu: true } : {}) };
      const caminho = ref(db, `desafios/${codigo}/resultados/${u.id}`);
      if (d.resultado.valores) {
        // com a tabela; se o banco ainda não aceita a tabela, vai sem ela
        try { await comLimite(set(caminho, { ...r, valores: d.resultado.valores }), 8000); }
        catch (e) { if (!(e && /permission/i.test(String(e.code || e.message)))) throw e; await comLimite(set(caminho, r), 8000); }
      } else {
        await comLimite(set(caminho, r), 8000);
      }
      guardarDesafio(codigo, { enviado: true });
      // a hora (do servidor) em que terminou: vale para o mês do ranking
      if (!d.resultado.desistiu) {
        lerDoBanco(`desafios/${codigo}/resultados/${u.id}/em`).then(s => anotarQuandoTerminou(s.val(), codigo)).catch(() => {});
      }
    } catch (e) {
      // já tinha resultado (outro aparelho) ou o desafio acabou: não insiste
      if (e && /permission/i.test(String(e.code || e.message))) guardarDesafio(codigo, { enviado: true });
    }
  }
}

// { <id>: { total, desistiu?, recusou? } }
const resultadosDe = d => Object.fromEntries(Object.entries((d && d.resultados) || {})
  .map(([id, r]) => [id, quemRecusou(d, id) ? { ...r, recusou: true } : r]));

// Os resultados de um desafio (lidos do banco; guardados para desenhar).
async function lerResultadosDoDesafio(codigo) {
  try {
    const d = (await comLimite(lerDoBanco(`desafios/${codigo}`), 8000)).val();
    if (!d) {
      // o desafio não existe mais no banco (apagado, ou passou do prazo): sai daqui também
      resultadosDosDesafios[codigo] = null;
      if (meusDesafios()[codigo]) { esquecerDesafio(codigo); amizadesMudaram(); }
      return null;
    }
    resultadosDosDesafios[codigo] = resultadosDe(d);
    return resultadosDosDesafios[codigo];
  } catch { return resultadosDosDesafios[codigo]; }
}

// Como está o desafio, do meu lado: [{ nome, total|null, desistiu, eu }]
function placarDoDesafio(codigo) {
  const d = meusDesafios()[codigo];
  if (!d) return [];
  const eu = minhaIdentidade();
  const resultados = resultadosDosDesafios[codigo] || {};
  const pessoas = d.meu ? d.contra : [{ id: d.deId, nome: d.nomeDe }, ...(d.contra || []).filter(p => p.id !== d.deId)];
  const linhas = [{ nome: "Você", eu: true,
    total: d.resultado ? d.resultado.total : (resultados[eu] ? resultados[eu].total : null),
    desistiu: !!((d.resultado && d.resultado.desistiu) || (resultados[eu] && resultados[eu].desistiu)) }];
  for (const p of pessoas) {
    const r = resultados[p.id];
    linhas.push({ nome: nomesDosAmigos[p.id] || p.nome || "Alguém", id: p.id, total: r ? r.total : null, desistiu: !!(r && r.desistiu), recusou: !!(r && r.recusou) });
  }
  return linhas;
}

// "Você 812 × 760 Bia" (ou quem ainda não jogou)
function textoDoDesafio(codigo) {
  const [eu, ...outros] = placarDoDesafio(codigo);
  if (!eu) return "";
  const partes = outros.map(o => o.recusou ? `${o.nome} recusou`
    : o.total === null ? `${o.nome} ainda não jogou`
    : eu.total === null ? `${o.nome} já jogou` // (o resultado só aparece depois que você termina)
    : `${eu.total} × ${o.total} ${o.nome}${o.desistiu ? " (desistiu)" : ""}`);
  return partes.join(" · ");
}

// Pedido de desafio que chegou: pergunta uma vez (como o pedido de amizade).
const desafiosVistos = () => lerJsonCedo(CHAVE_DESAFIOS_VISTOS);
function desafiosParaJogar() {
  const meus = meusDesafios();
  return Object.entries(desafiosRecebidosAgora)
    .filter(([codigo, d]) => d && typeof d.deId === "string" && !ehBloqueado(d.deId) && !(meus[codigo] && meus[codigo].jogado))
    .filter(([, d]) => !(typeof d.em === "number" && Date.now() - d.em > PRAZO_DESAFIO))
    .sort((a, b) => (b[1].em || 0) - (a[1].em || 0));
}

async function mostrarDesafioRecebido() {
  if (desafioNaTela) return;
  const vistos = desafiosVistos();
  const novo = desafiosParaJogar().find(([codigo]) => !vistos[codigo]);
  if (!novo) return;
  if (document.querySelector(".janela:not([hidden]), .boas-vindas:not([hidden])")) { setTimeout(mostrarDesafioRecebido, 4000); return; }
  const [codigo, d] = novo;
  desafioNaTela = true;
  try {
    const resposta = await perguntar({
      titulo: `${d.nome} te desafiou`,
      texto: "Uma partida com os mesmos dados: quem fizer mais pontos ganha. Dá para jogar agora ou quando quiser, no Histórico.",
      sim: "Jogar agora", nao: "Depois", outro: "Recusar"
    });
    if (resposta === false && !$("janela-pergunta").hidden) { setTimeout(mostrarDesafioRecebido, 4000); return; }
    try { localStorage.setItem(CHAVE_DESAFIOS_VISTOS, JSON.stringify({ ...desafiosVistos(), [codigo]: true })); } catch {}
    if (resposta === true) await jogarDesafio(codigo);
    else if (resposta === "outro") await recusarDesafio(codigo, d.nome);
  } catch (e) {
    avisar(mensagemDeErro(e), "Não deu para jogar o desafio");
  } finally {
    desafioNaTela = false;
  }
}

function escutarDesafios(id) {
  if (pararDesafios) pararDesafios();
  pararDesafios = null;
  desafiosRecebidosAgora = {};
  if (!id) return;
  pararDesafios = onValue(ref(db, `desafiosRecebidos/${id}`), snap => {
    desafiosRecebidosAgora = snap.val() || {};
    amizadesMudaram();
    mostrarDesafioRecebido();
  }, () => { pararDesafios = null; });
  enviarResultadosDosDesafios().then(() => atualizarDesafiosDoHistorico());
  limparDesafiosVelhos(id);
}

// Desafio com mais de 30 dias sai: o meu, do banco; o dos outros, só daqui.
function limparDesafiosVelhos(id) {
  for (const [codigo, d] of Object.entries(meusDesafios())) {
    if (!(typeof d.em === "number" && Date.now() - d.em > PRAZO_DESAFIO)) continue;
    if (d.meu && d.deId === id) remove(ref(db, `desafios/${codigo}`)).catch(() => {});
    if (!d.resultado || d.enviado) esquecerDesafio(codigo);
  }
  for (const [codigo, d] of Object.entries(desafiosRecebidosAgora)) {
    if (d && typeof d.em === "number" && Date.now() - d.em > PRAZO_DESAFIO) remove(ref(db, `desafiosRecebidos/${id}/${codigo}`)).catch(() => {});
  }
}

// Os desafios que chegaram e ainda não foram jogados: em cima, no Histórico.
function desenharDesafiosParaJogar() {
  const caixa = $("historico-desafios");
  if (!caixa) return;
  const lista = $("lista-desafios");
  lista.innerHTML = "";
  for (const [codigo, d] of desafiosParaJogar()) {
    const nome = nomesDosAmigos[d.deId] || d.nome;
    const li = linhaDePessoa(d.deId, nome, "te desafiou");
    const botoes = elemento("span", "botoes-amigo");
    botoes.append(
      botaoDePessoa("Recusar", "link", () => recusarDesafio(codigo, nome), `Recusar o desafio de ${nome}`),
      botaoDePessoa("Jogar", "principal", async () => {
        try { await jogarDesafio(codigo); } catch (e) { avisar(mensagemDeErro(e), "Não deu para jogar o desafio"); }
      }, `Jogar o desafio de ${nome}`));
    li.appendChild(botoes);
    lista.appendChild(li);
  }
  caixa.hidden = !lista.childElementCount;
}

// ---------- desafios no histórico ----------
// A partida de cada desafio fica no histórico como as outras. Quando chegam os
// resultados de quem foi desafiado (lidos do banco), ela ganha o pódio (com a
// tabela de quem mandou), a colocação e entra no "você contra cada um". Com
// todos os resultados, ou o desafio já apagado do banco, fica "fechado" e não
// lê mais (o pódio fica guardado na partida, também na nuvem).
const desafiosLidosEm = {}; // codigo -> quando leu (lê de novo só depois de 1 minuto)

// O pódio de um desafio: os resultados do banco (d) e a minha partida do histórico.
function montarPodioDoDesafio(d, partida, codigo) {
  const eu = identidadeReal(minhaIdentidade());
  const resultados = (d && d.resultados) || {};
  const local = meusDesafios()[codigo] || {};
  const nomesLocais = {};
  for (const p of [...(local.contra || []), { id: local.deId, nome: local.nomeDe }]) if (p && p.id && p.nome) nomesLocais[p.id] = p.nome;
  const porId = (nomesAtuais && nomesAtuais.porId) || {};
  const ids = [d.de, ...Object.keys(d.para || {})].filter((id, i, l) => typeof id === "string" && l.indexOf(id) === i);
  const terminaram = [], naoTerminaram = [];
  // começou e deixou passar o prazo sem terminar: desistiu
  const largou = id => !!(d.comecou && d.comecou[id]) && typeof d.em === "number" && Date.now() - d.em > PRAZO_DESAFIO;
  const tabelaBoa = v => (v && typeof v === "object" && partidaEstaCompleta(v) && tabelaValida(v) ? v : null);
  for (const id of ids) {
    const r = resultados[id] && typeof resultados[id] === "object" ? resultados[id] : null;
    if (identidadeReal(id) === eu) {
      const nome = (lerUsuario() || {}).nome || nomeJogador || "Você";
      if (partidaTerminada(partida)) terminaram.push({ nome, total: partida.total, eu: true, id, valores: partida.valores });
      else if (r && !r.desistiu && typeof r.total === "number") terminaram.push({ nome, total: r.total, eu: true, id });
      else naoTerminaram.push({ nome, eu: true, id, desistiu: true });
      continue;
    }
    const nome = nomesDosAmigos[id] || porId[id] || (r && r.nome) || (id === d.de ? d.nome : nomesLocais[id]) || "Alguém";
    const valores = r && tabelaBoa(r.valores);
    if (r && !r.desistiu && typeof r.total === "number") {
      terminaram.push({ nome, total: valores ? calcularTotais(valores).geral : r.total, id, ...(valores ? { valores } : {}) });
    } else {
      naoTerminaram.push({ nome, id, ...(quemRecusou(d, id) ? { recusou: true } : r || largou(id) ? { desistiu: true } : { falta: true }) });
    }
  }
  terminaram.sort((a, b) => b.total - a.total);
  for (const j of terminaram) j.posicao = 1 + terminaram.filter(o => o.total > j.total).length;
  const euNoPodio = terminaram.find(j => j.eu);
  const sozinho = terminaram.length === 1 && naoTerminaram.every(j => j.recusou); // (todos recusaram: não tem colocação)
  return {
    podio: { titulo: tituloDoPodio(terminaram.filter(j => j.posicao === 1).map(j => j.nome)), terminaram, naoTerminaram },
    posicao: euNoPodio && !sozinho ? euNoPodio.posicao : null,
    jogadores: ids.length,
    // todos jogaram (ou desistiram), ou o prazo acabou: ninguém mais joga
    fechado: !naoTerminaram.some(j => j.falta) || (typeof d.em === "number" && Date.now() - d.em > PRAZO_DESAFIO)
  };
}

// Lê os desafios do histórico que ainda esperam alguém e guarda o pódio.
// forcar: lê de novo mesmo que tenha lido há pouco.
async function atualizarDesafiosDoHistorico(forcar = false) {
  if (!lerUsuario() || !auth.currentUser) return false;
  const jogandoAgora = desafioDaTabela();
  const pendentes = historico.filter(p => p.desafio && typeof p.desafio.codigo === "string" && !p.desafio.fechado &&
    !(jogandoAgora && jogandoAgora.codigo === p.desafio.codigo && !partidaTerminada(p)) &&
    (forcar || !(Date.now() - (desafiosLidosEm[p.desafio.codigo] || 0) < 60000)));
  let mudou = false;
  for (const p of pendentes) {
    const codigo = p.desafio.codigo;
    desafiosLidosEm[codigo] = Date.now();
    let d;
    try { d = (await comLimite(lerDoBanco(`desafios/${codigo}`), 8000)).val(); }
    catch { delete desafiosLidosEm[codigo]; continue; } // sem internet: tenta na próxima vez
    resultadosDosDesafios[codigo] = d ? resultadosDe(d) : null;
    if (!d && meusDesafios()[codigo]) esquecerDesafio(codigo);
    const partida = historico.find(h => h.id === p.id); // (o histórico pode ter mudado enquanto lia)
    if (!partida || !partida.desafio) continue;
    const novo = d ? { ...partida.desafio, ...montarPodioDoDesafio(d, partida, codigo) } : { ...partida.desafio, fechado: true };
    if (novo.posicao === null) delete novo.posicao;
    if (JSON.stringify(novo) !== JSON.stringify(partida.desafio)) { partida.desafio = novo; mudou = true; }
  }
  if (!mudou) return false;
  salvarHistorico();
  try {
    if (!$("tela-historico").hidden) abrirHistorico();
    else if (!$("tela-estatisticas").hidden) abrirEstatisticas();
    else if (!$("tela-partida").hidden && partidaAberta && partidaAberta.desafio) abrirPartida(partidaAberta.id);
  } catch {}
  return true;
}

// ---------- desafiar (da tela inicial ou da tela Amigos) ----------
// A lista dos amigos (online primeiro), com um Desafiar em cada um: um toque e
// o desafio começa.
let desafiarPronto = false; // a lista já carregou (redesenha quando o online muda)

async function abrirDesafiar() {
  const janela = $("janela-desafiar");
  if (!janela) return;
  desafiarPronto = false;
  $("desafiar-busca").value = "";
  janela.hidden = false;
  const u = lerUsuario();
  $("desafiar-criar-nome").hidden = !!u;
  if (!u) { desenharDesafiar("Para desafiar, você precisa de um nome de usuário."); return; }
  desenharDesafiar("Carregando seus amigos…");
  try {
    await usuario();
    if (!u.id) await garantirIdentidade(u).catch(() => null); // nome de antes da identidade: ganha uma agora
    if (!(lerUsuario() || {}).id) throw new Error("Não deu para preparar o seu nome de usuário. Confira a internet e tente de novo.");
    escutarAmizades();
    const amigos = await lerAmigos();
    if (amigos === null) throw new Error("Os amigos ainda estão chegando ao servidor do YAM. Tente de novo daqui a pouco.");
    await nomesDe(Object.keys(amigos));
    if (janela.hidden) return;
    desafiarPronto = true;
    desenharDesafiar();
  } catch (e) {
    desenharDesafiar(mensagemDeErro(e));
  }
}

function fecharDesafiar() {
  const janela = $("janela-desafiar");
  if (janela) janela.hidden = true;
  desafiarPronto = false;
}

// Desafia uma pessoa: o desafio começa (a partida de agora vai para o histórico).
async function desafiar(id, nome) {
  fecharDesafiar();
  try {
    return await criarDesafio([{ id, nome }]);
  } catch (e) {
    avisar(mensagemDeErro(e), "Não deu para desafiar");
    return null;
  }
}

function desenharDesafiar(mensagem = "") {
  const lista = $("desafiar-lista");
  if (!lista) return;
  lista.innerHTML = "";
  const porId = (nomesAtuais && nomesAtuais.porId) || {};
  const nomeDe = id => nomesDosAmigos[id] || porId[id] || nomesDosAmigos[identidadeReal(id)] || porId[identidadeReal(id)] || "";
  const amigos = mensagem ? [] : Object.keys(amigosAgora || {})
    .map(id => ({ id, nome: nomeDe(id) || "Alguém", presenca: presencaDoAmigo(id) }))
    .sort((a, b) => (b.presenca && b.presenca.on ? 1 : 0) - (a.presenca && a.presenca.on ? 1 : 0) ||
      a.nome.localeCompare(b.nome, "pt-BR"));
  const busca = chaveDoNome($("desafiar-busca").value || "");
  const mostrar = amigos.filter(a => !busca || chaveDoNome(a.nome).includes(busca));
  for (const a of mostrar) {
    const li = document.createElement("li");
    const quem = linhaDePessoa(identidadeReal(a.id), a.nome, "", a.presenca).firstChild;
    const botao = elemento("button", "principal", "Desafiar");
    botao.setAttribute("aria-label", `Desafiar ${a.nome}`);
    botao.onclick = () => desafiar(a.id, a.nome);
    li.append(quem, botao);
    lista.appendChild(li);
  }
  lista.hidden = !mostrar.length;
  $("desafiar-busca").hidden = amigos.length < 8;
  const vazio = $("desafiar-vazio");
  vazio.hidden = !!mostrar.length;
  vazio.textContent = mensagem || (amigos.length ? "Ninguém com esse nome."
    : "Você ainda não tem amigos no YAM. Adicione em Amigos: quem já jogou em sala com você aparece lá como sugestão.");
  $("desafiar-amigos").hidden = !!mensagem;
  $("desafiar-amigos").className = `${mostrar.length ? "link" : "principal"} convidar-amigos`; // (sem ninguém, é o que dá para fazer)
}

// ---------- perfil do amigo ----------
// Toque no amigo: recorde, melhor do mês, o placar de vocês dois (das partidas
// em sala e dos desafios do histórico), e o botão de desafiar.
// contexto (do chat): { sala, uid }, para a denúncia levar as mensagens.
async function abrirPerfil(id, nome, contexto = {}) {
  id = identidadeReal(id);
  const janela = $("janela-perfil");
  if (!janela) return;
  nome = nomesDosAmigos[id] || nome || "Alguém";
  const foto = $("perfil-foto");
  foto.replaceChildren(comPontinho(avatar(nome, null, "avatar avatar-grande", id), !!(presencaDoAmigo(id) || {}).on));
  $("perfil-nome").textContent = nome;
  const presenca = presencaDoAmigo(id);
  $("perfil-presenca").textContent = presenca ? presenca.texto : "";
  $("perfil-presenca").className = presenca && presenca.on ? "presenca on" : "presenca";
  const c = confrontos(historico, "sala").find(x => x.id && identidadeReal(x.id) === id);
  const nosDesafios = confrontos(historico, "desafio").find(x => x.id && identidadeReal(x.id) === id);
  const numeros = $("perfil-numeros");
  numeros.replaceChildren();
  const item = (rotulo, valor, detalhe = "") => {
    const li = elemento("li", "");
    li.append(elemento("strong", "", valor), elemento("span", "", rotulo));
    if (detalhe) li.append(elemento("small", "", detalhe));
    numeros.appendChild(li);
  };
  item("Recorde", "…");
  item("Melhor do mês", "…");
  item("Em sala com você", c ? `${c.vitorias} × ${c.derrotas}` : "—",
    c ? `${c.partidas} ${c.partidas === 1 ? "partida" : "partidas"}${c.empates ? `, ${c.empates} ${c.empates === 1 ? "empate" : "empates"}` : ""}` : "ainda não jogaram");
  item("Desafios", nosDesafios ? `${nosDesafios.vitorias} × ${nosDesafios.derrotas}` : "—",
    nosDesafios ? `${nosDesafios.partidas} ${nosDesafios.partidas === 1 ? "desafio" : "desafios"}${nosDesafios.empates ? `, ${nosDesafios.empates} ${nosDesafios.empates === 1 ? "empate" : "empates"}` : ""}` : "nenhum terminado");
  // desfazer a amizade (só de quem é amigo; a chave pode ser a identidade de antes)
  const chaveDoAmigo = Object.keys(amigosAgora || {}).find(k => identidadeReal(k) === id);
  // desafiar é entre amigos, e não no meio de uma sala (o desafio usa a mesma tabela)
  const podeDesafiar = !!chaveDoAmigo && !sessao;
  $("perfil-desafiar").hidden = $("perfil-dica").hidden = !podeDesafiar;
  $("perfil-desafiar").onclick = () => { fecharPerfil(); desafiar(id, nome); };
  // quem ainda não é amigo (alguém da sala): dá para pedir amizade daqui
  const pedido = pedidosFeitos().some(([k]) => identidadeReal(k) === id);
  const adicionar = $("perfil-adicionar");
  adicionar.hidden = !!chaveDoAmigo || ehBloqueado(id) || !lerUsuario();
  adicionar.disabled = pedido;
  adicionar.textContent = pedido ? "Pedido enviado" : "Adicionar aos amigos";
  adicionar.onclick = async () => {
    adicionar.disabled = true;
    try {
      const r = await pedirAmizade(id, nome);
      fecharPerfil();
      ultimoAviso = Date.now();
      mostrarLegenda(r === "amigos" ? [`Você e ${nome} agora são amigos`, "Um pode convidar o outro para a sala."]
        : ["Pedido enviado", `Quando ${nome} aceitar, vocês viram amigos.`]);
    } catch (e) {
      adicionar.disabled = false;
      avisar(mensagemDeErro(e), "Não deu");
    }
    amizadesMudaram();
  };
  $("perfil-desfazer").hidden = !chaveDoAmigo;
  $("perfil-desfazer").onclick = async () => {
    if (!await confirmar(`Desfazer a amizade com ${nome}?`,
      "Vocês saem do ranking um do outro e não podem mais se convidar para a sala nem se desafiar.", "Desfazer", true)) return;
    fecharPerfil();
    try { await desfazerAmizade(chaveDoAmigo); } catch (e) { avisar(mensagemDeErro(e), "Não deu"); }
    amizadesMudaram();
  };
  $("perfil-mais").onclick = () => { fecharPerfil(); opcoesDaPessoa(id, nome, contexto); };
  janela.hidden = false;
  // o recorde vem do ranking (pela chave do nome de usuário); se demorar e outro
  // perfil já estiver aberto, não cai no lugar errado
  const [recorde, mes] = numeros.querySelectorAll("li strong");
  try {
    const ident = (await comLimite(lerDoBanco(`identidades/${id}`), 8000)).val();
    const r = ident && typeof ident.chave === "string" ? (await comLimite(lerDoBanco(`ranking/${ident.chave}`), 8000)).val() : null;
    const mesAtual = mesDe(new Date());
    recorde.textContent = r && r.soSala === true && typeof r.total === "number" ? String(r.total) : "—";
    mes.textContent = r && r.mes === mesAtual && typeof r.totalMes === "number" ? String(r.totalMes) : "—";
  } catch {
    recorde.textContent = mes.textContent = "—";
  }
}

function fecharPerfil() {
  if ($("janela-perfil")) $("janela-perfil").hidden = true;
}

window.familia = {
  abrir, corDaMesaMudou, fotoMudou, fecharJanela, acaoJanela, sair, confirmarSair, sairPerguntando, compartilharCodigo,
  aoTerminar, fecharEspera, fecharPodio, jogarDeNovo, limparSalasAntigas, sincronizar, registrarResultado,
  escolherModo, podeJogar, porQueNaoPode, podeDesfazer, mesaMudou, recuperar, trocarNome, avisosMudaram,
  historicoMudou, sincronizarHistorico, registrarNomeSePrecisar, alternarReacoes, reagir, lerRanking,
  abrirChat, fecharChat, enviarMensagem, comecarPartida, voltarParaSala, continuarSemQuemFalta,
  rodadasQueFaltam, abrirConvites, fecharConvites, filtrarConvites, nomesDaSala, lerNomesDaSala,
  abrirAmigos, adicionarAmigo, amizadesMudaram, convidarOnline, excluirConta, opcoesDaPessoa,
  criarDesafio, jogarDesafio, resultadoDoDesafio, abrirDesafiar, fecharDesafiar, desenharDesafiar, desafiar, lerResultadosDoDesafio, textoDoDesafio, abrirPerfil, fecharPerfil,
  desenharDesafiosParaJogar, atualizarDesafiosDoHistorico, entrarPeloConvite,
  emailDaConta, cadastrarEmail, entrarComEmail, esqueciASenha,
  emailConfirmado, mandarConfirmacao, conferirEmail, trocarEmail,
  jogadoresNaSala: () => (partida ? jogadoresDe(partida).filter(j => !dispensadosDe(partida)[j.uid]).length : 0),
  soDadosDoApp: () => !!(sessao && partida && !partida.revelada && !partida.encerrada && soDadosDaSala()),
  ativa: () => !!sessao,
  carregada: () => !!partida, // (a sala já chegou do banco)
  revelada: () => !!(partida && (partida.revelada || partida.encerrada))
};

// a tela Mais mostra se este aparelho entra com email (só se sabe depois do login)
onAuthStateChanged(auth, () => { try { mostrarUsuario(); } catch {} });
atualizarBarra();
// histórico na nuvem: confere ao abrir (quem só tem nome ganha o nome de usuário)
setTimeout(() => {
  ultimaSincronizacao = Date.now();
  atualizarNomes();
  if (lerUsuario()) sincronizarHistorico();
  else if (document.getElementById("boas-vindas").hidden) registrarNomeSePrecisar();
}, 2500);
if (sessao) usuario().then(escutar).catch(e => atualizarBarra(mensagemDeErro(e)));
usuario().then(escutarFotos).catch(() => {});
usuario().then(mandarSaidas).catch(() => {}); // saiu da sala sem internet e fechou o app: avisa agora
usuario().then(() => { escutarConvites(); escutarAmizades(); publicarAvisosDoConvite(); }).catch(() => {});
{ const t = setTimeout(() => { limparSalasAoAbrir(); porSalasAntigasNaLista(); }, 8000); if (t && t.unref) t.unref(); } // depois de abrir, sem atrasar nada
