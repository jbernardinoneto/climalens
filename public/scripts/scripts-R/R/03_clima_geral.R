# ==============================================================================
# 03 - CLIMA GERAL: NOTAS DAS DIMENSÕES, % FAVORÁVEL, AD_M E ALFA DE CRONBACH
# ------------------------------------------------------------------------------
#   - Nota da pessoa na dimensão = média das afirmativas que ela
#     respondeu, na PRÓPRIA escala do questionário. Exige pelo menos metade das
#     afirmativas da dimensão respondidas; senão, a nota fica NA (sem imputar).
#     Média, mediana, IIQ e testes da dimensão partem todos desta mesma nota.
#   - POMP = posição da média na escala, de 0 a 100%.
#   - % favorável = proporção de respostas com nota >= corte favorável.
#   - AD_M = desvio médio das respostas (concordância); referência: opções / 6.
#   - Alfa de Cronbach = consistência interna das afirmativas de cada dimensão.
# ==============================================================================

# Fatores da rodada (config$dimensoes_selecionadas; NULL = todos). Nome que não existe
# ou lista vazia param o script, para a rodada nunca usar fatores diferentes dos escolhidos.
mapa_escolhido <- mapa_dim
if (!is.null(config$dimensoes_selecionadas)) {
  pedidas <- unique(trimws(as.character(config$dimensoes_selecionadas)))
  if (!length(pedidas)) stop("Nenhum fator foi escolhido. Selecione ao menos um fator para a análise.")
  desconhecidas <- sort(setdiff(pedidas, names(mapa_dim)), method = "radix")
  if (length(desconhecidas)) stop("Fator(es) escolhido(s) não encontrado(s) na planilha: ", paste(desconhecidas, collapse = ", "), ".")
  mapa_escolhido <- mapa_dim[names(mapa_dim) %in% pedidas]
}

# Afirmativas marcadas para excluir (coluna 'excluir' da tabela de itens) saem
# daqui em diante, como a opção "itens excluídos" do ClimaLens.
mapa_ativo <- lapply(mapa_escolhido, function(cols) setdiff(cols, itens$item[itens$excluir]))
mapa_ativo <- mapa_ativo[lengths(mapa_ativo) > 0]
if (!length(mapa_ativo)) stop("Todas as afirmativas foram excluídas. Mantenha ao menos uma dimensão ativa.")

# Registro da escolha de fatores
selecao_fatores <- data.frame(
  fator = names(mapa_dim),
  usado = names(mapa_dim) %in% names(mapa_ativo),
  motivo_fora = ifelse(names(mapa_dim) %in% names(mapa_ativo), "",
                       ifelse(names(mapa_dim) %in% names(mapa_escolhido), "todas as afirmativas retiradas", "não escolhido para a rodada")),
  alfa_cronbach_questionario_completo = sapply(names(mapa_dim), function(d) psicometria_completa[[d]]$alfa),
  motivo_informado = if (is.null(config$motivo_selecao)) "" else config$motivo_selecao)
auditoria_itens$usado_na_rodada <- auditoria_itens$item %in% unlist(mapa_ativo)
dims <- names(mapa_ativo)
amp <- max(s_max - s_min, 1e-9)

calcular_escores <- function(notas) {
  media <- data.frame(row.names = seq_len(nrow(notas)))
  for (dim in dims) {
    cols <- mapa_ativo[[dim]]
    minimo <- max(1, ceiling(length(cols) * config$min_itens_dim - 1e-9))
    bloco <- as.matrix(notas[, cols, drop = FALSE])
    elegivel <- rowSums(!is.na(bloco)) >= minimo
    m <- rep(NA_real_, nrow(bloco))
    m[elegivel] <- rowMeans(bloco[elegivel, , drop = FALSE], na.rm = TRUE)
    media[[dim]] <- m
  }
  media
}

esc <- calcular_escores(notas_ret)

# Quem ficou sem nota em TODAS as dimensões sai da análise
tem_nota <- rowSums(!is.na(as.matrix(esc))) > 0
notas <- notas_ret[tem_nota, unlist(mapa_ativo), drop = FALSE]
demo <- demo_ret[tem_nota, , drop = FALSE]
escores <- esc[tem_nota, , drop = FALSE]
escores_pomp <- (escores - s_min) / amp * 100
rownames(notas) <- rownames(demo) <- rownames(escores) <- rownames(escores_pomp) <- NULL
n_analise <- nrow(escores)
na_itens <- is.na(as.matrix(notas))   # máscara de NA, usada no perfil dos grupos

