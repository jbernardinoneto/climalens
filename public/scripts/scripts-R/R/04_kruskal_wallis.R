# ==============================================================================
# 04 - COMPARAÇÃO DAS CATEGORIAS DEMOGRÁFICAS (KRUSKAL-WALLIS + DELTA DE CLIFF)
# ------------------------------------------------------------------------------
# Para cada variável demográfica e cada fator (dimensão):
#   - Teste geral de Kruskal-Wallis: as categorias têm notas diferentes?
#     Ajuste de Benjamini-Hochberg (BH) sobre TODOS os testes gerais da rodada.
#   - Épsilon ao quadrado (ε²): tamanho do efeito do teste geral (0 a 1).
#   - Cada par de categorias com pelo menos 10 pessoas: delta de Cliff e o próprio
#     valor-p (Kruskal-Wallis só com as duas categorias), com ajuste BH sobre TODOS
#     os pares da rodada (todas as variáveis e todos os fatores).
#   - Regra do par significativo: p ajustado do teste geral E p ajustado do par < 0,05.
# Categorias com menos de 5 pessoas ficam fora do teste geral; médias e medianas só
# aparecem para categorias com 10 ou mais pessoas. Se alguma categoria ficou oculta
# naquele fator, as médias visíveis saem com 1 casa decimal (sigilo por subtração).
# ==============================================================================

kw_resultados <- data.frame()
kw_medias <- data.frame()
kw_pares <- data.frame()
kw_nao_testados <- data.frame()
min_analise <- max(config$n_min_categoria, config$n_min_sigilo %/% 2)

kruskal_seguro <- function(y, g) {
  r <- tryCatch(kruskal.test(y, factor(g)), error = function(e) NULL)
  if (is.null(r) || !is.finite(r$p.value)) return(c(H = 0, p = 1))   # ex.: todas as notas iguais
  c(H = unname(r$statistic), p = r$p.value)
}

for (col in cols_demo) {
  g <- demo[[col]]
  cats <- ordenar(g)
  cont <- table(factor(g, levels = cats))
  cats_analise <- names(cont)[cont >= min_analise]
  cats_sigilo <- names(cont)[cont >= config$n_min_sigilo]

  for (dim in dims) {
    y <- escores[[dim]]
    m <- !is.na(y) & g %in% cats_analise
    yv <- y[m]; gv <- g[m]
    cats_ativas <- cats_analise[sapply(cats_analise, function(c) sum(gv == c) >= 3)]
    if (length(cats_ativas) < 2) {
      kw_nao_testados <- rbind(kw_nao_testados, data.frame(variavel = col, dimensao = dim))
      next
    }

    # Sigilo: alguma categoria (de qualquer tamanho) com 1 a 9 notas válidas neste fator?
    tem_oculta <- any(sapply(cats, function(c) { k <- sum(g == c & !is.na(y)); k > 0 && k < config$n_min_sigilo }))
    casas <- if (tem_oculta) 1 else 3

    mv <- gv %in% cats_ativas
    kw <- kruskal_seguro(yv[mv], gv[mv])
    n_t <- length(yv)
    eps2 <- if (n_t > 2) kw[["H"]] / ((n_t^2 - 1) / (n_t + 1)) else 0

    kw_resultados <- rbind(kw_resultados, data.frame(
      variavel = col, dimensao = dim, H = arred(kw[["H"]]), graus_liberdade = length(cats_ativas) - 1,
      p_valor = arred(kw[["p"]], 5), epsilon2 = arred(eps2), medias_arredondadas_por_sigilo = tem_oculta))

    for (c in cats_sigilo) {
      if (sum(gv == c) >= config$n_min_sigilo) {
        kw_medias <- rbind(kw_medias, data.frame(
          variavel = col, dimensao = dim, categoria = c,
          media = arred(mean(yv[gv == c]), casas),
          mediana = arred(median(yv[gv == c]), 3)))
      }
    }
    if (length(cats_sigilo) >= 2) {
      for (i in 1:(length(cats_sigilo) - 1)) for (j in (i + 1):length(cats_sigilo)) {
        c1 <- cats_sigilo[i]; c2 <- cats_sigilo[j]
        if (sum(gv == c1) >= config$n_min_sigilo && sum(gv == c2) >= config$n_min_sigilo) {
          dc <- delta_cliff(yv[gv == c1], yv[gv == c2])
          kp <- kruskal_seguro(c(yv[gv == c1], yv[gv == c2]), c(gv[gv == c1], gv[gv == c2]))
          kw_pares <- rbind(kw_pares, data.frame(
            variavel = col, dimensao = dim, categoria_1 = c1, categoria_2 = c2, avaliado = TRUE,
            delta_cliff = dc$delta, magnitude = dc$magnitude, H = arred(kp[["H"]]), p_valor = kp[["p"]]))
        } else {
          kw_pares <- rbind(kw_pares, data.frame(
            variavel = col, dimensao = dim, categoria_1 = c1, categoria_2 = c2, avaliado = FALSE,
            delta_cliff = NA, magnitude = "não avaliado", H = NA, p_valor = NA))
        }
      }
    }
  }
}

