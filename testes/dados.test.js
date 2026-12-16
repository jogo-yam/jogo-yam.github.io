// Dados virtuais: o que cada jogada vale, onde dá para marcar e as regras de rolar/segurar.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { carregarApp, igual } = require("./carregar-app.js");

const { app, rodar } = carregarApp();
// mesa na jogada pedida (1ª por padrão) e tabela (state) do jeito pedido
const naTabela = (valores = {}, jogada = 1) => rodar(`mesa.jogada = ${jogada}; state = ${JSON.stringify(valores)}`);
// Para TODAS as 7.776 jogadas possíveis, com a tabela vazia e no meio de um
// jogo: toda casa que o Marcar destaca pode mesmo ser marcada com aquele valor.
test("o que o Marcar destaca sempre pode ser marcado na tabela", () => {
  const meioDoJogo = { "0-0": "2", "1-0": "4", "2-0": "6", "0-2": "3", "5-2": "12", "10-2": "49", "15-3": "0", "4-3": "20" };
  for (const tabela of [{}, meioDoJogo]) {
    for (const jogada of [1, 2]) {
      naTabela(tabela, jogada);
      for (let n = 0; n < 6 ** 5; n++) {
        const dados = [0, 1, 2, 3, 4].map(i => 1 + Math.floor(n / 6 ** i) % 6);
        const casas = JSON.parse(JSON.stringify(app.casasParaMarcar(dados)));
        for (const [chave, valor] of Object.entries(casas)) {
          assert.equal(app.validar(chave, String(valor)), null, `${dados}: ${chave} = ${valor}`);
          if (chave.endsWith("-3")) assert.equal(jogada, 1, `${dados}: a S só na 1ª jogada`);
        }
      }
    }
  }
});

// ---------- marcar pelos dados ----------

test("quanto a jogada vale em cada linha", () => {
  const vale = (linha, dados) => app.valorDaJogada(linha, dados);
  assert.equal(vale(2, [3, 3, 3, 5, 5]), 9);
  assert.equal(vale(0, [3, 3, 3, 5, 5]), null, "sem 1, não vale na linha do 1");
  assert.equal(vale(10, [3, 3, 3, 5, 5]), 49);
  assert.equal(vale(9, [5, 5, 5, 5, 2]), 40);
  assert.equal(vale(9, [5, 5, 5, 5, 5]), null, "cinco iguais não é Quadra");
  assert.equal(vale(10, [5, 5, 5, 5, 5]), null, "nem Full");
  assert.equal(vale(15, [5, 5, 5, 5, 5]), 75);
  assert.equal(vale(11, [4, 2, 5, 1, 3]), 50);
  assert.equal(vale(12, [4, 2, 5, 6, 3]), 60);
  assert.equal(vale(13, [1, 1, 2, 2, 6]), 12);
  assert.equal(vale(14, [1, 1, 2, 2, 6]), 12);
});

test("casas destacadas: só as livres, na ordem, e a S só na 1ª jogada", () => {
  naTabela({}, 1);
  const casas = JSON.parse(JSON.stringify(app.casasParaMarcar([3, 3, 3, 5, 5])));
  assert.equal(casas["10-2"], 49, "Full na D");
  assert.equal(casas["10-3"], 49, "Full na S (1ª jogada)");
  assert.equal(casas["2-2"], 9);
  assert.equal(casas["13-2"], 19);
  assert.equal(casas["10-0"], undefined, "descida ainda está no 1");
  assert.equal(casas["10-1"], undefined, "subida só depois da descida");
  assert.equal(casas["0-2"], undefined, "sem 1 nos dados");
  naTabela({ "10-2": "45" }, 2);
  const depois = JSON.parse(JSON.stringify(app.casasParaMarcar([3, 3, 3, 5, 5])));
  assert.equal(depois["10-2"], undefined, "casa já preenchida");
  assert.equal(depois["10-3"], undefined, "S só na 1ª jogada");
});

test("tocar na casa marca o valor, e dá para desfazer", () => {
  naTabela({}, 1);
  rodar("mesa.valores = [3, 3, 3, 5, 5]; limparJogadas()");
  app.marcarPelosDados();
  assert.ok(rodar("casasMarcaveis !== null"), "entrou no modo de marcar");
  app.marcarCasa("10-2", 49);
  assert.equal(app.state["10-2"], "49");
  assert.ok(rodar("casasMarcaveis === null"), "saiu do modo de marcar");
  assert.equal(rodar("dadosParaNovaVez"), true, "a próxima vez dos dados começa do zero");
  app.desfazer();
  assert.equal(app.state["10-2"], undefined);
});

