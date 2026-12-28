# ==============================================================================
# FUNÇÕES BÁSICAS usadas por vários scripts
# ------------------------------------------------------------------------------
# Cada função faz uma conta só e reproduz a regra correspondente do ClimaLens.
# Usa o R básico, mais o pacote lpSolve (sigilo das tabelas cruzadas) e, para XLSX, o readxl.
# ==============================================================================

# Arredondamento igual ao do Python (usado pelo ClimaLens): arredonda o valor exato
# guardado no computador, e não o número "escrito". Ex.: 59,375 é guardado como
# 59,37499999..., e vira 59,37 (o round() do R daria 59,38).
arred <- function(x, d = 4) {
  if (!length(x)) return(x)
  out <- suppressWarnings(as.numeric(sprintf(paste0("%.", d, "f"), x)))
  out[is.na(x)] <- NA
  out
}

# Ordena textos pela ordem dos caracteres (igual ao Python), sem depender do idioma
# do computador. Assim, categorias e pares saem na mesma ordem do ClimaLens.
ordenar <- function(x) sort(unique(x), method = "radix")

# ------------------------------------------------------------------------------
# Ajuste de Benjamini-Hochberg (controle de falsas descobertas).
# Quando se fazem muitos testes ao mesmo tempo, alguns dariam "significativo" por
# acaso. O ajuste corrige os p-valores para levar isso em conta.
# ------------------------------------------------------------------------------
ajuste_bh <- function(p) {
  if (length(p) == 0) return(numeric(0))
  p.adjust(p, method = "BH")
}

# ------------------------------------------------------------------------------
# Delta de Cliff (de -1 a +1): de cada par (pessoa do grupo, pessoa do restante),
# conta quantas vezes o grupo está acima menos quantas está abaixo, dividido pelo
# total de pares. 0 = sem diferença; +1 = o grupo está sempre acima.
# Faixas: < 0,15 desprezível | < 0,33 pequeno | < 0,47 moderado | >= 0,47 grande
# ------------------------------------------------------------------------------
delta_cliff <- function(x, y) {
  x <- x[!is.na(x)]
  y <- y[!is.na(y)]
  if (length(x) < 2 || length(y) < 2) return(list(delta = 0, magnitude = "desprezível"))
  # U = pares em que o grupo está acima + metade dos empates (estatística de Mann-Whitney)
  U <- sum(outer(x, y, ">")) + 0.5 * sum(outer(x, y, "=="))
  d <- 2 * U / (length(x) * length(y)) - 1
  ad <- abs(d)   # a faixa usa o valor antes de arredondar, como no ClimaLens
  mag <- if (ad < 0.15) "desprezível" else if (ad < 0.33) "pequeno" else if (ad < 0.47) "moderado" else "grande"
  list(delta = arred(d, 4), magnitude = mag)
}

# ------------------------------------------------------------------------------
# Teste de associação entre duas variáveis categóricas (tabela cruzada):
#   - tabela 2x2: teste exato de Fisher;
#   - demais tabelas: qui-quadrado clássico (sem correção de continuidade).
# V de Cramér (0 a 1) mede a FORÇA da associação, independente do tamanho da amostra.
# 'aviso' = TRUE quando alguma frequência esperada é menor que 5 (ler com cautela).
# ------------------------------------------------------------------------------
teste_associacao <- function(tab) {
  tab <- as.matrix(tab)
  tab <- tab[rowSums(tab) > 0, , drop = FALSE]
  tab <- tab[, colSums(tab) > 0, drop = FALSE]
  r <- nrow(tab); k <- ncol(tab); n <- sum(tab)
  if (r < 2 || k < 2 || n < 5) return(list(p = 1, v_cramer = 0, aviso = FALSE))
  esperado <- outer(rowSums(tab), colSums(tab)) / n
  qui2 <- sum((tab - esperado)^2 / esperado)
  aviso <- FALSE
  if (r == 2 && k == 2) {
    p <- fisher.test(tab)$p.value
  } else {
    p <- pchisq(qui2, df = (r - 1) * (k - 1), lower.tail = FALSE)
    aviso <- any(esperado < 5)
  }
  v <- sqrt(max(0, qui2 / (n * min(r - 1, k - 1))))
  list(p = p, v_cramer = v, aviso = aviso)
}

