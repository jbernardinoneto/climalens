# ==============================================================================
# 00 - CONFIGURAÇÃO
# ------------------------------------------------------------------------------
# Aqui ficam TODOS os ajustes da análise. Os valores abaixo são os mesmos que o
# ClimaLens (motor 4.2.3) usa por padrão. Para comparar os dois caminhos, mude
# apenas os caminhos das planilhas e a escala do questionário.
# ==============================================================================

config <- list(

  # --- Planilhas de entrada (CSV ou XLSX) -------------------------------------
  # Uma linha por respondente; colunas demográficas + uma coluna por afirmativa.
  arquivo_dados = "modelos/dados_modelo.csv",
  # Uma linha por afirmativa: item, dimensao, invertida (sim/nao), excluir (sim/nao).
  arquivo_itens = "modelos/itens_modelo.csv",
  # Se for XLSX, informe a aba (nome ou número). Em CSV, é ignorado.
  aba_dados = 1,
  aba_itens = 1,

  # Colunas demográficas. Se ficar NULL, o script usa todas as colunas que NÃO
  # estão na tabela de itens (exceto a coluna "id", se existir).
  colunas_demograficas = NULL,
  coluna_id = "id",

  # --- Escala do questionário (obrigatória) ------------------------------------
  # Ex.: escala de 1 a 5 -> escala_min = 1, escala_max = 5.
  escala_min = 1,
  escala_max = 5,
  # Nota a partir da qual a resposta é "favorável". NULL = regra do ClimaLens:
  # parte inteira do ponto médio + 1 (escala 1-5 -> 4; escala 1-6 -> 4; 0-10 -> 6).
  corte_favoravel = NULL,

  # --- Regras do método (iguais às do ClimaLens) -------------------------------
  corte_na_resp = 0.50,        # exclui quem tem MAIS de 50% de NA
  min_respostas_validas = 2,   # e quem tem menos de 2 respostas válidas
  min_itens_dim = 0.50,        # nota da dimensão exige metade dos itens respondidos
  corte_na_item = 0.20,        # alerta para item com mais de 20% de NA
  n_min_sigilo = 10,           # nenhum grupo ou célula com menos de 10 pessoas
  n_min_categoria = 5,         # categorias com menos de 5 pessoas ficam fora dos testes
  n_min_fator = 10,            # fator só é avaliado num grupo com 10 ou mais notas válidas
  alpha = 0.05,                # nível de significância
  corte_delta_cliff = 0.33,    # efeito a partir de "moderado"
  prop_referencia = 0.65,      # folha com mais de 65% da amostra = grupo de referência
  n_perm = 1999,               # sorteios do teste da árvore
  prof_max_arvore = 3,         # no máximo 3 divisões em sequência
  k_min = 2,
  k_max = 5,                   # testa de 2 a 5 perfis de percepção
  # A silhueta é lida em quatro faixas (forte, razoável, fraca, sem estrutura).
  k_forcado = NULL,            # para forçar um número de perfis (ex.: 3)
  semente = 2026,              # semente dos sorteios (resultados reprodutíveis no R)

  # --- Escolha dos fatores da rodada -------------------------------------------
  # NULL = todos os fatores. Para uma rodada com só alguns, liste os nomes, ex.:
  # dimensoes_selecionadas = c("Liderança", "Comunicação"),
  # O corte de 50% de NA continua sobre o questionário inteiro.
  dimensoes_selecionadas = NULL,
  motivo_selecao = NULL,       # texto livre, só para registro

  # --- Saída -------------------------------------------------------------------
  pasta_saida = "saida",
  # Planilha com os números digitados da tela do ClimaLens (ver 08_comparacao).
  arquivo_climalens = "climalens_digitado.csv"
)

# Uso avançado (testes): se existir uma lista 'config_extra', ela substitui itens acima.
if (exists("config_extra")) config[names(config_extra)] <- config_extra