test("riscar pelos dados: destaca as casas vazias e risca com um toque", () => {
  naTabela({ "0-0": "2", "10-2": "49" }, 2);
  rodar("mesa.valores = [3, 3, 3, 5, 5]; limparJogadas()");
  app.marcarPelosDados(true);
  const casas = JSON.parse(JSON.stringify(rodar("casasMarcaveis")));
  assert.equal(Object.keys(casas).length, 13 * 4 - 2, "todas as casas vazias");
  assert.equal(casas["0-0"], undefined, "a preenchida fica de fora");
  assert.equal(casas["15-1"], 0, "riscar pode fora da ordem da subida");
  assert.equal(casas["9-3"], 0, "e na S depois da 1ª jogada");
  app.marcarCasa("15-1", 0);
  assert.equal(app.state["15-1"], "0");
  assert.equal(app.calcularTotais(app.state).calculados["16-1"], 0);
  app.desfazer();
  assert.equal(app.state["15-1"], undefined);
});

test("jogada que não cabe em lugar nenhum já abre riscando", () => {
  // só sobra o YAM da coluna D, e os dados não fazem YAM
  const quase = {};
  for (const l of app.LINHAS_JOGO) for (const c of [0, 1, 2, 3]) quase[`${l}-${c}`] = "0";
  delete quase["15-2"];
  naTabela(quase, 3);
  rodar("mesa.valores = [1, 2, 3, 4, 6]");
  app.marcarPelosDados();
  igual(rodar("casasMarcaveis"), { "15-2": 0 });
  assert.equal(rodar("riscandoPelosDados"), true);
  app.sairDoModoMarcar();
});

test("sorteio: só sai de 1 a 6, e sai de tudo", () => {
  const vezes = [0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 6000; i++) vezes[app.sortearFace()]++;
  assert.equal(vezes[0], 0);
  for (let f = 1; f <= 6; f++) assert.ok(vezes[f] > 800, `face ${f} saiu ${vezes[f]} vezes`);
});

test("rolar e segurar: até 3 jogadas por vez", async () => {
  naTabela();
  const esperarRolagem = () => new Promise(r => setTimeout(r, 900)); // a rolagem leva 700 ms
  const mesa = () => JSON.parse(rodar("JSON.stringify(mesa)"));

  app.novaVez();
  app.segurarDado(0);
  assert.equal(mesa().segurados[0], false, "antes de rolar não dá para segurar");

  app.rolarDados();
  assert.equal(mesa().jogada, 1);
  await esperarRolagem();
  const primeiro = mesa().valores[0];
  app.segurarDado(0);
  assert.equal(mesa().segurados[0], true);

  app.rolarDados();
  await esperarRolagem();
  assert.equal(mesa().valores[0], primeiro, "o dado segurado não muda");
  app.rolarDados();
  await esperarRolagem();
  assert.equal(mesa().jogada, 3);

  app.rolarDados();
  assert.equal(mesa().jogada, 3, "não passa da 3ª jogada");
  app.segurarDado(1);
  assert.equal(mesa().segurados[1], true, "depois da 3ª ainda dá para segurar (não muda nada)");
  app.segurarDado(1);
  assert.equal(mesa().segurados[1], false, "e soltar");

  app.novaVez();
  assert.equal(mesa().jogada, 0);
  assert.deepEqual(mesa().segurados, [false, false, false, false, false]);
});

// ---------- totais apagados e comemorações ----------

test("total sem nenhuma jogada fica apagado", () => {
  const vazio = (valores, linha, col) => app.totalSemJogada(valores, linha, col);
  assert.equal(vazio({}, 6, 0), true);
  assert.equal(vazio({ "2-0": "9" }, 6, 0), false, "1º total com jogada");
  assert.equal(vazio({ "2-0": "9" }, 16, 0), true, "3º total ainda sem combinação");
  assert.equal(vazio({ "2-0": "9" }, 17, 0), false, "2º + 3º soma tudo");
  assert.equal(vazio({ "9-0": "0" }, 16, 0), false, "riscado conta como jogada");
  assert.equal(vazio({ "2-1": "9" }, 6, 0), true, "outra coluna não conta");
});

test("comemora YAM e o bônus garantido, uma vez só", () => {
  rodar("var festas = []; festa = (titulo, texto) => festas.push(titulo + ' ' + texto)");
  const festas = () => JSON.parse(rodar("JSON.stringify(festas)"));
  // D com 50 pontos: o 6 com dois dados (12) garante o bônus
  naTabela({ "0-2": "3", "1-2": "6", "2-2": "9", "3-2": "12", "4-2": "20" }, 2);
  app.marcarCasa("5-2", 12);
  igual(festas(), ["Bônus +30 garantido! Na coluna D."]);
  // mexer numa coluna que já tinha bônus não comemora de novo
  naTabela({ "0-2": "3", "1-2": "6", "2-2": "12", "3-2": "16", "4-2": "25" }, 2); // 62
  app.marcarCasa("5-2", 6);
  assert.equal(festas().length, 1);
  app.marcarCasa("15-3", 0);
  assert.equal(festas().length, 1, "YAM riscado não comemora");
  app.marcarCasa("15-0", 80);
  assert.equal(festas()[1], "YAM! +80 Na descida (↓).");
});

