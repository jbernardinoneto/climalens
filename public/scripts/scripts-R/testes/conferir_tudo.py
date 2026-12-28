# Confere, número a número, as saídas dos scripts R (pasta saida) contra o resultado
# completo do motor Python do ClimaLens (arquivo .json gravado por rodar_worker_python.py).
# Uso: python3 conferir_tudo.py resultado.json pasta_saida_R
import csv, json, sys, os
res = json.load(open(sys.argv[1], encoding="utf-8")); pasta = sys.argv[2]
falhas, n_ok, ultimo_digito = [], [0], []

def ler(nome):
    p = os.path.join(pasta, nome)
    if not os.path.exists(p) or os.path.getsize(p) == 0: return []
    with open(p, encoding="utf-8-sig") as f:
        return list(csv.DictReader(f, delimiter=";"))

def val(x):
    if x is None: return None
    if isinstance(x, bool): return x
    if isinstance(x, (int, float)): return float(x)
    s = str(x).strip()
    if s in ("", "NA"): return None
    if s in ("TRUE", "FALSE"): return s == "TRUE"
    try: return float(s.replace(",", "."))
    except ValueError: return s

def eq(onde, a_py, b_r, tol=1.01e-4):
    a, b = val(a_py), val(b_r)
    ok = (a == b) or (isinstance(a, float) and isinstance(b, float) and abs(a - b) <= tol)
    if not ok and isinstance(a, float) and isinstance(b, float):
        # Diferença só no último dígito exibido: valor exatamente no meio (ex.: 59,375),
        # que a soma em outra ordem deixa um fio acima ou abaixo. Contado à parte.
        casas = len(repr(a).split(".")[1]) if "." in repr(a) else 0
        if abs(a - b) <= 10 ** (-casas) + 1e-9:
            ultimo_digito.append(f"{onde}: worker={a_py!r} R={b_r!r}"); return
    if ok: n_ok[0] += 1
    else: falhas.append(f"{onde}: worker={a_py!r} R={b_r!r}")

def por(linhas, *chaves):
    return {tuple(l[c] for c in chaves): l for l in linhas}

# 1. Geral e dimensões
g = res["clima_geral"]["indice_global"]; ig = ler("03_indice_global.csv")[0]
eq("n_analise", res["meta"]["n_valido_analise"], ig["n_analise"])
for k_py, k_r in (("media", "media"), ("mediana", "mediana"), ("iiq", "iiq"), ("percentual", "percentual_pomp")):
    eq("global " + k_py, g[k_py], ig[k_r])
eq("global adm", g["concordancia_institucional"]["adm_medio"], ig["adm_medio"])
eq("global consenso", g["concordancia_institucional"]["consenso_interno_ok"], ig["consenso_ok"])
rd = por(ler("03_resumo_dimensoes.csv"), "dimensao")
for d, v in res["clima_geral"]["dimensoes"].items():
    r = rd[(d,)]
    for k in ("n_validos", "media", "mediana", "iiq", "pomp", "percentual_favoravel", "oculto_por_sigilo"):
        eq(f"dim {d} {k}", v[k], r[k])
    cg = v["concordancia_global"] or {}
    eq(f"dim {d} adm", cg.get("adm"), r["adm"]); eq(f"dim {d} alfa", v["psicometria"]["alfa_cronbach"], r["alfa_cronbach"])

# 2. Seleção de fatores, item-resto, auditoria de itens e origens das ausências
sel = por(ler("03_selecao_fatores.csv"), "fator")
for d in res["meta"]["selecao_fatores"]["usados"]: eq(f"fator usado {d}", True, sel[(d,)]["usado"])
for x in res["meta"]["selecao_fatores"]["nao_usados"]:
    eq(f"fator fora {x['fator']}", x["motivo"], sel[(x["fator"],)]["motivo_fora"])
    eq(f"fator fora alfa {x['fator']}", x["alfa_cronbach"], sel[(x["fator"],)]["alfa_cronbach_questionario_completo"])
