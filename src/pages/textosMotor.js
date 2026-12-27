//ClimaLens - versão 1.0.0
/**
 * Textos que o motor estatístico (pyodideWorker.js) já entrega prontos em português.
 *
 * Cada linha liga o texto original do motor a um campo da seção `engineTexts` do i18n.
 * Os textos abaixo servem só para reconhecer o que veio do motor e não aparecem na tela:
 * para revisar ou traduzir, altere o campo no i18n. Se um texto mudar no motor, mude-o aqui também;
 * enquanto não houver correspondência, a tela mostra o texto do motor como ele veio.
 */
const TEXTOS_MOTOR = [
  // Magnitude do delta de Cliff
  ['magnitudeNegligible', 'desprezível'],
  ['magnitudeSmall', 'pequeno'],
  ['magnitudeModerate', 'moderado'],
  ['magnitudeLarge', 'grande'],
  ['magnitudeNotAssessed', 'não avaliado'],

  // Faixas da silhueta
  ['silhouetteNotCalculated', 'Não calculada'],
  ['silhouetteStrong', 'Estrutura forte'],
  ['silhouetteReasonable', 'Estrutura razoável'],
  ['silhouetteWeak', 'Estrutura fraca, pode ser artificial'],
  ['silhouetteNone', 'Sem estrutura substancial'],

  // Grau do indício, tipologia e origem dos grupos
  ['degreeProfile', 'Perfil de percepção (exploratório, não indica microclima)'],
  ['degreeReference', 'Referência institucional (maioria)'],
  ['degreeNotAssessed', 'Não avaliado (nenhum fator com {{min}} ou mais notas válidas)'],
  ['degreeStrong', 'Indício forte de microclima'],
  ['degreeModerate', 'Indício moderado de microclima (ver ressalvas)'],
  ['degreeWeak', 'Indício fraco (sem dimensão distinta e concordante ao mesmo tempo)'],
  ['degreeNotApplicable', 'Não se aplica (sem divisão demográfica)'],
  ['typologyGeneral', 'População geral (sem divisão demográfica significativa)'],
  ['typologyMajority', 'Maioria institucional (grupo de referência)'],
  ['typologyIntersectional', 'Grupo demográfico Interseccional: {{degree}}'],
  ['typologyDemographic', 'Grupo demográfico: {{degree}}'],
  [
    'typologyProfileConcentrated',
    'Perfil de percepção com concentração demográfica (exploratório)',
  ],
  [
    'typologyProfileNotConcentrated',
    'Perfil de percepção sem concentração demográfica (exploratório)',
  ],
  ['originDemographic', 'Via Demográfica (Árvore de Decisão)'],
  ['originPerception', 'Via de Percepção (Clusters PAM / Gower)'],
  ['ruleGeneralPopulation', 'População Geral (Nenhuma divisão demográfica significativa)'],

  // Ressalvas
  [
    'caveatBelowPrivacyFloor',
    'Grupo abaixo do piso de anonimato da LGPD (n = {{n}} < {{min}}); não deve ser divulgado isoladamente.',
  ],
  [
    'caveatSmallGroup',
    'Efetivo enxuto (n = {{n}}): confirme se essa percepção se repete em outras edições da pesquisa ou nos comentários abertos.',
  ],
  [
    'caveatHighDispersion',
    'Dispersão interna elevada (desvio médio AD_M = {{value}} pt, acima da referência de {{limit}} pt): os integrantes deste grupo divergem bastante entre si.',
  ],
  [
    'caveatNoProfileStructure',
    'Sem estrutura substancial de perfis (Silhueta = {{value}}): os dados formam um degradê contínuo, e não grupos separados.',
  ],
  [
    'caveatWeakProfileStructure',
    'Estrutura fraca de perfis (Silhueta = {{value}}): a divisão pode ser artificial.',
  ],
  [
    'caveatFactorsNotAssessed',
    'Fator(es) não avaliado(s) por haver menos de {{min}} pessoas com nota válida, no grupo ou no restante usado na comparação: {{factors}}. Não conta(m) para o indício.',
  ],
  [
    'caveatHighNa',
    'Alta taxa de NA (respostas desconsideradas) neste grupo em {{dimensions}}: a nota reflete apenas os itens que esses respondentes avaliaram.',
  ],
  [
    'caveatDivided',
    'Grupo diferente do restante, mas dividido internamente em {{dimensions}}: nessa(s) dimensão(ões) não há concordância suficiente para falar em microclima.',
  ],
  [
    'caveatLowContrast',
    'Contraste moderado/baixo frente ao restante do órgão (maior |Delta de Cliff| = {{value}}, abaixo de {{limit}}).',
  ],

  // Fatores e categorias
  [
    'factorNotAssessedInGroup',
    'Não avaliado: menos de {{min}} pessoas com nota válida neste fator no grupo',
  ],
  [
    'factorNotAssessedInRest',
    'Não avaliado: menos de {{min}} pessoas com nota válida neste fator no restante da organização',
  ],
  ['factorNotChosen', 'não escolhido para a rodada'],
  ['factorStatementsRemoved', 'todas as afirmativas retiradas'],
  ['concentrationWithPercent', 'Concentração acima do esperado ({{percent}}% do cluster)'],
  ['concentrationHidden', 'Concentração acima do esperado (número de pessoas oculto por sigilo)'],
  ['adjustmentPairs', 'Benjamini-Hochberg sobre todos os pares avaliados na rodada'],
  ['adjustmentGeneralTests', 'Benjamini-Hochberg sobre todos os testes gerais da rodada'],

  // Sigilo das exclusões e aviso de base grande
  ['exclusionsNone', 'Nenhum questionário foi excluído.'],
  [
    'exclusionsTableHidden',
    'Tabela omitida por sigilo: com menos de {{min}} questionários excluídos, ela revelaria o perfil de quem foi excluído.',
  ],
  [
    'exclusionsVariablesHidden',
    'Variáveis omitidas por sigilo (alguma categoria com menos de {{min}} pessoas excluídas ou mantidas).',
  ],
  [
    'largeBaseWarning',
    'Base com {{n}} respondentes: no navegador o processamento pode levar vários minutos e exigir muita memória. Se travar, feche outras abas e tente novamente.',
  ],

  // Mensagens de progresso
  ['progressStarting', 'Iniciando ambiente analítico local (Pyodide v0.27.2)...'],
  [
    'progressLibraries',
    'Carregando bibliotecas matemáticas (NumPy, SciPy, Pandas, Scikit-Learn)...',
  ],
  ['progressReapplyScale', 'Reaplicando a preparação dos dados (escala, NA e demografia)...'],
  ['progressReadScale', 'Passo 1/2: Lendo escala, respostas válidas e variáveis demográficas...'],
  [
    'progressReapplyAlpha',
    'Reaplicando a preparação dos dados (alfa de Cronbach e auditoria de NA)...',
  ],
  ['progressAlpha', 'Passo 2/2: Calculando alfa de Cronbach e auditando NA...'],
  ['progressScores', 'Calculando notas das dimensões na escala original...'],
  ['progressDemographicPath', 'Executando Via Demográfica (Kruskal-Wallis e Árvore de Decisão)...'],
  ['progressProfiles', 'Calculando perfis de percepção (exploratórios)...'],
  ['progressEvidence', 'Consolidando indícios de microclima e painel de ressalvas...'],
  ['progressDone', 'Diagnóstico concluído!'],

  // Erros
  [
    'errorScaleMissing',
    'A escala do questionário não foi informada. Defina a escala (valor mínimo e máximo) na página Categorização antes de processar.',
  ],
  ['errorNoValidAnswers', 'Nenhuma resposta válida foi encontrada dentro dos limites da escala.'],
  ['errorFactorsNotList', 'A escolha de fatores deve ser uma lista de nomes.'],
  [
    'errorNoFactorChosen',
    'Nenhum fator foi escolhido. Selecione ao menos um fator para a análise.',
  ],
  ['errorFactorsNotFound', 'Fator(es) escolhido(s) não encontrado(s) na planilha: {{factors}}.'],
  ['errorEmptySheet', 'A planilha enviada para análise está vazia.'],
  ['errorNoDimension', 'Nenhuma coluna foi classificada como dimensão do clima.'],
  [
    'errorAllStatementsRemoved',
    'Todas as afirmativas foram excluídas. Mantenha ao menos uma dimensão ativa.',
  ],
  ['errorUnknownCommand', "Comando desconhecido enviado ao pyodideWorker: '{{command}}'"],
];