# ------------------------------------------------------------------------------
# Resíduo ajustado de Haberman de cada célula de uma tabela cruzada.
# z >= 1,96 indica que a célula tem MAIS pessoas do que o esperado ao acaso.
# ------------------------------------------------------------------------------
residuos_haberman <- function(tab) {
  tab <- as.matrix(tab)
  n <- max(sum(tab), 1)
  lin <- rowSums(tab); col <- colSums(tab)
  esperado <- outer(lin, col) / n
  denom <- sqrt(pmax(esperado * outer(1 - lin / n, 1 - col / n), 1e-12))
  z <- (tab - esperado) / denom
  dimnames(z) <- dimnames(tab)
  z
}

# ------------------------------------------------------------------------------
# AD_M (desvio médio): em cada afirmativa, quanto, em média, as notas dos membros
# do grupo se afastam da média do próprio grupo (em PONTOS da escala).
# A nota da dimensão é a média dos AD_M das suas afirmativas.
# Referência de concordância: AD_M <= (número de opções da escala) / 6.
# Afirmativas com menos de 3 respostas no grupo não entram.
# ------------------------------------------------------------------------------
consenso_adm <- function(notas, linhas, mapa_dim, corte_adm, dims_avaliadas = NULL) {
  sub <- notas[linhas, , drop = FALSE]
  por_dim <- list()
  adms <- c()
  for (dim in names(mapa_dim)) {
    # Fator "não avaliado" no grupo (menos de 10 notas válidas): fica fora do AD_M médio
    if (!is.null(dims_avaliadas) && !(dim %in% dims_avaliadas)) {
      por_dim[[dim]] <- list(adm = NA_real_, homogeneo = FALSE, avaliado = FALSE)
      next
    }
    adm_itens <- c()
    for (item in mapa_dim[[dim]]) {
      v <- sub[[item]]
      v <- v[!is.na(v)]
      if (length(v) >= 3) adm_itens <- c(adm_itens, mean(abs(v - mean(v))))
    }
    if (length(adm_itens) == 0) {
      por_dim[[dim]] <- list(adm = NA_real_, homogeneo = FALSE, avaliado = TRUE)
      next
    }
    adm_d <- mean(adm_itens)
    por_dim[[dim]] <- list(adm = arred(adm_d, 4), homogeneo = adm_d <= corte_adm, avaliado = TRUE)
    adms <- c(adms, adm_d)
  }
  adm_medio <- if (length(adms)) arred(mean(adms), 4) else NA_real_
  list(
    adm_medio = adm_medio,
    corte_adm = corte_adm,
    consenso_ok = !is.na(adm_medio) && adm_medio <= corte_adm,
    por_dimensao = por_dim
  )
}

# ------------------------------------------------------------------------------
# Alfa de Cronbach de uma dimensão.
# Usa covariâncias "par a par": cada par de afirmativas usa as pessoas que responderam
# as duas (quem tem NA não é descartado por inteiro). Pares com menos de 8 pessoas
# em comum contam como covariância zero. Sem variação nas respostas: alfa vazio (NA).
# ------------------------------------------------------------------------------
alfa_cronbach <- function(bloco) {
  bloco <- as.matrix(bloco)
  k <- ncol(bloco)
  if (k < 2) return(NA_real_)   # fator com uma só afirmativa: alfa não se aplica
  S <- matrix(0, k, k)
  for (i in 1:k) for (j in i:k) {
    ok <- !is.na(bloco[, i]) & !is.na(bloco[, j])
    if (sum(ok) >= 8) {
      S[i, j] <- S[j, i] <- cov(bloco[ok, i], bloco[ok, j])
    }
  }
  S[is.na(S)] <- 0
  soma_var <- sum(diag(S)); soma_total <- sum(S)
  if (soma_total <= 1e-9 || soma_var <= 1e-9) return(NA_real_)
  a <- (k / (k - 1)) * (1 - soma_var / soma_total)
  arred(min(max(a, -1), 1), 4)
}

