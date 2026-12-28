# ==============================================================================
# 05 - ÁRVORE DE DECISÃO POR PERMUTAÇÃO (VIA DEMOGRÁFICA)
# ------------------------------------------------------------------------------
# Ideia: procurar a variável demográfica que melhor separa as pessoas pela forma
# como percebem o clima, considerando TODAS as dimensões ao mesmo tempo.
#
# 1. Distância entre duas pessoas = média, nas dimensões que ambas responderam,
#    da diferença ao quadrado entre suas notas (escala de 0 a 1).
# 2. Em cada nó, para cada variável demográfica, mede-se a "soma de quadrados
#    entre categorias" (SS): quanto da variação total fica ENTRE as categorias.
# 3. Teste por permutação: embaralham-se as categorias 1.999 vezes. O p-valor é a
#    proporção de sorteios com SS igual ou maior que a observada.
#    Categorias com menos de 5 pessoas no nó ficam fora do teste (mas seguem na
#    árvore, acompanhando um dos ramos).
# 4. Escolhe-se a variável de menor p (empate: maior SS por grau de liberdade).
#    Correção de Šidák pelo número de variáveis testadas: p_aj = 1 - (1 - p)^m.
# 5. Divide-se só se p_aj < 0,05 e os dois ramos tiverem pelo menos 10 pessoas.
#    A divisão em dois ramos é a combinação de categorias de maior SS.
# 6. Repete-se em cada ramo, até 3 níveis.
#
# Os sorteios do R não são os mesmos do Python: os p-valores podem variar um pouco
# em relação ao ClimaLens, mas as divisões encontradas devem ser as mesmas.
# ==============================================================================

D2 <- matriz_distancia(escores, s_min, s_max, quadrado = TRUE)

# Matriz "centrada": transforma distâncias em produtos internos (G).
# A soma de quadrados entre grupos sai direto de G.
centrar <- function(D2) {
  m_lin <- rowMeans(D2)
  -0.5 * (D2 - outer(m_lin, rep(1, length(m_lin))) - outer(rep(1, length(m_lin)), m_lin) + mean(D2))
}

# SS entre categorias = soma, em cada categoria c, de (soma de G dentro de c) / n_c
ss_entre <- function(G, cod, n_c) {
  # soma os elementos de G por categoria da linha e depois da coluna (bloco c x c)
  blocos <- rowsum(t(rowsum(G, cod, reorder = TRUE)), cod, reorder = TRUE)
  sum(diag(blocos) / n_c)
}

set.seed(config$semente)
folhas <- list()
rotulo_folha <- rep(NA_character_, n_analise)
cont_no <- 0
nos_arvore <- data.frame()

