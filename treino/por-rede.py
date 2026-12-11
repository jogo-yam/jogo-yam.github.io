# Põe uma rede treinada dentro do dica.js (é a rede que o app usa).
# python treino/por-rede.py treino/rede-compacta.txt  (a saída do treino/compactar.js)
import sys, re
texto = open(sys.argv[1], encoding="utf-8").read().strip()
assert re.fullmatch(r"(q16:)?[A-Za-z0-9+/=]+", texto)
p = "dica.js"; s = open(p, encoding="utf-8", newline="").read()
nl = "\r\n" if "\r\n" in s else "\n"
marca = "  const REDE = \""
if marca in s:
    a = s.index(marca); b = s.index("\";", a)
    s = s[:a] + marca + texto + s[b:]
else:
    antes = "  const Dica = { N, COLS,"
    assert s.count(antes) == 1
    bloco = ("  // A rede que o app usa (treinada com treino/treinar-rede.js e posta aqui por\n"
             "  // treino/por-rede.py), em Float32 base64.\n"
             + marca + texto + "\";\n"
             "  let notaPronta = null;\n"
             "  const notaPadrao = () => notaPronta || (notaPronta = notaDaRede(redeDeTexto(REDE)));\n\n").replace("\n", nl)
    s = s.replace(antes, bloco + antes)
    s = s.replace("NF, NH, caracteristicas, avaliarRede, redeDeTexto, notaDaRede };", "NF, NH, caracteristicas, avaliarRede, redeDeTexto, notaDaRede, notaPadrao };")
open(p, "w", encoding="utf-8", newline="").write(s)
print("rede posta:", len(texto), "caracteres")
