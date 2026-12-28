# Roda o motor Python do ClimaLens (extraído do pyodideWorker.js) fora do navegador,
# com a mesma planilha usada no R, e grava os números no formato da planilha de
# comparação (08). Uso: python3 rodar_worker_python.py worker.js dados.csv itens.csv saida.csv escala_min escala_max [opcoes_json]
# (o arquivo saida.csv.json recebe o resultado completo do motor, usado por conferir_tudo.py)
import sys, json, csv, re
js, f_dados, f_itens, f_saida = sys.argv[1:5]
s_min, s_max = int(sys.argv[5]), int(sys.argv[6])
codigo = open(js, encoding="utf-8").read()
py = codigo.split("String.raw`", 1)[1].split("\n`;", 1)[0]
amb = {}
exec(compile(py, "motor", "exec"), amb)

def ler(p):
    with open(p, encoding="utf-8-sig") as f:
        return list(csv.DictReader(f, delimiter=";"))
dados, itens = ler(f_dados), ler(f_itens)
mapa = {}
nomes_itens = [i["item"] for i in itens]
for c in dados[0].keys():
    if c in nomes_itens or c == "id":
        continue
    mapa[c] = {"tipo": "demo"}
for i in itens:
    mapa[i["item"]] = {"tipo": "dim", "valor": i["dimensao"], "invertida": i["invertida"].lower() == "sim"}
excl = [i["item"] for i in itens if i.get("excluir", "nao").lower() == "sim"]
payload = {"dados": dados, "mapeamento": mapa,
           "opcoes": {"escalaConfig": {"min": s_min, "max": s_max}, "itensExcluidos": excl}}
if len(sys.argv) > 7:
    payload["opcoes"].update(json.loads(sys.argv[7]))
r = json.loads(amb["executar_fase2_agrupamentos"](json.dumps(payload)))
est = amb["ESTADO_SESSAO"]
json.dump(r, open(f_saida + ".json", "w"), ensure_ascii=False, indent=1)

linhas = []
def L(secao, grupo, dim, ind, val):
    if val is None: val = ""
    if isinstance(val, bool): val = "TRUE" if val else "FALSE"
    linhas.append([secao, grupo, dim, ind, str(val)])
g = r["clima_geral"]["indice_global"]
L("geral", "", "", "n_bruto", r["meta"]["n_bruto"])
L("geral", "", "", "n_retido", est["n_retido"])
L("geral", "", "", "n_analise", r["meta"]["n_valido_analise"])
L("geral", "", "", "media_global", g["media"]); L("geral", "", "", "mediana_global", g["mediana"])
L("geral", "", "", "percentual_global_pomp", g["percentual"])
L("geral", "", "", "adm_medio_institucional", g["concordancia_institucional"]["adm_medio"])
for d, v in r["clima_geral"]["dimensoes"].items():
    L("dimensao", "", d, "media", v["media"]); L("dimensao", "", d, "mediana", v["mediana"])
    L("dimensao", "", d, "pomp", v["pomp"]); L("dimensao", "", d, "percentual_favoravel", v["percentual_favoravel"])
    L("dimensao", "", d, "adm", (v["concordancia_global"] or {}).get("adm")); L("dimensao", "", d, "alfa_cronbach", v["psicometria"]["alfa_cronbach"])
for var, info in r["demografia"].items():
    for d, ph in info["post_hoc"].items():
        for ind, k in (("p_valor", "p_value"), ("p_bh", "p_bh"), ("epsilon2", "epsilon2")):
            L("kruskal_wallis", var, d, ind, ph[k])
for c in r["exportacao_completa"]["contrastes"]:
    if not c["avaliado"]: continue
    g_ = f'{c["variavel"]} | {c["categoria_1"]} x {c["categoria_2"]}'
    L("pares", g_, c["fator"], "p_bh_par", c["p_bh"]); L("pares", g_, c["fator"], "significativo", "sim" if c["significativo"] else "não")
for f in r["via_supervisionada_4a"]["folhas_grupos"]:
    p = f["perfil"]
    L("arvore", f["regra_definicao"], "", "n", f["n"])
    L("arvore", f["regra_definicao"], "", "max_abs_delta_cliff", p["max_abs_delta_cliff"])
    L("arvore", f["regra_definicao"], "", "dimensao_mais_distintiva", p["dimensao_mais_distintiva"])
    L("arvore", f["regra_definicao"], "", "grau_indicio", f["grau_evidencia"])
    for d, pd_ in p["dimensoes"].items():
        av = pd_.get("avaliado", True)
        L("arvore_dimensao", f["regra_definicao"], d, "delta_cliff_vs_resto", pd_["delta_cliff_vs_resto"] if av else "não avaliado")
        L("arvore_dimensao", f["regra_definicao"], d, "adm", f["concordancia"]["por_dimensao"][d]["adm"] if av else "não avaliado")
        L("arvore_dimensao", f["regra_definicao"], d, "percentual_favoravel", pd_["percentual_favoravel"] if av else "não avaliado")
def nos(no):
    if no["tipo"] == "divisao":
        L("arvore_divisao", f'{no["variavel_divisao"]}: [{", ".join(no["categorias_esquerda"])}] | [{", ".join(no["categorias_direita"])}]', "", "p_ajustado_sidak", no["p_ajustado_sidak"])
        nos(no["esquerda"]); nos(no["direita"])
nos(r["via_supervisionada_4a"]["arvore_estrutura"])
nv = r["via_nao_supervisionada_4b"]["nivel"]
L("perfis", "", "", "k_escolhido", nv["k_otimo"]); L("perfis", "", "", "silhueta_media", nv["silhueta_media"])
L("perfis", "", "", "leitura_silhueta", nv["silhueta_classificacao"]["rotulo"])
for c in nv["clusters"]:
    L("perfis", c["codigo_curto"], "", "n", c["n"])
for var, c in nv["cruzamento_demografico"].items():
    L("perfis_x_demografia", var, "", "p_valor", c["p_value"]); L("perfis_x_demografia", var, "", "v_cramer", c["v_cramer"])
with open(f_saida, "w", encoding="utf-8", newline="") as f:
    w = csv.writer(f, delimiter=";")
    w.writerow(["secao", "grupo", "dimensao", "indicador", "valor_climalens"])
    w.writerows(linhas)
print("linhas:", len(linhas))
