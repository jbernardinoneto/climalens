# ==============================================================================
# 02 - PREPARAÇÃO: INVERSÃO, EXCLUSÃO DE RESPONDENTES E AUDITORIA DE NA
# ------------------------------------------------------------------------------
# Regras do método:
#   1. Afirmativas invertidas: nota = (mínimo + máximo) - nota. Na escala 1-5,
#      5 vira 1, 4 vira 2 e assim por diante. Assim, nota alta é sempre favorável.
#   2. Exclusão: sai da análise quem tem MAIS de 50% de NA nas afirmativas ou
#      menos de 2 respostas válidas.
#   3. Auditoria: taxa de NA de cada afirmativa e teste se o NA se concentra em
#      alguma categoria demográfica (qui-quadrado/Fisher com ajuste BH).
# ==============================================================================

# --- 1. Inversão ----------------------------------------------------------------
for (item in itens$item[itens$invertida]) {
  notas_todas[[item]] <- (s_min + s_max) - notas_todas[[item]]
}

# --- 2. Exclusão por excesso de NA ---------------------------------------------
taxa_na <- rowMeans(is.na(as.matrix(notas_todas)))
n_validas <- rowSums(!is.na(as.matrix(notas_todas)))
retidos <- taxa_na <= config$corte_na_resp & n_validas >= config$min_respostas_validas

notas_ret <- notas_todas[retidos, , drop = FALSE]
demo_ret <- demo_todas[retidos, , drop = FALSE]
rownames(notas_ret) <- rownames(demo_ret) <- NULL
n_bruto <- nrow(notas_todas); n_retido <- nrow(notas_ret)
message(sprintf("Exclusão: %d de %d respondentes excluídos (mais de %d%% de NA).",
                n_bruto - n_retido, n_bruto, round(100 * config$corte_na_resp)))

# Exclusões por categoria demográfica, com sigilo:
#   - menos de 10 excluídos no total: nenhuma tabela (o cruzamento das variáveis
#     revelaria o perfil de quem foi excluído);
#   - 10 ou mais: a tabela de uma variável só aparece inteira. Se alguma categoria
#     tiver de 1 a 9 excluídos ou mantidos, a variável toda é omitida.
n_exc_total <- sum(!retidos)
exclusoes_categoria <- data.frame()
exclusoes_variaveis_ocultas <- character(0)
exclusoes_motivo <- NA_character_
if (n_exc_total == 0) {
  exclusoes_motivo <- "Nenhum questionário foi excluído."
} else if (n_exc_total < config$n_min_sigilo) {
  exclusoes_variaveis_ocultas <- cols_demo
  exclusoes_motivo <- sprintf("Tabela omitida por sigilo: com menos de %d questionários excluídos, ela revelaria o perfil de quem foi excluído.", config$n_min_sigilo)
} else {
  for (col in cols_demo) {
    cont <- table(demo_todas[[col]])
    cont <- cont[order(-cont)]
    linhas_col <- data.frame()
    segura <- TRUE
    for (cat in names(cont)) {
      n_cat <- as.integer(cont[cat])
      n_exc <- sum(!retidos & demo_todas[[col]] == cat)
      n_ret_cat <- n_cat - n_exc
      if ((n_exc > 0 && n_exc < config$n_min_sigilo) || (n_ret_cat > 0 && n_ret_cat < config$n_min_sigilo)) {
        segura <- FALSE
        break
      }
      linhas_col <- rbind(linhas_col, data.frame(variavel = col, categoria = cat, n_total = n_cat,
                                                 n_excluidos = n_exc, taxa_exclusao = arred(n_exc / n_cat)))
    }
    if (segura) {
      exclusoes_categoria <- rbind(exclusoes_categoria, linhas_col)
    } else {
      exclusoes_variaveis_ocultas <- c(exclusoes_variaveis_ocultas, col)
    }
  }
  if (length(exclusoes_variaveis_ocultas)) {
    exclusoes_motivo <- sprintf("Variáveis omitidas por sigilo (alguma categoria com menos de %d pessoas excluídas ou mantidas).", config$n_min_sigilo)
  }
}
exclusoes_sigilo <- data.frame(n_excluidos_total = n_exc_total,
                               tabela_oculta = length(exclusoes_variaveis_ocultas) > 0 && nrow(exclusoes_categoria) == 0,
                               variaveis_ocultas = paste(exclusoes_variaveis_ocultas, collapse = ", "),
                               motivo = exclusoes_motivo)

