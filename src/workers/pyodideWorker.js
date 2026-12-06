import { loadPyodide } from "https://cdn.jsdelivr.net/pyodide/v0.25.0/full/pyodide.mjs";

let motorPyodide = null;

self.onmessage = async (event) => {
    const { tipo, payload } = event.data;

    if (tipo === 'INICIAR_ANALISE') {
        try {
            const { dados, mapeamento, opcoes, estadoLimpeza } = payload;
            const opcoesSeguras = opcoes || {
                metodoMedia: 'respondente',
                metodoPercentual: 'pomp'
            };

            const colunasAtivas = estadoLimpeza?.colunasAtivas || {};
            const linhasAtivas = estadoLimpeza?.linhasAtivas || {};

            // Filtra linhas descartadas e remove colunas descartadas antes de enviar ao Python
            const dadosFiltrados = (dados || [])
                .filter((_, index) => linhasAtivas[index] !== false)
                .map((linha) => {
                    const novaLinha = {};
                    for (const [col, valor] of Object.entries(linha)) {
                        if (colunasAtivas[col] !== false) {
                            novaLinha[col] = valor;
                        }
                    }
                    return novaLinha;
                });

            // Remove do mapeamento qualquer coluna que esteja desmarcada na limpeza
            const mapeamentoFiltrado = {};
            for (const [col, info] of Object.entries(mapeamento || {})) {
                if (colunasAtivas[col] !== false) {
                    mapeamentoFiltrado[col] = info;
                }
            }

            if (!motorPyodide) {
                self.postMessage({ type: 'STATUS', mensagem: 'Iniciando ambiente analítico...', progresso: 10 });
                motorPyodide = await loadPyodide();
                self.postMessage({ type: 'STATUS', mensagem: 'Carregando bibliotecas matemáticas do Python...', progresso: 30 });
                await motorPyodide.loadPackage(["pandas", "numpy", "scipy"]);
            }

            self.postMessage({ type: 'STATUS', mensagem: 'Passo 1/3: Validando escalas e matrizes de distância...', progresso: 50 });

            motorPyodide.globals.set("dados_js", dadosFiltrados);
            motorPyodide.globals.set("mapeamento_js", mapeamentoFiltrado);
            motorPyodide.globals.set("opcoes_js", opcoesSeguras);

            const scriptPython = `
import pandas as pd
import numpy as np
from scipy.stats import kruskal, rankdata, norm
from itertools import combinations
import json
import random

# CONGELAMENTO DE ALEATORIEDADE (REPRODUTIBILIDADE)
np.random.seed(42)
random.seed(42)
N_PERMUTACOES = 9999

def eh_nao_finito(val):
    return isinstance(val, (float, np.floating)) and (np.isnan(val) or np.isinf(val))

# Classe para blindar falhas de conversão Numpy/Python -> JSON
class NumpyEncoder(json.JSONEncoder):
    def default(self, obj):
        if isinstance(obj, np.integer):
            return int(obj)
        if isinstance(obj, (float, np.floating)):
            return None if eh_nao_finito(obj) else float(obj)
        if isinstance(obj, np.ndarray):
            return [None if eh_nao_finito(x) else x for x in obj.tolist()]
        return super(NumpyEncoder, self).default(obj)

# ==============================================================================
# FUNÇÕES AUXILIARES: BASE ORTONORMAL & PERMANOVA EUCLIDIANA ACELERADA
# ==============================================================================

def base_ortonormal(X):
    """
    Retorna base ortonormal Q (n x r) da coluna-espaço de X via SVD
    e o rank efetivo r (estável para colinearidade).
    """
    n = X.shape[0]
    if X.shape[1] == 0:
        return np.zeros((n, 0), dtype=float), 0
    U, s, _ = np.linalg.svd(X, full_matrices=False)
    tol = np.max(X.shape) * np.spacing(np.max(s)) if len(s) > 0 else 1e-12
    rank = int(np.sum(s > tol))
    if rank == 0:
        return np.zeros((n, 0), dtype=float), 0
    return U[:, :rank], rank

def testar_termo_marginal_euclidiano(Y, X_full, X_red, n_perm=N_PERMUTACOES, seed=42):
    """
    Testa significância marginal (Tipo II) comparando X_full vs X_red por
    permutação de resíduos de Freedman-Lane no espaço Euclidiano (n x m).
    Matematicamente equivalente a permutar G_res (n x n), porém muito mais rápido.
    """
    n = Y.shape[0]
    if n == 0 or Y.shape[1] == 0:
        return None

    Y_cent = Y - np.mean(Y, axis=0, keepdims=True)
    Q_full, rank_full = base_ortonormal(X_full)
    Q_red, rank_red = base_ortonormal(X_red)

    df_termo = rank_full - rank_red
    df_res = n - rank_full

    if df_termo <= 0 or df_res <= 0:
        return None

    proj_full = Q_full.T @ Y_cent
    proj_red = Q_red.T @ Y_cent

    ss_full = float(np.sum(proj_full ** 2))
    ss_red = float(np.sum(proj_red ** 2))
    ss_termo = ss_full - ss_red
    ss_total = float(np.sum(Y_cent ** 2))
    ss_res = ss_total - ss_full

    if ss_res <= 1e-12:
        return None

    f_obs = (ss_termo / df_termo) / (ss_res / df_res)

    # Resíduos sob o modelo reduzido (Freedman-Lane) no espaço (n x m)
    R_red = Y_cent - (Q_red @ proj_red)

    if Q_red.shape[1] > 0:
        Q_diff_raw = Q_full - Q_red @ (Q_red.T @ Q_full)
    else:
        Q_diff_raw = Q_full
    Q_diff, _ = base_ortonormal(Q_diff_raw)

    # Pré-aloca matrizes de permutação fora do laço para evitar realocações
    rng = np.random.default_rng(seed)
    conta_maior_igual = 1
    Qt_diff = Q_diff.T
    Qt_full = Q_full.T
    denom_termo = df_termo
    denom_res = df_res

    for _ in range(n_perm):
        perm = rng.permutation(n)
        R_perm = R_red[perm]

        ss_termo_p = float(np.sum((Qt_diff @ R_perm) ** 2))
        ss_res_p = float(np.sum(R_perm ** 2) - np.sum((Qt_full @ R_perm) ** 2))

        if ss_res_p > 1e-12:
            f_perm = (ss_termo_p / denom_termo) / (ss_res_p / denom_res)
            if f_perm >= f_obs - 1e-12:
                conta_maior_igual += 1

    p_valor = conta_maior_igual / (n_perm + 1)

    return {
        "df": int(df_termo),
        "df_res": int(df_res),
        "ss": ss_termo,
        "ss_res": ss_res,
        "pseudo_f": f_obs,
        "p_valor": p_valor
    }

def permutar_unifatorial_euclidiano(Y_sub, labels, unique_labels, f_obs, n_perm=N_PERMUTACOES, seed=42):
    """
    Acelera o teste de permutação da PERMANOVA unifatorial para distância Euclidiana
    usando somas de quadrados por grupo (sum(||Y_g - mean_g||_F^2)).
    """
    n_val, m = Y_sub.shape
    k = len(unique_labels)
    if n_val <= k or k < 2 or m == 0:
        return 1.0

    Y_c = Y_sub - np.mean(Y_sub, axis=0, keepdims=True)
    sst = float(np.sum(Y_c ** 2))
    if sst <= 1e-12:
        return 1.0

    # Pré-indexa grupos na ordem de unique_labels
    indices_grupos = [np.where(labels == g)[0] for g in unique_labels]
    tamanhos = np.array([len(idx) for idx in indices_grupos], dtype=float)
    if np.any(tamanhos == 0):
        return 1.0

    rng = np.random.default_rng(seed)
    conta_maior_igual = 0
    df_entre = k - 1
    df_dentro = n_val - k

    for _ in range(n_perm):
        Y_perm = Y_c[rng.permutation(n_val)]
        ssw_perm = 0.0
        for idx, n_g in zip(indices_grupos, tamanhos):
            bloco = Y_perm[idx]
            media_bloco = np.sum(bloco, axis=0, keepdims=True) / n_g
            diff_bloco = bloco - media_bloco
            ssw_perm += float(np.sum(diff_bloco ** 2))

        if ssw_perm > 1e-12:
            ssa_perm = sst - ssw_perm
            f_perm = (ssa_perm / df_entre) / (ssw_perm / df_dentro)
            if f_perm >= f_obs - 1e-12:
                conta_maior_igual += 1

    return (conta_maior_igual + 1) / (n_perm + 1)

def codificar_fator_soma_zero(vetor_cat):
    """
    Codifica vetor categórico 1D em matriz de contrastes sum-to-zero (n x (k-1)).
    """
    categorias, inverso = np.unique(vetor_cat, return_inverse=True)
    k = len(categorias)
    n = len(vetor_cat)
    if k < 2:
        return np.zeros((n, 0), dtype=float), categorias
    X = np.zeros((n, k - 1), dtype=float)
    for j in range(k - 1):
        X[inverso == j, j] = 1.0
        X[inverso == (k - 1), j] = -1.0
    return X, categorias

def executar_etapa2_aditiva(df_base, Y_base, cols_demo, resultados_unifatoriais=None, min_n_cat=5, n_perm=N_PERMUTACOES):
    """
    Etapa 2: PERMANOVA Multifatorial Aditiva (Tipo II / Marginal) com todas as
    variáveis demográficas válidas simultaneamente.
    """
    if len(cols_demo) < 2 or len(df_base) == 0:
        return {"viavel": False, "motivo": "Menos de 2 variáveis demográficas mapeadas."}

    df_sub = df_base.copy()
    df_sub["_idx_orig"] = np.arange(len(df_sub))

    for col in cols_demo:
        df_sub[col] = df_sub[col].replace(r'^\\s*$', np.nan, regex=True)
    df_sub = df_sub.dropna(subset=cols_demo).copy()

    for col in cols_demo:
        df_sub[col] = df_sub[col].astype(str).str.strip()
        df_sub = df_sub[df_sub[col] != ""]

    while True:
        n_antes = len(df_sub)
        for col in cols_demo:
            contagens = df_sub[col].value_counts()
            cats_ok = contagens[contagens >= min_n_cat].index
            df_sub = df_sub[df_sub[col].isin(cats_ok)]
        if len(df_sub) == n_antes or len(df_sub) == 0:
            break

    vars_validas = [col for col in cols_demo if df_sub[col].nunique() >= 2]
    n_amostra = len(df_sub)

    if n_amostra < 20 or len(vars_validas) < 2:
        return {
            "viavel": False,
            "n_utilizado": int(n_amostra),
            "motivo": f"Amostra conjunta insuficiente ({n_amostra} resp.) após filtrar categorias com n < {min_n_cat}."
        }

    idx = df_sub["_idx_orig"].to_numpy()
    Y_sub = Y_base[idx].astype(float)
    Y_c = Y_sub - np.mean(Y_sub, axis=0, keepdims=True)
    ss_total = float(np.sum(Y_c ** 2))

    intercepto = np.ones((n_amostra, 1), dtype=float)
    blocos_X = {}
    for col in vars_validas:
        X_col, _ = codificar_fator_soma_zero(df_sub[col].to_numpy())
        blocos_X[col] = X_col

    X_full = np.hstack([intercepto] + [blocos_X[c] for c in vars_validas])
    Q_full, rank_full = base_ortonormal(X_full)

    ss_modelo_global = float(np.sum((Q_full.T @ Y_c) ** 2)) if rank_full > 0 else 0.0
    r2_conjunto = ss_modelo_global / ss_total if ss_total > 0 else 0.0

    df_residuo = int(n_amostra - rank_full)
    r2_ajustado = (
        1.0 - ((n_amostra - 1) / df_residuo) * (1.0 - r2_conjunto)
        if df_residuo > 0
        else 0.0
    )

    termos = []
    for col in vars_validas:
        outras = [c for c in vars_validas if c != col]
        X_red = np.hstack([intercepto] + [blocos_X[c] for c in outras])
        res_marginal = testar_termo_marginal_euclidiano(Y_sub, X_full, X_red, n_perm=n_perm)

        X_uni = np.hstack([intercepto, blocos_X[col]])
        res_bruto = testar_termo_marginal_euclidiano(Y_sub, X_uni, intercepto, n_perm=n_perm)

        if res_marginal is not None:
            r2_marginal = res_marginal["ss"] / ss_total if ss_total > 0 else 0.0
            r2_bruto = (res_bruto["ss"] / ss_total) if (res_bruto is not None and ss_total > 0) else None
            p_bruto = res_bruto["p_valor"] if res_bruto is not None else None

            termos.append({
                "variavel": col,
                "df": res_marginal["df"],
                "r2_marginal": round(r2_marginal * 100, 2),
                "pseudo_f": round(res_marginal["pseudo_f"], 3),
                "p_marginal": round(res_marginal["p_valor"], 4),
                "significativo_marginal": bool(res_marginal["p_valor"] < 0.05),
                "r2_bruto": round(r2_bruto * 100, 2) if r2_bruto is not None else None,
                "p_bruto": round(p_bruto, 4) if p_bruto is not None else None
            })

    termos.sort(key=lambda x: x["r2_marginal"], reverse=True)

    return {
        "viavel": True,
        "n_utilizado": int(n_amostra),
        "n_original": int(len(df_base)),
        "retencao_pct": round((n_amostra / len(df_base)) * 100, 1),
        "r2_conjunto_pct": round(r2_conjunto * 100, 2),
        "r2_ajustado_pct": round(r2_ajustado * 100, 2),
        "r2_residuo_pct": round((1.0 - r2_conjunto) * 100, 2),
        "df_residuo": df_residuo,
        "termos": termos
    }

def executar_etapa3_interacoes(df_base, Y_base, D_base, cols_dim, cols_demo, min_n_celula=5, min_retencao=0.65, n_perm=N_PERMUTACOES):
    """
    Etapa 3: PERMANOVA Fatorial 2 a 2 (VarA + VarB + VarA:VarB),
    com correção FDR entre os pares viáveis, PERMDISP nos subgrupos combinados
    e post-hoc por dimensão para interações significativas.
    """
    pares_analisados = []
    n_base = len(df_base)
    if n_base == 0 or len(cols_demo) < 2:
        return pares_analisados

    for var_a, var_b in combinations(cols_demo, 2):
        df_par = df_base.copy()
        df_par["_idx_orig"] = np.arange(len(df_par))
        df_par[var_a] = df_par[var_a].replace(r'^\\s*$', np.nan, regex=True)
        df_par[var_b] = df_par[var_b].replace(r'^\\s*$', np.nan, regex=True)
        df_par = df_par.dropna(subset=[var_a, var_b]).copy()

        if len(df_par) == 0:
            continue

        df_par[var_a] = df_par[var_a].astype(str).str.strip()
        df_par[var_b] = df_par[var_b].astype(str).str.strip()
        df_par = df_par[(df_par[var_a] != "") & (df_par[var_b] != "")]

        df_par["_celula"] = df_par[var_a] + " + " + df_par[var_b]
        contagem_celulas = df_par["_celula"].value_counts()
        celulas_validas = contagem_celulas[contagem_celulas >= min_n_celula].index
        df_par = df_par[df_par["_celula"].isin(celulas_validas)]

        n_par = len(df_par)
        taxa_retencao = n_par / n_base if n_base > 0 else 0.0

        if n_par < 20 or taxa_retencao < min_retencao:
            pares_analisados.append({
                "par": f"{var_a} × {var_b}",
                "var_a": var_a,
                "var_b": var_b,
                "viavel": False,
                "n_utilizado": int(n_par),
                "retencao_pct": round(taxa_retencao * 100, 1),
                "motivo": f"Retenção amostral baixa ({round(taxa_retencao*100, 1)}%) ao remover subgrupos com n < {min_n_celula}."
            })
            continue

        if df_par[var_a].nunique() < 2 or df_par[var_b].nunique() < 2:
            continue

        idx = df_par["_idx_orig"].to_numpy()
        Y_par = Y_base[idx].astype(float)
        Y_c = Y_par - np.mean(Y_par, axis=0, keepdims=True)
        ss_total = float(np.sum(Y_c ** 2))
        D_par = D_base[np.ix_(idx, idx)]

        intercepto = np.ones((n_par, 1), dtype=float)
        Xa, _ = codificar_fator_soma_zero(df_par[var_a].to_numpy())
        Xb, _ = codificar_fator_soma_zero(df_par[var_b].to_numpy())

        colunas_interacao = [
            (Xa[:, i] * Xb[:, j])[:, np.newaxis]
            for i in range(Xa.shape[1])
            for j in range(Xb.shape[1])
        ]
        Xab = np.hstack(colunas_interacao) if colunas_interacao else np.zeros((n_par, 0))

        X_aditivo = np.hstack([intercepto, Xa, Xb])
        X_completo = np.hstack([intercepto, Xa, Xb, Xab])

        res_int = testar_termo_marginal_euclidiano(Y_par, X_completo, X_aditivo, n_perm=n_perm)
        if res_int is None:
            pares_analisados.append({
                "par": f"{var_a} × {var_b}",
                "var_a": var_a,
                "var_b": var_b,
                "viavel": False,
                "n_utilizado": int(n_par),
                "retencao_pct": round(taxa_retencao * 100, 1),
                "motivo": "Células cruzadas insuficientes para estimar a interação."
            })
            continue

        res_a = testar_termo_marginal_euclidiano(Y_par, X_aditivo, np.hstack([intercepto, Xb]), n_perm=n_perm)
        res_b = testar_termo_marginal_euclidiano(Y_par, X_aditivo, np.hstack([intercepto, Xa]), n_perm=n_perm)

        # PERMDISP nos subgrupos combinados (_celula) com fator 1/2 corrigido
        labels_celula = df_par["_celula"].to_numpy()
        unique_celulas = np.unique(labels_celula)
        z_distances = np.zeros(n_par)
        for cel in unique_celulas:
            idx_c = np.where(labels_celula == cel)[0]
            n_c = len(idx_c)
            if n_c > 1:
                D_c = D_par[np.ix_(idx_c, idx_c)]
                sum_d2_ij = np.sum(D_c**2, axis=1) / n_c
                sum_d2_jk = np.sum(D_c**2) / (2 * (n_c**2))
                z2 = sum_d2_ij - sum_d2_jk
                z2[z2 < 0] = 0
                z_distances[idx_c] = np.sqrt(z2)

        z_groups = [z_distances[labels_celula == cel] for cel in unique_celulas]
        try:
            _, p_permdisp = kruskal(*z_groups)
            p_permdisp = float(p_permdisp)
        except:
            p_permdisp = 1.0

        post_hoc_dim = {}
        if res_int["p_valor"] < 0.05:
            p_raw_dims = []
            for dim in cols_dim:
                grupos_dim = [df_par.loc[df_par["_celula"] == cel, dim].values for cel in unique_celulas]
                try:
                    _, p_d = kruskal(*grupos_dim)
                    p_raw_dims.append(float(p_d))
                except:
                    p_raw_dims.append(1.0)
            p_fdr_dims = fdr_correction(p_raw_dims)
            for dim, pr, pf in zip(cols_dim, p_raw_dims, p_fdr_dims):
                post_hoc_dim[dim] = {
                    "p_raw": round(pr, 4),
                    "p_fdr": round(float(pf), 4),
                    "significativo": bool(pf < 0.05)
                }

        perfis_subgrupos = {}
        for nome_celula, grupo_df in df_par.groupby("_celula"):
            perfis_subgrupos[nome_celula] = {
                "n": int(len(grupo_df)),
                "medias": {dim: round(float(grupo_df[dim].mean()), 2) for dim in cols_dim}
            }

        pares_analisados.append({
            "par": f"{var_a} × {var_b}",
            "var_a": var_a,
            "var_b": var_b,
            "viavel": True,
            "n_utilizado": int(n_par),
            "retencao_pct": round(taxa_retencao * 100, 1),
            "n_subgrupos": int(len(perfis_subgrupos)),
            "efeito_a": {
                "r2_pct": round((res_a["ss"] / ss_total) * 100, 2) if (res_a and ss_total > 0) else 0.0,
                "p_valor": round(res_a["p_valor"], 4) if res_a else 1.0
            },
            "efeito_b": {
                "r2_pct": round((res_b["ss"] / ss_total) * 100, 2) if (res_b and ss_total > 0) else 0.0,
                "p_valor": round(res_b["p_valor"], 4) if res_b else 1.0
            },
            "interacao": {
                "df": res_int["df"],
                "r2_pct": round((res_int["ss"] / ss_total) * 100, 2) if ss_total > 0 else 0.0,
                "pseudo_f": round(res_int["pseudo_f"], 3),
                "p_valor": round(res_int["p_valor"], 4),
                "p_fdr": round(res_int["p_valor"], 4),
                "significativa": False
            },
            "permdisp": {
                "p_valor": round(p_permdisp, 4),
                "dispersao_diferente": bool(p_permdisp < 0.05)
            },
            "post_hoc": post_hoc_dim,
            "subgrupos": perfis_subgrupos
        })

    indices_viaveis = [i for i, p in enumerate(pares_analisados) if p.get("viavel")]
    if indices_viaveis:
        p_brutos_int = [pares_analisados[i]["interacao"]["p_valor"] for i in indices_viaveis]
        p_fdr_int = fdr_correction(p_brutos_int)
        for idx_p, p_adj in zip(indices_viaveis, p_fdr_int):
            pares_analisados[idx_p]["interacao"]["p_fdr"] = round(float(p_adj), 4)
            pares_analisados[idx_p]["interacao"]["significativa"] = bool(p_adj < 0.05)
            if p_adj >= 0.05:
                pares_analisados[idx_p]["post_hoc"] = {}

    pares_analisados.sort(
        key=lambda x: (
            x.get("viavel", False),
            x.get("interacao", {}).get("significativa", False),
            x.get("interacao", {}).get("r2_pct", -1)
        ),
        reverse=True
    )

    return pares_analisados

# ==============================================================================
# 1. Preparação de Dados e Limpeza Demográfica (Vetorizado para N Questões)
# ==============================================================================
dados_raw = dados_js.to_py()
map_dict = mapeamento_js.to_py()
opcoes_dict = opcoes_js.to_py() if 'opcoes_js' in globals() else {}

metodo_media = opcoes_dict.get('metodoMedia', 'respondente')         # 'respondente' | 'itens_dimensao'
metodo_percentual = opcoes_dict.get('metodoPercentual', 'pomp')      # 'pomp' | 'proporcional'

df = pd.DataFrame(dados_raw)

total_populacao_bruta = len(df)
colunas_demo = []
dim_map = {}

for col, info in map_dict.items():
    if col not in df.columns:
        continue
    if info['tipo'] == 'demo':
        colunas_demo.append(col)
        df[col] = df[col].replace(r'^\\s*$', np.nan, regex=True)
        if 'agrupamentos' in info and info['agrupamentos']:
            df[col] = df[col].replace(info['agrupamentos'])
    elif info['tipo'] == 'dim':
        dim_nome = info['valor']
        if dim_nome not in dim_map:
            dim_map[dim_nome] = []
        dim_map[dim_nome].append(col)

todas_colunas_questoes = [col for cols in dim_map.values() for col in cols]
if todas_colunas_questoes:
    # Converte todas as colunas de questões de uma única vez
    df[todas_colunas_questoes] = df[todas_colunas_questoes].apply(pd.to_numeric, errors='coerce')

# 1.1 Alfa de Cronbach e Cálculo dos Escores por Dimensão (via arrays NumPy)
colunas_dim_agrupadas = []
alfa_cronbach_resultados = {}
novas_colunas_dim = {}

for dim_nome, cols in dim_map.items():
    mat_itens = df[cols].to_numpy(dtype=float)
    k = len(cols)

    if k > 1:
        mask_completos = ~np.isnan(mat_itens).any(axis=1)
        n_clean = int(np.sum(mask_completos))
        if n_clean > 1:
            mat_clean = mat_itens[mask_completos]
            item_vars = np.var(mat_clean, axis=0, ddof=1)
            t_var = float(np.var(np.sum(mat_clean, axis=1), ddof=1))
            if t_var > 0:
                alfa = float((k / (k - 1)) * (1.0 - (np.sum(item_vars) / t_var)))
                alfa_cronbach_resultados[dim_nome] = {"alfa": round(alfa, 3), "itens": k, "n_validos": n_clean}
            else:
                alfa_cronbach_resultados[dim_nome] = {"alfa": 0.0, "itens": k, "n_validos": n_clean}
        else:
            alfa_cronbach_resultados[dim_nome] = {"alfa": 0.0, "itens": k, "n_validos": 0}
    else:
        n_val_1 = int(np.sum(~np.isnan(mat_itens[:, 0]))) if k == 1 else 0
        alfa_cronbach_resultados[dim_nome] = {"alfa": "N/A", "itens": 1, "n_validos": n_val_1}

    # Média por linha ignorando NaNs sem criar DataFrames intermediários
    n_validos_linha = np.sum(~np.isnan(mat_itens), axis=1)
    soma_linha = np.nansum(mat_itens, axis=1)
    escore_dim = np.where(n_validos_linha > 0, soma_linha / np.maximum(n_validos_linha, 1), np.nan)
    novas_colunas_dim[dim_nome] = escore_dim
    colunas_dim_agrupadas.append(dim_nome)

if novas_colunas_dim:
    df = pd.concat([df, pd.DataFrame(novas_colunas_dim, index=df.index)], axis=1)

def calcular_percentual(media, metodo="pomp"):
    if media is None or media <= 0:
        return 0.0
    if metodo == "proporcional":
        return round(max(0.0, min(100.0, (media / 6.0) * 100.0)), 1)
    return round(max(0.0, min(100.0, ((media - 1.0) / 5.0) * 100.0)), 1)

# 1.2 Panorama Geral do Clima e Matriz de Perfis (Suporte a Respondente vs. Pool de Itens)
df_geral = df.dropna(subset=colunas_dim_agrupadas, how='all').reset_index(drop=True)
n_samples_geral = len(df_geral)

estatisticas_dimensoes = {}
pesos_por_dim = {}
somas_por_dim = {}
ss_por_dim = {}

for dim in colunas_dim_agrupadas:
    cols_itens_dim = dim_map[dim]
    if n_samples_geral > 0 and len(cols_itens_dim) > 0:
        mat_itens_geral = df_geral[cols_itens_dim].to_numpy(dtype=float)
        pesos_por_dim[dim] = np.sum(~np.isnan(mat_itens_geral), axis=1).astype(int)
        somas_por_dim[dim] = np.nansum(mat_itens_geral, axis=1)
        ss_por_dim[dim] = np.nansum(mat_itens_geral ** 2, axis=1)
    else:
        pesos_por_dim[dim] = np.zeros(n_samples_geral, dtype=int)
        somas_por_dim[dim] = np.zeros(n_samples_geral, dtype=float)
        ss_por_dim[dim] = np.zeros(n_samples_geral, dtype=float)

if metodo_media == "itens_dimensao":
    # 1b) MÉDIA POR DIMENSÃO (PONDERADA PELO N DE PERGUNTAS RESPONDIDAS)
    for dim in colunas_dim_agrupadas:
        cols_itens_dim = dim_map[dim]
        mat_itens_geral = df_geral[cols_itens_dim].to_numpy(dtype=float) if n_samples_geral > 0 else np.array([])
        respostas_validas = mat_itens_geral[~np.isnan(mat_itens_geral)]

        arr_dim_resp = df_geral[dim].to_numpy(dtype=float) if n_samples_geral > 0 else np.array([])
        n_resp_dim = int(np.sum(~np.isnan(arr_dim_resp)))
        n_respostas_itens = int(len(respostas_validas))

        m_dim = float(round(np.mean(respostas_validas), 2)) if n_respostas_itens > 0 else 0.0
        dp_dim = float(round(np.std(respostas_validas, ddof=1), 2)) if n_respostas_itens > 1 else 0.0

        estatisticas_dimensoes[dim] = {
            "media": m_dim,
            "dp": dp_dim,
            "n_validos": n_resp_dim,
            "n_respostas_itens": n_respostas_itens,
            "percentual": calcular_percentual(m_dim, metodo_percentual)
        }

    if n_samples_geral > 0 and len(todas_colunas_questoes) > 0:
        mat_todos_itens = df_geral[todas_colunas_questoes].to_numpy(dtype=float)
        todas_respostas_validas = mat_todos_itens[~np.isnan(mat_todos_itens)]
        media_global = float(round(np.mean(todas_respostas_validas), 2)) if len(todas_respostas_validas) > 0 else 0.0
        dp_global = float(round(np.std(todas_respostas_validas, ddof=1), 2)) if len(todas_respostas_validas) > 1 else 0.0
    else:
        media_global = 0.0
        dp_global = 0.0

else:
    # 1a) MÉDIA POR RESPONDENTE (PADRÃO ATUAL)
    if n_samples_geral > 0 and len(colunas_dim_agrupadas) > 0:
        mat_geral_dim = df_geral[colunas_dim_agrupadas].to_numpy(dtype=float)
        n_val_ind = np.sum(~np.isnan(mat_geral_dim), axis=1)
        soma_ind = np.nansum(mat_geral_dim, axis=1)
        escore_individual_geral = np.where(n_val_ind > 0, soma_ind / np.maximum(n_val_ind, 1), np.nan)
        valid_ind = escore_individual_geral[~np.isnan(escore_individual_geral)]
        media_global = float(round(np.mean(valid_ind), 2)) if len(valid_ind) > 0 else 0.0
        dp_global = float(round(np.std(valid_ind, ddof=1), 2)) if len(valid_ind) > 1 else 0.0
    else:
        media_global = 0.0
        dp_global = 0.0

    for dim in colunas_dim_agrupadas:
        arr_dim = df_geral[dim].to_numpy(dtype=float) if n_samples_geral > 0 else np.array([])
        serie_dim = arr_dim[~np.isnan(arr_dim)]
        n_dim = int(len(serie_dim))
        m_dim = float(round(np.mean(serie_dim), 2)) if n_dim > 0 else 0.0
        dp_dim = float(round(np.std(serie_dim, ddof=1), 2)) if n_dim > 1 else 0.0
        estatisticas_dimensoes[dim] = {
            "media": m_dim,
            "dp": dp_dim,
            "n_validos": n_dim,
            "percentual": calcular_percentual(m_dim, metodo_percentual)
        }

df_perfis = pd.DataFrame(index=df_geral.index)
opcoes_filtros = {}

for col in colunas_demo:
    serie_str = df_geral[col].where(df_geral[col].notna(), None)
    serie_formatada = serie_str.apply(
        lambda x: 'Não informado' if (x is None or eh_nao_finito(x) or str(x).strip() == '') else str(x).strip()
    )
    df_perfis[col] = serie_formatada
    cats_unicas = sorted([c for c in serie_formatada.unique().tolist() if c != 'Não informado'])
    if 'Não informado' in serie_formatada.values:
        cats_unicas.append('Não informado')
    opcoes_filtros[col] = cats_unicas

for dim in colunas_dim_agrupadas:
    df_perfis[dim] = df_geral[dim].apply(
        lambda v: round(float(v), 4) if (pd.notna(v) and not eh_nao_finito(v)) else None
    )

registros_base = df_perfis.to_dict(orient='records')
perfis_respondentes = []
for idx_r, row in enumerate(registros_base):
    limpo = {k: (None if eh_nao_finito(v) else v) for k, v in row.items()}
    # Metadados compactos para recálculo exato nos filtros cruzados do front-end
    limpo["_pesos"] = {dim: int(pesos_por_dim[dim][idx_r]) for dim in colunas_dim_agrupadas}
    limpo["_somas"] = {dim: round(float(somas_por_dim[dim][idx_r]), 4) for dim in colunas_dim_agrupadas}
    limpo["_ss"] = {dim: round(float(ss_por_dim[dim][idx_r]), 4) for dim in colunas_dim_agrupadas}
    perfis_respondentes.append(limpo)

# 1.3 Filtro Estrito para Análise Multivariada (PERMANOVA exige vetor completo)
df = df.dropna(subset=colunas_dim_agrupadas).reset_index(drop=True)
n_samples = len(df)
n_num = len(colunas_dim_agrupadas)

# 2. Matriz de Distância Euclidiana (Base para PERMDISP e análises)
num_data = df[colunas_dim_agrupadas].to_numpy(dtype=float) if n_num > 0 and n_samples > 0 else np.zeros((n_samples, 0), dtype=float)

if n_num > 0 and n_samples > 0:
    diff = num_data[:, np.newaxis, :] - num_data[np.newaxis, :, :]
    dist_matrix = np.sqrt(np.sum(diff ** 2, axis=-1))
else:
    dist_matrix = np.zeros((n_samples, n_samples), dtype=float)

def fdr_correction(p_values):
    n = len(p_values)
    if n == 0: return []
    sorted_indices = np.argsort(p_values)
    sorted_p = np.array(p_values)[sorted_indices]
    fdr_p = np.minimum.accumulate((sorted_p * n / np.arange(1, n + 1))[::-1])[::-1]
    fdr_p = np.minimum(fdr_p, 1.0)
    orig_order_fdr = np.zeros(n)
    orig_order_fdr[sorted_indices] = fdr_p
    return orig_order_fdr.tolist()

def calcular_dunn_par_a_par(valores, grupos, categorias):
    n = len(valores)
    ranks = rankdata(valores)

    _, contagens_empates = np.unique(valores, return_counts=True)
    soma_empates = np.sum(contagens_empates**3 - contagens_empates)
    variancia_base = (n * (n + 1) / 12.0) - (soma_empates / (12.0 * (n - 1))) if n > 1 else 0.0

    if variancia_base <= 0:
        return []

    pares = []
    p_brutos = []

    for g1, g2 in combinations(categorias, 2):
        r1 = ranks[grupos == g1]
        r2 = ranks[grupos == g2]
        n1, n2 = len(r1), len(r2)
        if n1 == 0 or n2 == 0:
            continue

        se = np.sqrt(variancia_base * (1.0 / n1 + 1.0 / n2))
        z = abs(np.mean(r1) - np.mean(r2)) / se if se > 0 else 0.0
        p_val = float(2.0 * norm.sf(z))

        pares.append({
            "grupo_a": str(g1),
            "grupo_b": str(g2),
            "z": round(float(z), 3),
            "p_raw": round(p_val, 4)
        })
        p_brutos.append(p_val)

    p_ajustados = fdr_correction(p_brutos)
    for par, p_adj in zip(pares, p_ajustados):
        par["p_adj"] = round(float(p_adj), 4)
        par["significativo"] = bool(p_adj < 0.05)

    pares.sort(key=lambda x: x["p_adj"])
    return pares

# 3. Etapa 1: Análise Supervisionada Unifatorial (PERMANOVA, PERMDISP e Post-Hoc)
MIN_N_CAT = 5
resultados_demo = {}

for col in colunas_demo:
    serie_limpa = df[col].replace(r'^\\s*$', np.nan, regex=True)
    valid_mask_inicial = serie_limpa.notna()
    serie_texto_inicial = serie_limpa.loc[valid_mask_inicial].astype(str).str.strip()
    serie_texto_inicial = serie_texto_inicial[serie_texto_inicial != ""]

    contagens_iniciais = serie_texto_inicial.value_counts()
    cats_validas = contagens_iniciais[contagens_iniciais >= MIN_N_CAT].index.tolist()
    cats_omitidas = {
        str(cat): int(cnt)
        for cat, cnt in contagens_iniciais[contagens_iniciais < MIN_N_CAT].items()
    }
    n_omitidos = int(sum(cats_omitidas.values()))

    serie_normalizada = pd.Series(index=df.index, dtype=object)
    serie_normalizada.loc[serie_texto_inicial.index] = serie_texto_inicial
    valid_mask = serie_normalizada.isin(cats_validas).to_numpy()

    if len(cats_validas) < 2:
        if len(serie_texto_inicial) < MIN_N_CAT:
            motivo = f"Amostra insuficiente ({len(serie_texto_inicial)} resp.)"
        elif len(contagens_iniciais) < 2:
            cat_unica = str(contagens_iniciais.index[0]) if len(contagens_iniciais) == 1 else "Nenhuma"
            motivo = f"Sem variação (apenas '{cat_unica}')"
        else:
            motivo = f"Menos de 2 categorias com n ≥ {MIN_N_CAT} ({len(cats_omitidas)} omitida(s))"

        resultados_demo[col] = {
            "r2": 0.0,
            "p_permanova": 1.0,
            "significativo": False,
            "p_permdisp": 1.0,
            "dispersao_diferente": False,
            "post_hoc": {},
            "categorias": list(map(str, cats_validas)),
            "contagens": {},
            "medias": {},
            "n_utilizado": int(np.sum(valid_mask)),
            "n_omitidos": n_omitidos,
            "categorias_omitidas": cats_omitidas,
            "motivo_exclusao": motivo
        }
        continue

    labels = serie_normalizada.loc[valid_mask].to_numpy()
    unique_labels = np.unique(labels)

    Y_val = num_data[valid_mask]
    D = dist_matrix[np.ix_(valid_mask, valid_mask)]
    n_val = len(labels)
    k = len(unique_labels)

    Y_val_c = Y_val - np.mean(Y_val, axis=0, keepdims=True)
    sst = float(np.sum(Y_val_c ** 2))
    ssw = 0.0
    for g in unique_labels:
        idx_g = np.where(labels == g)[0]
        if len(idx_g) > 0:
            bloco_g = Y_val_c[idx_g]
            ssw += float(np.sum((bloco_g - np.mean(bloco_g, axis=0, keepdims=True)) ** 2))

    ssa = sst - ssw
    r2 = ssa / sst if sst > 0 else 0.0
    f_obs = 0.0 if (ssw <= 1e-12 or k == 1 or n_val == k) else (ssa / (k - 1)) / (ssw / (n_val - k))

    p_permanova = permutar_unifatorial_euclidiano(
        Y_sub=Y_val,
        labels=labels,
        unique_labels=unique_labels,
        f_obs=f_obs,
        n_perm=N_PERMUTACOES,
        seed=42
    )

    z_distances = np.zeros(n_val)
    for g in unique_labels:
        idx_g = np.where(labels == g)[0]
        n_g = len(idx_g)
        if n_g > 1:
            D_g = D[np.ix_(idx_g, idx_g)]
            sum_d2_ij = np.sum(D_g**2, axis=1) / n_g
            sum_d2_jk = np.sum(D_g**2) / (2 * (n_g**2))
            z2 = sum_d2_ij - sum_d2_jk
            z2[z2 < 0] = 0
            z_distances[idx_g] = np.sqrt(z2)

    z_groups = [z_distances[labels == g] for g in unique_labels]
    try:
        _, p_permdisp = kruskal(*z_groups)
    except:
        p_permdisp = 1.0

    df_valid = df.loc[valid_mask].copy()
    df_valid['_grupo_limpo'] = labels

    post_hoc = {}
    if p_permanova < 0.05:
        p_raw = []
        h_stats = []
        dims = []
        for dim in colunas_dim_agrupadas:
            dim_groups = [df_valid.loc[df_valid['_grupo_limpo'] == g, dim].to_numpy() for g in unique_labels]
            try:
                h_val, p_val = kruskal(*dim_groups)
                h_stats.append(float(h_val))
                p_raw.append(float(p_val))
                dims.append(dim)
            except:
                h_stats.append(0.0)
                p_raw.append(1.0)
                dims.append(dim)

        p_fdr = fdr_correction(p_raw)
        for dim, h_val, pr, pfdr in zip(dims, h_stats, p_raw, p_fdr):
            eta2_h = max(0.0, (h_val - k + 1) / (n_val - k)) if n_val > k else 0.0
            sig_dim = bool(pfdr < 0.05)

            dunn_pares = []
            if sig_dim and k >= 3:
                dunn_pares = calcular_dunn_par_a_par(
                    df_valid[dim].to_numpy(dtype=float),
                    df_valid['_grupo_limpo'].to_numpy(),
                    unique_labels
                )

            post_hoc[dim] = {
                "h_stat": round(h_val, 3),
                "eta2_h": round(float(eta2_h), 4),
                "p_raw": float(pr),
                "p_fdr": float(pfdr),
                "significativo": sig_dim,
                "dunn": dunn_pares
            }

    medias_cat = {}
    contagem_cat = {}
    for g in unique_labels:
        sub_g = df_valid.loc[df_valid['_grupo_limpo'] == g, colunas_dim_agrupadas]
        medias_cat[str(g)] = sub_g.mean().round(2).to_dict()
        contagem_cat[str(g)] = int(len(sub_g))

    resultados_demo[col] = {
        "r2": float(round(r2, 4)),
        "p_permanova": float(round(p_permanova, 4)),
        "significativo": bool(p_permanova < 0.05),
        "p_permdisp": float(round(p_permdisp, 4)),
        "dispersao_diferente": bool(p_permdisp < 0.05),
        "post_hoc": post_hoc,
        "categorias": list(map(str, unique_labels)),
        "contagens": contagem_cat,
        "medias": medias_cat,
        "n_utilizado": int(n_val),
        "n_omitidos": n_omitidos,
        "categorias_omitidas": cats_omitidas
    }

# 3.1 Etapa 2: PERMANOVA Multifatorial Aditiva (Modelo Global - Tipo II)
modelo_aditivo = executar_etapa2_aditiva(
    df_base=df,
    Y_base=num_data,
    cols_demo=colunas_demo,
    resultados_unifatoriais=resultados_demo,
    min_n_cat=5,
    n_perm=N_PERMUTACOES
)

# 3.2 Etapa 3: PERMANOVA Fatorial 2 a 2 com Interação (VarA + VarB + VarA:VarB)
interacoes_2a2 = executar_etapa3_interacoes(
    df_base=df,
    Y_base=num_data,
    D_base=dist_matrix,
    cols_dim=colunas_dim_agrupadas,
    cols_demo=colunas_demo,
    min_n_celula=5,
    min_retencao=0.65,
    n_perm=N_PERMUTACOES
)

# 4. Retorno Consolidado
resultado = {
    "status": "sucesso",
    "n_permutacoes": int(N_PERMUTACOES),
    "total_populacao": int(n_samples),
    "total_populacao_geral": int(n_samples_geral),
    "total_bruto": int(total_populacao_bruta),
    "opcoes_calculo": {
        "metodoMedia": metodo_media,
        "metodoPercentual": metodo_percentual
    },
    "demografia": resultados_demo,
    "modelo_aditivo": modelo_aditivo,
    "interacoes_2a2": interacoes_2a2,
    "dimensoes_avaliadas": colunas_dim_agrupadas,
    "media_geral": df[colunas_dim_agrupadas].mean().round(2).to_dict() if n_samples > 0 else {},
    "media_geral_clima": {d: v["media"] for d, v in estatisticas_dimensoes.items()},
    "alfa_cronbach": alfa_cronbach_resultados,
    "panorama_geral": {
        "media_global": media_global,
        "dp_global": dp_global,
        "percentual_global": calcular_percentual(media_global, metodo_percentual),
        "estatisticas_dimensoes": estatisticas_dimensoes,
        "opcoes_filtros": opcoes_filtros
    },
    "perfis_respondentes": perfis_respondentes
}

json.dumps(resultado, cls=NumpyEncoder, allow_nan=False)
      `;

            self.postMessage({ type: 'STATUS', mensagem: 'Passo 2/3: Executando PERMANOVA unifatorial, multifatorial e testes de dispersão...', progresso: 75 });
            const resultadoJSON = await motorPyodide.runPythonAsync(scriptPython);
            self.postMessage({ type: 'STATUS', mensagem: 'Passo 3/3: Finalizando relatório...', progresso: 95 });
            self.postMessage({ type: 'SUCESSO', payload: JSON.parse(resultadoJSON) });

        } catch (erro) {
            self.postMessage({ type: 'ERRO', payload: String(erro) });
        }
    }
};