const escaparRegex = (texto) => texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const PADROES = TEXTOS_MOTOR.map(([campo, modelo]) => ({
  campo,
  regex: new RegExp(
    `^${modelo
      .split(/\{\{(\w+)\}\}/)
      .map((parte, i) => (i % 2 ? `(?<${parte}>.+?)` : escaparRegex(parte)))
      .join('')}$`,
  ),
}));

/** Devolve o campo do i18n correspondente a um texto do motor; sem correspondência, o próprio texto. */
export function traduzirTextoMotor(t, texto) {
  if (typeof texto !== 'string' || texto === '') return texto;
  for (const { campo, regex } of PADROES) {
    const achado = regex.exec(texto);
    if (achado) {
      const valores = { ...achado.groups };
      if (valores.degree) valores.degree = traduzirTextoMotor(t, valores.degree);
      return t(`engineTexts.${campo}`, valores);
    }
  }
  return texto;
}

/** Regra de um grupo da árvore: "Lotação ∈ [A, B] E Vínculo ∈ [C]". Só o conector "E" é texto. */
export function traduzirRegra(t, regra) {
  if (typeof regra !== 'string') return regra;
  return traduzirTextoMotor(t, regra).replace(
    /\] E (?=[^[\]]+ ∈ \[)/g,
    () => `] ${t('engineTexts.ruleAnd')} `,
  );
}

/** Erros do Python chegam com o rastreamento completo; só a mensagem final tem campo no i18n. */
export function traduzirErroMotor(t, erro) {
  const texto = String(erro);
  const partes = /^([\s\S]*ValueError: )([^\n]+)(\s*)$/.exec(texto);
  return partes
    ? `${partes[1]}${traduzirTextoMotor(t, partes[2])}${partes[3]}`
    : traduzirTextoMotor(t, texto);
}
