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

# Dicionário semântico para identificar textos não aplicáveis (desconsiderados -> NaN)
# e ordenar escalas textuais puras de 4, 5, 6, 7+ pontos (-100 a +100)
ANCORAS_POLARIDADE = [
    # Respostas fora da escala -> serão auditadas e imediatamente convertidas em NaN
    (r"^(nao se aplica|n\s*/\s*a|nsa|nao aplicavel|sem aplicacao)$", "NA_ESTRUTURAL"),
    (r"^(nao sei|ns|ns\s*/\s*nr|sem opiniao|nao conheco|desconheco|nao tenho opiniao|nao sei avaliar)$", "NAO_SEI"),
    (r"^(prefiro nao responder|prefiro nao informar|prefiro nao opinar|recusa)$", "PREFIRO_NAO_RESP"),

    # Extremo negativo (-100)
    (r"(discordo totalmente|discordo plenamente|totalmente insatisfeito|muito insatisfeito|pessimo|nunca|jamais)", -100),
    # Forte negativo (-70)
    (r"(discordo muito|fortemente em desacordo|bastante insatisfeito|raramente|quase nunca)", -70),
    # Negativo intermediário padrão (-50)
    (r"^(discordo|insatisfeito|ruim|desfavoravel|pouco frequente)$", -50),
    # Leve negativo (-25) -> típico de escalas de 6 ou 7 pontos
    (r"(discordo parcialmente|discordo um pouco|discordo pouco|tendo a discordar|levemente insatisfeito|parcialmente insatisfeito)", -25),

    # Ponto neutro (0) -> típico de escalas ímpares (5 ou 7 pontos)
    (r"(nem concordo nem discordo|neutro|indiferente|regular|as vezes|eventualmente|mais ou menos|nao concordo nem discordo)", 0),

    # Leve positivo (+25) -> típico de escalas de 6 ou 7 pontos
    (r"(concordo parcialmente|concordo um pouco|concordo pouco|tendo a concordar|levemente satisfeito|parcialmente satisfeito)", 25),
    # Positivo intermediário padrão (+50)
    (r"^(concordo|satisfeito|bom|favoravel|frequente|frequentemente)$", 50),
    # Forte positivo (+70)
    (r"(concordo muito|fortemente de acordo|bastante satisfeito|muito bom|otimo|quase sempre)", 70),
    # Extremo positivo (+100)
    (r"(concordo plenamente|concordo totalmente|totalmente satisfeito|plenamente satisfeito|muito satisfeito|excelente|sempre)", 100),
]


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
        "corte_na_item": 0.20,               # Máx. de "Não se aplica" para manter item no agrupamento global
        "min_itens_dim": 0.50,               # Mín. de itens respondidos para calcular escore da dimensão
        "corte_branco_resp": 0.30,           # Máx. de omissões em branco por respondente
        "n_min_fusao_demo": 5,               # Alerta/fusão de categoria demográfica rara
        "n_min_lgpd": 10,                    # Tamanho mínimo de folha (ctree), cluster (PAM) e divulgação
        "alpha_sig": 0.05,                   # Nível de significância global
        "corte_awg": 0.70,                   # Concordância intragrupo mínima (awg / rwg)
        "corte_delta_cliff": 0.28,           # Tamanho de efeito mínimo moderado (Delta de Cliff)
        "corte_jaccard": 0.75,               # Estabilidade mínima por reamostragem bootstrap
        "k_min": 2,
        "k_max": 6,
        "n_perm": 1999,                      # Permutações na PERMANOVA / CTree
        "n_boot": 500,                       # Reamostras no Bootstrap de Jaccard e IC
        "semente": 2026,
        # Overrides opcionais vindos da Fase 1 -> Fase 2
        "escalaConfig": None,                # { min, max, corte_favoravel, mapaTextual }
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
    return padrao


# ==============================================================================
# ETAPA 1: PARSER DINÂMICO DE ESCALA, DESCONSIDERAÇÃO (NaN) E GOVERNANÇA
# ==============================================================================

