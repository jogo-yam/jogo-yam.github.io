# Desenho do YAM

O YAM é o placar de um jogo de dados que a família e os amigos jogam juntos, cada um com o celular na mão. Ele deve parecer um desenho animado que acontece em cima da mesa de jogo: feltro, folha de papel, lápis, fichas e um dado com cara de gente.

Este arquivo vale para todas as telas. Se uma tela nova não couber nestas regras, mude a tela, não a regra.

## Cores

São quatro. Nenhuma outra entra em botão, texto, fundo ou borda.

| Função | Nome | Valor | Onde aparece |
|---|---|---|---|
| Fundo | papel | `#FFFAF0` | a folha de pontos, os cartões, as janelas e o texto em cima do feltro |
| Texto | tinta | `#2A1D0E` | todo o texto em cima do papel, o contorno e o "chão" de tudo que é desenhado, o cabeçalho da folha e a tira do total |
| Secundária | feltro | `#1F6B47` | a mesa |
| Destaque | dourado | `#F2B53A` | o botão principal, o que está ativo e o número que importa na tela |

- O feltro segue a cor de mesa que a pessoa escolheu em Mais. As outras três não mudam.
- A cor é da mesa, não da folha. A folha de pontos é só papel e tinta: cabeçalho e total de tinta, o resto de papel. Se ela também tiver a cor da mesa, a tela inteira vira uma cor só e a folha some no meio.
- Os tons de apoio saem do papel e da tinta: parede, linha da tabela, coluna dos nomes, linhas de total e texto secundário. Eles são neutros.
- No tema escuro o papel vira `#2B251D`, a parede `#1D1813`, a tinta `#0F0A05` e o texto `#F1E7CF`. O dourado e o feltro continuam. O personagem e as fichas de pé ganham um contorno claro (`--contorno-claro`), para não sumir na parede.
- Vermelho só em erro e em ação que apaga alguma coisa.
- Objeto desenhado tem a cor dele: madeira da mesa, dados (a cor escolhida pela pessoa), fichas dos jogadores, lápis e enfeites de Natal.
- Todo texto tem contraste de pelo menos 4,5 para 1 com o que está atrás dele.

## Letras

Duas fontes, guardadas em `fontes/`.

| Fonte | Peso | Altura de linha | Onde |
|---|---|---|---|
| **Titan One** | 400 | 1 em número, 1,1 em título | títulos, botões principais, totais e números grandes |
| **Nunito** | 700 | 1,35 em texto, 1,2 em nome e rótulo, 1 na tabela | o resto |
| **Nunito** | 900 | as mesmas | números da tabela, botão secundário e nome que precisa saltar |

São quatro tamanhos por tela, no máximo. Eles moram em `--t1` a `--t5`, no começo do `style.css`.

| Tela | Tamanhos |
|---|---|
| Início | 44, 28, 16, 14 |
| Partida | 28, 20, 16, 14 |
| Dados | 20, 16, 14 |
| Fim de jogo | 88, 28, 16, 14 |
| Pódio | 44, 28, 16, 14 |
| Sala de espera | 72, 28, 16, 14 |
| Histórico, Estatísticas, Ranking, Amigos, Como jogar, Mais e boas-vindas | 44, 20, 16, 14 |
| Janelas | 28, 20, 16, 14 |

- O texto principal tem 16px ou mais. O 14 é só de apoio.
- O carimbo ("YAM!" com 84, os outros com 56) aparece por cima da Partida e conta como o quarto tamanho dela.
- "Letra maior", em Mais, soma 2px em cada um.
- O tamanho maior de cada tela encolhe com a largura do celular. Abaixo de 385px, o apoio do Início, o nome das jogadas e o exemplo dentro dos campos encolhem também, para nada quebrar no meio nem ficar cortado.
- O letreiro "YAM" e a letra dentro da ficha são desenho, não texto.

## Espaço e canto

- Espaço: múltiplo de 4. Os de sempre são 4, 8, 12, 16, 20, 24, 32 e 48. Fora disso, só o encaixe de um desenho no outro.
- Canto de 16px (`--canto`) no que se toca, nos cartões e nas janelas. Canto de 12px (`--canto-2`) na folha e nas listas.
- Ponta redonda (`--redondo`) é de objeto: ficha, foto, contador, trilho da chave, barra do gráfico.
- Dado tem o canto de dado, também quando vira chave, caixa de marcar ou marcador de lista.

## Como as peças são feitas

