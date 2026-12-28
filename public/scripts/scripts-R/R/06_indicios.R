# ==============================================================================
# 06 - PERFIL DOS GRUPOS DA ÁRVORE E GRAU DO INDÍCIO DE MICROCLIMA
# ------------------------------------------------------------------------------
# Cada folha da árvore é um grupo demográfico. Para cada grupo e dimensão:
#   - "distinta": |Delta de Cliff| do grupo contra o restante >= 0,33;
#   - "concordante": AD_M do grupo na dimensão <= opções / 6.
# Um fator só é avaliado num grupo se houver 10 ou mais pessoas com nota válida
# nele, no grupo E no restante da organização (a base da comparação). Fator "não
# avaliado" fica sem números e não conta para o indício.
# Grau do indício (não é diagnóstico):
#   - Referência institucional: folha com mais de 65% da amostra;
#   - Não avaliado: nenhum fator avaliável;
#   - Indício forte: >= 10 pessoas, ao menos UMA dimensão distinta E concordante,
#     e nenhuma ressalva;
#   - Indício moderado: igual ao forte, mas com ressalvas;
#   - Indício fraco: nenhuma dimensão distinta e concordante ao mesmo tempo.
# Se a árvore não dividiu, o grupo único é a população geral ("Não se aplica").
# Sigilo: se outro grupo da mesma divisão ficou com 1 a 9 notas num fator, os valores
# deste grupo nesse fator saem arredondados (para não permitir a subtração).
# ==============================================================================

# Fatores em que algum grupo da mesma divisão tem de 1 a 9 notas válidas
fatores_com_grupo_oculto <- function(lista_linhas, n_min) {
  dims[sapply(dims, function(d) {
    ok <- !is.na(escores[[d]])
    any(sapply(lista_linhas, function(l) { k <- sum(ok[l]); k > 0 && k < n_min }))
  })]
}