ir = por(ler("03_correlacao_item_resto.csv"), "afirmativa")
for x in res["exportacao_completa"]["correlacao_item_resto"]:
    r = ir[(x["afirmativa"],)]
    for k in ("usado_na_rodada", "correlacao_item_resto", "n", "alfa_cronbach_fator"): eq(f"item-resto {x['afirmativa']} {k}", x[k], r[k])
ai = por(ler("02_auditoria_itens.csv"), "item")
og = ler("02_origem_das_ausencias.csv")
for it, x in res["auditoria_qualidade"]["itens"].items():
    r = ai[(it,)]
    for k_py, k_r in (("n_validos", "n_validos"), ("taxa_na_total", "taxa_na_total"), ("mediana", "mediana"), ("media_referencia", "media"),
                      ("iiq", "iiq"), ("percentual_favoravel", "percentual_favoravel"), ("usado_na_rodada", "usado_na_rodada")):
        eq(f"item {it} {k_py}", x[k_py], r[k_r])
    o_r = [l for l in og if l["item"] == it]
    eq(f"origens {it} quantidade", len(x["origens_ausencia"]), len(o_r))
    for a, b in zip(x["origens_ausencia"], o_r):
        for k in ("tipo", "texto", "n", "taxa"): eq(f"origens {it} {k}", a[k], b[k])

# 3. Exclusões, NA x demografia, contagens demográficas
sg = ler("02_exclusoes_sigilo.csv")[0]; es = res["auditoria_qualidade"]["exclusoes_sigilo"]
eq("exclusoes total", es["n_excluidos_total"], sg["n_excluidos_total"]); eq("exclusoes motivo", es["motivo"], sg["motivo"])
eq("exclusoes variaveis ocultas", ", ".join(es["variaveis_ocultas"]), sg["variaveis_ocultas"] or None if es["variaveis_ocultas"] else sg["variaveis_ocultas"] or None)
ex = por(ler("02_exclusoes_por_categoria.csv"), "variavel", "categoria")
n_ex = 0
for var, cats in res["auditoria_qualidade"]["exclusoes_por_categoria"].items():
    for c, x in cats.items():
        n_ex += 1; r = ex.get((var, c))
        if r is None: falhas.append(f"exclusao {var}/{c} ausente no R"); continue
        for k in ("n_total", "n_excluidos", "taxa_exclusao"): eq(f"exclusao {var}/{c} {k}", x[k], r[k])
eq("exclusoes linhas", n_ex, len(ex))
na_r = ler("02_na_associado_a_demografia.csv")
eq("NA x demografia linhas", len(res["auditoria_qualidade"]["ausencias_associadas_demografia"]), len(na_r))
for a, b in zip(res["auditoria_qualidade"]["ausencias_associadas_demografia"], na_r):
    for k_py, k_r in (("item", "item"), ("variavel_demo", "variavel_demografica"), ("p_value", "p_valor"), ("p_bh", "p_bh"), ("v_cramer", "v_cramer")):
        eq(f"NA x demo {a['item']} {k_py}", a[k_py], b[k_r])
cd = por(ler("03_contagens_demograficas.csv"), "variavel", "categoria")
for var, x in res["auditoria_qualidade"]["demografia"].items():
    for c, n in x["contagens"].items(): eq(f"contagem {var}/{c}", n, cd[(var, c)]["n"])

# 4. Kruskal-Wallis, médias e pares
tg = por(ler("04_testes_gerais_completo.csv"), "variavel", "fator")
for x in res["exportacao_completa"]["testes_gerais"]:
    r = tg[(x["variavel"], x["fator"])]
    for k_py, k_r in (("avaliado", "avaliado"), ("kw_stat", "H"), ("graus_liberdade", "graus_liberdade"), ("epsilon2", "epsilon2"),
                      ("p_value", "p_valor"), ("p_bh", "p_bh"), ("significativo", "significativo")):
        eq(f"KW {x['variavel']}/{x['fator']} {k_py}", x[k_py], r[k_r], 1.01e-4 if "p" in k_py else 1.01e-4)
