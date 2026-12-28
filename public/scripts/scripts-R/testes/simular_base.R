# ==============================================================================
# SIMULAR UMA BASE DE TESTE (dados fictícios)
# ------------------------------------------------------------------------------
# Gera uma planilha no formato esperado pelos scripts, com um grupo plantado
# ("Unidade C" com notas mais baixas e concordantes em 2 dimensões), para treinar
# a leitura dos resultados. Uso: Rscript testes/simular_base.R [n] [semente] [pasta]
# ==============================================================================

args <- commandArgs(trailingOnly = TRUE)
n <- if (length(args) >= 1) as.integer(args[1]) else 200
semente <- if (length(args) >= 2) as.integer(args[2]) else 1
pasta <- if (length(args) >= 3) args[3] else "modelos"
efeito <- if (length(args) >= 4) as.numeric(args[4]) else 1.2
set.seed(semente)

n_dim <- 8; itens_por_dim <- 4
dimensoes <- c("Liderança", "Comunicação", "Reconhecimento", "Condições de trabalho",
               "Relacionamento", "Desenvolvimento", "Autonomia", "Satisfação")[1:n_dim]

demo <- data.frame(
  id = seq_len(n),
  unidade = sample(c("Unidade A", "Unidade B", "Unidade C", "Unidade D", "Unidade E"), n, TRUE, c(.35, .25, .15, .15, .10)),
  sexo = sample(c("Feminino", "Masculino"), n, TRUE),
  faixa_etaria = sample(c("Até 30", "31 a 40", "41 a 50", "Acima de 50"), n, TRUE),
  vinculo = sample(c("Efetivo", "Requisitado", "Comissionado"), n, TRUE, c(.7, .2, .1)),
  escolaridade = sample(c("Médio", "Superior", "Pós-graduação"), n, TRUE, c(.15, .45, .40)),
  stringsAsFactors = FALSE)
demo$sexo[sample(n, 3)] <- ""   # alguns em branco

itens <- data.frame(item = sprintf("Q%02d", seq_len(n_dim * itens_por_dim)),
                    dimensao = rep(dimensoes, each = itens_por_dim), invertida = "nao", excluir = "nao")
itens$invertida[c(3, 14)] <- "sim"

grupo <- demo$unidade == "Unidade C"
nivel_pessoa <- rnorm(n, 0, 0.5)
dados <- demo
for (j in seq_len(nrow(itens))) {
  d <- match(itens$dimensao[j], dimensoes)
  latente <- 3.6 + nivel_pessoa + rnorm(n, 0, 0.9)
  if (d %in% c(2, 5)) {   # grupo plantado: mais baixo e mais concordante
    latente[grupo] <- 3.6 - efeito + rnorm(sum(grupo), 0, 0.35)
  }
  x <- pmin(5, pmax(1, round(latente)))
  if (itens$invertida[j] == "sim") x <- 6 - x
  x <- as.character(x)
  x[runif(n) < 0.05] <- ""            # 5% de NA
  dados[[itens$item[j]]] <- x
}
# Alguns respondentes com muito NA (serão excluídos pela regra dos 50%)
for (i in sample(n, max(2, n %/% 50))) dados[i, itens$item[sample(nrow(itens), 20)]] <- ""

dir.create(pasta, showWarnings = FALSE, recursive = TRUE)
write.table(dados, file.path(pasta, "dados_modelo.csv"), sep = ";", row.names = FALSE, quote = FALSE, fileEncoding = "UTF-8")
write.table(itens, file.path(pasta, "itens_modelo.csv"), sep = ";", row.names = FALSE, quote = FALSE, fileEncoding = "UTF-8")
message("Base simulada gravada em ", pasta)