if (nrow(kw_resultados)) {
  kw_resultados$p_bh <- arred(ajuste_bh(kw_resultados$p_valor), 5)
  kw_resultados$significativo <- ajuste_bh(kw_resultados$p_valor) < config$alpha
  # Impacto médio da variável: média do ε² nas dimensões
  impacto <- aggregate(epsilon2 ~ variavel, kw_resultados, mean)
  names(impacto)[2] <- "impacto_medio_epsilon2"
  impacto$impacto_medio_epsilon2 <- arred(impacto$impacto_medio_epsilon2)
} else {
  impacto <- data.frame()
}

# Ajuste BH de todos os pares avaliados e regra única do par significativo
if (nrow(kw_pares)) {
  av <- kw_pares$avaliado
  kw_pares$p_bh <- NA_real_
  kw_pares$significativo <- NA
  if (any(av)) {
    p_bh_pares <- ajuste_bh(kw_pares$p_valor[av])
    chave_geral <- paste(kw_resultados$variavel, kw_resultados$dimensao)
    geral_sig <- kw_resultados$significativo[match(paste(kw_pares$variavel, kw_pares$dimensao)[av], chave_geral)]
    kw_pares$p_bh[av] <- arred(p_bh_pares, 5)
    kw_pares$significativo[av] <- p_bh_pares < config$alpha & geral_sig
    kw_pares$p_valor[av] <- arred(kw_pares$p_valor[av], 5)
  }
  kw_pares$teste_geral_p_bh <- kw_resultados$p_bh[match(paste(kw_pares$variavel, kw_pares$dimensao),
                                                        paste(kw_resultados$variavel, kw_resultados$dimensao))]
}

# Exportação completa: todos os testes gerais (inclusive os não testados)
testes_gerais <- data.frame()
for (col in cols_demo) for (dim in dims) {
  r <- kw_resultados[kw_resultados$variavel == col & kw_resultados$dimensao == dim, ]
  testes_gerais <- rbind(testes_gerais, if (nrow(r)) {
    data.frame(variavel = col, fator = dim, avaliado = TRUE, H = r$H, graus_liberdade = r$graus_liberdade,
               epsilon2 = r$epsilon2, p_valor = r$p_valor, p_bh = r$p_bh, significativo = r$significativo)
  } else {
    data.frame(variavel = col, fator = dim, avaliado = FALSE, H = NA, graus_liberdade = NA,
               epsilon2 = NA, p_valor = NA, p_bh = NA, significativo = NA)
  })
}
resumo_exportacao <- data.frame(
  n_testes_gerais = sum(testes_gerais$avaliado),
  n_testes_gerais_significativos = sum(testes_gerais$significativo %in% TRUE),
  n_contrastes = sum(kw_pares$avaliado %in% TRUE),
  n_contrastes_significativos = sum(kw_pares$significativo %in% TRUE),
  n_contrastes_nao_avaliados = sum(kw_pares$avaliado %in% FALSE),
  regra_par_significativo = "Par significativo: teste geral e teste do par com p ajustado < 0,05.")

message(sprintf("Kruskal-Wallis: %d testes gerais (%d significativos após BH); %d pares (%d significativos).",
                nrow(kw_resultados), sum(kw_resultados$significativo), resumo_exportacao$n_contrastes,
                resumo_exportacao$n_contrastes_significativos))
gravar(kw_resultados, "04_kruskal_wallis.csv")
gravar(testes_gerais, "04_testes_gerais_completo.csv")
gravar(impacto, "04_impacto_medio_por_variavel.csv")
gravar(kw_medias, "04_medias_por_categoria.csv")
gravar(kw_pares, "04_contrastes_pares.csv")
gravar(kw_nao_testados, "04_fatores_nao_testados.csv")
gravar(resumo_exportacao, "04_resumo_testes.csv")