# ------------------------------------------------------------------------------
# Correlação de Spearman de cada afirmativa com a média das DEMAIS afirmativas da
# dimensão. Se der negativa (< -0,05), a afirmativa pode estar invertida e não
# marcada como tal. Exige 10 pessoas com as duas informações.
# ------------------------------------------------------------------------------
correlacao_item_resto <- function(bloco) {
  bloco <- as.matrix(bloco)
  res <- data.frame()
  for (i in seq_len(ncol(bloco))) {
    x <- bloco[, i]
    media_resto <- if (ncol(bloco) > 1) rowMeans(bloco[, -i, drop = FALSE], na.rm = TRUE) else rep(NA_real_, nrow(bloco))
    media_resto[is.nan(media_resto)] <- NA
    ok <- !is.na(x) & !is.na(media_resto)
    rho <- NA_real_
    if (sum(ok) >= 10 && sd_pop(x[ok]) > 1e-9 && sd_pop(media_resto[ok]) > 1e-9) {
      rho <- arred(cor(x[ok], media_resto[ok], method = "spearman"), 4)
    }
    # rho = NA quando não pôde ser calculada (vale 0 para o alerta de inversão, como no ClimaLens)
    res <- rbind(res, data.frame(item = colnames(bloco)[i], rho = rho, n = sum(ok)))
  }
  res
}

# Desvio-padrão populacional (divide por n), usado só para ver se há variação
sd_pop <- function(x) sqrt(mean((x - mean(x))^2))

# ------------------------------------------------------------------------------
# Distâncias entre pessoas, calculadas sobre as notas das dimensões (escala 0 a 1).
# Só entram as dimensões que as DUAS pessoas responderam.
#   - quadrado = FALSE: distância de Gower (média das diferenças absolutas),
#     usada nos perfis de percepção;
#   - quadrado = TRUE: média das diferenças ao quadrado, usada pela árvore.
# Pares sem nenhuma dimensão em comum recebem a mediana das demais distâncias.
# ------------------------------------------------------------------------------
matriz_distancia <- function(escores, s_min, s_max, quadrado = FALSE) {
  Z <- (as.matrix(escores) - s_min) / max(s_max - s_min, 1e-9)
  n <- nrow(Z)
  if (n <= 1) return(matrix(0, n, n))
  soma <- matrix(0, n, n); pesos <- matrix(0, n, n)
  for (k in seq_len(ncol(Z))) {
    z <- Z[, k]
    val <- !is.na(z)
    z0 <- ifelse(val, z, 0)
    par_val <- outer(val, val)
    dif <- outer(z0, z0, "-")
    dif <- if (quadrado) dif^2 else abs(dif)
    soma <- soma + dif * par_val
    pesos <- pesos + par_val
  }
  D <- soma / pmax(pesos, 1)
  sem_comum <- pesos == 0
  if (any(sem_comum)) {
    D[sem_comum] <- if (any(!sem_comum)) median(D[!sem_comum]) else if (quadrado) 0.25 else 0.5
  }
  diag(D) <- 0
  D
}

# Mantém só as pessoas de categorias com pelo menos n_min pessoas.
filtro_categorias <- function(serie, n_min = 5) {
  cont <- table(serie)
  ok <- names(cont)[cont >= n_min]
  list(manter = serie %in% ok, ignoradas = names(cont)[cont < n_min])
}

