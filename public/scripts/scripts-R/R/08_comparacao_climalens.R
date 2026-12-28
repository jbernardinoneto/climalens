# ==============================================================================
# 08 - COMPARAÇÃO LADO A LADO: R x CLIMALENS
# ------------------------------------------------------------------------------
# 1. O R monta uma tabela-resumo (saida/08_resultados_R_resumo.csv), uma linha por
#    número: seção, grupo, dimensão, indicador e valor no R.
# 2. Na primeira vez, o R também cria saida/08_modelo_para_digitar_climalens.csv:
#    a mesma lista com a coluna "valor_climalens" vazia. Copie esse arquivo para o
#    caminho de config$arquivo_climalens e preencha a coluna com os números da tela
#    do ClimaLens (pode deixar linhas em branco; elas são ignoradas).
# 3. Rodando de novo, o R junta as duas colunas e marca cada linha como "igual",
#    "diferente" ou "varia por sorteio" (p-valores da árvore e perfis com mais de
#    1.000 pessoas, em que pequenas diferenças são esperadas).
# Tolerância: 0,01 (a tela arredonda), ou 0,02 nos valores que dependem de sorteio.
# ==============================================================================

linha <- function(secao, grupo, dimensao, indicador, valor, sorteio = FALSE) {
  data.frame(secao = secao, grupo = grupo, dimensao = dimensao, indicador = indicador,
             valor_R = as.character(valor), depende_de_sorteio = sorteio)
}

res <- rbind(
  linha("geral", "", "", "n_bruto", n_bruto),
  linha("geral", "", "", "n_retido", n_retido),
  linha("geral", "", "", "n_analise", n_analise),
  linha("geral", "", "", "media_global", indice_global$media),
  linha("geral", "", "", "mediana_global", indice_global$mediana),
  linha("geral", "", "", "percentual_global_pomp", indice_global$percentual_pomp),
  linha("geral", "", "", "adm_medio_institucional", indice_global$adm_medio))

for (i in seq_len(nrow(resumo_dimensoes))) {
  d <- resumo_dimensoes[i, ]
  for (ind in c("media", "mediana", "pomp", "percentual_favoravel", "adm", "alfa_cronbach")) {
    res <- rbind(res, linha("dimensao", "", d$dimensao, ind, d[[ind]]))
  }
}
for (i in seq_len(nrow(kw_resultados))) {
  k <- kw_resultados[i, ]
  for (ind in c("p_valor", "p_bh", "epsilon2")) res <- rbind(res, linha("kruskal_wallis", k$variavel, k$dimensao, ind, k[[ind]]))
}
for (i in which(kw_pares$avaliado)) {
  k <- kw_pares[i, ]
  par <- paste(k$categoria_1, "x", k$categoria_2)
  res <- rbind(res,
    linha("pares", paste(k$variavel, "|", par), k$dimensao, "p_bh_par", k$p_bh),
    linha("pares", paste(k$variavel, "|", par), k$dimensao, "significativo", if (k$significativo) "sim" else "não"))
}
for (i in seq_len(nrow(grupos_arvore))) {
  g <- grupos_arvore[i, ]
  res <- rbind(res,
    linha("arvore", g$regra, "", "n", g$n),
    linha("arvore", g$regra, "", "max_abs_delta_cliff", g$max_abs_delta_cliff),
    linha("arvore", g$regra, "", "dimensao_mais_distintiva", g$dimensao_mais_distintiva),
    linha("arvore", g$regra, "", "grau_indicio", g$grau_indicio))
}
for (i in seq_len(nrow(perfil_grupos))) {
  g <- perfil_grupos[i, ]
  for (ind in c("delta_cliff_vs_resto", "adm", "percentual_favoravel")) {
    res <- rbind(res, linha("arvore_dimensao", g$regra, g$dimensao, ind, if (g$avaliado) g[[ind]] else "não avaliado"))
  }
}
divisoes <- nos_arvore[nos_arvore$tipo == "divisao", ]
for (i in seq_len(nrow(divisoes))) {
  res <- rbind(res, linha("arvore_divisao", divisoes$regra[i], "", "p_ajustado_sidak", divisoes$p_ajustado_sidak[i], TRUE))
}
grande <- n_analise > 1000
res <- rbind(res,
  linha("perfis", "", "", "k_escolhido", k_otimo, grande),
  linha("perfis", "", "", "silhueta_media", sil_global, grande),
  linha("perfis", "", "", "leitura_silhueta", class_sil$rotulo, grande))
for (i in seq_len(nrow(perfis))) res <- rbind(res, linha("perfis", perfis$perfil[i], "", "n", perfis$n[i], grande))
for (i in seq_len(nrow(cruzamento))) {
  res <- rbind(res,
    linha("perfis_x_demografia", cruzamento$variavel[i], "", "p_valor", cruzamento$p_valor[i], grande),
    linha("perfis_x_demografia", cruzamento$variavel[i], "", "v_cramer", cruzamento$v_cramer[i], grande))
}

gravar(res, "08_resultados_R_resumo.csv")

if (!file.exists(config$arquivo_climalens)) {
  modelo <- res[, c("secao", "grupo", "dimensao", "indicador")]
  modelo$valor_climalens <- ""
  gravar(modelo, "08_modelo_para_digitar_climalens.csv")
  message("Comparação: preencha ", file.path(config$pasta_saida, "08_modelo_para_digitar_climalens.csv"), " com os números do ClimaLens, ",
          "salve como ", config$arquivo_climalens, " e rode de novo.")
} else {
  cl <- ler_tabela(config$arquivo_climalens)
  cl <- cl[cl$valor_climalens != "", c("secao", "grupo", "dimensao", "indicador", "valor_climalens")]
  comp <- merge(res, cl, by = c("secao", "grupo", "dimensao", "indicador"), all = TRUE, sort = FALSE)
  num <- function(x) suppressWarnings(as.numeric(sub(",", ".", x)))
  a <- num(comp$valor_R); b <- num(comp$valor_climalens)
  tol <- ifelse(comp$depende_de_sorteio %in% TRUE, 0.02, 0.01)
  comp$diferenca <- arred(a - b, 4)
  comp$situacao <- ifelse(is.na(comp$valor_climalens) | comp$valor_climalens == "", "sem valor do ClimaLens",
                   ifelse(is.na(comp$valor_R), "não calculado no R",
                   ifelse(!is.na(a) & !is.na(b),
                          ifelse(abs(a - b) <= tol, "igual",
                                 ifelse(comp$depende_de_sorteio %in% TRUE, "varia por sorteio", "diferente")),
                          ifelse(simplificar(comp$valor_R) == simplificar(comp$valor_climalens), "igual", "diferente"))))
  gravar(comp, "08_comparacao_R_x_climalens.csv")
  print(table(comp$situacao))
  message("Comparação gravada em saida/08_comparacao_R_x_climalens.csv")
}
