# ==============================================================================
# 07 - PERFIS DE PERCEPÇÃO (EXPLORATÓRIO) E CONFRONTO COM A ÁRVORE
# ------------------------------------------------------------------------------
# Aqui as pessoas são agrupadas só pelas notas, sem olhar a demografia:
#   - Distância de Gower entre pessoas (média das diferenças absolutas, escala 0-1).
#   - PAM: escolhe k pessoas "centrais" (medoides) e liga cada pessoa à mais próxima.
#     Acima de 1.000 respondentes usa a versão por amostras (CLARA).
#   - Testa k = 2 a 5 e escolhe o de maior silhueta média entre os que têm todos os
#     perfis com pelo menos 10 pessoas. Leitura da silhueta em 4 faixas: forte
#     (0,71 a 1,00), razoável (0,51 a 0,70), fraca (0,26 a 0,50), sem estrutura (até 0,25).
#   - Cruza perfis x demografia: qui-quadrado (ou Fisher em 2x2), V de Cramér, BH e
#     resíduo de Haberman (z >= 1,96 = concentração acima do esperado).
# Perfis NUNCA recebem indício de microclima: o algoritmo os cria para serem
# diferentes e homogêneos, então o teste seria circular.
# O PAM abaixo segue passo a passo o do ClimaLens; com até 1.000 respondentes não há
# sorteio, e o resultado deve ser idêntico.
# ==============================================================================

pam_climalens <- function(D, k, max_iter = 80) {
  n <- nrow(D)
  if (k <= 1 || k >= n) return(list(medoides = 1, rotulos = rep(1, n)))
  # Início guloso: 1º medoide = pessoa de menor distância total; depois, a que mais reduz
  med <- which.min(rowSums(D))
  d_prox <- D[, med]
  for (i in 2:k) {
    reducao <- d_prox - D          # quanto cada pessoa ficaria mais perto de cada candidato
    reducao[reducao < 0] <- 0
    ganhos <- colSums(reducao)
    ganhos[med] <- -1
    novo <- which.max(ganhos)
    med <- c(med, novo)
    d_prox <- pmin(d_prox, D[, novo])
  }
  # Trocas: troca um medoide por outra pessoa enquanto o custo total diminuir
  for (it in seq_len(max_iter)) {
    Dm <- D[, med, drop = FALSE]
    idx1 <- max.col(-Dm, ties.method = "first")
    d1 <- Dm[cbind(1:n, idx1)]
    Dm2 <- Dm; Dm2[cbind(1:n, idx1)] <- Inf
    d2 <- apply(Dm2, 1, min)
    cands <- setdiff(1:n, med)
    if (!length(cands)) break
    Dc <- D[, cands, drop = FALSE]
    melhor_delta <- 0; troca <- NULL
    for (im in seq_len(k)) {
      d_alt <- ifelse(idx1 == im, d2, d1)
      delta <- colSums(pmin(Dc, d_alt) - d1)
      pos <- which.min(delta)
      if (delta[pos] < melhor_delta - 1e-9) { melhor_delta <- delta[pos]; troca <- c(im, cands[pos]) }
    }
    if (is.null(troca)) break
    med[troca[1]] <- troca[2]
  }
  list(medoides = med, rotulos = max.col(-D[, med, drop = FALSE], ties.method = "first"))
}

# Silhueta de cada pessoa: (b - a) / max(a, b), em que a = distância média ao próprio
# perfil e b = menor distância média a outro perfil. Perfil de 1 pessoa: silhueta 0.
silhueta <- function(D, rot) {
  n <- length(rot); s <- numeric(n)
  grupos <- sort(unique(rot))
  if (length(grupos) < 2) return(s)
  somas <- sapply(grupos, function(g) rowSums(D[, rot == g, drop = FALSE]))
  tam <- sapply(grupos, function(g) sum(rot == g))
  for (i in 1:n) {
    gi <- match(rot[i], grupos)
    if (tam[gi] <= 1) { s[i] <- 0; next }
    a <- somas[i, gi] / (tam[gi] - 1)
    b <- min(somas[i, -gi] / tam[-gi])
    s[i] <- if (max(a, b) > 0) (b - a) / max(a, b) else 0
  }
  s
}