# Grava uma tabela em CSV no padrão brasileiro (ponto e vírgula; vírgula decimal),
# que abre direto no Excel em português. Como o ClimaLens, todo número sai com no
# máximo 4 casas decimais.
gravar <- function(tabela, nome) {
  if (is.data.frame(tabela)) tabela[] <- lapply(tabela, function(x) if (is.numeric(x)) arred(x, 4) else x)
  dir.create(config$pasta_saida, showWarnings = FALSE, recursive = TRUE)
  caminho <- file.path(config$pasta_saida, nome)
  # A marca UTF-8 (BOM) no início faz o Excel abrir os acentos corretamente.
  con <- file(caminho, open = "w", encoding = "UTF-8")
  on.exit(close(con))
  cat("\ufeff", file = con)
  write.csv2(tabela, con, row.names = FALSE, na = "")
  invisible(caminho)
}

# ------------------------------------------------------------------------------
# Faixas de leitura da silhueta média (valor arredondado para duas casas antes):
#   0,71 a 1,00: estrutura forte | 0,51 a 0,70: razoável
#   0,26 a 0,50: fraca, pode ser artificial | até 0,25: sem estrutura substancial
# ------------------------------------------------------------------------------
classificar_silhueta <- function(valor) {
  if (is.null(valor) || !is.finite(valor)) return(list(faixa = "nao_calculada", rotulo = "Não calculada", intervalo = NA))
  v <- floor(valor * 100 + 0.5 + 1e-9) / 100
  if (v >= 0.71) return(list(faixa = "forte", rotulo = "Estrutura forte", intervalo = "0,71 a 1,00"))
  if (v >= 0.51) return(list(faixa = "razoavel", rotulo = "Estrutura razoável", intervalo = "0,51 a 0,70"))
  if (v >= 0.26) return(list(faixa = "fraca", rotulo = "Estrutura fraca, pode ser artificial", intervalo = "0,26 a 0,50"))
  list(faixa = "sem_estrutura", rotulo = "Sem estrutura substancial", intervalo = "até 0,25")
}

# Escreve um número como o Python escreve nos textos das ressalvas (ex.: 1 -> "1.0").
num_txt <- function(x) {
  if (is.na(x)) return("None")
  if (x == round(x)) return(sprintf("%.1f", x))
  format(x, digits = 15)
}

# ==============================================================================
# SIGILO CONTRA DEDUÇÃO POR SUBTRAÇÃO
# ------------------------------------------------------------------------------
# Esconder só as células com menos de 10 pessoas não basta: se o total é conhecido,
# a célula escondida sai por subtração. Por isso outras células também são escondidas.
# ==============================================================================

# Lista de contagens com total conhecido (ex.: pessoas por categoria). Esconde (NA)
# as de 1 a 9 e, se o que ficou escondido ainda puder ser obtido pelo total (só uma
# escondida, ou a soma das escondidas menor que 10), esconde também a menor visível.
ocultar_contagens <- function(contagens, n_min) {
  ocultas <- names(contagens)[contagens > 0 & contagens < n_min]
  while (length(ocultas) && (length(ocultas) == 1 || sum(contagens[ocultas]) < n_min)) {
    vis <- names(contagens)[!(names(contagens) %in% ocultas) & contagens > 0]
    if (!length(vis)) break
    ocultas <- c(ocultas, vis[order(contagens[vis], vis, method = "radix")[1]])
  }
  out <- contagens
  out[names(out) %in% ocultas] <- NA
  out
}

# Menor e maior valor que um leitor poderia atribuir à célula escondida (i, j),
# conhecendo as células visíveis e os totais de linha e coluna (programação linear).
limites_dedutiveis <- function(tab, oculta, i, j) {
  if (!requireNamespace("lpSolve", quietly = TRUE)) {
    stop("O sigilo das tabelas cruzadas usa o pacote lpSolve: install.packages('lpSolve')")
  }
  cels <- which(oculta, arr.ind = TRUE)
  nl <- nrow(tab); nc <- ncol(tab)
  A <- matrix(0, nl + nc, nrow(cels))
  for (v in seq_len(nrow(cels))) {
    A[cels[v, 1], v] <- 1
    A[nl + cels[v, 2], v] <- 1
  }
  escondido <- ifelse(oculta, tab, 0)
  b <- c(rowSums(escondido), colSums(escondido))
  obj <- as.numeric(cels[, 1] == i & cels[, 2] == j)
  r_min <- lpSolve::lp("min", obj, A, rep("=", nl + nc), b)
  r_max <- lpSolve::lp("max", obj, A, rep("=", nl + nc), b)
  if (r_min$status != 0 || r_max$status != 0) return(c(tab[i, j], tab[i, j]))
  c(r_min$objval, r_max$objval)
}