def classificar_token_bruto(val, mapa_custom_norm=None):
    """
    Classifica o valor bruto sem introduzir códigos negativos.
    Retorna tupla: (categoria_token, valor_ou_subtipo, texto_original_limpo)
    categorias: 'DESCONSIDERADO', 'NUMERICO', 'POLARIDADE_TEXTO', 'DESCONHECIDO'
    subtipos de DESCONSIDERADO: 'BRANCO', 'NA_ESTRUTURAL', 'NAO_SEI', 'PREFIRO_NAO_RESP'
    """
    if val is None or (isinstance(val, float) and math.isnan(val)):
        return ("DESCONSIDERADO", "BRANCO", "")

    if isinstance(val, (int, float, np.integer, np.floating)) and not isinstance(val, bool):
        v_num = float(val)
        if math.isnan(v_num):
            return ("DESCONSIDERADO", "BRANCO", "")
        return ("NUMERICO", v_num, str(val))

    s_orig = str(val).strip()
    s_norm = normalizar_texto(s_orig)
    if not s_norm:
        return ("DESCONSIDERADO", "BRANCO", "")

    # 1. Mapa customizado explícito da UI tem prioridade máxima
    if mapa_custom_norm and s_norm in mapa_custom_norm:
        alvo = mapa_custom_norm[s_norm]
        if alvo is None or alvo in ("NA_ESTRUTURAL", "NA", "DESCONSIDERAR", "IGNORAR"):
            return ("DESCONSIDERADO", "NA_ESTRUTURAL", s_orig)
        if alvo == "NAO_SEI":
            return ("DESCONSIDERADO", "NAO_SEI", s_orig)
        if alvo == "PREFIRO_NAO_RESP":
            return ("DESCONSIDERADO", "PREFIRO_NAO_RESP", s_orig)
        return ("NUMERICO", float(alvo), s_orig)

    # 2. Respostas textuais fora da escala -> desconsideradas (viram NaN na matriz numérica)
    for padrao, subtipo in ANCORAS_POLARIDADE[:3]:
        if re.search(padrao, s_norm):
            return ("DESCONSIDERADO", subtipo, s_orig)

    # 3. Número puro ou prefixo numérico explícito (ex.: "6", "6 - Concordo plenamente", "1. Discordo")
    m_num = re.match(r"^(\d+(?:[.,]\d+)?)\s*(?:[-–—.:)]\s*.*)?$", s_norm)
    if m_num:
        v_num = float(m_num.group(1).replace(",", "."))
        return ("NUMERICO", v_num, s_orig)

    # 4. Âncoras semânticas textuais puras
    for padrao, polaridade in ANCORAS_POLARIDADE[3:]:
        if re.search(padrao, s_norm):
            return ("POLARIDADE_TEXTO", polaridade, s_orig)

    return ("DESCONHECIDO", s_norm, s_orig)