# Versão por amostras (CLARA) para bases com mais de 1.000 pessoas
clara_climalens <- function(escores, k, n_amostras = 30) {
  n <- nrow(escores)
  tam <- min(n, max(100 + 4 * k, 220))
  Z <- (as.matrix(escores) - s_min) / amp
  melhor <- list(custo = Inf)
  for (a in seq_len(n_amostras)) {
    sub <- sample(n, tam)
    D_sub <- matriz_distancia(escores[sub, , drop = FALSE], s_min, s_max)
    med <- sub[pam_climalens(D_sub, k)$medoides]
    soma <- pesos <- matrix(0, n, k)
    for (p in seq_len(ncol(Z))) {
      vn <- !is.na(Z[, p]); vm <- !is.na(Z[med, p])
      dif <- abs(outer(ifelse(vn, Z[, p], 0), ifelse(vm, Z[med, p], 0), "-"))
      ok <- outer(vn, vm)
      soma <- soma + dif * ok; pesos <- pesos + ok
    }
    Dnk <- soma / pmax(pesos, 1)
    custo <- sum(apply(Dnk, 1, min))
    if (custo < melhor$custo) melhor <- list(custo = custo, medoides = med, rotulos = max.col(-Dnk, ties.method = "first"))
  }
  melhor
}

D_gower <- if (n_analise <= 1000) matriz_distancia(escores, s_min, s_max) else NULL
k_teto <- min(config$k_max, max(config$k_min, n_analise %/% max(config$n_min_sigilo, 5)))
curva_k <- data.frame(); solucoes <- list()
for (k in config$k_min:k_teto) {
  if (n_analise <= 1000) {
    sol <- pam_climalens(D_gower, k)
    sil_ind <- silhueta(D_gower, sol$rotulos)
    sil_med <- mean(sil_ind)
  } else {
    sol <- clara_climalens(escores, k)
    sub <- sample(n_analise, 1000)
    sil_med <- mean(silhueta(matriz_distancia(escores[sub, , drop = FALSE], s_min, s_max), sol$rotulos[sub]))
    sil_ind <- rep(sil_med, n_analise)
  }
  tam <- table(sol$rotulos)
  menor <- if (length(tam) == k) min(tam) else 0
  curva_k <- rbind(curva_k, data.frame(k = k, silhueta_media = arred(sil_med), menor_perfil_n = menor,
                                       respeita_sigilo = menor >= config$n_min_sigilo))
  solucoes[[as.character(k)]] <- list(rotulos = sol$rotulos, sil_med = sil_med, sil_ind = sil_ind)
}
elegiveis <- curva_k[curva_k$respeita_sigilo, ]
k_otimo <- if (!is.null(config$k_forcado) && as.character(config$k_forcado) %in% names(solucoes)) {
  config$k_forcado
} else if (nrow(elegiveis)) {
  elegiveis$k[which.max(elegiveis$silhueta_media)]
} else {
  curva_k$k[which.max(curva_k$silhueta_media)]
}
sol <- solucoes[[as.character(k_otimo)]]
rotulo_perfil <- paste0("C", sol$rotulos)
sil_global <- arred(sol$sil_med)
message(sprintf("Perfis de percepção: k = %d, silhueta média = %s.", k_otimo, sil_global))

class_sil <- classificar_silhueta(sol$sil_med)
message(sprintf("Leitura da silhueta: %s (%s).", class_sil$rotulo, class_sil$intervalo))