# --- Origem das ausências (só para o relatório) ----------------------------------
# Para cada afirmativa, repete os textos que estavam nas células sem nota, do mais ao
# menos frequente. Textos com menos de 10 pessoas vão juntos para "Outros textos"
# (uma resposta escrita livremente pode identificar alguém). Células vazias: "Em
# branco"; números que não são opções da escala: "Fora da escala".
brutos_ret <- dados_brutos[retidos, , drop = FALSE]
fora_ret <- fora_todas[retidos, , drop = FALSE]
eh_vazio <- function(x) { x <- trimws(x); x == "" | tolower(x) %in% c("nan", "none", "null", "undefined") }
origens_ausencia <- data.frame()
for (item in cols_itens) {
  aus <- is.na(notas_todas[retidos, item])
  vals <- brutos_ret[[item]][aus]; fora <- fora_ret[aus, item]
  n_fora <- sum(fora); n_branco <- sum(!fora & eh_vazio(vals))
  textos <- gsub("\\s+", " ", trimws(vals[!fora & !eh_vazio(vals)]))
  linhas_item <- data.frame()
  n_outros <- 0
  if (length(textos)) {
    chave <- tolower(textos)
    for (k in unique(chave)) {
      grafias <- textos[chave == k]
      n <- length(grafias)
      if (n >= config$n_min_sigilo) {
        tab_g <- table(factor(grafias, levels = unique(grafias)))   # empate: a grafia que apareceu primeiro
        linhas_item <- rbind(linhas_item, data.frame(tipo = "texto", texto = names(tab_g)[which.max(tab_g)], n = n))
      } else {
        n_outros <- n_outros + n
      }
    }
    if (nrow(linhas_item)) linhas_item <- linhas_item[order(-linhas_item$n, linhas_item$texto, method = "radix"), ]
  }
  for (tp in c("outros_textos", "branco", "fora_escala")) {
    n <- switch(tp, outros_textos = n_outros, branco = n_branco, fora_escala = n_fora)
    if (n > 0) linhas_item <- rbind(linhas_item, data.frame(tipo = tp, texto = NA, n = n))
  }
  if (nrow(linhas_item)) {
    linhas_item$taxa <- arred(linhas_item$n / n_retido)
    origens_ausencia <- rbind(origens_ausencia, cbind(item = item, linhas_item))
  }
}

# --- 3. Auditoria de NA por afirmativa ------------------------------------------
auditoria_itens <- data.frame()
candidatos_na <- data.frame()
for (dim in names(mapa_dim)) for (item in mapa_dim[[dim]]) {
  x <- notas_ret[[item]]
  v <- x[!is.na(x)]
  tx_na <- if (n_retido > 0) 1 - length(v) / n_retido else 0
  q <- if (length(v)) quantile(v, c(0.25, 0.75), names = FALSE) else c(0, 0)
  auditoria_itens <- rbind(auditoria_itens, data.frame(
    item = item, dimensao = dim, n_validos = length(v),
    taxa_na_total = arred(tx_na),
    alerta_excesso_na = tx_na > config$corte_na_item,
    mediana = if (length(v)) median(v) else NA,
    media = if (length(v)) arred(mean(v), 3) else NA,
    iiq = if (length(v)) diff(q) else NA,
    percentual_favoravel = if (length(v)) arred(100 * mean(v >= corte_fav), 2) else NA))

  # O NA desta afirmativa aparece mais em alguma categoria demográfica?
  ausente <- is.na(x)
  if (sum(ausente) >= 5 && length(v) >= 5) {
    for (col in cols_demo) {
      f <- filtro_categorias(demo_ret[[col]], config$n_min_categoria)
      tab <- table(ausente[f$manter], demo_ret[[col]][f$manter])
      t <- teste_associacao(tab)
      candidatos_na <- rbind(candidatos_na, data.frame(
        item = item, dimensao = dim, variavel_demografica = col,
        p_valor = arred(t$p, 5), v_cramer = arred(t$v_cramer), aviso_esperados_baixos = t$aviso))
    }
  }
}
na_associado_demografia <- candidatos_na
if (nrow(candidatos_na)) {
  na_associado_demografia$p_bh <- arred(ajuste_bh(candidatos_na$p_valor), 5)
  na_associado_demografia <- na_associado_demografia[na_associado_demografia$p_bh < config$alpha, ]
  na_associado_demografia <- na_associado_demografia[order(na_associado_demografia$p_bh), ]
}

# Alfa e correlação item-resto de TODOS os fatores no questionário completo
# (servem para a exportação dos fatores e afirmativas que ficarem fora da rodada)
psicometria_completa <- list()
for (dim in names(mapa_dim)) {
  bloco <- notas_ret[, mapa_dim[[dim]], drop = FALSE]
  psicometria_completa[[dim]] <- list(alfa = alfa_cronbach(bloco),
                                      item_resto = if (ncol(bloco) >= 2) correlacao_item_resto(bloco) else
                                        data.frame(item = colnames(bloco), rho = NA_real_, n = NA_integer_))
}

gravar(exclusoes_categoria, "02_exclusoes_por_categoria.csv")
gravar(exclusoes_sigilo, "02_exclusoes_sigilo.csv")
gravar(origens_ausencia, "02_origem_das_ausencias.csv")
gravar(auditoria_itens, "02_auditoria_itens.csv")
gravar(na_associado_demografia, "02_na_associado_a_demografia.csv")
