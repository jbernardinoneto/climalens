import { loadPyodide } from "https://cdn.jsdelivr.net/pyodide/v0.27.2/full/pyodide.mjs";

const PYODIDE_INDEX_URL = "https://cdn.jsdelivr.net/pyodide/v0.27.2/full/";
const PACOTES_CIENTIFICOS = ["numpy", "scipy", "pandas", "scikit-learn"];

let motorPyodide = null;
let promessaInicializacao = null;

/**
 * Script Python embarcado via String.raw para preservar expressões regulares
 * sem interferência de escape do JavaScript.
 */
const SCRIPT_MOTOR_ESTATISTICO = String.raw`
import gc
import json
import math
import re
import unicodedata
import warnings
import numpy as np
import pandas as pd
from scipy import stats, linalg
from scipy.cluster.hierarchy import linkage, fcluster
from scipy.spatial.distance import squareform
from sklearn.ensemble import RandomForestRegressor
from sklearn.mixture import GaussianMixture
from sklearn.metrics import (
    silhouette_samples,
    silhouette_score,
    adjusted_rand_score,
    normalized_mutual_info_score,
)

warnings.filterwarnings("ignore")

ESTADO_SESSAO = {}
# Regras de leitura das respostas (decisões de 08/12/2026):
# - só vale número puro que esteja na lista de opções da escala do questionário;
# - número com rótulo ("5 - Concordo totalmente") não é aceito;
# - nenhum texto recebe valor: todo texto e todo branco viram NA, sem distinção de tipo;
# - número fora da lista de opções vira NA e gera aviso (a base não é corrigida).
REGEX_NUMERO_PURO = re.compile(r"^[+-]?\d+(?:[.,]\d+)?$")


def emitir_progresso(mensagem, progresso):
    try:
        reportar_progresso_js(str(mensagem), int(progresso))
    except Exception:
        pass


def sanitizar_json(obj):
    if obj is None:
        return None
    if isinstance(obj, (bool, np.bool_)):
        return bool(obj)
    if isinstance(obj, (int, np.integer)):
        return int(obj)
    if isinstance(obj, (float, np.floating)):
        val = float(obj)
        if math.isnan(val) or math.isinf(val):
            return None
        return round(val, 6)
    if isinstance(obj, np.ndarray):
        return [sanitizar_json(x) for x in obj.tolist()]
    if isinstance(obj, (list, tuple)):
        return [sanitizar_json(x) for x in obj]
    if isinstance(obj, dict):
        return {str(k): sanitizar_json(v) for k, v in obj.items()}
    return str(obj)


def normalizar_texto(val):
    if val is None:
        return ""
    s = str(val).strip()
    if not s or s.lower() in ("nan", "none", "null", "undefined"):
        return ""
    s_norm = unicodedata.normalize("NFKD", s)
    s_ascii = "".join(c for c in s_norm if not unicodedata.combining(c))
    s_limpo = re.sub(r"\s+", " ", s_ascii.lower()).strip()
    return s_limpo


def parametrizar_opcoes(opcoes_raw):
    padrao = {
        "metodoMedia": "respondente",        # 'respondente' | 'itens_dimensao'
        "metodoPercentual": "pomp",          # 'pomp' | 'proporcional'
        "corte_na_item": 0.20,               # Apenas ALERTA de item com muito NA (não exclui automaticamente)
        "excluirItensAcimaCorteNA": False,   # True reativa a exclusão automática por item
        "min_itens_dim": 0.50,               # Mín. de itens válidos para calcular escore da dimensão
        "corte_na_resp": 0.50,               # Máx. de NA por respondente (todo NA conta: texto, branco, fora da escala)
        "n_min_fusao_demo": 5,               # Alerta de categoria demográfica rara
        "n_min_lgpd": 10,                    # Tamanho mínimo de folha, cluster, célula e divulgação
        "alpha_sig": 0.05,                   # Nível de significância global
        "corte_awg": 0.70,                   # Corte de concordância intragrupo, aplicado a rwg(j) e awg
        "corte_delta_cliff": 0.28,           # Tamanho de efeito mínimo (a decidir: 0,28 ou 0,33)
        "corte_jaccard": 0.75,               # Estabilidade mínima por reamostragem
        "k_min": 2,
        "k_max": 6,
        "n_perm": 999,                       # Permutações (PERMANOVA, árvore, Hopkins nulo)
        "n_boot": 200,                       # Reamostras de estabilidade e IC
        "fracao_subamostra": 0.80,           # Subamostragem sem reposição para estabilidade
        "semente": 2026,
        "exportarMicrodados": False,         # True devolve uma linha por pessoa (risco LGPD)
        # escalaConfig: { "opcoes": [1, 2, 3, 4, 5], "corte_favoravel": 4 (opcional) }
        "escalaConfig": None,
        "itensExcluidos": [],
        "itensInvertidosExtras": [],
        "fusoesDemograficas": {},            # { col_demo: { cat_antiga: cat_nova } }
        "kForcadoNivel": None,
        "kForcadoFormato": None,
    }
    if isinstance(opcoes_raw, dict):
        for k, v in opcoes_raw.items():
            if v is not None:
                padrao[k] = v
        # Compatibilidade: nome antigo do corte por respondente
        if opcoes_raw.get("corte_branco_resp") is not None and opcoes_raw.get("corte_na_resp") is None:
            padrao["corte_na_resp"] = opcoes_raw["corte_branco_resp"]
    return padrao


# ==============================================================================
# ETAPA 1: LEITURA ESTRITA DA ESCALA (SÓ NÚMEROS DA LISTA DE OPÇÕES) E GOVERNANÇA
# ==============================================================================

def ler_opcoes_escala(escala_cfg):
    """Valida a lista de opções da escala informada pelo app (ex.: [1, 2, 3, 4, 5, 6])."""
    escala_cfg = escala_cfg or {}
    opcoes = escala_cfg.get("opcoes")
    if not isinstance(opcoes, (list, tuple)) or len(opcoes) < 2:
        raise ValueError(
            "Informe a escala do questionário em opcoes.escalaConfig.opcoes, "
            "com todas as opções de resposta (ex.: [1, 2, 3, 4, 5])."
        )
    valores = []
    for v in opcoes:
        try:
            f = float(str(v).replace(",", "."))
        except Exception:
            raise ValueError(f"Opção de escala inválida: {v!r}. Use apenas números.")
        if not f.is_integer():
            raise ValueError(f"Opção de escala {v!r} não é inteira.")
        valores.append(f)
    valores = sorted(set(valores))
    consecutiva = all(valores[i + 1] - valores[i] == 1.0 for i in range(len(valores) - 1))
    if not consecutiva:
        raise ValueError(
            "As opções da escala devem ser inteiros consecutivos (ex.: 0 a 5 ou 1 a 6), "
            "pois inversão de itens, POMP e concordância usam o menor e o maior valor."
        )
    return valores


def classificar_valor(val, opcoes_set):
    """
    Retorna (nota_ou_nan, fora_da_escala).
    Só número puro presente na lista de opções vira nota; todo o resto vira NaN.
    fora_da_escala = True quando era um número puro que não está na lista.
    """
    if val is None or isinstance(val, bool):
        return np.nan, False
    if isinstance(val, (int, float, np.integer, np.floating)):
        v = float(val)
        if math.isnan(v):
            return np.nan, False
        return (v, False) if v in opcoes_set else (np.nan, True)
    s = str(val).strip()
    if not REGEX_NUMERO_PURO.match(s):
        return np.nan, False          # texto (inclui "não se aplica", número com rótulo) ou branco
    v = float(s.replace(",", "."))
    return (v, False) if v in opcoes_set else (np.nan, True)


def codificar_itens_escala_dinamica(df_bruto, cols_dim, itens_invertidos, escala_cfg=None):
    """
    Gera 'df_notas' com notas válidas da escala ou NaN, sem atribuir valor a texto algum.
    Retorna também as máscaras de NA e de números fora da escala (apenas diagnóstico).
    """
    escala_cfg = escala_cfg or {}
    opcoes = ler_opcoes_escala(escala_cfg)
    opcoes_set = set(opcoes)
    s_min, s_max = opcoes[0], opcoes[-1]
    n_categorias = len(opcoes)

    df_notas = pd.DataFrame(index=df_bruto.index, columns=cols_dim, dtype=float)
    mask_fora = pd.DataFrame(False, index=df_bruto.index, columns=cols_dim, dtype=bool)
    avisos_fora = {}
    textos_vistos = {}

    for col in cols_dim:
        invertida = col in itens_invertidos
        notas, fora = [], []
        for v in df_bruto[col].tolist():
            nota, f = classificar_valor(v, opcoes_set)
            if not math.isnan(nota) and invertida:
                nota = (s_max + s_min) - nota
            notas.append(nota)
            fora.append(f)
            if math.isnan(nota) and not f:
                s = normalizar_texto(v)
                if s:
                    textos_vistos[s] = textos_vistos.get(s, 0) + 1
        df_notas[col] = notas
        mask_fora[col] = fora
        n_fora = int(np.sum(fora))
        if n_fora > 0:
            valores = sorted({str(x) for x, fl in zip(df_bruto[col].tolist(), fora) if fl})
            avisos_fora[col] = {"quantidade": n_fora, "valores": valores[:20]}

    if df_notas.notna().sum().sum() == 0:
        raise ValueError(
            "Nenhuma resposta numérica dentro da escala foi encontrada. "
            "Verifique se a base usa números (e não rótulos de texto) e se a escala informada está correta."
        )

    ponto_medio = (s_min + s_max) / 2.0
    if escala_cfg.get("corte_favoravel") is not None:
        corte_favoravel = float(escala_cfg["corte_favoravel"])
    else:
        corte_favoravel = float(math.floor(ponto_medio) + 1)

    mascaras_ausencia = {
        "na": df_notas.isna(),
        "fora_escala": mask_fora,
    }

    # Colunas quase inteiramente em texto indicam base exportada com rótulos
    colunas_quase_texto = [
        c for c in cols_dim
        if df_notas[c].notna().mean() < 0.10
    ]

    info_escala = {
        "min": s_min,
        "max": s_max,
        "opcoes": opcoes,
        "amplitude_categorias": n_categorias,
        "ponto_medio_teorico": ponto_medio,
        "corte_favoravel": corte_favoravel,
        "categorias": list(opcoes),
        "sigma_eu2_uniforme": (n_categorias ** 2 - 1.0) / 12.0,
        "corte_adm_critico": n_categorias / 6.0,
        "avisos_fora_da_escala": avisos_fora,
        "textos_convertidos_em_na": dict(sorted(textos_vistos.items(), key=lambda x: -x[1])[:30]),
        "colunas_quase_so_texto": colunas_quase_texto,
        "itens_invertidos_aplicados": sorted(list(itens_invertidos)),
    }
    return df_notas, mascaras_ausencia, info_escala



def preparar_demografia(df_bruto, cols_demo, mapeamento, fusoes_extras, n_min_fusao, n_min_lgpd):
    df_demo = pd.DataFrame(index=df_bruto.index)
    auditoria_demo = {}

    for col in cols_demo:
        agrup_map = (mapeamento.get(col) or {}).get("agrupamentos") or {}
        fusao_extra_col = (fusoes_extras or {}).get(col) or {}

        vals_limpos = []
        for val in df_bruto[col].tolist():
            s_orig = "" if val is None or (isinstance(val, float) and math.isnan(val)) else str(val).strip()
            s_norm = normalizar_texto(s_orig)
            if not s_norm:
                rotulo = "Prefiro não informar / Em branco"
            elif re.search(r"(prefiro nao|nao informar|nao responder|recusa)", s_norm):
                rotulo = "Prefiro não informar"
            else:
                rotulo = agrup_map.get(s_orig, s_orig)

            if rotulo in fusao_extra_col:
                rotulo = fusao_extra_col[rotulo]
            vals_limpos.append(rotulo)

        serie_demo = pd.Series(vals_limpos, index=df_bruto.index, dtype="object")
        contagens = serie_demo.value_counts().to_dict()

        cats_menor_fusao = [k for k, c in contagens.items() if c < n_min_fusao]
        cats_alerta_lgpd = [k for k, c in contagens.items() if n_min_fusao <= c < n_min_lgpd]

        df_demo[col] = serie_demo
        auditoria_demo[col] = {
            "contagens": contagens,
            "n_categorias": len(contagens),
            "categorias_abaixo_fusao": cats_menor_fusao,
            "categorias_alerta_lgpd": cats_alerta_lgpd,
        }

    return df_demo, auditoria_demo


def teste_associacao_contingencia(tab_np, rng, n_sim=1999):
    """
    Calcula p-valor exato/Monte Carlo e V de Cramér para tabelas de contingência
    mesmo com células pequenas ou zeros estruturais.
    """
    linhas_validas = tab_np.sum(axis=1) > 0
    cols_validas = tab_np.sum(axis=0) > 0
    tab = tab_np[linhas_validas][:, cols_validas]
    r, c = tab.shape
    n_tot = int(tab.sum())
    if r < 2 or c < 2 or n_tot < 5:
        return 1.0, 0.0, 0.0

    if r == 2 and c == 2:
        _, p_val = stats.fisher_exact(tab)
        chi2, _, _, _ = stats.chi2_contingency(tab, correction=False)
    else:
        chi2, p_asymp, _, esperados = stats.chi2_contingency(tab, correction=False)
        if np.any(esperados < 5.0):
            soma_linhas = tab.sum(axis=1).astype(int)
            soma_cols = tab.sum(axis=0).astype(int)
            vetor_cols = np.repeat(np.arange(c), soma_cols)
            esperados_mc = np.outer(soma_linhas, soma_cols) / float(n_tot)
            conta_maior = 0
            cortes = np.cumsum(soma_linhas)[:-1]
            for _ in range(n_sim):
                perm = rng.permutation(vetor_cols)
                blocos = np.split(perm, cortes)
                obs_sim = np.zeros((r, c), dtype=float)
                for i_b, bl in enumerate(blocos):
                    obs_sim[i_b] = np.bincount(bl, minlength=c)
                chi2_sim = np.sum((obs_sim - esperados_mc) ** 2 / np.maximum(esperados_mc, 1e-12))
                if chi2_sim >= chi2 - 1e-12:
                    conta_maior += 1
            p_val = (conta_maior + 1.0) / (n_sim + 1.0)
        else:
            p_val = float(p_asymp)

    denom = n_tot * (min(r - 1, c - 1))
    v_cramer = math.sqrt(max(0.0, chi2 / denom)) if denom > 0 else 0.0
    return float(p_val), float(v_cramer), float(chi2)


# ==============================================================================
# ETAPA 2: MATRIZ POLICÓRICA (MEHLER), ÔMEGA, MOKKEN, DIF E DUPLO ESCORE
# ==============================================================================

def _hermite_probabilista(x, grau_max):
    """Avalia polinômios de Hermite He_0 .. He_{grau_max} em vetor x."""
    he = np.zeros((grau_max + 1, len(x)), dtype=float)
    he[0] = 1.0
    if grau_max >= 1:
        he[1] = x
    for k in range(2, grau_max + 1):
        he[k] = x * he[k - 1] - (k - 1) * he[k - 2]
    return he


def correlacao_policorica_par(x, y, categorias):
    """
    Estima correlação policórica exata via expansão de Hermite-Mehler vetorizada
    sobre os pares observados (desconsiderando NaN par-a-par).
    """
    mascara = (~np.isnan(x)) & (~np.isnan(y))
    xv = x[mascara]
    yv = y[mascara]
    n = len(xv)
    if n < 10:
        return np.nan  # pares insuficientes: tratado e contado em matriz_policorica_bloco

    k = len(categorias)
    mapa_idx = {cat: i for i, cat in enumerate(categorias)}
    xi = np.array([mapa_idx.get(v, 0) for v in xv], dtype=int)
    yi = np.array([mapa_idx.get(v, 0) for v in yv], dtype=int)

    if np.all(xi == xi[0]) or np.all(yi == yi[0]):
        return 0.0

    tab = np.zeros((k, k), dtype=float)
    np.add.at(tab, (xi, yi), 1.0)

    linhas_ativas = tab.sum(axis=1) > 0
    cols_ativas = tab.sum(axis=0) > 0
    tab = tab[linhas_ativas][:, cols_ativas]
    r_cat, c_cat = tab.shape
    if r_cat < 2 or c_cat < 2:
        return 0.0

    tab_suave = tab + (0.5 / (r_cat * c_cat))
    n_suave = tab_suave.sum()

    cum_r = np.cumsum(tab_suave.sum(axis=1))[:-1] / n_suave
    cum_c = np.cumsum(tab_suave.sum(axis=0))[:-1] / n_suave
    tau_r = stats.norm.ppf(np.clip(cum_r, 1e-6, 1.0 - 1e-6))
    tau_c = stats.norm.ppf(np.clip(cum_c, 1e-6, 1.0 - 1e-6))

    M = 24
    he_r = _hermite_probabilista(tau_r, M - 1)
    he_c = _hermite_probabilista(tau_c, M - 1)
    phi_r = stats.norm.pdf(tau_r)
    phi_c = stats.norm.pdf(tau_c)
    Phi_r = cum_r
    Phi_c = cum_c

    grade_rho = np.linspace(-0.96, 0.96, 193)
    ns = np.arange(1, M + 1, dtype=float)
    fatoriais = np.array([math.factorial(int(m)) for m in ns], dtype=float)
    potencias_rho = (grade_rho[:, None] ** ns[None, :]) / fatoriais[None, :]

    termos_r = he_r * phi_r[None, :]
    termos_c = he_c * phi_c[None, :]
    correcao = np.einsum("gm,mi,mj->gij", potencias_rho, termos_r, termos_c)
    base_indep = np.outer(Phi_r, Phi_c)[None, :, :]
    cdf_int = np.clip(base_indep + correcao, 0.0, 1.0)

    G = len(grade_rho)
    cdf_full = np.zeros((G, r_cat + 1, c_cat + 1), dtype=float)
    cdf_full[:, -1, 1:-1] = Phi_c[None, :]
    cdf_full[:, 1:-1, -1] = Phi_r[None, :]
    cdf_full[:, -1, -1] = 1.0
    cdf_full[:, 1:-1, 1:-1] = cdf_int

    probs = (
        cdf_full[:, 1:, 1:]
        - cdf_full[:, :-1, 1:]
        - cdf_full[:, 1:, :-1]
        + cdf_full[:, :-1, :-1]
    )
    probs = np.maximum(probs, 1e-12)
    loglik = np.einsum("ij,gij->g", tab, np.log(probs))
    idx_max = int(np.argmax(loglik))
    rho_otimo = float(grade_rho[idx_max])

    if 0 < idx_max < G - 1:
        y0, y1, y2 = loglik[idx_max - 1], loglik[idx_max], loglik[idx_max + 1]
        denom = (y0 - 2.0 * y1 + y2)
        if abs(denom) > 1e-12:
            passo = grade_rho[1] - grade_rho[0]
            delta = 0.5 * (y0 - y2) / denom
            rho_otimo = float(np.clip(rho_otimo + delta * passo, -0.98, 0.98))

    return rho_otimo


def matriz_policorica_bloco(df_bloco, categorias):
    cols = list(df_bloco.columns)
    p = len(cols)
    R = np.eye(p, dtype=float)
    arr = df_bloco.to_numpy(dtype=float)
    pares_insuf = []
    for i in range(p):
        for j in range(i + 1, p):
            rij = correlacao_policorica_par(arr[:, i], arr[:, j], categorias)
            if rij is None or (isinstance(rij, float) and math.isnan(rij)):
                pares_insuf.append([cols[i], cols[j]])
                rij = 0.0
            R[i, j] = rij
            R[j, i] = rij
    matriz_policorica_bloco.ultimos_pares_insuficientes = pares_insuf

    autovalores, autovetores = linalg.eigh(R)
    if np.any(autovalores < 1e-4):
        autovalores = np.maximum(autovalores, 1e-4)
        R_psd = autovetores @ np.diag(autovalores) @ autovetores.T
        d = np.sqrt(np.diag(R_psd))
        R = R_psd / np.outer(d, d)
        np.fill_diagonal(R, 1.0)
    return R


def validar_bloco_psicometrico(df_bloco, categorias):
    """
    Verificação de unidimensionalidade ordinal (1 fator por eixo principal iterado,
    aproximação de ULS, sobre a matriz policórica). Não substitui a AFC com WLSMV.
    Alfa Ordinal, Ômega de McDonald Ordinal e Coeficiente H de Escalabilidade de Mokken.
    """
    cols = list(df_bloco.columns)
    p = len(cols)
    arr = df_bloco.to_numpy(dtype=float)

    if p < 2:
        return {
            "n_itens": p,
            "alfa_ordinal": None,
            "omega_ordinal": None,
            "h_mokken": None,
            "srmr": None,
            "cargas_fatoriais": {cols[0]: 1.0} if p == 1 else {},
            "h_itens": {},
            "itens_alerta_inversao": [],
        }

    R = matriz_policorica_bloco(df_bloco, categorias)
    pares_insuficientes = list(getattr(matriz_policorica_bloco, "ultimos_pares_insuficientes", []))

    # 1. Alfa Ordinal
    soma_r = R.sum()
    r_medio = (soma_r - p) / (p * (p - 1))
    alfa_ord = (p * r_medio) / (1.0 + (p - 1) * r_medio) if (1.0 + (p - 1) * r_medio) > 1e-9 else 0.0

    # 2. Fatoração Confirmatória Unidimensional ULS Iterativa (1 Fator)
    comunalidades = np.clip(np.max(np.abs(R - np.eye(p)), axis=1), 0.1, 0.9)
    cargas = np.zeros(p, dtype=float)
    for _ in range(60):
        R_red = R.copy()
        np.fill_diagonal(R_red, comunalidades)
        vals, vecs = linalg.eigh(R_red)
        val_max = max(float(vals[-1]), 1e-6)
        vec_max = vecs[:, -1]
        if np.sum(vec_max) < 0:
            vec_max = -vec_max
        novas_cargas = np.clip(vec_max * math.sqrt(val_max), -0.995, 0.995)
        novas_com = novas_cargas ** 2
        if np.max(np.abs(novas_com - comunalidades)) < 1e-6:
            cargas = novas_cargas
            break
        cargas = novas_cargas
        comunalidades = novas_com

    unicidades = np.maximum(1.0 - cargas ** 2, 1e-4)
    soma_cargas = float(np.sum(cargas))
    omega_ord = (soma_cargas ** 2) / ((soma_cargas ** 2) + float(np.sum(unicidades)))

    R_reprod = np.outer(cargas, cargas)
    np.fill_diagonal(R_reprod, 1.0)
    mask_off = ~np.eye(p, dtype=bool)
    residuos = R[mask_off] - R_reprod[mask_off]
    srmr = float(math.sqrt(np.mean(residuos ** 2)))
    gl_afc = int(p * (p - 1) // 2 - p)

    # 3. Escalabilidade H de Mokken par-a-par sobre respostas válidas
    cov_obs = np.zeros((p, p), dtype=float)
    cov_max = np.zeros((p, p), dtype=float)
    for i in range(p):
        for j in range(i + 1, p):
            m_ij = (~np.isnan(arr[:, i])) & (~np.isnan(arr[:, j]))
            if np.sum(m_ij) >= 10:
                xi = arr[m_ij, i]
                xj = arr[m_ij, j]
                c_ij = float(np.cov(xi, xj, ddof=1)[0, 1])
                c_max = float(np.cov(np.sort(xi), np.sort(xj), ddof=1)[0, 1])
                cov_obs[i, j] = cov_obs[j, i] = c_ij
                cov_max[i, j] = cov_max[j, i] = max(c_max, 0.0)

    soma_cov_max_total = float(cov_max.sum())
    h_total = float(cov_obs.sum() / soma_cov_max_total) if soma_cov_max_total > 1e-9 else 0.0

    h_itens = {}
    alertas_inversao = []
    for idx, c_nome in enumerate(cols):
        denom_i = float(cov_max[idx].sum())
        hi = float(cov_obs[idx].sum() / denom_i) if denom_i > 1e-9 else 0.0
        h_itens[c_nome] = round(hi, 4)
        if cargas[idx] < 0.0 or hi < 0.0:
            alertas_inversao.append(c_nome)

    return {
        "n_itens": p,
        "gl_afc": gl_afc,
        "modelo_saturado_3_itens": (p == 3),
        "alfa_ordinal": round(float(alfa_ord), 4),
        "omega_ordinal": round(float(omega_ord), 4),
        "h_mokken": round(float(h_total), 4),
        "srmr": round(srmr, 4) if p >= 4 else 0.0,
        "cargas_fatoriais": {cols[i]: round(float(cargas[i]), 4) for i in range(p)},
        "h_itens": h_itens,
        "itens_alerta_inversao": alertas_inversao,
        "pares_com_menos_de_10_respostas": pares_insuficientes,
        "metodo": "verificacao_unidimensionalidade_1_fator_ULS_aproximado",
        "observacao": "Não é AFC com estimador WLSMV: sem erros-padrão, CFI, TLI ou RMSEA.",
    }


def testar_dif_itens(df_notas, mapa_dim_itens, df_demo, alpha_sig=0.05):
    """
    Triagem de Funcionamento Diferencial do Item (DIF) por regressão linear sobre postos,
    controlando pelo escore restante da dimensão (p ajustado + Delta R² >= 0.035).
    Não substitui a regressão logística ordinal.
    """
    alertas_dif = []
    for dim, cols_bloco in mapa_dim_itens.items():
        if len(cols_bloco) < 3:
            continue
        mat = df_notas[cols_bloco].to_numpy(dtype=float)
        for idx_item, item_nome in enumerate(cols_bloco):
            y_item = mat[:, idx_item]
            resto = np.delete(mat, idx_item, axis=1)
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                escore_resto = np.nanmean(resto, axis=1)

            m_val = (~np.isnan(y_item)) & (~np.isnan(escore_resto))
            if np.sum(m_val) < 30:
                continue

            y_r = stats.rankdata(y_item[m_val])
            s_r = stats.rankdata(escore_resto[m_val])
            if np.std(y_r) < 1e-9 or np.std(s_r) < 1e-9:
                continue

            X0 = np.column_stack([np.ones(len(y_r)), s_r])
            beta0, _, _, _ = linalg.lstsq(X0, y_r)
            ss_tot = float(np.sum((y_r - np.mean(y_r)) ** 2))
            ss_res0 = float(np.sum((y_r - X0 @ beta0) ** 2))
            r2_0 = 1.0 - (ss_res0 / max(ss_tot, 1e-9))

            for col_d in df_demo.columns:
                grupos = df_demo[col_d].to_numpy()[m_val]
                dummies = pd.get_dummies(grupos, drop_first=True, dtype=float).to_numpy()
                if dummies.shape[1] == 0 or dummies.shape[1] >= len(y_r) - 5:
                    continue
                X1 = np.column_stack([X0, dummies])
                beta1, _, _, _ = linalg.lstsq(X1, y_r)
                ss_res1 = float(np.sum((y_r - X1 @ beta1) ** 2))
                r2_1 = 1.0 - (ss_res1 / max(ss_tot, 1e-9))
                delta_r2 = max(0.0, r2_1 - r2_0)

                df1 = dummies.shape[1]
                df2 = len(y_r) - X1.shape[1]
                if df2 <= 5 or delta_r2 < 0.035:
                    continue
                f_stat = ((ss_res0 - ss_res1) / df1) / max(ss_res1 / df2, 1e-9)
                p_val = float(1.0 - stats.f.cdf(f_stat, df1, df2))
                if p_val < (alpha_sig / max(len(cols_bloco), 1)):
                    alertas_dif.append({
                        "dimensao": dim,
                        "item": item_nome,
                        "variavel_demo": col_d,
                        "delta_r2": round(delta_r2, 4),
                        "p_value": round(p_val, 5),
                    })
    return alertas_dif


def calcular_dupla_metrica_escores(df_notas, mapa_dim_itens, info_escala, min_itens_prop):
    """
    Calcula os escores dimensionais APENAS sobre as respostas válidas observadas (sem imputação):
    1. Escores Ridit [0, 1] (postos empíricos centrados em 0.50 por item) -> imunes a itens desconsiderados.
    2. Escores Brutos (média e mediana na escala original) e POMP [0, 100].
    """
    s_min = info_escala["min"]
    s_max = info_escala["max"]
    amplitude_num = max(s_max - s_min, 1e-9)

    df_ridit_itens = pd.DataFrame(index=df_notas.index, columns=df_notas.columns, dtype=float)
    for col in df_notas.columns:
        arr = df_notas[col].to_numpy(dtype=float)
        m = ~np.isnan(arr)
        n_v = int(np.sum(m))
        if n_v > 0:
            postos = stats.rankdata(arr[m], method="average")
            ridits = (postos - 0.5) / float(n_v)
            col_out = np.full(len(arr), np.nan, dtype=float)
            col_out[m] = ridits
            df_ridit_itens[col] = col_out

    dims = list(mapa_dim_itens.keys())
    escores_ridit = pd.DataFrame(index=df_notas.index, columns=dims, dtype=float)
    escores_bruto_media = pd.DataFrame(index=df_notas.index, columns=dims, dtype=float)
    escores_bruto_mediana = pd.DataFrame(index=df_notas.index, columns=dims, dtype=float)
    escores_pomp = pd.DataFrame(index=df_notas.index, columns=dims, dtype=float)

    for dim, cols in mapa_dim_itens.items():
        k_bloco = len(cols)
        min_req = max(1, int(math.ceil(k_bloco * min_itens_prop - 1e-9)))

        sub_bruto = df_notas[cols].to_numpy(dtype=float)
        sub_ridit = df_ridit_itens[cols].to_numpy(dtype=float)
        n_resp_bloco = np.sum(~np.isnan(sub_bruto), axis=1)
        elegivel = n_resp_bloco >= min_req

        med_b = np.full(len(df_notas), np.nan)
        mdn_b = np.full(len(df_notas), np.nan)
        med_r = np.full(len(df_notas), np.nan)

        if np.any(elegivel):
            med_b[elegivel] = np.nanmean(sub_bruto[elegivel], axis=1)
            mdn_b[elegivel] = np.nanmedian(sub_bruto[elegivel], axis=1)
            med_r[elegivel] = np.nanmean(sub_ridit[elegivel], axis=1)

        escores_ridit[dim] = med_r
        escores_bruto_media[dim] = med_b
        escores_bruto_mediana[dim] = mdn_b
        escores_pomp[dim] = ((med_b - s_min) / amplitude_num) * 100.0

    return escores_ridit, escores_bruto_media, escores_bruto_mediana, escores_pomp


# ==============================================================================
# ETAPA 3: HOPKINS, CONCORDÂNCIA INTRAGRUPO (awg, ADM, rwg(j), ICC1, ICC2)
# ==============================================================================

def _hopkins_bruto(X, rng, n_rep, m):
    """Hopkins com referência normal unimodal (mesma média e variância em cada eixo principal)."""
    n, d = X.shape
    media_ref = np.mean(X, axis=0)
    desvio_ref = np.maximum(np.std(X, axis=0), 1e-9)
    valores_h = []
    for _ in range(n_rep):
        idx_p = rng.choice(n, size=m, replace=False)
        P = X[idx_p]
        dist_p = np.sqrt(np.maximum(0.0, np.sum((P[:, None, :] - X[None, :, :]) ** 2, axis=2)))
        dist_p[np.arange(m), idx_p] = np.inf
        w = np.min(dist_p, axis=1) ** d

        U = rng.normal(media_ref, desvio_ref, size=(m, d))
        dist_u = np.sqrt(np.maximum(0.0, np.sum((U[:, None, :] - X[None, :, :]) ** 2, axis=2)))
        u = np.min(dist_u, axis=1) ** d

        soma = float(np.sum(u) + np.sum(w))
        if soma > 1e-12:
            valores_h.append(float(np.sum(u) / soma))
    return float(np.mean(valores_h)) if valores_h else 0.50


def _eixos_hopkins(coords):
    """Eixos principais com variância acima da média (mín. 2, máx. 5)."""
    X = np.asarray(coords, dtype=float)
    variancias = np.var(X, axis=0)
    ordem = np.argsort(variancias)[::-1]
    n_eixos = int(np.sum(variancias >= np.mean(variancias)))
    n_eixos = max(1, min(X.shape[1], max(2, min(5, n_eixos))))
    return X[:, ordem[:n_eixos]]


def estatistica_hopkins(df_escores, rng, n_rep=10, n_nulo=49, n_max=400):
    """
    Tendência a agrupamento, calculada no mesmo espaço do PAM (Gower -> coordenadas principais),
    sem imputação.
    A referência de cada cálculo é uma nuvem normal com a média e a variância de cada eixo.
    O valor observado é comparado com uma distribuição nula obtida por simulação:
    escores normais multivariados com as mesmas médias e correlações das dimensões
    (uma única nuvem, sem grupos), com o mesmo padrão de ausências e passando pelo
    mesmo caminho (postos -> Gower -> coordenadas principais). Assim, nuvens concentradas,
    alongadas ou com efeito teto não são confundidas com grupos.
    """
    X_df = df_escores.reset_index(drop=True)
    n = len(X_df)
    if n < 20 or X_df.shape[1] < 1:
        return {"H": None, "H_nulo_medio": None, "p_valor": 1.0, "eixos_usados": 0, "tendencia_significativa": False}
    if n > n_max:
        X_df = X_df.iloc[rng.choice(n, size=n_max, replace=False)].reset_index(drop=True)
        n = n_max
    m = max(5, min(int(0.10 * n), 50))

    def _h_de(df_local, n_rep_local):
        D = matriz_distancia_gower_ordinal(df_local)
        coords, _ = pcoa_gower(D)
        X = _eixos_hopkins(coords)
        return _hopkins_bruto(X, rng, n_rep_local, m), X.shape[1]

    h_obs, n_eixos = _h_de(X_df, n_rep)

    gerar = _gerador_nulo_nuvem_unica(X_df, rng)
    nulos = []
    for _ in range(n_nulo):
        h_nulo, _ = _h_de(gerar(), max(3, n_rep // 2))
        nulos.append(h_nulo)
    nulos = np.array(nulos)
    p_val = float((np.sum(nulos >= h_obs) + 1.0) / (len(nulos) + 1.0))
    return {
        "H": round(h_obs, 4),
        "H_nulo_medio": round(float(np.mean(nulos)), 4),
        "p_valor": round(p_val, 4),
        "eixos_usados": int(n_eixos),
        "tendencia_significativa": None,  # decidido no orquestrador com alpha_sig
    }

def _gerador_nulo_nuvem_unica(X_df, rng):
    """Gera bases nulas: normal multivariada com as médias e covariâncias das dimensões
    (uma única nuvem, sem grupos) e o mesmo padrão de ausências."""
    n = len(X_df)
    medias = np.nan_to_num(X_df.mean().to_numpy(dtype=float))
    cov = np.nan_to_num(X_df.cov(min_periods=10).to_numpy(dtype=float), nan=0.0)
    vals, vecs = linalg.eigh(cov)
    cov = vecs @ np.diag(np.maximum(vals, 1e-8)) @ vecs.T
    mascara_na = X_df.isna().to_numpy()

    def _gerar():
        sim = rng.multivariate_normal(medias, cov, size=n)
        sim[mascara_na[rng.permutation(n)]] = np.nan
        return pd.DataFrame(sim, columns=X_df.columns)
    return _gerar


def _silhueta_maxima_pam(D, faixa_k):
    melhor = -1.0
    for k in faixa_k:
        if k < 2 or k >= D.shape[0]:
            continue
        _, rot, _ = fastpam_medoides(D, k, max_iter=30)
        if len(np.unique(rot)) > 1:
            melhor = max(melhor, float(silhouette_score(D, rot, metric="precomputed")))
    return melhor


def teste_estrutura_agrupamento(df_escores, faixa_k, rng, n_nulo=49, n_max=400):
    """
    Teste de existência de grupos: a maior silhueta média do PAM (k na faixa) é comparada
    com a obtida em bases simuladas sem grupos (nuvem normal única com as mesmas médias,
    correlações e ausências), processadas pelo mesmo caminho (postos -> Gower -> PAM).
    p < alpha indica estrutura de grupos além do esperado numa nuvem única.
    """
    X_df = df_escores.reset_index(drop=True)
    n = len(X_df)
    if n < 20 or not faixa_k:
        return {"silhueta_max_obs": None, "silhueta_max_nula_media": None, "p_valor": 1.0}
    if n > n_max:
        X_df = X_df.iloc[rng.choice(n, size=n_max, replace=False)].reset_index(drop=True)
    sil_obs = _silhueta_maxima_pam(matriz_distancia_gower_ordinal(X_df), faixa_k)
    gerar = _gerador_nulo_nuvem_unica(X_df, rng)
    nulos = np.array([
        _silhueta_maxima_pam(matriz_distancia_gower_ordinal(gerar()), faixa_k) for _ in range(n_nulo)
    ])
    p_val = float((np.sum(nulos >= sil_obs) + 1.0) / (len(nulos) + 1.0))
    return {
        "silhueta_max_obs": round(sil_obs, 4),
        "silhueta_max_nula_media": round(float(np.mean(nulos)), 4),
        "silhueta_max_nula_p95": round(float(np.percentile(nulos, 95)), 4),
        "p_valor": round(p_val, 4),
    }


def calcular_concordancia_intragrupo(df_notas, indices_pos, mapa_dim_itens, info_escala, corte_concordancia=0.70):
    """
    Calcula awg (Brown & Hauenstein), AD_M(j) (Burke & Dunlap) e rwg(j) (James et al.)
    adaptados dinamicamente à escala [S_min, S_max].
    """
    L = info_escala["min"]
    H = info_escala["max"]
    sigma_eu2 = info_escala["sigma_eu2_uniforme"]
    corte_adm = info_escala["corte_adm_critico"]

    sub_df = df_notas.iloc[indices_pos]
    por_dimensao = {}
    lista_awg = []
    lista_adm = []
    lista_rwg = []

    for dim, cols in mapa_dim_itens.items():
        arr = sub_df[cols].to_numpy(dtype=float)
        J = len(cols)
        awg_itens = []
        adm_itens = []
        var_itens = []

        for j in range(J):
            vj = arr[:, j]
            vj = vj[~np.isnan(vj)]
            nj = len(vj)
            if nj < 3:
                continue
            media_j = float(np.mean(vj))
            s2_j = float(np.var(vj, ddof=1))
            adm_j = float(np.mean(np.abs(vj - media_j)))

            adm_itens.append(adm_j)
            var_itens.append(s2_j)

            if s2_j < 1e-9:
                awg_itens.append(1.0)
            else:
                s2_max = (((H + L) * media_j - (media_j ** 2) - (H * L)) * nj) / float(nj - 1)
                if s2_max > 1e-9:
                    awg_val = 1.0 - (2.0 * s2_j / s2_max)
                    awg_itens.append(float(np.clip(awg_val, -1.0, 1.0)))

        if not adm_itens:
            por_dimensao[dim] = {"awg": None, "adm": None, "rwg_j": None, "homogeneo": False}
            continue

        awg_dim = float(np.mean(awg_itens)) if awg_itens else None
        adm_dim = float(np.mean(adm_itens))
        s2_bar = float(np.mean(var_itens))
        r1 = max(0.0, 1.0 - (s2_bar / sigma_eu2))
        rwg_j = float((J * r1) / (J * r1 + (1.0 - r1))) if r1 > 0.0 else 0.0

        # Homogênea se rwg(j) OU awg atingem o corte configurado (AD é só descritivo)
        homogeneo = bool((awg_dim is not None and awg_dim >= corte_concordancia) or (rwg_j >= corte_concordancia))
        por_dimensao[dim] = {
            "awg": round(awg_dim, 4) if awg_dim is not None else None,
            "adm": round(adm_dim, 4),
            "rwg_j": round(rwg_j, 4),
            "homogeneo": homogeneo,
        }
        if awg_dim is not None:
            lista_awg.append(awg_dim)
        lista_adm.append(adm_dim)
        lista_rwg.append(rwg_j)

    n_dims_validas = len(lista_adm)
    n_dims_homog = sum(1 for v in por_dimensao.values() if v["homogeneo"])

    return {
        "awg_medio": round(float(np.mean(lista_awg)), 4) if lista_awg else None,
        "adm_medio": round(float(np.mean(lista_adm)), 4) if lista_adm else None,
        "rwg_j_medio": round(float(np.mean(lista_rwg)), 4) if lista_rwg else None,
        "corte_adm_escala": round(corte_adm, 4),
        "proporcao_dimensoes_homogeneas": round(n_dims_homog / float(n_dims_validas), 4) if n_dims_validas > 0 else 0.0,
        "por_dimensao": por_dimensao,
    }


def calcular_icc_particao(escores_brutos_df, rotulos_particao):
    """Calcula ICC(1) e ICC(2) de Bliese (2000) para uma partição (folhas ou clusters)."""
    rotulos = np.asarray(rotulos_particao)
    res_icc = {}
    icc1_vals = []
    icc2_vals = []

    for dim in escores_brutos_df.columns:
        y = escores_brutos_df[dim].to_numpy(dtype=float)
        m = (~np.isnan(y)) & (rotulos != None) & (rotulos != "")  # noqa: E711
        yv = y[m]
        gv = rotulos[m]
        grupos_unicos, contagens = np.unique(gv, return_counts=True)
        mascara_g = contagens >= 2
        grupos_unicos = grupos_unicos[mascara_g]

        G = len(grupos_unicos)
        if G < 2:
            res_icc[dim] = {"icc1": 0.0, "icc2": 0.0}
            continue

        m_g = np.isin(gv, grupos_unicos)
        yv = yv[m_g]
        gv = gv[m_g]
        N = len(yv)
        if N <= G:
            res_icc[dim] = {"icc1": 0.0, "icc2": 0.0}
            continue

        media_geral = float(np.mean(yv))
        ssb = 0.0
        ssw = 0.0
        soma_n2 = 0.0
        for g_id in grupos_unicos:
            yg = yv[gv == g_id]
            ng = len(yg)
            mg = float(np.mean(yg))
            ssb += ng * ((mg - media_geral) ** 2)
            ssw += float(np.sum((yg - mg) ** 2))
            soma_n2 += ng ** 2

        msb = ssb / float(G - 1)
        msw = ssw / float(N - G)
        k0 = (N - (soma_n2 / float(N))) / float(G - 1)

        denom1 = msb + (k0 - 1.0) * msw
        icc1 = float((msb - msw) / denom1) if denom1 > 1e-12 else 0.0
        icc2 = float(max(0.0, (msb - msw) / msb)) if msb > 1e-12 else 0.0
        res_icc[dim] = {"icc1": round(icc1, 4), "icc2": round(icc2, 4)}
        icc1_vals.append(icc1)
        icc2_vals.append(icc2)

    return {
        "icc1_medio": round(float(np.mean(icc1_vals)), 4) if icc1_vals else 0.0,
        "icc2_medio": round(float(np.mean(icc2_vals)), 4) if icc2_vals else 0.0,
        "por_dimensao": res_icc,
    }


# ==============================================================================
# DISTÂNCIA DE GOWER (PODANI) + PCoA + TAMANHOS DE EFEITO (DELTA DE CLIFF)
# ==============================================================================

def matriz_distancia_gower_ordinal(df_escores):
    """
    Distância de Gower sobre os POSTOS normalizados [0, 1] de cada escore dimensional
    (sem a correção de empates do ajuste ordinal de Podani).
    Compara pares apenas nas dimensões válidas compartilhadas (sem imputar NaN).
    Pares sem nenhuma dimensão em comum recebem a mediana das distâncias (contados em
    matriz_distancia_gower_ordinal.ultimos_pares_sem_intersecao).
    """
    X = df_escores.to_numpy(dtype=float)
    n, p = X.shape
    if n <= 1:
        return np.zeros((n, n), dtype=float)

    Z = np.full_like(X, np.nan)
    for k in range(p):
        col = X[:, k]
        m = ~np.isnan(col)
        if np.sum(m) >= 2:
            postos = stats.rankdata(col[m], method="average")
            r_min, r_max = float(np.min(postos)), float(np.max(postos))
            amp = r_max - r_min
            if amp > 1e-9:
                Z[m, k] = (postos - r_min) / amp
            else:
                Z[m, k] = 0.0
        elif np.sum(m) == 1:
            Z[m, k] = 0.0

    soma_dist = np.zeros((n, n), dtype=float)
    soma_pesos = np.zeros((n, n), dtype=float)

    for k in range(p):
        zk = Z[:, k]
        valido_k = ~np.isnan(zk)
        par_valido = np.outer(valido_k, valido_k)
        zk_zero = np.where(valido_k, zk, 0.0)
        diff_k = np.abs(zk_zero[:, None] - zk_zero[None, :])
        soma_dist += np.where(par_valido, diff_k, 0.0)
        soma_pesos += par_valido.astype(float)

    D = np.divide(soma_dist, np.maximum(soma_pesos, 1.0))
    sem_intersecao = soma_pesos == 0
    matriz_distancia_gower_ordinal.ultimos_pares_sem_intersecao = int(np.sum(np.triu(sem_intersecao, 1)))
    if np.any(sem_intersecao):
        med_d = float(np.median(D[~sem_intersecao])) if np.any(~sem_intersecao) else 0.5
        D[sem_intersecao] = med_d
    np.fill_diagonal(D, 0.0)
    return D


def pcoa_gower(D, var_alvo=0.98, max_eixos=10):
    """Extrai Coordenadas Principais (PCoA) euclidianas da matriz de Gower."""
    n = D.shape[0]
    D2 = D ** 2
    media_lin = np.mean(D2, axis=1, keepdims=True)
    media_col = np.mean(D2, axis=0, keepdims=True)
    media_tot = float(np.mean(D2))
    G = -0.5 * (D2 - media_lin - media_col + media_tot)

    vals, vecs = linalg.eigh(G)
    ordem = np.argsort(vals)[::-1]
    vals = vals[ordem]
    vecs = vecs[:, ordem]

    pos = vals > 1e-7
    if not np.any(pos):
        return np.zeros((n, 1), dtype=float), G
    vals_pos = vals[pos]
    vecs_pos = vecs[:, pos]
    acum = np.cumsum(vals_pos) / float(np.sum(vals_pos))
    k_eixos = min(max_eixos, int(np.searchsorted(acum, var_alvo) + 1), len(vals_pos))
    k_eixos = max(1, k_eixos)
    coords = vecs_pos[:, :k_eixos] * np.sqrt(vals_pos[:k_eixos])[None, :]
    return coords, G


def delta_cliff_ic(x_grupo, y_resto, rng, n_boot=300):
    """Calcula Delta de Cliff exato [-1, +1] com IC 95% via bootstrap."""
    x = x_grupo[~np.isnan(x_grupo)]
    y = y_resto[~np.isnan(y_resto)]
    nx, ny = len(x), len(y)
    if nx < 2 or ny < 2:
        return 0.0, [0.0, 0.0]

    def _calc_delta(a, b):
        u_stat, _ = stats.mannwhitneyu(a, b, alternative="two-sided")
        return float((2.0 * u_stat) / (len(a) * len(b)) - 1.0)

    delta_obs = _calc_delta(x, y)
    if n_boot <= 0:
        return round(delta_obs, 4), [round(delta_obs, 4), round(delta_obs, 4)]

    y_ref = rng.choice(y, size=min(ny, 800), replace=False) if ny > 800 else y
    ny_r = len(y_ref)
    boots = np.empty(n_boot, dtype=float)
    for b in range(n_boot):
        xb = x[rng.integers(0, nx, size=nx)]
        yb = y_ref[rng.integers(0, ny_r, size=ny_r)]
        boots[b] = _calc_delta(xb, yb)

    ic_low, ic_high = np.percentile(boots, [2.5, 97.5])
    return round(delta_obs, 4), [round(float(ic_low), 4), round(float(ic_high), 4)]


# ==============================================================================
# ETAPA 4A: VIA SUPERVISIONADA (KRUSKAL/DUNN, PERMANOVA, CTREE E FLORESTA)
# ==============================================================================

def _ajuste_holm(p_vals):
    m = len(p_vals)
    if m == 0:
        return []
    ordem = np.argsort(p_vals)
    ajustados = np.empty(m, dtype=float)
    max_ant = 0.0
    for rank_i, idx_orig in enumerate(ordem):
        p_corr = min(1.0, p_vals[idx_orig] * (m - rank_i))
        max_ant = max(max_ant, p_corr)
        ajustados[idx_orig] = max_ant
    return ajustados.tolist()


def analise_univariada_demografia(escores_bruto_med, df_demo, alpha_sig, rng, n_min_lgpd):
    """Kruskal-Wallis + epsilon² + Pós-teste de Dunn (Holm) + Delta de Cliff."""
    resultados = {}
    for col_d in df_demo.columns:
        resultados[col_d] = {}
        grupos_serie = df_demo[col_d].to_numpy()
        cats, conts = np.unique(grupos_serie, return_counts=True)
        cats_validas = [c for c, cnt in zip(cats, conts) if cnt >= max(3, n_min_lgpd // 2)]
        cats_exibicao = [c for c, cnt in zip(cats, conts) if cnt >= n_min_lgpd]

        for dim in escores_bruto_med.columns:
            y = escores_bruto_med[dim].to_numpy(dtype=float)
            m = (~np.isnan(y)) & np.isin(grupos_serie, cats_validas)
            yv = y[m]
            gv = grupos_serie[m]
            cats_dim = [c for c in cats_validas if np.sum(gv == c) >= 3]
            if len(cats_dim) < 2:
                continue

            amostras = [yv[gv == c] for c in cats_dim]
            try:
                kw_h, kw_p = stats.kruskal(*amostras)
            except ValueError:
                kw_h, kw_p = 0.0, 1.0

            n_tot = len(yv)
            eps2 = float(kw_h / ((n_tot ** 2 - 1.0) / (n_tot + 1.0))) if n_tot > 2 else 0.0

            postos = stats.rankdata(yv, method="average")
            _, cont_empates = np.unique(postos, return_counts=True)
            fator_empate = float(np.sum(cont_empates ** 3 - cont_empates))
            var_dunn_base = ((n_tot * (n_tot + 1.0)) / 12.0) - (fator_empate / (12.0 * max(n_tot - 1.0, 1.0)))

            pares_info = []
            p_brutos = []
            cats_dunn = [c for c in cats_dim if c in cats_exibicao]
            for i in range(len(cats_dunn)):
                for j in range(i + 1, len(cats_dunn)):
                    c1, c2 = cats_dunn[i], cats_dunn[j]
                    r1 = postos[gv == c1]
                    r2 = postos[gv == c2]
                    se_ij = math.sqrt(max(var_dunn_base * ((1.0 / len(r1)) + (1.0 / len(r2))), 1e-12))
                    z_ij = abs(float(np.mean(r1) - np.mean(r2))) / se_ij
                    p_ij = float(2.0 * (1.0 - stats.norm.cdf(z_ij)))
                    d_cliff, ic_cliff = delta_cliff_ic(yv[gv == c1], yv[gv == c2], rng, n_boot=200)
                    p_brutos.append(p_ij)
                    pares_info.append({
                        "par": [str(c1), str(c2)],
                        "z_dunn": round(z_ij, 4),
                        "p_bruto": round(p_ij, 5),
                        "delta_cliff": d_cliff,
                        "ic95_delta": ic_cliff,
                    })

            p_adj = _ajuste_holm(p_brutos)
            for idx_p, p_corr in enumerate(p_adj):
                pares_info[idx_p]["p_adj_holm"] = round(p_corr, 5)
                pares_info[idx_p]["significativo"] = bool(p_corr < alpha_sig)

            medias_grp = {str(c): round(float(np.mean(yv[gv == c])), 4) for c in cats_exibicao if np.sum(gv == c) >= n_min_lgpd}
            medianas_grp = {str(c): round(float(np.median(yv[gv == c])), 4) for c in cats_exibicao if np.sum(gv == c) >= n_min_lgpd}

            resultados[col_d][dim] = {
                "kw_stat": round(float(kw_h), 4),
                "p_value": round(float(kw_p), 5),
                "epsilon2": round(eps2, 4),
                "significativo": bool(kw_p < alpha_sig),
                "medias": medias_grp,
                "medianas": medianas_grp,
                "pares_dunn": pares_info,
            }

    # Correção global (Benjamini-Hochberg) sobre todos os testes de Kruskal-Wallis
    chaves = [(c, d) for c in resultados for d in resultados[c]]
    if chaves:
        p_bh = ajuste_bh([resultados[c][d]["p_value"] for c, d in chaves])
        for (c, d), pb in zip(chaves, p_bh):
            resultados[c][d]["p_bh"] = round(pb, 5)
            resultados[c][d]["significativo_sem_correcao"] = resultados[c][d]["significativo"]
            resultados[c][d]["significativo"] = bool(pb < alpha_sig)
    return resultados


def coordenadas_euclidianas_completas(D):
    """
    Todas as coordenadas principais de autovalor positivo da matriz de Gower (sem truncar).
    Somas de quadrados e R² da PERMANOVA usam o mesmo espaço no numerador e no denominador.
    Retorna também a soma dos autovalores negativos, para relatar a não euclidianidade.
    """
    n = D.shape[0]
    D2 = D ** 2
    J = np.eye(n) - np.ones((n, n)) / float(n)
    G = -0.5 * J @ D2 @ J
    vals, vecs = linalg.eigh(G)
    pos = vals > 1e-10
    Y = vecs[:, pos] * np.sqrt(vals[pos])[None, :]
    return Y, float(np.sum(vals[pos])), float(np.sum(vals[vals < -1e-10]))


def _projecao(X):
    """Matriz de projeção (hat) de posto completo para o desenho X."""
    Q, R, _ = linalg.qr(X, mode="economic", pivoting=True)
    diag = np.abs(np.diag(R))
    posto = int(np.sum(diag > 1e-8 * max(diag[0], 1e-12))) if len(diag) else 0
    Qr = Q[:, :posto]
    return Qr, posto


def permanova_parcial(Y, X_red, X_full, n_perm, rng):
    """
    PERMANOVA para o acréscimo de X_full sobre X_red, com permutação dos resíduos do modelo
    reduzido (Freedman-Lane). Com X_red = só o intercepto, é a PERMANOVA usual.
    """
    n = Y.shape[0]
    Q_red, p_red = _projecao(X_red)
    Q_full, p_full = _projecao(X_full)
    df_num = p_full - p_red
    df_res = n - p_full
    ss_tot = float(np.sum((Y - Y.mean(axis=0)) ** 2))
    if df_num < 1 or df_res < 2 or ss_tot <= 1e-12:
        return {"R2": 0.0, "F": 0.0, "p_value": 1.0, "gl": [int(max(df_num, 0)), int(max(df_res, 0))]}

    def _f(Ym):
        ajuste_full = Q_full @ (Q_full.T @ Ym)
        ajuste_red = Q_red @ (Q_red.T @ Ym)
        ss_num = float(np.sum((ajuste_full - ajuste_red) ** 2))
        ss_res = float(np.sum((Ym - ajuste_full) ** 2))
        return (ss_num / df_num) / max(ss_res / df_res, 1e-12), ss_num

    f_obs, ss_num_obs = _f(Y)
    ajuste_red = Q_red @ (Q_red.T @ Y)
    resid_red = Y - ajuste_red
    conta = 0
    for _ in range(n_perm):
        Y_p = ajuste_red + resid_red[rng.permutation(n)]
        f_p, _ = _f(Y_p)
        if f_p >= f_obs - 1e-12:
            conta += 1
    p_val = (conta + 1.0) / (n_perm + 1.0)
    return {
        "R2": round(ss_num_obs / ss_tot, 4),
        "F": round(float(f_obs), 4),
        "p_value": round(float(p_val), 5),
        "gl": [int(df_num), int(df_res)],
    }


def teste_dispersao_grupos(Y, grupos, n_perm, rng):
    """
    Homogeneidade das dispersões multivariadas: compara, entre categorias, a distância de
    cada pessoa ao centroide da sua categoria (ANOVA com permutação). Um p pequeno avisa que
    a PERMANOVA pode estar refletindo diferença de espalhamento, e não de perfil.
    """
    grupos = np.asarray(grupos)
    cats = np.unique(grupos)
    if len(cats) < 2:
        return {"F": 0.0, "p_value": 1.0}
    dist = np.zeros(len(grupos))
    for c in cats:
        m = grupos == c
        dist[m] = np.sqrt(np.sum((Y[m] - Y[m].mean(axis=0)) ** 2, axis=1))
    X = np.column_stack([np.ones(len(grupos)), pd.get_dummies(grupos, drop_first=True, dtype=float).to_numpy()])
    res = permanova_parcial(dist[:, None], X[:, :1], X, n_perm, rng)
    return {"F": res["F"], "p_value": res["p_value"]}


def _dummies(serie):
    return pd.get_dummies(serie.astype(str), drop_first=True, dtype=float).to_numpy()


def ajuste_bh(p_vals):
    """Correção de Benjamini-Hochberg (taxa de falsas descobertas)."""
    p = np.asarray(p_vals, dtype=float)
    m = len(p)
    if m == 0:
        return []
    ordem = np.argsort(p)
    ajust = np.empty(m)
    minimo = 1.0
    for pos in range(m - 1, -1, -1):
        idx = ordem[pos]
        minimo = min(minimo, p[idx] * m / (pos + 1.0))
        ajust[idx] = minimo
    return ajust.tolist()


def executar_permanova_completa(Y_euc, df_demo, n_perm, rng, alpha_sig=0.05, n_min_celula=3):
    """
    1. Efeito marginal de cada variável (sozinha), com teste de dispersão.
    2. Efeito ajustado de cada variável, controlando pelas demais (modelo com as cinco juntas).
    3. Interação de 2ª ordem como ACRÉSCIMO sobre o modelo aditivo A + B.
    p-valores corrigidos por Holm dentro de cada família.
    """
    n = Y_euc.shape[0]
    um = np.ones((n, 1))
    cols = list(df_demo.columns)
    efeitos_individuais = {}

    for col in cols:
        X_full = np.column_stack([um, _dummies(df_demo[col])])
        res = permanova_parcial(Y_euc, um, X_full, n_perm, rng)
        res["dispersao"] = teste_dispersao_grupos(Y_euc, df_demo[col].astype(str).to_numpy(), n_perm, rng)
        efeitos_individuais[col] = res

    X_todas = np.column_stack([um] + [_dummies(df_demo[c]) for c in cols])
    for col in cols:
        X_sem = np.column_stack([um] + [_dummies(df_demo[c]) for c in cols if c != col])
        efeitos_individuais[col]["ajustado_pelas_demais"] = permanova_parcial(Y_euc, X_sem, X_todas, n_perm, rng)

    for chave in ("p_value",):
        p_marg = [efeitos_individuais[c][chave] for c in cols]
        p_aj = [efeitos_individuais[c]["ajustado_pelas_demais"][chave] for c in cols]
        for c, pm, pa in zip(cols, _ajuste_holm(p_marg), _ajuste_holm(p_aj)):
            efeitos_individuais[c]["p_holm"] = round(pm, 5)
            efeitos_individuais[c]["significativo"] = bool(pm < alpha_sig)
            efeitos_individuais[c]["ajustado_pelas_demais"]["p_holm"] = round(pa, 5)
            efeitos_individuais[c]["ajustado_pelas_demais"]["significativo"] = bool(pa < alpha_sig)

    interacoes_2a_ordem = []
    for i in range(len(cols)):
        for j in range(i + 1, len(cols)):
            c1, c2 = cols[i], cols[j]
            comb = df_demo[c1].astype(str) + " × " + df_demo[c2].astype(str)
            conts = comb.value_counts()
            if int(np.sum(conts >= n_min_celula)) < 4:
                continue
            X_add = np.column_stack([um, _dummies(df_demo[c1]), _dummies(df_demo[c2])])
            X_int = np.column_stack([X_add, _dummies(comb)])
            res_int = permanova_parcial(Y_euc, X_add, X_int, n_perm, rng)
            interacoes_2a_ordem.append({"par_variaveis": [c1, c2], **res_int})

    if interacoes_2a_ordem:
        p_h = _ajuste_holm([x["p_value"] for x in interacoes_2a_ordem])
        for x, ph in zip(interacoes_2a_ordem, p_h):
            x["p_holm"] = round(ph, 5)
            x["significativo"] = bool(ph < alpha_sig)
            x["teste"] = "acrescimo_da_interacao_sobre_modelo_aditivo"
    interacoes_2a_ordem.sort(key=lambda x: x["p_value"])
    return efeitos_individuais, interacoes_2a_ordem


def construir_ctree_multivariada(Y_mat, df_demo, minbucket, alpha_sig, rng, n_perm=999, max_profundidade=4):
    """
    Árvore de Inferência Condicional Multivariada (Hothorn, Hornik & Zeileis, 2006)
    por testes de permutação com correção de Šidák, 1-(1-p)^m (a chave 'p_bonferroni' foi mantida
    por compatibilidade com a interface), e trava estrita de minbucket (LGPD).
    """
    n_total = len(df_demo)
    rotulos_folha = np.empty(n_total, dtype=object)
    folhas_lista = []
    contador_folha = [0]
    contador_no = [0]

    def _particionar_recursivo(indices, regras_acum, profundidade):
        contador_no[0] += 1
        id_no = f"N{contador_no[0]}"
        n_no = len(indices)

        if n_no < 2 * minbucket or profundidade >= max_profundidade:
            return _registrar_folha(id_no, indices, regras_acum, None, None)

        Y_no = Y_mat[indices]
        Y_c = Y_no - np.mean(Y_no, axis=0, keepdims=True)
        desv = np.std(Y_c, axis=0)
        cols_ativas = desv > 1e-9
        if not np.any(cols_ativas):
            return _registrar_folha(id_no, indices, regras_acum, None, None)
        Y_pad = Y_c[:, cols_ativas] / desv[None, cols_ativas]

        candidatas = []
        for col in df_demo.columns:
            vals_col = df_demo[col].iloc[indices].to_numpy()
            cats, conts = np.unique(vals_col, return_counts=True)
            if len(cats) < 2:
                continue
            soma_total_ord = np.sum(conts)
            conts_ord = np.sort(conts)[::-1]
            acum_c = np.cumsum(conts_ord)[:-1]
            admite_quebra = np.any((acum_c >= minbucket) & ((soma_total_ord - acum_c) >= minbucket))
            if not admite_quebra:
                continue

            mapa_c = {c: i for i, c in enumerate(cats)}
            cod_c = np.array([mapa_c[v] for v in vals_col], dtype=int)
            W = np.zeros((n_no, len(cats)), dtype=float)
            W[np.arange(n_no), cod_c] = 1.0 / np.sqrt(conts[cod_c].astype(float))

            ss_obs = float(np.sum((W.T @ Y_pad) ** 2))
            conta_maior = 0
            for _ in range(n_perm):
                perm_idx = rng.permutation(n_no)
                ss_perm = float(np.sum((W[perm_idx].T @ Y_pad) ** 2))
                if ss_perm >= ss_obs - 1e-12:
                    conta_maior += 1
            p_bruto = (conta_maior + 1.0) / (n_perm + 1.0)
            candidatas.append((col, p_bruto, ss_obs, vals_col, cats, conts))

        if not candidatas:
            return _registrar_folha(id_no, indices, regras_acum, None, None)

        m_testadas = len(candidatas)
        candidatas.sort(key=lambda x: (x[1], -x[2]))
        col_vencedora, p_min, _, vals_venc, cats_venc, conts_venc = candidatas[0]
        p_bonf = float(1.0 - ((1.0 - p_min) ** m_testadas))

        if p_bonf >= alpha_sig:
            return _registrar_folha(id_no, indices, regras_acum, col_vencedora, p_bonf)

        melhor_ganho = -1.0
        melhor_esq_cats = None
        C_num = len(cats_venc)
        somas_cat = np.array([np.sum(Y_pad[vals_venc == c], axis=0) for c in cats_venc])

        if C_num <= 8:
            for mask_bits in range(1, 1 << (C_num - 1)):
                idx_esq = [i for i in range(C_num) if (mask_bits & (1 << i))]
                n_esq = int(np.sum(conts_venc[idx_esq]))
                n_dir = n_no - n_esq
                if n_esq < minbucket or n_dir < minbucket:
                    continue
                soma_e = np.sum(somas_cat[idx_esq], axis=0)
                soma_d = -soma_e
                ganho = float(np.sum(soma_e ** 2) / n_esq + np.sum(soma_d ** 2) / n_dir)
                if ganho > melhor_ganho:
                    melhor_ganho = ganho
                    melhor_esq_cats = [cats_venc[i] for i in idx_esq]
        else:
            medias_cat = somas_cat / conts_venc[:, None]
            _, _, vt = linalg.svd(medias_cat - np.mean(medias_cat, axis=0), full_matrices=False)
            escore_ord = medias_cat @ vt[0]
            ordem_c = np.argsort(escore_ord)
            for k_corte in range(1, C_num):
                idx_esq = ordem_c[:k_corte]
                n_esq = int(np.sum(conts_venc[idx_esq]))
                n_dir = n_no - n_esq
                if n_esq < minbucket or n_dir < minbucket:
                    continue
                soma_e = np.sum(somas_cat[idx_esq], axis=0)
                soma_d = -soma_e
                ganho = float(np.sum(soma_e ** 2) / n_esq + np.sum(soma_d ** 2) / n_dir)
                if ganho > melhor_ganho:
                    melhor_ganho = ganho
                    melhor_esq_cats = [cats_venc[i] for i in idx_esq]

        if not melhor_esq_cats:
            return _registrar_folha(id_no, indices, regras_acum, col_vencedora, p_bonf)

        melhor_dir_cats = [c for c in cats_venc if c not in melhor_esq_cats]
        m_esq = np.isin(vals_venc, melhor_esq_cats)
        idx_esq_linhas = indices[m_esq]
        idx_dir_linhas = indices[~m_esq]

        regra_e = f"{col_vencedora} ∈ [{', '.join(map(str, melhor_esq_cats))}]"
        regra_d = f"{col_vencedora} ∈ [{', '.join(map(str, melhor_dir_cats))}]"

        filho_esq = _particionar_recursivo(idx_esq_linhas, regras_acum + [regra_e], profundidade + 1)
        filho_dir = _particionar_recursivo(idx_dir_linhas, regras_acum + [regra_d], profundidade + 1)

        return {
            "id_no": id_no,
            "tipo": "divisao",
            "n": int(n_no),
            "variavel_divisao": col_vencedora,
            "p_bonferroni": round(p_bonf, 5),
            "categorias_esquerda": [str(c) for c in melhor_esq_cats],
            "categorias_direita": [str(c) for c in melhor_dir_cats],
            "esquerda": filho_esq,
            "direita": filho_dir,
        }

    def _registrar_folha(id_no, indices, regras_acum, ultima_var, ultimo_p):
        contador_folha[0] += 1
        id_folha = f"F{contador_folha[0]}"
        rotulos_folha[indices] = id_folha
        regra_txt = " E ".join(regras_acum) if regras_acum else "População Geral (Sem divisão significativa)"
        folhas_lista.append({
            "id_folha": id_folha,
            "regra": regra_txt,
            "regras_lista": regras_acum,
            "n": int(len(indices)),
            "indices_internos": indices.tolist(),
        })
        return {
            "id_no": id_no,
            "id_folha": id_folha,
            "tipo": "folha",
            "n": int(len(indices)),
            "regra": regra_txt,
            "melhor_p_nao_significativo": round(ultimo_p, 5) if ultimo_p is not None else None,
        }

    arvore_json = _particionar_recursivo(np.arange(n_total), [], 0)
    return arvore_json, folhas_lista, rotulos_folha


def importancia_floresta_permutacional(Y_mat, df_demo, minbucket, rng, n_folds=5, n_rep_perm=10):
    """
    Floresta aleatória comum (CART; NÃO é a floresta de inferência condicional) com importância
    por permutação em bloco por variável demográfica, medida FORA da amostra de treino
    (validação cruzada em n_folds partes).
    Importância = aumento do erro quadrático médio ao embaralhar a variável, em proporção da
    variância total da resposta. R² de validação cruzada <= 0 indica que as variáveis
    demográficas não predizem a percepção: nesse caso o ranking não deve ser interpretado.
    """
    n = len(df_demo)
    if df_demo.shape[1] == 0 or n < max(2 * minbucket, 5 * n_folds):
        return {"ranking": {}, "importancia_absoluta": {}, "r2_validacao_cruzada": None,
                "interpretavel": False, "metodo": "floresta_aleatoria_CART_importancia_fora_da_amostra"}

    X_blocos = {}
    col_inicio = 0
    lista_dummies = []
    for col in df_demo.columns:
        d_col = pd.get_dummies(df_demo[col].astype(str), drop_first=False, dtype=float).to_numpy()
        lista_dummies.append(d_col)
        X_blocos[col] = (col_inicio, col_inicio + d_col.shape[1])
        col_inicio += d_col.shape[1]
    X_full = np.hstack(lista_dummies)
    Y = np.asarray(Y_mat, dtype=float)
    var_total = float(np.mean(np.sum((Y - Y.mean(axis=0)) ** 2, axis=1)))

    dobras = np.array_split(rng.permutation(n), n_folds)
    soma_mse = 0.0
    acrescimos = {col: 0.0 for col in X_blocos}
    for i_f in range(n_folds):
        teste = dobras[i_f]
        treino = np.concatenate([dobras[j] for j in range(n_folds) if j != i_f])
        rf = RandomForestRegressor(
            n_estimators=150,
            min_samples_leaf=max(5, minbucket // 2),
            max_features="sqrt",
            random_state=int(rng.integers(1, 100000)),
        )
        rf.fit(X_full[treino], Y[treino])
        X_te, Y_te = X_full[teste], Y[teste]
        mse_base = float(np.mean(np.sum((Y_te - rf.predict(X_te).reshape(Y_te.shape)) ** 2, axis=1)))
        soma_mse += mse_base * len(teste)
        for col, (ini, fim) in X_blocos.items():
            difs = []
            for _ in range(n_rep_perm):
                X_perm = X_te.copy()
                X_perm[:, ini:fim] = X_perm[rng.permutation(len(teste)), ini:fim]
                mse_p = float(np.mean(np.sum((Y_te - rf.predict(X_perm).reshape(Y_te.shape)) ** 2, axis=1)))
                difs.append(mse_p - mse_base)
            acrescimos[col] += float(np.mean(difs)) * len(teste)

    mse_cv = soma_mse / n
    r2_cv = 1.0 - mse_cv / max(var_total, 1e-12)
    imp_abs = {c: v / n / max(var_total, 1e-12) for c, v in acrescimos.items()}
    positivos = {c: max(0.0, v) for c, v in imp_abs.items()}
    soma = sum(positivos.values())
    ranking = {c: round(v / soma, 4) if soma > 1e-12 else 0.0
               for c, v in sorted(positivos.items(), key=lambda x: x[1], reverse=True)}
    return {
        "ranking": ranking,
        "importancia_absoluta": {c: round(v, 4) for c, v in sorted(imp_abs.items(), key=lambda x: x[1], reverse=True)},
        "r2_validacao_cruzada": round(float(r2_cv), 4),
        "interpretavel": bool(r2_cv > 0.01),
        "metodo": "floresta_aleatoria_CART_importancia_fora_da_amostra",
    }


# ==============================================================================
# ETAPA 4B: VIA NÃO SUPERVISIONADA (FASTPAM / CLARA, GAP, LPA, RESÍDUOS E ACM)
# ==============================================================================

def fastpam_medoides(D, k, max_iter=100):
    """Algoritmo exato BUILD + FastPAM1 SWAP (Schubert & Rousseeuw, 2019)."""
    n = D.shape[0]
    if k <= 1 or k >= n:
        return np.array([0], dtype=int), np.zeros(n, dtype=int), float(np.sum(D[0]))

    somas_col = np.sum(D, axis=1)
    m0 = int(np.argmin(somas_col))
    medoides = [m0]
    d_mais_prox = D[:, m0].copy()

    for _ in range(1, k):
        reducao = np.maximum(0.0, d_mais_prox[:, None] - D)
        ganhos = np.sum(reducao, axis=0)
        for ja in medoides:
            ganhos[ja] = -1.0
        novo_m = int(np.argmax(ganhos))
        medoides.append(novo_m)
        d_mais_prox = np.minimum(d_mais_prox, D[:, novo_m])

    medoides = np.array(medoides, dtype=int)

    for _ in range(max_iter):
        D_med = D[:, medoides]
        ordem_2 = np.argpartition(D_med, kth=1, axis=1)
        idx_1 = ordem_2[:, 0]
        idx_2 = ordem_2[:, 1]
        d1 = D_med[np.arange(n), idx_1]
        d2 = D_med[np.arange(n), idx_2]

        melhor_delta = 0.0
        melhor_troca = None
        mascara_nao_med = np.ones(n, dtype=bool)
        mascara_nao_med[medoides] = False
        candidatos = np.where(mascara_nao_med)[0]

        if len(candidatos) == 0:
            break

        D_cand = D[:, candidatos]
        for i_m in range(k):
            eh_atual = (idx_1 == i_m)[:, None]
            custo_se_atual = np.minimum(D_cand, d2[:, None]) - d1[:, None]
            custo_se_outro = np.minimum(D_cand, d1[:, None]) - d1[:, None]
            delta_total = np.sum(np.where(eh_atual, custo_se_atual, custo_se_outro), axis=0)
            pos_min = int(np.argmin(delta_total))
            if delta_total[pos_min] < melhor_delta - 1e-9:
                melhor_delta = float(delta_total[pos_min])
                melhor_troca = (i_m, int(candidatos[pos_min]))

        if melhor_troca is None:
            break
        medoides[melhor_troca[0]] = melhor_troca[1]

    D_final = D[:, medoides]
    rotulos = np.argmin(D_final, axis=1)
    custo = float(np.sum(np.min(D_final, axis=1)))
    return medoides, rotulos, custo


def clara_escalavel(X_escores, k, rng, n_amostras=40):
    """Versão escalável CLARA para bases acima de 1.000 respondentes."""
    n = len(X_escores)
    tam_sub = min(n, max(80 + 4 * k, 200))
    melhor_custo = np.inf
    melhores_medoides = None
    melhores_rotulos = None

    df_x = pd.DataFrame(X_escores)
    X_arr = df_x.to_numpy(dtype=float)
    Z = np.full_like(X_arr, np.nan)
    for col_i in range(X_arr.shape[1]):
        c_v = X_arr[:, col_i]
        m = ~np.isnan(c_v)
        if np.sum(m) >= 2:
            r = stats.rankdata(c_v[m])
            amp = np.max(r) - np.min(r)
            Z[m, col_i] = (r - np.min(r)) / amp if amp > 1e-9 else 0.0

    val_n = ~np.isnan(Z)
    Z_n0 = np.where(val_n, Z, 0.0)

    for _ in range(n_amostras):
        sub_idx = rng.choice(n, size=tam_sub, replace=False)
        D_sub = matriz_distancia_gower_ordinal(df_x.iloc[sub_idx])
        med_loc, _, _ = fastpam_medoides(D_sub, k)
        med_globais = sub_idx[med_loc]

        Z_med = Z[med_globais]
        val_m = ~np.isnan(Z_med)
        pesos = np.einsum("np,kp->nk", val_n.astype(float), val_m.astype(float))
        Z_m0 = np.where(val_m, Z_med, 0.0)
        dists_nk = np.zeros((n, k), dtype=float)
        for p_i in range(Z.shape[1]):
            par_v = np.outer(val_n[:, p_i], val_m[:, p_i])
            dists_nk += np.where(par_v, np.abs(Z_n0[:, p_i:p_i+1] - Z_m0[:, p_i][None, :]), 0.0)
        D_nk = np.divide(dists_nk, np.maximum(pesos, 1.0))

        custo_tot = float(np.sum(np.min(D_nk, axis=1)))
        if custo_tot < melhor_custo:
            melhor_custo = custo_tot
            melhores_medoides = med_globais
            melhores_rotulos = np.argmin(D_nk, axis=1)

    return melhores_medoides, melhores_rotulos, melhor_custo


def selecionar_pam_otimo(df_escores, D_gower, coords_pcoa, k_min, k_max, n_min_lgpd, rng, k_forcado=None):
    """Inspeção hierárquica + PAM/CLARA combinando Silhueta, Gap e mínimo LGPD."""
    n = len(df_escores)
    k_teto = min(k_max, max(k_min, n // max(n_min_lgpd, 5)))
    faixa_k = list(range(k_min, k_teto + 1))

    k_sugerido_hier = k_min
    if n <= 1500 and len(faixa_k) > 0:
        vetor_cond = squareform(D_gower, checks=False)
        Z_link = linkage(vetor_cond, method="average")
        melhor_sil_h = -1.0
        for kh in faixa_k:
            rot_h = fcluster(Z_link, t=kh, criterion="maxclust") - 1
            if len(np.unique(rot_h)) >= 2:
                sh = float(silhouette_score(D_gower, rot_h, metric="precomputed"))
                if sh > melhor_sil_h:
                    melhor_sil_h = sh
                    k_sugerido_hier = kh

    B_gap = 20
    mins_p = np.min(coords_pcoa, axis=0)
    maxs_p = np.max(coords_pcoa, axis=0)

    avaliacoes_k = []
    solucoes = {}

    for k in faixa_k:
        if n <= 1000:
            medoides, rotulos, _ = fastpam_medoides(D_gower, k)
            sil_amostras = silhouette_samples(D_gower, rotulos, metric="precomputed") if len(np.unique(rotulos)) > 1 else np.zeros(n)
            sil_media = float(np.mean(sil_amostras))
        else:
            medoides, rotulos, _ = clara_escalavel(df_escores.to_numpy(dtype=float), k, rng)
            sub_s = rng.choice(n, size=1000, replace=False)
            D_s = matriz_distancia_gower_ordinal(df_escores.iloc[sub_s])
            sil_media = float(silhouette_score(D_s, rotulos[sub_s], metric="precomputed")) if len(np.unique(rotulos[sub_s])) > 1 else 0.0
            sil_amostras = np.full(n, sil_media)

        _, conts = np.unique(rotulos, return_counts=True)
        menor_grupo = int(np.min(conts)) if len(conts) == k else 0
        respeita_lgpd = bool(menor_grupo >= n_min_lgpd)

        wk_obs = 0.0
        for c_id in range(k):
            pts = coords_pcoa[rotulos == c_id]
            if len(pts) > 1:
                centro = np.mean(pts, axis=0)
                wk_obs += float(np.sum((pts - centro) ** 2))
        log_wk = math.log(max(wk_obs, 1e-9))

        logs_ref = []
        n_ref_gap = min(n, 300)
        for _ in range(B_gap):
            U_ref = rng.uniform(mins_p, maxs_p, size=(n_ref_gap, coords_pcoa.shape[1]))
            D_u = np.sqrt(np.maximum(0.0, np.sum((U_ref[:, None, :] - U_ref[None, :, :]) ** 2, axis=2)))
            _, rot_u, _ = fastpam_medoides(D_u, k, max_iter=30)
            wk_u = 0.0
            for c_id in range(k):
                pts_u = U_ref[rot_u == c_id]
                if len(pts_u) > 1:
                    wk_u += float(np.sum((pts_u - np.mean(pts_u, axis=0)) ** 2))
            if n > n_ref_gap:
                wk_u *= (n / float(n_ref_gap))
            logs_ref.append(math.log(max(wk_u, 1e-9)))

        gap_k = float(np.mean(logs_ref) - log_wk)
        sd_gap = float(np.std(logs_ref, ddof=1) * math.sqrt(1.0 + 1.0 / B_gap))

        avaliacoes_k.append({
            "k": k,
            "silhueta_media": round(sil_media, 4),
            "gap_stat": round(gap_k, 4),
            "gap_se": round(sd_gap, 4),
            "menor_cluster_n": menor_grupo,
            "respeita_minimo_lgpd": respeita_lgpd,
        })
        solucoes[k] = (medoides, rotulos, sil_media, sil_amostras)

    # k pela maior silhueta média entre as soluções que respeitam o mínimo de pessoas;
    # o gap é relatado (regra do 1 erro-padrão) como critério auxiliar, sem soma ad hoc.
    elegiveis = [av for av in avaliacoes_k if av["respeita_minimo_lgpd"]]
    nenhum_k_respeita_lgpd = not elegiveis
    if k_forcado in solucoes:
        k_escolhido = int(k_forcado)
    elif elegiveis:
        k_escolhido = max(elegiveis, key=lambda x: x["silhueta_media"])["k"]
    else:
        k_escolhido = max(avaliacoes_k, key=lambda x: x["silhueta_media"])["k"]

    k_gap_regra = None
    for i_av in range(len(avaliacoes_k) - 1):
        a, b = avaliacoes_k[i_av], avaliacoes_k[i_av + 1]
        if a["gap_stat"] >= b["gap_stat"] - b["gap_se"]:
            k_gap_regra = a["k"]
            break
    if k_gap_regra is None and avaliacoes_k:
        k_gap_regra = avaliacoes_k[-1]["k"]

    med_ot, rot_ot, sil_ot, sil_ind = solucoes[k_escolhido]

    ari_lpa = None
    try:
        # Sensibilidade: mistura gaussiana nos eixos principais da Gower (não é LPA nos escores)
        gmm = GaussianMixture(n_components=k_escolhido, covariance_type="diag", n_init=5, random_state=2026)
        rot_lpa = gmm.fit_predict(coords_pcoa)
        ari_lpa = round(float(adjusted_rand_score(rot_ot, rot_lpa)), 4)
    except Exception:
        ari_lpa = None

    return {
        "k_otimo": k_escolhido,
        "k_sugerido_hierarquico": k_sugerido_hier,
        "k_sugerido_gap": k_gap_regra,
        "nenhum_k_respeita_minimo_lgpd": nenhum_k_respeita_lgpd,
        "silhueta_media": round(sil_ot, 4),
        "ari_vs_lpa_sensibilidade": ari_lpa,
        "curva_selecao_k": avaliacoes_k,
        "medoides_indices": med_ot,
        "rotulos": rot_ot,
        "silhueta_individual": sil_ind,
    }


def cruzar_clusters_demografia_e_acm(rotulos_cluster, df_demo, rng, n_min_lgpd=10, alpha_sig=0.05):
    """Cruza clusters com demografia (Fisher/MC, V de Cramér, Haberman) e gera mapa ACM.
    Células com 1 a n_min_lgpd-1 pessoas têm contagem e resíduo suprimidos (None)."""
    nomes_clusters = np.array([f"C{r + 1}" for r in rotulos_cluster])
    cruzamentos = {}

    for col in df_demo.columns:
        tab_df = pd.crosstab(pd.Series(nomes_clusters, name="Cluster"), df_demo[col])
        tab = tab_df.to_numpy(dtype=float)
        p_val, v_cramer, chi2 = teste_associacao_contingencia(tab, rng)

        n_tot = float(tab.sum())
        s_lin = tab.sum(axis=1, keepdims=True)
        s_col = tab.sum(axis=0, keepdims=True)
        esp = (s_lin @ s_col) / max(n_tot, 1.0)
        prop_lin = 1.0 - (s_lin / max(n_tot, 1.0))
        prop_col = 1.0 - (s_col / max(n_tot, 1.0))
        denom = np.sqrt(np.maximum(esp * (prop_lin @ prop_col), 1e-12))
        z_haberman = (tab - esp) / denom

        residuos_dict = {}
        contagens_dict = {}
        n_suprimidas = 0
        for i_r, nome_c in enumerate(tab_df.index):
            residuos_dict[str(nome_c)] = {}
            contagens_dict[str(nome_c)] = {}
            for j_c, cat_d in enumerate(tab_df.columns):
                c_val = int(tab[i_r, j_c])
                if 0 < c_val < n_min_lgpd:
                    residuos_dict[str(nome_c)][str(cat_d)] = None
                    contagens_dict[str(nome_c)][str(cat_d)] = None
                    n_suprimidas += 1
                else:
                    residuos_dict[str(nome_c)][str(cat_d)] = round(float(z_haberman[i_r, j_c]), 3)
                    contagens_dict[str(nome_c)][str(cat_d)] = c_val

        cruzamentos[col] = {
            "p_value": round(p_val, 5),
            "v_cramer": round(v_cramer, 4),
            "chi2": round(chi2, 4),
            "significativo": bool(p_val < alpha_sig),
            "celulas_suprimidas_lgpd": n_suprimidas,
            "contagens": contagens_dict,
            "residuos_ajustados_haberman": residuos_dict,
        }

    if cruzamentos:
        chaves_cr = list(cruzamentos.keys())
        for c_cr, pb in zip(chaves_cr, ajuste_bh([cruzamentos[c]["p_value"] for c in chaves_cr])):
            cruzamentos[c_cr]["p_bh"] = round(pb, 5)
            cruzamentos[c_cr]["significativo"] = bool(pb < alpha_sig)

    mapa_acm = {"inercia_explicada": [0.0, 0.0], "pontos": []}
    try:
        df_cat = df_demo.copy()
        df_cat["Cluster_Percepcao"] = nomes_clusters
        Z_ind = pd.get_dummies(df_cat, prefix_sep="::", dtype=float)
        Z_ind = Z_ind.loc[:, (Z_ind.sum(axis=0) > 0) & (Z_ind.sum(axis=0) < len(Z_ind))]
        if Z_ind.shape[1] >= 3:
            P = Z_ind.to_numpy(dtype=float) / float(Z_ind.to_numpy().sum())
            r_m = P.sum(axis=1, keepdims=True)
            c_m = P.sum(axis=0, keepdims=True)
            S = (P - r_m @ c_m) / np.sqrt(np.maximum(r_m @ c_m, 1e-12))
            _, s_vals, vt = linalg.svd(S, full_matrices=False)
            autovals = s_vals ** 2
            n_eixos = min(2, len(s_vals))
            soma_inercia = float(np.sum(autovals)) if np.sum(autovals) > 1e-12 else 1.0
            coords_col = (vt[:n_eixos].T * s_vals[:n_eixos][None, :]) / np.sqrt(np.maximum(c_m.T, 1e-12))

            pontos_acm = []
            freq_cols = Z_ind.sum(axis=0).to_numpy()
            for idx_c, rotulo_completo in enumerate(Z_ind.columns):
                if freq_cols[idx_c] < n_min_lgpd:
                    continue  # categoria com menos de n_min_lgpd pessoas não é exibida
                var_origem, cat_nome = rotulo_completo.split("::", 1)
                x_c = float(coords_col[idx_c, 0])
                y_c = float(coords_col[idx_c, 1]) if n_eixos > 1 else 0.0
                pontos_acm.append({
                    "variavel": var_origem,
                    "categoria": cat_nome,
                    "tipo": "cluster" if var_origem == "Cluster_Percepcao" else "demografia",
                    "x": round(x_c, 4),
                    "y": round(y_c, 4),
                })
            mapa_acm = {
                "inercia_explicada": [
                    round(float(autovals[0] / soma_inercia) * 100.0, 2),
                    round(float(autovals[1] / soma_inercia) * 100.0, 2) if n_eixos > 1 else 0.0,
                ],
                "pontos": pontos_acm,
            }
    except Exception:
        pass

    return cruzamentos, mapa_acm


# ==============================================================================
# ETAPA 5: ESTABILIDADE BOOTSTRAP DE JACCARD (clusterboot) E HOMOLOGAÇÃO
# ==============================================================================

def bootstrap_jaccard_pam(D_gower, rotulos_orig, k, rng, n_boot=500):
    """Reamostragem bootstrap (Hennig, 2007 - clusterboot) sobre D_gower."""
    n = D_gower.shape[0]
    n_boot_efetivo = min(n_boot, 200) if n > 1000 else n_boot

    jaccards_acum = {c: [] for c in range(k)}
    for _ in range(n_boot_efetivo):
        amostra = rng.integers(0, n, size=n)
        unicos_orig = np.unique(amostra)
        if len(unicos_orig) < 2 * k:
            continue

        D_b = D_gower[amostra][:, amostra]
        _, rot_b, _ = fastpam_medoides(D_b, k, max_iter=25)

        conjuntos_boot = [set(amostra[rot_b == cb]) for cb in range(k)]
        for c_orig in range(k):
            set_orig = set(unicos_orig[rotulos_orig[unicos_orig] == c_orig])
            if not set_orig:
                continue
            melhor_j = 0.0
            for set_b in conjuntos_boot:
                uniao = len(set_orig | set_b)
                if uniao > 0:
                    j_val = len(set_orig & set_b) / float(uniao)
                    if j_val > melhor_j:
                        melhor_j = j_val
            jaccards_acum[c_orig].append(melhor_j)

    return {
        c: round(float(np.mean(vals)), 4) if vals else 0.0
        for c, vals in jaccards_acum.items()
    }


def bootstrap_estabilidade_folhas_ctree(Y_mat, df_demo, folhas_orig, minbucket, alpha_sig, rng, n_boot=150, fracao=0.80):
    """
    Estabilidade estrutural por Jaccard das folhas da árvore condicional, por SUBAMOSTRAGEM
    SEM REPOSIÇÃO (fracao da base). A reamostragem com reposição repete pessoas, o que torna os
    testes de permutação permissivos e faz as árvores reamostradas crescerem demais,
    subestimando a estabilidade.
    """
    n = len(df_demo)
    n_b_efetivo = min(n_boot, 120) if n <= 600 else 60
    tam = max(2 * minbucket, int(round(fracao * n)))
    jaccards_folhas = {f["id_folha"]: [] for f in folhas_orig}
    sets_orig_full = {f["id_folha"]: set(f["indices_internos"]) for f in folhas_orig}

    for _ in range(n_b_efetivo):
        amostra = rng.choice(n, size=min(n, tam), replace=False)
        unicos = set(amostra.tolist())
        Y_b = Y_mat[amostra]
        demo_b = df_demo.iloc[amostra].reset_index(drop=True)
        _, folhas_b, _ = construir_ctree_multivariada(
            Y_b, demo_b, minbucket=minbucket, alpha_sig=alpha_sig, rng=rng, n_perm=199, max_profundidade=4
        )
        sets_boot = [set(amostra[fb["indices_internos"]].tolist()) for fb in folhas_b]

        for id_f, s_full in sets_orig_full.items():
            s_orig_in_boot = s_full & unicos
            if not s_orig_in_boot:
                continue
            melhor_j = 0.0
            for sb in sets_boot:
                uniao = len(s_orig_in_boot | sb)
                if uniao > 0:
                    jv = len(s_orig_in_boot & sb) / float(uniao)
                    if jv > melhor_j:
                        melhor_j = jv
            jaccards_folhas[id_f].append(melhor_j)

    return {
        id_f: round(float(np.mean(vals)), 4) if vals else 0.0
        for id_f, vals in jaccards_folhas.items()
    }


def perfilar_grupo_escala_original(
    indices_pos,
    df_notas,
    escores_bruto_media,
    escores_bruto_mediana,
    escores_pomp,
    mapa_dim_itens,
    info_escala,
    rng,
):
    """Descreve o grupo candidato na escala original e calcula Delta de Cliff vs. restante."""
    n_total = len(df_notas)
    mascara_grp = np.zeros(n_total, dtype=bool)
    mascara_grp[indices_pos] = True
    mascara_resto = ~mascara_grp
    corte_fav = info_escala["corte_favoravel"]

    perfil_dims = {}
    deltas_abs = []
    dim_mais_distintiva = None
    maior_delta_sinal = 0.0

    for dim, cols in mapa_dim_itens.items():
        y_med = escores_bruto_media[dim].to_numpy(dtype=float)
        y_mdn = escores_bruto_mediana[dim].to_numpy(dtype=float)
        y_pomp = escores_pomp[dim].to_numpy(dtype=float)

        g_med = y_med[mascara_grp]
        g_mdn = y_mdn[mascara_grp]
        g_pomp = y_pomp[mascara_grp]
        r_med = y_med[mascara_resto]

        g_val = g_med[~np.isnan(g_med)]
        if len(g_val) == 0:
            perfil_dims[dim] = None
            continue

        q25, q75 = np.percentile(g_val, [25, 75])
        itens_g = df_notas.iloc[indices_pos][cols].to_numpy(dtype=float)
        itens_validos = itens_g[~np.isnan(itens_g)]
        pct_fav = float(np.mean(itens_validos >= corte_fav) * 100.0) if len(itens_validos) > 0 else 0.0

        d_cliff, ic_cliff = delta_cliff_ic(g_med, r_med, rng, n_boot=250)
        deltas_abs.append(abs(d_cliff))
        if abs(d_cliff) >= abs(maior_delta_sinal):
            maior_delta_sinal = d_cliff
            dim_mais_distintiva = dim

        perfil_dims[dim] = {
            "media_bruta": round(float(np.mean(g_val)), 4),
            "mediana_bruta": round(float(np.nanmedian(g_mdn)), 4),
            "iiq_bruto": round(float(q75 - q25), 4),
            "pomp_medio": round(float(np.nanmean(g_pomp)), 2),
            "percentual_favoravel": round(pct_fav, 2),
            "delta_cliff_vs_resto": d_cliff,
            "ic95_delta_cliff": ic_cliff,
        }

    return {
        "max_abs_delta_cliff": round(float(max(deltas_abs)), 4) if deltas_abs else 0.0,
        "delta_cliff_dimensao_chave": round(float(maior_delta_sinal), 4),
        "dimensao_mais_distintiva": dim_mais_distintiva,
        "dimensoes": perfil_dims,
    }


# ==============================================================================
# ORQUESTRADORES DE FASE 1 (DIAGNÓSTICO) E FASE 2 (AGRUPAMENTOS E HOMOLOGAÇÃO)
# ==============================================================================

def executar_fase1_diagnostico(payload_json):
    global ESTADO_SESSAO
    dados_entrada = json.loads(payload_json)
    registros = dados_entrada.get("dados") or []
    mapeamento = dados_entrada.get("mapeamento") or {}
    opcoes = parametrizar_opcoes(dados_entrada.get("opcoes") or {})

    rng = np.random.default_rng(int(opcoes["semente"]))
    emitir_progresso("Etapa 1/2: Lendo a escala (só números da lista de opções) e preparando demografia...", 35)

    df_bruto = pd.DataFrame(registros)
    if df_bruto.empty:
        raise ValueError("A base de dados enviada ao motor estatístico está vazia.")

    cols_demo = [c for c, info in mapeamento.items() if (info or {}).get("tipo") == "demo" and c in df_bruto.columns]
    mapa_dim_itens = {}
    itens_invertidos = set(opcoes.get("itensInvertidosExtras") or [])

    for col, info in mapeamento.items():
        if (info or {}).get("tipo") == "dim" and (info or {}).get("valor") and col in df_bruto.columns:
            dim_nome = str(info["valor"]).strip()
            mapa_dim_itens.setdefault(dim_nome, []).append(col)
            if info.get("invertida") is True:
                itens_invertidos.add(col)

    cols_dim_todas = [col for lista in mapa_dim_itens.values() for col in lista]
    if not cols_dim_todas:
        raise ValueError("Nenhuma coluna foi associada a dimensões do clima no mapeamento.")

    # 1. Leitura estrita: só números da lista de opções; texto, branco e fora da escala -> NA
    df_notas_todas, mascaras_ausencia, info_escala = codificar_itens_escala_dinamica(
        df_bruto, cols_dim_todas, itens_invertidos, opcoes.get("escalaConfig")
    )

    # 2. Preparação e auditoria das variáveis demográficas
    df_demo, auditoria_demo = preparar_demografia(
        df_bruto,
        cols_demo,
        mapeamento,
        opcoes.get("fusoesDemograficas"),
        int(opcoes["n_min_fusao_demo"]),
        int(opcoes["n_min_lgpd"]),
    )

    # 3. Retenção de respondentes: sai quem tem mais NA que o corte (todo NA conta)
    n_itens_total = len(cols_dim_todas)
    taxa_na_resp = mascaras_ausencia["na"].sum(axis=1) / float(n_itens_total)
    tem_minimo_respostas = df_notas_todas.notna().sum(axis=1) >= 2
    mascara_resp_validos = (taxa_na_resp <= float(opcoes["corte_na_resp"])) & tem_minimo_respostas

    df_notas_ret = df_notas_todas.loc[mascara_resp_validos].reset_index(drop=True)
    df_demo_ret = df_demo.loc[mascara_resp_validos].reset_index(drop=True)
    masks_ret = {
        k: m_df.loc[mascara_resp_validos].reset_index(drop=True)
        for k, m_df in mascaras_ausencia.items()
    }
    n_ret = len(df_notas_ret)

    emitir_progresso("Etapa 1/2: Auditando a incidência de NA por grupo demográfico...", 55)

    # 4. Auditoria por item
    auditoria_itens = {}
    associacoes_ausencia = []
    itens_acima_corte_na = []
    corte_fav = info_escala["corte_favoravel"]

    for dim, cols_b in mapa_dim_itens.items():
        for col in cols_b:
            arr_val = df_notas_ret[col].to_numpy(dtype=float)
            m_na = masks_ret["na"][col].to_numpy(dtype=bool)
            m_fora = masks_ret["fora_escala"][col].to_numpy(dtype=bool)
            m_val = ~m_na

            tx_na = float(np.mean(m_na)) if n_ret > 0 else 0.0
            if tx_na > float(opcoes["corte_na_item"]):
                itens_acima_corte_na.append(col)

            vals = arr_val[m_val]
            dist_freq = {str(int(c) if float(c).is_integer() else c): int(np.sum(vals == c)) for c in info_escala["categorias"]}
            if len(vals) > 0:
                q25, q75 = np.percentile(vals, [25, 75])
                mediana_i = float(np.median(vals))
                media_i = float(np.mean(vals))
                iiq_i = float(q75 - q25)
                fav_i = float(np.mean(vals >= corte_fav) * 100.0)
            else:
                mediana_i = media_i = iiq_i = fav_i = None

            auditoria_itens[col] = {
                "dimensao": dim,
                "n_validos": int(len(vals)),
                "n_na": int(np.sum(m_na)),
                "taxa_na": round(tx_na, 4),
                "n_fora_da_escala": int(np.sum(m_fora)),
                "alerta_excesso_na": bool(tx_na > float(opcoes["corte_na_item"])),
                "mediana": mediana_i,
                "iiq": iiq_i,
                "media_referencia": media_i,
                "percentual_favoravel": fav_i,
                "distribuicao_escala": dist_freq,
            }

            if int(np.sum(m_na)) >= 5 and int(np.sum(m_val)) >= 5:
                for col_d in cols_demo:
                    tab_aus = pd.crosstab(pd.Series(m_na), df_demo_ret[col_d]).to_numpy(dtype=float)
                    p_aus, v_aus, _ = teste_associacao_contingencia(tab_aus, rng, n_sim=999)
                    taxas_por_cat = {}
                    for cat_nome, grp_idx in df_demo_ret.groupby(col_d).groups.items():
                        if len(grp_idx) >= int(opcoes["n_min_lgpd"]):
                            taxas_por_cat[str(cat_nome)] = round(float(np.mean(m_na[list(grp_idx)])), 4)
                    associacoes_ausencia.append({
                        "item": col,
                        "dimensao": dim,
                        "variavel_demo": col_d,
                        "p_value": round(p_aus, 5),
                        "v_cramer": round(v_aus, 4),
                        "taxa_na_por_grupo": taxas_por_cat,
                    })

    # Correção global (Benjamini-Hochberg) dos testes de NA x demografia; mantém só os significativos
    if associacoes_ausencia:
        p_bh = ajuste_bh([a["p_value"] for a in associacoes_ausencia])
        for a, pb in zip(associacoes_ausencia, p_bh):
            a["p_bh"] = round(pb, 5)
        associacoes_ausencia = [a for a in associacoes_ausencia if a["p_bh"] < float(opcoes["alpha_sig"])]
        associacoes_ausencia.sort(key=lambda a: a["p_bh"])

    emitir_progresso("Etapa 2/2: Validando dimensões oficiais (Policórica, Ômega, Mokken e DIF)...", 80)

    # 5. Validação psicométrica bloco a bloco
    psicometria_dimensoes = {}
    todos_alertas_inversao = []
    for dim, cols_b in mapa_dim_itens.items():
        res_psico = validar_bloco_psicometrico(df_notas_ret[cols_b], info_escala["categorias"])
        psicometria_dimensoes[dim] = res_psico
        for it_alerta in res_psico["itens_alerta_inversao"]:
            todos_alertas_inversao.append({"dimensao": dim, "item": it_alerta})

    alertas_dif = testar_dif_itens(df_notas_ret, mapa_dim_itens, df_demo_ret, float(opcoes["alpha_sig"]))

    ESTADO_SESSAO = {
        # Base ORIGINAL (antes do corte de respondentes), para reprocessar com outros cortes
        "registros_originais": registros,
        "df_notas_ret": df_notas_ret,
        "df_demo_ret": df_demo_ret,
        "mapeamento": mapeamento,
        "mapa_dim_itens": mapa_dim_itens,
        "cols_demo": cols_demo,
        "info_escala": info_escala,
        "opcoes": opcoes,
        "n_bruto": len(df_bruto),
        "n_retido": n_ret,
        "auditoria_itens": auditoria_itens,
        "associacoes_ausencia": associacoes_ausencia,
        "auditoria_demo": auditoria_demo,
        "psicometria_dimensoes": psicometria_dimensoes,
        "alertas_dif": alertas_dif,
        "itens_acima_corte_na": itens_acima_corte_na,
    }

    resumo_diagnostico = {
        "meta_fase1": {
            "n_bruto": len(df_bruto),
            "n_retido": n_ret,
            "n_excluidos_por_na": int(len(df_bruto) - n_ret),
            "corte_na_respondente": float(opcoes["corte_na_resp"]),
            "n_dimensoes": len(mapa_dim_itens),
            "n_afirmativas": n_itens_total,
            "n_variaveis_demograficas": len(cols_demo),
        },
        "escala_detectada": info_escala,
        "auditoria_demografica": auditoria_demo,
        "auditoria_ausencias": {
            "itens_com_alerta_excesso_na": itens_acima_corte_na,
            "associacoes_significativas_na_demografia": associacoes_ausencia,
            "itens": auditoria_itens,
        },
        "psicometria_dimensoes": psicometria_dimensoes,
        "alertas_revisao_humana": {
            "numeros_fora_da_escala": info_escala["avisos_fora_da_escala"],
            "colunas_quase_so_texto": info_escala["colunas_quase_so_texto"],
            "possiveis_itens_nao_invertidos": todos_alertas_inversao,
            "itens_excesso_na": itens_acima_corte_na,
            "categorias_demograficas_abaixo_fusao": {
                c: info["categorias_abaixo_fusao"]
                for c, info in auditoria_demo.items()
                if info["categorias_abaixo_fusao"]
            },
            "alertas_dif": alertas_dif,
            "requer_atencao": bool(
                todos_alertas_inversao
                or itens_acima_corte_na
                or info_escala["avisos_fora_da_escala"]
                or info_escala["colunas_quase_so_texto"]
                or any(info["categorias_abaixo_fusao"] for info in auditoria_demo.values())
            ),
        },
        "parametros_atuais": opcoes,
    }
    return json.dumps(sanitizar_json(resumo_diagnostico))



def executar_fase2_agrupamentos(payload_json):
    global ESTADO_SESSAO
    entrada = json.loads(payload_json) if payload_json else {}

    if entrada.get("dados") is not None or not ESTADO_SESSAO:
        executar_fase1_diagnostico(json.dumps(entrada))
    elif entrada.get("opcoes"):
        novas_op = entrada["opcoes"]
        mudou_base = any(
            k in novas_op and novas_op[k] is not None
            for k in ("escalaConfig", "itensInvertidosExtras", "fusoesDemograficas", "corte_na_resp", "corte_branco_resp")
        )
        op_mescladas = parametrizar_opcoes({**ESTADO_SESSAO["opcoes"], **novas_op})
        ESTADO_SESSAO["opcoes"] = op_mescladas
        if mudou_base:
            # Reprocessa a partir da base ORIGINAL: relaxar um corte traz de volta quem havia saído
            re_payload = {
                "dados": ESTADO_SESSAO["registros_originais"],
                "mapeamento": ESTADO_SESSAO["mapeamento"],
                "opcoes": op_mescladas,
            }
            executar_fase1_diagnostico(json.dumps(re_payload))

    opcoes = ESTADO_SESSAO["opcoes"]
    rng = np.random.default_rng(int(opcoes["semente"]))
    df_demo = ESTADO_SESSAO["df_demo_ret"].copy()
    info_escala = ESTADO_SESSAO["info_escala"]
    s_min, s_max = info_escala["min"], info_escala["max"]
    n_min_lgpd = int(opcoes["n_min_lgpd"])

    alpha_sig = float(opcoes["alpha_sig"])
    corte_awg = float(opcoes["corte_awg"])
    if "itensExcluidos" in (entrada.get("opcoes") or {}):
        itens_excluidos = set(opcoes.get("itensExcluidos") or [])
    elif opcoes.get("excluirItensAcimaCorteNA"):
        itens_excluidos = set(ESTADO_SESSAO["itens_acima_corte_na"])
    else:
        itens_excluidos = set()  # nenhum item sai automaticamente por excesso de NA

    mapa_dim_ativos = {}
    for dim, cols in ESTADO_SESSAO["mapa_dim_itens"].items():
        ativos = [c for c in cols if c not in itens_excluidos]
        if ativos:
            mapa_dim_ativos[dim] = ativos

    if not mapa_dim_ativos:
        raise ValueError("Todas as afirmativas foram excluídas do agrupamento. Relaxe o corte de 'Não se aplica'.")

    cols_ativas = [c for cols in mapa_dim_ativos.values() for c in cols]

    emitir_progresso("Etapa 2/5: Calculando escores Ridit e brutos sobre as respostas válidas...", 40)

    # Sem imputação: todas as respostas desconsideradas permanecem estritamente como NaN
    df_notas = ESTADO_SESSAO["df_notas_ret"][cols_ativas].copy()

    escores_ridit, escores_bruto_med, escores_bruto_mdn, escores_pomp = calcular_dupla_metrica_escores(
        df_notas, mapa_dim_ativos, info_escala, float(opcoes["min_itens_dim"])
    )

    m_tem_dim = ~escores_ridit.isna().all(axis=1)
    escores_ridit = escores_ridit.loc[m_tem_dim].reset_index(drop=True)
    escores_bruto_med = escores_bruto_med.loc[m_tem_dim].reset_index(drop=True)
    escores_bruto_mdn = escores_bruto_mdn.loc[m_tem_dim].reset_index(drop=True)
    escores_pomp = escores_pomp.loc[m_tem_dim].reset_index(drop=True)
    df_notas = df_notas.loc[m_tem_dim].reset_index(drop=True)
    df_demo = df_demo.loc[m_tem_dim].reset_index(drop=True)
    n_analise = len(escores_ridit)

    emitir_progresso("Etapa 3/5: Avaliando heterogeneidade global (Hopkins, ADM e geometria de Gower)...", 52)

    k_teto_teste = min(int(opcoes["k_max"]), max(int(opcoes["k_min"]), n_analise // max(n_min_lgpd, 5)))
    faixa_k_teste = list(range(int(opcoes["k_min"]), k_teto_teste + 1))
    hopkins_global = estatistica_hopkins(escores_ridit, rng)
    estrutura_nivel = teste_estrutura_agrupamento(escores_ridit, faixa_k_teste, rng)
    p_estrutura_nivel = min(1.0, 2.0 * min(hopkins_global["p_valor"], estrutura_nivel["p_valor"]))
    hopkins_global["tendencia_significativa"] = bool(hopkins_global["p_valor"] < alpha_sig)
    estrutura_nivel["p_valor_combinado_bonferroni"] = round(p_estrutura_nivel, 4)
    estrutura_nivel["grupos_detectados"] = bool(p_estrutura_nivel < alpha_sig)
    concordancia_institucional = calcular_concordancia_intragrupo(
        df_notas, np.arange(n_analise), mapa_dim_ativos, info_escala, corte_awg
    )

    if opcoes["metodoMedia"] == "itens_dimensao":
        media_global_resp = df_notas.mean(axis=1)
    else:
        media_global_resp = escores_bruto_med.mean(axis=1)

    corte_fav = info_escala["corte_favoravel"]
    if opcoes["metodoPercentual"] == "proporcional":
        todos_vals_itens = df_notas.to_numpy(dtype=float)
        todos_vals_itens = todos_vals_itens[~np.isnan(todos_vals_itens)]
        pct_global = float(np.mean(todos_vals_itens >= corte_fav) * 100.0) if len(todos_vals_itens) > 0 else 0.0
    else:
        pct_global = float(((media_global_resp.mean() - s_min) / max(s_max - s_min, 1e-9)) * 100.0)

    resumo_dimensoes_geral = {}
    for dim in mapa_dim_ativos:
        v_med = escores_bruto_med[dim].dropna().to_numpy()
        v_mdn = escores_bruto_mdn[dim].dropna().to_numpy()
        q25, q75 = np.percentile(v_med, [25, 75]) if len(v_med) > 0 else (0.0, 0.0)
        it_dim = df_notas[mapa_dim_ativos[dim]].to_numpy(dtype=float)
        it_dim = it_dim[~np.isnan(it_dim)]
        pct_fav_d = float(np.mean(it_dim >= corte_fav) * 100.0) if len(it_dim) > 0 else 0.0
        pomp_d = float(escores_pomp[dim].mean())

        resumo_dimensoes_geral[dim] = {
            "n_validos": int(len(v_med)),
            "media": round(float(np.mean(v_med)), 4) if len(v_med) > 0 else None,
            "mediana": round(float(np.median(v_mdn)), 4) if len(v_mdn) > 0 else None,
            "iiq": round(float(q75 - q25), 4),
            "pomp": round(pomp_d, 2),
            "percentual_favoravel": round(pct_fav_d, 2),
            "concordancia_global": concordancia_institucional["por_dimensao"].get(dim),
            "psicometria": ESTADO_SESSAO["psicometria_dimensoes"].get(dim),
        }

    D_gower_nivel = matriz_distancia_gower_ordinal(escores_ridit)
    pares_sem_intersecao = int(getattr(matriz_distancia_gower_ordinal, "ultimos_pares_sem_intersecao", 0))
    coords_pcoa_nivel, _ = pcoa_gower(D_gower_nivel)
    Y_euc_nivel, soma_aut_pos, soma_aut_neg = coordenadas_euclidianas_completas(D_gower_nivel)

    emitir_progresso("Etapa 4A/5: Executando Via Supervisionada (Kruskal-Dunn, PERMANOVA, CTree e Floresta)...", 66)

    univariada_demo = analise_univariada_demografia(
        escores_bruto_med, df_demo, alpha_sig, rng, n_min_lgpd
    )
    perm_individual, perm_interacoes = executar_permanova_completa(
        Y_euc_nivel, df_demo, int(opcoes["n_perm"]), rng, alpha_sig
    )

    if not escores_ridit.isna().any().any():
        Y_supervisionada = escores_ridit.to_numpy(dtype=float)
    else:
        Y_supervisionada = coords_pcoa_nivel

    arvore_json, folhas_brutas, rotulos_folha = construir_ctree_multivariada(
        Y_supervisionada,
        df_demo,
        minbucket=n_min_lgpd,
        alpha_sig=alpha_sig,
        rng=rng,
        n_perm=min(int(opcoes["n_perm"]), 999),
    )
    floresta = importancia_floresta_permutacional(Y_supervisionada, df_demo, n_min_lgpd, rng)
    imp_floresta = floresta["ranking"]

    demografia_consolidada = {}
    for col_d in df_demo.columns:
        demografia_consolidada[col_d] = {
            "permanova": perm_individual.get(col_d),
            "importancia_floresta": imp_floresta.get(col_d, 0.0),
            "importancia_floresta_absoluta": floresta["importancia_absoluta"].get(col_d),
            "post_hoc": univariada_demo.get(col_d, {}),
        }

    emitir_progresso("Etapa 4B/5: Executando Via Não Supervisionada (PAM/CLARA Nível e Formato + ACM)...", 80)

    sol_pam_nivel = selecionar_pam_otimo(
        escores_ridit,
        D_gower_nivel,
        coords_pcoa_nivel,
        int(opcoes["k_min"]),
        int(opcoes["k_max"]),
        n_min_lgpd,
        rng,
        opcoes.get("kForcadoNivel"),
    )
    cruzamento_nivel, mapa_acm_nivel = cruzar_clusters_demografia_e_acm(
        sol_pam_nivel["rotulos"], df_demo, rng, n_min_lgpd, alpha_sig
    )

    ridit_centrado = escores_ridit.sub(escores_ridit.mean(axis=1), axis=0)
    estrutura_formato = teste_estrutura_agrupamento(ridit_centrado, faixa_k_teste, rng)
    estrutura_formato["grupos_detectados"] = bool(estrutura_formato["p_valor"] < alpha_sig)
    D_gower_formato = matriz_distancia_gower_ordinal(ridit_centrado)
    coords_pcoa_formato, _ = pcoa_gower(D_gower_formato)
    sol_pam_formato = selecionar_pam_otimo(
        ridit_centrado,
        D_gower_formato,
        coords_pcoa_formato,
        int(opcoes["k_min"]),
        int(opcoes["k_max"]),
        n_min_lgpd,
        rng,
        opcoes.get("kForcadoFormato"),
    )
    cruzamento_formato, _ = cruzar_clusters_demografia_e_acm(
        sol_pam_formato["rotulos"], df_demo, rng, n_min_lgpd, alpha_sig
    )

    emitir_progresso("Etapa 5/5: Triangulando vias, rodando Bootstrap de Jaccard e homologando grupos...", 90)

    icc_arvore = calcular_icc_particao(escores_bruto_med, rotulos_folha)
    icc_clusters_nivel = calcular_icc_particao(escores_bruto_med, sol_pam_nivel["rotulos"])
    icc_clusters_formato = calcular_icc_particao(escores_bruto_med, sol_pam_formato["rotulos"])
    for _icc in (icc_clusters_nivel, icc_clusters_formato):
        _icc["observacao"] = "Descritivo: em clusters o ICC é alto por construção e não serve de critério."

    jaccard_clusters_nivel = bootstrap_jaccard_pam(
        D_gower_nivel, sol_pam_nivel["rotulos"], sol_pam_nivel["k_otimo"], rng, int(opcoes["n_boot"])
    )
    jaccard_clusters_formato = bootstrap_jaccard_pam(
        D_gower_formato, sol_pam_formato["rotulos"], sol_pam_formato["k_otimo"], rng, min(int(opcoes["n_boot"]), 250)
    )
    jaccard_folhas = (
        bootstrap_estabilidade_folhas_ctree(
            Y_supervisionada, df_demo, folhas_brutas, n_min_lgpd, alpha_sig, rng,
            fracao=float(opcoes["fracao_subamostra"]),
        )
        if len(folhas_brutas) > 1
        else {folhas_brutas[0]["id_folha"]: 1.0}
    )

    ari_vias = float(adjusted_rand_score(rotulos_folha, sol_pam_nivel["rotulos"])) if len(folhas_brutas) > 1 else 0.0
    nmi_vias = float(normalized_mutual_info_score(rotulos_folha, sol_pam_nivel["rotulos"])) if len(folhas_brutas) > 1 else 0.0

    tab_cruzada_vias = pd.crosstab(
        pd.Series(rotulos_folha, name="Folha_Arvore"),
        pd.Series([f"C{c + 1}" for c in sol_pam_nivel["rotulos"]], name="Cluster_PAM"),
    ).to_dict()

    corte_adm = info_escala["corte_adm_critico"]
    corte_delta = float(opcoes["corte_delta_cliff"])
    corte_jaccard = float(opcoes["corte_jaccard"])

    climas_homologados = []
    candidatos_rejeitados = []

    def _avaliar_checklist(conc_obj, perfil_obj, jaccard_val, n_grp, eh_cluster=False, estrutura_ok=True):
        """
        Travas: concordância (rwg(j) OU awg >= corte_awg), efeito, estabilidade e mínimo de pessoas.
        Para clusters, o efeito e o ICC são altos por construção (o PAM separa justamente pelas
        diferenças), então o efeito é só descritivo; no lugar dele entra o teste de existência
        de grupos (estrutura_ok).
        """
        awg_m = conc_obj["awg_medio"]
        rwg_m = conc_obj["rwg_j_medio"]
        c1_conc = bool(
            (awg_m is not None and awg_m >= corte_awg)
            or (rwg_m is not None and rwg_m >= corte_awg)
        )
        c2_efeito = bool(perfil_obj["max_abs_delta_cliff"] >= corte_delta)
        c3_estab = bool(jaccard_val >= corte_jaccard)
        c4_lgpd = bool(n_grp >= n_min_lgpd)
        if eh_cluster:
            aprovado = bool(estrutura_ok and c1_conc and c3_estab and c4_lgpd)
        else:
            aprovado = bool(c1_conc and c2_efeito and c3_estab and c4_lgpd)
        res = {
            "aprovado_todas_travas": aprovado,
            "concordancia_interna_ok": c1_conc,
            "tamanho_efeito_moderado_ok": c2_efeito,
            "estabilidade_bootstrap_ok": c3_estab,
            "anonimato_lgpd_ok": c4_lgpd,
        }
        if eh_cluster:
            res["existencia_de_grupos_ok"] = bool(estrutura_ok)
            res["efeito_apenas_descritivo"] = True
        return res

    folhas_detalhadas = []
    arvore_dividiu = len(folhas_brutas) > 1
    for f in folhas_brutas:
        idx_f = np.array(f["indices_internos"], dtype=int)
        conc_f = calcular_concordancia_intragrupo(df_notas, idx_f, mapa_dim_ativos, info_escala, corte_awg)
        perfil_f = perfilar_grupo_escala_original(
            idx_f, df_notas, escores_bruto_med, escores_bruto_mdn, escores_pomp, mapa_dim_ativos, info_escala, rng
        )
        jac_f = jaccard_folhas.get(f["id_folha"], 0.0)
        chk_f = _avaliar_checklist(conc_f, perfil_f, jac_f, f["n"])

        clusters_na_folha = sol_pam_nivel["rotulos"][idx_f]
        vals_c, cnts_c = np.unique(clusters_na_folha, return_counts=True)
        concentracao_max = float(np.max(cnts_c) / len(idx_f)) if len(cnts_c) > 0 else 0.0
        cluster_dominante = f"C{int(vals_c[np.argmax(cnts_c)]) + 1}" if len(cnts_c) > 0 else None

        if not arvore_dividiu:
            tipologia_f = "População Geral (Nenhuma interseção demográfica significativa)"
        elif chk_f["aprovado_todas_travas"] and concentracao_max >= 0.50:
            tipologia_f = "Clima de Grupo Estrutural / Interseccional"
        elif chk_f["aprovado_todas_travas"]:
            tipologia_f = "Clima de Grupo Demográfico Homogêneo"
        elif chk_f["tamanho_efeito_moderado_ok"] and not chk_f["concordancia_interna_ok"]:
            tipologia_f = "Desigualdade Demográfica de Nível sem Clima Compartilhado"
        else:
            tipologia_f = "Partição Demográfica de Baixo Contraste ou Instável"

        obj_folha = {
            "id_grupo": f["id_folha"],
            "origem": "Via 4A (Supervisionada - Árvore Condicional)",
            "regra_definicao": f["regra"],
            "n": f["n"],
            "percentual_amostra": round((f["n"] / float(n_analise)) * 100.0, 2),
            "cluster_dominante": cluster_dominante,
            "taxa_concentracao_cluster": round(concentracao_max, 4),
            "concordancia": conc_f,
            "jaccard_bootstrap": jac_f,
            "perfil": perfil_f,
            "checklist_homologacao": chk_f,
            "tipologia_diagnostica": tipologia_f,
        }
        folhas_detalhadas.append(obj_folha)
        if arvore_dividiu:
            if chk_f["aprovado_todas_travas"]:
                climas_homologados.append(obj_folha)
            else:
                candidatos_rejeitados.append(obj_folha)

    def _detalhar_clusters(sol_pam, cruz_demo, jaccards_map, rotulo_tipo, estrutura_ok):
        lista_c = []
        k_c = sol_pam["k_otimo"]
        rot_c = sol_pam["rotulos"]
        sil_ind = sol_pam["silhueta_individual"]

        for cid in range(k_c):
            idx_c = np.where(rot_c == cid)[0]
            nome_c = f"C{cid + 1}"
            conc_c = calcular_concordancia_intragrupo(df_notas, idx_c, mapa_dim_ativos, info_escala, corte_awg)
            perfil_c = perfilar_grupo_escala_original(
                idx_c, df_notas, escores_bruto_med, escores_bruto_mdn, escores_pomp, mapa_dim_ativos, info_escala, rng
            )
            jac_c = jaccards_map.get(cid, 0.0)
            chk_c = _avaliar_checklist(conc_c, perfil_c, jac_c, len(idx_c), eh_cluster=True, estrutura_ok=estrutura_ok)

            marcadores_demo = []
            for var_d, info_cr in cruz_demo.items():
                if not info_cr.get("significativo"):
                    continue  # só marca categorias quando o cruzamento como um todo é significativo
                res_c = (info_cr.get("residuos_ajustados_haberman") or {}).get(nome_c) or {}
                for cat_d, z_val in res_c.items():
                    if z_val is not None and z_val >= 1.96:
                        marcadores_demo.append({"variavel": var_d, "categoria": cat_d, "z_haberman": z_val})
            marcadores_demo.sort(key=lambda x: x["z_haberman"], reverse=True)

            if chk_c["aprovado_todas_travas"]:
                if marcadores_demo:
                    tipologia_c = "Clima de Grupo com Base Identitária/Funcional/Espacial"
                else:
                    tipologia_c = "Ilha de Percepção Transversal (Oculta às Variáveis Demográficas)"
            else:
                tipologia_c = "Agrupamento Exploratório Não Homologado"

            medoide_pos = int(sol_pam["medoides_indices"][cid])
            perfil_medoide = {
                dim: round(float(escores_bruto_med.iloc[medoide_pos][dim]), 3)
                if not math.isnan(float(escores_bruto_med.iloc[medoide_pos][dim]))
                else None
                for dim in mapa_dim_ativos
            }

            obj_c = {
                "id_grupo": f"{nome_c}_{rotulo_tipo}",
                "codigo_curto": nome_c,
                "origem": f"Via 4B (Não Supervisionada - PAM {rotulo_tipo})",
                "n": int(len(idx_c)),
                "percentual_amostra": round((len(idx_c) / float(n_analise)) * 100.0, 2),
                "silhueta_media_cluster": round(float(np.mean(sil_ind[idx_c])), 4) if len(idx_c) > 0 else 0.0,
                "medoide_perfil_bruto": perfil_medoide,
                "marcadores_demograficos_super_representados": marcadores_demo,
                "concordancia": conc_c,
                "jaccard_bootstrap": jac_c,
                "perfil": perfil_c,
                "checklist_homologacao": chk_c,
                "tipologia_diagnostica": tipologia_c,
            }
            lista_c.append(obj_c)
            if rotulo_tipo == "Nivel":
                if chk_c["aprovado_todas_travas"]:
                    climas_homologados.append(obj_c)
                else:
                    candidatos_rejeitados.append(obj_c)
        return lista_c

    clusters_nivel_det = _detalhar_clusters(
        sol_pam_nivel, cruzamento_nivel, jaccard_clusters_nivel, "Nivel", estrutura_nivel["grupos_detectados"]
    )
    clusters_formato_det = _detalhar_clusters(
        sol_pam_formato, cruzamento_formato, jaccard_clusters_formato, "Formato", estrutura_formato["grupos_detectados"]
    )

    cont_folhas = pd.Series(rotulos_folha).value_counts().to_dict()
    cont_cn = pd.Series(sol_pam_nivel["rotulos"]).value_counts().to_dict()
    cont_cf = pd.Series(sol_pam_formato["rotulos"]).value_counts().to_dict()

    df_export = df_demo.copy()
    for dim in mapa_dim_ativos:
        df_export[f"Escore_Bruto_{dim}"] = escores_bruto_med[dim].round(3)
        df_export[f"Escore_Ridit_{dim}"] = escores_ridit[dim].round(4)

    df_export["Grupo_Arvore_4A"] = [
        f if cont_folhas.get(f, 0) >= n_min_lgpd else "Suprimido_LGPD"
        for f in rotulos_folha
    ]
    df_export["Cluster_Nivel_4B"] = [
        f"C{c + 1}" if cont_cn.get(c, 0) >= n_min_lgpd else "Suprimido_LGPD"
        for c in sol_pam_nivel["rotulos"]
    ]
    df_export["Cluster_Formato_4B"] = [
        f"CF{c + 1}" if cont_cf.get(c, 0) >= n_min_lgpd else "Suprimido_LGPD"
        for c in sol_pam_formato["rotulos"]
    ]

    resultado_final = {
        "meta": {
            "versao_motor": "3.0.0-revisao-2026-12-08",
            "n_bruto": ESTADO_SESSAO["n_bruto"],
            "n_valido_analise": n_analise,
            "escala": info_escala,
            "tratamento_ausencias": "so_numeros_da_escala; texto_branco_e_fora_da_escala_viram_NA; sem_imputacao",
            "gower_pares_sem_dimensao_em_comum": pares_sem_intersecao,
            "gower_autovalores": {"soma_positivos": round(soma_aut_pos, 4), "soma_negativos": round(soma_aut_neg, 4)},
            "itens_excluidos_agrupamento": sorted(list(itens_excluidos)),
            "opcoes_calculo": opcoes,
        },
        "clima_geral": {
            "indice_global": {
                "media": round(float(media_global_resp.mean()), 4),
                "mediana": round(float(media_global_resp.median()), 4),
                "iiq": round(float(media_global_resp.quantile(0.75) - media_global_resp.quantile(0.25)), 4),
                "percentual": round(pct_global, 2),
                "hopkins_tendencia_cluster": hopkins_global["H"],
                "hopkins": hopkins_global,
                "teste_existencia_grupos_nivel": estrutura_nivel,
                "concordancia_institucional": {
                    "awg_medio": concordancia_institucional["awg_medio"],
                    "adm_medio": concordancia_institucional["adm_medio"],
                    "rwg_j_medio": concordancia_institucional["rwg_j_medio"],
                },
            },
            "dimensoes": resumo_dimensoes_geral,
        },
        "auditoria_qualidade": {
            "demografia": ESTADO_SESSAO["auditoria_demo"],
            "ausencias_associadas_demografia": ESTADO_SESSAO["associacoes_ausencia"],
            "itens": ESTADO_SESSAO["auditoria_itens"],
            "alertas_dif": ESTADO_SESSAO["alertas_dif"],
        },
        "demografia": demografia_consolidada,
        "via_supervisionada_4a": {
            "permanova_interacoes_2a_ordem": perm_interacoes,
            "ranking_importancia_floresta": imp_floresta,
            "floresta": floresta,
            "icc_particao": icc_arvore,
            "arvore_estrutura": arvore_json,
            "folhas_grupos": folhas_detalhadas,
        },
        "via_nao_supervisionada_4b": {
            "nivel": {
                "k_otimo": sol_pam_nivel["k_otimo"],
                "k_sugerido_hierarquico": sol_pam_nivel["k_sugerido_hierarquico"],
                "k_sugerido_gap": sol_pam_nivel["k_sugerido_gap"],
                "teste_existencia_grupos": estrutura_nivel,
                "silhueta_media": sol_pam_nivel["silhueta_media"],
                "ari_vs_lpa_sensibilidade": sol_pam_nivel["ari_vs_lpa_sensibilidade"],
                "curva_selecao_k": sol_pam_nivel["curva_selecao_k"],
                "icc_particao": icc_clusters_nivel,
                "clusters": clusters_nivel_det,
                "cruzamento_demografico": cruzamento_nivel,
                "mapa_acm": mapa_acm_nivel,
            },
            "formato_centrado": {
                "k_otimo": sol_pam_formato["k_otimo"],
                "silhueta_media": sol_pam_formato["silhueta_media"],
                "teste_existencia_grupos": estrutura_formato,
                "ari_vs_lpa_sensibilidade": sol_pam_formato["ari_vs_lpa_sensibilidade"],
                "curva_selecao_k": sol_pam_formato["curva_selecao_k"],
                "icc_particao": icc_clusters_formato,
                "clusters": clusters_formato_det,
                "cruzamento_demografico": cruzamento_formato,
            },
        },
        "triangulacao_homologacao": {
            "ari_arvore_vs_clusters_nivel": round(ari_vias, 4),
            "nmi_arvore_vs_clusters_nivel": round(nmi_vias, 4),
            "tabela_cruzada_folhas_vs_clusters": tab_cruzada_vias,
            "criterios_aplicados": {
                "awg_ou_rwg_j_min": corte_awg,
                "adm_max_escala_descritivo": round(corte_adm, 4),
                "clusters_exigem_teste_existencia_de_grupos": True,
                "efeito_e_icc_de_clusters_sao_descritivos": True,
                "delta_cliff_min": corte_delta,
                "jaccard_bootstrap_min": corte_jaccard,
                "n_min_lgpd": n_min_lgpd,
            },
            "total_climas_homologados": len(climas_homologados),
            "climas_de_grupo_homologados": climas_homologados,
            "grupos_candidatos_rejeitados": candidatos_rejeitados,
        },
        # Microdados (uma linha por pessoa) só saem se exportarMicrodados = True (risco LGPD)
        "dados_com_clusters": df_export.to_dict(orient="records") if opcoes.get("exportarMicrodados") else [],
    }

    return json.dumps(sanitizar_json(resultado_final))


def limpar_estado_sessao():
    global ESTADO_SESSAO
    ESTADO_SESSAO.clear()
    gc.collect()
    return json.dumps({"limpo": True})

`;