# --- Perfis x demografia -----------------------------------------------------------
# Teste: só categorias com 5 ou mais pessoas. Sigilo: categorias com menos de 10 pessoas
# são reunidas numa coluna sempre escondida (a soma delas sairia pela diferença até o
# total do perfil); perfis com menos de 10 pessoas ficam escondidos; e outras células são
# escondidas até nenhuma ser deduzida por subtração.
cruzamento <- data.frame(); celulas <- data.frame()
for (col in cols_demo) {
  f <- filtro_categorias(demo[[col]], config$n_min_categoria)
  tab <- table(factor(rotulo_perfil[f$manter], levels = ordenar(rotulo_perfil)),
               factor(demo[[col]][f$manter], levels = ordenar(demo[[col]][f$manter])))
  tab <- tab[rowSums(tab) > 0, , drop = FALSE]
  t <- teste_associacao(tab)
  z <- residuos_haberman(tab)

  tab_todas <- table(factor(rotulo_perfil, levels = ordenar(rotulo_perfil)), factor(demo[[col]], levels = ordenar(demo[[col]])))
  tot_cat_todas <- colSums(tab_todas)
  grandes <- names(tot_cat_todas)[tot_cat_todas >= config$n_min_sigilo]
  pequenas <- names(tot_cat_todas)[tot_cat_todas < config$n_min_sigilo]
  tab_sig <- matrix(tab_todas[, grandes], nrow(tab_todas), length(grandes))
  if (length(pequenas)) tab_sig <- cbind(tab_sig, rowSums(tab_todas[, pequenas, drop = FALSE]))
  forcar <- matrix(FALSE, nrow(tab_sig), ncol(tab_sig))
  if (length(pequenas)) forcar[, ncol(tab_sig)] <- TRUE
  forcar[rowSums(tab_sig) < config$n_min_sigilo, ] <- TRUE
  esconde <- ocultar_tabela_cruzada(tab_sig, config$n_min_sigilo, forcar)
  esconde <- esconde[, seq_along(grandes), drop = FALSE]
  dimnames(esconde) <- list(rownames(tab_todas), grandes)

  suprimidas <- 0
  for (cl in rownames(tab)) for (cat in colnames(tab)) {
    v <- tab[cl, cat]; tot_c <- sum(tab[cl, ]); tot_cat <- sum(tab[, cat])
    oculto <- if (cl %in% rownames(esconde) && cat %in% colnames(esconde)) esconde[cl, cat] else TRUE
    if (oculto && v > 0) suprimidas <- suprimidas + 1
    celulas <- rbind(celulas, data.frame(variavel = col, perfil = cl, categoria = cat,
      n = if (oculto) NA else v, z_haberman = if (oculto) NA else arred(z[cl, cat], 3),
      oculto_por_sigilo = oculto, z_interno = z[cl, cat],
      pct_no_perfil = arred(100 * v / max(tot_c, 1), 1),
      concentracao = tot_c >= config$n_min_sigilo && tot_cat >= config$n_min_sigilo && z[cl, cat] >= 1.96))
  }
  cruzamento <- rbind(cruzamento, data.frame(variavel = col, p_valor = arred(t$p, 5), v_cramer = arred(t$v_cramer),
                                             aviso_esperados_baixos = t$aviso,
                                             categorias_fora_menos_de_5 = paste(f$ignoradas, collapse = ", "),
                                             celulas_ocultas_por_sigilo = suprimidas))
}
if (nrow(cruzamento)) {
  cruzamento$p_bh <- arred(ajuste_bh(cruzamento$p_valor), 5)
  cruzamento$significativo <- ajuste_bh(cruzamento$p_valor) < config$alpha
  # Marcador demográfico: célula com concentração E variável significativa após BH
  celulas$marcador <- celulas$concentracao & celulas$variavel %in% cruzamento$variavel[cruzamento$significativo]
  celulas$faixa_significancia <- ifelse(!celulas$concentracao, "",
    ifelse(celulas$oculto_por_sigilo, "Concentração acima do esperado (número de pessoas oculto por sigilo)",
           paste0("Concentração acima do esperado (", celulas$pct_no_perfil, "% do cluster)")))
}