perfilar_grupo <- function(linhas, origem, silhueta_global = NA, referencia = FALSE, dims_arredondar = character(0)) {
  n_grp <- length(linhas)
  no_grupo <- seq_len(n_analise) %in% linhas
  minimo <- config$n_min_sigilo
  n_min_fator <- max(config$n_min_fator, minimo)
  validos_grp <- sapply(dims, function(d) sum(!is.na(escores[[d]][no_grupo])))
  validos_resto <- sapply(dims, function(d) sum(!is.na(escores[[d]][!no_grupo])))
  # Sem divisão (população geral) não há "restante" a exigir
  dims_avaliadas <- dims[validos_grp >= n_min_fator & (!any(!no_grupo) | validos_resto >= n_min_fator)]
  dims_nao_avaliadas <- setdiff(dims, dims_avaliadas)
  cons <- consenso_adm(notas, linhas, mapa_ativo, corte_adm, dims_avaliadas)

  perfil <- data.frame()
  dims_alto_na <- c(); dims_micro <- c(); dims_divididas <- c()
  deltas <- c(); maior_delta <- 0; dim_chave <- NA

  for (dim in dims) {
    cols <- mapa_ativo[[dim]]
    if (!(dim %in% dims_avaliadas)) {
      quem <- if (validos_grp[[dim]] < n_min_fator) " no grupo" else " no restante da organização"
      perfil <- rbind(perfil, data.frame(
        dimensao = dim, avaliado = FALSE,
        motivo_nao_avaliado = paste0("Não avaliado: menos de ", n_min_fator, " pessoas com nota válida neste fator", quem),
        n_validos = NA, valores_arredondados_por_sigilo = FALSE, media = NA, mediana = NA,
        diferenca_mediana_vs_resto = NA, iiq = NA, pomp = NA, percentual_favoravel = NA, taxa_na = NA,
        delta_cliff_vs_resto = NA, magnitude = "não avaliado", adm = NA, distinta = FALSE, concordante = FALSE))
      next
    }
    y <- escores[[dim]]
    g <- y[no_grupo]; g_val <- g[!is.na(g)]
    taxa_na <- mean(na_itens[linhas, cols, drop = FALSE])
    if (taxa_na > 0.20) dims_alto_na <- c(dims_alto_na, sprintf("%s (%.0f%%)", dim, 100 * taxa_na))

    q <- quantile(g_val, c(0.25, 0.75), names = FALSE)
    mdn_g <- median(g_val)
    r_val <- y[!no_grupo]; r_val <- r_val[!is.na(r_val)]
    mdn_r <- if (length(r_val)) median(r_val) else mdn_g
    it <- as.matrix(notas[linhas, cols, drop = FALSE]); it <- it[!is.na(it)]
    pct_fav <- if (length(it)) 100 * mean(it >= corte_fav) else 0

    dc <- delta_cliff(g, y[!no_grupo])
    deltas <- c(deltas, abs(dc$delta))
    if (abs(dc$delta) >= abs(maior_delta)) { maior_delta <- dc$delta; dim_chave <- dim }

    adm_d <- cons$por_dimensao[[dim]]
    distinta <- abs(dc$delta) >= config$corte_delta_cliff
    concordante <- isTRUE(adm_d$homogeneo)
    if (distinta && concordante) {
      dims_micro <- c(dims_micro, dim)
    } else if (distinta) {
      dims_divididas <- c(dims_divididas, sprintf("%s (AD_M = %s pt)", dim, num_txt(adm_d$adm)))
    }

    arr_sig <- dim %in% dims_arredondar
    perfil <- rbind(perfil, data.frame(
      dimensao = dim, avaliado = TRUE, motivo_nao_avaliado = "",
      n_validos = if (arr_sig) NA else length(g_val), valores_arredondados_por_sigilo = arr_sig,
      media = arred(mean(g_val), if (arr_sig) 1 else 3), mediana = arred(mdn_g, 3),
      diferenca_mediana_vs_resto = arred(mdn_g - mdn_r, 3), iiq = arred(diff(q), 3),
      pomp = arred(mean(escores_pomp[[dim]][no_grupo], na.rm = TRUE), if (arr_sig) 0 else 2),
      percentual_favoravel = arred(pct_fav, if (arr_sig) 0 else 2),
      taxa_na = arred(taxa_na, if (arr_sig) 2 else 4),
      delta_cliff_vs_resto = dc$delta, magnitude = dc$magnitude,
      adm = adm_d$adm, distinta = distinta, concordante = concordante))
  }
  max_delta <- if (length(deltas)) arred(max(deltas), 4) else 0
  dim_maior_contraste <- dim_chave
  if (length(dims_micro)) {
    dim_chave <- dims_micro[which.max(abs(perfil$delta_cliff_vs_resto[match(dims_micro, perfil$dimensao)]))]
  }

  # --- Painel de ressalvas (mesmos textos do ClimaLens) ---
  ressalvas <- c()
  if (n_grp < minimo) {
    ressalvas <- c(ressalvas, sprintf("Grupo abaixo do piso de anonimato da LGPD (n = %d < %d); não deve ser divulgado isoladamente.", n_grp, minimo))
  } else if (n_grp <= max(20, as.integer(minimo * 1.8))) {
    ressalvas <- c(ressalvas, sprintf("Efetivo enxuto (n = %d): confirme se essa percepção se repete em outras edições da pesquisa ou nos comentários abertos.", n_grp))
  }
  if (!is.na(cons$adm_medio) && !cons$consenso_ok) {
    ressalvas <- c(ressalvas, sprintf("Dispersão interna elevada (desvio médio AD_M = %s pt, acima da referência de %s pt): os integrantes deste grupo divergem bastante entre si.",
                                      num_txt(cons$adm_medio), num_txt(corte_adm)))
  }
  if (origem == "cluster" && !is.na(silhueta_global)) {
    faixa <- classificar_silhueta(silhueta_global)$faixa
    if (faixa == "sem_estrutura") {
      ressalvas <- c(ressalvas, sprintf("Sem estrutura substancial de perfis (Silhueta = %s): os dados formam um degradê contínuo, e não grupos separados.", num_txt(silhueta_global)))
    } else if (faixa == "fraca") {
      ressalvas <- c(ressalvas, sprintf("Estrutura fraca de perfis (Silhueta = %s): a divisão pode ser artificial.", num_txt(silhueta_global)))
    }
  }
  if (length(dims_nao_avaliadas)) {
    ressalvas <- c(ressalvas, sprintf("Fator(es) não avaliado(s) por haver menos de %d pessoas com nota válida, no grupo ou no restante usado na comparação: %s. Não conta(m) para o indício.",
                                      n_min_fator, paste(dims_nao_avaliadas, collapse = ", ")))
  }
  if (length(dims_alto_na)) {
    ressalvas <- c(ressalvas, sprintf("Alta taxa de NA (respostas desconsideradas) neste grupo em %s: a nota reflete apenas os itens que esses respondentes avaliaram.",
                                      paste(head(dims_alto_na, 3), collapse = ", ")))
  }
  if (length(dims_divididas)) {
    ressalvas <- c(ressalvas, sprintf("Grupo diferente do restante, mas dividido internamente em %s: nessa(s) dimensão(ões) não há concordância suficiente para falar em microclima.",
                                      paste(head(dims_divididas, 3), collapse = ", ")))
  }
  if (length(deltas) && max_delta < config$corte_delta_cliff) {
    ressalvas <- c(ressalvas, sprintf("Contraste moderado/baixo frente ao restante do órgão (maior |Delta de Cliff| = %s, abaixo de %s).",
                                      num_txt(max_delta), num_txt(config$corte_delta_cliff)))
  }

  sigilo_ok <- n_grp >= minimo
  efeito_ok <- max_delta >= config$corte_delta_cliff
  dc_ok <- length(dims_micro) > 0
  grau <- if (origem == "cluster") {
    "Perfil de percepção (exploratório, não indica microclima)"
  } else if (referencia) {
    "Referência institucional (maioria)"
  } else if (!length(dims_avaliadas)) {
    sprintf("Não avaliado (nenhum fator com %d ou mais notas válidas)", n_min_fator)
  } else if (sigilo_ok && efeito_ok && dc_ok && !length(ressalvas)) {
    "Indício forte de microclima"
  } else if (sigilo_ok && efeito_ok && dc_ok) {
    "Indício moderado de microclima (ver ressalvas)"
  } else {
    "Indício fraco (sem dimensão distinta e concordante ao mesmo tempo)"
  }

  list(
    resumo = data.frame(
      n = n_grp, percentual_amostra = arred(100 * n_grp / n_analise, 2),
      adm_medio = cons$adm_medio, consenso_medio_ok = cons$consenso_ok,
      max_abs_delta_cliff = if (length(deltas)) max_delta else NA,
      dimensao_mais_distintiva = dim_chave,
      dimensao_maior_contraste_geral = dim_maior_contraste,
      dimensoes_distintas_e_concordantes = paste(dims_micro, collapse = ", "),
      dimensoes_nao_avaliadas = paste(dims_nao_avaliadas, collapse = ", "),
      grau_indicio = grau, ressalvas = paste(ressalvas, collapse = " | ")),
    perfil = perfil)
}

