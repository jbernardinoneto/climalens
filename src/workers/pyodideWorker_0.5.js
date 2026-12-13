import { loadPyodide } from "https://cdn.jsdelivr.net/pyodide/v0.27.2/full/pyodide.mjs";

const PYODIDE_INDEX_URL = "https://cdn.jsdelivr.net/pyodide/v0.27.2/full/";
const PACOTES_CIENTIFICOS = ["numpy", "scipy", "pandas", "scikit-learn"];

let motorPyodide = null;
let promessaInicializacao = null;

/**
 * Motor Estatístico Consolidado (v3.1.2) embarcado via String.raw
 * para preservar expressões regulares sem interferência de escape do JavaScript.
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

REGEX_NUMERO_PURO = re.compile(r"^[+-]?\d+(?:[.,]\d+)?$")
REGEX_NUMERO_COM_ROTULO = re.compile(r"^([+-]?\d+(?:[.,]\d+)?)\s*[-–—.:)]\s*\S+.*$")

# Expressões de ausência/desconsideração (aceitam prefixo numérico opcional, ex.: "0 - Não se aplica")
PADROES_DESCONSIDERADOS = [
    (
        re.compile(r"^(?:[+-]?\d+\s*[-–—.:)]?\s*)?(nao se aplica|n\s*/\s*a|nsa|nao aplicavel|sem aplicacao)$"),
        "NA_ESTRUTURAL",
    ),
    (
        re.compile(r"^(?:[+-]?\d+\s*[-–—.:)]?\s*)?(nao sei|ns|ns\s*/\s*nr|sem opiniao|nao conheco|desconheco|nao tenho opiniao|nao sei avaliar)$"),
        "NAO_SEI",
    ),
    (
        re.compile(r"^(?:[+-]?\d+\s*[-–—.:)]?\s*)?(prefiro nao responder|prefiro nao informar|prefiro nao opinar|recusa)$"),
        "PREFIRO_NAO_RESP",
    ),
]