- **Contorno de tinta** de 3 a 4px em tudo que é objeto: botão, cartão, folha, janela, balão. Objeto miúdo usa 2 ou 2,5.
- **Letra dourada ou de papel em cima da mesa** leva o mesmo contorno, para continuar legível em qualquer cor de mesa.
- **Chão de tinta**: a peça tem altura. É a mesma cor do contorno, sem degradê e sem desfoque. Sombra macia só no dado, que é o de sempre.
- **Botão**: dourado é o principal, e cada tela tem um só. Os outros são de papel. Passar o mouse clareia, apertar afunda até o chão, desativado vira só um tracejado, sem fundo e sem chão.
- **Dado parado e dado segurado**: iguais aos de antes. A rolagem em 3D também.
- **Casa riscada**: rabisco de lápis. **Casa da vez**: dourada, com o lápis em cima.
- **Jogador**: ficha na cor da mesa da pessoa, com a inicial ou a foto.
- **Textura da mesa** (feltro, tecido, couro, madeira): risco escuro sobre a cor, nunca claro, para o texto por cima manter o contraste.
- **Ícone do app** (`icone-lapis-*.png`): o personagem com o lápis sobre raios de feltro, com um contorno claro em volta. Na aba do navegador, que é minúscula, vai um rosto mais simples. Desenho novo pede nome de arquivo novo: o Chrome só troca o ícone de quem já instalou quando o endereço muda.
- **Ícones**: traço de 2,8 com ponta redonda, na cor do texto. Sem quadradinho colorido atrás e sem emoji. Os emojis das reações da sala são conteúdo que a pessoa escolhe mandar.

## Layout

- Uma coisa manda em cada tela: o personagem e o botão no Início, a folha na Partida, o número grande nas outras.
- **A Partida acontece em cima da mesa**, vista de cima: a borda de madeira em volta da tela e o feltro dentro, com os cantos redondos. No iPhone a mesa começa logo embaixo da hora, inteira, com a madeira riscada também na beirada de cima, e segue por baixo da barra de gestos. A mesa não some do fundo da Partida.
- Texto alinhado à esquerda. O que importa ocupa cerca de 60% da largura.
- Blocos se separam por espaço e por linha, não por uma pilha de cartões iguais.
- Com os dados abertos, todas as casas jogáveis da tabela continuam à vista.
- **Tela que cabe não rola.** Início, Partida, janelas e sala de espera ficam firmes debaixo do dedo. Quando falta lugar, quem cede é o enfeite e o espaço, nesta ordem: o vão entre as peças, os dados que espiam, o texto de apoio. Rola só o que é comprido de verdade: lista, pódio, Histórico, Amigos, Estatísticas e Mais.
- **A tela não amplia e o texto não se seleciona.** Dois dedos e toque duplo não mudam o tamanho, e segurar o dedo não marca palavra: só se seleciona o que a pessoa digita. Por isso, todo código ou link que alguém precisa passar adiante tem botão de copiar ou de mandar, e a letra maior é uma escolha em Mais.
- **Celular deitado**: o iPhone gira o app instalado, mesmo com o manifesto pedindo em pé. No Início, os três botões ficam numa fileira só e à vista, e em cima vão lado a lado o letreiro, o balão, o personagem e as opções.
- **Teclado aberto**: ele cobre quase metade da tela. A janela de digitar pede só o que falta, o "próximo" leva ao campo seguinte, e o código completo já leva ao botão, para o teclado fechar e o botão aparecer.
- **Contorno de foco** é de quem usa o teclado do computador: com o dedo ele não aparece. O campo e a casa em que se digita têm destaque próprio, que aparece sempre.
- Lista e formulário têm vazio, carregando e erro desenhados, com frase de gente.
- A barra de cima do celular acompanha a cor do alto da tela: parede no Início, na Partida e no pódio, feltro nas outras. No iPhone, com o app instalado, a página começa embaixo da hora (a folga de cima vem zero) e o que fica atrás da hora é uma cor lisa do sistema, onde o app não desenha: por isso o fundo começa liso nessa mesma cor e o desenho dele aparece aos poucos; o que tem textura, como a madeira da mesa, começa e termina dentro da página; e a faixa escurece junto com as janelas. Medidas para testar: 390x797 (iPhone 14) e 402x812 (17 Pro), com folga 0 em cima e 34 embaixo.
- As imagens que o app compartilha, a de abertura do iPhone e a prévia do link usam as mesmas peças.

## Movimento

- Só `transform` e `opacity`, para não pesar em celular antigo.
- Nenhuma animação atrasa um toque.
- Tudo para quando o app vai para o fundo e quando o aparelho pede menos movimento.
- O personagem reage ao jogo: acena ao abrir, espia nos dados, ri no YAM.
- O enfeite que se mexe (neve, luzes, confete) fica por trás do toque: nunca pega um clique.

## Natal

É uma camada por cima do desenho normal: varal de luzes, neve, pinheiro, boneco de neve, gorro e azevinho. Vai de 1º de dezembro a 6 de janeiro e some sozinha no dia 7, pela data do aparelho.

- Quem decide é `epocaDeNatal()`, em `app.js`. O começo do `index.html` faz a mesma conta para a tela já abrir certa.
- Todo enfeite tem a classe `so-natal` (ou `natal-jogo`, na partida). Sem ela, não entra.
- O desenho normal tem que ficar inteiro e bonito sem nenhum enfeite.