dividir <- function(indices, regras, prof) {
  cont_no <<- cont_no + 1
  id_no <- paste0("N", cont_no)
  n_no <- length(indices)
  minb <- config$n_min_sigilo

  criar_folha <- function(p_ultimo) {
    id_f <- paste0("F", length(folhas) + 1)
    regra <- if (length(regras)) paste(regras, collapse = " E ") else "População Geral (Nenhuma divisão demográfica significativa)"
    folhas[[id_f]] <<- list(id = id_f, regra = regra, regras = regras, indices = indices)
    rotulo_folha[indices] <<- id_f
    nos_arvore <<- rbind(nos_arvore, data.frame(
      id_no = id_no, tipo = "folha", id_folha = id_f, n = n_no, nivel = prof, regra = regra,
      variavel_divisao = NA, p_ajustado_sidak = NA,
      melhor_p_nao_significativo = if (is.null(p_ultimo)) NA else arred(p_ultimo, 5)))
    invisible(NULL)
  }

  if (n_no < 2 * minb || prof >= config$prof_max_arvore || length(cols_demo) == 0) return(criar_folha(NULL))

  D2_no <- D2[indices, indices, drop = FALSE]
  G_no <- centrar(D2_no)
  if (sum(diag(G_no)) <= 1e-12) return(criar_folha(NULL))

  candidatas <- list()
  for (col in cols_demo) {
    vals <- demo[[col]][indices]
    cats <- ordenar(vals)
    conts <- as.integer(table(factor(vals, levels = cats)))
    if (length(cats) < 2) next
    # Existe ao menos uma divisão com 10 ou mais pessoas de cada lado?
    acum <- head(cumsum(sort(conts, decreasing = TRUE)), -1)
    if (!any(acum >= minb & (n_no - acum) >= minb)) next

    cats_t <- cats[conts >= config$n_min_categoria]
    if (length(cats_t) < 2) next
    m_t <- vals %in% cats_t
    G_t <- if (all(m_t)) G_no else centrar(D2_no[m_t, m_t, drop = FALSE])
    cod <- match(vals[m_t], cats_t)
    n_c <- conts[conts >= config$n_min_categoria]

    ss_obs <- ss_entre(G_t, cod, n_c)
    maiores <- 0
    for (s in seq_len(config$n_perm)) {
      if (ss_entre(G_t, sample(cod), n_c) >= ss_obs - 1e-12) maiores <- maiores + 1
    }
    p_bruto <- (maiores + 1) / (config$n_perm + 1)
    candidatas[[length(candidatas) + 1]] <- list(
      col = col, p = p_bruto, ss_gl = ss_obs / max(length(cats_t) - 1, 1),
      vals = vals, cats = cats, conts = conts)
  }
  if (!length(candidatas)) return(criar_folha(NULL))

  ordem <- order(sapply(candidatas, `[[`, "p"), -sapply(candidatas, `[[`, "ss_gl"))
  venc <- candidatas[[ordem[1]]]
  p_aj <- 1 - (1 - venc$p)^length(candidatas)
  if (p_aj >= config$alpha) return(criar_folha(p_aj))

  # Melhor divisão binária das categorias (todas as combinações, se até 8 categorias)
  C <- length(venc$cats)
  if (C <= 8) {
    combinacoes <- lapply(1:(2^(C - 1) - 1), function(mask) which(bitwAnd(mask, 2^(0:(C - 1))) > 0))
  } else {
    # Muitas categorias: ordena pela posição média no 1º eixo de percepção
    eixo1 <- eigen(G_no, symmetric = TRUE)$vectors[, 1]
    medias_c <- sapply(venc$cats, function(c) mean(eixo1[venc$vals == c]))
    ord_c <- order(medias_c)
    combinacoes <- lapply(1:(C - 1), function(k) ord_c[1:k])
  }
  melhor_ss <- -1; melhor_esq <- NULL
  for (idx in combinacoes) {
    n_e <- sum(venc$conts[idx]); n_d <- n_no - n_e
    if (n_e < minb || n_d < minb) next
    m_e <- venc$vals %in% venc$cats[idx]
    w_e <- ifelse(m_e, 1 / sqrt(n_e), 0)
    w_d <- ifelse(!m_e, 1 / sqrt(n_d), 0)
    ss_b <- drop(w_e %*% G_no %*% w_e + w_d %*% G_no %*% w_d)
    if (ss_b > melhor_ss) { melhor_ss <- ss_b; melhor_esq <- venc$cats[idx] }
  }
  if (is.null(melhor_esq)) return(criar_folha(p_aj))

  melhor_dir <- setdiff(venc$cats, melhor_esq)
  m_esq <- venc$vals %in% melhor_esq
  nos_arvore <<- rbind(nos_arvore, data.frame(
    id_no = id_no, tipo = "divisao", id_folha = NA, n = n_no, nivel = prof,
    regra = paste0(venc$col, ": [", paste(melhor_esq, collapse = ", "), "] | [", paste(melhor_dir, collapse = ", "), "]"),
    variavel_divisao = venc$col, p_ajustado_sidak = arred(p_aj, 5), melhor_p_nao_significativo = NA))
  dividir(indices[m_esq], c(regras, paste0(venc$col, " ∈ [", paste(melhor_esq, collapse = ", "), "]")), prof + 1)
  dividir(indices[!m_esq], c(regras, paste0(venc$col, " ∈ [", paste(melhor_dir, collapse = ", "), "]")), prof + 1)
  invisible(NULL)
}

message("Árvore de decisão: rodando permutações (pode levar alguns minutos)...")
inicio <- Sys.time()
dividir(seq_len(n_analise), character(0), 0)
arvore_dividiu <- length(folhas) > 1
message(sprintf("Árvore: %d folha(s) em %.1f s.", length(folhas), as.numeric(difftime(Sys.time(), inicio, units = "secs"))))
rm(D2); invisible(gc())
gravar(nos_arvore, "05_arvore_nos.csv")