# Âncoras semânticas para escalas textuais puras de 4, 5, 6, 7+ pontos (-100 a +100)
# v3.1.1: "nunca" e "sempre" isolados não capturam mais "quase nunca" / "quase sempre"
# (antes "Quase nunca" valia o mesmo que "Nunca"). Para manter os rótulos de frequência
# distintos e simétricos: Nunca -100, Quase nunca -70, Raramente -50, Às vezes 0,
# Frequentemente +50, Quase sempre +70, Sempre +100.
ANCORAS_POLARIDADE_TEXTO = [
    (re.compile(r"(discordo totalmente|discordo plenamente|totalmente insatisfeito|muito insatisfeito|pessimo|(?<!quase )nunca|jamais)"), -100),
    (re.compile(r"(discordo muito|fortemente em desacordo|bastante insatisfeito|quase nunca)"), -70),
    (re.compile(r"^(discordo|insatisfeito|ruim|desfavoravel|pouco frequente)$"), -50),
    (re.compile(r"(raramente)"), -50),
    (re.compile(r"(discordo parcialmente|discordo um pouco|discordo pouco|tendo a discordar|levemente insatisfeito|parcialmente insatisfeito)"), -25),
    (re.compile(r"(nem concordo nem discordo|neutro|indiferente|regular|as vezes|eventualmente|mais ou menos|nao concordo nem discordo)"), 0),
    (re.compile(r"(concordo parcialmente|concordo um pouco|concordo pouco|tendo a concordar|levemente satisfeito|parcialmente satisfeito)"), 25),
    (re.compile(r"^(concordo|satisfeito|bom|favoravel|frequente|frequentemente)$"), 50),
    (re.compile(r"(concordo muito|fortemente de acordo|bastante satisfeito|muito bom|otimo|quase sempre)"), 70),
    (re.compile(r"(concordo plenamente|concordo totalmente|totalmente satisfeito|plenamente satisfeito|muito satisfeito|excelente|(?<!quase )sempre)"), 100),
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
    return re.sub(r"\s+", " ", s_ascii.lower()).strip()


def normalizar_rotulo_resposta(val):
    """
    v3.1.1: normalização usada só para reconhecer rótulos de resposta (ausências, âncoras e mapa textual).
    Além de normalizar_texto, troca pontuação de frase (. , ; : ! ?) por espaço, para que
    "Nem concordo, nem discordo" e "Não se aplica." sejam reconhecidos em vez de virarem branco.
    """
    s = normalizar_texto(val)
    if not s:
        return ""
    s = re.sub(r"[.,;:!?]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def parametrizar_opcoes(opcoes_raw):
    padrao = {
        "metodoMedia": "respondente",              # 'respondente' | 'itens_dimensao'
        "metodoPercentual": "pomp",                # 'pomp' | 'proporcional'
        "corte_na_item": 0.20,                     # Limiar de alerta para excesso de "Não se aplica" no item
        "excluirItensAcimaCorteNA": False,         # False = alerta na Fase 1 para decisão humana; True = auto-exclui
        "min_itens_dim": 0.50,                     # Proporção mín. de itens válidos para calcular escore da dimensão
        "corte_branco_resp": 0.30,                 # Máx. de brancos acidentais + erros fora da escala por respondente
        "min_respostas_validas_resp": 2,           # Mínimo absoluto de respostas válidas no questionário
        "n_min_fusao_demo": 5,                     # Alerta de categoria demográfica muito pequena
        "n_min_lgpd": 10,                          # Mínimo estrito de folha, cluster, célula exposta e ACM
        "alpha_sig": 0.05,                         # Nível de significância global
        "criterioConcordancia": "relativa_permutacao",  # v3.1.2: 'relativa_permutacao' (padrão) | 'awg_ou_adm' | 'awg_apenas' | 'awg_ou_rwg'
        "n_perm_concordancia": 499,                # v3.1.2: sorteios de grupos aleatórios de mesmo tamanho (concordância relativa)
        "max_prop_folha_clima": 0.50,              # v3.1.2: folha acima desta fração da amostra = grupo de referência (não homologa)
        "corte_awg": 0.70,                         # Limiar mínimo de concordância intragrupo (awg / rwg)
        "corte_delta_cliff": 0.28,                 # Tamanho de efeito mínimo moderado (|Delta de Cliff|)
        "corte_jaccard": 0.75,                     # Estabilidade mínima por reamostragem
        "k_min": 2,
        "k_max": 6,
        "n_perm": 999,                             # Permutações em PERMANOVA e CTree
        "n_boot": 300,                             # Reamostras no Bootstrap de Jaccard (PAM) e IC de Cliff
        "n_sub_arvore": 120,                       # Subamostras sem reposição para estabilidade da CTree
        "fracao_subamostra": 0.80,                 # Fração da subamostragem sem reposição na CTree
        "n_sim_nulo": 99,                          # Simulações nulas unimodais (Hopkins + Existência de Clusters)
        "semente": 2026,
        "exportarMicrodados": False,               # Governança LGPD: só exporta linhas individuais se ativado
        # escalaConfig aceita:
        # { "opcoes": [1,2,3,4,5,6] } OU { "min": 1, "max": 6 } + opcionais:
        # "corte_favoravel", "apenasNumerosPuros", "mapaTextual"
        "escalaConfig": None,
        "itensExcluidos": None,                    # Lista explícita decidida pelo analista entre Fase 1 e Fase 2
        "itensInvertidosExtras": [],
        "fusoesDemograficas": {},                  # { col_demo: { cat_antiga: cat_nova } }
        "kForcadoNivel": None,
        "kForcadoFormato": None,
    }
    if isinstance(opcoes_raw, dict):
        for k, v in opcoes_raw.items():
            if v is not None or k == "itensExcluidos":
                if k == "itensExcluidos" and v is None:
                    continue
                padrao[k] = v
    return padrao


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


def ajuste_bh(p_vals):
    """Correção de Benjamini-Hochberg (controle da Taxa de Falsas Descobertas - FDR)."""
    p = np.asarray(p_vals, dtype=float)
    m = len(p)
    if m == 0:
        return []
    ordem = np.argsort(p)
    ajust = np.empty(m, dtype=float)
    minimo = 1.0
    for pos in range(m - 1, -1, -1):
        idx = ordem[pos]
        minimo = min(minimo, p[idx] * m / float(pos + 1))
        ajust[idx] = minimo
    return ajust.tolist()


# ==============================================================================
# ETAPA 1: LEITURA DE ESCALA (EXPLÍCITA OU AUTO), AUDITORIA DE NA E GOVERNANÇA
# ==============================================================================

def _resolver_definicao_escala(escala_cfg, contagens_num_observados, polaridades_vistas):
    """
    Resolve as opções válidas da escala (inteiros consecutivos):
    - Se o usuário definiu 'opcoes' ou ('min' e 'max'), valida estritamente esses valores.
    - Caso contrário, auto-detecta o bloco contíguo principal (protegendo contra códigos como 99).
    """
    escala_cfg = escala_cfg or {}
    opcoes_explicitas = escala_cfg.get("opcoes")
    min_exp = escala_cfg.get("min")
    max_exp = escala_cfg.get("max")

    if isinstance(opcoes_explicitas, (list, tuple)) and len(opcoes_explicitas) >= 2:
        valores = []
        for v in opcoes_explicitas:
            f = float(str(v).replace(",", "."))
            if not f.is_integer():
                raise ValueError(f"A opção de escala {v!r} não é um número inteiro.")
            valores.append(f)
        valores = sorted(set(valores))
        if not all(valores[i + 1] - valores[i] == 1.0 for i in range(len(valores) - 1)):
            raise ValueError("As opções da escala devem ser inteiros consecutivos (ex.: 1 a 5 ou 1 a 6).")
        return valores, "definida_usuario"

    if min_exp is not None and max_exp is not None:
        s_min = float(min_exp)
        s_max = float(max_exp)
        if not s_min.is_integer() or not s_max.is_integer() or s_max <= s_min:
            raise ValueError("Os limites 'min' e 'max' da escala devem ser inteiros com max > min.")
        n_cat = int(round(s_max - s_min + 1))
        return [float(s_min + i) for i in range(n_cat)], "definida_usuario"

    # Auto-detecção inteligente na Fase 1 (caso não configurada previamente)
    inteiros_obs = {int(round(k)): cnt for k, cnt in contagens_num_observados.items() if float(k).is_integer()}
    if inteiros_obs:
        total_int = sum(inteiros_obs.values())
        # Filtra códigos isolados típicos de missing numérico legado (ex.: 99, 999, -9) com < 5% e fora de [0..10]
        principais = [
            k for k, cnt in inteiros_obs.items()
            if (0 <= k <= 10) or (cnt / float(max(total_int, 1)) >= 0.05)
        ]
        if not principais:
            principais = list(inteiros_obs.keys())
        s_min = float(min(principais))
        s_max = float(max(principais))
        if s_max <= s_min:
            s_max = s_min + 4.0
        n_cat = int(round(s_max - s_min + 1))
        return [float(s_min + i) for i in range(n_cat)], "auto_detectada"

    if polaridades_vistas:
        n_cat = max(2, len(polaridades_vistas))
        return [float(1 + i) for i in range(n_cat)], "auto_detectada_textual"

    raise ValueError(
        "Não foram encontradas respostas válidas nas colunas de dimensões. "
        "Verifique a escala configurada ou o mapeamento das colunas."
    )


def classificar_celula_bruta(val, mapa_custom_norm, apenas_numeros_puros=False):
    """
    Classifica uma célula bruta sem atribuir códigos negativos.
    Retorna: (tipo, valor_ou_subtipo, texto_original)
    tipos:
      - 'DESCONSIDERADO' -> subtipos: 'BRANCO', 'NA_ESTRUTURAL', 'NAO_SEI', 'PREFIRO_NAO_RESP'
      - 'NUMERICO' -> float
      - 'POLARIDADE_TEXTO' -> score semântico (-100..+100)
      - 'TEXTO_NAO_RECONHECIDO' -> texto normalizado
    """
    if val is None or isinstance(val, bool):
        return ("DESCONSIDERADO", "BRANCO", "")

    if isinstance(val, (int, float, np.integer, np.floating)):
        v = float(val)
        if math.isnan(v):
            return ("DESCONSIDERADO", "BRANCO", "")
        return ("NUMERICO", v, str(val))

    s_orig = str(val).strip()
    s_norm = normalizar_rotulo_resposta(s_orig)
    if not s_norm:
        return ("DESCONSIDERADO", "BRANCO", "")

    # 1. Mapeamento explícito configurado pelo usuário
    if mapa_custom_norm and s_norm in mapa_custom_norm:
        alvo = mapa_custom_norm[s_norm]
        if alvo is None or alvo in ("NA_ESTRUTURAL", "NA", "DESCONSIDERAR", "IGNORAR"):
            return ("DESCONSIDERADO", "NA_ESTRUTURAL", s_orig)
        if alvo == "NAO_SEI":
            return ("DESCONSIDERADO", "NAO_SEI", s_orig)
        if alvo == "PREFIRO_NAO_RESP":
            return ("DESCONSIDERADO", "PREFIRO_NAO_RESP", s_orig)
        return ("NUMERICO", float(alvo), s_orig)

    # 2. Expressões de ausência ("Não se aplica", "Não sei", "Prefiro não responder")
    for regex_aus, subtipo in PADROES_DESCONSIDERADOS:
        if regex_aus.match(s_norm):
            return ("DESCONSIDERADO", subtipo, s_orig)

    # 3. Número puro (ex.: "1", "6")
    if REGEX_NUMERO_PURO.match(s_orig):
        return ("NUMERICO", float(s_orig.replace(",", ".")), s_orig)

    # 4. Modo estrito somente números puros: qualquer outro texto vira texto não numérico (NA)
    if apenas_numeros_puros:
        return ("TEXTO_NAO_RECONHECIDO", s_norm, s_orig)

    # 5. Número acompanhado de rótulo (ex.: "6 - Concordo plenamente")
    m_rot = REGEX_NUMERO_COM_ROTULO.match(s_orig)
    if m_rot:
        return ("NUMERICO", float(m_rot.group(1).replace(",", ".")), s_orig)

    # 6. Rótulo textual puro (ex.: "Concordo plenamente")
    for regex_pol, pol in ANCORAS_POLARIDADE_TEXTO:
        if regex_pol.search(s_norm):
            return ("POLARIDADE_TEXTO", pol, s_orig)

    return ("TEXTO_NAO_RECONHECIDO", s_norm, s_orig)


def codificar_itens_escala_dinamica(df_bruto, cols_dim, itens_invertidos, escala_cfg=None):
    """
    Gera 'df_notas' contendo exclusivamente valores pertencentes às opções da escala ou np.nan.
    Números fora da escala NÃO sofrem clip: viram np.nan e geram alerta auditável.
    """
    escala_cfg = escala_cfg or {}
    apenas_numeros_puros = bool(escala_cfg.get("apenasNumerosPuros", False))
    mapa_custom = escala_cfg.get("mapaTextual") or {}
    mapa_custom_norm = {normalizar_rotulo_resposta(k): v for k, v in mapa_custom.items()}

    tokens_colunas = {}
    contagens_num = {}
    polaridades_vistas = {}
    textos_nao_reconhecidos = {}

    for col in cols_dim:
        lista_tok = []
        for v in df_bruto[col].tolist():
            t_tipo, t_val, t_orig = classificar_celula_bruta(v, mapa_custom_norm, apenas_numeros_puros)
            lista_tok.append((t_tipo, t_val, t_orig))
            if t_tipo == "NUMERICO":
                contagens_num[t_val] = contagens_num.get(t_val, 0) + 1
            elif t_tipo == "POLARIDADE_TEXTO":
                polaridades_vistas.setdefault(t_val, set()).add(t_orig)
            elif t_tipo == "TEXTO_NAO_RECONHECIDO":
                textos_nao_reconhecidos[t_val] = textos_nao_reconhecidos.get(t_val, 0) + 1
        tokens_colunas[col] = lista_tok

    opcoes_escala, modo_escala = _resolver_definicao_escala(escala_cfg, contagens_num, polaridades_vistas)
    opcoes_set = set(opcoes_escala)
    s_min, s_max = opcoes_escala[0], opcoes_escala[-1]
    n_categorias = len(opcoes_escala)

    # Mapeia textos semânticos puros (se existirem e não estiver em modo apenasNumerosPuros)
    mapa_pol_nota = {}
    mapa_textual_aplicado = {}
    if polaridades_vistas and not apenas_numeros_puros:
        pols_ord = sorted(polaridades_vistas.keys())
        if len(pols_ord) == n_categorias:
            for idx, pol in enumerate(pols_ord):
                nota = opcoes_escala[idx]
                mapa_pol_nota[pol] = nota
                for rot in polaridades_vistas[pol]:
                    mapa_textual_aplicado[rot] = nota
        else:
            for pol in pols_ord:
                prop = (pol + 100.0) / 200.0
                nota = float(round(s_min + prop * (s_max - s_min)))
                if nota in opcoes_set:
                    mapa_pol_nota[pol] = nota
                    for rot in polaridades_vistas[pol]:
                        mapa_textual_aplicado[rot] = nota

    df_notas = pd.DataFrame(index=df_bruto.index, columns=cols_dim, dtype=float)
    mask_na_estrutural = pd.DataFrame(False, index=df_bruto.index, columns=cols_dim, dtype=bool)
    mask_nao_sei = pd.DataFrame(False, index=df_bruto.index, columns=cols_dim, dtype=bool)
    mask_prefiro_nao = pd.DataFrame(False, index=df_bruto.index, columns=cols_dim, dtype=bool)
    mask_branco = pd.DataFrame(False, index=df_bruto.index, columns=cols_dim, dtype=bool)
    mask_fora_escala = pd.DataFrame(False, index=df_bruto.index, columns=cols_dim, dtype=bool)

    avisos_fora_da_escala = {}

    for col in cols_dim:
        invertida = col in itens_invertidos
        col_vals = []
        c_na, c_ns, c_pn, c_br, c_fora = [], [], [], [], []
        valores_fora_col = set()

        for t_tipo, t_val, t_orig in tokens_colunas[col]:
            if t_tipo == "DESCONSIDERADO":
                col_vals.append(np.nan)
                c_na.append(t_val == "NA_ESTRUTURAL")
                c_ns.append(t_val == "NAO_SEI")
                c_pn.append(t_val == "PREFIRO_NAO_RESP")
                c_br.append(t_val == "BRANCO")
                c_fora.append(False)
            elif t_tipo == "NUMERICO":
                if t_val in opcoes_set:
                    v = (s_max + s_min) - t_val if invertida else t_val
                    col_vals.append(v)
                    c_na.append(False)
                    c_ns.append(False)
                    c_pn.append(False)
                    c_br.append(False)
                    c_fora.append(False)
                else:
                    # Número fora da lista de opções da escala: vira NaN e gera aviso!
                    col_vals.append(np.nan)
                    c_na.append(False)
                    c_ns.append(False)
                    c_pn.append(False)
                    c_br.append(False)
                    c_fora.append(True)
                    valores_fora_col.add(str(t_orig))
            elif t_tipo == "POLARIDADE_TEXTO":
                v = mapa_pol_nota.get(t_val, np.nan)
                if not math.isnan(v):
                    if invertida:
                        v = (s_max + s_min) - v
                    col_vals.append(v)
                    c_na.append(False)
                    c_ns.append(False)
                    c_pn.append(False)
                    c_br.append(False)
                    c_fora.append(False)
                else:
                    col_vals.append(np.nan)
                    c_na.append(False)
                    c_ns.append(False)
                    c_pn.append(False)
                    c_br.append(True)
                    c_fora.append(False)
            else:
                col_vals.append(np.nan)
                c_na.append(False)
                c_ns.append(False)
                c_pn.append(False)
                c_br.append(True)
                c_fora.append(False)

        df_notas[col] = col_vals
        mask_na_estrutural[col] = c_na
        mask_nao_sei[col] = c_ns
        mask_prefiro_nao[col] = c_pn
        mask_branco[col] = c_br
        mask_fora_escala[col] = c_fora

        qtd_fora = int(sum(c_fora))
        if qtd_fora > 0:
            avisos_fora_da_escala[col] = {
                "quantidade": qtd_fora,
                "valores": sorted(valores_fora_col)[:20],
            }

    if int(df_notas.notna().sum().sum()) == 0:
        raise ValueError(
            "Nenhuma resposta válida dentro da escala foi encontrada após a leitura. "
            "Revise os limites da escala configurada ou o formato das respostas na planilha."
        )

    ponto_medio = (s_min + s_max) / 2.0
    if escala_cfg.get("corte_favoravel") is not None:
        corte_favoravel = float(escala_cfg["corte_favoravel"])
    else:
        corte_favoravel = float(math.floor(ponto_medio) + 1)

    colunas_baixa_cobertura = [c for c in cols_dim if float(df_notas[c].notna().mean()) < 0.10]

    mascaras_ausencia = {
        "na_estrutural": mask_na_estrutural,
        "nao_sei": mask_nao_sei,
        "prefiro_nao": mask_prefiro_nao,
        "branco": mask_branco,
        "fora_escala": mask_fora_escala,
        "total_desconsiderado": df_notas.isna(),
    }

    info_escala = {
        "modo_definicao": modo_escala,
        "requer_confirmacao_usuario": (modo_escala != "definida_usuario"),
        "apenas_numeros_puros": apenas_numeros_puros,
        "min": s_min,
        "max": s_max,
        "opcoes": opcoes_escala,
        "categorias": opcoes_escala,
        "amplitude_categorias": n_categorias,
        "ponto_medio_teorico": ponto_medio,
        "corte_favoravel": corte_favoravel,
        "sigma_eu2_uniforme": (n_categorias ** 2 - 1.0) / 12.0,
        "corte_adm_critico": n_categorias / 6.0,
        "avisos_fora_da_escala": avisos_fora_da_escala,
        "mapa_textual_aplicado": mapa_textual_aplicado,
        "tokens_nao_reconhecidos": dict(sorted(textos_nao_reconhecidos.items(), key=lambda x: -x[1])[:30]),
        "colunas_menos_10pct_validos": colunas_baixa_cobertura,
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
    """Teste Exato de Fisher (2x2) ou Qui-Quadrado com Monte Carlo condicional nas margens + V de Cramér."""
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
    he = np.zeros((grau_max + 1, len(x)), dtype=float)
    he[0] = 1.0
    if grau_max >= 1:
        he[1] = x
    for k in range(2, grau_max + 1):
        he[k] = x * he[k - 1] - (k - 1) * he[k - 2]
    return he


def correlacao_policorica_par(x, y, categorias):
    """Correlação policórica por máxima verossimilhança via expansão de Hermite-Mehler."""
    mascara = (~np.isnan(x)) & (~np.isnan(y))
    xv = x[mascara]
    yv = y[mascara]
    if len(xv) < 10:
        return np.nan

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

    grade_rho = np.linspace(-0.96, 0.96, 193)
    ns = np.arange(1, M + 1, dtype=float)
    fatoriais = np.array([math.factorial(int(m)) for m in ns], dtype=float)
    potencias_rho = (grade_rho[:, None] ** ns[None, :]) / fatoriais[None, :]

    termos_r = he_r * phi_r[None, :]
    termos_c = he_c * phi_c[None, :]
    correcao = np.einsum("gm,mi,mj->gij", potencias_rho, termos_r, termos_c)
    cdf_int = np.clip(np.outer(cum_r, cum_c)[None, :, :] + correcao, 0.0, 1.0)

    G = len(grade_rho)
    cdf_full = np.zeros((G, r_cat + 1, c_cat + 1), dtype=float)
    cdf_full[:, -1, 1:-1] = cum_c[None, :]
    cdf_full[:, 1:-1, -1] = cum_r[None, :]
    cdf_full[:, -1, -1] = 1.0
    cdf_full[:, 1:-1, 1:-1] = cdf_int

    probs = np.maximum(
        cdf_full[:, 1:, 1:] - cdf_full[:, :-1, 1:] - cdf_full[:, 1:, :-1] + cdf_full[:, :-1, :-1],
        1e-12,
    )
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

    autovalores, autovetores = linalg.eigh(R)
    if np.any(autovalores < 1e-4):
        autovalores = np.maximum(autovalores, 1e-4)
        R_psd = autovetores @ np.diag(autovalores) @ autovetores.T
        d = np.sqrt(np.diag(R_psd))
        R = R_psd / np.outer(d, d)
        np.fill_diagonal(R, 1.0)
    return R, pares_insuf


def validar_bloco_psicometrico(df_bloco, categorias):
    """
    Verificação unidimensional ordinal (1 fator por eixo principal iterado / MinRes-ULS
    sobre matriz policórica), Alfa Ordinal, Ômega Ordinal e Escalabilidade H de Mokken.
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
            "pares_com_menos_de_10_respostas": [],
        }

    R, pares_insuficientes = matriz_policorica_bloco(df_bloco, categorias)

    # 1. Alfa Ordinal
    r_medio = (R.sum() - p) / float(p * (p - 1))
    alfa_ord = (p * r_medio) / (1.0 + (p - 1) * r_medio) if (1.0 + (p - 1) * r_medio) > 1e-9 else 0.0

    # 2. Extração de 1 fator ULS / Eixo Principal Iterado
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
    srmr = float(math.sqrt(np.mean((R[mask_off] - R_reprod[mask_off]) ** 2)))
    gl_afc = int(p * (p - 1) // 2 - p)

    # 3. Escalabilidade H de Mokken par-a-par
    cov_obs = np.zeros((p, p), dtype=float)
    cov_max = np.zeros((p, p), dtype=float)
    for i in range(p):
        for j in range(i + 1, p):
            m_ij = (~np.isnan(arr[:, i])) & (~np.isnan(arr[:, j]))
            if np.sum(m_ij) >= 10:
                xi = arr[m_ij, i]
                xj = arr[m_ij, j]
                cov_obs[i, j] = cov_obs[j, i] = float(np.cov(xi, xj, ddof=1)[0, 1])
                cov_max[i, j] = cov_max[j, i] = max(float(np.cov(np.sort(xi), np.sort(xj), ddof=1)[0, 1]), 0.0)

    soma_cov_max = float(cov_max.sum())
    h_total = float(cov_obs.sum() / soma_cov_max) if soma_cov_max > 1e-9 else 0.0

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
        "metodo": "unidimensionalidade_policorica_ULS_1_fator_e_Mokken",
        "observacao": "Validação local por matriz policórica (ULS/SRMR + Mokken H); não estima CFI/TLI/RMSEA de WLSMV.",
    }


def testar_dif_itens(df_notas, mapa_dim_itens, df_demo, alpha_sig=0.05):
    """
    Triagem de Funcionamento Diferencial do Item (DIF) sobre postos controlando
    pelo escore restante da dimensão (FDR Benjamini-Hochberg + Delta R² >= 0.035).
    """
    candidatos = []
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
                if df2 <= 5:
                    continue
                f_stat = ((ss_res0 - ss_res1) / df1) / max(ss_res1 / df2, 1e-9)
                p_val = float(1.0 - stats.f.cdf(f_stat, df1, df2))
                candidatos.append({
                    "dimensao": dim,
                    "item": item_nome,
                    "variavel_demo": col_d,
                    "delta_r2": round(delta_r2, 4),
                    "p_value": round(p_val, 5),
                })

    if not candidatos:
        return []
    p_bh = ajuste_bh([c["p_value"] for c in candidatos])
    alertas = []
    for c, pb in zip(candidatos, p_bh):
        c["p_bh"] = round(pb, 5)
        if pb < alpha_sig and c["delta_r2"] >= 0.035:
            alertas.append(c)
    return alertas


def calcular_dupla_metrica_escores(df_notas, mapa_dim_itens, info_escala, min_itens_prop):
    """
    Gera simultaneamente sobre as respostas válidas observadas (zero imputação):
    1. Escores Ridit [0, 1] (postos empíricos centrados em 0.50 por item) -> imunes a NA seletivo.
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
            col_out = np.full(len(arr), np.nan, dtype=float)
            col_out[m] = (postos - 0.5) / float(n_v)
            df_ridit_itens[col] = col_out

    dims = list(mapa_dim_itens.keys())
    escores_ridit = pd.DataFrame(index=df_notas.index, columns=dims, dtype=float)
    escores_bruto_media = pd.DataFrame(index=df_notas.index, columns=dims, dtype=float)
    escores_bruto_mediana = pd.DataFrame(index=df_notas.index, columns=dims, dtype=float)
    escores_pomp = pd.DataFrame(index=df_notas.index, columns=dims, dtype=float)

    for dim, cols in mapa_dim_itens.items():
        min_req = max(1, int(math.ceil(len(cols) * min_itens_prop - 1e-9)))
        sub_bruto = df_notas[cols].to_numpy(dtype=float)
        sub_ridit = df_ridit_itens[cols].to_numpy(dtype=float)
        elegivel = np.sum(~np.isnan(sub_bruto), axis=1) >= min_req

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
# GEOMETRIA DE GOWER, SUBESPAÇO EUCLIDIANO, HOPKINS E TESTE NULO DE CLUSTERS
# ==============================================================================

def matriz_distancia_gower_ordinal(df_escores, retornar_contagem_sem_intersecao=False):
    """
    Distância de Gower sobre postos normalizados [0, 1] de cada dimensão,
    comparando cada par apenas nas dimensões válidas compartilhadas (sem imputar NaN).
    """
    X = df_escores.to_numpy(dtype=float)
    n, p = X.shape
    if n <= 1:
        D0 = np.zeros((n, n), dtype=float)
        return (D0, 0) if retornar_contagem_sem_intersecao else D0

    Z = np.full_like(X, np.nan)
    for k in range(p):
        col = X[:, k]
        m = ~np.isnan(col)
        n_m = int(np.sum(m))
        if n_m >= 2:
            postos = stats.rankdata(col[m], method="average")
            r_min, r_max = float(np.min(postos)), float(np.max(postos))
            amp = r_max - r_min
            Z[m, k] = (postos - r_min) / amp if amp > 1e-9 else 0.0
        elif n_m == 1:
            Z[m, k] = 0.0

    soma_dist = np.zeros((n, n), dtype=float)
    soma_pesos = np.zeros((n, n), dtype=float)

    for k in range(p):
        zk = Z[:, k]
        valido_k = ~np.isnan(zk)
        par_valido = np.outer(valido_k, valido_k)
        zk_zero = np.where(valido_k, zk, 0.0)
        soma_dist += np.where(par_valido, np.abs(zk_zero[:, None] - zk_zero[None, :]), 0.0)
        soma_pesos += par_valido.astype(float)

    D = np.divide(soma_dist, np.maximum(soma_pesos, 1.0))
    sem_intersecao = soma_pesos == 0
    n_pares_sem = int(np.sum(np.triu(sem_intersecao, 1)))
    if n_pares_sem > 0:
        med_d = float(np.median(D[~sem_intersecao])) if np.any(~sem_intersecao) else 0.5
        D[sem_intersecao] = med_d
    np.fill_diagonal(D, 0.0)

    if retornar_contagem_sem_intersecao:
        return D, n_pares_sem
    return D


def pcoa_gower(D, var_alvo=0.98, max_eixos=10):
    """Coordenadas Principais (PCoA) da matriz de Gower para visualização, árvore com NA e Gap."""
    n = D.shape[0]
    D2 = D ** 2
    media_lin = np.mean(D2, axis=1, keepdims=True)
    media_col = np.mean(D2, axis=0, keepdims=True)
    G = -0.5 * (D2 - media_lin - media_col + float(np.mean(D2)))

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
    k_eixos = max(1, min(max_eixos, int(np.searchsorted(acum, var_alvo) + 1), len(vals_pos)))
    coords = vecs_pos[:, :k_eixos] * np.sqrt(vals_pos[:k_eixos])[None, :]
    return coords, G


def coordenadas_euclidianas_completas(D):
    """
    Extrai todas as coordenadas principais de autovalor positivo da matriz de Gower (sem truncar)
    para que numerador e denominador da PERMANOVA operem exatamente no mesmo espaço.
    """
    n = D.shape[0]
    D2 = D ** 2
    media_lin = np.mean(D2, axis=1, keepdims=True)
    media_col = np.mean(D2, axis=0, keepdims=True)
    G = -0.5 * (D2 - media_lin - media_col + float(np.mean(D2)))

    vals, vecs = linalg.eigh(G)
    pos = vals > 1e-10
    if not np.any(pos):
        return np.zeros((n, 1), dtype=float), 0.0, 0.0
    Y = vecs[:, pos] * np.sqrt(vals[pos])[None, :]
    soma_pos = float(np.sum(vals[pos]))
    soma_neg = float(np.sum(vals[vals < -1e-10]))
    return Y, soma_pos, soma_neg


def _hopkins_eixos_principais(coords, rng, n_rep, m):
    X_full = np.asarray(coords, dtype=float)
    variancias = np.var(X_full, axis=0)
    ordem = np.argsort(variancias)[::-1]
    n_eixos = int(np.sum(variancias >= np.mean(variancias)))
    n_eixos = max(1, min(X_full.shape[1], max(2, min(5, n_eixos))))
    X = X_full[:, ordem[:n_eixos]]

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
    return (float(np.mean(valores_h)) if valores_h else 0.50), n_eixos


def _silhueta_maxima_pam(D, faixa_k):
    melhor = -1.0
    for k in faixa_k:
        if 2 <= k < D.shape[0]:
            _, rot, _ = fastpam_medoides(D, k, max_iter=25)
            if len(np.unique(rot)) > 1:
                melhor = max(melhor, float(silhouette_score(D, rot, metric="precomputed")))
    return melhor


def avaliar_tendencia_e_estrutura_grupos(
    df_escores_base,
    faixa_k,
    rng,
    alpha_sig=0.05,
    centrar_linhas=False,
    n_sim_nulo=99,
    n_max=350,
):
    """
    Simulação nula unificada (cópula normal multivariada unimodal com as mesmas médias,
    covariâncias e padrão de ausências da base real, passando por postos -> Gower -> PCoA/PAM).
    Calcula em um único passe:
      1. Estatística de Hopkins calibrada contra nuvem única correlacionada.
      2. Teste direto de existência de clusters pela Silhueta máxima do PAM (sem Bonferroni duplo).
    """
    X_base = df_escores_base.reset_index(drop=True)
    n = len(X_base)
    if n < 20 or X_base.shape[1] < 2 or not faixa_k:
        hop_vazio = {"H": None, "H_nulo_medio": None, "p_valor": 1.0, "eixos_usados": 0, "tendencia_significativa": False}
        est_vazio = {"silhueta_max_obs": None, "silhueta_max_nula_media": None, "silhueta_max_nula_p95": None, "p_valor": 1.0, "grupos_detectados": False}
        return hop_vazio, est_vazio

    if n > n_max:
        X_base = X_base.iloc[rng.choice(n, size=n_max, replace=False)].reset_index(drop=True)
        n = n_max

    m_hop = max(5, min(int(0.12 * n), 50))
    X_obs = X_base.sub(X_base.mean(axis=1), axis=0) if centrar_linhas else X_base

    D_obs = matriz_distancia_gower_ordinal(X_obs)
    coords_obs, _ = pcoa_gower(D_obs)
    h_obs, n_eixos = _hopkins_eixos_principais(coords_obs, rng, n_rep=12, m=m_hop)
    sil_obs = _silhueta_maxima_pam(D_obs, faixa_k)

    # Parâmetros da nuvem única (sem grupos) a partir de X_base
    medias = np.nan_to_num(X_base.mean().to_numpy(dtype=float), nan=0.5)
    cov = np.nan_to_num(X_base.cov(min_periods=8).to_numpy(dtype=float), nan=0.0)
    vals_c, vecs_c = linalg.eigh(cov)
    cov_psd = vecs_c @ np.diag(np.maximum(vals_c, 1e-8)) @ vecs_c.T
    mascara_na = X_base.isna().to_numpy()

    h_nulos = np.empty(n_sim_nulo, dtype=float)
    sil_nulos = np.empty(n_sim_nulo, dtype=float)

    for b in range(n_sim_nulo):
        sim = rng.multivariate_normal(medias, cov_psd, size=n)
        sim[mascara_na[rng.permutation(n)]] = np.nan
        df_sim = pd.DataFrame(sim, columns=X_base.columns)
        if centrar_linhas:
            df_sim = df_sim.sub(df_sim.mean(axis=1), axis=0)
        D_sim = matriz_distancia_gower_ordinal(df_sim)
        coords_sim, _ = pcoa_gower(D_sim)
        h_nulos[b], _ = _hopkins_eixos_principais(coords_sim, rng, n_rep=5, m=m_hop)
        sil_nulos[b] = _silhueta_maxima_pam(D_sim, faixa_k)

    p_hop = float((np.sum(h_nulos >= h_obs - 1e-12) + 1.0) / (n_sim_nulo + 1.0))
    p_sil = float((np.sum(sil_nulos >= sil_obs - 1e-12) + 1.0) / (n_sim_nulo + 1.0))

    hop_res = {
        "H": round(h_obs, 4),
        "H_nulo_medio": round(float(np.mean(h_nulos)), 4),
        "p_valor": round(p_hop, 4),
        "eixos_usados": int(n_eixos),
        "tendencia_significativa": bool(p_hop < alpha_sig),
    }
    est_res = {
        "silhueta_max_obs": round(sil_obs, 4),
        "silhueta_max_nula_media": round(float(np.mean(sil_nulos)), 4),
        "silhueta_max_nula_p95": round(float(np.percentile(sil_nulos, 95)), 4),
        "p_valor": round(p_sil, 4),
        "n_simulacoes_nulas": int(n_sim_nulo),
        "grupos_detectados": bool(p_sil < alpha_sig),
    }
    return hop_res, est_res


# ==============================================================================
# ETAPA 3 (CONT.): CONCORDÂNCIA INTRAGRUPO (awg, ADM, rwg(j), ICC1, ICC2)
# ==============================================================================

def calcular_concordancia_intragrupo(
    df_notas,
    indices_pos,
    mapa_dim_itens,
    info_escala,
    corte_concordancia=0.70,
    criterio="awg_ou_adm",
):
    """
    Calcula awg (Brown & Hauenstein), AD_M(j) (Burke & Dunlap) e rwg(j) uniforme (James et al.).
    Por padrão ('awg_ou_adm'), protege contra a inflação do rwg(j) uniforme sob assimetria.
    """
    L = info_escala["min"]
    H = info_escala["max"]
    sigma_eu2 = info_escala["sigma_eu2_uniforme"]
    corte_adm = info_escala["corte_adm_critico"]

    sub_df = df_notas.iloc[indices_pos]
    por_dimensao = {}
    lista_awg, lista_adm, lista_rwg = [], [], []

    for dim, cols in mapa_dim_itens.items():
        arr = sub_df[cols].to_numpy(dtype=float)
        J = len(cols)
        awg_itens, adm_itens, var_itens = [], [], []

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
                    awg_itens.append(float(np.clip(1.0 - (2.0 * s2_j / s2_max), -1.0, 1.0)))

        if not adm_itens:
            por_dimensao[dim] = {"awg": None, "adm": None, "rwg_j": None, "homogeneo": False}
            continue

        awg_dim = float(np.mean(awg_itens)) if awg_itens else None
        adm_dim = float(np.mean(adm_itens))
        s2_bar = float(np.mean(var_itens))
        r1 = max(0.0, 1.0 - (s2_bar / sigma_eu2))
        rwg_j = float((J * r1) / (J * r1 + (1.0 - r1))) if r1 > 0.0 else 0.0

        if criterio == "awg_apenas":
            homogeneo = bool(awg_dim is not None and awg_dim >= corte_concordancia)
        elif criterio == "awg_ou_rwg":
            homogeneo = bool((awg_dim is not None and awg_dim >= corte_concordancia) or (rwg_j >= corte_concordancia))
        else:
            homogeneo = bool((awg_dim is not None and awg_dim >= corte_concordancia) or (adm_dim <= corte_adm))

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
        "criterio_aplicado": criterio,
        "awg_medio": round(float(np.mean(lista_awg)), 4) if lista_awg else None,
        "adm_medio": round(float(np.mean(lista_adm)), 4) if lista_adm else None,
        "rwg_j_medio": round(float(np.mean(lista_rwg)), 4) if lista_rwg else None,
        "corte_adm_escala": round(corte_adm, 4),
        "proporcao_dimensoes_homogeneas": round(n_dims_homog / float(n_dims_validas), 4) if n_dims_validas > 0 else 0.0,
        "por_dimensao": por_dimensao,
    }


def preparar_referencia_concordancia(df_notas, mapa_dim_itens, info_escala):
    """
    v3.1.2: prepara a matriz de itens para a concordância relativa por permutação.
    Guarda, para cada dimensão, as colunas dos seus itens na matriz.
    """
    cols = [c for lista in mapa_dim_itens.values() for c in lista]
    X = df_notas[cols].to_numpy(dtype=float)
    pos = {c: i for i, c in enumerate(cols)}
    dims = list(mapa_dim_itens.keys())
    idx_dims = [np.array([pos[c] for c in mapa_dim_itens[d]], dtype=int) for d in dims]
    return {"X": X, "dims": dims, "idx_dims": idx_dims, "L": float(info_escala["min"]), "H": float(info_escala["max"])}


def _awg_dimensoes_subconjunto(ref, indices_pos):
    """
    awg por dimensão (média do awg dos itens com 3+ respostas) e awg médio entre dimensões,
    com as mesmas regras de calcular_concordancia_intragrupo, em forma vetorizada.
    """
    sub = ref["X"][indices_pos]
    L, H = ref["L"], ref["H"]
    valido = ~np.isnan(sub)
    nj = valido.sum(axis=0).astype(float)
    with np.errstate(invalid="ignore", divide="ignore"):
        media = np.nansum(sub, axis=0) / nj
        s2 = np.nansum((sub - media[None, :]) ** 2, axis=0) / (nj - 1.0)
        s2_max = (((H + L) * media - media ** 2 - H * L) * nj) / (nj - 1.0)
        awg = np.where(
            s2 < 1e-9,
            1.0,
            np.where(s2_max > 1e-9, np.clip(1.0 - 2.0 * s2 / s2_max, -1.0, 1.0), np.nan),
        )
    awg = np.where(nj >= 3, awg, np.nan)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        awg_dims = np.array([np.nanmean(awg[ix]) if np.any(~np.isnan(awg[ix])) else np.nan for ix in ref["idx_dims"]])
        awg_medio = float(np.nanmean(awg_dims)) if np.any(~np.isnan(awg_dims)) else np.nan
    return awg_dims, awg_medio


def anexar_concordancia_relativa(conc_obj, ref, indices_pos, n_perm, rng, alpha_sig=0.05):
    """
    v3.1.2: concordância RELATIVA por permutação.
    Pergunta: o grupo concorda mais do que grupos sorteados ao acaso, com o mesmo número de pessoas?
    Estatística: awg (desconta o efeito teto, ao contrário do AD_M). p unilateral =
    (nº de sorteios com awg >= awg do grupo + 1) / (n_perm + 1), no awg médio e em cada dimensão.
    Os valores absolutos de awg, AD_M e rwg(j) continuam no objeto, só como descritivos.
    """
    idx = np.asarray(indices_pos, dtype=int)
    n_total = ref["X"].shape[0]
    m = len(idx)
    dims = ref["dims"]
    if m < 3 or m >= n_total or n_perm < 1:
        conc_obj["concordancia_relativa"] = {
            "aplicavel": False,
            "p_valor": None,
            "concordancia_relativa_ok": False,
        }
        return conc_obj

    obs_dims, obs_medio = _awg_dimensoes_subconjunto(ref, idx)
    sim_dims = np.empty((n_perm, len(dims)), dtype=float)
    sim_medio = np.empty(n_perm, dtype=float)
    for b in range(n_perm):
        sorteio = rng.permutation(n_total)[:m]
        sim_dims[b], sim_medio[b] = _awg_dimensoes_subconjunto(ref, sorteio)

    def _p(obs, sim):
        if obs is None or math.isnan(obs):
            return None
        sim_v = sim[~np.isnan(sim)]
        return float((np.sum(sim_v >= obs - 1e-12) + 1.0) / (len(sim_v) + 1.0))

    p_medio = _p(obs_medio, sim_medio)
    n_dims_validas, n_dims_homog = 0, 0
    for j, dim in enumerate(dims):
        p_dim = _p(obs_dims[j], sim_dims[:, j])
        info_dim = conc_obj["por_dimensao"].get(dim)
        if info_dim is None:
            continue
        info_dim["awg_referencia_media"] = round(float(np.nanmean(sim_dims[:, j])), 4) if np.any(~np.isnan(sim_dims[:, j])) else None
        info_dim["p_concordancia_relativa"] = round(p_dim, 5) if p_dim is not None else None
        info_dim["homogeneo"] = bool(p_dim is not None and p_dim < alpha_sig)
        if info_dim.get("adm") is not None:
            n_dims_validas += 1
            n_dims_homog += int(info_dim["homogeneo"])

    conc_obj["criterio_aplicado"] = "relativa_permutacao"
    conc_obj["proporcao_dimensoes_homogeneas"] = round(n_dims_homog / float(n_dims_validas), 4) if n_dims_validas > 0 else 0.0
    conc_obj["concordancia_relativa"] = {
        "aplicavel": True,
        "estatistica": "awg medio entre dimensoes",
        "awg_grupo": round(obs_medio, 4) if not math.isnan(obs_medio) else None,
        "awg_referencia_media": round(float(np.nanmean(sim_medio)), 4) if np.any(~np.isnan(sim_medio)) else None,
        "awg_referencia_p95": round(float(np.nanpercentile(sim_medio, 95)), 4) if np.any(~np.isnan(sim_medio)) else None,
        "n_sorteios": int(n_perm),
        "p_valor": round(p_medio, 5) if p_medio is not None else None,
        "concordancia_relativa_ok": bool(p_medio is not None and p_medio < alpha_sig),
    }
    return conc_obj


def calcular_icc_particao(escores_brutos_df, rotulos_particao):
    rotulos = np.asarray(rotulos_particao)
    res_icc = {}
    icc1_vals, icc2_vals = [], []

    for dim in escores_brutos_df.columns:
        y = escores_brutos_df[dim].to_numpy(dtype=float)
        m = (~np.isnan(y)) & (rotulos != None) & (rotulos != "")  # noqa: E711
        yv, gv = y[m], rotulos[m]
        grupos_unicos, contagens = np.unique(gv, return_counts=True)
        grupos_unicos = grupos_unicos[contagens >= 2]

        G = len(grupos_unicos)
        if G < 2:
            res_icc[dim] = {"icc1": 0.0, "icc2": 0.0}
            continue

        m_g = np.isin(gv, grupos_unicos)
        yv, gv = yv[m_g], gv[m_g]
        N = len(yv)
        if N <= G:
            res_icc[dim] = {"icc1": 0.0, "icc2": 0.0}
            continue

        media_geral = float(np.mean(yv))
        ssb, ssw, soma_n2 = 0.0, 0.0, 0.0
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


def _delta_cliff_rapido(a, b):
    av = a[~np.isnan(a)]
    bv = b[~np.isnan(b)]
    if len(av) < 2 or len(bv) < 2:
        return 0.0
    u_stat, _ = stats.mannwhitneyu(av, bv, alternative="two-sided")
    return float((2.0 * u_stat) / (len(av) * len(bv)) - 1.0)


def delta_cliff_ic(x_grupo, y_resto, rng, n_boot=250):
    x = x_grupo[~np.isnan(x_grupo)]
    y = y_resto[~np.isnan(y_resto)]
    nx, ny = len(x), len(y)
    if nx < 2 or ny < 2:
        return 0.0, [0.0, 0.0]

    delta_obs = _delta_cliff_rapido(x, y)
    if n_boot <= 0:
        return round(delta_obs, 4), [round(delta_obs, 4), round(delta_obs, 4)]

    y_ref = rng.choice(y, size=min(ny, 800), replace=False) if ny > 800 else y
    ny_r = len(y_ref)
    boots = np.empty(n_boot, dtype=float)
    for b in range(n_boot):
        xb = x[rng.integers(0, nx, size=nx)]
        yb = y_ref[rng.integers(0, ny_r, size=ny_r)]
        u_b, _ = stats.mannwhitneyu(xb, yb, alternative="two-sided")
        boots[b] = (2.0 * u_b) / (nx * ny_r) - 1.0

    ic_low, ic_high = np.percentile(boots, [2.5, 97.5])
    return round(delta_obs, 4), [round(float(ic_low), 4), round(float(ic_high), 4)]


# ==============================================================================
# ETAPA 4A: VIA SUPERVISIONADA (KRUSKAL+BH, PERMANOVA FREEDMAN-LANE, CTREE, RF-CV)
# ==============================================================================

def analise_univariada_demografia(escores_bruto_med, df_demo, alpha_sig, rng, n_min_lgpd):
    """Kruskal-Wallis com FDR global (Benjamini-Hochberg) + Dunn (Holm) + Delta de Cliff."""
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
            yv, gv = y[m], grupos_serie[m]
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

            pares_info, p_brutos = [], []
            cats_dunn = [c for c in cats_dim if c in cats_exibicao]
            for i in range(len(cats_dunn)):
                for j in range(i + 1, len(cats_dunn)):
                    c1, c2 = cats_dunn[i], cats_dunn[j]
                    r1, r2 = postos[gv == c1], postos[gv == c2]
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

            for idx_p, p_corr in enumerate(_ajuste_holm(p_brutos)):
                pares_info[idx_p]["p_adj_holm"] = round(p_corr, 5)
                pares_info[idx_p]["significativo"] = bool(p_corr < alpha_sig)

            medias_grp = {str(c): round(float(np.mean(yv[gv == c])), 4) for c in cats_exibicao if np.sum(gv == c) >= n_min_lgpd}
            medianas_grp = {str(c): round(float(np.median(yv[gv == c])), 4) for c in cats_exibicao if np.sum(gv == c) >= n_min_lgpd}

            resultados[col_d][dim] = {
                "kw_stat": round(float(kw_h), 4),
                "p_value": round(float(kw_p), 5),
                "epsilon2": round(eps2, 4),
                "significativo_sem_correcao": bool(kw_p < alpha_sig),
                "significativo": bool(kw_p < alpha_sig),
                "medias": medias_grp,
                "medianas": medianas_grp,
                "pares_dunn": pares_info,
            }

    chaves = [(c, d) for c in resultados for d in resultados[c]]
    if chaves:
        p_bh = ajuste_bh([resultados[c][d]["p_value"] for c, d in chaves])
        for (c, d), pb in zip(chaves, p_bh):
            resultados[c][d]["p_bh"] = round(pb, 5)
            resultados[c][d]["significativo"] = bool(pb < alpha_sig)
            # v3.1.1: trava (gatekeeping) do Dunn. Um par só é significativo se o Kruskal-Wallis
            # da mesma variável e dimensão passou no BH global. Sem isso, metade das bases
            # simuladas sem efeito exibia algum par "significativo".
            kw_ok = resultados[c][d]["significativo"]
            resultados[c][d]["dunn_liberado_pelo_kw"] = bool(kw_ok)
            for par in resultados[c][d]["pares_dunn"]:
                par["significativo_sem_trava_kw"] = bool(par.get("significativo", False))
                par["significativo"] = bool(kw_ok and par.get("significativo", False))
    return resultados


def _projecao_ortonormal(X):
    """Base ortonormal Qr de posto completo da matriz de desenho X via QR com pivotamento."""
    Q, R, _ = linalg.qr(X, mode="economic", pivoting=True)
    diag = np.abs(np.diag(R))
    posto = int(np.sum(diag > 1e-8 * max(float(diag[0]), 1e-12))) if len(diag) > 0 else 0
    return Q[:, :posto], posto


def permanova_parcial_freedman_lane(Y, X_red, X_full, n_perm, rng):
    """
    PERMANOVA para o acréscimo de X_full sobre X_red permutando os resíduos do modelo
    reduzido (Freedman & Lane, 1983), acelerada por identidade de projeção ortonormal.
    """
    n = Y.shape[0]
    Q_red, p_red = _projecao_ortonormal(X_red)
    Q_full, p_full = _projecao_ortonormal(X_full)
    df_num = p_full - p_red
    df_res = n - p_full
    ss_tot = float(np.sum((Y - Y.mean(axis=0, keepdims=True)) ** 2))

    if df_num < 1 or df_res < 2 or ss_tot <= 1e-12:
        return {"R2": 0.0, "F": 0.0, "p_value": 1.0, "gl": [int(max(df_num, 0)), int(max(df_res, 0))]}

    def _estatistica_f(Ym):
        A_full = Q_full.T @ Ym
        A_red = Q_red.T @ Ym
        norma_full = float(np.sum(A_full ** 2))
        norma_red = float(np.sum(A_red ** 2))
        ss_num = max(0.0, norma_full - norma_red)
        ss_res = max(1e-12, float(np.sum(Ym ** 2)) - norma_full)
        return (ss_num / df_num) / (ss_res / df_res), ss_num

    f_obs, ss_num_obs = _estatistica_f(Y)
    ajuste_red = Q_red @ (Q_red.T @ Y)
    resid_red = Y - ajuste_red

    conta = 0
    for _ in range(n_perm):
        Y_p = ajuste_red + resid_red[rng.permutation(n)]
        f_p, _ = _estatistica_f(Y_p)
        if f_p >= f_obs - 1e-12:
            conta += 1

    p_val = (conta + 1.0) / (n_perm + 1.0)
    return {
        "R2": round(ss_num_obs / ss_tot, 4),
        "F": round(float(f_obs), 4),
        "p_value": round(float(p_val), 5),
        "gl": [int(df_num), int(df_res)],
    }


def _dummies_str(serie):
    return pd.get_dummies(serie.astype(str), drop_first=True, dtype=float).to_numpy()


def teste_dispersao_grupos(Y, grupos, n_perm, rng):
    """PERMDISP: testa homogeneidade das dispersões multivariadas em torno dos centroides."""
    grupos = np.asarray(grupos)
    cats = np.unique(grupos)
    if len(cats) < 2:
        return {"F": 0.0, "p_value": 1.0, "dispersao_heterogenea": False}
    dist = np.zeros(len(grupos), dtype=float)
    for c in cats:
        m = grupos == c
        if np.sum(m) >= 2:
            dist[m] = np.sqrt(np.sum((Y[m] - Y[m].mean(axis=0, keepdims=True)) ** 2, axis=1))
    um = np.ones((len(grupos), 1))
    X = np.column_stack([um, pd.get_dummies(grupos, drop_first=True, dtype=float).to_numpy()])
    res = permanova_parcial_freedman_lane(dist[:, None], um, X, min(n_perm, 499), rng)
    return {
        "F": res["F"],
        "p_value": res["p_value"],
        "dispersao_heterogenea": bool(res["p_value"] < 0.05),
    }


def executar_permanova_completa(Y_euc, df_demo, n_perm, rng, alpha_sig=0.05, n_min_celula=3):
    """
    1. Efeito marginal de cada variável + PERMDISP (homogeneidade de dispersão).
    2. Efeito ajustado Tipo III (controlando simultaneamente pelas demais variáveis).
    3. Interação de 2ª ordem real (acréscimo sobre o modelo aditivo A + B).
    """
    n = Y_euc.shape[0]
    um = np.ones((n, 1), dtype=float)
    cols = list(df_demo.columns)
    efeitos_individuais = {}

    if not cols:
        return {}, []

    for col in cols:
        d_col = _dummies_str(df_demo[col])
        X_full = np.column_stack([um, d_col]) if d_col.shape[1] > 0 else um
        res = permanova_parcial_freedman_lane(Y_euc, um, X_full, n_perm, rng)
        res["dispersao"] = teste_dispersao_grupos(Y_euc, df_demo[col].astype(str).to_numpy(), n_perm, rng)
        efeitos_individuais[col] = res

    blocos_dummies = {c: _dummies_str(df_demo[c]) for c in cols}
    listas_todas = [um] + [blocos_dummies[c] for c in cols if blocos_dummies[c].shape[1] > 0]
    X_todas = np.column_stack(listas_todas)

    for col in cols:
        listas_sem = [um] + [blocos_dummies[c] for c in cols if c != col and blocos_dummies[c].shape[1] > 0]
        X_sem = np.column_stack(listas_sem)
        efeitos_individuais[col]["ajustado_pelas_demais"] = permanova_parcial_freedman_lane(
            Y_euc, X_sem, X_todas, n_perm, rng
        )

    p_marg = _ajuste_holm([efeitos_individuais[c]["p_value"] for c in cols])
    p_aj = _ajuste_holm([efeitos_individuais[c]["ajustado_pelas_demais"]["p_value"] for c in cols])
    for c, pm, pa in zip(cols, p_marg, p_aj):
        efeitos_individuais[c]["p_holm"] = round(pm, 5)
        efeitos_individuais[c]["significativo"] = bool(pm < alpha_sig)
        efeitos_individuais[c]["ajustado_pelas_demais"]["p_holm"] = round(pa, 5)
        efeitos_individuais[c]["ajustado_pelas_demais"]["significativo"] = bool(pa < alpha_sig)

    interacoes_2a_ordem = []
    n_perm_int = min(n_perm, 999)
    for i in range(len(cols)):
        for j in range(i + 1, len(cols)):
            c1, c2 = cols[i], cols[j]
            if blocos_dummies[c1].shape[1] == 0 or blocos_dummies[c2].shape[1] == 0:
                continue
            comb = df_demo[c1].astype(str) + " × " + df_demo[c2].astype(str)
            if int(np.sum(comb.value_counts() >= n_min_celula)) < 4:
                continue
            X_add = np.column_stack([um, blocos_dummies[c1], blocos_dummies[c2]])
            X_int = np.column_stack([X_add, _dummies_str(comb)])
            res_int = permanova_parcial_freedman_lane(Y_euc, X_add, X_int, n_perm_int, rng)
            interacoes_2a_ordem.append({"par_variaveis": [c1, c2], **res_int})

    if interacoes_2a_ordem:
        for x, ph in zip(interacoes_2a_ordem, _ajuste_holm([x["p_value"] for x in interacoes_2a_ordem])):
            x["p_holm"] = round(ph, 5)
            x["significativo"] = bool(ph < alpha_sig)
            x["teste"] = "acrescimo_da_interacao_sobre_modelo_aditivo"
    interacoes_2a_ordem.sort(key=lambda x: x["p_value"])
    return efeitos_individuais, interacoes_2a_ordem


def construir_ctree_multivariada(Y_mat, df_demo, minbucket, alpha_sig, rng, n_perm=999, max_profundidade=4):
    """
    Árvore de Inferência Condicional Multivariada (Hothorn, Hornik & Zeileis, 2006)
    com testes de permutação, correção de Šidák 1-(1-p)^m e trava estrita de minbucket (LGPD).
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

        if n_no < 2 * minbucket or profundidade >= max_profundidade or df_demo.shape[1] == 0:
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
            acum_c = np.cumsum(np.sort(conts)[::-1])[:-1]
            if not np.any((acum_c >= minbucket) & ((soma_total_ord - acum_c) >= minbucket)):
                continue

            mapa_c = {c: i for i, c in enumerate(cats)}
            cod_c = np.array([mapa_c[v] for v in vals_col], dtype=int)
            W = np.zeros((n_no, len(cats)), dtype=float)
            W[np.arange(n_no), cod_c] = 1.0 / np.sqrt(conts[cod_c].astype(float))

            ss_obs = float(np.sum((W.T @ Y_pad) ** 2))
            conta_maior = 0
            for _ in range(n_perm):
                perm_idx = rng.permutation(n_no)
                if float(np.sum((W[perm_idx].T @ Y_pad) ** 2)) >= ss_obs - 1e-12:
                    conta_maior += 1
            p_bruto = (conta_maior + 1.0) / (n_perm + 1.0)
            candidatas.append((col, p_bruto, ss_obs, vals_col, cats, conts))

        if not candidatas:
            return _registrar_folha(id_no, indices, regras_acum, None, None)

        m_testadas = len(candidatas)
        candidatas.sort(key=lambda x: (x[1], -x[2]))
        col_vencedora, p_min, _, vals_venc, cats_venc, conts_venc = candidatas[0]
        p_sidak = float(1.0 - ((1.0 - p_min) ** m_testadas))

        if p_sidak >= alpha_sig:
            return _registrar_folha(id_no, indices, regras_acum, col_vencedora, p_sidak)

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
                ganho = float(np.sum(soma_e ** 2) / n_esq + np.sum((-soma_e) ** 2) / n_dir)
                if ganho > melhor_ganho:
                    melhor_ganho = ganho
                    melhor_esq_cats = [cats_venc[i] for i in idx_esq]
        else:
            medias_cat = somas_cat / conts_venc[:, None]
            _, _, vt = linalg.svd(medias_cat - np.mean(medias_cat, axis=0), full_matrices=False)
            ordem_c = np.argsort(medias_cat @ vt[0])
            for k_corte in range(1, C_num):
                idx_esq = ordem_c[:k_corte]
                n_esq = int(np.sum(conts_venc[idx_esq]))
                n_dir = n_no - n_esq
                if n_esq < minbucket or n_dir < minbucket:
                    continue
                soma_e = np.sum(somas_cat[idx_esq], axis=0)
                ganho = float(np.sum(soma_e ** 2) / n_esq + np.sum((-soma_e) ** 2) / n_dir)
                if ganho > melhor_ganho:
                    melhor_ganho = ganho
                    melhor_esq_cats = [cats_venc[i] for i in idx_esq]

        if not melhor_esq_cats:
            return _registrar_folha(id_no, indices, regras_acum, col_vencedora, p_sidak)

        melhor_dir_cats = [c for c in cats_venc if c not in melhor_esq_cats]
        m_esq = np.isin(vals_venc, melhor_esq_cats)

        regra_e = f"{col_vencedora} ∈ [{', '.join(map(str, melhor_esq_cats))}]"
        regra_d = f"{col_vencedora} ∈ [{', '.join(map(str, melhor_dir_cats))}]"

        filho_esq = _particionar_recursivo(indices[m_esq], regras_acum + [regra_e], profundidade + 1)
        filho_dir = _particionar_recursivo(indices[~m_esq], regras_acum + [regra_d], profundidade + 1)

        return {
            "id_no": id_no,
            "tipo": "divisao",
            "n": int(n_no),
            "variavel_divisao": col_vencedora,
            "p_ajustado_sidak": round(p_sidak, 5),
            "p_bonferroni": round(p_sidak, 5),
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
    Floresta aleatória com importância por permutação em bloco medida FORA da amostra
    (validação cruzada k-fold), evitando viés para variáveis com mais categorias.
    """
    n = len(df_demo)
    if df_demo.shape[1] == 0 or n < max(2 * minbucket, 5 * n_folds):
        return {
            "ranking": {c: 0.0 for c in df_demo.columns},
            "importancia_absoluta": {c: 0.0 for c in df_demo.columns},
            "r2_validacao_cruzada": None,
            "interpretavel": False,
            "metodo": "floresta_aleatoria_CART_permutacao_bloco_fora_da_amostra",
        }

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
    if Y.ndim == 1:
        Y = Y[:, None]
    var_total = float(np.mean(np.sum((Y - Y.mean(axis=0, keepdims=True)) ** 2, axis=1)))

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
        pred_te = rf.predict(X_te).reshape(Y_te.shape)
        mse_base = float(np.mean(np.sum((Y_te - pred_te) ** 2, axis=1)))
        soma_mse += mse_base * len(teste)

        for col, (ini, fim) in X_blocos.items():
            difs = []
            for _ in range(n_rep_perm):
                X_perm = X_te.copy()
                X_perm[:, ini:fim] = X_perm[rng.permutation(len(teste)), ini:fim]
                pred_p = rf.predict(X_perm).reshape(Y_te.shape)
                mse_p = float(np.mean(np.sum((Y_te - pred_p) ** 2, axis=1)))
                difs.append(mse_p - mse_base)
            acrescimos[col] += float(np.mean(difs)) * len(teste)

    mse_cv = soma_mse / float(n)
    r2_cv = 1.0 - (mse_cv / max(var_total, 1e-12))
    imp_abs = {c: (v / float(n)) / max(var_total, 1e-12) for c, v in acrescimos.items()}
    positivos = {c: max(0.0, v) for c, v in imp_abs.items()}
    soma_pos = sum(positivos.values())
    ranking = {
        c: round(v / soma_pos, 4) if soma_pos > 1e-12 else 0.0
        for c, v in sorted(positivos.items(), key=lambda x: x[1], reverse=True)
    }

    return {
        "ranking": ranking,
        "importancia_absoluta": {c: round(v, 4) for c, v in sorted(imp_abs.items(), key=lambda x: x[1], reverse=True)},
        "r2_validacao_cruzada": round(float(r2_cv), 4),
        "interpretavel": bool(r2_cv > 0.01),
        "metodo": "floresta_aleatoria_CART_permutacao_bloco_fora_da_amostra",
    }


# ==============================================================================
# ETAPA 4B: VIA NÃO SUPERVISIONADA (FASTPAM / CLARA, GAP 1-EP, RESÍDUOS LGPD, ACM)
# ==============================================================================

def fastpam_medoides(D, k, max_iter=100):
    """Algoritmo exato BUILD + FastPAM1 SWAP (Schubert & Rousseeuw, 2019)."""
    n = D.shape[0]
    if k <= 1 or k >= n:
        return np.array([0], dtype=int), np.zeros(n, dtype=int), float(np.sum(D[0]))

    m0 = int(np.argmin(np.sum(D, axis=1)))
    medoides = [m0]
    d_mais_prox = D[:, m0].copy()

    for _ in range(1, k):
        ganhos = np.sum(np.maximum(0.0, d_mais_prox[:, None] - D), axis=0)
        for ja in medoides:
            ganhos[ja] = -1.0
        novo_m = int(np.argmax(ganhos))
        medoides.append(novo_m)
        d_mais_prox = np.minimum(d_mais_prox, D[:, novo_m])

    medoides = np.array(medoides, dtype=int)

    for _ in range(max_iter):
        D_med = D[:, medoides]
        ordem_2 = np.argpartition(D_med, kth=1, axis=1)
        idx_1, idx_2 = ordem_2[:, 0], ordem_2[:, 1]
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
    return medoides, rotulos, float(np.sum(np.min(D_final, axis=1)))


def clara_escalavel(X_escores, k, rng, n_amostras=40):
    """CLARA escalável para bases acima de 1.000 respondentes."""
    n = len(X_escores)
    tam_sub = min(n, max(80 + 4 * k, 200))
    melhor_custo = np.inf
    melhores_medoides, melhores_rotulos = None, None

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
    """
    Seleciona k ótimo pela maior Largura Média da Silhueta entre soluções que respeitam n_min_lgpd,
    reportando k do Agrupamento Hierárquico e k da Estatística Gap (regra de 1 erro-padrão).
    """
    n = len(df_escores)
    k_teto = min(k_max, max(k_min, n // max(n_min_lgpd, 5)))
    faixa_k = list(range(k_min, k_teto + 1))

    k_sugerido_hier = k_min
    if n <= 1500 and faixa_k:
        Z_link = linkage(squareform(D_gower, checks=False), method="average")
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
    avaliacoes_k, solucoes = [], {}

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
                wk_obs += float(np.sum((pts - np.mean(pts, axis=0)) ** 2))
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

    ari_gmm = None
    try:
        gmm = GaussianMixture(n_components=k_escolhido, covariance_type="diag", n_init=5, random_state=2026)
        rot_gmm = gmm.fit_predict(coords_pcoa)
        ari_gmm = round(float(adjusted_rand_score(rot_ot, rot_gmm)), 4)
    except Exception:
        ari_gmm = None

    return {
        "k_otimo": k_escolhido,
        "k_sugerido_hierarquico": k_sugerido_hier,
        "k_sugerido_gap_1se": k_gap_regra,
        "nenhum_k_respeita_minimo_lgpd": nenhum_k_respeita_lgpd,
        "silhueta_media": round(sil_ot, 4),
        "ari_vs_mistura_gaussiana_pcoa": ari_gmm,
        "curva_selecao_k": avaliacoes_k,
        "medoides_indices": med_ot,
        "rotulos": rot_ot,
        "silhueta_individual": sil_ind,
    }


def cruzar_clusters_demografia_e_acm(rotulos_cluster, df_demo, rng, n_min_lgpd=10, alpha_sig=0.05):
    """
    Cruza clusters com demografia (Fisher/MC + FDR Benjamini-Hochberg + Haberman) e gera ACM.
    Proteção LGPD dupla:
    - Suprime na tabela exposta contagens e valores exatos de z em células com 1..n_min_lgpd-1 pessoas
      (impedindo inversão algébrica da contagem).
    - Preserva marcadores qualitativos por faixa de significância ('z >= 1.96' / 'z >= 2.58') quando
      TANTO o cluster quanto o total marginal da categoria demográfica possuem >= n_min_lgpd pessoas,
      evitando classificar falsamente clusters identitários como 'ilhas ocultas'.
    """
    nomes_clusters = np.array([f"C{r + 1}" for r in rotulos_cluster])
    cruzamentos = {}
    candidatos_marcadores = {f"C{r + 1}": [] for r in np.unique(rotulos_cluster)}

    for col in df_demo.columns:
        tab_df = pd.crosstab(pd.Series(nomes_clusters, name="Cluster"), df_demo[col])
        tab = tab_df.to_numpy(dtype=float)
        p_val, v_cramer, chi2 = teste_associacao_contingencia(tab, rng)

        n_tot = float(tab.sum())
        s_lin = tab.sum(axis=1, keepdims=True)
        s_col = tab.sum(axis=0, keepdims=True)
        esp = (s_lin @ s_col) / max(n_tot, 1.0)
        denom = np.sqrt(np.maximum(esp * ((1.0 - s_lin / max(n_tot, 1.0)) @ (1.0 - s_col / max(n_tot, 1.0))), 1e-12))
        z_haberman = (tab - esp) / denom

        residuos_expostos = {}
        contagens_expostas = {}
        n_suprimidas = 0

        for i_r, nome_c in enumerate(tab_df.index):
            nome_c_str = str(nome_c)
            tot_cluster = int(s_lin[i_r, 0])
            residuos_expostos[nome_c_str] = {}
            contagens_expostas[nome_c_str] = {}

            for j_c, cat_d in enumerate(tab_df.columns):
                cat_d_str = str(cat_d)
                tot_cat_marginal = int(s_col[0, j_c])
                c_val = int(tab[i_r, j_c])
                z_val = float(z_haberman[i_r, j_c])

                suprimir_celula = (0 < c_val < n_min_lgpd) or (tot_cat_marginal < n_min_lgpd) or (tot_cluster < n_min_lgpd)
                if suprimir_celula:
                    residuos_expostos[nome_c_str][cat_d_str] = None
                    contagens_expostas[nome_c_str][cat_d_str] = None
                    if c_val > 0:
                        n_suprimidas += 1
                else:
                    residuos_expostos[nome_c_str][cat_d_str] = round(z_val, 3)
                    contagens_expostas[nome_c_str][cat_d_str] = c_val

                # Registra marcador candidato apenas se ambos os totais marginais respeitam a LGPD
                if tot_cluster >= n_min_lgpd and tot_cat_marginal >= n_min_lgpd and z_val >= 1.96:
                    faixa = "z >= 2.58 (p < 0.01)" if z_val >= 2.58 else "z >= 1.96 (p < 0.05)"
                    candidatos_marcadores.setdefault(nome_c_str, []).append({
                        "variavel": col,
                        "categoria": cat_d_str,
                        "z_haberman": round(z_val, 3) if c_val >= n_min_lgpd else None,
                        "faixa_significancia": faixa,
                        "celula_suprimida_lgpd": bool(c_val < n_min_lgpd),
                        "_z_ordem": z_val,
                    })

        cruzamentos[col] = {
            "p_value": round(p_val, 5),
            "v_cramer": round(v_cramer, 4),
            "chi2": round(chi2, 4),
            "significativo_sem_correcao": bool(p_val < alpha_sig),
            "significativo": bool(p_val < alpha_sig),
            "celulas_suprimidas_lgpd": n_suprimidas,
            "contagens": contagens_expostas,
            "residuos_ajustados_haberman": residuos_expostos,
        }

    if cruzamentos:
        chaves_cr = list(cruzamentos.keys())
        for c_cr, pb in zip(chaves_cr, ajuste_bh([cruzamentos[c]["p_value"] for c in chaves_cr])):
            cruzamentos[c_cr]["p_bh"] = round(pb, 5)
            cruzamentos[c_cr]["significativo"] = bool(pb < alpha_sig)

    # Filtra marcadores mantendo apenas variáveis cujo cruzamento global passou no FDR (p_bh < alpha_sig)
    marcadores_validados = {}
    for nome_c_str, lista_m in candidatos_marcadores.items():
        filtrados = [
            {k: v for k, v in m.items() if k != "_z_ordem"}
            for m in sorted(lista_m, key=lambda x: x["_z_ordem"], reverse=True)
            if cruzamentos.get(m["variavel"], {}).get("significativo", False)
        ]
        marcadores_validados[nome_c_str] = filtrados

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
                    continue
                var_origem, cat_nome = rotulo_completo.split("::", 1)
                pontos_acm.append({
                    "variavel": var_origem,
                    "categoria": cat_nome,
                    "tipo": "cluster" if var_origem == "Cluster_Percepcao" else "demografia",
                    "n_categoria": int(freq_cols[idx_c]),
                    "x": round(float(coords_col[idx_c, 0]), 4),
                    "y": round(float(coords_col[idx_c, 1]) if n_eixos > 1 else 0.0, 4),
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

    return cruzamentos, marcadores_validados, mapa_acm


# ==============================================================================
# ETAPA 5: ESTABILIDADE (BOOTSTRAP PAM + SUBAMOSTRAGEM CTREE) E HOMOLOGAÇÃO
# ==============================================================================

def bootstrap_jaccard_pam(D_gower, rotulos_orig, k, rng, n_boot=300):
    """Estabilidade bootstrap (Hennig, 2007 - clusterboot) indexando D_gower."""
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
                    melhor_j = max(melhor_j, len(set_orig & set_b) / float(uniao))
            jaccards_acum[c_orig].append(melhor_j)

    return {c: round(float(np.mean(vals)), 4) if vals else 0.0 for c, vals in jaccards_acum.items()}


def subamostragem_estabilidade_folhas_ctree(
    Y_mat,
    df_demo,
    folhas_orig,
    minbucket,
    alpha_sig,
    rng,
    n_sub=120,
    fracao=0.80,
):
    """
    Estabilidade estrutural das folhas da CTree via SUBAMOSTRAGEM SEM REPOSIÇÃO.
    Escalona minbucket proporcionalmente à fração na subamostra (mín. 5) para não inviabilizar
    matematicamente folhas legítimas próximas ao limite n_min_lgpd.

    v3.1.1: o Jaccard da folha contra a melhor folha da subamostra foi substituído por uma medida
    por pares, simétrica entre a folha e o restante da amostra. Em cada subamostra:
      - coesão   = proporção de pares de membros da folha que continuam na mesma folha;
      - separação = proporção de pares (membro da folha, não membro) que ficam em folhas diferentes.
    O escore da subamostra é min(coesão, separação), e a estabilidade é a média desses escores.
    Quando a subamostra não divide, a separação é 0 para TODAS as folhas, inclusive a grande
    (antes a folha "resto" ganhava Jaccard alto só por cobrir quase toda a amostra).
    Retorna {id_folha: {"estabilidade", "coesao_media", "separacao_media", "n_subamostras"}}.
    """
    n = len(df_demo)
    n_b_efetivo = min(n_sub, 120) if n <= 600 else 60
    minbucket_sub = max(5, int(math.floor(minbucket * fracao)))
    tam = max(2 * minbucket_sub, int(round(fracao * n)))

    membro_orig = {}
    for f in folhas_orig:
        m = np.zeros(n, dtype=bool)
        m[np.asarray(f["indices_internos"], dtype=int)] = True
        membro_orig[f["id_folha"]] = m

    escores = {id_f: [] for id_f in membro_orig}
    coesoes = {id_f: [] for id_f in membro_orig}
    separacoes = {id_f: [] for id_f in membro_orig}

    for _ in range(n_b_efetivo):
        amostra = rng.choice(n, size=min(n, tam), replace=False)
        Y_b = Y_mat[amostra]
        demo_b = df_demo.iloc[amostra].reset_index(drop=True)
        _, folhas_b, rot_b = construir_ctree_multivariada(
            Y_b, demo_b, minbucket=minbucket_sub, alpha_sig=alpha_sig, rng=rng, n_perm=199, max_profundidade=4
        )
        ids_b = {fb["id_folha"]: i for i, fb in enumerate(folhas_b)}
        cod_b = np.array([ids_b[r] for r in rot_b], dtype=int)
        n_folhas_b = len(folhas_b)

        for id_f, m_full in membro_orig.items():
            dentro = m_full[amostra]
            n_in = int(np.sum(dentro))
            n_out = int(len(amostra) - n_in)
            if n_in == 0 or n_out == 0:
                continue
            c_in = np.bincount(cod_b[dentro], minlength=n_folhas_b).astype(float)
            c_out = np.bincount(cod_b[~dentro], minlength=n_folhas_b).astype(float)

            pares_in = n_in * (n_in - 1) / 2.0
            coesao = float(np.sum(c_in * (c_in - 1) / 2.0) / pares_in) if pares_in > 0 else 1.0
            separacao = float(1.0 - np.sum(c_in * c_out) / float(n_in * n_out))

            coesoes[id_f].append(coesao)
            separacoes[id_f].append(separacao)
            escores[id_f].append(min(coesao, separacao))

    resultado = {}
    for id_f in membro_orig:
        vals = escores[id_f]
        resultado[id_f] = {
            "estabilidade": round(float(np.mean(vals)), 4) if vals else 0.0,
            "coesao_media": round(float(np.mean(coesoes[id_f])), 4) if coesoes[id_f] else 0.0,
            "separacao_media": round(float(np.mean(separacoes[id_f])), 4) if separacoes[id_f] else 0.0,
            "n_subamostras": int(len(vals)),
        }
    return resultado


def calcular_separacao_vizinho_clusters(escores_df, rotulos, k):
    """
    Para cada cluster c, mede o maior |Delta de Cliff| dimensional contra cada outro cluster
    e toma o MÍNIMO entre os rivais (separação em relação ao cluster vizinho mais próximo).
    Garante que clusters intermediários legítimos (k >= 3) não sejam penalizados pela média dos extremos,
    ao mesmo tempo em que reprova pares de clusters redundantes/indistintos.
    """
    if k <= 1:
        return {0: 0.0}
    separacoes = {}
    arr_dims = {dim: escores_df[dim].to_numpy(dtype=float) for dim in escores_df.columns}

    for cid in range(k):
        m_c = rotulos == cid
        dist_rivais = []
        for outro in range(k):
            if outro == cid:
                continue
            m_o = rotulos == outro
            max_d_par = 0.0
            for y_dim in arr_dims.values():
                d_val = abs(_delta_cliff_rapido(y_dim[m_c], y_dim[m_o]))
                if d_val > max_d_par:
                    max_d_par = d_val
            dist_rivais.append(max_d_par)
        separacoes[cid] = round(float(min(dist_rivais)) if dist_rivais else 0.0, 4)
    return separacoes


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
# ORQUESTRADORES: FASE 1 (DIAGNÓSTICO) E FASE 2 (AGRUPAMENTOS E HOMOLOGAÇÃO)
# ==============================================================================

def executar_fase1_diagnostico(payload_json):
    global ESTADO_SESSAO
    dados_entrada = json.loads(payload_json)
    registros = dados_entrada.get("dados") or []
    mapeamento = dados_entrada.get("mapeamento") or {}
    opcoes = parametrizar_opcoes(dados_entrada.get("opcoes") or {})

    rng = np.random.default_rng(int(opcoes["semente"]))
    emitir_progresso("Etapa 1/2: Validando escala, auditando ausências e preparando demografia...", 35)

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

    # 1. Codificação limpa (apenas notas válidas da escala ou NaN; sem clip para números fora da escala)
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

    # 3. Retenção de respondentes: penaliza APENAS brancos acidentais + erros fora da escala
    # (NUNCA expulsa estagiários/terceirizados por excesso legítimo de "Não se aplica"!)
    n_itens_total = len(cols_dim_todas)
    omissoes_nao_estruturais = mascaras_ausencia["branco"] | mascaras_ausencia["fora_escala"]
    taxa_branco_resp = omissoes_nao_estruturais.sum(axis=1) / float(n_itens_total)
    tem_minimo_respostas = df_notas_todas.notna().sum(axis=1) >= int(opcoes["min_respostas_validas_resp"])
    mascara_resp_validos = (taxa_branco_resp <= float(opcoes["corte_branco_resp"])) & tem_minimo_respostas

    df_notas_ret = df_notas_todas.loc[mascara_resp_validos].reset_index(drop=True)
    df_demo_ret = df_demo.loc[mascara_resp_validos].reset_index(drop=True)
    masks_ret = {
        k: m_df.loc[mascara_resp_validos].reset_index(drop=True)
        for k, m_df in mascaras_ausencia.items()
    }
    n_ret = len(df_notas_ret)

    emitir_progresso("Etapa 1/2: Auditando alcance do instrumento ('Não se aplica') com controle FDR...", 55)

    # 4. Auditoria item a item + associação de "Não se aplica" / "Não sei" com demografia (com FDR)
    auditoria_itens = {}
    candidatos_assoc_ausencia = []
    itens_acima_corte_na = []
    corte_fav = info_escala["corte_favoravel"]

    for dim, cols_b in mapa_dim_itens.items():
        for col in cols_b:
            arr_val = df_notas_ret[col].to_numpy(dtype=float)
            m_na = masks_ret["na_estrutural"][col].to_numpy(dtype=bool)
            m_ns = masks_ret["nao_sei"][col].to_numpy(dtype=bool)
            m_pn = masks_ret["prefiro_nao"][col].to_numpy(dtype=bool)
            m_br = masks_ret["branco"][col].to_numpy(dtype=bool)
            m_fo = masks_ret["fora_escala"][col].to_numpy(dtype=bool)
            m_tot_na = masks_ret["total_desconsiderado"][col].to_numpy(dtype=bool)
            m_val = ~m_tot_na

            tx_na = float(np.mean(m_na)) if n_ret > 0 else 0.0
            tx_ns = float(np.mean(m_ns)) if n_ret > 0 else 0.0
            tx_br = float(np.mean(m_br)) if n_ret > 0 else 0.0
            tx_fo = float(np.mean(m_fo)) if n_ret > 0 else 0.0
            tx_tot = float(np.mean(m_tot_na)) if n_ret > 0 else 0.0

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
                "n_desconsiderados_total": int(np.sum(m_tot_na)),
                "n_fora_da_escala": int(np.sum(m_fo)),
                "taxa_nao_se_aplica": round(tx_na, 4),
                "taxa_nao_sei": round(tx_ns, 4),
                "taxa_branco": round(tx_br, 4),
                "taxa_prefiro_nao": round(float(np.mean(m_pn)), 4) if n_ret > 0 else 0.0,
                "taxa_fora_escala": round(tx_fo, 4),
                "taxa_na_total": round(tx_tot, 4),
                "alerta_excesso_na": bool(tx_na > float(opcoes["corte_na_item"])),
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
                    taxas_por_cat = {}
                    for cat_nome, grp_idx in df_demo_ret.groupby(col_d).groups.items():
                        if len(grp_idx) >= int(opcoes["n_min_lgpd"]):
                            taxas_por_cat[str(cat_nome)] = round(float(np.mean(m_aus_info[list(grp_idx)])), 4)
                    candidatos_assoc_ausencia.append({
                        "item": col,
                        "dimensao": dim,
                        "variavel_demo": col_d,
                        "p_value": round(p_aus, 5),
                        "v_cramer": round(v_aus, 4),
                        "taxa_desconsiderada_por_grupo": taxas_por_cat,
                    })

    associacoes_ausencia = []
    if candidatos_assoc_ausencia:
        p_bh_aus = ajuste_bh([a["p_value"] for a in candidatos_assoc_ausencia])
        for a, pb in zip(candidatos_assoc_ausencia, p_bh_aus):
            a["p_bh"] = round(pb, 5)
            if pb < float(opcoes["alpha_sig"]):
                associacoes_ausencia.append(a)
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

    # Mantém 'registros_originais' (pré-filtro) para permitir relaxar cortes ou trocar escala na Fase 2
    ESTADO_SESSAO = {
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

    cats_abaixo_fusao = {
        c: info["categorias_abaixo_fusao"]
        for c, info in auditoria_demo.items()
        if info["categorias_abaixo_fusao"]
    }

    resumo_diagnostico = {
        "meta_fase1": {
            "n_bruto": len(df_bruto),
            "n_retido": n_ret,
            "n_excluidos_por_branco_ou_erro": int(len(df_bruto) - n_ret),
            "corte_branco_respondente": float(opcoes["corte_branco_resp"]),
            "n_dimensoes": len(mapa_dim_itens),
            "n_afirmativas": n_itens_total,
            "n_variaveis_demograficas": len(cols_demo),
        },
        "escala_detectada": info_escala,
        "auditoria_demografica": auditoria_demo,
        "auditoria_ausencias": {
            "itens_alerta_excesso_na": itens_acima_corte_na,
            "excluir_automaticamente_ativo": bool(opcoes["excluirItensAcimaCorteNA"]),
            "associacoes_significativas_na_demografia": associacoes_ausencia,
            "itens": auditoria_itens,
        },
        "psicometria_dimensoes": psicometria_dimensoes,
        "alertas_revisao_humana": {
            "requer_confirmacao_escala": info_escala["requer_confirmacao_usuario"],
            "numeros_fora_da_escala": info_escala["avisos_fora_da_escala"],
            "tokens_texto_nao_reconhecidos": info_escala["tokens_nao_reconhecidos"],
            "colunas_menos_10pct_validos": info_escala["colunas_menos_10pct_validos"],
            "possiveis_itens_nao_invertidos": todos_alertas_inversao,
            "itens_excesso_nao_se_aplica": itens_acima_corte_na,
            "categorias_demograficas_abaixo_fusao": cats_abaixo_fusao,
            "alertas_dif": alertas_dif,
            "requer_atencao": bool(
                info_escala["requer_confirmacao_usuario"]
                or info_escala["avisos_fora_da_escala"]
                or info_escala["tokens_nao_reconhecidos"]
                or info_escala["colunas_menos_10pct_validos"]
                or todos_alertas_inversao
                or itens_acima_corte_na
                or cats_abaixo_fusao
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
            for k in (
                "escalaConfig",
                "itensInvertidosExtras",
                "fusoesDemograficas",
                "corte_branco_resp",
                "min_respostas_validas_resp",
            )
        )
        op_mescladas = parametrizar_opcoes({**ESTADO_SESSAO["opcoes"], **novas_op})
        ESTADO_SESSAO["opcoes"] = op_mescladas
        if mudou_base:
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
    criterio_conc = str(opcoes["criterioConcordancia"])

    # Seleção de itens excluídos: decisão explícita do analista > flag de auto-exclusão > nenhum
    op_enviadas = entrada.get("opcoes") or {}
    if op_enviadas.get("itensExcluidos") is not None:
        itens_excluidos = set(op_enviadas["itensExcluidos"])
    elif opcoes.get("itensExcluidos") is not None:
        itens_excluidos = set(opcoes["itensExcluidos"])
    elif bool(opcoes.get("excluirItensAcimaCorteNA")):
        itens_excluidos = set(ESTADO_SESSAO["itens_acima_corte_na"])
    else:
        itens_excluidos = set()

    mapa_dim_ativos = {}
    for dim, cols in ESTADO_SESSAO["mapa_dim_itens"].items():
        ativos = [c for c in cols if c not in itens_excluidos]
        if ativos:
            mapa_dim_ativos[dim] = ativos

    if not mapa_dim_ativos:
        raise ValueError("Todas as afirmativas foram excluídas do agrupamento. Revise a lista de exclusão.")

    cols_ativas = [c for cols in mapa_dim_ativos.values() for c in cols]

    emitir_progresso("Etapa 2/5: Calculando escores Ridit e brutos sobre respostas válidas...", 40)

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

    emitir_progresso("Etapa 3/5: Testando existência de estrutura de grupos contra nuvem única...", 52)

    k_teto_teste = min(int(opcoes["k_max"]), max(int(opcoes["k_min"]), n_analise // max(n_min_lgpd, 5)))
    faixa_k_teste = list(range(int(opcoes["k_min"]), k_teto_teste + 1))

    hopkins_global, estrutura_nivel = avaliar_tendencia_e_estrutura_grupos(
        escores_ridit,
        faixa_k_teste,
        rng,
        alpha_sig=alpha_sig,
        centrar_linhas=False,
        n_sim_nulo=int(opcoes["n_sim_nulo"]),
    )

    # v3.1.2: o teste relativo não se aplica à amostra inteira (não há com quem comparar);
    # na concordância institucional usa-se o awg absoluto, só como descritivo.
    criterio_institucional = "awg_apenas" if criterio_conc == "relativa_permutacao" else criterio_conc
    concordancia_institucional = calcular_concordancia_intragrupo(
        df_notas, np.arange(n_analise), mapa_dim_ativos, info_escala, corte_awg, criterio_institucional
    )
    ref_concordancia = preparar_referencia_concordancia(df_notas, mapa_dim_ativos, info_escala)
    rng_concordancia = np.random.default_rng(int(opcoes["semente"]) + 7919)
    n_perm_conc = int(opcoes.get("n_perm_concordancia") or 499)

    def _concordancia_grupo(indices_grupo):
        conc = calcular_concordancia_intragrupo(
            df_notas, indices_grupo, mapa_dim_ativos, info_escala, corte_awg, criterio_conc
        )
        if criterio_conc == "relativa_permutacao":
            conc = anexar_concordancia_relativa(
                conc, ref_concordancia, indices_grupo, n_perm_conc, rng_concordancia, alpha_sig
            )
        return conc

    if opcoes["metodoMedia"] == "itens_dimensao":
        media_global_resp = df_notas.mean(axis=1)
    else:
        media_global_resp = escores_bruto_med.mean(axis=1)

    corte_fav = info_escala["corte_favoravel"]
    if opcoes["metodoPercentual"] == "proporcional":
        todos_vals = df_notas.to_numpy(dtype=float)
        todos_vals = todos_vals[~np.isnan(todos_vals)]
        pct_global = float(np.mean(todos_vals >= corte_fav) * 100.0) if len(todos_vals) > 0 else 0.0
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

        resumo_dimensoes_geral[dim] = {
            "n_validos": int(len(v_med)),
            "media": round(float(np.mean(v_med)), 4) if len(v_med) > 0 else None,
            "mediana": round(float(np.median(v_mdn)), 4) if len(v_mdn) > 0 else None,
            "iiq": round(float(q75 - q25), 4),
            "pomp": round(float(escores_pomp[dim].mean()), 2),
            "percentual_favoravel": round(pct_fav_d, 2),
            "concordancia_global": concordancia_institucional["por_dimensao"].get(dim),
            "psicometria": ESTADO_SESSAO["psicometria_dimensoes"].get(dim),
        }

    D_gower_nivel, pares_sem_intersecao = matriz_distancia_gower_ordinal(
        escores_ridit, retornar_contagem_sem_intersecao=True
    )
    coords_pcoa_nivel, _ = pcoa_gower(D_gower_nivel)
    Y_euc_nivel, soma_aut_pos, soma_aut_neg = coordenadas_euclidianas_completas(D_gower_nivel)

    emitir_progresso("Etapa 4A/5: Executando Via Supervisionada (PERMANOVA Freedman-Lane, CTree e Floresta CV)...", 66)

    univariada_demo = analise_univariada_demografia(
        escores_bruto_med, df_demo, alpha_sig, rng, n_min_lgpd
    )
    perm_individual, perm_interacoes = executar_permanova_completa(
        Y_euc_nivel, df_demo, int(opcoes["n_perm"]), rng, alpha_sig
    )

    Y_supervisionada = (
        escores_ridit.to_numpy(dtype=float)
        if not escores_ridit.isna().any().any()
        else coords_pcoa_nivel
    )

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
            "importancia_floresta_absoluta": floresta["importancia_absoluta"].get(col_d, 0.0),
            "floresta_interpretavel": floresta["interpretavel"],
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
    cruzamento_nivel, marcadores_nivel, mapa_acm_nivel = cruzar_clusters_demografia_e_acm(
        sol_pam_nivel["rotulos"], df_demo, rng, n_min_lgpd, alpha_sig
    )

    ridit_centrado = escores_ridit.sub(escores_ridit.mean(axis=1), axis=0)
    _, estrutura_formato = avaliar_tendencia_e_estrutura_grupos(
        escores_ridit,
        faixa_k_teste,
        rng,
        alpha_sig=alpha_sig,
        centrar_linhas=True,
        n_sim_nulo=max(49, int(opcoes["n_sim_nulo"]) // 2),
    )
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
    cruzamento_formato, marcadores_formato, _ = cruzar_clusters_demografia_e_acm(
        sol_pam_formato["rotulos"], df_demo, rng, n_min_lgpd, alpha_sig
    )

    emitir_progresso("Etapa 5/5: Triangulando vias, avaliando estabilidade e homologando grupos...", 90)

    icc_arvore = calcular_icc_particao(escores_bruto_med, rotulos_folha)
    icc_clusters_nivel = calcular_icc_particao(escores_bruto_med, sol_pam_nivel["rotulos"])
    icc_clusters_formato = calcular_icc_particao(escores_bruto_med, sol_pam_formato["rotulos"])
    for _icc in (icc_clusters_nivel, icc_clusters_formato):
        _icc["observacao"] = "Descritivo: nos clusters o ICC é elevado por construção e não atua como trava decisória."

    jaccard_clusters_nivel = bootstrap_jaccard_pam(
        D_gower_nivel, sol_pam_nivel["rotulos"], sol_pam_nivel["k_otimo"], rng, int(opcoes["n_boot"])
    )
    jaccard_clusters_formato = bootstrap_jaccard_pam(
        D_gower_formato, sol_pam_formato["rotulos"], sol_pam_formato["k_otimo"], rng, min(int(opcoes["n_boot"]), 200)
    )
    jaccard_folhas = (
        subamostragem_estabilidade_folhas_ctree(
            Y_supervisionada,
            df_demo,
            folhas_brutas,
            n_min_lgpd,
            alpha_sig,
            rng,
            n_sub=int(opcoes["n_sub_arvore"]),
            fracao=float(opcoes["fracao_subamostra"]),
        )
        if len(folhas_brutas) > 1
        else {folhas_brutas[0]["id_folha"]: {"estabilidade": 1.0, "coesao_media": 1.0, "separacao_media": None, "n_subamostras": 0}}
    )

    sep_vizinho_nivel = calcular_separacao_vizinho_clusters(
        escores_bruto_med, sol_pam_nivel["rotulos"], sol_pam_nivel["k_otimo"]
    )
    sep_vizinho_formato = calcular_separacao_vizinho_clusters(
        ridit_centrado, sol_pam_formato["rotulos"], sol_pam_formato["k_otimo"]
    )

    ari_vias = float(adjusted_rand_score(rotulos_folha, sol_pam_nivel["rotulos"])) if len(folhas_brutas) > 1 else 0.0
    nmi_vias = float(normalized_mutual_info_score(rotulos_folha, sol_pam_nivel["rotulos"])) if len(folhas_brutas) > 1 else 0.0

    tab_cruzada_df = pd.crosstab(
        pd.Series(rotulos_folha, name="Folha_Arvore"),
        pd.Series([f"C{c + 1}" for c in sol_pam_nivel["rotulos"]], name="Cluster_PAM"),
    )
    # Aplica supressão LGPD (1..n_min_lgpd-1 -> None) na tabela cruzada entre as vias
    tab_cruzada_vias = {}
    for col_c in tab_cruzada_df.columns:
        tab_cruzada_vias[str(col_c)] = {
            str(idx_f): (None if 0 < int(val) < n_min_lgpd else int(val))
            for idx_f, val in tab_cruzada_df[col_c].items()
        }

    corte_adm = info_escala["corte_adm_critico"]
    corte_delta = float(opcoes["corte_delta_cliff"])
    corte_jaccard = float(opcoes["corte_jaccard"])

    climas_homologados = []
    candidatos_rejeitados = []

    def _avaliar_checklist(
        conc_obj,
        perfil_obj,
        jaccard_val,
        n_grp,
        eh_cluster=False,
        estrutura_ok=True,
        delta_vizinho=None,
    ):
        awg_m = conc_obj["awg_medio"]
        adm_m = conc_obj["adm_medio"]
        rwg_m = conc_obj["rwg_j_medio"]

        if criterio_conc == "relativa_permutacao":
            c1_conc = bool((conc_obj.get("concordancia_relativa") or {}).get("concordancia_relativa_ok", False))
        elif criterio_conc == "awg_apenas":
            c1_conc = bool(awg_m is not None and awg_m >= corte_awg)
        elif criterio_conc == "awg_ou_rwg":
            c1_conc = bool((awg_m is not None and awg_m >= corte_awg) or (rwg_m is not None and rwg_m >= corte_awg))
        else:
            c1_conc = bool((awg_m is not None and awg_m >= corte_awg) or (adm_m is not None and adm_m <= corte_adm))

        c3_estab = bool(jaccard_val >= corte_jaccard)
        c4_lgpd = bool(n_grp >= n_min_lgpd)

        if eh_cluster:
            sep_ok = bool(delta_vizinho is not None and delta_vizinho >= corte_delta)
            c2_distincao = bool(estrutura_ok and sep_ok)
            aprovado = bool(c1_conc and c2_distincao and c3_estab and c4_lgpd)
            return {
                "aprovado_todas_travas": aprovado,
                "concordancia_interna_ok": c1_conc,
                "existencia_estrutura_global_ok": bool(estrutura_ok),
                "separacao_cluster_vizinho_ok": sep_ok,
                "tamanho_efeito_moderado_ok": c2_distincao,
                "estabilidade_reamostragem_ok": c3_estab,
                "anonimato_lgpd_ok": c4_lgpd,
            }

        c2_efeito = bool(perfil_obj["max_abs_delta_cliff"] >= corte_delta)
        aprovado = bool(c1_conc and c2_efeito and c3_estab and c4_lgpd)
        return {
            "aprovado_todas_travas": aprovado,
            "concordancia_interna_ok": c1_conc,
            "tamanho_efeito_moderado_ok": c2_efeito,
            "estabilidade_reamostragem_ok": c3_estab,
            "anonimato_lgpd_ok": c4_lgpd,
        }

    # Detalhamento das Folhas Supervisionadas (Via 4A)
    folhas_detalhadas = []
    arvore_dividiu = len(folhas_brutas) > 1
    max_prop_folha = float(opcoes.get("max_prop_folha_clima") or 0.50)

    # v3.1.2 (item 2): associação de cada folha com os clusters de nível, comparada com a base inteira.
    # Tabela 2 x k (na folha / fora dela x cluster), teste de associação já usado no worker,
    # BH entre as folhas e resíduo ajustado de Haberman na linha "na folha".
    # A folha é "Estrutural" só se estiver sobrerrepresentada em algum cluster (p_bh < alpha e z >= 1,96).
    rot_nivel = np.asarray(sol_pam_nivel["rotulos"])
    k_nivel = int(sol_pam_nivel["k_otimo"])
    assoc_folhas = {}
    if arvore_dividiu and k_nivel >= 2:
        for f in folhas_brutas:
            na_folha = np.zeros(n_analise, dtype=bool)
            na_folha[np.asarray(f["indices_internos"], dtype=int)] = True
            tab = np.array([
                [np.sum(na_folha & (rot_nivel == c)) for c in range(k_nivel)],
                [np.sum(~na_folha & (rot_nivel == c)) for c in range(k_nivel)],
            ], dtype=float)
            p_ass, v_ass, _ = teste_associacao_contingencia(tab, rng_concordancia)
            n_t = float(tab.sum())
            s_l = tab.sum(axis=1, keepdims=True)
            s_c = tab.sum(axis=0, keepdims=True)
            esp = (s_l @ s_c) / max(n_t, 1.0)
            den = np.sqrt(np.maximum(esp * ((1.0 - s_l / max(n_t, 1.0)) @ (1.0 - s_c / max(n_t, 1.0))), 1e-12))
            z = (tab - esp) / den
            c_max = int(np.argmax(z[0]))
            assoc_folhas[f["id_folha"]] = {
                "p_value": float(p_ass),
                "v_cramer": float(v_ass),
                "cluster": c_max,
                "z": float(z[0, c_max]),
                "contagem": int(tab[0, c_max]),
            }
        ids_assoc = list(assoc_folhas.keys())
        for id_a, pb in zip(ids_assoc, ajuste_bh([assoc_folhas[i]["p_value"] for i in ids_assoc])):
            assoc_folhas[id_a]["p_bh"] = float(pb)

    for f in folhas_brutas:
        idx_f = np.array(f["indices_internos"], dtype=int)
        conc_f = _concordancia_grupo(idx_f)
        perfil_f = perfilar_grupo_escala_original(
            idx_f, df_notas, escores_bruto_med, escores_bruto_mdn, escores_pomp, mapa_dim_ativos, info_escala, rng
        )
        estab_f = jaccard_folhas.get(f["id_folha"]) or {"estabilidade": 0.0}
        jac_f = estab_f["estabilidade"]
        chk_f = _avaliar_checklist(conc_f, perfil_f, jac_f, f["n"], eh_cluster=False)

        clusters_na_folha = sol_pam_nivel["rotulos"][idx_f]
        vals_c, cnts_c = np.unique(clusters_na_folha, return_counts=True)
        concentracao_max = float(np.max(cnts_c) / len(idx_f)) if len(cnts_c) > 0 else 0.0
        cluster_dominante = f"C{int(vals_c[np.argmax(cnts_c)]) + 1}" if len(cnts_c) > 0 else None

        # v3.1.2 (item 2): sobrerrepresentação em cluster, contra a proporção da base inteira
        ass_f = assoc_folhas.get(f["id_folha"])
        sobrerrepresentada = bool(
            ass_f is not None and ass_f.get("p_bh", 1.0) < alpha_sig and ass_f["z"] >= 1.96
        )
        # "Interseccional" só quando a regra combina duas ou mais variáveis diferentes
        variaveis_regra = sorted({str(r).split(" ∈ [", 1)[0] for r in (f.get("regras_lista") or [])})
        interseccional = len(variaveis_regra) >= 2
        sufixo_inter = " Interseccional" if interseccional else ""

        # v3.1.2 (item 3): folha com mais de max_prop_folha_clima da amostra = grupo de referência
        prop_amostra_f = f["n"] / float(max(n_analise, 1))
        grupo_referencia = bool(arvore_dividiu and prop_amostra_f > max_prop_folha)
        chk_f["grupo_referencia_maioria"] = grupo_referencia
        if grupo_referencia:
            chk_f["aprovado_todas_travas_antes_regra_referencia"] = chk_f["aprovado_todas_travas"]
            chk_f["aprovado_todas_travas"] = False

        if not arvore_dividiu:
            tipologia_f = "População Geral (Nenhuma interseção demográfica significativa)"
        elif grupo_referencia:
            tipologia_f = "Grupo de Referência (Maioria da Amostra)"
        elif chk_f["aprovado_todas_travas"] and sobrerrepresentada:
            tipologia_f = "Clima de Grupo Estrutural" + sufixo_inter
        elif chk_f["aprovado_todas_travas"]:
            tipologia_f = "Clima de Grupo Demográfico Homogêneo" + sufixo_inter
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
            "associacao_clusters_nivel": (
                {
                    "cluster_sobrerrepresentado": f"C{ass_f['cluster'] + 1}" if sobrerrepresentada else None,
                    "z_haberman_max": round(ass_f["z"], 3) if ass_f["contagem"] >= n_min_lgpd else None,
                    "faixa_z": ("z >= 2.58" if ass_f["z"] >= 2.58 else ("z >= 1.96" if ass_f["z"] >= 1.96 else "z < 1.96")),
                    "p_value": round(ass_f["p_value"], 5),
                    "p_bh": round(ass_f.get("p_bh", 1.0), 5),
                    "v_cramer": round(ass_f["v_cramer"], 4),
                    "sobrerrepresentada": sobrerrepresentada,
                }
                if ass_f is not None
                else None
            ),
            "variaveis_regra": variaveis_regra,
            "regra_interseccional": interseccional,
            "concordancia": conc_f,
            "jaccard_reamostragem": jac_f,
            "estabilidade_reamostragem_detalhe": {
                "metodo": "min(coesao, separacao) por pares em subamostras sem reposicao",
                **estab_f,
            },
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

    # Detalhamento dos Clusters Não Supervisionados (Via 4B)
    def _detalhar_clusters(sol_pam, marcadores_map, jaccards_map, sep_viz_map, rotulo_tipo, estrutura_ok):
        lista_c = []
        k_c = sol_pam["k_otimo"]
        rot_c = sol_pam["rotulos"]
        sil_ind = sol_pam["silhueta_individual"]

        for cid in range(k_c):
            idx_c = np.where(rot_c == cid)[0]
            nome_c = f"C{cid + 1}"
            conc_c = _concordancia_grupo(idx_c)
            perfil_c = perfilar_grupo_escala_original(
                idx_c, df_notas, escores_bruto_med, escores_bruto_mdn, escores_pomp, mapa_dim_ativos, info_escala, rng
            )
            jac_c = jaccards_map.get(cid, 0.0)
            delta_viz = sep_viz_map.get(cid, 0.0)
            perfil_c["delta_cliff_vs_cluster_mais_proximo"] = delta_viz

            chk_c = _avaliar_checklist(
                conc_c,
                perfil_c,
                jac_c,
                len(idx_c),
                eh_cluster=True,
                estrutura_ok=estrutura_ok,
                delta_vizinho=delta_viz,
            )
            marcadores_demo = marcadores_map.get(nome_c, [])

            if chk_c["aprovado_todas_travas"]:
                if marcadores_demo:
                    tipologia_c = "Clima de Grupo com Base Identitária/Funcional/Espacial"
                else:
                    tipologia_c = "Ilha de Percepção Transversal (Oculta às Variáveis Demográficas)"
            elif not estrutura_ok:
                tipologia_c = "Partição Exploratória (Sem Estrutura Multimodal Significativa)"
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
                "jaccard_reamostragem": jac_c,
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
        sol_pam_nivel,
        marcadores_nivel,
        jaccard_clusters_nivel,
        sep_vizinho_nivel,
        "Nivel",
        estrutura_nivel["grupos_detectados"],
    )
    clusters_formato_det = _detalhar_clusters(
        sol_pam_formato,
        marcadores_formato,
        jaccard_clusters_formato,
        sep_vizinho_formato,
        "Formato",
        estrutura_formato["grupos_detectados"],
    )

    # Exportação opcional de microdados (protegida por flag LGPD e supressão de categorias < n_min_lgpd)
    microdados_export = []
    if bool(opcoes.get("exportarMicrodados")):
        cont_folhas = pd.Series(rotulos_folha).value_counts().to_dict()
        cont_cn = pd.Series(sol_pam_nivel["rotulos"]).value_counts().to_dict()
        cont_cf = pd.Series(sol_pam_formato["rotulos"]).value_counts().to_dict()

        df_export = pd.DataFrame(index=df_demo.index)
        for col_d in df_demo.columns:
            cnt_d = df_demo[col_d].value_counts().to_dict()
            df_export[col_d] = [
                v if cnt_d.get(v, 0) >= n_min_lgpd else "Suprimido_LGPD"
                for v in df_demo[col_d].tolist()
            ]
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
        microdados_export = df_export.to_dict(orient="records")

    resultado_final = {
        "meta": {
            "versao_motor": "3.1.2-consolidado",
            "n_bruto": ESTADO_SESSAO["n_bruto"],
            "n_valido_analise": n_analise,
            "escala": info_escala,
            "tratamento_ausencias": "desconsideracao_direta_sem_imputacao; filtro_respondente_apenas_por_branco_e_erro",
            "gower_pares_sem_dimensao_em_comum": pares_sem_intersecao,
            "gower_autovalores": {
                "soma_positivos": round(soma_aut_pos, 4),
                "soma_negativos": round(soma_aut_neg, 4),
            },
            "itens_excluidos_agrupamento": sorted(list(itens_excluidos)),
            "microdados_incluidos": bool(opcoes.get("exportarMicrodados")),
            "opcoes_calculo": opcoes,
        },
        "clima_geral": {
            "indice_global": {
                "media": round(float(media_global_resp.mean()), 4),
                "mediana": round(float(media_global_resp.median()), 4),
                "iiq": round(float(media_global_resp.quantile(0.75) - media_global_resp.quantile(0.25)), 4),
                "percentual": round(pct_global, 2),
                "hopkins": hopkins_global,
                "teste_existencia_grupos_nivel": estrutura_nivel,
                "concordancia_institucional": {
                    "criterio": criterio_institucional,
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
            "floresta": floresta,
            "ranking_importancia_floresta": imp_floresta,
            "icc_particao": icc_arvore,
            "arvore_estrutura": arvore_json,
            "folhas_grupos": folhas_detalhadas,
        },
        "via_nao_supervisionada_4b": {
            "nivel": {
                "k_otimo": sol_pam_nivel["k_otimo"],
                "k_sugerido_hierarquico": sol_pam_nivel["k_sugerido_hierarquico"],
                "k_sugerido_gap_1se": sol_pam_nivel["k_sugerido_gap_1se"],
                "nenhum_k_respeita_minimo_lgpd": sol_pam_nivel["nenhum_k_respeita_minimo_lgpd"],
                "teste_existencia_grupos": estrutura_nivel,
                "silhueta_media": sol_pam_nivel["silhueta_media"],
                "ari_vs_mistura_gaussiana_pcoa": sol_pam_nivel["ari_vs_mistura_gaussiana_pcoa"],
                "curva_selecao_k": sol_pam_nivel["curva_selecao_k"],
                "icc_particao": icc_clusters_nivel,
                "clusters": clusters_nivel_det,
                "cruzamento_demografico": cruzamento_nivel,
                "mapa_acm": mapa_acm_nivel,
            },
            "formato_centrado": {
                "k_otimo": sol_pam_formato["k_otimo"],
                "k_sugerido_hierarquico": sol_pam_formato["k_sugerido_hierarquico"],
                "k_sugerido_gap_1se": sol_pam_formato["k_sugerido_gap_1se"],
                "nenhum_k_respeita_minimo_lgpd": sol_pam_formato["nenhum_k_respeita_minimo_lgpd"],
                "teste_existencia_grupos": estrutura_formato,
                "silhueta_media": sol_pam_formato["silhueta_media"],
                "ari_vs_mistura_gaussiana_pcoa": sol_pam_formato["ari_vs_mistura_gaussiana_pcoa"],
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
                "criterio_concordancia": criterio_conc,
                "awg_min": corte_awg,
                "adm_max_escala": round(corte_adm, 4),
                "delta_cliff_min": corte_delta,
                "clusters_exigem_teste_nulo_e_separacao_vizinho": True,
                "jaccard_reamostragem_min": corte_jaccard,
                "n_min_lgpd": n_min_lgpd,
            },
            "total_climas_homologados": len(climas_homologados),
            "climas_de_grupo_homologados": climas_homologados,
            "grupos_candidatos_rejeitados": candidatos_rejeitados,
        },
        "dados_com_clusters": microdados_export,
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