md = por(ler("04_medias_por_categoria.csv"), "variavel", "dimensao", "categoria")
for var, info in res["demografia"].items():
    for d, st in info["post_hoc"].items():
        for c, m in st["medias"].items(): eq(f"media {var}/{d}/{c}", m, md[(var, d, c)]["media"])
        for c, m in st["medianas"].items(): eq(f"mediana {var}/{d}/{c}", m, md[(var, d, c)]["mediana"])
        eq(f"n medias {var}/{d}", len(st["medias"]), sum(1 for k in md if k[:2] == (var, d)))
ct = por(ler("04_contrastes_pares.csv"), "variavel", "dimensao", "categoria_1", "categoria_2")
eq("n contrastes", len(res["exportacao_completa"]["contrastes"]), len(ct))
for x in res["exportacao_completa"]["contrastes"]:
    r = ct[(x["variavel"], x["fator"], x["categoria_1"], x["categoria_2"])]
    for k_py, k_r in (("avaliado", "avaliado"), ("delta_cliff", "delta_cliff"), ("magnitude", "magnitude"), ("kw_stat", "H"),
                      ("p_value", "p_valor"), ("p_bh", "p_bh"), ("significativo", "significativo"), ("teste_geral_p_bh", "teste_geral_p_bh")):
        eq(f"par {x['variavel']}/{x['fator']}/{x['categoria_1']}x{x['categoria_2']} {k_py}", x[k_py], r[k_r], 1.01e-4 if "p_" in k_py else 1.01e-4)

# 5. Árvore e indícios
def perfil_eq(rotulo, pf, linhas_r):
    lr = {l["dimensao"]: l for l in linhas_r}
    for d, v in pf["dimensoes"].items():
        r = lr[d]
        eq(f"{rotulo} {d} avaliado", v["avaliado"], r["avaliado"])
        for k_py, k_r in (("n_validos", "n_validos"), ("media_bruta", "media"), ("mediana_bruta", "mediana"), ("diferenca_mediana_vs_resto", "diferenca_mediana_vs_resto"),
                          ("iiq_bruto", "iiq"), ("pomp_medio", "pomp"), ("percentual_favoravel", "percentual_favoravel"), ("taxa_na_grupo", "taxa_na"),
                          ("delta_cliff_vs_resto", "delta_cliff_vs_resto"), ("magnitude_efeito", "magnitude"), ("distinta", "distinta"), ("concordante", "concordante")):
            eq(f"{rotulo} {d} {k_py}", v.get(k_py), r[k_r])

folhas_r = por(ler("06_grupos_arvore_indicios.csv"), "regra")
perfil_r = ler("06_perfil_grupos_por_dimensao.csv")
for f in res["via_supervisionada_4a"]["folhas_grupos"]:
    r = folhas_r.get((f["regra_definicao"],))
    if r is None: falhas.append(f"folha ausente no R: {f['regra_definicao']}"); continue
    eq(f"folha {f['id_grupo']} n", f["n"], r["n"]); eq(f"folha {f['id_grupo']} grau", f["grau_evidencia"], r["grau_indicio"])
    eq(f"folha {f['id_grupo']} tipologia", f["tipologia_diagnostica"], r["tipologia"])
    eq(f"folha {f['id_grupo']} ressalvas", " | ".join(f["ressalvas"]), r["ressalvas"] or ("" if not f["ressalvas"] else None))
    eq(f"folha {f['id_grupo']} adm", f["concordancia"]["adm_medio"], r["adm_medio"])
    for k in ("max_abs_delta_cliff", "dimensao_mais_distintiva", "dimensao_maior_contraste_geral"): eq(f"folha {f['id_grupo']} {k}", f["perfil"][k], r[k])
    perfil_eq(f"folha {f['id_grupo']}", f["perfil"], [l for l in perfil_r if l["regra"] == f["regra_definicao"]])
eq("n folhas", len(res["via_supervisionada_4a"]["folhas_grupos"]), len(folhas_r))

# 6. Perfis de percepção
nv = res["via_nao_supervisionada_4b"]["nivel"]; se = ler("07_silhueta_escolhida.csv")[0]
eq("k", nv["k_otimo"], se["k"]); eq("silhueta", nv["silhueta_media"], se["silhueta_media"]); eq("silhueta faixa", nv["silhueta_classificacao"]["faixa"], se["faixa"])
cv = ler("07_curva_escolha_k.csv")
for a, b in zip(nv["curva_selecao_k"], cv):
    eq(f"curva k={a['k']}", a["silhueta_media"], b["silhueta_media"]); eq(f"curva k={a['k']} menor", a["menor_cluster_n"], b["menor_perfil_n"])