def codificar_itens_escala_dinamica(df_bruto, cols_dim, itens_invertidos, escala_cfg=None):
    """
    Gera 'df_notas' contendo EXCLUSIVAMENTE notas válidas da escala [S_min, S_max] ou np.nan.
    Retorna também 'mascaras_ausencia' (booleanas) apenas para o relatório diagnóstico da Etapa 1.
    """
    escala_cfg = escala_cfg or {}
    mapa_custom = escala_cfg.get("mapaTextual") or {}
    mapa_custom_norm = {normalizar_texto(k): v for k, v in mapa_custom.items()}

    registros_tokens = {}
    valores_numericos_vistos = set()
    polaridades_vistas = {}
    desconhecidos_vistos = {}

    for col in cols_dim:
        serie = df_bruto[col].tolist()
        classificados = []
        for v in serie:
            t_tipo, t_val, t_orig = classificar_token_bruto(v, mapa_custom_norm)
            classificados.append((t_tipo, t_val, t_orig))
            if t_tipo == "NUMERICO":
                valores_numericos_vistos.add(t_val)
            elif t_tipo == "POLARIDADE_TEXTO":
                polaridades_vistas.setdefault(t_val, set()).add(t_orig)
            elif t_tipo == "DESCONHECIDO":
                desconhecidos_vistos[t_val] = desconhecidos_vistos.get(t_val, 0) + 1
        registros_tokens[col] = classificados

    mapa_polaridade_para_nota = {}
    mapa_textual_aplicado = {}

    if polaridades_vistas and not valores_numericos_vistos:
        pols_ordenadas = sorted(polaridades_vistas.keys())
        s_min_base = int(escala_cfg.get("min") or 1)
        for idx, pol in enumerate(pols_ordenadas):
            nota = float(s_min_base + idx)
            mapa_polaridade_para_nota[pol] = nota
            for rotulo in polaridades_vistas[pol]:
                mapa_textual_aplicado[rotulo] = nota
            valores_numericos_vistos.add(nota)
    elif polaridades_vistas and valores_numericos_vistos:
        s_min_tmp = float(escala_cfg.get("min") if escala_cfg.get("min") is not None else min(valores_numericos_vistos))
        s_max_tmp = float(escala_cfg.get("max") if escala_cfg.get("max") is not None else max(valores_numericos_vistos))
        pols_ordenadas = sorted(polaridades_vistas.keys())
        if len(pols_ordenadas) == int(round(s_max_tmp - s_min_tmp + 1)):
            for idx, pol in enumerate(pols_ordenadas):
                nota = s_min_tmp + idx
                mapa_polaridade_para_nota[pol] = nota
                for rotulo in polaridades_vistas[pol]:
                    mapa_textual_aplicado[rotulo] = nota
        else:
            for pol in pols_ordenadas:
                proporcao = (pol + 100.0) / 200.0
                nota = round(s_min_tmp + proporcao * (s_max_tmp - s_min_tmp))
                mapa_polaridade_para_nota[pol] = float(nota)
                for rotulo in polaridades_vistas[pol]:
                    mapa_textual_aplicado[rotulo] = float(nota)

    if not valores_numericos_vistos:
        raise ValueError(
            "Não foi possível identificar valores ordinais válidos nas colunas de dimensões. "
            "Verifique o mapeamento de colunas ou forneça 'escalaConfig.mapaTextual'."
        )

    s_min = float(escala_cfg.get("min") if escala_cfg.get("min") is not None else min(valores_numericos_vistos))
    s_max = float(escala_cfg.get("max") if escala_cfg.get("max") is not None else max(valores_numericos_vistos))
    if s_max <= s_min:
        s_max = s_min + 4.0

    n_categorias = int(round(s_max - s_min + 1))
    categorias_escala = [float(s_min + i) for i in range(n_categorias)]

    ponto_medio = (s_min + s_max) / 2.0
    if escala_cfg.get("corte_favoravel") is not None:
        corte_favoravel = float(escala_cfg["corte_favoravel"])
    else:
        corte_favoravel = float(math.floor(ponto_medio) + 1)

    df_notas = pd.DataFrame(index=df_bruto.index, columns=cols_dim, dtype=float)
    mask_na_estrutural = pd.DataFrame(False, index=df_bruto.index, columns=cols_dim, dtype=bool)
    mask_nao_sei = pd.DataFrame(False, index=df_bruto.index, columns=cols_dim, dtype=bool)
    mask_prefiro_nao = pd.DataFrame(False, index=df_bruto.index, columns=cols_dim, dtype=bool)
    mask_branco = pd.DataFrame(False, index=df_bruto.index, columns=cols_dim, dtype=bool)

    for col in cols_dim:
        invertida = col in itens_invertidos
        col_vals = []
        c_na, c_ns, c_pn, c_br = [], [], [], []

        for t_tipo, t_val, _ in registros_tokens[col]:
            if t_tipo == "DESCONSIDERADO":
                col_vals.append(np.nan)
                c_na.append(t_val == "NA_ESTRUTURAL")
                c_ns.append(t_val == "NAO_SEI")
                c_pn.append(t_val == "PREFIRO_NAO_RESP")
                c_br.append(t_val == "BRANCO")
            elif t_tipo == "NUMERICO":
                v = float(np.clip(t_val, s_min, s_max))
                if invertida:
                    v = (s_max + s_min) - v
                col_vals.append(v)
                c_na.append(False)
                c_ns.append(False)
                c_pn.append(False)
                c_br.append(False)
            elif t_tipo == "POLARIDADE_TEXTO":
                v = mapa_polaridade_para_nota.get(t_val, np.nan)
                if not math.isnan(v) and invertida:
                    v = (s_max + s_min) - v
                col_vals.append(v)
                eh_nan = math.isnan(v)
                c_na.append(False)
                c_ns.append(False)
                c_pn.append(False)
                c_br.append(eh_nan)
            else:
                # Token textual desconhecido -> desconsiderado como NaN
                col_vals.append(np.nan)
                c_na.append(False)
                c_ns.append(False)
                c_pn.append(False)
                c_br.append(True)

        df_notas[col] = col_vals
        mask_na_estrutural[col] = c_na
        mask_nao_sei[col] = c_ns
        mask_prefiro_nao[col] = c_pn
        mask_branco[col] = c_br

    mascaras_ausencia = {
        "na_estrutural": mask_na_estrutural,
        "nao_sei": mask_nao_sei,
        "prefiro_nao": mask_prefiro_nao,
        "branco": mask_branco,
    }

    info_escala = {
        "min": s_min,
        "max": s_max,
        "amplitude_categorias": n_categorias,
        "ponto_medio_teorico": ponto_medio,
        "corte_favoravel": corte_favoravel,
        "categorias": categorias_escala,
        "sigma_eu2_uniforme": (n_categorias ** 2 - 1.0) / 12.0,
        "corte_adm_critico": n_categorias / 6.0,
        "mapa_textual_aplicado": mapa_textual_aplicado,
        "tokens_nao_reconhecidos": desconhecidos_vistos,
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
        return 0.0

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
    for i in range(p):
        for j in range(i + 1, p):
            rij = correlacao_policorica_par(arr[:, i], arr[:, j], categorias)
            R[i, j] = rij
            R[j, i] = rij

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
    Confirmação unidimensional ordinal (ULS 1 fator sobre matriz policórica),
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
    }