grupos_arvore <- data.frame()
perfil_grupos <- data.frame()
arred_folhas <- fatores_com_grupo_oculto(lapply(folhas, `[[`, "indices"), max(config$n_min_fator, config$n_min_sigilo))
for (f in folhas) {
  prop <- length(f$indices) / n_analise
  referencia <- arvore_dividiu && prop > config$prop_referencia
  r <- perfilar_grupo(f$indices, "arvore", referencia = referencia, dims_arredondar = arred_folhas)
  vars_regra <- unique(sub(" ∈ \\[.*$", "", f$regras))
  if (!arvore_dividiu) {
    r$resumo$grau_indicio <- "Não se aplica (sem divisão demográfica)"
    tipologia <- "População geral (sem divisão demográfica significativa)"
  } else if (referencia) {
    tipologia <- "Maioria institucional (grupo de referência)"
  } else {
    tipologia <- paste0("Grupo demográfico", if (length(vars_regra) >= 2) " Interseccional" else "", ": ", r$resumo$grau_indicio)
  }
  grupos_arvore <- rbind(grupos_arvore, cbind(data.frame(grupo = f$id, regra = f$regra), r$resumo, tipologia = tipologia))
  perfil_grupos <- rbind(perfil_grupos, cbind(data.frame(grupo = f$id, regra = f$regra), r$perfil))
}

print(grupos_arvore[, c("grupo", "regra", "n", "max_abs_delta_cliff", "grau_indicio")])
gravar(grupos_arvore, "06_grupos_arvore_indicios.csv")
gravar(perfil_grupos, "06_perfil_grupos_por_dimensao.csv")