test("sem rolar de novo antes de anotar: a mesa fica guardada", async () => {
  const { app, rodar, armazenado } = carregarApp();
  rodar("state = {}; mesa.jogada = 0; dadosParaNovaVez = false");
  app.rolarDados();
  const guardada = JSON.parse(armazenado.get("yam-mesa"));
  assert.equal(guardada.jogada, 1, "a jogada fica guardada já no começo da rolagem");
  await new Promise(r => setTimeout(r, 700));
  assert.deepEqual(JSON.parse(armazenado.get("yam-mesa")).valores, guardada.valores, "o resultado é o guardado");
  // reabrir o app: os mesmos dados, na mesma jogada
  const reaberto = carregarApp({ armazenado: { "yam-mesa": armazenado.get("yam-mesa") } });
  assert.equal(reaberto.rodar("mesa.jogada"), 1);
  igual(reaberto.rodar("mesa.valores"), guardada.valores);
  // anotar libera uma vez nova; desfazer a anotação devolve os mesmos dados
  app.marcarCasa("9-3", 0);
  assert.equal(rodar("dadosParaNovaVez"), true);
  app.desfazer();
  assert.equal(rodar("dadosParaNovaVez"), false, "desfez: não dá para rolar de novo");
});

test("abrir os dados não rola sozinho; depois da 3ª jogada, a janela fica aberta até a pessoa tocar em Marcar", async () => {
  const { app, rodar } = carregarApp();
  const esperar = ms => new Promise(r => setTimeout(r, ms));
  const mesa = () => JSON.parse(rodar("JSON.stringify(mesa)"));
  rodar("globalThis.__marcou = 0; marcarPelosDados = () => { globalThis.__marcou++; }");
  rodar("state = {}");
  app.novaVez();
  app.abrirDados();
  assert.equal(mesa().jogada, 0, "abriu no começo da vez: não rolou sozinho");
  app.rolarDados(); await esperar(900);
  app.abrirDados();
  assert.equal(mesa().jogada, 1, "no meio da vez, abrir só mostra os dados");
  app.rolarDados(); await esperar(900);
  app.rolarDados(); await esperar(900 + 900);
  assert.equal(mesa().jogada, 3);
  assert.equal(rodar("__marcou"), 0, "3ª jogada: não vai sozinho para o Onde marcar");
});

test("a dica de rolar diz o que busca de um jeito claro (não \"buscando o 2\" com 2 3 4 5 na mão)", () => {
  const { rodar } = carregarApp();
  const dica = (faces, valores = {}) => {
    rodar(`state = ${JSON.stringify(valores)}; mesa.valores = ${JSON.stringify(faces)}; mesa.jogada = 1; mesa.segurados = [false, false, false, false, false]`);
    return rodar("textoDaDica(calcularDica())");
  };
  assert.equal(dica([5, 3, 4, 4, 2]), "Segure 2 3 4 5 e role o outro, buscando uma Sequência (1 ou 6).");
  assert.equal(dica([5, 3, 4, 4, 2], { "3-3": "12", "5-2": "18", "2-3": "9" }), "Segure 2 3 4 5 e role o outro, buscando uma Sequência (1 ou 6).");
  assert.equal(dica([1, 2, 3, 4, 6]), "Segure 1 2 3 4 e role o outro, buscando a Sequência menor (5).");
  assert.equal(dica([3, 3, 5, 5, 1]), "Segure 1 e role os outros 4, para a linha do 1.", "o número é a linha, não um dado a buscar");
  // com as duas Sequências já marcadas em todas as colunas, a Sequência some da dica
  const semSequencias = {};
  for (let c = 0; c < 4; c++) { semSequencias[`11-${c}`] = "50"; semSequencias[`12-${c}`] = "60"; }
  assert.doesNotMatch(dica([5, 3, 4, 4, 2], semSequencias), /Sequência/);
});

test("o olho do TOTAL GERAL esconde o total e lembra da escolha", () => {
  const { rodar, armazenado } = carregarApp();
  assert.equal(rodar("totalEstaOculto"), false, "começa à vista");
  rodar("alternarTotalOculto()");
  assert.equal(rodar("totalEstaOculto"), true);
  assert.equal(armazenado.get("yam-total-oculto"), "1", "fica guardado");
  const deNovo = carregarApp({ armazenado: { "yam-total-oculto": "1" } });
  assert.equal(deNovo.rodar("totalEstaOculto"), true, "abrindo o app de novo, continua escondido");
  rodar("alternarTotalOculto()");
  assert.equal(armazenado.get("yam-total-oculto"), "0");
});