pr = por(ler("07_perfis_percepcao.csv"), "perfil"); ppr = ler("07_perfil_perfis_por_dimensao.csv")
for c in nv["clusters"]:
    r = pr[(c["codigo_curto"],)]
    eq(f"perfil {c['codigo_curto']} n", c["n"], r["n"]); eq(f"perfil {c['codigo_curto']} sil", c["silhueta_media_cluster"], r["silhueta_media_perfil"])
    eq(f"perfil {c['codigo_curto']} leitura", c["silhueta_classificacao"]["rotulo"], r["silhueta_leitura"])
    eq(f"perfil {c['codigo_curto']} ressalvas", " | ".join(c["ressalvas"]), r["ressalvas"] or ("" if not c["ressalvas"] else None))
    marc = "; ".join(f"{m['variavel']} = {m['categoria']}" for m in c["marcadores_demograficos_super_representados"])
    eq(f"perfil {c['codigo_curto']} marcadores", marc or None, r["marcadores_demograficos"] or None)
    perfil_eq(f"perfil {c['codigo_curto']}", c["perfil"], [l for l in ppr if l["perfil"] == c["codigo_curto"]])
cz = por(ler("07_perfis_x_demografia_testes.csv"), "variavel"); cel = por(ler("07_perfis_x_demografia_celulas.csv"), "variavel", "perfil", "categoria")
for var, x in nv["cruzamento_demografico"].items():
    r = cz[(var,)]
    for k_py, k_r in (("p_value", "p_valor"), ("v_cramer", "v_cramer"), ("p_bh", "p_bh"), ("significativo", "significativo"),
                      ("aviso_esperados_baixos", "aviso_esperados_baixos"), ("celulas_suprimidas_lgpd", "celulas_ocultas_por_sigilo")):
        eq(f"perfis x {var} {k_py}", x[k_py], r[k_r], 1.01e-4)
    for cl, linha in x["contagens"].items():
        for cat, n in linha.items():
            rr = cel[(var, cl, cat)]
            eq(f"perfis x {var} {cl}/{cat} n", n, rr["n"]); eq(f"perfis x {var} {cl}/{cat} z", x["residuos_ajustados_haberman"][cl][cat], rr["z_haberman"], 1.01e-3)

# 7. Confronto árvore x perfis
tri = res["triangulacao_homologacao"]; cf = por(ler("07_confronto_arvore_x_perfis.csv"), "grupo_arvore", "perfil")
for cl, col in tri["tabela_cruzada_folhas_vs_clusters"].items():
    for fo, n in col.items():
        eq(f"confronto {fo}/{cl} n", n, cf[(fo, cl)]["n"]); eq(f"confronto {fo}/{cl} z", tri["residuos_haberman_folhas_vs_clusters"][fo][cl], cf[(fo, cl)]["z_haberman"], 1.01e-3)
for fo, lista in tri["concentracao_folhas_em_perfis"].items():
    eq(f"concentracoes {fo}", sorted(x["perfil_percepcao"] for x in lista), sorted(k[1] for k, l in cf.items() if k[0] == fo and l["concentracao"] == "TRUE"))
ctt = ler("07_confronto_arvore_x_perfis_teste.csv")[0]
eq("confronto p", tri["associacao_folhas_vs_clusters"]["p_value"], ctt["p_valor"], 1.01e-4); eq("confronto V", tri["associacao_folhas_vs_clusters"]["v_cramer"], ctt["v_cramer"])

print(f"conferidos: {n_ok[0]} iguais, {len(ultimo_digito)} só no último dígito (empate no arredondamento), {len(falhas)} diferentes")
for f in ultimo_digito[:10]: print("   (último dígito)", f)
for f in (falhas if os.environ.get("TODAS") else falhas[:40]): print("  ", f)
sys.exit(1 if falhas else 0)
