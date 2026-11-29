import { loadPyodide } from "https://cdn.jsdelivr.net/pyodide/v0.25.0/full/pyodide.mjs";

let motorPyodide = null;

self.onmessage = async (event) => {
  const { tipo, payload } = event.data;

  if (tipo === 'INICIAR_ANALISE') {
    try {
      const { dados, mapeamento } = payload;

      if (!motorPyodide) {
        self.postMessage({ type: 'STATUS', mensagem: 'Iniciando ambiente analítico...', progresso: 10 });
        motorPyodide = await loadPyodide();
        self.postMessage({ type: 'STATUS', mensagem: 'Carregando bibliotecas matemáticas do Python...', progresso: 30 });
        await motorPyodide.loadPackage(["pandas", "numpy", "scipy"]);
      }

      self.postMessage({ type: 'STATUS', mensagem: 'Passo 1/3: Validando escalas e matrizes de distância...', progresso: 50 });

      motorPyodide.globals.set("dados_js", dados);
      motorPyodide.globals.set("mapeamento_js", mapeamento);

      const scriptPython = `
import pandas as pd
import numpy as np
from scipy.stats import kruskal
import json
import random

# CONGELAMENTO DE ALEATORIEDADE (REPRODUTIBILIDADE)
np.random.seed(42)
random.seed(42)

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

# 1. Preparação de Dados e Limpeza Demográfica
dados_raw = dados_js.to_py()
map_dict = mapeamento_js.to_py()
df = pd.DataFrame(dados_raw)

total_populacao_bruta = len(df)
colunas_demo = []
dim_map = {}

for col, info in map_dict.items():
    if info['tipo'] == 'demo':
        colunas_demo.append(col)
        # Limpa espaços em branco soltos antes de aplicar agrupamentos
        df[col] = df[col].replace(r'^\\s*$', np.nan, regex=True)
        if 'agrupamentos' in info and info['agrupamentos']:
            df[col] = df[col].replace(info['agrupamentos'])
    elif info['tipo'] == 'dim':
        dim_nome = info['valor']
        if dim_nome not in dim_map:
            dim_map[dim_nome] = []
        dim_map[dim_nome].append(col)

todas_colunas_questoes = [col for cols in dim_map.values() for col in cols]
for col in todas_colunas_questoes:
    df[col] = pd.to_numeric(df[col], errors='coerce')

# 1.1 Alfa de Cronbach e Cálculo dos Escores por Dimensão
colunas_dim_agrupadas = []
alfa_cronbach_resultados = {}

for dim_nome, cols in dim_map.items():
    df_itens = df[cols]
    k = len(cols)
    
    if k > 1:
        df_clean = df_itens.dropna()
        if len(df_clean) > 1:
            item_vars = df_clean.var(ddof=1)
            t_var = df_clean.sum(axis=1).var(ddof=1)
            if t_var > 0:
                alfa = (k / (k - 1)) * (1 - (item_vars.sum() / t_var))
                alfa = max(0.0, float(alfa))
                alfa_cronbach_resultados[dim_nome] = {"alfa": round(alfa, 3), "itens": k, "n_validos": int(len(df_clean))}
            else:
                alfa_cronbach_resultados[dim_nome] = {"alfa": 0.0, "itens": k, "n_validos": int(len(df_clean))}
        else:
            alfa_cronbach_resultados[dim_nome] = {"alfa": 0.0, "itens": k, "n_validos": 0}
    else:
        alfa_cronbach_resultados[dim_nome] = {"alfa": "N/A", "itens": 1, "n_validos": int(df_itens.dropna().shape[0])}

    df[dim_nome] = df[cols].mean(axis=1, skipna=True).round(2)
    colunas_dim_agrupadas.append(dim_nome)

# 1.2 Panorama Geral do Clima e Matriz de Perfis (Método Descritivo Parcial / Pairwise)
# Mantém respondentes com pelo menos 1 dimensão válida (exclui apenas quem zerou todas)
df_geral = df.dropna(subset=colunas_dim_agrupadas, how='all').reset_index(drop=True)
n_samples_geral = len(df_geral)

escore_individual_geral = df_geral[colunas_dim_agrupadas].mean(axis=1, skipna=True)
media_global = float(round(escore_individual_geral.mean(skipna=True), 2)) if n_samples_geral > 0 and escore_individual_geral.notna().any() else 0.0
dp_global = float(round(escore_individual_geral.std(ddof=1, skipna=True), 2)) if int(escore_individual_geral.notna().sum()) > 1 else 0.0

estatisticas_dimensoes = {}
for dim in colunas_dim_agrupadas:
    serie_dim = df_geral[dim].dropna()
    n_dim = int(len(serie_dim))
    m_dim = float(round(serie_dim.mean(), 2)) if n_dim > 0 else 0.0
    dp_dim = float(round(serie_dim.std(ddof=1), 2)) if n_dim > 1 else 0.0
    estatisticas_dimensoes[dim] = {
        "media": m_dim,
        "dp": dp_dim,
        "n_validos": n_dim,
        "percentual": round((m_dim / 6.0) * 100, 1)
    }

# Constrói matriz enxuta e anônima de respondentes para filtros cruzados na Visão Geral
df_perfis = pd.DataFrame()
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
        lambda v: round(float(v), 2) if (pd.notna(v) and not eh_nao_finito(v)) else None
    )

perfis_respondentes = [
    {k: (None if eh_nao_finito(v) else v) for k, v in row.items()}
    for row in df_perfis.to_dict(orient='records')
]

# 1.3 Filtro Estrito para Análise Multivariada (PERMANOVA exige vetor completo)
df = df.dropna(subset=colunas_dim_agrupadas).reset_index(drop=True)
n_samples = len(df)
n_num = len(colunas_dim_agrupadas)

# 2. Matriz de Distância (Base para PERMANOVA)
dist_matrix = np.zeros((n_samples, n_samples))
num_data = df[colunas_dim_agrupadas].values

if n_num > 0 and n_samples > 0:
    ranges = np.ptp(num_data, axis=0)
    ranges[ranges == 0] = 1
    for i in range(n_num):
        dist_matrix += np.abs(num_data[:, i][:, None] - num_data[:, i]) / ranges[i]
    dist_matrix /= n_num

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

# 3. Análise Supervisionada (PERMANOVA, PERMDISP e Post-Hoc)
resultados_demo = {}

for col in colunas_demo:
    serie_limpa = df[col].replace(r'^\\s*$', np.nan, regex=True)
    valid_mask = serie_limpa.notna().values
    
    # Trava 1: Amostra mínima
    if sum(valid_mask) < 5:
        resultados_demo[col] = {
            "r2": 0.0,
            "p_permanova": 1.0,
            "significativo": False,
            "p_permdisp": 1.0,
            "dispersao_diferente": False,
            "post_hoc": {},
            "categorias": [],
            "medias": {},
            "motivo_exclusao": f"Amostra insuficiente ({int(sum(valid_mask))} resp.)"
        }
        continue
    
    serie_texto = serie_limpa.loc[valid_mask].astype(str).str.strip()
    labels = serie_texto.values
    unique_labels = np.unique(labels)
    
    # Trava 2: Mínimo de 2 grupos para comparação
    if len(unique_labels) < 2:
        cat_unica = str(unique_labels[0]) if len(unique_labels) == 1 else "Nenhuma"
        resultados_demo[col] = {
            "r2": 0.0,
            "p_permanova": 1.0,
            "significativo": False,
            "p_permdisp": 1.0,
            "dispersao_diferente": False,
            "post_hoc": {},
            "categorias": list(map(str, unique_labels)),
            "medias": {},
            "motivo_exclusao": f"Sem variação (apenas '{cat_unica}')"
        }
        continue
    
    D = dist_matrix[valid_mask][:, valid_mask]
    n_val = len(labels)
    k = len(unique_labels)
    
    sst = np.sum(D**2) / n_val
    ssw = 0
    for g in unique_labels:
        idx = np.where(labels == g)[0]
        if len(idx) > 0:
            ssw += np.sum(D[idx][:, idx]**2) / len(idx)
    ssa = sst - ssw
    r2 = ssa / sst if sst > 0 else 0
    
    f_obs = 0 if (ssw == 0 or k == 1 or n_val == k) else (ssa / (k - 1)) / (ssw / (n_val - k))
    
    n_perms = 999
    count_perm = 0
    for _ in range(n_perms):
        perm_labels = np.random.permutation(labels)
        ssw_perm = 0
        for g in unique_labels:
            idx = np.where(perm_labels == g)[0]
            if len(idx) > 0:
                ssw_perm += np.sum(D[idx][:, idx]**2) / len(idx)
        ssa_perm = sst - ssw_perm
        f_perm = 0 if ssw_perm == 0 else (ssa_perm / (k - 1)) / (ssw_perm / (n_val - k))
        if f_perm >= f_obs: count_perm += 1
    p_permanova = (count_perm + 1) / (n_perms + 1)
    
    z_distances = np.zeros(n_val)
    for g in unique_labels:
        idx = np.where(labels == g)[0]
        n_g = len(idx)
        if n_g > 1:
            D_g = D[idx][:, idx]
            sum_d2_ij = np.sum(D_g**2, axis=1) / n_g
            sum_d2_jk = np.sum(D_g**2) / (n_g**2)
            z2 = sum_d2_ij - sum_d2_jk
            z2[z2 < 0] = 0
            z_distances[idx] = np.sqrt(z2)
            
    z_groups = [z_distances[labels == g] for g in unique_labels]
    try:
        _, p_permdisp = kruskal(*z_groups)
    except:
        p_permdisp = 1.0
        
    # Subconjunto alinhado para cálculo seguro do Post-Hoc e médias por grupo
    df_valid = df.loc[valid_mask].copy()
    df_valid['_grupo_limpo'] = labels

    post_hoc = {}
    if p_permanova < 0.05:
        p_raw = []
        dims = []
        for dim in colunas_dim_agrupadas:
            dim_groups = [df_valid.loc[df_valid['_grupo_limpo'] == g, dim].values for g in unique_labels]
            try:
                _, p_val = kruskal(*dim_groups)
                p_raw.append(p_val)
                dims.append(dim)
            except:
                p_raw.append(1.0)
                dims.append(dim)
        
        p_fdr = fdr_correction(p_raw)
        for dim, pr, pfdr in zip(dims, p_raw, p_fdr):
            post_hoc[dim] = {
                "p_raw": float(pr),
                "p_fdr": float(pfdr),
                "significativo": bool(pfdr < 0.05)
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
        "medias": medias_cat
    }

# 4. Retorno Consolidado
resultado = {
    "status": "sucesso",
    "total_populacao": int(n_samples),
    "total_populacao_geral": int(n_samples_geral),
    "total_bruto": int(total_populacao_bruta),
    "demografia": resultados_demo,
    "dimensoes_avaliadas": colunas_dim_agrupadas,
    "media_geral": df[colunas_dim_agrupadas].mean().round(2).to_dict() if n_samples > 0 else {},
    "media_geral_clima": {d: v["media"] for d, v in estatisticas_dimensoes.items()},
    "alfa_cronbach": alfa_cronbach_resultados,
    "panorama_geral": {
        "media_global": media_global,
        "dp_global": dp_global,
        "percentual_global": round((media_global / 6.0) * 100, 1),
        "estatisticas_dimensoes": estatisticas_dimensoes,
        "opcoes_filtros": opcoes_filtros
    },
    "perfis_respondentes": perfis_respondentes
}

json.dumps(resultado, cls=NumpyEncoder, allow_nan=False)
      `;

      self.postMessage({ type: 'STATUS', mensagem: 'Passo 2/3: Executando PERMANOVA (999 permutações) e testes de dispersão...', progresso: 75 });
      const resultadoJSON = await motorPyodide.runPythonAsync(scriptPython);
      self.postMessage({ type: 'STATUS', mensagem: 'Passo 3/3: Finalizando relatório...', progresso: 95 });
      self.postMessage({ type: 'SUCESSO', payload: JSON.parse(resultadoJSON) });

    } catch (erro) {
      self.postMessage({ type: 'ERRO', payload: String(erro) });
    }
  }
};