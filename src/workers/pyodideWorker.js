import { loadPyodide } from "https://cdn.jsdelivr.net/pyodide/v0.27.2/full/pyodide.mjs";

const PYODIDE_INDEX_URL = "https://cdn.jsdelivr.net/pyodide/v0.27.2/full/";
const PACOTES_CIENTIFICOS = ["numpy", "scipy", "pandas", "scikit-learn"];

let motorPyodide = null;
let promessaInicializacao = null;

/**
 * MOTOR ESTATÍSTICO (v4.2.2)
 * Indica INDÍCIOS de microclima (forte, moderado ou fraco), sem cravar diagnóstico.
 * Só grupos demográficos podem receber indício de microclima; clusters são apenas
 * "perfis de percepção" para exploração.
 * Focado em 4 técnicas  + Painel de Ressalvas para gestão pública:
 *   1. Escores brutos na escala original + Alfa de Cronbach e Spearman (validação)
 *   2. Kruskal-Wallis + Delta de Cliff + Árvore de Decisão por Permutação (Via Demográfica)
 *   3. Distância de Gower + Agrupamento PAM / CLARA guiado por Silhueta (Via de Percepção)
 *   4. Consenso pelo Desvio Médio (AD_M) + Diagnóstico com Ressalvas Explícitas
 *
 * Novidades da v4.2.0 (alinhamento ao capítulo 3 da dissertação):
 *   - fator só é avaliado em um grupo com pelo menos 10 pessoas com nota válida;
 *   - cada par de categorias tem o próprio valor-p (ajustado por Benjamini-Hochberg);
 *   - (v4.2.1) um par só é significativo se o teste geral e o teste do par tiverem p ajustado < 0,05;
 *   - (v4.2.2) origem das ausências de cada afirmativa com os textos exatos da planilha;
 *   - faixas de leitura da silhueta em quatro níveis;
 *   - sigilo também contra dedução por subtração;
 *   - escolha dos fatores de cada rodada e exportação completa dos resultados.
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
from scipy import stats
from scipy.optimize import linprog
from sklearn.metrics import (
    silhouette_samples,
    silhouette_score,
)

warnings.filterwarnings("ignore")

ESTADO_SESSAO = {}

# Expressões regulares para leitura flexível de planilhas (números puros ou com texto)
REGEX_NUMERO_PURO = re.compile(r"^[+-]?\d+(?:[.,]\d+)?$")

# Respostas fora da escala que devem ser registradas na auditoria e virar vazio (NaN)
PADROES_DESCONSIDERADOS = [
    (
        re.compile(r"^(?:[+-]?\d+\s*[-–—.:),/]?\s*)?(nao se aplica|n\s*/\s*a|nsa|nao aplicavel|sem aplicacao)$"),
        "NA_ESTRUTURAL",
    ),
    (
        re.compile(r"^(?:[+-]?\d+\s*[-–—.:),/]?\s*)?(nao sei|ns|ns\s*/\s*nr|sem opiniao|nao conheco|desconheco|nao tenho opiniao|nao sei avaliar)$"),
        "NAO_SEI",
    ),
    (
        re.compile(r"^(?:[+-]?\d+\s*[-–—.:),/]?\s*)?(prefiro nao responder|prefiro nao informar|prefiro nao opinar|recusa)$"),
        "PREFIRO_NAO_RESP",
    ),
]



# ==============================================================================
# FUNÇÕES UTILITÁRIAS BÁSICAS
# ==============================================================================

def emitir_progresso(mensagem, progresso):
    try:
        reportar_progresso_js(str(mensagem), int(progresso))
    except Exception:
        pass


