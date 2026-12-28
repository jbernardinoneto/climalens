# ==============================================================================
# 01 - LEITURA DAS PLANILHAS
# ------------------------------------------------------------------------------
# Lê a planilha de respostas e a tabela de itens, já preparadas pelo pesquisador.
# Não há higienização aqui: o script só CONFERE se cada resposta é um número
# inteiro da escala. O que não for (texto, número fora da escala) vira NA, que é
# a mesma regra do ClimaLens, e o script avisa quantas células foram afetadas.
# ==============================================================================

ler_tabela <- function(caminho, aba = 1) {
  if (!file.exists(caminho)) stop("Arquivo não encontrado: ", caminho)
  ext <- tolower(tools::file_ext(caminho))
  if (ext %in% c("xlsx", "xls")) {
    if (!requireNamespace("readxl", quietly = TRUE)) {
      stop("Para ler XLSX instale o pacote readxl: install.packages('readxl')")
    }
    tab <- as.data.frame(readxl::read_excel(caminho, sheet = aba, col_types = "text"),
                         check.names = FALSE, stringsAsFactors = FALSE)
  } else {
    # CSV: descobre sozinho se o separador é ";" (Excel em português) ou ","
    primeira <- readLines(caminho, n = 1, encoding = "UTF-8", warn = FALSE)
    sep <- if (lengths(regmatches(primeira, gregexpr(";", primeira))) >=
               lengths(regmatches(primeira, gregexpr(",", primeira)))) ";" else ","
    tab <- read.table(caminho, sep = sep, header = TRUE, colClasses = "character",
                      quote = "\"", na.strings = character(0), check.names = FALSE,
                      fileEncoding = "UTF-8-BOM", comment.char = "", strip.white = TRUE)
  }
  tab[] <- lapply(tab, function(x) { x <- enc2utf8(trimws(as.character(x))); x[is.na(x)] <- ""; x })
  tab
}

# Texto em minúsculas, sem acentos e sem espaços repetidos (só para comparar textos).
simplificar <- function(x) {
  x <- iconv(x, from = "UTF-8", to = "ASCII//TRANSLIT", sub = "")
  gsub("\\s+", " ", trimws(tolower(x)))
}

eh_sim <- function(x) simplificar(x) %in% c("sim", "s", "1", "true", "verdadeiro", "x", "yes")

# --- Tabela de itens ----------------------------------------------------------
itens <- ler_tabela(config$arquivo_itens, config$aba_itens)
names(itens) <- simplificar(names(itens))
if (!all(c("item", "dimensao") %in% names(itens))) {
  stop("A tabela de itens precisa das colunas 'item' e 'dimensao' (e, se houver, 'invertida' e 'excluir').")
}
if (!"invertida" %in% names(itens)) itens$invertida <- "nao"
if (!"excluir" %in% names(itens)) itens$excluir <- "nao"
itens <- itens[itens$item != "" & itens$dimensao != "", ]
itens$invertida <- eh_sim(itens$invertida)
itens$excluir <- eh_sim(itens$excluir)

# --- Planilha de respostas ----------------------------------------------------
dados_brutos <- ler_tabela(config$arquivo_dados, config$aba_dados)

faltando <- setdiff(itens$item, names(dados_brutos))
if (length(faltando)) stop("Itens da tabela que não existem na planilha: ", paste(faltando, collapse = ", "))

# Dimensões na ordem em que aparecem na tabela de itens (igual ao ClimaLens)
mapa_dim <- split(itens$item, factor(itens$dimensao, levels = unique(itens$dimensao)))
cols_itens <- unlist(mapa_dim, use.names = FALSE)

cols_demo <- config$colunas_demograficas
if (is.null(cols_demo)) cols_demo <- setdiff(names(dados_brutos), c(itens$item, config$coluna_id))

# --- Escala --------------------------------------------------------------------
s_min <- config$escala_min
s_max <- config$escala_max
if (is.null(s_min) || is.null(s_max)) stop("Informe a escala (escala_min e escala_max) no 00_configuracao.R.")
opcoes_escala <- seq(s_min, s_max)
n_opcoes <- length(opcoes_escala)
corte_fav <- if (is.null(config$corte_favoravel)) floor((s_min + s_max) / 2) + 1 else config$corte_favoravel
# Referência de concordância do AD_M: número de opções / 6 (escala de 5 pontos -> 0,8333)
corte_adm <- arred(n_opcoes / 6, 4)

# --- Respostas: número inteiro da escala ou NA ---------------------------------
# Aceita "5", "5.0" e "5,0". Qualquer texto ou número fora da escala vira NA.
notas_todas <- data.frame(row.names = seq_len(nrow(dados_brutos)))
fora_todas <- matrix(FALSE, nrow(dados_brutos), length(cols_itens), dimnames = list(NULL, cols_itens))
avisos_leitura <- data.frame(item = character(), textos_viraram_NA = integer(), fora_da_escala_viraram_NA = integer())
for (item in cols_itens) {
  x <- dados_brutos[[item]]
  eh_numero <- grepl("^[+-]?[0-9]+([.,][0-9]+)?$", x)
  v <- rep(NA_real_, length(x))
  v[eh_numero] <- as.numeric(sub(",", ".", x[eh_numero]))
  fora <- !is.na(v) & !(v %in% opcoes_escala)
  v[fora] <- NA
  fora_todas[, item] <- fora
  texto <- x != "" & !eh_numero
  if (any(texto) || any(fora)) {
    avisos_leitura <- rbind(avisos_leitura, data.frame(item = item, textos_viraram_NA = sum(texto),
                                                       fora_da_escala_viraram_NA = sum(fora)))
  }
  notas_todas[[item]] <- v
}
if (nrow(avisos_leitura)) {
  message("ATENÇÃO: há células que não são inteiros da escala (viraram NA). Veja saida/01_avisos_leitura.csv")
}
if (sum(!is.na(as.matrix(notas_todas))) == 0) stop("Nenhuma resposta válida dentro da escala.")

# --- Demografia -----------------------------------------------------------------
# Célula vazia vira "Prefiro não informar / Em branco" (igual ao ClimaLens).
# Agrupamentos e fusões de categorias devem ser feitos ANTES, na própria planilha,
# do mesmo jeito que foram feitos na página Categorização do ClimaLens.
demo_todas <- data.frame(row.names = seq_len(nrow(dados_brutos)))
for (col in cols_demo) {
  x <- dados_brutos[[col]]
  xs <- simplificar(x)
  x[xs == "" | xs %in% c("nan", "none", "null", "undefined")] <- "Prefiro não informar / Em branco"
  x[grepl("(prefiro nao|nao informar|nao responder|recusa)", xs) & xs != ""] <- "Prefiro não informar"
  demo_todas[[col]] <- x
}

message(sprintf("Leitura: %d respondentes, %d afirmativas em %d dimensões, %d variáveis demográficas. Escala %g a %g.",
                nrow(dados_brutos), length(cols_itens), length(mapa_dim), length(cols_demo), s_min, s_max))
gravar(avisos_leitura, "01_avisos_leitura.csv")
