# ==============================================================================
# EXECUTAR TUDO
# ------------------------------------------------------------------------------
# Abra este arquivo no RStudio, ajuste a pasta de trabalho para a pasta scripts-R
# (Session > Set Working Directory > To Source File Location) e clique em "Source".
# Os resultados vão para a pasta "saida", um CSV por etapa.
# ==============================================================================

# No RStudio, tenta ir sozinho para a pasta deste arquivo
if (!file.exists("R/00_configuracao.R") && requireNamespace("rstudioapi", quietly = TRUE)) {
  try(setwd(dirname(rstudioapi::getSourceEditorContext()$path)), silent = TRUE)
}

source("R/00_configuracao.R", encoding = "UTF-8")
source("R/funcoes_basicas.R", encoding = "UTF-8")
source("R/01_ler_planilhas.R", encoding = "UTF-8")       # lê e confere as planilhas
source("R/02_preparacao.R", encoding = "UTF-8")          # inversão, exclusão >50% NA, auditoria
source("R/03_clima_geral.R", encoding = "UTF-8")         # notas, % favorável, AD_M, alfa
source("R/04_kruskal_wallis.R", encoding = "UTF-8")      # categorias demográficas
source("R/05_arvore.R", encoding = "UTF-8")              # árvore por permutação
source("R/06_indicios.R", encoding = "UTF-8")            # grau do indício por grupo
source("R/07_perfis_percepcao.R", encoding = "UTF-8")    # perfis exploratórios
source("R/08_comparacao_climalens.R", encoding = "UTF-8") # lado a lado com o ClimaLens

message("Concluído. Resultados na pasta '", config$pasta_saida, "'.")