# Compara duas "chaves" em ordem: primeiro elemento, depois o segundo, e assim por diante.
chave_menor <- function(a, b) {
  for (k in seq_along(a)) if (a[k] != b[k]) return(a[k] < b[k])
  FALSE
}

# Decide quais células de uma tabela cruzada ficam escondidas. Primeiro as de 1 a 9
# pessoas (e as de 'forcar'); depois, outras, até que nenhuma das primeiras possa ser
# deduzida: com o que ficou visível, o leitor não consegue obter o valor nem concluir
# que ele é menor que 10. Devolve uma matriz TRUE/FALSE (TRUE = escondida).
ocultar_tabela_cruzada <- function(tab, n_min, forcar = NULL) {
  tab <- matrix(as.numeric(tab), nrow(tab), ncol(tab))
  oculta <- tab > 0 & tab < n_min
  if (!is.null(forcar)) oculta <- oculta | forcar
  if (!any(oculta)) return(oculta)
  nl <- nrow(tab); nc <- ncol(tab)
  tot_l <- rowSums(tab); tot_c <- colSums(tab)
  # células a proteger, linha a linha, da menor para a maior
  todas <- expand.grid(j = 1:nc, i = 1:nl)[, c("i", "j")]
  prot <- todas[oculta[cbind(todas$i, todas$j)] & tab[cbind(todas$i, todas$j)] > 0, ]
  prot <- prot[order(tab[cbind(prot$i, prot$j)]), ]
  for (p in seq_len(nrow(prot))) {
    i <- prot$i[p]; j <- prot$j[p]
    # Em linha ou coluna que soma menos de 10, o máximo possível é o próprio total;
    # então exige-se também que o zero continue possível.
    alvo <- min(n_min, tot_l[i], tot_c[j])
    exige_zero <- alvo < n_min
    repeat {
      lim <- limites_dedutiveis(tab, oculta, i, j)
      if (lim[2] >= alvo - 1e-6 && (!exige_zero || lim[1] <= 1e-6)) break
      if (all(oculta)) break
      # Esconder os quatro cantos de um retângulo permite mover pessoas entre eles sem
      # mudar nenhum total: é isso que impede a dedução.
      melhor <- NULL
      for (i2 in 1:nl) for (j2 in 1:nc) {
        if (i2 == i || j2 == j) next
        cand <- list(c(i, j2), c(i2, j), c(i2, j2))
        novas <- Filter(function(q) !oculta[q[1], q[2]], cand)
        if (!length(novas)) next
        sobe <- min(tab[i, j2], tab[i2, j])
        desce <- min(tab[i, j], tab[i2, j2])
        resolve <- (tab[i, j] + sobe >= alvo) && (!exige_zero || desce >= tab[i, j])
        custo <- sum(sapply(novas, function(q) tab[q[1], q[2]]))
        ganho <- sobe + (if (exige_zero) desce else 0)
        chave <- if (resolve) c(0, custo, length(novas)) else c(1, -ganho, custo)
        if (is.null(melhor) || chave_menor(chave, melhor$chave)) melhor <- list(chave = chave, novas = novas)
      }
      if (is.null(melhor)) {
        vis <- todas[!oculta[cbind(todas$i, todas$j)], ]
        k <- which.min(tab[cbind(vis$i, vis$j)])
        oculta[vis$i[k], vis$j[k]] <- TRUE
      } else {
        for (q in melhor$novas) oculta[q[1], q[2]] <- TRUE
      }
    }
  }
  oculta
}