async function garantirMotorInicializado() {
    if (motorPyodide) return motorPyodide;
    if (promessaInicializacao) return promessaInicializacao;

    promessaInicializacao = (async () => {
        self.postMessage({
            type: "STATUS",
            mensagem: "Iniciando ambiente WebAssembly (Pyodide v0.27.2)...",
            progresso: 10,
        });

        const pyodide = await loadPyodide({ indexURL: PYODIDE_INDEX_URL });

        self.postMessage({
            type: "STATUS",
            mensagem: "Carregando bibliotecas científicas (NumPy, SciPy, Pandas, Scikit-Learn)...",
            progresso: 25,
        });

        await pyodide.loadPackage(PACOTES_CIENTIFICOS);

        pyodide.globals.set("reportar_progresso_js", (mensagem, progresso) => {
            self.postMessage({
                type: "STATUS",
                mensagem,
                progresso,
            });
        });

        await pyodide.runPythonAsync(SCRIPT_MOTOR_ESTATISTICO);
        motorPyodide = pyodide;
        return motorPyodide;
    })();

    try {
        return await promessaInicializacao;
    } catch (erro) {
        promessaInicializacao = null;
        throw erro;
    }
}

self.onmessage = async (event) => {
    const { tipo, payload = {} } = event.data || {};

    try {
        if (tipo === "INICIALIZAR_MOTOR") {
            await garantirMotorInicializado();
            self.postMessage({ type: "MOTOR_PRONTO", payload: { pronto: true } });
            return;
        }

        if (tipo === "DIAGNOSTICAR_BASE") {
            const pyodide = await garantirMotorInicializado();
            const jsonEntrada = JSON.stringify(payload);
            pyodide.globals.set("_payload_json_str", jsonEntrada);

            const resultadoStr = await pyodide.runPythonAsync(
                "executar_fase1_diagnostico(_payload_json_str)"
            );
            pyodide.globals.delete("_payload_json_str");

            self.postMessage({
                type: "DIAGNOSTICO_CONCLUIDO",
                progresso: 100,
                payload: JSON.parse(resultadoStr),
            });
            return;
        }

        if (
            tipo === "EXECUTAR_ANALISE" ||
            tipo === "ANALISE_COMPLETA" ||
            tipo === "INICIAR_ANALISE"
        ) {
            const pyodide = await garantirMotorInicializado();
            const jsonEntrada = JSON.stringify(payload);
            pyodide.globals.set("_payload_json_str", jsonEntrada);

            const resultadoStr = await pyodide.runPythonAsync(
                "executar_fase2_agrupamentos(_payload_json_str)"
            );
            pyodide.globals.delete("_payload_json_str");

            self.postMessage({
                type: "STATUS",
                mensagem: "Análise concluída e grupos homologados!",
                progresso: 98,
            });

            self.postMessage({
                type: "SUCESSO",
                progresso: 100,
                payload: JSON.parse(resultadoStr),
            });
            return;
        }

        if (tipo === "LIMPAR_MEMORIA") {
            if (motorPyodide) {
                await motorPyodide.runPythonAsync("limpar_estado_sessao()");
            }
            self.postMessage({ type: "MEMORIA_LIMPA", payload: { limpo: true } });
            return;
        }

        throw new Error(`Comando desconhecido enviado ao pyodideWorker: '${tipo}'`);
    } catch (erro) {
        self.postMessage({
            type: "ERRO",
            payload: erro?.message ? String(erro.message) : String(erro),
        });
    }
};