# --- Índice global ----------------------------------------------------------------
# Nota de cada pessoa = média das suas notas de dimensão (peso igual por dimensão).
media_pessoa <- rowMeans(as.matrix(escores), na.rm = TRUE)
consenso_inst <- consenso_adm(notas, seq_len(n_analise), mapa_ativo, corte_adm)
indice_global <- data.frame(
  n_bruto = n_bruto, n_retido = n_retido, n_analise = n_analise,
  media = arred(mean(media_pessoa), 3),
  mediana = arred(median(media_pessoa), 3),
  iiq = arred(diff(quantile(media_pessoa, c(0.25, 0.75), names = FALSE)), 3),
  percentual_pomp = arred((mean(media_pessoa) - s_min) / amp * 100, 2),
  adm_medio = arred(consenso_inst$adm_medio),
  corte_adm = corte_adm,
  consenso_ok = consenso_inst$consenso_ok,
  corte_favoravel = corte_fav)

# --- Resumo por dimensão ---------------------------------------------------------
# Sigilo: fator com notas de menos de 10 pessoas em toda a base fica sem números.
resumo_dimensoes <- data.frame()
for (dim in dims) {
  cols <- mapa_ativo[[dim]]
  vm <- escores[[dim]][!is.na(escores[[dim]])]
  it <- as.matrix(notas[, cols, drop = FALSE]); it <- it[!is.na(it)]
  q <- if (length(vm)) quantile(vm, c(0.25, 0.75), names = FALSE) else c(0, 0)
  adm_d <- consenso_inst$por_dimensao[[dim]]
  ir <- if (length(cols) >= 2) correlacao_item_resto(notas[, cols, drop = FALSE]) else data.frame(item = cols, rho = NA, n = NA)
  poucas <- length(vm) > 0 && length(vm) < config$n_min_sigilo
  linha_d <- data.frame(
    dimensao = dim, n_itens = length(cols), n_validos = length(vm),
    media = if (length(vm)) arred(mean(vm), 3) else NA,
    mediana = if (length(vm)) arred(median(vm), 3) else NA,
    iiq = arred(diff(q), 3),
    pomp = arred(mean(escores_pomp[[dim]], na.rm = TRUE), 2),
    percentual_favoravel = if (length(it)) arred(100 * mean(it >= corte_fav), 2) else NA,
    adm = adm_d$adm, concordante = adm_d$homogeneo,
    alfa_cronbach = alfa_cronbach(notas[, cols, drop = FALSE]),
    itens_possivelmente_invertidos = paste(ir$item[!is.na(ir$rho) & ir$rho < -0.05], collapse = ", "),
    oculto_por_sigilo = poucas)
  if (poucas) linha_d[, c("n_validos", "media", "mediana", "iiq", "pomp", "percentual_favoravel", "adm", "concordante")] <- NA
  resumo_dimensoes <- rbind(resumo_dimensoes, linha_d)
}

# Correlação item-resto de TODAS as afirmativas: as da rodada com os valores da rodada;
# as que ficaram fora, com os valores do questionário completo.
correlacoes_itens <- data.frame()
for (dim in names(mapa_dim)) {
  usado_dim <- dim %in% dims
  ir_rodada <- if (usado_dim && length(mapa_ativo[[dim]]) >= 2) correlacao_item_resto(notas[, mapa_ativo[[dim]], drop = FALSE]) else NULL
  alfa_rodada <- if (usado_dim) alfa_cronbach(notas[, mapa_ativo[[dim]], drop = FALSE]) else NA
  for (item in mapa_dim[[dim]]) {
    usado <- usado_dim && !(item %in% itens$item[itens$excluir])
    fonte <- if (usado) ir_rodada else psicometria_completa[[dim]]$item_resto
    r <- if (is.null(fonte)) NULL else fonte[fonte$item == item, ]
    correlacoes_itens <- rbind(correlacoes_itens, data.frame(
      fator = dim, afirmativa = item, usado_na_rodada = usado,
      correlacao_item_resto = if (is.null(r) || !nrow(r)) NA else r$rho,
      n = if (is.null(r) || !nrow(r)) NA else r$n,
      alfa_cronbach_fator = if (usado) alfa_rodada else psicometria_completa[[dim]]$alfa))
  }
}

# Contagens demográficas da base analisada, com sigilo contra dedução pelo total
contagens_demograficas <- data.frame()
for (col in cols_demo) {
  cont <- table(demo[[col]]); cont <- sort(cont, decreasing = TRUE)
  vis <- ocultar_contagens(setNames(as.numeric(cont), names(cont)), config$n_min_sigilo)
  contagens_demograficas <- rbind(contagens_demograficas, data.frame(
    variavel = col, categoria = names(cont), n = unname(vis), oculto_por_sigilo = is.na(vis)))
}

print(indice_global)
print(resumo_dimensoes[, c("dimensao", "media", "percentual_favoravel", "adm", "alfa_cronbach")])
gravar(indice_global, "03_indice_global.csv")
gravar(resumo_dimensoes, "03_resumo_dimensoes.csv")
gravar(correlacoes_itens, "03_correlacao_item_resto.csv")
gravar(selecao_fatores, "03_selecao_fatores.csv")
gravar(contagens_demograficas, "03_contagens_demograficas.csv")
gravar(auditoria_itens, "02_auditoria_itens.csv")   # regravado com a coluna usado_na_rodada
