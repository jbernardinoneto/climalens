# Roda os scripts R numa base e compara com o motor Python do ClimaLens.
# Uso: Rscript testes/comparar_com_python.R dados.csv itens.csv climalens.csv pasta_saida [min] [max]
a <- commandArgs(trailingOnly = TRUE)
config_extra <- list(arquivo_dados = a[1], arquivo_itens = a[2], arquivo_climalens = a[3], pasta_saida = a[4])
if (length(a) >= 6) { config_extra$escala_min <- as.numeric(a[5]); config_extra$escala_max <- as.numeric(a[6]) }
source("executar_tudo.R", encoding = "UTF-8")