def testar_dif_itens(df_notas, mapa_dim_itens, df_demo, alpha_sig=0.05):
    """
    Rastreamento de Funcionamento Diferencial do Item (DIF) controlando
    pelo escore restante da dimensão (p ajustado + Delta R² >= 0.035).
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

def estatistica_hopkins(X_in, rng, n_rep=15):
    """Estatística de Hopkins média (valores > 0.65 indicam tendência espacial a clusters)."""
    mascara_linhas = ~np.all(np.isnan(X_in), axis=1)
    X = X_in[mascara_linhas].copy()
    n, d = X.shape
    if n < 20 or d < 1:
        return 0.50

    meds = np.nanmedian(X, axis=0)
    inds_na = np.where(np.isnan(X))
    X[inds_na] = np.take(meds, inds_na[1])

    mins = np.min(X, axis=0)
    maxs = np.max(X, axis=0)
    amplitudes = maxs - mins
    cols_var = amplitudes > 1e-9
    if not np.any(cols_var):
        return 0.50
    X = X[:, cols_var]
    mins = mins[cols_var]
    maxs = maxs[cols_var]
    d_eff = X.shape[1]

    m = max(5, min(int(0.15 * n), 60))
    if n > 1200:
        idx_sub = rng.choice(n, size=1200, replace=False)
        X_ref = X[idx_sub]
    else:
        X_ref = X
    n_ref = len(X_ref)

    valores_h = []
    for _ in range(n_rep):
        idx_p = rng.choice(n_ref, size=m, replace=False)
        P = X_ref[idx_p]
        dist_p = np.sqrt(np.maximum(0.0, np.sum((P[:, None, :] - X_ref[None, :, :]) ** 2, axis=2)))
        dist_p[np.arange(m), idx_p] = np.inf
        w = np.min(dist_p, axis=1) ** d_eff

        U = rng.uniform(mins, maxs, size=(m, d_eff))
        dist_u = np.sqrt(np.maximum(0.0, np.sum((U[:, None, :] - X_ref[None, :, :]) ** 2, axis=2)))
        u = np.min(dist_u, axis=1) ** d_eff

        soma = float(np.sum(u) + np.sum(w))
        if soma > 1e-12:
            valores_h.append(float(np.sum(u) / soma))

    return float(np.mean(valores_h)) if valores_h else 0.50


def calcular_concordancia_intragrupo(df_notas, indices_pos, mapa_dim_itens, info_escala):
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

        homogeneo = bool((awg_dim is not None and awg_dim >= 0.70) or (adm_dim <= corte_adm))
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
    Distância de Gower com ajuste ordinal de Podani sobre escores dimensionais.
    Compara pares apenas nas dimensões válidas compartilhadas (sem imputar NaN).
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
    return resultados


def permanova_gower(Y_pcoa, traco_total_g, X_design, n_perm, rng):
    """PERMANOVA (Anderson, 2001) acelerada por projeção QR sobre o espaço de Gower."""
    n = Y_pcoa.shape[0]
    Q, _ = linalg.qr(X_design, mode="economic")
    rank_x = Q.shape[1]
    df_modelo = rank_x - 1
    df_res = n - rank_x
    if df_modelo < 1 or df_res < 2 or traco_total_g <= 1e-12:
        return {"R2": 0.0, "F": 0.0, "p_value": 1.0, "significativo": False}

    proj_obs = Q.T @ Y_pcoa
    ss_mod = float(np.sum(proj_obs ** 2))
    ss_res = max(traco_total_g - ss_mod, 1e-12)
    r2 = ss_mod / traco_total_g
    f_obs = (ss_mod / df_modelo) / (ss_res / df_res)

    conta = 0
    for _ in range(n_perm):
        idx_p = rng.permutation(n)
        proj_p = Q[idx_p].T @ Y_pcoa
        ss_p = float(np.sum(proj_p ** 2))
        ss_res_p = max(traco_total_g - ss_p, 1e-12)
        f_p = (ss_p / df_modelo) / (ss_res_p / df_res)
        if f_p >= f_obs - 1e-12:
            conta += 1

    p_val = (conta + 1.0) / (n_perm + 1.0)
    return {
        "R2": round(float(r2), 4),
        "F": round(float(f_obs), 4),
        "p_value": round(float(p_val), 5),
        "significativo": bool(p_val < 0.05),
    }


def executar_permanova_completa(coords_pcoa, G_centrada, df_demo, n_perm, rng):
    """Testa efeito marginal de cada variável demográfica e interações de 2ª ordem."""
    n = coords_pcoa.shape[0]
    traco_tot = float(np.trace(G_centrada))
    efeitos_individuais = {}

    cols = list(df_demo.columns)
    for col in cols:
        X = pd.get_dummies(df_demo[col], drop_first=True, dtype=float).to_numpy()
        X_des = np.column_stack([np.ones(n), X])
        efeitos_individuais[col] = permanova_gower(coords_pcoa, traco_tot, X_des, n_perm, rng)

    interacoes_2a_ordem = []
    n_perm_int = min(n_perm, 999)
    for i in range(len(cols)):
        for j in range(i + 1, len(cols)):
            c1, c2 = cols[i], cols[j]
            comb = df_demo[c1].astype(str) + " × " + df_demo[c2].astype(str)
            conts = comb.value_counts()
            comb_limpa = comb.where(comb.isin(conts[conts >= 3].index), "__OUTROS__")
            if comb_limpa.nunique() < 3 or comb_limpa.nunique() > (n // 3):
                continue
            X_int = pd.get_dummies(comb_limpa, drop_first=True, dtype=float).to_numpy()
            X_des = np.column_stack([np.ones(n), X_int])
            res_int = permanova_gower(coords_pcoa, traco_tot, X_des, n_perm_int, rng)
            interacoes_2a_ordem.append({
                "par_variaveis": [c1, c2],
                **res_int,
            })

    interacoes_2a_ordem.sort(key=lambda x: x["R2"], reverse=True)
    return efeitos_individuais, interacoes_2a_ordem


def construir_ctree_multivariada(Y_mat, df_demo, minbucket, alpha_sig, rng, n_perm=999, max_profundidade=4):
    """
    Árvore de Inferência Condicional Multivariada (Hothorn, Hornik & Zeileis, 2006)
    por testes de permutação com correção de Bonferroni e trava estrita de minbucket (LGPD).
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