# --- Descrição de cada perfil (mesmo painel dos grupos, sem indício) ----------------
perfis <- data.frame(); perfil_perfis <- data.frame()
arred_perfis <- fatores_com_grupo_oculto(lapply(seq_len(k_otimo), function(c) which(sol$rotulos == c)),
                                         max(config$n_min_fator, config$n_min_sigilo))
for (cid in seq_len(k_otimo)) {
  linhas <- which(sol$rotulos == cid)
  r <- perfilar_grupo(linhas, "cluster", silhueta_global = sil_global, dims_arredondar = arred_perfis)
  marc <- celulas[celulas$perfil == paste0("C", cid) & celulas$marcador, ]
  marc <- marc[order(-marc$z_interno), ]
  marc_txt <- if (nrow(marc)) paste(paste0(marc$variavel, " = ", marc$categoria), collapse = "; ") else ""
  perfis <- rbind(perfis, cbind(data.frame(perfil = paste0("C", cid),
    silhueta_media_perfil = arred(mean(sol$sil_ind[linhas])),
    silhueta_leitura = classificar_silhueta(mean(sol$sil_ind[linhas]))$rotulo), r$resumo, marcadores_demograficos = marc_txt))
  perfil_perfis <- rbind(perfil_perfis, cbind(data.frame(perfil = paste0("C", cid)), r$perfil))
}

# --- Confronto: grupos da árvore x perfis de percepção -------------------------------
# Sigilo: perfis com menos de 10 pessoas e células que permitiriam deduzir as pequenas
# ficam escondidos. A concentração (z >= 1,96) é informada mesmo com célula escondida,
# mas sem o z e sem o número de pessoas.
tab_vias <- table(factor(rotulo_folha, levels = ordenar(rotulo_folha)), factor(rotulo_perfil, levels = ordenar(rotulo_perfil)))
t_vias <- if (arvore_dividiu) teste_associacao(tab_vias) else list(p = 1, v_cramer = 0, aviso = FALSE)
z_vias <- residuos_haberman(tab_vias)
forcar_vias <- matrix(colSums(tab_vias) < config$n_min_sigilo, nrow(tab_vias), ncol(tab_vias), byrow = TRUE)
esconde_vias <- ocultar_tabela_cruzada(tab_vias, config$n_min_sigilo, forcar_vias)
confronto <- data.frame()
for (a_f in seq_len(nrow(tab_vias))) for (b_c in seq_len(ncol(tab_vias))) {
  v <- tab_vias[a_f, b_c]; oculto <- esconde_vias[a_f, b_c]; zv <- z_vias[a_f, b_c]
  confronto <- rbind(confronto, data.frame(grupo_arvore = rownames(tab_vias)[a_f], perfil = colnames(tab_vias)[b_c],
    n = if (oculto) NA else v, z_haberman = if (oculto) NA else arred(zv, 3), oculto_por_sigilo = oculto,
    concentracao = arvore_dividiu && zv >= 1.96 && sum(tab_vias[, b_c]) >= config$n_min_sigilo))
}
confronto_teste <- data.frame(p_valor = arred(t_vias$p, 5), v_cramer = arred(t_vias$v_cramer), aviso_esperados_baixos = t_vias$aviso)

curva_k$leitura_silhueta <- sapply(curva_k$silhueta_media, function(v) classificar_silhueta(v)$rotulo)
gravar(curva_k, "07_curva_escolha_k.csv")
gravar(data.frame(k = k_otimo, silhueta_media = sil_global, faixa = class_sil$faixa, leitura = class_sil$rotulo,
                  intervalo = class_sil$intervalo), "07_silhueta_escolhida.csv")
gravar(perfis, "07_perfis_percepcao.csv")
gravar(perfil_perfis, "07_perfil_perfis_por_dimensao.csv")
gravar(cruzamento, "07_perfis_x_demografia_testes.csv")
gravar(celulas, "07_perfis_x_demografia_celulas.csv")
gravar(confronto, "07_confronto_arvore_x_perfis.csv")
gravar(confronto_teste, "07_confronto_arvore_x_perfis_teste.csv")