def sanitizar_json(obj):
    """Garante que nenhum NaN ou Inf do Python quebre o JSON enviado ao React."""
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
        return round(val, 4)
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
    """Remove acentos e pontuação de frases para reconhecer textos como 'Não se aplica.'."""
    s = normalizar_texto(val)
    if not s:
        return ""
    s = re.sub(r"[.,;:!?]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def ajuste_fdr_bh(p_vals):
    """
    Ajuste de Benjamini-Hochberg para múltiplos testes: evita que dezenas de cruzamentos
    simultâneos apontem diferenças significativas por puro sorteio.
    """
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


def parametrizar_opcoes(opcoes_raw):
    padrao = {
        "metodoMedia": "respondente",         # 'respondente' (peso igual por dimensão) | 'itens_dimensao'
        "metodoPercentual": "pomp",           # 'pomp' (0 a 100%) | 'proporcional' (% respostas favoráveis)
        "corte_na_item": 0.20,                # Alerta quando um item tem mais de 20% de NA (qualquer tipo)
        "min_itens_dim": 0.50,                # Exige ao menos metade da dimensão respondida para gerar nota
        "corte_na_resp": 0.50,                # Exclui questionários com mais de 50% de NA (qualquer tipo)
        "min_respostas_validas_resp": 2,
        "n_min_fusao_demo": 5,                # Alerta para categorias demográficas muito raras (< 5)
        "n_min_lgpd": 10,                     # Regra ética/LGPD: nenhum grupo ou célula exposta com < 10 pessoas
        "n_min_fator": 10,                    # Mínimo de pessoas com nota válida para avaliar um fator em um grupo
        "alpha_sig": 0.05,                    # Nível de significância estatística (5%)
        "corte_delta_cliff": 0.33,            # Limiar de efeito moderado do Delta de Cliff
        "k_min": 2,
        "k_max": 5,                           # Testa de 2 a 5 clusters de percepção (fácil leitura gerencial)
        "n_perm": 1999,                       # Sorteios do teste de parada da Árvore de Decisão
        "semente": 2026,
        "corte_silhueta": 0.25,               # Até este valor: sem estrutura substancial (ver classificar_silhueta)
        "escalaConfig": None,
        "itensExcluidos": None,
        "dimensoesSelecionadas": None,        # Fatores usados na rodada (lista de nomes); None = todos
        "motivoSelecaoDimensoes": None,       # Texto livre do pesquisador, só para registro no relatório
        "itensInvertidosExtras": [],
        "fusoesDemograficas": {},
        "kForcadoNivel": None,
    }
    if isinstance(opcoes_raw, dict):
        for k, v in opcoes_raw.items():
            if v is not None or k == "itensExcluidos":
                if k == "itensExcluidos" and v is None:
                    continue
                padrao[k] = v
    return padrao


def classificar_silhueta(valor):
    """
    Faixas de leitura da silhueta média (Kaufman e Rousseeuw, 1990, p. 88):
      0,71 a 1,00: estrutura forte | 0,51 a 0,70: razoável
      0,26 a 0,50: fraca, pode ser artificial | até 0,25: sem estrutura substancial
    O valor é arredondado para duas casas antes da comparação, como nas faixas.
    """
    if valor is None or not math.isfinite(float(valor)):
        return {"faixa": "nao_calculada", "rotulo": "Não calculada", "intervalo": None}
    v = math.floor(float(valor) * 100.0 + 0.5 + 1e-9) / 100.0
    if v >= 0.71:
        return {"faixa": "forte", "rotulo": "Estrutura forte", "intervalo": "0,71 a 1,00"}
    if v >= 0.51:
        return {"faixa": "razoavel", "rotulo": "Estrutura razoável", "intervalo": "0,51 a 0,70"}
    if v >= 0.26:
        return {"faixa": "fraca", "rotulo": "Estrutura fraca, pode ser artificial", "intervalo": "0,26 a 0,50"}
    return {"faixa": "sem_estrutura", "rotulo": "Sem estrutura substancial", "intervalo": "até 0,25"}


# ==============================================================================
# SIGILO: PROTEÇÃO CONTRA DEDUÇÃO POR SUBTRAÇÃO
# ==============================================================================

def ocultar_contagens(contagens, n_min):
    """
    Lista de contagens cujo total é conhecido. Oculta (None) as contagens de 1 a n_min-1 e,
    quando o que ficou oculto ainda puder ser obtido por subtração do total, oculta também a
    menor contagem visível.
    """
    ocultas = {k for k, v in contagens.items() if 0 < v < n_min}
    while ocultas and (len(ocultas) == 1 or sum(contagens[k] for k in ocultas) < n_min):
        visiveis = [k for k, v in contagens.items() if k not in ocultas and v > 0]
        if not visiveis:
            break
        ocultas.add(min(visiveis, key=lambda k: (contagens[k], str(k))))
    return {k: (None if k in ocultas else int(v)) for k, v in contagens.items()}


def _limites_dedutiveis(tab, oculta, i, j):
    """
    Menor e maior valor que um leitor atribuiria à célula oculta (i, j), conhecendo as
    células visíveis e os totais de linha e de coluna.
    """
    cels = [(int(a), int(b)) for a, b in np.argwhere(oculta)]
    n_l, n_c = tab.shape
    A = np.zeros((n_l + n_c, len(cels)), dtype=float)
    for v, (a, b) in enumerate(cels):
        A[a, v] = 1.0
        A[n_l + b, v] = 1.0
    escondido = np.where(oculta, tab, 0.0)
    b_eq = np.concatenate([escondido.sum(axis=1), escondido.sum(axis=0)])
    c = np.zeros(len(cels))
    c[cels.index((i, j))] = 1.0
    r_min = linprog(c, A_eq=A, b_eq=b_eq, bounds=(0, None), method="highs")
    r_max = linprog(-c, A_eq=A, b_eq=b_eq, bounds=(0, None), method="highs")
    if r_min.status != 0 or r_max.status != 0:
        return float(tab[i, j]), float(tab[i, j])
    return float(r_min.fun), float(-r_max.fun)


def ocultar_tabela_cruzada(tab, n_min, forcar=None):
    """
    Define as células ocultas de uma tabela cruzada cujos totais de linha e coluna são
    conhecidos. Primeiro oculta as células de 1 a n_min-1 pessoas. Depois oculta células
    adicionais até que nenhuma das primeiras possa ser deduzida por subtração: com o que
    ficou visível, o leitor não consegue nem obter o valor nem concluir que ele é menor que n_min.
    """
    tab = np.asarray(tab, dtype=float)
    oculta = (tab > 0) & (tab < n_min)
    if forcar is not None:
        oculta = oculta | forcar
    if not oculta.any():
        return oculta

    n_l, n_c = tab.shape
    tot_l, tot_c = tab.sum(axis=1), tab.sum(axis=0)
    a_proteger = [(int(a), int(b)) for a, b in np.argwhere(oculta & (tab > 0))]
    a_proteger.sort(key=lambda ab: tab[ab])

    for i, j in a_proteger:
        # Em linhas ou colunas que já somam menos de n_min, o máximo possível é o próprio total;
        # nesse caso exige-se também que o valor zero continue possível.
        alvo = min(float(n_min), tot_l[i], tot_c[j])
        exige_zero = alvo < n_min
        while True:
            v_min, v_max = _limites_dedutiveis(tab, oculta, i, j)
            if v_max >= alvo - 1e-6 and (not exige_zero or v_min <= 1e-6):
                break
            if oculta.all():
                break
            # Ocultar os quatro cantos de um retângulo permite deslocar pessoas entre eles
            # sem alterar nenhum total: é o que impede a dedução.
            melhor = None
            for i2 in range(n_l):
                for j2 in range(n_c):
                    if i2 == i or j2 == j:
                        continue
                    novas = [p for p in ((i, j2), (i2, j), (i2, j2)) if not oculta[p]]
                    if not novas:
                        continue
                    sobe = min(tab[i, j2], tab[i2, j])
                    desce = min(tab[i, j], tab[i2, j2])
                    resolve = (tab[i, j] + sobe >= alvo) and (not exige_zero or desce >= tab[i, j])
                    custo = sum(tab[p] for p in novas)
                    ganho = sobe + (desce if exige_zero else 0.0)
                    chave = (0, custo, len(novas)) if resolve else (1, -ganho, custo)
                    if melhor is None or chave < melhor[0]:
                        melhor = (chave, novas)
            if melhor is None:
                visiveis = np.argwhere(~oculta)
                a, b = min(visiveis, key=lambda p: tab[p[0], p[1]])
                oculta[a, b] = True
            else:
                for p in melhor[1]:
                    oculta[p] = True
    return oculta


def montar_exclusoes_por_categoria(df_demo_todas, excl_mask, cols_demo, n_min):
    """
    Exclusões por categoria demográfica, com sigilo:
      - menos de n_min excluídos no total: nenhuma tabela é gerada, porque o cruzamento das
        variáveis revelaria o perfil de quem foi excluído;
      - n_min ou mais: a tabela de uma variável só aparece inteira. Se qualquer categoria
        tiver de 1 a n_min-1 excluídos ou retidos, a variável toda é omitida.
    """
    n_exc_total = int(np.sum(excl_mask))
    sigilo = {
        "n_excluidos_total": n_exc_total,
        "tabela_oculta": False,
        "variaveis_ocultas": [],
        "motivo": None,
    }
    if n_exc_total == 0:
        sigilo["motivo"] = "Nenhum questionário foi excluído."
        return {}, sigilo
    if n_exc_total < n_min:
        sigilo["tabela_oculta"] = True
        sigilo["variaveis_ocultas"] = list(cols_demo)
        sigilo["motivo"] = (
            f"Tabela omitida por sigilo: com menos de {n_min} questionários excluídos, "
            "ela revelaria o perfil de quem foi excluído."
        )
        return {}, sigilo

    tabelas = {}
    for col_d in cols_demo:
        serie = df_demo_todas[col_d].to_numpy()
        info_col, segura = {}, True
        for cat, n_tot in df_demo_todas[col_d].value_counts().items():
            n_exc = int(np.sum(excl_mask & (serie == cat)))
            n_ret = int(n_tot) - n_exc
            if 0 < n_exc < n_min or 0 < n_ret < n_min:
                segura = False
                break
            info_col[str(cat)] = {
                "n_total": int(n_tot),
                "n_excluidos": n_exc,
                "taxa_exclusao": round(n_exc / float(n_tot), 4),
                "menos_de_minimo": False,
            }
        if segura:
            tabelas[col_d] = info_col
        else:
            sigilo["variaveis_ocultas"].append(col_d)
    if sigilo["variaveis_ocultas"]:
        sigilo["tabela_oculta"] = not tabelas
        sigilo["motivo"] = (
            f"Variáveis omitidas por sigilo (alguma categoria com menos de {n_min} pessoas "
            "excluídas ou mantidas)."
        )
    return tabelas, sigilo


# ==============================================================================
# TÉCNICA 1: PREPARAÇÃO DOS DADOS, ESCORES BRUTOS E CONSISTÊNCIA (ALFA + SPEARMAN)
# ==============================================================================

def _resolver_escala(escala_cfg, contagens_num):
    """Identifica os números válidos da escala (ex.: 1 a 5 ou 1 a 6)."""
    escala_cfg = escala_cfg or {}
    opcoes_exp = escala_cfg.get("opcoes")
    min_exp, max_exp = escala_cfg.get("min"), escala_cfg.get("max")

    if isinstance(opcoes_exp, (list, tuple)) and len(opcoes_exp) >= 2:
        vals = sorted({float(str(v).replace(",", ".")) for v in opcoes_exp})
        return vals, "definida_usuario"

    if min_exp is not None and max_exp is not None:
        s_min, s_max = int(round(float(min_exp))), int(round(float(max_exp)))
        return [float(v) for v in range(s_min, s_max + 1)], "definida_usuario"

    # Escala obrigatória: sem ela, o motor não tenta adivinhar (uma planilha com erros
    # levaria a uma escala errada). A página Categorização exige a escala antes de salvar.
    raise ValueError(
        "A escala do questionário não foi informada. Defina a escala (valor mínimo e máximo) "
        "na página Categorização antes de processar."
    )


def classificar_celula(val, mapa_custom_norm):
    if val is None or isinstance(val, bool):
        return ("DESCONSIDERADO", "BRANCO", "")
    if isinstance(val, (int, float, np.integer, np.floating)):
        v = float(val)
        return ("DESCONSIDERADO", "BRANCO", "") if math.isnan(v) else ("NUMERICO", v, str(val))

    s_orig = str(val).strip()
    s_norm = normalizar_rotulo_resposta(s_orig)
    if not s_norm:
        return ("DESCONSIDERADO", "BRANCO", "")

    if mapa_custom_norm and s_norm in mapa_custom_norm:
        alvo = mapa_custom_norm[s_norm]
        if alvo is None or alvo in ("NA_ESTRUTURAL", "NA", "DESCONSIDERAR", "IGNORAR"):
            return ("DESCONSIDERADO", "NA_ESTRUTURAL", s_orig)
        if alvo == "NAO_SEI":
            return ("DESCONSIDERADO", "NAO_SEI", s_orig)
        if alvo == "PREFIRO_NAO_RESP":
            return ("DESCONSIDERADO", "PREFIRO_NAO_RESP", s_orig)
        return ("MAPEADO", float(alvo), s_orig)

    for regex_aus, subtipo in PADROES_DESCONSIDERADOS:
        if regex_aus.match(s_norm):
            return ("DESCONSIDERADO", subtipo, s_orig)

    if REGEX_NUMERO_PURO.match(s_orig):
        return ("NUMERICO", float(s_orig.replace(",", ".")), s_orig)

    # Qualquer outro texto (inclusive "5 - Concordo" ou "Concordo plenamente") vira NA.
    # Textos só viram nota pela tabela de associação feita na página Categorização.
    return ("TEXTO_NAO_RECONHECIDO", s_norm, s_orig)


def listar_origens_ausencia(valores, fora_escala, n_base, n_min_texto):
    """
    Origem das ausências de uma afirmativa, só para o relatório: repete os textos como estão na
    planilha, do mais ao menos frequente, sem relacioná-los a termos previstos.
    Recebe apenas as células sem nota. Textos iguais são somados sem diferenciar maiúsculas e
    espaços extras. Textos com menos de n_min_texto pessoas vão juntos, sem o conteúdo, para
    "outros_textos": uma resposta escrita livremente pode identificar alguém.
    """
    n_branco, n_fora, textos = 0, 0, {}
    for val, fora in zip(valores, fora_escala):
        if fora:
            n_fora += 1
        elif not normalizar_texto(val):
            n_branco += 1
        else:
            texto = re.sub(r"\s+", " ", str(val)).strip()
            grafias = textos.setdefault(texto.casefold(), {})
            grafias[texto] = grafias.get(texto, 0) + 1

    origens, n_outros = [], 0
    for grafias in textos.values():
        n = sum(grafias.values())
        if n >= n_min_texto:
            origens.append({"tipo": "texto", "texto": max(grafias, key=grafias.get), "n": n})
        else:
            n_outros += n
    origens.sort(key=lambda o: (-o["n"], o["texto"]))
    for tipo, n in (("outros_textos", n_outros), ("branco", n_branco), ("fora_escala", n_fora)):
        if n > 0:
            origens.append({"tipo": tipo, "texto": None, "n": n})
    for o in origens:
        o["taxa"] = round(o["n"] / float(n_base), 4)
    return origens


def ler_respostas_escala(df_bruto, cols_dim, itens_invertidos, escala_cfg=None):
    """
    Converte respostas válidas em números da escala e transforma qualquer resposta
    não aplicável, 'não sei', texto desconhecido ou branco diretamente em vazio (NaN).
    """
    escala_cfg = escala_cfg or {}
    # A tabela de associação da Categorização só vale com a chave "só números puros" desligada
    apenas_num = bool(escala_cfg.get("apenasNumerosPuros", False))
    mapa_custom = {} if apenas_num else {
        normalizar_rotulo_resposta(k): v for k, v in (escala_cfg.get("mapaTextual") or {}).items()
    }

    tokens_col, contagens_num, nao_reconhecidos, mapa_aplicado = {}, {}, {}, {}
    for col in cols_dim:
        lista = []
        for v in df_bruto[col].tolist():
            tp, vl, orig = classificar_celula(v, mapa_custom)
            if tp == "MAPEADO":
                mapa_aplicado[orig] = vl
                tp = "NUMERICO"
            lista.append((tp, vl, orig))
            if tp == "NUMERICO":
                contagens_num[vl] = contagens_num.get(vl, 0) + 1
            elif tp == "TEXTO_NAO_RECONHECIDO":
                nao_reconhecidos[vl] = nao_reconhecidos.get(vl, 0) + 1
        tokens_col[col] = lista

    opcoes_escala, modo_escala = _resolver_escala(escala_cfg, contagens_num)
    opcoes_set = set(opcoes_escala)
    s_min, s_max = opcoes_escala[0], opcoes_escala[-1]
    n_cat = len(opcoes_escala)

    df_notas = pd.DataFrame(index=df_bruto.index, columns=cols_dim, dtype=float)
    m_fora = pd.DataFrame(False, index=df_bruto.index, columns=cols_dim, dtype=bool)
    avisos_fora = {}

    for col in cols_dim:
        inv = col in itens_invertidos
        vals, c_fo = [], []
        fora_vistos = set()

        for tp, vl, orig in tokens_col[col]:
            if tp == "DESCONSIDERADO":
                vals.append(np.nan)
                c_fo.append(False)
            elif tp == "NUMERICO":
                if vl in opcoes_set:
                    vals.append((s_max + s_min) - vl if inv else vl)
                    c_fo.append(False)
                else:
                    vals.append(np.nan)
                    c_fo.append(True)
                    fora_vistos.add(str(orig))
            else:
                # Texto não reconhecido vira vazio (NaN)
                vals.append(np.nan)
                c_fo.append(False)

        df_notas[col] = vals
        m_fora[col] = c_fo
        if sum(c_fo) > 0:
            avisos_fora[col] = {"quantidade": int(sum(c_fo)), "valores": sorted(fora_vistos)[:15]}

    if int(df_notas.notna().sum().sum()) == 0:
        raise ValueError("Nenhuma resposta válida foi encontrada dentro dos limites da escala.")

    ponto_medio = (s_min + s_max) / 2.0
    corte_fav = (
        float(escala_cfg["corte_favoravel"])
        if escala_cfg.get("corte_favoravel") is not None
        else float(math.floor(ponto_medio) + 1)
    )

    # Limite de consenso: AD_M <= número de opções da escala / 6
    # Ex.: escala de 5 pontos -> desvio médio até 0,83 ponto; escala de 6 pontos -> até 1,00 ponto.
    corte_adm = n_cat / 6.0

    info_escala = {
        "modo_definicao": modo_escala,
        "requer_confirmacao_usuario": (modo_escala != "definida_usuario"),
        "min": s_min,
        "max": s_max,
        "opcoes": opcoes_escala,
        "categorias": opcoes_escala,
        "amplitude_categorias": n_cat,
        "ponto_medio_teorico": ponto_medio,
        "corte_favoravel": corte_fav,
        "corte_adm_critico": round(corte_adm, 4),
        "avisos_fora_da_escala": avisos_fora,
        "mapa_textual_aplicado": mapa_aplicado,
        "tokens_nao_reconhecidos": dict(sorted(nao_reconhecidos.items(), key=lambda x: -x[1])[:25]),
        "itens_invertidos_aplicados": sorted(list(itens_invertidos)),
    }
    return df_notas, m_fora, info_escala


def preparar_demografia(df_bruto, cols_demo, mapeamento, fusoes_extras, n_min_fusao, n_min_lgpd):
    df_demo = pd.DataFrame(index=df_bruto.index)
    auditoria = {}
    for col in cols_demo:
        agrup = (mapeamento.get(col) or {}).get("agrupamentos") or {}
        fusao = (fusoes_extras or {}).get(col) or {}
        limpos = []
        for val in df_bruto[col].tolist():
            s = "" if val is None or (isinstance(val, float) and math.isnan(val)) else str(val).strip()
            sn = normalizar_texto(s)
            if not sn:
                rot = "Prefiro não informar / Em branco"
            elif re.search(r"(prefiro nao|nao informar|nao responder|recusa)", sn):
                rot = "Prefiro não informar"
            else:
                rot = agrup.get(s, s)
            limpos.append(fusao.get(rot, rot))

        serie = pd.Series(limpos, index=df_bruto.index, dtype="object")
        conts = serie.value_counts().to_dict()
        df_demo[col] = serie
        auditoria[col] = {
            "contagens": conts,
            "n_categorias": len(conts),
            "categorias_abaixo_fusao": [k for k, c in conts.items() if c < n_min_fusao],
            "categorias_alerta_lgpd": [k for k, c in conts.items() if n_min_fusao <= c < n_min_lgpd],
        }
    return df_demo, auditoria


def validar_consistencia_dimensao(df_bloco):
    """
    Validação psicométrica enxuta e tangível:
      1. Alfa de Cronbach (calculado por covariância par-a-par para não excluir quem marcou N/A).
      2. Correlação de Spearman de cada item com a média dos demais itens da dimensão
         (se der negativa, avisa que a pergunta pode estar redigida de forma invertida).
    """
    cols = list(df_bloco.columns)
    k = len(cols)
    if k < 2:
        return {
            "n_itens": k,
            "alfa_cronbach": None,
            "correlacao_item_resto_spearman": {},
            "item_resto_detalhe": {c: {"rho": None, "n": None} for c in cols},
            "itens_alerta_inversao": [],
        }

    # Matriz de covariância par-a-par no Pandas (ignora NaN sem descartar linhas inteiras)
    cov_mat = df_bloco.cov(min_periods=8).to_numpy(dtype=float)
    cov_mat = np.nan_to_num(cov_mat, nan=0.0)
    soma_var = float(np.trace(cov_mat))
    soma_total = float(np.sum(cov_mat))
    # Sem variação nas respostas (todos marcaram igual), o alfa não pode ser calculado: fica vazio
    if soma_total > 1e-9 and soma_var > 1e-9:
        alfa = (k / float(k - 1)) * (1.0 - (soma_var / soma_total))
        alfa = round(float(np.clip(alfa, -1.0, 1.0)), 4)
    else:
        alfa = None

    arr = df_bloco.to_numpy(dtype=float)
    corrs = {}
    detalhe = {}
    alertas_inv = []
    for i, nome in enumerate(cols):
        x = arr[:, i]
        resto = np.delete(arr, i, axis=1)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            media_resto = np.nanmean(resto, axis=1)
        m = (~np.isnan(x)) & (~np.isnan(media_resto))
        if int(np.sum(m)) >= 10 and np.std(x[m]) > 1e-9 and np.std(media_resto[m]) > 1e-9:
            rho, _ = stats.spearmanr(x[m], media_resto[m])
            rho_f = round(float(rho), 4)
            calculada = True
        else:
            rho_f = 0.0
            calculada = False
        corrs[nome] = rho_f
        # Na exportação, correlação que não pôde ser calculada fica vazia (e não zero)
        detalhe[nome] = {"rho": rho_f if calculada else None, "n": int(np.sum(m))}
        if rho_f < -0.05:
            alertas_inv.append(nome)

    return {
        "n_itens": k,
        "alfa_cronbach": alfa,
        "correlacao_item_resto_spearman": corrs,
        "item_resto_detalhe": detalhe,
        "itens_alerta_inversao": alertas_inv,
    }


def calcular_escores_dimensoes(df_notas, mapa_dim_itens, info_escala, min_itens_prop):
    """
    Calcula a nota de cada pessoa em cada dimensão na PRÓPRIA ESCALA do questionário
    (média simples e mediana dos itens válidos respondidos, sem imputar valores).
    """
    s_min, s_max = info_escala["min"], info_escala["max"]
    amp = max(s_max - s_min, 1e-9)
    dims = list(mapa_dim_itens.keys())

    df_media = pd.DataFrame(index=df_notas.index, columns=dims, dtype=float)
    df_mediana = pd.DataFrame(index=df_notas.index, columns=dims, dtype=float)
    df_pomp = pd.DataFrame(index=df_notas.index, columns=dims, dtype=float)

    for dim, cols in mapa_dim_itens.items():
        min_req = max(1, int(math.ceil(len(cols) * min_itens_prop - 1e-9)))
        bloco = df_notas[cols].to_numpy(dtype=float)
        elegivel = np.sum(~np.isnan(bloco), axis=1) >= min_req

        med = np.full(len(df_notas), np.nan)
        mdn = np.full(len(df_notas), np.nan)
        if np.any(elegivel):
            med[elegivel] = np.nanmean(bloco[elegivel], axis=1)
            mdn[elegivel] = np.nanmedian(bloco[elegivel], axis=1)

        df_media[dim] = med
        df_mediana[dim] = mdn
        df_pomp[dim] = ((med - s_min) / amp) * 100.0

    return df_media, df_mediana, df_pomp


# ==============================================================================
# MEDIDAS FUNDAMENTAIS: GOWER, CONSENSO (AD_M), DELTA DE CLIFF E QUI-QUADRADO
# ==============================================================================

def matriz_distancia_gower(df_escores, info_escala):
    """
    Distância de Gower sobre os escores das dimensões (usada nos perfis de percepção):
    Para cada par de respondentes, mede a diferença média entre suas notas dividida pela
    amplitude da escala, considerando APENAS as dimensões que ambos responderam.
    Varia de 0 (perfis idênticos) a 1 (opostos extremos da escala).
    """
    X = df_escores.to_numpy(dtype=float)
    n, p = X.shape
    if n <= 1:
        return np.zeros((n, n), dtype=float)

    amp_escala = max(float(info_escala["max"] - info_escala["min"]), 1e-9)
    Z = (X - float(info_escala["min"])) / amp_escala

    soma_dist = np.zeros((n, n), dtype=float)
    soma_pesos = np.zeros((n, n), dtype=float)

    for k in range(p):
        zk = Z[:, k]
        valido = ~np.isnan(zk)
        par_valido = np.outer(valido, valido)
        zk_limpo = np.where(valido, zk, 0.0)
        soma_dist += np.where(par_valido, np.abs(zk_limpo[:, None] - zk_limpo[None, :]), 0.0)
        soma_pesos += par_valido.astype(float)

    D = np.divide(soma_dist, np.maximum(soma_pesos, 1.0))
    sem_comum = soma_pesos == 0
    if np.any(sem_comum):
        D[sem_comum] = float(np.median(D[~sem_comum])) if np.any(~sem_comum) else 0.5
    np.fill_diagonal(D, 0.0)
    return D


def matriz_distancia_arvore(df_escores, info_escala):
    """
    Distância usada só pela árvore de decisão (os perfis de percepção seguem com Gower).
    Para cada par de respondentes, eleva ao quadrado a diferença entre suas notas em cada
    dimensão (na escala de 0 a 1), tira a média nas dimensões que ambos responderam e
    devolve essa média (já ao quadrado, que é o que a árvore usa).
    Elevar ao quadrado dá mais peso às dimensões em que um grupo se afasta muito do
    restante, o que torna a árvore mais sensível a diferenças concentradas em poucas
    dimensões, sem aumentar os alarmes falsos nas simulações.
    """
    X = df_escores.to_numpy(dtype=float)
    n, p = X.shape
    if n <= 1:
        return np.zeros((n, n), dtype=float)

    amp_escala = max(float(info_escala["max"] - info_escala["min"]), 1e-9)
    Z = (X - float(info_escala["min"])) / amp_escala

    soma_quad = np.zeros((n, n), dtype=float)
    soma_pesos = np.zeros((n, n), dtype=float)
    for k in range(p):
        zk = Z[:, k]
        valido = ~np.isnan(zk)
        par_valido = np.outer(valido, valido)
        zk_limpo = np.where(valido, zk, 0.0)
        soma_quad += np.where(par_valido, (zk_limpo[:, None] - zk_limpo[None, :]) ** 2, 0.0)
        soma_pesos += par_valido.astype(float)

    D2 = np.divide(soma_quad, np.maximum(soma_pesos, 1.0))
    sem_comum = soma_pesos == 0
    if np.any(sem_comum):
        D2[sem_comum] = float(np.median(D2[~sem_comum])) if np.any(~sem_comum) else 0.25
    np.fill_diagonal(D2, 0.0)
    return D2


def calcular_consenso_adm(df_notas, indices_pos, mapa_dim_itens, info_escala, dims_avaliadas=None):
    """
    Mede o consenso interno do grupo pelo Índice de Desvio Médio - AD_M:
    Informa, em PONTOS REAIS da escala (ex.: 0,65 ponto), o quanto os membros do grupo
    desviam da média do próprio grupo. Se AD_M <= número de opções da escala/6, há forte consenso interno.
    Com dims_avaliadas, as demais dimensões ficam como não avaliadas e fora do desvio médio do grupo.
    """
    corte_adm = float(info_escala["corte_adm_critico"])
    sub = df_notas.iloc[indices_pos]
    por_dim = {}
    adms = []

    for dim, cols in mapa_dim_itens.items():
        if dims_avaliadas is not None and dim not in dims_avaliadas:
            por_dim[dim] = {"adm": None, "homogeneo": False, "avaliado": False}
            continue
        arr = sub[cols].to_numpy(dtype=float)
        adm_itens = []
        for j in range(len(cols)):
            v = arr[:, j]
            v = v[~np.isnan(v)]
            if len(v) >= 3:
                adm_itens.append(float(np.mean(np.abs(v - np.mean(v)))))
        if not adm_itens:
            por_dim[dim] = {"adm": None, "homogeneo": False}
            continue
        adm_d = float(np.mean(adm_itens))
        homog = bool(adm_d <= corte_adm)
        por_dim[dim] = {"adm": round(adm_d, 4), "homogeneo": homog}
        adms.append(adm_d)

    adm_medio = round(float(np.mean(adms)), 4) if adms else None
    prop_homog = round(sum(1 for v in por_dim.values() if v["homogeneo"]) / float(len(adms)), 4) if adms else 0.0

    return {
        "adm_medio": adm_medio,
        "corte_adm_escala": round(corte_adm, 4),
        "consenso_interno_ok": bool(adm_medio is not None and adm_medio <= corte_adm),
        "proporcao_dimensoes_homogeneas": prop_homog,
        "por_dimensao": por_dim,
    }


def delta_cliff_simples(x_grupo, y_ref):
    """
    Delta de Cliff (-1 a +1): mede a separação não-paramétrica entre dois grupos.
    Faixas de magnitude:
      < 0,15: desprezível | 0,15 a 0,32: pequeno | 0,33 a 0,46: moderado | >= 0,47: grande
    """
    x = x_grupo[~np.isnan(x_grupo)]
    y = y_ref[~np.isnan(y_ref)]
    if len(x) < 2 or len(y) < 2:
        return 0.0, "desprezível"
    u_stat, _ = stats.mannwhitneyu(x, y, alternative="two-sided")
    delta = float((2.0 * u_stat) / (len(x) * len(y)) - 1.0)
    ad = abs(delta)
    if ad < 0.15:
        mag = "desprezível"
    elif ad < 0.33:
        mag = "pequeno"
    elif ad < 0.47:
        mag = "moderado"
    else:
        mag = "grande"
    return round(delta, 4), mag


def teste_qui_quadrado_ou_fisher(tab_np):
    """
    Teste de associação entre duas variáveis categóricas:
      - tabela 2x2: teste exato de Fisher;
      - demais tabelas: qui-quadrado clássico.
    Quando alguma frequência esperada é menor que 5, o p-valor do qui-quadrado fica menos
    preciso; nesse caso o resultado vem com 'aviso_esperados_baixos' = True para leitura cautelosa.
    Retorna (p_valor, V de Cramér, aviso_esperados_baixos).
    """
    linhas_ok = tab_np.sum(axis=1) > 0
    cols_ok = tab_np.sum(axis=0) > 0
    tab = tab_np[linhas_ok][:, cols_ok]
    r, c = tab.shape
    n_tot = int(tab.sum())
    if r < 2 or c < 2 or n_tot < 5:
        return 1.0, 0.0, False

    aviso = False
    if r == 2 and c == 2:
        _, p_val = stats.fisher_exact(tab)
        chi2, _, _, _ = stats.chi2_contingency(tab, correction=False)
    else:
        chi2, p_val, _, esp = stats.chi2_contingency(tab, correction=False)
        aviso = bool(np.any(esp < 5.0))

    denom = n_tot * min(r - 1, c - 1)
    v_cramer = math.sqrt(max(0.0, chi2 / denom)) if denom > 0 else 0.0
    return round(float(p_val), 5), round(float(v_cramer), 4), aviso


def filtrar_categorias_pequenas(serie_demo, n_min=5):
    """
    Máscara que mantém apenas respondentes de categorias com pelo menos n_min pessoas,
    para os testes de contingência (mesma regra do Kruskal-Wallis). Devolve também a lista
    de categorias ignoradas, para transparência.
    """
    conts = serie_demo.value_counts()
    ok = conts[conts >= n_min].index
    ignoradas = [str(c) for c in conts[conts < n_min].index]
    return serie_demo.isin(ok).to_numpy(), ignoradas


def residuos_haberman(tab):
    """
    Resíduo ajustado de Haberman para cada célula de uma tabela cruzada:
    z = (observado - esperado) / raiz(esperado * (1 - total_linha/n) * (1 - total_coluna/n)).
    z >= 1,96 indica concentração acima do esperado ao acaso naquela célula.
    """
    n_tot = max(float(tab.sum()), 1.0)
    s_lin = tab.sum(axis=1, keepdims=True)
    s_col = tab.sum(axis=0, keepdims=True)
    esp = (s_lin @ s_col) / n_tot
    denom = np.sqrt(np.maximum(esp * ((1.0 - s_lin / n_tot) @ (1.0 - s_col / n_tot)), 1e-12))
    return (tab - esp) / denom, s_lin, s_col


# ==============================================================================
# TÉCNICA 2: VIA DEMOGRÁFICA (KRUSKAL-WALLIS + ÁRVORE DE DECISÃO SOB GOWER)
# ==============================================================================

def analisar_demografia_kruskal(escores_media, escores_mediana, df_demo, alpha_sig, n_min_lgpd):
    """
    Compara as categorias de cada variável demográfica dimensão por dimensão usando
    Kruskal-Wallis (não exige normalidade) e mede o maior contraste via Delta de Cliff.
    Cada par de categorias recebe o próprio valor-p: Kruskal-Wallis só com as duas categorias,
    com ajuste de Benjamini-Hochberg sobre todos os pares da análise. O teste geral não muda.
    Regra única de significância do par ("significativo"): p ajustado do teste geral (fator x
    variável) E p ajustado do próprio par abaixo de alpha_sig.
    """
    res = {}
    lista_chaves = []
    todos_pares = []

    for col_d in df_demo.columns:
        res[col_d] = {"impacto_medio_epsilon2": 0.0, "post_hoc": {}}
        g_serie = df_demo[col_d].to_numpy()
        cats, conts = np.unique(g_serie, return_counts=True)
        cats_analise = [c for c, cnt in zip(cats, conts) if cnt >= max(5, n_min_lgpd // 2)]
        cats_lgpd = [c for c, cnt in zip(cats, conts) if cnt >= n_min_lgpd]
        eps_lista = []
        res[col_d]["fatores_nao_testados"] = []

        for dim in escores_media.columns:
            y = escores_media[dim].to_numpy(dtype=float)
            y_mdn = escores_mediana[dim].to_numpy(dtype=float)
            m = (~np.isnan(y)) & np.isin(g_serie, cats_analise)
            yv, gv = y[m], g_serie[m]
            cats_ativas = [c for c in cats_analise if np.sum(gv == c) >= 3]
            if len(cats_ativas) < 2:
                res[col_d]["fatores_nao_testados"].append(dim)
                continue

            # Sigilo: se alguma categoria ficou oculta nesta dimensão, as médias visíveis saem com
            # uma casa decimal, para que a média oculta não seja obtida por subtração do total.
            tem_oculta = any(0 < int(np.sum((g_serie == c) & ~np.isnan(y))) < n_min_lgpd for c in cats)
            casas_media = 1 if tem_oculta else 3

            try:
                kw_h, kw_p = stats.kruskal(*[yv[gv == c] for c in cats_ativas])
            except ValueError:
                kw_h, kw_p = 0.0, 1.0

            n_t = len(yv)
            eps2 = float(kw_h / ((n_t ** 2 - 1.0) / (n_t + 1.0))) if n_t > 2 else 0.0
            eps_lista.append(eps2)

            medias = {str(c): round(float(np.mean(yv[gv == c])), casas_media) for c in cats_lgpd if np.sum(gv == c) >= n_min_lgpd}
            medianas = {str(c): round(float(np.nanmedian(y_mdn[(~np.isnan(y_mdn)) & (g_serie == c)])), 3) for c in cats_lgpd if np.sum(gv == c) >= n_min_lgpd}

            # Calcula Delta de Cliff entre os pares que respeitam o limite LGPD
            pares = []
            pares_nao_avaliados = []
            for i in range(len(cats_lgpd)):
                for j in range(i + 1, len(cats_lgpd)):
                    c1, c2 = cats_lgpd[i], cats_lgpd[j]
                    if np.sum(gv == c1) >= n_min_lgpd and np.sum(gv == c2) >= n_min_lgpd:
                        dc, mag = delta_cliff_simples(yv[gv == c1], yv[gv == c2])
                        try:
                            par_h, par_p = stats.kruskal(yv[gv == c1], yv[gv == c2])
                        except ValueError:
                            par_h, par_p = 0.0, 1.0
                        if not math.isfinite(par_p):
                            par_h, par_p = 0.0, 1.0
                        obj_par = {
                            "par": [str(c1), str(c2)],
                            "delta_cliff": dc,
                            "magnitude": mag,
                            "kw_stat": round(float(par_h), 4),
                            "p_value": float(par_p),
                        }
                        pares.append(obj_par)
                        todos_pares.append(obj_par)
                    else:
                        pares_nao_avaliados.append([str(c1), str(c2)])

            res[col_d]["post_hoc"][dim] = {
                "kw_stat": round(float(kw_h), 4),
                "p_value": round(float(kw_p), 5),
                "epsilon2": round(eps2, 4),
                "significativo": bool(kw_p < alpha_sig),
                "medias": medias,
                "medianas": medianas,
                "medias_arredondadas_por_sigilo": tem_oculta,
                "graus_liberdade": len(cats_ativas) - 1,
                "comparacoes_pares": pares,
                "pares_nao_avaliados": pares_nao_avaliados,
            }
            lista_chaves.append((col_d, dim))

        res[col_d]["impacto_medio_epsilon2"] = round(float(np.mean(eps_lista)), 4) if eps_lista else 0.0

    # Ajusta p-valores pelo controle de falsas descobertas (Benjamini-Hochberg)
    if lista_chaves:
        p_bh = ajuste_fdr_bh([res[c]["post_hoc"][d]["p_value"] for c, d in lista_chaves])
        for (c, d), pb in zip(lista_chaves, p_bh):
            res[c]["post_hoc"][d]["p_bh"] = round(pb, 5)
            res[c]["post_hoc"][d]["significativo"] = bool(pb < alpha_sig)

    if todos_pares:
        for obj_par, pb in zip(todos_pares, ajuste_fdr_bh([x["p_value"] for x in todos_pares])):
            obj_par["p_bh"] = round(pb, 5)
            obj_par["_par_abaixo_alpha"] = bool(pb < alpha_sig)
            obj_par["p_value"] = round(obj_par["p_value"], 5)
        for info in res.values():
            for st in info["post_hoc"].values():
                for obj_par in st["comparacoes_pares"]:
                    obj_par["significativo"] = bool(obj_par.pop("_par_abaixo_alpha") and st["significativo"])

    return res


def arvore_decisao_permutacional(D2_arvore, df_demo, minbucket, alpha_sig, rng, n_perm=1999, max_prof=3):
    """
    Árvore de Decisão Condicional operando sobre a matriz de diferenças ao quadrado
    entre as notas das dimensões (ver matriz_distancia_arvore):
      - Não exige normalidade nem exclui quem tem dimensão com 'Não se aplica'.
      - Em cada nó, testa por sorteio (permutação) qual variável demográfica mais reduz
        as distâncias de percepção dentro dos grupos.
      - Só divide se a diferença não for fruto do acaso (p ajustado < 5%) e ambos os lados
        mantiverem pelo menos 'minbucket' respondentes (proteção LGPD, ex.: n >= 10).
    """
    n_total = len(df_demo)
    D2 = D2_arvore
    rotulos_folha = np.empty(n_total, dtype=object)
    folhas_lista = []
    cont_folha, cont_no = [0], [0]

    def _dividir(indices, regras, prof):
        cont_no[0] += 1
        id_no = f"N{cont_no[0]}"
        n_no = len(indices)

        if n_no < 2 * minbucket or prof >= max_prof or df_demo.shape[1] == 0:
            return _criar_folha(id_no, indices, regras, None)

        # Matriz centrada de Gower do nó atual: permite medir a separação entre grupos rapidamente
        D2_no = D2[np.ix_(indices, indices)]
        m_lin = np.mean(D2_no, axis=1, keepdims=True)
        G_no = -0.5 * (D2_no - m_lin - m_lin.T + float(np.mean(D2_no)))
        traco_total = float(np.trace(G_no))
        if traco_total <= 1e-12:
            return _criar_folha(id_no, indices, regras, None)

        candidatas = []
        for col in df_demo.columns:
            vals = df_demo[col].iloc[indices].to_numpy()
            cats, conts = np.unique(vals, return_counts=True)
            if len(cats) < 2:
                continue
            acum = np.cumsum(np.sort(conts)[::-1])[:-1]
            if not np.any((acum >= minbucket) & ((n_no - acum) >= minbucket)):
                continue

            # Teste e desempate só com categorias de pelo menos 5 pessoas no nó
            # (mesma regra do Kruskal-Wallis e do qui-quadrado). As pessoas de categorias
            # menores continuam na árvore e acompanham um dos ramos na divisão.
            cats_t = cats[conts >= 5]
            if len(cats_t) < 2:
                continue
            m_t = np.isin(vals, cats_t)
            if np.all(m_t):
                G_t = G_no
            else:
                D2_t = D2_no[np.ix_(m_t, m_t)]
                m_lin_t = np.mean(D2_t, axis=1, keepdims=True)
                G_t = -0.5 * (D2_t - m_lin_t - m_lin_t.T + float(np.mean(D2_t)))
            vals_t = vals[m_t]
            n_t = len(vals_t)
            conts_t = conts[conts >= 5]
            mapa_c = {c: i for i, c in enumerate(cats_t)}
            cod = np.array([mapa_c[v] for v in vals_t], dtype=int)
            W = np.zeros((n_t, len(cats_t)), dtype=float)
            W[np.arange(n_t), cod] = 1.0 / np.sqrt(conts_t[cod].astype(float))

            # Soma de quadrados entre categorias observada vs. sorteios aleatórios
            ss_obs = float(np.sum((W.T @ G_t) * W.T))
            conta = 0
            for _ in range(n_perm):
                Wp = W[rng.permutation(n_t)]
                if float(np.sum((Wp.T @ G_t) * Wp.T)) >= ss_obs - 1e-12:
                    conta += 1
            p_bruto = (conta + 1.0) / (n_perm + 1.0)
            # Desempate justo: soma de quadrados por grau de liberdade (categorias - 1),
            # para não favorecer variáveis com muitas categorias.
            ss_por_gl = ss_obs / float(max(len(cats_t) - 1, 1))
            candidatas.append((col, p_bruto, ss_por_gl, vals, cats, conts))

        if not candidatas:
            return _criar_folha(id_no, indices, regras, None)

        candidatas.sort(key=lambda x: (x[1], -x[2]))
        col_venc, p_min, _, vals_v, cats_v, conts_v = candidatas[0]
        p_ajustado = float(1.0 - ((1.0 - p_min) ** len(candidatas)))

        if p_ajustado >= alpha_sig:
            return _criar_folha(id_no, indices, regras, p_ajustado)

        # Escolhe a melhor divisão binária das categorias respeitando o mínimo LGPD
        C_num = len(cats_v)
        melhor_ss = -1.0
        melhor_esq = None

        if C_num <= 8:
            combinacoes = [
                [i for i in range(C_num) if (mask & (1 << i))]
                for mask in range(1, 1 << (C_num - 1))
            ]
        else:
            # Para muitas categorias, ordena pelo 1º eixo de percepção da matriz G_no
            vals_eig, vecs_eig = np.linalg.eigh(G_no)
            eixo1 = vecs_eig[:, -1]
            medias_c = [float(np.mean(eixo1[vals_v == c])) for c in cats_v]
            ord_c = np.argsort(medias_c)
            combinacoes = [ord_c[:k_c].tolist() for k_c in range(1, C_num)]

        for idx_e in combinacoes:
            n_e = int(np.sum(conts_v[idx_e]))
            n_d = n_no - n_e
            if n_e < minbucket or n_d < minbucket:
                continue
            m_e = np.isin(vals_v, [cats_v[i] for i in idx_e])
            w_bin = np.where(m_e, 1.0 / math.sqrt(n_e), 0.0)
            w_dir = np.where(~m_e, 1.0 / math.sqrt(n_d), 0.0)
            ss_b = float(w_bin @ G_no @ w_bin + w_dir @ G_no @ w_dir)
            if ss_b > melhor_ss:
                melhor_ss = ss_b
                melhor_esq = [cats_v[i] for i in idx_e]

        if not melhor_esq:
            return _criar_folha(id_no, indices, regras, p_ajustado)

        melhor_dir = [c for c in cats_v if c not in melhor_esq]
        mask_esq = np.isin(vals_v, melhor_esq)

        reg_e = f"{col_venc} ∈ [{', '.join(map(str, melhor_esq))}]"
        reg_d = f"{col_venc} ∈ [{', '.join(map(str, melhor_dir))}]"

        return {
            "id_no": id_no,
            "tipo": "divisao",
            "n": int(n_no),
            "variavel_divisao": col_venc,
            "p_ajustado_sidak": round(p_ajustado, 5),
            "categorias_esquerda": [str(c) for c in melhor_esq],
            "categorias_direita": [str(c) for c in melhor_dir],
            "esquerda": _dividir(indices[mask_esq], regras + [reg_e], prof + 1),
            "direita": _dividir(indices[~mask_esq], regras + [reg_d], prof + 1),
        }

    def _criar_folha(id_no, indices, regras, ultimo_p):
        cont_folha[0] += 1
        id_f = f"F{cont_folha[0]}"
        rotulos_folha[indices] = id_f
        regra_txt = " E ".join(regras) if regras else "População Geral (Nenhuma divisão demográfica significativa)"
        folhas_lista.append({
            "id_folha": id_f,
            "regra": regra_txt,
            "regras_lista": regras,
            "n": int(len(indices)),
            "indices_internos": indices.tolist(),
        })
        return {
            "id_no": id_no,
            "id_folha": id_f,
            "tipo": "folha",
            "n": int(len(indices)),
            "regra": regra_txt,
            "melhor_p_nao_significativo": round(ultimo_p, 5) if ultimo_p is not None else None,
        }

    arvore = _dividir(np.arange(n_total), [], 0)
    return arvore, folhas_lista, rotulos_folha


# ==============================================================================
# TÉCNICA 3: VIA DE PERCEPÇÃO (AGRUPAMENTO PAM / CLARA GUIADO POR SILHUETA)
# ==============================================================================

def fastpam_medoides(D, k, max_iter=80):
    """
    PAM (Particionamento em torno de Medoides): encontra k respondentes reais que
    melhor representam o centro de cada perfil de percepção.
    """
    n = D.shape[0]
    if k <= 1 or k >= n:
        return np.array([0], dtype=int), np.zeros(n, dtype=int)

    m0 = int(np.argmin(np.sum(D, axis=1)))
    medoides = [m0]
    d_prox = D[:, m0].copy()

    for _ in range(1, k):
        ganhos = np.sum(np.maximum(0.0, d_prox[:, None] - D), axis=0)
        for ja in medoides:
            ganhos[ja] = -1.0
        novo = int(np.argmax(ganhos))
        medoides.append(novo)
        d_prox = np.minimum(d_prox, D[:, novo])

    medoides = np.array(medoides, dtype=int)

    for _ in range(max_iter):
        D_med = D[:, medoides]
        ord2 = np.argpartition(D_med, kth=1, axis=1)
        idx1, idx2 = ord2[:, 0], ord2[:, 1]
        d1, d2 = D_med[np.arange(n), idx1], D_med[np.arange(n), idx2]

        melhor_delta = 0.0
        melhor_troca = None
        mask_cand = np.ones(n, dtype=bool)
        mask_cand[medoides] = False
        cands = np.where(mask_cand)[0]
        if len(cands) == 0:
            break

        D_cand = D[:, cands]
        for im in range(k):
            atual = (idx1 == im)[:, None]
            delta = np.sum(
                np.where(atual, np.minimum(D_cand, d2[:, None]) - d1[:, None], np.minimum(D_cand, d1[:, None]) - d1[:, None]),
                axis=0,
            )
            pos = int(np.argmin(delta))
            if delta[pos] < melhor_delta - 1e-9:
                melhor_delta = float(delta[pos])
                melhor_troca = (im, int(cands[pos]))

        if melhor_troca is None:
            break
        medoides[melhor_troca[0]] = melhor_troca[1]

    rotulos = np.argmin(D[:, medoides], axis=1)
    return medoides, rotulos


def clara_grandes_amostras(df_escores, info_escala, k, rng, n_amostras=30):
    """Versão rápida por amostragem (CLARA) acionada automaticamente acima de 1.000 respondentes."""
    n = len(df_escores)
    tam = min(n, max(100 + 4 * k, 220))
    amp = max(float(info_escala["max"] - info_escala["min"]), 1e-9)
    Z = (df_escores.to_numpy(dtype=float) - float(info_escala["min"])) / amp
    val_n = ~np.isnan(Z)
    Z_n0 = np.where(val_n, Z, 0.0)

    melhor_custo = np.inf
    melhor_med, melhor_rot = None, None

    for _ in range(n_amostras):
        sub = rng.choice(n, size=tam, replace=False)
        D_sub = matriz_distancia_gower(df_escores.iloc[sub], info_escala)
        med_loc, _ = fastpam_medoides(D_sub, k)
        med_glob = sub[med_loc]

        Z_m = Z[med_glob]
        val_m = ~np.isnan(Z_m)
        pesos = np.einsum("np,kp->nk", val_n.astype(float), val_m.astype(float))
        Z_m0 = np.where(val_m, Z_m, 0.0)
        dists = np.zeros((n, k), dtype=float)
        for p_i in range(Z.shape[1]):
            pv = np.outer(val_n[:, p_i], val_m[:, p_i])
            dists += np.where(pv, np.abs(Z_n0[:, p_i:p_i+1] - Z_m0[:, p_i][None, :]), 0.0)
        D_nk = np.divide(dists, np.maximum(pesos, 1.0))

        custo = float(np.sum(np.min(D_nk, axis=1)))
        if custo < melhor_custo:
            melhor_custo = custo
            melhor_med = med_glob
            melhor_rot = np.argmin(D_nk, axis=1)

    return melhor_med, melhor_rot


def agrupar_percepcoes_pam(df_escores, D_gower, info_escala, k_min, k_max, n_min_lgpd, rng, k_forcado=None):
    """Testa k = 2..k_max e escolhe a divisão com maior Silhueta que respeite o mínimo LGPD."""
    n = len(df_escores)
    k_teto = min(k_max, max(k_min, n // max(n_min_lgpd, 5)))
    faixa_k = list(range(k_min, k_teto + 1))

    curva, solucoes = [], {}
    for k in faixa_k:
        if n <= 1000:
            med, rot = fastpam_medoides(D_gower, k)
            sil_ind = silhouette_samples(D_gower, rot, metric="precomputed") if len(np.unique(rot)) > 1 else np.zeros(n)
            sil_med = float(np.mean(sil_ind))
        else:
            med, rot = clara_grandes_amostras(df_escores, info_escala, k, rng)
            sub = rng.choice(n, size=1000, replace=False)
            D_s = matriz_distancia_gower(df_escores.iloc[sub], info_escala)
            sil_med = float(silhouette_score(D_s, rot[sub], metric="precomputed")) if len(np.unique(rot[sub])) > 1 else 0.0
            sil_ind = np.full(n, sil_med)

        _, conts = np.unique(rot, return_counts=True)
        menor_n = int(np.min(conts)) if len(conts) == k else 0
        ok_lgpd = bool(menor_n >= n_min_lgpd)
        curva.append({
            "k": k,
            "silhueta_media": round(sil_med, 4),
            "classificacao": classificar_silhueta(sil_med),
            "menor_cluster_n": menor_n,
            "respeita_minimo_lgpd": ok_lgpd,
        })
        solucoes[k] = (med, rot, sil_med, sil_ind)

    elegiveis = [c for c in curva if c["respeita_minimo_lgpd"]]
    if k_forcado in solucoes:
        k_otimo = int(k_forcado)
    elif elegiveis:
        k_otimo = max(elegiveis, key=lambda x: x["silhueta_media"])["k"]
    else:
        k_otimo = max(curva, key=lambda x: x["silhueta_media"])["k"]

    med_ot, rot_ot, sil_ot, sil_ind_ot = solucoes[k_otimo]
    return {
        "k_otimo": k_otimo,
        "silhueta_media": round(sil_ot, 4),
        "curva_selecao_k": curva,
        "medoides_indices": med_ot,
        "rotulos": rot_ot,
        "silhueta_individual": sil_ind_ot,
    }


def cruzar_clusters_com_demografia(rotulos_cluster, df_demo, n_min_lgpd, alpha_sig, n_min_cat=5):
    """
    Verifica se algum perfil demográfico está concentrado em determinado cluster de percepção.
    Categorias com menos de n_min_cat pessoas ficam fora do teste (como no Kruskal-Wallis).
    """
    nomes_c = np.array([f"C{r + 1}" for r in rotulos_cluster])
    cruzamentos = {}
    candidatos_marcadores = {f"C{r + 1}": [] for r in np.unique(rotulos_cluster)}

    for col in df_demo.columns:
        m_cat, cats_ignoradas = filtrar_categorias_pequenas(df_demo[col], n_min_cat)
        tab_df = pd.crosstab(
            pd.Series(nomes_c[m_cat], name="Cluster"),
            pd.Series(df_demo[col].to_numpy()[m_cat], name=col),
        )
        tab = tab_df.to_numpy(dtype=float)
        p_val, v_cramer, aviso_esp = teste_qui_quadrado_ou_fisher(tab)
        z_hab, s_lin, s_col = residuos_haberman(tab)

        # Sigilo: categorias com menos de n_min_lgpd pessoas são reunidas em uma única coluna
        # oculta, porque o leitor pode obter a soma delas pela diferença até o total do perfil.
        tab_todas = pd.crosstab(
            pd.Series(nomes_c, name="Cluster"), pd.Series(df_demo[col].to_numpy(), name=col)
        )
        tot_todas = tab_todas.sum(axis=0)
        cats_grandes = [c for c in tab_todas.columns if int(tot_todas[c]) >= n_min_lgpd]
        cats_peq = [c for c in tab_todas.columns if int(tot_todas[c]) < n_min_lgpd]
        tab_sig = tab_todas[cats_grandes].to_numpy(dtype=float)
        if cats_peq:
            tab_sig = np.column_stack([tab_sig, tab_todas[cats_peq].sum(axis=1).to_numpy(dtype=float)])
        forcar = np.zeros(tab_sig.shape, dtype=bool)
        if cats_peq:
            forcar[:, -1] = True
        forcar[tab_sig.sum(axis=1) < n_min_lgpd, :] = True
        mask_sig = ocultar_tabela_cruzada(tab_sig, n_min_lgpd, forcar)
        ocultas = {
            (str(nc), str(cat)): bool(mask_sig[a, b])
            for a, nc in enumerate(tab_todas.index)
            for b, cat in enumerate(cats_grandes)
        }

        contagens_lgpd, residuos_lgpd = {}, {}
        suprimidas = 0

        for i_r, nc in enumerate(tab_df.index):
            nc_s = str(nc)
            tot_c = int(s_lin[i_r, 0])
            contagens_lgpd[nc_s], residuos_lgpd[nc_s] = {}, {}

            for j_c, cat in enumerate(tab_df.columns):
                cat_s = str(cat)
                tot_cat = int(s_col[0, j_c])
                val_cel = int(tab[i_r, j_c])
                z_val = float(z_hab[i_r, j_c])

                oculta = ocultas.get((nc_s, cat_s), True)
                if oculta:
                    contagens_lgpd[nc_s][cat_s] = None
                    residuos_lgpd[nc_s][cat_s] = None
                    if val_cel > 0:
                        suprimidas += 1
                else:
                    contagens_lgpd[nc_s][cat_s] = val_cel
                    residuos_lgpd[nc_s][cat_s] = round(z_val, 3)

                if tot_c >= n_min_lgpd and tot_cat >= n_min_lgpd and z_val >= 1.96:
                    pct_no_cluster = round((val_cel / float(max(tot_c, 1))) * 100.0, 1)
                    candidatos_marcadores.setdefault(nc_s, []).append({
                        "variavel": col,
                        "categoria": cat_s,
                        "z_haberman": round(z_val, 3) if not oculta else None,
                        "faixa_significancia": f"Concentração acima do esperado ({pct_no_cluster}% do cluster)" if not oculta else "Concentração acima do esperado (número de pessoas oculto por sigilo)",
                        "_z": z_val,
                    })

        cruzamentos[col] = {
            "p_value": p_val,
            "v_cramer": v_cramer,
            "aviso_esperados_baixos": aviso_esp,
            "categorias_ignoradas_menos_de_5": cats_ignoradas,
            "significativo": bool(p_val < alpha_sig),
            "celulas_suprimidas_lgpd": suprimidas,
            "contagens": contagens_lgpd,
            "residuos_ajustados_haberman": residuos_lgpd,
        }

    if cruzamentos:
        chaves = list(cruzamentos.keys())
        for k_c, pb in zip(chaves, ajuste_fdr_bh([cruzamentos[c]["p_value"] for c in chaves])):
            cruzamentos[k_c]["p_bh"] = round(pb, 5)
            cruzamentos[k_c]["significativo"] = bool(pb < alpha_sig)

    marcadores = {}
    for nc_s, lista in candidatos_marcadores.items():
        marcadores[nc_s] = [
            {
                **{k: v for k, v in m.items() if k != "_z"},
                "p_bh_variavel": cruzamentos[m["variavel"]].get("p_bh"),
                "v_cramer_variavel": cruzamentos[m["variavel"]].get("v_cramer"),
            }
            for m in sorted(lista, key=lambda x: -x["_z"])
            if cruzamentos.get(m["variavel"], {}).get("significativo", False)
        ]

    return cruzamentos, marcadores


# ==============================================================================
# TÉCNICA 4: PERFILAMENTO NA ESCALA ORIGINAL E PAINEL DE RESSALVAS
# ==============================================================================

def perfilar_e_gerar_ressalvas(
    indices_pos,
    origem_via,
    df_notas,
    masks_na_ret,
    escores_media,
    escores_mediana,
    escores_pomp,
    mapa_dim_itens,
    info_escala,
    opcoes,
    silhueta_global=None,
    eh_maioria_referencia=False,
    dims_arredondar=None,
):
    """
    Descreve o grupo na escala original do questionário, avalia consenso interno (AD_M)
    e constrói a lista de RESSALVAS em linguagem clara para o pesquisador/gestor confirmar.
    Um fator só é avaliado se o grupo (e também o restante, que serve de comparação) tiver
    pelo menos n_min_fator pessoas com nota válida nele; do contrário, fica "não avaliado",
    sem nenhum número, e não conta para o indício.
    """
    n_total = len(df_notas)
    n_grp = len(indices_pos)
    n_min_lgpd = int(opcoes["n_min_lgpd"])
    corte_delta = float(opcoes["corte_delta_cliff"])
    corte_fav = float(info_escala["corte_favoravel"])

    mask_g = np.zeros(n_total, dtype=bool)
    mask_g[indices_pos] = True
    mask_r = ~mask_g

    n_min_fator = max(int(opcoes["n_min_fator"]), n_min_lgpd)
    validos_grp = {d: int(np.sum(~np.isnan(escores_media[d].to_numpy(dtype=float)[mask_g]))) for d in mapa_dim_itens}
    validos_resto = {d: int(np.sum(~np.isnan(escores_media[d].to_numpy(dtype=float)[mask_r]))) for d in mapa_dim_itens}
    # Sem divisão (população geral) não há "restante" a exigir
    dims_avaliadas = {
        d for d in mapa_dim_itens
        if validos_grp[d] >= n_min_fator and (not mask_r.any() or validos_resto[d] >= n_min_fator)
    }
    dims_nao_avaliadas = [d for d in mapa_dim_itens if d not in dims_avaliadas]
    dims_arredondar = dims_arredondar or set()

    consenso = calcular_consenso_adm(df_notas, indices_pos, mapa_dim_itens, info_escala, dims_avaliadas)

    perfil_dims = {}
    deltas_abs = []
    dim_chave = None
    maior_delta_sinal = 0.0
    dims_alto_na = []
    dims_microclima = []
    dims_divididas = []

    for dim, cols in mapa_dim_itens.items():
        if dim not in dims_avaliadas:
            quem = "grupo" if validos_grp[dim] < n_min_fator else "restante"
            perfil_dims[dim] = {
                "avaliado": False,
                "motivo_nao_avaliado": (
                    f"Não avaliado: menos de {n_min_fator} pessoas com nota válida neste fator"
                    + (" no grupo" if quem == "grupo" else " no restante da organização")
                ),
                "n_validos": None,
                "media_bruta": None,
                "mediana_bruta": None,
                "diferenca_mediana_vs_resto": None,
                "iiq_bruto": None,
                "pomp_medio": None,
                "percentual_favoravel": None,
                "taxa_na_grupo": None,
                "delta_cliff_vs_resto": None,
                "magnitude_efeito": "não avaliado",
                "distinta": False,
                "concordante": False,
            }
            continue

        y_med = escores_media[dim].to_numpy(dtype=float)
        y_mdn = escores_mediana[dim].to_numpy(dtype=float)
        y_pomp = escores_pomp[dim].to_numpy(dtype=float)

        g_med = y_med[mask_g]
        g_val = g_med[~np.isnan(g_med)]
        r_med = y_med[mask_r]
        r_mdn = y_mdn[mask_r]

        # Taxa de NA (qualquer tipo) dentro deste grupo nesta dimensão
        na_bloco_grp = masks_na_ret.iloc[indices_pos][cols].to_numpy(dtype=bool)
        taxa_na_grp = float(np.mean(na_bloco_grp)) if na_bloco_grp.size > 0 else 0.0
        if taxa_na_grp > 0.20:
            dims_alto_na.append(f"{dim} ({taxa_na_grp * 100:.0f}%)")

        q25, q75 = np.percentile(g_val, [25, 75])
        mdn_g = float(np.nanmedian(y_mdn[mask_g]))
        mdn_r = float(np.nanmedian(r_mdn)) if np.any(~np.isnan(r_mdn)) else mdn_g
        dif_mediana = round(mdn_g - mdn_r, 3)

        itens_g = df_notas.iloc[indices_pos][cols].to_numpy(dtype=float)
        itens_v = itens_g[~np.isnan(itens_g)]
        pct_fav = float(np.mean(itens_v >= corte_fav) * 100.0) if len(itens_v) > 0 else 0.0

        d_cliff, mag = delta_cliff_simples(g_med, r_med)
        deltas_abs.append(abs(d_cliff))
        if abs(d_cliff) >= abs(maior_delta_sinal):
            maior_delta_sinal = d_cliff
            dim_chave = dim

        # Dimensão distinta (|delta| >= corte) e concordante (AD_M <= c/6) NA MESMA dimensão
        info_adm = consenso["por_dimensao"].get(dim) or {}
        distinta = abs(d_cliff) >= corte_delta
        concordante = bool(info_adm.get("homogeneo", False))
        if distinta and concordante:
            dims_microclima.append(dim)
        elif distinta:
            dims_divididas.append(f"{dim} (AD_M = {info_adm.get('adm')} pt)")

        # Sigilo: se outro grupo da mesma divisão ficou "não avaliado" neste fator, os valores
        # que somam para o total saem arredondados, para não permitir a subtração.
        arred = dim in dims_arredondar
        perfil_dims[dim] = {
            "avaliado": True,
            "n_validos": None if arred else int(len(g_val)),
            "valores_arredondados_por_sigilo": arred,
            "media_bruta": round(float(np.mean(g_val)), 1 if arred else 3),
            "mediana_bruta": round(mdn_g, 3),
            "diferenca_mediana_vs_resto": dif_mediana,
            "iiq_bruto": round(float(q75 - q25), 3),
            "pomp_medio": round(float(np.nanmean(y_pomp[mask_g])), 0 if arred else 2),
            "percentual_favoravel": round(pct_fav, 0 if arred else 2),
            "taxa_na_grupo": round(taxa_na_grp, 2 if arred else 4),
            "delta_cliff_vs_resto": d_cliff,
            "magnitude_efeito": mag,
            "distinta": bool(distinta),
            "concordante": bool(concordante),
        }

    max_delta = round(float(max(deltas_abs)), 4) if deltas_abs else 0.0

    # A dimensão de maior contraste geral fica registrada à parte; quando houver dimensões
    # distintas e concordantes, a "mais distintiva" é a de maior |delta| entre elas.
    dim_maior_contraste = dim_chave
    delta_maior_contraste = maior_delta_sinal
    if dims_microclima:
        dim_chave = max(dims_microclima, key=lambda d: abs(perfil_dims[d]["delta_cliff_vs_resto"]))
        maior_delta_sinal = perfil_dims[dim_chave]["delta_cliff_vs_resto"]

    # --- Construção transparente do Painel de Ressalvas ---
    ressalvas = []
    if n_grp < n_min_lgpd:
        ressalvas.append(
            f"Grupo abaixo do piso de anonimato da LGPD (n = {n_grp} < {n_min_lgpd}); não deve ser divulgado isoladamente."
        )
    elif n_grp <= max(20, int(n_min_lgpd * 1.8)):
        ressalvas.append(
            f"Efetivo enxuto (n = {n_grp}): confirme se essa percepção se repete em outras edições da pesquisa ou nos comentários abertos."
        )

    if consenso["adm_medio"] is not None and not consenso["consenso_interno_ok"]:
        ressalvas.append(
            f"Dispersão interna elevada (desvio médio AD_M = {consenso['adm_medio']} pt, acima da referência de {consenso['corte_adm_escala']} pt): os integrantes deste grupo divergem bastante entre si."
        )

    if origem_via == "cluster" and silhueta_global is not None:
        faixa_sil = classificar_silhueta(silhueta_global)["faixa"]
        if faixa_sil == "sem_estrutura":
            ressalvas.append(
                f"Sem estrutura substancial de perfis (Silhueta = {silhueta_global}): os dados formam um degradê contínuo, e não grupos separados."
            )
        elif faixa_sil == "fraca":
            ressalvas.append(
                f"Estrutura fraca de perfis (Silhueta = {silhueta_global}): a divisão pode ser artificial."
            )

    if dims_nao_avaliadas:
        ressalvas.append(
            f"Fator(es) não avaliado(s) por haver menos de {n_min_fator} pessoas com nota válida, no grupo ou no restante usado na comparação: {', '.join(dims_nao_avaliadas)}. Não conta(m) para o indício."
        )

    if dims_alto_na:
        ressalvas.append(
            f"Alta taxa de NA (respostas desconsideradas) neste grupo em {', '.join(dims_alto_na[:3])}: a nota reflete apenas os itens que esses respondentes avaliaram."
        )

    if dims_divididas:
        ressalvas.append(
            f"Grupo diferente do restante, mas dividido internamente em {', '.join(dims_divididas[:3])}: nessa(s) dimensão(ões) não há concordância suficiente para falar em microclima."
        )

    if deltas_abs and max_delta < corte_delta:
        ressalvas.append(
            f"Contraste moderado/baixo frente ao restante do órgão (maior |Delta de Cliff| = {max_delta}, abaixo de {corte_delta})."
        )

    # Grau do indício (não é diagnóstico). Regra única e explicável:
    #   - grupo com pelo menos n_min_lgpd pessoas;
    #   - pelo menos UMA dimensão em que o grupo seja, ao mesmo tempo,
    #     avaliável (10 ou mais notas válidas no grupo e no restante),
    #     distinto do restante (|Delta de Cliff| >= corte_delta_cliff) e
    #     concordante por dentro (AD_M da dimensão <= c/6).
    # Clusters de percepção nunca recebem indício de microclima: o algoritmo os forma para
    # serem diferentes e homogêneos, então o teste seria circular.
    lgpd_ok = n_grp >= n_min_lgpd
    efeito_ok = max_delta >= corte_delta
    consenso_ok = len(dims_microclima) > 0

    if origem_via == "cluster":
        grau_evidencia = "Perfil de percepção (exploratório, não indica microclima)"
        destaque_microclima = False
    elif eh_maioria_referencia:
        grau_evidencia = "Referência institucional (maioria)"
        destaque_microclima = False
    elif not dims_avaliadas:
        grau_evidencia = f"Não avaliado (nenhum fator com {n_min_fator} ou mais notas válidas)"
        destaque_microclima = False
    elif lgpd_ok and efeito_ok and consenso_ok and len(ressalvas) == 0:
        grau_evidencia = "Indício forte de microclima"
        destaque_microclima = True
    elif lgpd_ok and efeito_ok and consenso_ok:
        grau_evidencia = "Indício moderado de microclima (ver ressalvas)"
        destaque_microclima = True
    else:
        grau_evidencia = "Indício fraco (sem dimensão distinta e concordante ao mesmo tempo)"
        destaque_microclima = False

    perfil_resumo = {
        "max_abs_delta_cliff": max_delta if deltas_abs else None,
        "delta_cliff_dimensao_chave": round(float(maior_delta_sinal), 4) if deltas_abs else None,
        "dimensao_mais_distintiva": dim_chave,
        "dimensao_maior_contraste_geral": dim_maior_contraste,
        "delta_cliff_maior_contraste_geral": round(float(delta_maior_contraste), 4) if deltas_abs else None,
        "dimensoes_nao_avaliadas": dims_nao_avaliadas,
        "n_min_fator": n_min_fator,
        "dimensoes_distintas_e_concordantes": dims_microclima,
        "dimensoes": perfil_dims,
    }
    verificacoes = {
        "aprovado_todas_travas": destaque_microclima,
        "grau_evidencia": grau_evidencia,
        "concordancia_interna_ok": consenso_ok,
        "concordancia_media_ok": consenso["consenso_interno_ok"],
        "tamanho_efeito_moderado_ok": efeito_ok,
        "anonimato_lgpd_ok": lgpd_ok,
        "ressalvas": ressalvas,
    }
    return consenso, perfil_resumo, verificacoes


def fatores_com_grupo_oculto(lista_indices, escores_media, n_min):
    """Fatores em que algum grupo da mesma divisão tem de 1 a n_min-1 notas válidas."""
    ocultos = set()
    for dim in escores_media.columns:
        ok = ~np.isnan(escores_media[dim].to_numpy(dtype=float))
        if any(0 < int(np.sum(ok[idx])) < n_min for idx in lista_indices):
            ocultos.add(dim)
    return ocultos


def resolver_selecao_fatores(mapa_dim_itens, selecionadas):
    """
    Devolve os fatores usados na rodada. Sem seleção, usa todos. Nome desconhecido ou lista
    vazia geram erro, para que a rodada nunca use fatores diferentes dos que o pesquisador escolheu.
    """
    if selecionadas is None:
        return dict(mapa_dim_itens)
    if not isinstance(selecionadas, (list, tuple)):
        raise ValueError("A escolha de fatores deve ser uma lista de nomes.")
    pedidas = {str(x).strip() for x in selecionadas}
    if not pedidas:
        raise ValueError("Nenhum fator foi escolhido. Selecione ao menos um fator para a análise.")
    desconhecidas = sorted(pedidas - set(mapa_dim_itens))
    if desconhecidas:
        raise ValueError(f"Fator(es) escolhido(s) não encontrado(s) na planilha: {', '.join(desconhecidas)}.")
    return {d: c for d, c in mapa_dim_itens.items() if d in pedidas}


def montar_exportacao_completa(kruskal_demo, resumo_dims, psicometria_todas, mapa_todas, itens_excluidos, opcoes):
    """
    Resultados completos em linhas simples (uma linha por teste), significativos ou não,
    prontos para virar planilha: testes gerais, contrastes entre pares e correlação item-resto.
    """
    testes, contrastes, item_resto = [], [], []
    for var, info in kruskal_demo.items():
        for dim in resumo_dims:
            st = info["post_hoc"].get(dim)
            if st is None:
                testes.append({
                    "variavel": var, "fator": dim, "avaliado": False,
                    "kw_stat": None, "graus_liberdade": None, "epsilon2": None,
                    "p_value": None, "p_bh": None, "significativo": None,
                })
                continue
            testes.append({
                "variavel": var, "fator": dim, "avaliado": True,
                "kw_stat": st["kw_stat"], "graus_liberdade": st["graus_liberdade"],
                "epsilon2": st["epsilon2"], "p_value": st["p_value"], "p_bh": st["p_bh"],
                "significativo": st["significativo"],
            })
            geral = {"teste_geral_p_bh": st["p_bh"]}
            for cp in st["comparacoes_pares"]:
                contrastes.append({
                    "variavel": var, "fator": dim,
                    "categoria_1": cp["par"][0], "categoria_2": cp["par"][1], "avaliado": True,
                    "delta_cliff": cp["delta_cliff"], "magnitude": cp["magnitude"],
                    "kw_stat": cp["kw_stat"], "p_value": cp["p_value"], "p_bh": cp["p_bh"],
                    "significativo": cp["significativo"], **geral,
                })
            for par in st["pares_nao_avaliados"]:
                contrastes.append({
                    "variavel": var, "fator": dim,
                    "categoria_1": par[0], "categoria_2": par[1], "avaliado": False,
                    "delta_cliff": None, "magnitude": "não avaliado",
                    "kw_stat": None, "p_value": None, "p_bh": None, "significativo": None, **geral,
                })

    # Itens e fatores fora da rodada também aparecem, com os valores do questionário completo
    for dim, cols in mapa_todas.items():
        ps_rodada = (resumo_dims.get(dim) or {}).get("psicometria")
        for col in cols:
            usado = ps_rodada is not None and col not in itens_excluidos
            ps = ps_rodada if usado else psicometria_todas[dim]
            det = ps["item_resto_detalhe"].get(col) or {}
            item_resto.append({
                "fator": dim, "afirmativa": col, "usado_na_rodada": usado,
                "correlacao_item_resto": det.get("rho"), "n": det.get("n"),
                "alfa_cronbach_fator": ps["alfa_cronbach"],
            })

    avaliados = [c for c in contrastes if c["avaliado"]]
    return {
        "testes_gerais": testes,
        "contrastes": contrastes,
        "correlacao_item_resto": item_resto,
        "resumo": {
            "n_testes_gerais": sum(1 for t in testes if t["avaliado"]),
            "n_testes_gerais_significativos": sum(1 for t in testes if t["significativo"]),
            "n_contrastes": len(avaliados),
            "n_contrastes_significativos": sum(1 for c in avaliados if c["significativo"]),
            "n_contrastes_nao_avaliados": len(contrastes) - len(avaliados),
            "alpha_sig": float(opcoes["alpha_sig"]),
            "regra_par_significativo": "Par significativo: teste geral e teste do par com p ajustado < 0,05.",
            "ajuste_pares": "Benjamini-Hochberg sobre todos os pares avaliados na rodada",
            "ajuste_testes_gerais": "Benjamini-Hochberg sobre todos os testes gerais da rodada",
        },
    }


# ==============================================================================
# ORQUESTRADORES DE FASE 1 (DIAGNÓSTICO) E FASE 2 (ANÁLISE E RESSALVAS)
# ==============================================================================

def executar_fase1_diagnostico(payload_json, faixa_progresso=None):
    """
    Fase 1 (preparação e diagnóstico). Quando chamada de dentro da Fase 2, recebe
    faixa_progresso=(inicio, fim) para que a barra de progresso nunca retroceda.
    """
    global ESTADO_SESSAO
    entrada = json.loads(payload_json)
    registros = entrada.get("dados") or []
    mapeamento = entrada.get("mapeamento") or {}
    opcoes = parametrizar_opcoes(entrada.get("opcoes") or {})

    if faixa_progresso:
        emitir_progresso("Reaplicando a preparação dos dados (escala, NA e demografia)...", faixa_progresso[0])
    else:
        emitir_progresso("Passo 1/2: Lendo escala, respostas válidas e variáveis demográficas...", 40)

    df_bruto = pd.DataFrame(registros)
    if df_bruto.empty:
        raise ValueError("A planilha enviada para análise está vazia.")

    cols_demo = [c for c, inf in mapeamento.items() if (inf or {}).get("tipo") == "demo" and c in df_bruto.columns]
    mapa_dim_itens = {}
    invertidas = set(opcoes.get("itensInvertidosExtras") or [])

    for col, inf in mapeamento.items():
        if (inf or {}).get("tipo") == "dim" and (inf or {}).get("valor") and col in df_bruto.columns:
            mapa_dim_itens.setdefault(str(inf["valor"]).strip(), []).append(col)
            if inf.get("invertida") is True:
                invertidas.add(col)

    cols_dim = [c for lista in mapa_dim_itens.values() for c in lista]
    if not cols_dim:
        raise ValueError("Nenhuma coluna foi classificada como dimensão do clima.")

    df_notas_todas, m_fora_todas, info_escala = ler_respostas_escala(
        df_bruto, cols_dim, invertidas, opcoes.get("escalaConfig")
    )
    df_demo_todas, auditoria_demo = preparar_demografia(
        df_bruto,
        cols_demo,
        mapeamento,
        opcoes.get("fusoesDemograficas"),
        int(opcoes["n_min_fusao_demo"]),
        int(opcoes["n_min_lgpd"]),
    )

    # Retenção: NA único. Exclui quem tem mais de 50% de NA de qualquer tipo
    # (branco, texto, "não se aplica", "não sei", fora da escala).
    n_itens = len(cols_dim)
    taxa_na_total = df_notas_todas.isna().sum(axis=1) / float(n_itens)
    tem_minimo = df_notas_todas.notna().sum(axis=1) >= int(opcoes["min_respostas_validas_resp"])
    validos = (taxa_na_total <= float(opcoes["corte_na_resp"])) & tem_minimo

    # Relatório de exclusões por categoria demográfica, com sigilo (ver a função)
    exclusoes_por_categoria, exclusoes_sigilo = montar_exclusoes_por_categoria(
        df_demo_todas, ~validos.to_numpy(), cols_demo, int(opcoes["n_min_lgpd"])
    )

    df_notas_ret = df_notas_todas.loc[validos].reset_index(drop=True)
    df_demo_ret = df_demo_todas.loc[validos].reset_index(drop=True)
    m_fora_ret = m_fora_todas.loc[validos].reset_index(drop=True)
    df_bruto_ret = df_bruto.loc[validos].reset_index(drop=True)
    n_ret = len(df_notas_ret)

    if faixa_progresso:
        emitir_progresso("Reaplicando a preparação dos dados (alfa de Cronbach e auditoria de NA)...", faixa_progresso[1])
    else:
        emitir_progresso("Passo 2/2: Calculando alfa de Cronbach e auditando NA...", 75)

    auditoria_itens, candidatos_aus, itens_alerta_na = {}, [], []
    corte_fav = info_escala["corte_favoravel"]

    for dim, cols_b in mapa_dim_itens.items():
        for col in cols_b:
            arr = df_notas_ret[col].to_numpy(dtype=float)
            m_aus = np.isnan(arr)
            vals = arr[~m_aus]

            tx_na_total = (1.0 - len(vals) / float(n_ret)) if n_ret > 0 else 0.0
            if tx_na_total > float(opcoes["corte_na_item"]):
                itens_alerta_na.append(col)

            q25, q75 = np.percentile(vals, [25, 75]) if len(vals) > 0 else (0.0, 0.0)
            auditoria_itens[col] = {
                "dimensao": dim,
                "n_validos": int(len(vals)),
                "taxa_na_total": round(tx_na_total, 4),
                "origens_ausencia": listar_origens_ausencia(
                    df_bruto_ret.loc[m_aus, col].tolist(),
                    m_fora_ret.loc[m_aus, col].tolist(),
                    n_ret,
                    int(opcoes["n_min_lgpd"]),
                ),
                "mediana": round(float(np.median(vals)), 3) if len(vals) > 0 else None,
                "media_referencia": round(float(np.mean(vals)), 3) if len(vals) > 0 else None,
                "iiq": round(float(q75 - q25), 3) if len(vals) > 0 else None,
                "percentual_favoravel": round(float(np.mean(vals >= corte_fav) * 100.0), 2) if len(vals) > 0 else None,
            }

            # NA único: conta qualquer NA (branco, texto, "não se aplica", "não sei", fora da escala)
            if int(np.sum(m_aus)) >= 5 and len(vals) >= 5:
                for col_d in cols_demo:
                    m_cat, _ = filtrar_categorias_pequenas(df_demo_ret[col_d], 5)
                    tab = pd.crosstab(
                        pd.Series(m_aus[m_cat]), pd.Series(df_demo_ret[col_d].to_numpy()[m_cat])
                    ).to_numpy(dtype=float)
                    p_a, v_a, aviso_a = teste_qui_quadrado_ou_fisher(tab)
                    candidatos_aus.append({
                        "item": col,
                        "dimensao": dim,
                        "variavel_demo": col_d,
                        "p_value": p_a,
                        "v_cramer": v_a,
                        "aviso_esperados_baixos": aviso_a,
                    })

    assoc_ausencias = []
    if candidatos_aus:
        for a, pb in zip(candidatos_aus, ajuste_fdr_bh([x["p_value"] for x in candidatos_aus])):
            a["p_bh"] = round(pb, 5)
            if pb < float(opcoes["alpha_sig"]):
                assoc_ausencias.append(a)
        assoc_ausencias.sort(key=lambda x: x["p_bh"])

    psicometria = {}
    alertas_inversao = []
    for dim, cols_b in mapa_dim_itens.items():
        ps = validar_consistencia_dimensao(df_notas_ret[cols_b])
        psicometria[dim] = ps
        for it in ps["itens_alerta_inversao"]:
            alertas_inversao.append({"dimensao": dim, "item": it})

    ESTADO_SESSAO = {
        "registros_originais": registros,
        "df_notas_ret": df_notas_ret,
        "df_demo_ret": df_demo_ret,
        # NA único: máscara de qualquer resposta desconsiderada
        "masks_na_ret": df_notas_ret.isna(),
        "mapeamento": mapeamento,
        "mapa_dim_itens": mapa_dim_itens,
        "info_escala": info_escala,
        "opcoes": opcoes,
        "n_bruto": len(df_bruto),
        "n_retido": n_ret,
        "auditoria_itens": auditoria_itens,
        "associacoes_ausencia": assoc_ausencias,
        "auditoria_demo": auditoria_demo,
        "psicometria_dimensoes": psicometria,
        "itens_acima_corte_na": itens_alerta_na,
        "exclusoes_por_categoria": exclusoes_por_categoria,
        "exclusoes_sigilo": exclusoes_sigilo,
    }

    cats_raras = {c: inf["categorias_abaixo_fusao"] for c, inf in auditoria_demo.items() if inf["categorias_abaixo_fusao"]}

    diagnostico = {
        "meta_fase1": {
            "n_bruto": len(df_bruto),
            "n_retido": n_ret,
            "n_excluidos_por_branco_ou_erro": int(len(df_bruto) - n_ret),
            "n_excluidos_por_excesso_na": int(len(df_bruto) - n_ret),
            "corte_na_resp": float(opcoes["corte_na_resp"]),
            "n_dimensoes": len(mapa_dim_itens),
            "n_afirmativas": n_itens,
            "n_variaveis_demograficas": len(cols_demo),
        },
        "escala_detectada": info_escala,
        "exclusoes_por_categoria": exclusoes_por_categoria,
        "exclusoes_sigilo": exclusoes_sigilo,
        "auditoria_demografica": auditoria_demo,
        "auditoria_ausencias": {
            "itens_alerta_excesso_na": itens_alerta_na,
            "associacoes_significativas_na_demografia": assoc_ausencias,
            "itens": auditoria_itens,
        },
        "psicometria_dimensoes": psicometria,
        "alertas_revisao_humana": {
            "requer_confirmacao_escala": info_escala["requer_confirmacao_usuario"],
            "numeros_fora_da_escala": info_escala["avisos_fora_da_escala"],
            "tokens_texto_nao_reconhecidos": info_escala["tokens_nao_reconhecidos"],
            "possiveis_itens_nao_invertidos": alertas_inversao,
            "itens_excesso_nao_se_aplica": itens_alerta_na,
            "categorias_demograficas_abaixo_fusao": cats_raras,
            "requer_atencao": bool(
                info_escala["requer_confirmacao_usuario"]
                or info_escala["avisos_fora_da_escala"]
                or alertas_inversao
                or itens_alerta_na
                or cats_raras
            ),
        },
        "parametros_atuais": opcoes,
    }
    return json.dumps(sanitizar_json(diagnostico))


def executar_fase2_agrupamentos(payload_json):
    global ESTADO_SESSAO
    entrada = json.loads(payload_json) if payload_json else {}

    if entrada.get("dados") is not None or not ESTADO_SESSAO:
        executar_fase1_diagnostico(json.dumps(entrada), faixa_progresso=(41, 44))
    elif entrada.get("opcoes"):
        novas = entrada["opcoes"]
        mudou_base = any(
            k in novas and novas[k] is not None
            for k in (
                "escalaConfig", "itensInvertidosExtras", "fusoesDemograficas", "corte_na_resp",
                "n_min_lgpd", "corte_na_item", "n_min_fusao_demo", "min_respostas_validas_resp",
            )
        )
        mescladas = parametrizar_opcoes({**ESTADO_SESSAO["opcoes"], **novas})
        ESTADO_SESSAO["opcoes"] = mescladas
        if mudou_base:
            executar_fase1_diagnostico(json.dumps({
                "dados": ESTADO_SESSAO["registros_originais"],
                "mapeamento": ESTADO_SESSAO["mapeamento"],
                "opcoes": mescladas,
            }), faixa_progresso=(41, 44))

    opcoes = ESTADO_SESSAO["opcoes"]
    rng = np.random.default_rng(int(opcoes["semente"]))
    info_escala = ESTADO_SESSAO["info_escala"]
    s_min, s_max = info_escala["min"], info_escala["max"]
    n_min_lgpd = int(opcoes["n_min_lgpd"])
    alpha_sig = float(opcoes["alpha_sig"])

    itens_excluidos = set((entrada.get("opcoes") or {}).get("itensExcluidos") or opcoes.get("itensExcluidos") or [])
    mapa_todas = ESTADO_SESSAO["mapa_dim_itens"]
    mapa_escolhidas = resolver_selecao_fatores(mapa_todas, opcoes.get("dimensoesSelecionadas"))
    mapa_ativos = {
        dim: [c for c in cols if c not in itens_excluidos]
        for dim, cols in mapa_escolhidas.items()
    }
    mapa_ativos = {d: c for d, c in mapa_ativos.items() if c}
    if not mapa_ativos:
        raise ValueError("Todas as afirmativas foram excluídas. Mantenha ao menos uma dimensão ativa.")

    # Registro da escolha de fatores, para constar no relatório
    psico_todas = ESTADO_SESSAO["psicometria_dimensoes"]
    selecao_fatores = {
        "todos_os_fatores": len(mapa_ativos) == len(mapa_todas),
        "n_disponiveis": len(mapa_todas),
        "n_usados": len(mapa_ativos),
        "usados": list(mapa_ativos.keys()),
        "nao_usados": [
            {
                "fator": d,
                "motivo": "não escolhido para a rodada" if d not in mapa_escolhidas else "todas as afirmativas retiradas",
                "alfa_cronbach": psico_todas[d]["alfa_cronbach"],
            }
            for d in mapa_todas if d not in mapa_ativos
        ],
        "motivo_informado": opcoes.get("motivoSelecaoDimensoes"),
    }

    cols_ativas = [c for cols in mapa_ativos.values() for c in cols]

    emitir_progresso("Calculando notas das dimensões na escala original...", 45)

    df_notas = ESTADO_SESSAO["df_notas_ret"][cols_ativas].copy()
    masks_na = ESTADO_SESSAO["masks_na_ret"][cols_ativas].copy()
    df_demo = ESTADO_SESSAO["df_demo_ret"].copy()

    escores_med, escores_mdn, escores_pomp = calcular_escores_dimensoes(
        df_notas, mapa_ativos, info_escala, float(opcoes["min_itens_dim"])
    )

    m_valido = ~escores_med.isna().all(axis=1)
    escores_med = escores_med.loc[m_valido].reset_index(drop=True)
    escores_mdn = escores_mdn.loc[m_valido].reset_index(drop=True)
    escores_pomp = escores_pomp.loc[m_valido].reset_index(drop=True)
    df_notas = df_notas.loc[m_valido].reset_index(drop=True)
    masks_na = masks_na.loc[m_valido].reset_index(drop=True)
    df_demo = df_demo.loc[m_valido].reset_index(drop=True)
    n_analise = len(escores_med)

    # Indicadores gerais da instituição
    consenso_inst = calcular_consenso_adm(df_notas, np.arange(n_analise), mapa_ativos, info_escala)
    media_resp = df_notas.mean(axis=1) if opcoes["metodoMedia"] == "itens_dimensao" else escores_med.mean(axis=1)
    corte_fav = info_escala["corte_favoravel"]

    if opcoes["metodoPercentual"] == "proporcional":
        vals_t = df_notas.to_numpy(dtype=float)
        vals_t = vals_t[~np.isnan(vals_t)]
        pct_global = float(np.mean(vals_t >= corte_fav) * 100.0) if len(vals_t) > 0 else 0.0
    else:
        pct_global = float(((media_resp.mean() - s_min) / max(s_max - s_min, 1e-9)) * 100.0)

    resumo_dims = {}
    for dim, cols_d in mapa_ativos.items():
        vm = escores_med[dim].dropna().to_numpy()
        vmd = escores_mdn[dim].dropna().to_numpy()
        q25, q75 = np.percentile(vm, [25, 75]) if len(vm) > 0 else (0.0, 0.0)
        poucas = 0 < len(vm) < n_min_lgpd
        it_v = df_notas[cols_d].to_numpy(dtype=float)
        it_v = it_v[~np.isnan(it_v)]
        resumo_dims[dim] = {
            "n_validos": int(len(vm)),
            "media": round(float(np.mean(vm)), 3) if len(vm) > 0 else None,
            "mediana": round(float(np.median(vmd)), 3) if len(vmd) > 0 else None,
            "iiq": round(float(q75 - q25), 3),
            "pomp": round(float(escores_pomp[dim].mean()), 2),
            "percentual_favoravel": round(float(np.mean(it_v >= corte_fav) * 100.0), 2) if len(it_v) > 0 else None,
            "concordancia_global": consenso_inst["por_dimensao"].get(dim),
            # Recalculado só com as afirmativas mantidas (após itensExcluidos)
            "psicometria": validar_consistencia_dimensao(df_notas[cols_d]),
        }
        # Sigilo: fator respondido por menos de n_min_lgpd pessoas em toda a base
        if poucas:
            for campo in ("n_validos", "media", "mediana", "iiq", "pomp", "percentual_favoravel", "concordancia_global"):
                resumo_dims[dim][campo] = None
        resumo_dims[dim]["oculto_por_sigilo"] = poucas

    emitir_progresso("Executando Via Demográfica (Kruskal-Wallis e Árvore de Decisão)...", 65)

    kruskal_demo = analisar_demografia_kruskal(escores_med, escores_mdn, df_demo, alpha_sig, n_min_lgpd)
    D2_arvore = matriz_distancia_arvore(escores_med, info_escala)
    arvore_json, folhas_brutas, rotulos_folha = arvore_decisao_permutacional(
        D2_arvore, df_demo, minbucket=n_min_lgpd, alpha_sig=alpha_sig, rng=rng, n_perm=int(opcoes["n_perm"])
    )

    del D2_arvore
    gc.collect()

    emitir_progresso("Calculando perfis de percepção (exploratórios)...", 82)

    # Gower só é calculada depois de liberar a matriz da árvore (menos memória ao mesmo tempo)
    D_gower = matriz_distancia_gower(escores_med, info_escala)

    sol_pam = agrupar_percepcoes_pam(
        escores_med, D_gower, info_escala, int(opcoes["k_min"]), int(opcoes["k_max"]), n_min_lgpd, rng, opcoes.get("kForcadoNivel")
    )
    cruzamento_clusters, marcadores_clusters = cruzar_clusters_com_demografia(
        sol_pam["rotulos"], df_demo, n_min_lgpd, alpha_sig
    )

    emitir_progresso("Consolidando indícios de microclima e painel de ressalvas...", 92)

    microclimas_destaque = []
    outros_grupos = []

    # 1. Síntese das Folhas da Árvore Demográfica (Via 4A)
    folhas_detalhadas = []
    arvore_dividiu = len(folhas_brutas) > 1
    n_min_fator = max(int(opcoes["n_min_fator"]), n_min_lgpd)
    arred_folhas = fatores_com_grupo_oculto(
        [np.array(f["indices_internos"], dtype=int) for f in folhas_brutas], escores_med, n_min_fator
    )
    for f in folhas_brutas:
        idx_f = np.array(f["indices_internos"], dtype=int)
        prop_f = f["n"] / float(max(n_analise, 1))
        eh_maioria = bool(arvore_dividiu and prop_f > 0.65)

        cons_f, perf_f, chk_f = perfilar_e_gerar_ressalvas(
            idx_f, "arvore", df_notas, masks_na, escores_med, escores_mdn, escores_pomp,
            mapa_ativos, info_escala, opcoes, eh_maioria_referencia=eh_maioria,
            dims_arredondar=arred_folhas,
        )

        vars_regra = sorted({str(r).split(" ∈ [", 1)[0] for r in (f.get("regras_lista") or [])})
        sufixo = " Interseccional" if len(vars_regra) >= 2 else ""

        if not arvore_dividiu:
            tipologia = "População geral (sem divisão demográfica significativa)"
            chk_f["grau_evidencia"] = "Não se aplica (sem divisão demográfica)"
            chk_f["aprovado_todas_travas"] = False
        elif eh_maioria:
            tipologia = "Maioria institucional (grupo de referência)"
        else:
            tipologia = f"Grupo demográfico{sufixo}: {chk_f['grau_evidencia']}"

        obj_f = {
            "id_grupo": f["id_folha"],
            "origem": "Via Demográfica (Árvore de Decisão)",
            "regra_definicao": f["regra"],
            "n": f["n"],
            "percentual_amostra": round(prop_f * 100.0, 2),
            "concordancia": cons_f,
            "perfil": perf_f,
            "checklist_homologacao": chk_f,
            "ressalvas": chk_f["ressalvas"],
            "grau_evidencia": chk_f["grau_evidencia"],
            "tipologia_diagnostica": tipologia,
        }
        folhas_detalhadas.append(obj_f)
        if arvore_dividiu:
            (microclimas_destaque if chk_f["aprovado_todas_travas"] else outros_grupos).append(obj_f)

    # 2. Síntese dos Clusters de Percepção (Via 4B)
    clusters_detalhados = []
    arred_clusters = fatores_com_grupo_oculto(
        [np.where(sol_pam["rotulos"] == c)[0] for c in range(sol_pam["k_otimo"])], escores_med, n_min_fator
    )
    for cid in range(sol_pam["k_otimo"]):
        idx_c = np.where(sol_pam["rotulos"] == cid)[0]
        nome_c = f"C{cid + 1}"
        cons_c, perf_c, chk_c = perfilar_e_gerar_ressalvas(
            idx_c, "cluster", df_notas, masks_na, escores_med, escores_mdn, escores_pomp,
            mapa_ativos, info_escala, opcoes, silhueta_global=sol_pam["silhueta_media"],
            dims_arredondar=arred_clusters,
        )
        marcadores = marcadores_clusters.get(nome_c, [])

        # Clusters são sempre exploratórios: descrevem perfis, não indicam microclima.
        if marcadores:
            tipologia_c = "Perfil de percepção com concentração demográfica (exploratório)"
        else:
            tipologia_c = "Perfil de percepção sem concentração demográfica (exploratório)"

        obj_c = {
            "id_grupo": f"{nome_c}_Percepcao",
            "codigo_curto": nome_c,
            "origem": "Via de Percepção (Clusters PAM / Gower)",
            "n": int(len(idx_c)),
            "percentual_amostra": round((len(idx_c) / float(max(n_analise, 1))) * 100.0, 2),
            "silhueta_media_cluster": round(float(np.mean(sol_pam["silhueta_individual"][idx_c])), 4) if len(idx_c) > 0 else 0.0,
            "silhueta_classificacao": classificar_silhueta(float(np.mean(sol_pam["silhueta_individual"][idx_c])) if len(idx_c) > 0 else None),
            "marcadores_demograficos_super_representados": marcadores,
            "concordancia": cons_c,
            "perfil": perf_c,
            "checklist_homologacao": chk_c,
            "ressalvas": chk_c["ressalvas"],
            "grau_evidencia": chk_c["grau_evidencia"],
            "tipologia_diagnostica": tipologia_c,
        }
        clusters_detalhados.append(obj_c)
        # Clusters não entram na lista de indícios de microclima (apenas exploração).

    # Confirmação cruzada entre as vias (substitui o índice de Rand):
    # para cada grupo da árvore, o resíduo de Haberman mostra em quais perfis de percepção
    # ele aparece MAIS do que o esperado ao acaso (z >= 1,96). Células com menos de
    # n_min_lgpd pessoas ficam ocultas, junto com as que permitiriam deduzi-las por subtração.
    tab_df = pd.crosstab(
        pd.Series(rotulos_folha, name="Folha"),
        pd.Series([f"C{c + 1}" for c in sol_pam["rotulos"]], name="Cluster"),
    )
    tab_np = tab_df.to_numpy(dtype=float)
    p_vias, v_vias, aviso_vias = teste_qui_quadrado_ou_fisher(tab_np) if arvore_dividiu else (1.0, 0.0, False)
    z_vias, _, _ = residuos_haberman(tab_np) if tab_np.size else (np.zeros_like(tab_np), None, None)
    mask_vias = ocultar_tabela_cruzada(tab_np, n_min_lgpd, np.tile(tab_np.sum(axis=0) < n_min_lgpd, (tab_np.shape[0], 1)))
    tab_vias = {
        str(col_c): {
            str(idx_f): (None if mask_vias[i_f, j_c] else int(tab_np[i_f, j_c]))
            for i_f, idx_f in enumerate(tab_df.index)
        }
        for j_c, col_c in enumerate(tab_df.columns)
    }
    residuos_vias = {}
    concentracoes_vias = {}
    for i_f, fol in enumerate(tab_df.index):
        residuos_vias[str(fol)] = {}
        lista_conc = []
        for j_c, cl in enumerate(tab_df.columns):
            v_cel = int(tab_np[i_f, j_c])
            z_v = float(z_vias[i_f, j_c])
            oculto = bool(mask_vias[i_f, j_c])
            residuos_vias[str(fol)][str(cl)] = None if oculto else round(z_v, 3)
            # A concentração é informada mesmo com a célula oculta, mas sem o z e sem o número de pessoas
            if arvore_dividiu and z_v >= 1.96 and tab_np[:, j_c].sum() >= n_min_lgpd:
                lista_conc.append({
                    "perfil_percepcao": str(cl),
                    "z_haberman": None if oculto else round(z_v, 3),
                    "n": None if oculto else v_cel,
                    "oculto_por_sigilo": oculto,
                    "_z": z_v,
                })
        lista_conc.sort(key=lambda x: -x["_z"])
        concentracoes_vias[str(fol)] = [{k: v for k, v in x.items() if k != "_z"} for x in lista_conc]

    # Contagens demográficas da base analisada (não da base bruta: a diferença entre as duas
    # revelaria o perfil dos excluídos), com sigilo contra dedução pelo total.
    auditoria_demo_final = {}
    for col_d in df_demo.columns:
        conts_d = {str(k): int(v) for k, v in df_demo[col_d].value_counts().items()}
        auditoria_demo_final[col_d] = {
            "contagens": ocultar_contagens(conts_d, n_min_lgpd),
            "n_categorias": len(conts_d),
            "categorias_abaixo_fusao": [k for k, c in conts_d.items() if c < int(opcoes["n_min_fusao_demo"])],
            "categorias_alerta_lgpd": [k for k, c in conts_d.items() if int(opcoes["n_min_fusao_demo"]) <= c < n_min_lgpd],
        }

    auditoria_itens_final = {
        col: {**inf, "usado_na_rodada": col in set(cols_ativas)}
        for col, inf in ESTADO_SESSAO["auditoria_itens"].items()
    }

    exportacao = montar_exportacao_completa(
        kruskal_demo, resumo_dims, psico_todas, mapa_todas, itens_excluidos, opcoes
    )

    # Microdados individuais NÃO são exportados: a combinação das variáveis demográficas
    # com as notas pode identificar pessoas, mesmo com categorias suprimidas uma a uma.
    microdados = []

    resultado_final = {
        "meta": {
            "versao_motor": "4.2.2",
            "n_bruto": ESTADO_SESSAO["n_bruto"],
            "n_valido_analise": n_analise,
            "escala": info_escala,
            "itens_excluidos_agrupamento": sorted(list(itens_excluidos)),
            "selecao_fatores": selecao_fatores,
            "microdados_incluidos": False,
            "aviso_base_grande": (
                f"Base com {n_analise} respondentes: no navegador o processamento pode levar vários "
                "minutos e exigir muita memória. Se travar, feche outras abas e tente novamente."
                if n_analise > 3000 else None
            ),
            "opcoes_calculo": opcoes,
        },
        "clima_geral": {
            "indice_global": {
                "media": round(float(media_resp.mean()), 3),
                "mediana": round(float(media_resp.median()), 3),
                "iiq": round(float(media_resp.quantile(0.75) - media_resp.quantile(0.25)), 3),
                "percentual": round(pct_global, 2),
                "concordancia_institucional": {
                    "adm_medio": consenso_inst["adm_medio"],
                    "corte_adm_escala": consenso_inst["corte_adm_escala"],
                    "consenso_interno_ok": consenso_inst["consenso_interno_ok"],
                },
            },
            "dimensoes": resumo_dims,
        },
        "auditoria_qualidade": {
            "demografia": auditoria_demo_final,
            "ausencias_associadas_demografia": ESTADO_SESSAO["associacoes_ausencia"],
            "itens": auditoria_itens_final,
            "exclusoes_por_categoria": ESTADO_SESSAO.get("exclusoes_por_categoria", {}),
            "exclusoes_sigilo": ESTADO_SESSAO.get("exclusoes_sigilo"),
            "corte_na_resp": float(opcoes["corte_na_resp"]),
        },
        "demografia": kruskal_demo,
        "via_supervisionada_4a": {
            "arvore_estrutura": arvore_json,
            "folhas_grupos": folhas_detalhadas,
        },
        "via_nao_supervisionada_4b": {
            "nivel": {
                "k_otimo": sol_pam["k_otimo"],
                "silhueta_media": sol_pam["silhueta_media"],
                "silhueta_classificacao": classificar_silhueta(sol_pam["silhueta_media"]),
                "curva_selecao_k": sol_pam["curva_selecao_k"],
                "clusters": clusters_detalhados,
                "cruzamento_demografico": cruzamento_clusters,
            },
        },
        "triangulacao_homologacao": {
            "tabela_cruzada_folhas_vs_clusters": tab_vias,
            "residuos_haberman_folhas_vs_clusters": residuos_vias,
            "concentracao_folhas_em_perfis": concentracoes_vias,
            "associacao_folhas_vs_clusters": {
                "p_value": p_vias,
                "v_cramer": v_vias,
                "aviso_esperados_baixos": aviso_vias,
            },
            "criterios_aplicados": {
                "adm_max_escala": consenso_inst["corte_adm_escala"],
                "delta_cliff_min": float(opcoes["corte_delta_cliff"]),
                "n_min_lgpd": n_min_lgpd,
                "n_min_fator": n_min_fator,
                "corte_silhueta": float(opcoes.get("corte_silhueta", 0.25)),
                "concordancia_obrigatoria": True,
                "clusters_entram_como_microclima": False,
            },
            "total_climas_homologados": len(microclimas_destaque),
            "climas_de_grupo_homologados": microclimas_destaque,
            "grupos_candidatos_rejeitados": outros_grupos,
        },
        "exportacao_completa": exportacao,
        "dados_com_clusters": microdados,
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
            mensagem: "Iniciando ambiente analítico local (Pyodide v0.27.2)...",
            progresso: 10,
        });

        const pyodide = await loadPyodide({ indexURL: PYODIDE_INDEX_URL });

        self.postMessage({
            type: "STATUS",
            mensagem: "Carregando bibliotecas matemáticas (NumPy, SciPy, Pandas, Scikit-Learn)...",
            progresso: 25,
        });

        await pyodide.loadPackage(PACOTES_CIENTIFICOS);

        pyodide.globals.set("reportar_progresso_js", (mensagem, progresso) => {
            self.postMessage({ type: "STATUS", mensagem, progresso });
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
            pyodide.globals.set("_payload_json_str", JSON.stringify(payload));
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
            pyodide.globals.set("_payload_json_str", JSON.stringify(payload));
            const resultadoStr = await pyodide.runPythonAsync(
                "executar_fase2_agrupamentos(_payload_json_str)"
            );
            pyodide.globals.delete("_payload_json_str");

            self.postMessage({
                type: "STATUS",
                mensagem: "Diagnóstico concluído!",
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