def importancia_floresta_permutacional(Y_mat, df_demo, minbucket, rng):
    """Importância por permutação em bloco completo por variável demográfica."""
    if df_demo.shape[1] == 0 or len(df_demo) < 2 * minbucket:
        return {}

    X_blocos = {}
    col_inicio = 0
    lista_dummies = []
    for col in df_demo.columns:
        d_col = pd.get_dummies(df_demo[col], drop_first=False, dtype=float).to_numpy()
        lista_dummies.append(d_col)
        X_blocos[col] = (col_inicio, col_inicio + d_col.shape[1])
        col_inicio += d_col.shape[1]

    X_full = np.hstack(lista_dummies)
    rf = RandomForestRegressor(
        n_estimators=200,
        min_samples_leaf=max(5, minbucket // 2),
        max_features="sqrt",
        oob_score=True,
        random_state=int(rng.integers(1, 100000)),
    )
    rf.fit(X_full, Y_mat)
    pred_base = rf.predict(X_full)
    mse_base = float(np.mean((Y_mat - pred_base) ** 2))

    importancias_brutas = {}
    n_linhas = len(X_full)
    for col, (ini, fim) in X_blocos.items():
        acrescimos = []
        for _ in range(15):
            X_perm = X_full.copy()
            idx_p = rng.permutation(n_linhas)
            X_perm[:, ini:fim] = X_perm[idx_p, ini:fim]
            mse_p = float(np.mean((Y_mat - rf.predict(X_perm)) ** 2))
            acrescimos.append(max(0.0, mse_p - mse_base))
        importancias_brutas[col] = float(np.mean(acrescimos))

    soma_imp = sum(importancias_brutas.values())
    if soma_imp > 1e-12:
        return {k: round(v / soma_imp, 4) for k, v in sorted(importancias_brutas.items(), key=lambda x: x[1], reverse=True)}
    return {k: 0.0 for k in df_demo.columns}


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

    elegiveis = [av for av in avaliacoes_k if av["respeita_minimo_lgpd"]]
    if k_forcado in solucoes:
        k_escolhido = int(k_forcado)
    elif elegiveis:
        elegiveis_ord = sorted(elegiveis, key=lambda x: (x["silhueta_media"] + 0.15 * x["gap_stat"]), reverse=True)
        k_escolhido = elegiveis_ord[0]["k"]
    else:
        k_escolhido = avaliacoes_k[0]["k"]

    med_ot, rot_ot, sil_ot, sil_ind = solucoes[k_escolhido]

    ari_lpa = None
    try:
        gmm = GaussianMixture(n_components=k_escolhido, covariance_type="diag", n_init=5, random_state=2026)
        rot_lpa = gmm.fit_predict(coords_pcoa)
        ari_lpa = round(float(adjusted_rand_score(rot_ot, rot_lpa)), 4)
    except Exception:
        ari_lpa = None

    return {
        "k_otimo": k_escolhido,
        "k_sugerido_hierarquico": k_sugerido_hier,
        "silhueta_media": round(sil_ot, 4),
        "ari_vs_lpa_sensibilidade": ari_lpa,
        "curva_selecao_k": avaliacoes_k,
        "medoides_indices": med_ot,
        "rotulos": rot_ot,
        "silhueta_individual": sil_ind,
    }


def cruzar_clusters_demografia_e_acm(rotulos_cluster, df_demo, rng):
    """Cruza clusters com demografia (Fisher/MC, V de Cramér, Haberman) e gera mapa ACM."""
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
        for i_r, nome_c in enumerate(tab_df.index):
            residuos_dict[str(nome_c)] = {}
            contagens_dict[str(nome_c)] = {}
            for j_c, cat_d in enumerate(tab_df.columns):
                residuos_dict[str(nome_c)][str(cat_d)] = round(float(z_haberman[i_r, j_c]), 3)
                contagens_dict[str(nome_c)][str(cat_d)] = int(tab[i_r, j_c])

        cruzamentos[col] = {
            "p_value": round(p_val, 5),
            "v_cramer": round(v_cramer, 4),
            "chi2": round(chi2, 4),
            "significativo": bool(p_val < 0.05),
            "contagens": contagens_dict,
            "residuos_ajustados_haberman": residuos_dict,
        }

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
            for idx_c, rotulo_completo in enumerate(Z_ind.columns):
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


def bootstrap_estabilidade_folhas_ctree(Y_mat, df_demo, folhas_orig, minbucket, alpha_sig, rng, n_boot=150):
    """Estabilidade estrutural por Jaccard das folhas da árvore condicional."""
    n = len(df_demo)
    n_b_efetivo = min(n_boot, 120) if n <= 600 else 60
    jaccards_folhas = {f["id_folha"]: [] for f in folhas_orig}
    sets_orig_full = {f["id_folha"]: set(f["indices_internos"]) for f in folhas_orig}

    for _ in range(n_b_efetivo):
        amostra = rng.integers(0, n, size=n)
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
    emitir_progresso("Etapa 1/2: Lendo escalas, desconsiderando não aplicáveis e preparando demografia...", 35)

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

    # 1. Codificação pura: notas válidas [S_min..S_max] ou np.nan (respostas fora da escala já desconsideradas)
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

    # 3. Filtro de retenção de respondentes: avalia apenas brancos acidentais (sem penalizar "Não se aplica")
    n_itens_total = len(cols_dim_todas)
    taxa_branco_resp = mascaras_ausencia["branco"].sum(axis=1) / float(n_itens_total)
    tem_minimo_respostas = df_notas_todas.notna().sum(axis=1) >= 2
    mascara_resp_validos = (taxa_branco_resp <= float(opcoes["corte_branco_resp"])) & tem_minimo_respostas

    df_notas_ret = df_notas_todas.loc[mascara_resp_validos].reset_index(drop=True)
    df_demo_ret = df_demo.loc[mascara_resp_validos].reset_index(drop=True)
    df_bruto_ret = df_bruto.loc[mascara_resp_validos].reset_index(drop=True)
    masks_ret = {
        k: m_df.loc[mascara_resp_validos].reset_index(drop=True)
        for k, m_df in mascaras_ausencia.items()
    }
    n_ret = len(df_notas_ret)

    emitir_progresso("Etapa 1/2: Auditando incidência de 'Não se aplica' por grupo demográfico...", 55)

    # 4. Auditoria por item (descritiva ordinal das notas válidas + registro informativo das desconsideradas)
    auditoria_itens = {}
    associacoes_ausencia = []
    itens_acima_corte_na = []
    corte_fav = info_escala["corte_favoravel"]

    for dim, cols_b in mapa_dim_itens.items():
        for col in cols_b:
            arr_val = df_notas_ret[col].to_numpy(dtype=float)
            m_na = masks_ret["na_estrutural"][col].to_numpy(dtype=bool)
            m_ns = masks_ret["nao_sei"][col].to_numpy(dtype=bool)
            m_pn = masks_ret["prefiro_nao"][col].to_numpy(dtype=bool)
            m_br = masks_ret["branco"][col].to_numpy(dtype=bool)
            m_val = ~np.isnan(arr_val)

            tx_na = float(np.mean(m_na)) if n_ret > 0 else 0.0
            tx_ns = float(np.mean(m_ns)) if n_ret > 0 else 0.0
            tx_br = float(np.mean(m_br)) if n_ret > 0 else 0.0
            if tx_na > float(opcoes["corte_na_item"]):
                itens_acima_corte_na.append(col)

            vals = arr_val[m_val]
            dist_freq = {str(int(c) if c.is_integer() else c): int(np.sum(vals == c)) for c in info_escala["categorias"]}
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
                "n_desconsiderados_total": int(n_ret - len(vals)),
                "taxa_nao_se_aplica": round(tx_na, 4),
                "taxa_nao_sei": round(tx_ns, 4),
                "taxa_branco": round(tx_br, 4),
                "taxa_prefiro_nao": round(float(np.mean(m_pn)), 4) if n_ret > 0 else 0.0,
                "sugerido_excluir_agrupamento": bool(tx_na > float(opcoes["corte_na_item"])),
                "mediana": mediana_i,
                "iiq": iiq_i,
                "media_referencia": media_i,
                "percentual_favoravel": fav_i,
                "distribuicao_escala": dist_freq,
            }

            m_aus_info = m_na | m_ns
            if int(np.sum(m_aus_info)) >= 5 and int(np.sum(m_val)) >= 5:
                for col_d in cols_demo:
                    tab_aus = pd.crosstab(pd.Series(m_aus_info), df_demo_ret[col_d]).to_numpy(dtype=float)
                    p_aus, v_aus, _ = teste_associacao_contingencia(tab_aus, rng, n_sim=999)
                    if p_aus < float(opcoes["alpha_sig"]):
                        taxas_por_cat = {}
                        for cat_nome, grp_idx in df_demo_ret.groupby(col_d).groups.items():
                            if len(grp_idx) >= int(opcoes["n_min_lgpd"]):
                                taxas_por_cat[str(cat_nome)] = round(float(np.mean(m_aus_info[list(grp_idx)])), 4)
                        associacoes_ausencia.append({
                            "item": col,
                            "dimensao": dim,
                            "variavel_demo": col_d,
                            "p_value": round(p_aus, 5),
                            "v_cramer": round(v_aus, 4),
                            "taxa_desconsiderada_por_grupo": taxas_por_cat,
                        })

    emitir_progresso("Etapa 2/2: Validando dimensões oficiais (Policórica, Ômega, Mokken e DIF)...", 80)

    # 5. Validação psicométrica bloco a bloco sobre df_notas_ret (apenas notas válidas e NaN)
    psicometria_dimensoes = {}
    todos_alertas_inversao = []
    for dim, cols_b in mapa_dim_itens.items():
        res_psico = validar_bloco_psicometrico(df_notas_ret[cols_b], info_escala["categorias"])
        psicometria_dimensoes[dim] = res_psico
        for it_alerta in res_psico["itens_alerta_inversao"]:
            todos_alertas_inversao.append({"dimensao": dim, "item": it_alerta})

    alertas_dif = testar_dif_itens(df_notas_ret, mapa_dim_itens, df_demo_ret, float(opcoes["alpha_sig"]))

    ESTADO_SESSAO = {
        "df_bruto_ret": df_bruto_ret,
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
            "n_excluidos_por_branco": int(len(df_bruto) - n_ret),
            "n_dimensoes": len(mapa_dim_itens),
            "n_afirmativas": n_itens_total,
            "n_variaveis_demograficas": len(cols_demo),
        },
        "escala_detectada": info_escala,
        "auditoria_demografica": auditoria_demo,
        "auditoria_ausencias": {
            "itens_sugeridos_excluir_agrupamento": itens_acima_corte_na,
            "associacoes_significativas_na_demografia": associacoes_ausencia,
            "itens": auditoria_itens,
        },
        "psicometria_dimensoes": psicometria_dimensoes,
        "alertas_revisao_humana": {
            "possiveis_itens_nao_invertidos": todos_alertas_inversao,
            "itens_excesso_nao_se_aplica": itens_acima_corte_na,
            "categorias_demograficas_abaixo_fusao": {
                c: info["categorias_abaixo_fusao"]
                for c, info in auditoria_demo.items()
                if info["categorias_abaixo_fusao"]
            },
            "alertas_dif": alertas_dif,
            "requer_atencao": bool(
                todos_alertas_inversao
                or itens_acima_corte_na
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
            for k in ("escalaConfig", "itensInvertidosExtras", "fusoesDemograficas", "corte_branco_resp")
        )
        op_mescladas = parametrizar_opcoes({**ESTADO_SESSAO["opcoes"], **novas_op})
        ESTADO_SESSAO["opcoes"] = op_mescladas
        if mudou_base:
            re_payload = {
                "dados": ESTADO_SESSAO["df_bruto_ret"].to_dict(orient="records"),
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

    if "itensExcluidos" in (entrada.get("opcoes") or {}):
        itens_excluidos = set(opcoes.get("itensExcluidos") or [])
    else:
        itens_excluidos = set(ESTADO_SESSAO["itens_acima_corte_na"])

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

    hopkins_global = estatistica_hopkins(escores_ridit.to_numpy(dtype=float), rng)
    concordancia_institucional = calcular_concordancia_intragrupo(
        df_notas, np.arange(n_analise), mapa_dim_ativos, info_escala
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
    coords_pcoa_nivel, G_centrada = pcoa_gower(D_gower_nivel)

    emitir_progresso("Etapa 4A/5: Executando Via Supervisionada (Kruskal-Dunn, PERMANOVA, CTree e Floresta)...", 66)

    univariada_demo = analise_univariada_demografia(
        escores_bruto_med, df_demo, float(opcoes["alpha_sig"]), rng, n_min_lgpd
    )
    perm_individual, perm_interacoes = executar_permanova_completa(
        coords_pcoa_nivel, G_centrada, df_demo, int(opcoes["n_perm"]), rng
    )

    if not escores_ridit.isna().any().any():
        Y_supervisionada = escores_ridit.to_numpy(dtype=float)
    else:
        Y_supervisionada = coords_pcoa_nivel

    arvore_json, folhas_brutas, rotulos_folha = construir_ctree_multivariada(
        Y_supervisionada,
        df_demo,
        minbucket=n_min_lgpd,
        alpha_sig=float(opcoes["alpha_sig"]),
        rng=rng,
        n_perm=min(int(opcoes["n_perm"]), 999),
    )
    imp_floresta = importancia_floresta_permutacional(Y_supervisionada, df_demo, n_min_lgpd, rng)

    demografia_consolidada = {}
    for col_d in df_demo.columns:
        demografia_consolidada[col_d] = {
            "permanova": perm_individual.get(col_d),
            "importancia_floresta": imp_floresta.get(col_d, 0.0),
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
    cruzamento_nivel, mapa_acm_nivel = cruzar_clusters_demografia_e_acm(sol_pam_nivel["rotulos"], df_demo, rng)

    ridit_centrado = escores_ridit.sub(escores_ridit.mean(axis=1), axis=0)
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
    cruzamento_formato, _ = cruzar_clusters_demografia_e_acm(sol_pam_formato["rotulos"], df_demo, rng)

    emitir_progresso("Etapa 5/5: Triangulando vias, rodando Bootstrap de Jaccard e homologando grupos...", 90)

    icc_arvore = calcular_icc_particao(escores_bruto_med, rotulos_folha)
    icc_clusters_nivel = calcular_icc_particao(escores_bruto_med, sol_pam_nivel["rotulos"])
    icc_clusters_formato = calcular_icc_particao(escores_bruto_med, sol_pam_formato["rotulos"])

    jaccard_clusters_nivel = bootstrap_jaccard_pam(
        D_gower_nivel, sol_pam_nivel["rotulos"], sol_pam_nivel["k_otimo"], rng, int(opcoes["n_boot"])
    )
    jaccard_clusters_formato = bootstrap_jaccard_pam(
        D_gower_formato, sol_pam_formato["rotulos"], sol_pam_formato["k_otimo"], rng, min(int(opcoes["n_boot"]), 250)
    )
    jaccard_folhas = (
        bootstrap_estabilidade_folhas_ctree(
            Y_supervisionada, df_demo, folhas_brutas, n_min_lgpd, float(opcoes["alpha_sig"]), rng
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

    corte_awg = float(opcoes["corte_awg"])
    corte_adm = info_escala["corte_adm_critico"]
    corte_delta = float(opcoes["corte_delta_cliff"])
    corte_jaccard = float(opcoes["corte_jaccard"])

    climas_homologados = []
    candidatos_rejeitados = []

    def _avaliar_checklist(conc_obj, perfil_obj, jaccard_val, n_grp):
        awg_m = conc_obj["awg_medio"]
        adm_m = conc_obj["adm_medio"]
        c1_conc = bool(
            (awg_m is not None and awg_m >= corte_awg)
            or (adm_m is not None and adm_m <= corte_adm)
            or (conc_obj["proporcao_dimensoes_homogeneas"] >= 0.50)
        )
        c2_efeito = bool(perfil_obj["max_abs_delta_cliff"] >= corte_delta)
        c3_estab = bool(jaccard_val >= corte_jaccard)
        c4_lgpd = bool(n_grp >= n_min_lgpd)
        aprovado = bool(c1_conc and c2_efeito and c3_estab and c4_lgpd)
        return {
            "aprovado_todas_travas": aprovado,
            "concordancia_interna_ok": c1_conc,
            "tamanho_efeito_moderado_ok": c2_efeito,
            "estabilidade_bootstrap_ok": c3_estab,
            "anonimato_lgpd_ok": c4_lgpd,
        }

    folhas_detalhadas = []
    arvore_dividiu = len(folhas_brutas) > 1
    for f in folhas_brutas:
        idx_f = np.array(f["indices_internos"], dtype=int)
        conc_f = calcular_concordancia_intragrupo(df_notas, idx_f, mapa_dim_ativos, info_escala)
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

    def _detalhar_clusters(sol_pam, cruz_demo, jaccards_map, rotulo_tipo):
        lista_c = []
        k_c = sol_pam["k_otimo"]
        rot_c = sol_pam["rotulos"]
        sil_ind = sol_pam["silhueta_individual"]

        for cid in range(k_c):
            idx_c = np.where(rot_c == cid)[0]
            nome_c = f"C{cid + 1}"
            conc_c = calcular_concordancia_intragrupo(df_notas, idx_c, mapa_dim_ativos, info_escala)
            perfil_c = perfilar_grupo_escala_original(
                idx_c, df_notas, escores_bruto_med, escores_bruto_mdn, escores_pomp, mapa_dim_ativos, info_escala, rng
            )
            jac_c = jaccards_map.get(cid, 0.0)
            chk_c = _avaliar_checklist(conc_c, perfil_c, jac_c, len(idx_c))

            marcadores_demo = []
            for var_d, info_cr in cruz_demo.items():
                res_c = (info_cr.get("residuos_ajustados_haberman") or {}).get(nome_c) or {}
                for cat_d, z_val in res_c.items():
                    if z_val >= 1.96:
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

    clusters_nivel_det = _detalhar_clusters(sol_pam_nivel, cruzamento_nivel, jaccard_clusters_nivel, "Nivel")
    clusters_formato_det = _detalhar_clusters(sol_pam_formato, cruzamento_formato, jaccard_clusters_formato, "Formato")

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
            "versao_motor": "2.1.0-desconsideracao-direta",
            "n_bruto": ESTADO_SESSAO["n_bruto"],
            "n_valido_analise": n_analise,
            "escala": info_escala,
            "tratamento_ausencias": "desconsideracao_direta_sem_imputacao",
            "itens_excluidos_agrupamento": sorted(list(itens_excluidos)),
            "opcoes_calculo": opcoes,
        },
        "clima_geral": {
            "indice_global": {
                "media": round(float(media_global_resp.mean()), 4),
                "mediana": round(float(media_global_resp.median()), 4),
                "iiq": round(float(media_global_resp.quantile(0.75) - media_global_resp.quantile(0.25)), 4),
                "percentual": round(pct_global, 2),
                "hopkins_tendencia_cluster": round(hopkins_global, 4),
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
            "icc_particao": icc_arvore,
            "arvore_estrutura": arvore_json,
            "folhas_grupos": folhas_detalhadas,
        },
        "via_nao_supervisionada_4b": {
            "nivel": {
                "k_otimo": sol_pam_nivel["k_otimo"],
                "k_sugerido_hierarquico": sol_pam_nivel["k_sugerido_hierarquico"],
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
                "awg_min": corte_awg,
                "adm_max_escala": round(corte_adm, 4),
                "delta_cliff_min": corte_delta,
                "jaccard_bootstrap_min": corte_jaccard,
                "n_min_lgpd": n_min_lgpd,
            },
            "total_climas_homologados": len(climas_homologados),
            "climas_de_grupo_homologados": climas_homologados,
            "grupos_candidatos_rejeitados": candidatos_rejeitados,
        },
        "dados_com_clusters": df_export.to_dict(orient="records"),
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