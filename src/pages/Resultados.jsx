import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import RelatorioResultadosPdf from './RelatorioResultadosPdf';
import { traduzirRegra, traduzirTextoMotor } from './textosMotor';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  Radar,
} from 'recharts';
import {
  BarChart3,
  ArrowLeft,
  CheckCircle,
  AlertCircle,
  Award,
  Layers,
  GitBranch,
  FileSpreadsheet,
  ShieldAlert,
  Info,
  ChevronDown,
  Download,
  FileText,
} from 'lucide-react';

// Média institucional no Radar: cinza neutro fora da paleta dos grupos, para não coincidir com a cor do grupo.
const COR_RADAR_INSTITUICAO = '#64748b';

const CORES_CATEGORIAS = [
  '#224C6A', // azul-marinho
  '#A09BE1', // lilás
  '#1D6D88', // petróleo
  '#F29071', // coral
  '#AE5D94', // magenta
  '#5DC8C9', // turquesa
  '#536CBA', // índigo
  '#80A89D', // sálvia
  '#664295', // roxo
  '#D56E7A', // rosa
  '#F1B8A6', // pêssego
  '#459BBB', // azul-céu
];

/** Mesmas faixas do worker; usada quando o resultado foi gerado por uma versão anterior. */
function rotuloSilhueta(t, valor, classificacao) {
  if (classificacao?.rotulo) return traduzirTextoMotor(t, classificacao.rotulo);
  if (valor === null || valor === undefined) return t('engineTexts.silhouetteNotCalculated');
  const v = Math.round(Number(valor) * 100) / 100;
  if (v >= 0.71) return t('engineTexts.silhouetteStrong');
  if (v >= 0.51) return t('engineTexts.silhouetteReasonable');
  if (v >= 0.26) return t('engineTexts.silhouetteWeak');
  return t('engineTexts.silhouetteNone');
}

function formatarNumero(valor, casas = 2) {
  if (valor === null || valor === undefined || Number.isNaN(Number(valor))) return '—';
  return Number(valor).toFixed(casas);
}

function formatarP(t, valor) {
  if (valor === null || valor === undefined) return '—';
  return Number(valor) < 0.001 ? t('resultsPage.pValueLessThan') : Number(valor).toFixed(3);
}

function NoEstruturaArvore({ no, profundidade = 0 }) {
  const { t } = useTranslation();
  if (!no) return null;

  if (no.tipo === 'folha') {
    return (
      <div
        style={{ marginLeft: `${profundidade * 14}px` }}
        className="p-3 rounded-lg bg-sky-50 border border-sky-200 text-xs text-gray-800"
      >
        <div className="flex items-center justify-between gap-2 font-semibold text-sky-900">
          <span>{t('common.group', { id: no.id_folha })}</span>
          <span className="px-2 py-0.5 rounded-full bg-sky-100 border border-sky-300 text-sky-800">
            {t('common.sampleSize', { n: no.n })}
          </span>
        </div>
        <p className="text-gray-700 mt-1">{traduzirRegra(t, no.regra)}</p>
      </div>
    );
  }

  return (
    <div style={{ marginLeft: `${profundidade * 14}px` }} className="space-y-2">
      <div className="p-3 rounded-lg bg-gray-50 border border-gray-200 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold text-sky-900">
            {t('resultsPage.tree.splitBy', { variable: no.variavel_divisao })}
          </span>
          <span className="text-gray-500">
            {t('resultsPage.tree.sampleAndP', {
              n: no.n,
              p: no.p_ajustado_sidak ?? no.p_bonferroni,
            })}
          </span>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-2 text-gray-600">
          <span className="bg-sky-100 text-sky-900 px-2 py-0.5 rounded">
            {t('resultsPage.tree.branch1', {
              categories: (no.categorias_esquerda || []).join(', '),
            })}
          </span>
          <span className="bg-gray-200 text-gray-800 px-2 py-0.5 rounded">
            {t('resultsPage.tree.branch2', {
              categories: (no.categorias_direita || []).join(', '),
            })}
          </span>
        </div>
      </div>

      <div className="space-y-2 border-l-2 border-sky-200 pl-2">
        <NoEstruturaArvore no={no.esquerda} profundidade={profundidade + 1} />
        <NoEstruturaArvore no={no.direita} profundidade={profundidade + 1} />
      </div>
    </div>
  );
}

/**
 * Bloco explicativo de cada aba: método usado e como ler os resultados.
 * Usa <details>/<summary>, que leitores de tela anunciam como "expandido/recolhido".
 * Começa recolhido; o usuário expande clicando no título.
 */
function PainelExplicativo({ titulo, cards, className = '' }) {
  return (
    <details
      className={`group bg-sky-50 rounded-xl border border-sky-200 text-xs text-gray-800 ${className}`}
    >
      <summary className="px-4 py-3 cursor-pointer font-semibold text-sky-950 flex items-center gap-2 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500">
        <Info size={16} className="text-sky-800 shrink-0" aria-hidden="true" />
        <span className="flex-1">{titulo}</span>
        <ChevronDown
          size={16}
          className="text-sky-800 shrink-0 transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="px-4 pb-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {cards.map((card) => (
          <section
            key={card.titulo}
            aria-label={card.titulo}
            className="bg-white/80 p-3 rounded-lg border border-sky-100"
          >
            <h3 className="text-xs font-bold text-sky-950 mb-1">{card.titulo}</h3>
            <ul className="list-disc pl-4 space-y-1 leading-relaxed text-gray-700">
              {card.itens.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </details>
  );
}

/**
 * Converte o repositório inteiro em CSV, sem perda: uma linha por campo do registro,
 * com o conteúdo em JSON. É o formato que a página Dados reconhece e restaura.
 */
function montarCsvRepositorio(repositorio) {
  const meta = {
    formato: 'climalens_json_csv',
    versao: 1,
    dataExportacao: new Date().toISOString(),
  };
  const linhas = Object.entries({ _meta: meta, ...repositorio })
    .filter(([, valor]) => valor !== undefined)
    .map(([chave, valor]) => ({ chave, valor_json: JSON.stringify(valor) }));

  return Papa.unparse(linhas, { columns: ['chave', 'valor_json'] });
}

/** Na planilha, p arredondado para zero vira "< 0,0001" (nenhum valor-p é exatamente zero). */
const pPlanilha = (t, p) => {
  if (p === null || p === undefined) return '';
  return Number(p) === 0 ? t('resultsPage.excel.pValueZero') : p;
};
const simNao = (t, valor) =>
  valor === null || valor === undefined ? '' : valor ? t('common.yes') : t('common.no');

/**
 * Regra única de significância do par. O worker 4.2.1 já entrega o indicador combinado; repetir a
 * condição do teste geral aqui corrige também os resultados salvos pela versão 4.2.0.
 */
const parSignificativo = (par, geralSignificativo) =>
  par.significativo === null || par.significativo === undefined
    ? par.significativo
    : Boolean(par.significativo && geralSignificativo);

/**
 * Planilha com os resultados completos, significativos ou não: testes gerais, contrastes entre
 * pares e correlação item-resto. A primeira aba registra a rodada (fatores, critérios e ajustes).
 */
function montarPlanilhaCompleta(repositorio, t, idioma) {
  const { resultadosGerais: res, dataConclusao } = repositorio.estadoProcessamento;
  const exp = res.exportacao_completa;
  const selecao = res.meta?.selecao_fatores;
  const naoUsados = selecao?.nao_usados || [];
  const criterios = res.triangulacao_homologacao?.criterios_aplicados || {};

  // Situação do teste geral de cada fator x variável, para o indicador único dos pares
  const pares = exp.contrastes.map((l) => ({
    ...l,
    significativo: parSignificativo(
      l,
      res.demografia?.[l.variavel]?.post_hoc?.[l.fator]?.significativo,
    ),
  }));
  const paresAvaliados = pares.filter((l) => l.avaliado);

  const rodada = [
    [t('resultsPage.excel.repository'), repositorio.nome],
    [
      t('resultsPage.excel.processedAt'),
      dataConclusao ? new Date(dataConclusao).toLocaleString(idioma) : '',
    ],
    [t('resultsPage.excel.engineVersion'), res.meta?.versao_motor],
    [t('resultsPage.excel.respondentsAnalyzed'), res.meta?.n_valido_analise],
    [t('resultsPage.excel.factorsUsed'), (selecao?.usados || []).join('; ')],
    [
      t('resultsPage.excel.factorsOutside'),
      naoUsados.length > 0
        ? naoUsados
            .map((f) =>
              t('resultsPage.excel.factorOutsideItem', {
                factor: f.fator,
                alpha: f.alfa_cronbach ?? t('common.notCalculated'),
                reason: traduzirTextoMotor(t, f.motivo),
              }),
            )
            .join('; ')
        : t('resultsPage.excel.noneOutside'),
    ],
    [t('resultsPage.excel.informedReason'), selecao?.motivo_informado || ''],
    [t('resultsPage.excel.significanceLevel'), exp.resumo.alpha_sig],
    [
      t('resultsPage.excel.generalTestsAdjustment'),
      traduzirTextoMotor(t, exp.resumo.ajuste_testes_gerais),
    ],
    [t('resultsPage.excel.pairsAdjustment'), traduzirTextoMotor(t, exp.resumo.ajuste_pares)],
    [t('resultsPage.excel.minValidScores'), criterios.n_min_fator ?? ''],
    [
      t('resultsPage.excel.generalTestsCount'),
      `${exp.resumo.n_testes_gerais_significativos} / ${exp.resumo.n_testes_gerais}`,
    ],
    [
      t('resultsPage.excel.pairsCount'),
      `${paresAvaliados.filter((l) => l.significativo).length} / ${paresAvaliados.length}`,
    ],
    [t('resultsPage.excel.pairRule'), t('common.pairRule')],
    [t('resultsPage.excel.pairsNotAssessed'), exp.resumo.n_contrastes_nao_avaliados],
  ];

  const testes = exp.testes_gerais.map((l) => ({
    [t('common.variable')]: l.variavel,
    [t('resultsPage.excel.factor')]: l.fator,
    [t('resultsPage.excel.status')]: l.avaliado
      ? t('resultsPage.excel.assessed')
      : t('common.notAssessed'),
    [t('resultsPage.excel.hStatistic')]: l.kw_stat ?? '',
    [t('resultsPage.excel.degreesOfFreedom')]: l.graus_liberdade ?? '',
    [t('resultsPage.excel.epsilonSquared')]: l.epsilon2 ?? '',
    [t('resultsPage.excel.pValue')]: pPlanilha(t, l.p_value),
    [t('resultsPage.excel.adjustedPValue')]: pPlanilha(t, l.p_bh),
    [t('common.significant')]: simNao(t, l.significativo),
  }));

  const contrastes = pares.map((l) => ({
    [t('common.variable')]: l.variavel,
    [t('resultsPage.excel.factor')]: l.fator,
    [t('resultsPage.excel.category1')]: l.categoria_1,
    [t('resultsPage.excel.category2')]: l.categoria_2,
    [t('resultsPage.excel.status')]: l.avaliado
      ? t('resultsPage.excel.assessed')
      : t('common.notAssessed'),
    [t('resultsPage.excel.generalTestAdjustedP')]: pPlanilha(t, l.teste_geral_p_bh),
    [t('resultsPage.excel.pairAdjustedP')]: pPlanilha(t, l.p_bh),
    [t('common.cliffDelta')]: l.delta_cliff ?? '',
    [t('resultsPage.excel.significantYesNo')]: simNao(t, l.significativo),
    [t('resultsPage.excel.magnitude')]: l.avaliado ? traduzirTextoMotor(t, l.magnitude) : '',
    [t('resultsPage.excel.pairH')]: l.kw_stat ?? '',
    [t('resultsPage.excel.pairRawP')]: pPlanilha(t, l.p_value),
  }));

  const itemResto = exp.correlacao_item_resto.map((l) => ({
    [t('resultsPage.excel.factor')]: l.fator,
    [t('common.statement')]: l.afirmativa,
    [t('resultsPage.excel.usedInRound')]: simNao(t, l.usado_na_rodada),
    [t('resultsPage.excel.itemRestCorrelation')]:
      l.correlacao_item_resto ?? t('resultsPage.excel.correlationNotCalculated'),
    [t('resultsPage.excel.validPairs')]: l.n ?? '',
    [t('resultsPage.excel.factorAlpha')]: l.alfa_cronbach_fator ?? '',
  }));

  const pasta = XLSX.utils.book_new();
  const incluir = (nome, folha, larguras) => {
    folha['!cols'] = larguras.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(pasta, folha, nome);
  };
  incluir(t('resultsPage.excel.sheetRound'), XLSX.utils.aoa_to_sheet(rodada), [48, 90]);
  incluir(
    t('resultsPage.excel.sheetGeneralTests'),
    XLSX.utils.json_to_sheet(testes),
    [22, 38, 14, 18, 18, 18, 12, 22, 14],
  );
  incluir(
    t('resultsPage.excel.sheetContrasts'),
    XLSX.utils.json_to_sheet(contrastes),
    [22, 38, 28, 28, 14, 24, 18, 14, 22, 14, 10, 20],
  );
  incluir(
    t('resultsPage.excel.sheetItemRest'),
    XLSX.utils.json_to_sheet(itemResto),
    [38, 70, 16, 32, 14, 26],
  );
  return pasta;
}

const nomeParaArquivo = (nome) => nome.trim().replace(/[\s\\/:*?"<>|]+/g, '_');

export default function Resultados() {
  const { t, i18n } = useTranslation();
  const datasets = useLiveQuery(() => db.datasets.toArray());

  const [datasetAtivo, setDatasetAtivo] = useState(null);
  const [feedbackExportacao, setFeedbackExportacao] = useState(null);
  const [repositorioPdf, setRepositorioPdf] = useState(null); // em geração de PDF
  const [abaAtiva, setAbaAtiva] = useState('microclimas'); // 'microclimas' | 'geral' | 'demografia' | 'clusters' | 'auditoria'
  const [grupoSelecionadoId, setGrupoSelecionadoId] = useState(null);
  const [mostrarExploratorios, setMostrarExploratorios] = useState(false);
  const [variavelDemoSelecionada, setVariavelDemoSelecionada] = useState('');
  const [metricaDemoGrafico, setMetricaDemoGrafico] = useState('medianas'); // 'medianas' | 'medias'

  const repositoriosProcessados = useMemo(
    () => (datasets || []).filter((d) => Boolean(d.estadoProcessamento?.resultadosGerais)),
    [datasets],
  );

  const resultados = datasetAtivo?.estadoProcessamento?.resultadosGerais || null;
  const escala = resultados?.meta?.escala || { min: 1, max: 6 };
  const criteriosTexto = resultados?.triangulacao_homologacao?.criterios_aplicados || {};
  const opcoesTexto = resultados?.meta?.opcoes_calculo || {};
  const txtNMin = criteriosTexto.n_min_lgpd ?? 10;
  const txtDelta = formatarNumero(criteriosTexto.delta_cliff_min ?? 0.33);
  const txtAdm = formatarNumero(criteriosTexto.adm_max_escala);
  const txtNFator = criteriosTexto.n_min_fator ?? txtNMin;
  const txtCorteFav =
    escala?.corte_favoravel != null ? formatarNumero(escala.corte_favoravel, 1) : null;
  const txtPomp = (opcoesTexto.metodoPercentual || 'pomp') === 'pomp';
  const dimensoesNomes = useMemo(
    () => Object.keys(resultados?.clima_geral?.dimensoes || {}),
    [resultados],
  );
  const variaveisDemoNomes = useMemo(() => Object.keys(resultados?.demografia || {}), [resultados]);

  // Worker 4.1.x: só grupos demográficos (folhas da árvore) podem receber indício de microclima.
  // Os clusters de percepção ficam apenas na aba exploratória.
  const microclimasDestaque = useMemo(
    () => resultados?.triangulacao_homologacao?.climas_de_grupo_homologados || [],
    [resultados],
  );
  const outrosGrupos = useMemo(
    () => resultados?.triangulacao_homologacao?.grupos_candidatos_rejeitados || [],
    [resultados],
  );
  const todosGrupos = useMemo(
    () => [...microclimasDestaque, ...outrosGrupos],
    [microclimasDestaque, outrosGrupos],
  );

  useEffect(() => {
    if (resultados) {
      if (microclimasDestaque.length > 0) {
        setGrupoSelecionadoId((prev) =>
          todosGrupos.some((g) => g.id_grupo === prev) ? prev : microclimasDestaque[0].id_grupo,
        );
      } else if (outrosGrupos.length > 0) {
        setGrupoSelecionadoId(outrosGrupos[0].id_grupo);
      } else {
        setGrupoSelecionadoId(null);
      }

      if (variaveisDemoNomes.length > 0) {
        setVariavelDemoSelecionada((prev) =>
          variaveisDemoNomes.includes(prev) ? prev : variaveisDemoNomes[0],
        );
      } else {
        setVariavelDemoSelecionada('');
      }
    }
  }, [resultados, microclimasDestaque, outrosGrupos, todosGrupos, variaveisDemoNomes]);

  const grupoSelecionado = useMemo(
    () =>
      todosGrupos.find((g) => g.id_grupo === grupoSelecionadoId) ||
      microclimasDestaque[0] ||
      outrosGrupos[0] ||
      null,
    [todosGrupos, microclimasDestaque, outrosGrupos, grupoSelecionadoId],
  );

  // Cor do grupo selecionado no Radar: a mesma bolinha da lista de indícios de microclima.
  // Demais grupos (sem bolinha na lista) mantêm a cor anterior do Radar.
  const corRadarGrupo = useMemo(() => {
    const idx = grupoSelecionado
      ? microclimasDestaque.findIndex((g) => g.id_grupo === grupoSelecionado.id_grupo)
      : -1;
    return idx >= 0 ? CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length] : CORES_CATEGORIAS[1];
  }, [grupoSelecionado, microclimasDestaque]);

  // Dados para o Radar do grupo selecionado vs. média institucional
  const dadosRadarGrupo = useMemo(() => {
    if (!grupoSelecionado || !resultados?.clima_geral?.dimensoes) return [];
    const dimsGeral = resultados.clima_geral.dimensoes;
    const dimsGrupo = grupoSelecionado.perfil?.dimensoes || {};

    // Fator não avaliado no grupo fica fora do radar (e não como nota zero)
    return dimensoesNomes
      .filter((dim) => dimsGrupo[dim] && dimsGrupo[dim].avaliado !== false)
      .map((dim) => ({
        dimensao: dim.length > 18 ? `${dim.slice(0, 18)}…` : dim,
        dimensaoCompleta: dim,
        Grupo: dimsGrupo[dim].media_bruta,
        Instituicao: dimsGeral[dim]?.media,
      }));
  }, [grupoSelecionado, resultados, dimensoesNomes]);

  // Dados para gráfico de barras do clima geral
  const dadosBarrasGeral = useMemo(() => {
    const dimsGeral = resultados?.clima_geral?.dimensoes || {};
    return dimensoesNomes.map((dim) => ({
      dimensao: dim.length > 16 ? `${dim.slice(0, 16)}…` : dim,
      dimensaoCompleta: dim,
      Mediana: dimsGeral[dim]?.mediana ?? null,
      Media: dimsGeral[dim]?.media ?? null,
    }));
  }, [resultados, dimensoesNomes]);

  // Categorias e dados de barras para a variável demográfica selecionada
  const categoriasDemoAtuais = useMemo(() => {
    if (!variavelDemoSelecionada || !resultados?.demografia?.[variavelDemoSelecionada]) return [];
    const postHoc = resultados.demografia[variavelDemoSelecionada].post_hoc || {};
    const setCats = new Set();
    Object.values(postHoc).forEach((st) => {
      Object.keys(st[metricaDemoGrafico] || st.medias || {}).forEach((cat) => setCats.add(cat));
    });
    return Array.from(setCats);
  }, [variavelDemoSelecionada, resultados, metricaDemoGrafico]);

  const dadosBarrasDemografia = useMemo(() => {
    if (!variavelDemoSelecionada || !resultados?.demografia?.[variavelDemoSelecionada]) return [];
    const postHoc = resultados.demografia[variavelDemoSelecionada].post_hoc || {};

    return dimensoesNomes.map((dim) => {
      const linha = {
        dimensao: dim.length > 15 ? `${dim.slice(0, 15)}…` : dim,
        dimensaoCompleta: dim,
      };
      const mapaValores = postHoc[dim]?.[metricaDemoGrafico] || postHoc[dim]?.medias || {};
      categoriasDemoAtuais.forEach((cat) => {
        linha[cat] = mapaValores[cat] ?? null;
      });
      return linha;
    });
  }, [
    variavelDemoSelecionada,
    resultados,
    dimensoesNomes,
    categoriasDemoAtuais,
    metricaDemoGrafico,
  ]);

  // Comparações par-a-par relevantes (Delta de Cliff >= 0.15) nas dimensões significativas da variável demográfica
  const destaquesParesDemografia = useMemo(() => {
    if (!variavelDemoSelecionada || !resultados?.demografia?.[variavelDemoSelecionada]) return [];
    const postHoc = resultados.demografia[variavelDemoSelecionada].post_hoc || {};
    const lista = [];

    Object.entries(postHoc).forEach(([dim, info]) => {
      if (!info.significativo) return;
      (info.comparacoes_pares || []).forEach((cp) => {
        if (Math.abs(cp.delta_cliff || 0) >= 0.15) {
          lista.push({
            dimensao: dim,
            p_geral: info.p_bh ?? info.p_value,
            p_par: cp.p_bh,
            significativo_par: parSignificativo(cp, info.significativo),
            par: (cp.par || []).join(` ${t('common.versus')} `),
            delta_cliff: cp.delta_cliff,
            magnitude: cp.magnitude,
          });
        }
      });
    });

    return lista.sort((a, b) => Math.abs(b.delta_cliff) - Math.abs(a.delta_cliff));
  }, [variavelDemoSelecionada, resultados, t]);

  // Dados para gráfico comparando todos os clusters PAM simultaneamente
  const clustersNivel = useMemo(
    () => resultados?.via_nao_supervisionada_4b?.nivel?.clusters || [],
    [resultados],
  );

  const dadosBarrasClusters = useMemo(() => {
    if (!clustersNivel.length) return [];
    return dimensoesNomes.map((dim) => {
      const linha = {
        dimensao: dim.length > 15 ? `${dim.slice(0, 15)}…` : dim,
        dimensaoCompleta: dim,
      };
      clustersNivel.forEach((cl) => {
        linha[cl.codigo_curto] = cl.perfil?.dimensoes?.[dim]?.media_bruta ?? null;
      });
      return linha;
    });
  }, [clustersNivel, dimensoesNomes]);

  // Planilha com todos os resultados da rodada aberta, inclusive os não significativos
  const exportarResultadosCompletos = () => {
    setFeedbackExportacao(null);
    if (!resultados?.exportacao_completa) {
      setFeedbackExportacao({
        type: 'error',
        message: t('resultsPage.exportFullOutdated'),
      });
      return;
    }
    try {
      XLSX.writeFile(
        montarPlanilhaCompleta(datasetAtivo, t, i18n.language),
        t('resultsPage.excel.fileName', { name: nomeParaArquivo(datasetAtivo.nome) }),
      );
      setFeedbackExportacao({
        type: 'success',
        message: t('resultsPage.exportFullSuccess'),
      });
    } catch (error) {
      console.error(error);
      setFeedbackExportacao({
        type: 'error',
        message: t('resultsPage.exportFullError'),
      });
    }
  };

  const exportarRepositorio = async (id) => {
    setFeedbackExportacao(null);
    try {
      // Lê direto do banco para exportar sempre a versão mais recente
      const repositorio = await db.datasets.get(id);
      if (!repositorio) throw new Error('Repositório não encontrado.');

      const blob = new Blob(['\uFEFF' + montarCsvRepositorio(repositorio)], {
        type: 'text/csv;charset=utf-8;',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const nomeArquivo = nomeParaArquivo(repositorio.nome);
      link.href = url;
      link.download = t('resultsPage.csvFileName', { name: nomeArquivo });
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      setFeedbackExportacao({
        type: 'success',
        message: t('resultsPage.exportRepoSuccess', { name: repositorio.nome }),
      });
    } catch (error) {
      console.error(error);
      setFeedbackExportacao({
        type: 'error',
        message: t('resultsPage.exportRepoError'),
      });
    }
  };

  // ============================================================================
  // VISÃO 1: SELEÇÃO DE REPOSITÓRIO PROCESSADO
  // ============================================================================
  if (!datasetAtivo) {
    return (
      <div className="space-y-8">
        <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
          <BarChart3 className="text-sky-800" aria-hidden="true" />
          <span>{t('menu.results')}</span>
        </h1>

        <p className="text-gray-600">{t('resultsPage.selectRepoDescription')}</p>

        {feedbackExportacao && (
          <div
            role={feedbackExportacao.type === 'error' ? 'alert' : 'status'}
            className={`px-4 py-3 rounded-lg text-sm font-medium border ${
              feedbackExportacao.type === 'error'
                ? 'bg-red-50 text-red-800 border-red-200'
                : 'bg-sky-50 text-sky-800 border-sky-200'
            }`}
          >
            {feedbackExportacao.message}
          </div>
        )}

        {repositorioPdf && (
          <RelatorioResultadosPdf
            repositorio={repositorioPdf}
            cores={CORES_CATEGORIAS}
            corInstituicao={COR_RADAR_INSTITUICAO}
            onConcluir={() => setRepositorioPdf(null)}
          />
        )}

        <div aria-live="polite">
          {!datasets ? (
            <p className="text-gray-500">{t('common.loadingRepos')}</p>
          ) : repositoriosProcessados.length === 0 ? (
            <div className="text-center py-10 bg-white border border-gray-200 rounded-xl border-dashed">
              <FileSpreadsheet
                className="mx-auto h-12 w-12 text-gray-400 mb-3"
                aria-hidden="true"
              />
              <p className="text-gray-500">{t('resultsPage.emptyRepos')}</p>
              <p className="text-sm text-gray-400 mt-1">{t('resultsPage.emptyReposHint')}</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {repositoriosProcessados.map((dataset) => {
                const res = dataset.estadoProcessamento.resultadosGerais;
                const totalDestaque = res?.triangulacao_homologacao?.total_climas_homologados ?? 0;
                const rotuloAbrirResultados = t('resultsPage.openResultsWithName', {
                  name: dataset.nome,
                });
                const rotuloPdf = t('resultsPage.exportPdfWithName', { name: dataset.nome });
                const rotuloExportar = t('resultsPage.exportRepoWithName', { name: dataset.nome });

                return (
                  <div
                    key={dataset.id}
                    className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm hover:shadow-md hover:border-sky-400 transition-all flex flex-col justify-between"
                  >
                    <div>
                      <h2 className="font-bold text-gray-800 text-lg truncate" title={dataset.nome}>
                        {dataset.nome}
                      </h2>
                      <p className="text-sm text-gray-500 mt-1">
                        {t('resultsPage.respondentsCount', { count: res?.meta?.n_valido_analise })}
                      </p>
                    </div>

                    <div className="mt-4 pt-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs min-w-0 ${
                          totalDestaque > 0 ? 'font-medium text-sky-800' : 'text-gray-500'
                        }`}
                      >
                        <CheckCircle
                          size={14}
                          className={`shrink-0 ${
                            totalDestaque > 0 ? 'text-sky-700' : 'text-gray-400'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {t('resultsPage.highlightedMicroclimatesBadge', { count: totalDestaque })}
                        </span>
                      </span>

                      <div className="flex flex-wrap items-center gap-2 max-w-full">
                        <button
                          type="button"
                          onClick={() => exportarRepositorio(dataset.id)}
                          aria-label={rotuloExportar}
                          title={rotuloExportar}
                          className="inline-flex justify-center flex-1 items-center gap-1.5 px-3.5 py-1.5 bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 text-xs font-semibold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 focus:ring-offset-1"
                        >
                          <Download size={14} className="shrink-0" aria-hidden="true" />
                          <span>{t('resultsPage.exportRepo')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setFeedbackExportacao(null);
                            setRepositorioPdf(dataset);
                          }}
                          disabled={Boolean(repositorioPdf)}
                          aria-label={rotuloPdf}
                          title={rotuloPdf}
                          className="inline-flex flex-1 justify-center items-center gap-1.5 px-3.5 py-1.5 bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 text-xs font-semibold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 focus:ring-offset-1 disabled:opacity-60"
                        >
                          <FileText size={14} className="shrink-0" aria-hidden="true" />
                          <span>
                            {repositorioPdf?.id === dataset.id
                              ? t('resultsPage.exportPdfBusy')
                              : t('resultsPage.exportPdf')}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setFeedbackExportacao(null);
                            setDatasetAtivo(dataset);
                          }}
                          aria-label={rotuloAbrirResultados}
                          title={rotuloAbrirResultados}
                         className="flex w-full items-center gap-1.5 px-3.5 py-1.5 bg-sky-800 hover:bg-sky-900 text-white text-xs font-semibold rounded-lg shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 focus:ring-offset-1"
                        >
                          <BarChart3 size={14} className="shrink-0" aria-hidden="true" />
                          <span className="truncate">{rotuloAbrirResultados}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  const blocoPam = resultados?.via_nao_supervisionada_4b?.nivel || {};
  const consensoGeral = resultados?.clima_geral?.indice_global?.concordancia_institucional || {};
  const assocAusencias = resultados?.auditoria_qualidade?.ausencias_associadas_demografia || [];
  const exclusoesPorCategoria = resultados?.auditoria_qualidade?.exclusoes_por_categoria || {};
  const tabCruzadaVias =
    resultados?.triangulacao_homologacao?.tabela_cruzada_folhas_vs_clusters || {};
  const residuosVias =
    resultados?.triangulacao_homologacao?.residuos_haberman_folhas_vs_clusters || {};
  const concentracaoVias =
    resultados?.triangulacao_homologacao?.concentracao_folhas_em_perfis || {};
  const associacaoVias =
    resultados?.triangulacao_homologacao?.associacao_folhas_vs_clusters || null;
  const cruzamentoClustersDemo = blocoPam.cruzamento_demografico || {};
  const colunasClustersTab = Object.keys(tabCruzadaVias);
  const linhasFolhasTab =
    colunasClustersTab.length > 0 ? Object.keys(tabCruzadaVias[colunasClustersTab[0]] || {}) : [];

  const exclusoesSigilo = resultados?.auditoria_qualidade?.exclusoes_sigilo || null;
  const selecaoFatores = resultados?.meta?.selecao_fatores || null;
  const naoAvaliadosGrupo = grupoSelecionado?.perfil?.dimensoes_nao_avaliadas || [];
  const postHocAtual = resultados?.demografia?.[variavelDemoSelecionada]?.post_hoc || {};
  const temMediaArredondada = Object.values(postHocAtual).some(
    (st) => st.medias_arredondadas_por_sigilo,
  );

  const ressalvasGrupoAtual =
    grupoSelecionado?.ressalvas || grupoSelecionado?.checklist_homologacao?.ressalvas || [];
  const grauEvidenciaAtual =
    grupoSelecionado?.grau_evidencia ||
    grupoSelecionado?.checklist_homologacao?.grau_evidencia ||
    t('resultsPage.evidenceFallback');

  // ============================================================================
  // VISÃO 2: PAINEL ANALÍTICO ENXUTO (5 ABAS)
  // ============================================================================
  return (
    <div className="space-y-6 pb-12">
      {/* Cabeçalho */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200 pb-4">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => {
              setFeedbackExportacao(null);
              setDatasetAtivo(null);
            }}
            aria-label={t('resultsPage.backToReposTitle')}
            className="p-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
          >
            <ArrowLeft size={20} aria-hidden="true" />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-gray-800">{datasetAtivo.nome}</h1>
            <p className="text-xs text-gray-500 mt-0.5">
              {t('resultsPage.summaryLine', {
                n: resultados?.meta?.n_valido_analise,
                min: escala.min,
                max: escala.max,
                limit: consensoGeral.corte_adm_escala ?? escala.corte_adm_critico,
              })}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={exportarResultadosCompletos}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 text-xs font-semibold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 shrink-0"
        >
          <Download size={14} className="shrink-0" aria-hidden="true" />
          <span>{t('resultsPage.exportFull')}</span>
        </button>
      </div>

      {feedbackExportacao && (
        <div
          role={feedbackExportacao.type === 'error' ? 'alert' : 'status'}
          className={`px-4 py-3 rounded-lg text-sm font-medium border ${
            feedbackExportacao.type === 'error'
              ? 'bg-red-50 text-red-800 border-red-200'
              : 'bg-sky-50 text-sky-800 border-sky-200'
          }`}
        >
          {feedbackExportacao.message}
        </div>
      )}

      {/* Registro dos fatores usados na rodada */}
      {selecaoFatores && !selecaoFatores.todos_os_fatores && (
        <div
          role="note"
          className="p-4 bg-sky-50 rounded-xl border border-sky-200 text-xs text-gray-800 space-y-1"
        >
          <p className="font-bold text-sky-950">
            {t('resultsPage.roundTitle', {
              used: selecaoFatores.n_usados,
              total: selecaoFatores.n_disponiveis,
            })}
          </p>
          <p>
            <strong>{t('common.outsideRoundLabel')}</strong>{' '}
            {selecaoFatores.nao_usados
              .map((f) =>
                t('common.factorWithAlpha', {
                  factor: f.fator,
                  alpha: f.alfa_cronbach ?? t('common.notCalculated'),
                }),
              )
              .join(', ')}
          </p>
          {selecaoFatores.motivo_informado && (
            <p>
              <strong>{t('common.reasonLabel')}</strong> {selecaoFatores.motivo_informado}
            </p>
          )}
        </div>
      )}

      <div>
        {/* Navegação por abas */}
        <div
          role="tablist"
          aria-label={t('resultsPage.tabs.label')}
          className="flex flex-wrap gap-2"
        >
          {[
            { id: 'microclimas', label: t('common.microclimateEvidence'), icon: Award },
            { id: 'geral', label: t('resultsPage.tabs.general'), icon: BarChart3 },
            { id: 'demografia', label: t('common.demographicPath'), icon: GitBranch },
            { id: 'clusters', label: t('common.perceptionProfiles'), icon: Layers },
            { id: 'auditoria', label: t('resultsPage.tabs.audit'), icon: ShieldAlert },
          ].map(({ id, label, icon: Icone }) => {
            const ativa = abaAtiva === id;
            return (
              <button
                key={id}
                id={`aba-${id}`}
                type="button"
                role="tab"
                aria-selected={ativa}
                aria-controls={`painel-${id}`}
                tabIndex={ativa ? 0 : -1}
                onClick={() => setAbaAtiva(id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 ${
                  ativa
                    ? 'bg-sky-800 text-white shadow-sm'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                <Icone size={15} aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* =====================================================================
          ABA 1: MICROCLIMAS EM DESTAQUE E PAINEL DE RESSALVAS
      ===================================================================== */}
      {abaAtiva === 'microclimas' && (
        <div
          id="painel-microclimas"
          role="tabpanel"
          aria-labelledby="aba-microclimas"
          className="space-y-6"
        >
          <PainelExplicativo
            titulo={t('resultsPage.microclimates.howToTitle')}
            cards={[
              {
                titulo: t('resultsPage.microclimates.formationTitle'),
                itens: [
                  t('resultsPage.microclimates.formation1'),
                  t('resultsPage.microclimates.formation2'),
                  t('resultsPage.microclimates.formation3', { min: txtNMin }),
                ],
              },
              {
                titulo: t('resultsPage.microclimates.degreeTitle'),
                itens: [
                  t('resultsPage.microclimates.degreeStrong', {
                    min: txtNMin,
                    delta: txtDelta,
                    adm: txtAdm,
                  }),
                  t('resultsPage.microclimates.degreeModerate'),
                  t('resultsPage.microclimates.degreeNotAssessed', { min: txtNFator }),
                  t('resultsPage.microclimates.degreeWeak'),
                  t('resultsPage.microclimates.degreeReference'),
                ],
              },
              {
                titulo: t('resultsPage.microclimates.interpretTitle'),
                itens: [
                  t('resultsPage.microclimates.interpret1'),
                  t('resultsPage.microclimates.interpret2'),
                  t('resultsPage.microclimates.interpret3'),
                  t('resultsPage.microclimates.interpret4', { min: txtNMin }),
                ],
              },
            ]}
          />
          {microclimasDestaque.length === 0 && (
            <div className="bg-sky-50 p-5 rounded-xl border border-sky-200 flex items-start gap-3">
              <AlertCircle size={20} className="text-sky-800 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="text-sm text-gray-800">
                <p className="font-bold text-sky-950">{t('resultsPage.microclimates.noneTitle')}</p>
                <p className="text-xs text-gray-600 mt-1">
                  {t('resultsPage.microclimates.noneDescription', {
                    min:
                      resultados?.triangulacao_homologacao?.criterios_aplicados?.n_min_lgpd ?? 10,
                    delta:
                      resultados?.triangulacao_homologacao?.criterios_aplicados?.delta_cliff_min ??
                      0.33,
                    adm:
                      resultados?.triangulacao_homologacao?.criterios_aplicados?.adm_max_escala ??
                      '—',
                  })}
                </p>
              </div>
            </div>
          )}

          {todosGrupos.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Coluna esquerda: grupos com indício de microclima e demais grupos demográficos */}
              <div className="space-y-4">
                {microclimasDestaque.length > 0 && (
                  <div className="space-y-2.5">
                    <h2 className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                      {t('resultsPage.microclimates.listTitle', {
                        count: microclimasDestaque.length,
                      })}
                    </h2>

                    {microclimasDestaque.map((grp, idx) => {
                      const selecionado = grupoSelecionado?.id_grupo === grp.id_grupo;
                      const corIndicador = CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length];
                      const qtdRessalvas = (grp.ressalvas || []).length;

                      return (
                        <button
                          key={grp.id_grupo}
                          type="button"
                          aria-pressed={selecionado}
                          onClick={() => setGrupoSelecionadoId(grp.id_grupo)}
                          className={`w-full text-left p-4 rounded-xl border transition-all focus:outline-none focus:ring-2 focus:ring-sky-400 ${
                            selecionado
                              ? 'bg-sky-50 border-sky-500 shadow-sm'
                              : 'bg-white border-gray-200 hover:bg-gray-50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-2 font-bold text-gray-800 text-sm">
                              <span
                                className="w-3 h-3 rounded-full shrink-0"
                                style={{ backgroundColor: corIndicador }}
                                aria-hidden="true"
                              />
                              <span>{grp.id_grupo}</span>
                            </span>
                            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800">
                              {t('common.sampleSizePercent', {
                                n: grp.n,
                                percent: grp.percentual_amostra,
                              })}
                            </span>
                          </div>

                          <p className="text-xs font-semibold text-sky-900 mt-1.5">
                            {traduzirTextoMotor(t, grp.tipologia_diagnostica)}
                          </p>
                          <p className="text-xs text-gray-600 mt-1 line-clamp-2">
                            {traduzirRegra(t, grp.regra_definicao) ||
                              (grp.marcadores_demograficos_super_representados || [])
                                .map((m) => `${m.variavel}: ${m.categoria}`)
                                .join(', ') ||
                              t('common.crossProfile')}
                          </p>

                          <div className="mt-2.5 pt-2 border-t border-gray-200/70 flex items-center justify-between text-[11px] text-gray-600">
                            <span>
                              {t('resultsPage.microclimates.admValue', {
                                value: grp.concordancia?.adm_medio ?? '—',
                              })}
                            </span>
                            <span>
                              {t('resultsPage.microclimates.maxDelta', {
                                value: grp.perfil?.max_abs_delta_cliff ?? '—',
                              })}
                            </span>
                            <span>
                              {qtdRessalvas === 0
                                ? t('resultsPage.microclimates.noCaveats')
                                : t('resultsPage.microclimates.caveatsCount', {
                                    count: qtdRessalvas,
                                  })}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {outrosGrupos.length > 0 && (
                  <div className="border border-gray-200 rounded-xl bg-white overflow-hidden">
                    <button
                      type="button"
                      aria-expanded={mostrarExploratorios || microclimasDestaque.length === 0}
                      aria-controls="lista-outros-grupos"
                      onClick={() => setMostrarExploratorios((prev) => !prev)}
                      className="w-full px-4 py-3 bg-gray-50 hover:bg-gray-100 flex items-center justify-between text-xs font-bold text-gray-700 uppercase tracking-wider focus:outline-none focus:ring-2 focus:ring-sky-400"
                    >
                      <span>
                        {t('resultsPage.microclimates.otherGroups', { count: outrosGrupos.length })}
                      </span>
                      <span className="text-sky-800">
                        {mostrarExploratorios
                          ? t('common.hide')
                          : t('resultsPage.microclimates.show')}
                      </span>
                    </button>

                    {(mostrarExploratorios || microclimasDestaque.length === 0) && (
                      <div
                        id="lista-outros-grupos"
                        className="p-2.5 space-y-2 border-t border-gray-200"
                      >
                        {outrosGrupos.map((grp) => {
                          const selecionado = grupoSelecionado?.id_grupo === grp.id_grupo;
                          return (
                            <button
                              key={grp.id_grupo}
                              type="button"
                              aria-pressed={selecionado}
                              onClick={() => setGrupoSelecionadoId(grp.id_grupo)}
                              className={`w-full text-left p-3 rounded-lg border text-xs transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 ${
                                selecionado
                                  ? 'bg-sky-50 border-sky-400'
                                  : 'bg-gray-50 border-gray-200 hover:bg-gray-100'
                              }`}
                            >
                              <div className="flex items-center justify-between font-semibold text-gray-800">
                                <span>{grp.id_grupo}</span>
                                <span>
                                  {t('common.sampleSizePercent', {
                                    n: grp.n,
                                    percent: grp.percentual_amostra,
                                  })}
                                </span>
                              </div>
                              <p className="text-gray-600 mt-0.5">
                                {traduzirTextoMotor(t, grp.tipologia_diagnostica)}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Coluna direita: Painel de Ressalvas, Radar e Tabela na escala original */}
              {grupoSelecionado && (
                <div className="lg:col-span-2 bg-white p-6 rounded-xl border border-gray-200 shadow-sm space-y-6">
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-gray-100 pb-4">
                    <div>
                      <span className="text-xs font-semibold text-sky-800 uppercase">
                        {traduzirTextoMotor(t, grupoSelecionado.origem)}
                      </span>
                      <h2 className="text-xl font-bold text-gray-800 mt-0.5">
                        {traduzirTextoMotor(t, grupoSelecionado.tipologia_diagnostica)}
                      </h2>
                      <p className="text-sm text-gray-600 mt-1">
                        {traduzirRegra(t, grupoSelecionado.regra_definicao) ||
                          t('resultsPage.microclimates.profileFallback', {
                            id: grupoSelecionado.codigo_curto,
                            n: grupoSelecionado.n,
                          })}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2 text-xs">
                      <span className="px-2.5 py-1 rounded-lg bg-sky-100 border border-sky-300 text-sky-950 font-semibold">
                        {t('resultsPage.microclimates.degreeLabel', {
                          degree: traduzirTextoMotor(t, grauEvidenciaAtual),
                        })}
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-gray-100 border border-gray-200 text-gray-800 font-medium">
                        {t('resultsPage.microclimates.admDeviation', {
                          value: grupoSelecionado.concordancia?.adm_medio ?? '—',
                        })}
                      </span>
                    </div>
                  </div>

                  {/* Dimensões em que o grupo é, ao mesmo tempo, distinto e concordante */}
                  <div className="text-xs text-gray-700 space-y-1">
                    <p>
                      <strong>{t('resultsPage.microclimates.distinctLabel')}</strong>{' '}
                      {(grupoSelecionado.perfil?.dimensoes_distintas_e_concordantes || []).length >
                      0
                        ? grupoSelecionado.perfil.dimensoes_distintas_e_concordantes.join(', ')
                        : t('common.none')}
                    </p>
                    {grupoSelecionado.perfil?.dimensao_maior_contraste_geral &&
                      grupoSelecionado.perfil.dimensao_maior_contraste_geral !==
                        grupoSelecionado.perfil.dimensao_mais_distintiva && (
                        <p className="text-gray-500">
                          {t('common.greatestContrast', {
                            dimension: grupoSelecionado.perfil.dimensao_maior_contraste_geral,
                            delta: formatarNumero(
                              grupoSelecionado.perfil.delta_cliff_maior_contraste_geral,
                            ),
                          })}
                        </p>
                      )}
                  </div>

                  {/* PAINEL DE RESSALVAS PARA CONFIRMAÇÃO GERENCIAL */}
                  <div
                    className={`p-4 rounded-xl border ${
                      ressalvasGrupoAtual.length === 0
                        ? 'bg-sky-50/70 border-sky-200'
                        : 'bg-gray-50 border-gray-300 border-dashed'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      {ressalvasGrupoAtual.length === 0 ? (
                        <CheckCircle
                          size={18}
                          className="text-sky-800 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      ) : (
                        <AlertCircle
                          size={18}
                          className="text-sky-900 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      )}
                      <div className="space-y-1.5 flex-1">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-gray-800">
                          {t('resultsPage.microclimates.caveatsTitle')}
                        </h3>
                        {ressalvasGrupoAtual.length === 0 ? (
                          <p className="text-xs text-gray-700">
                            {t('resultsPage.microclimates.caveatsNone')}
                          </p>
                        ) : (
                          <ul className="list-disc pl-4 space-y-1 text-xs text-gray-700 leading-relaxed">
                            {ressalvasGrupoAtual.map((textoRessalva, i) => (
                              <li key={i}>{traduzirTextoMotor(t, textoRessalva)}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </div>

                  {naoAvaliadosGrupo.length > 0 && (
                    <p role="note" className="text-xs text-gray-600">
                      <strong>{t('resultsPage.microclimates.outsideChartLabel')}</strong>{' '}
                      {naoAvaliadosGrupo.join(', ')}.
                    </p>
                  )}

                  {/* Gráfico de Radar na escala original (os valores também estão na tabela abaixo) */}
                  <div
                    className="h-72 w-full"
                    role="img"
                    aria-label={t('resultsPage.microclimates.radarAria', {
                      id: grupoSelecionado.id_grupo,
                    })}
                  >
                    <ResponsiveContainer width="100%" height="100%">
                      <RadarChart data={dadosRadarGrupo}>
                        <PolarGrid stroke="#cbd5e1" />
                        <PolarAngleAxis
                          dataKey="dimensao"
                          tick={{ fontSize: 11, fill: '#334155' }}
                        />
                        <PolarRadiusAxis
                          angle={30}
                          domain={[escala.min, escala.max]}
                          tick={{ fontSize: 10, fill: '#64748b' }}
                        />
                        <Radar
                          name={t('common.group', { id: grupoSelecionado.id_grupo })}
                          dataKey="Grupo"
                          stroke={corRadarGrupo}
                          fill={corRadarGrupo}
                          fillOpacity={0.28}
                        />
                        <Radar
                          name={t('common.institutionalMean')}
                          dataKey="Instituicao"
                          stroke={COR_RADAR_INSTITUICAO}
                          fill={COR_RADAR_INSTITUICAO}
                          strokeDasharray="5 3"
                          fillOpacity={0.18}
                        />
                        <Legend wrapperStyle={{ fontSize: '12px' }} />
                        <Tooltip />
                      </RadarChart>
                    </ResponsiveContainer>
                  </div>

                  {/* Tabela detalhada por dimensão */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <caption className="sr-only">
                        {t('common.groupProfileCaption', { id: grupoSelecionado.id_grupo })}
                      </caption>
                      <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                        <tr>
                          <th scope="col" className="px-3 py-2.5">
                            {t('common.dimension')}
                          </th>
                          <th className="px-3 py-2.5 text-right">
                            {t('resultsPage.microclimates.medianDiffHeader')}
                          </th>
                          <th className="px-3 py-2.5 text-right">{t('common.mean')}</th>
                          <th className="px-3 py-2.5 text-right">
                            {t('resultsPage.microclimates.favorableHeader')}
                          </th>
                          <th className="px-3 py-2.5 text-right">
                            {t('resultsPage.microclimates.admGroupHeader')}
                          </th>
                          <th className="px-3 py-2.5 text-right">
                            {t('resultsPage.microclimates.contrastHeader')}
                          </th>
                          <th className="px-3 py-2.5 text-center">
                            {t('common.distinctConcordant')}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {dimensoesNomes.map((dim) => {
                          const pDim = grupoSelecionado.perfil?.dimensoes?.[dim];
                          const cDim = grupoSelecionado.concordancia?.por_dimensao?.[dim];
                          if (!pDim) return null;
                          if (pDim.avaliado === false) {
                            return (
                              <tr key={dim} className="border-b border-gray-100">
                                <td className="px-3 py-2 font-medium text-gray-800">{dim}</td>
                                <td colSpan={6} className="px-3 py-2 text-gray-500 italic">
                                  {traduzirTextoMotor(t, pDim.motivo_nao_avaliado)}
                                </td>
                              </tr>
                            );
                          }
                          // Valores arredondados pelo worker por sigilo não ganham casas decimais falsas
                          const arred = pDim.valores_arredondados_por_sigilo;
                          const difMdn = pDim.diferenca_mediana_vs_resto ?? 0;

                          return (
                            <tr key={dim} className="border-b border-gray-100">
                              <td className="px-3 py-2 font-medium text-gray-800">{dim}</td>
                              <td className="px-3 py-2 text-right text-gray-700">
                                {formatarNumero(pDim.mediana_bruta)}{' '}
                                <span className="text-gray-500">
                                  ({difMdn > 0 ? '+' : ''}
                                  {formatarNumero(difMdn)})
                                </span>
                              </td>
                              <td className="px-3 py-2 text-right text-gray-700">
                                {formatarNumero(pDim.media_bruta, arred ? 1 : 2)}
                              </td>
                              <td className="px-3 py-2 text-right text-gray-700">
                                {formatarNumero(pDim.percentual_favoravel, arred ? 0 : 1)}%
                              </td>
                              <td className="px-3 py-2 text-right text-gray-700">
                                {cDim?.adm !== null && cDim?.adm !== undefined
                                  ? t('common.points', { value: cDim.adm.toFixed(2) })
                                  : '—'}
                              </td>
                              <td className="px-3 py-2 text-right font-semibold text-sky-900">
                                {pDim.delta_cliff_vs_resto > 0 ? '+' : ''}
                                {formatarNumero(pDim.delta_cliff_vs_resto)}{' '}
                                <span className="font-normal text-gray-500">
                                  ({traduzirTextoMotor(t, pDim.magnitude_efeito) || '—'})
                                </span>
                              </td>
                              <td className="px-3 py-2 text-center text-gray-700">
                                {pDim.distinta && pDim.concordante ? (
                                  <span className="font-semibold text-sky-900">
                                    {t('common.yes')}
                                  </span>
                                ) : pDim.distinta ? (
                                  <span className="text-gray-500">
                                    {t('common.distinctDivided')}
                                  </span>
                                ) : (
                                  '—'
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          ABA 2: CLIMA GERAL, CONSENSO (AD_M) E ALFA DE CRONBACH
      ===================================================================== */}
      {abaAtiva === 'geral' && (
        <div id="painel-geral" role="tabpanel" aria-labelledby="aba-geral" className="space-y-6">
          <PainelExplicativo
            titulo={t('resultsPage.general.howToTitle')}
            cards={[
              {
                titulo: t('resultsPage.general.scoresTitle'),
                itens: [
                  t('resultsPage.general.scores1'),
                  t('resultsPage.general.scores2'),
                  t('resultsPage.general.scores3'),
                ],
              },
              {
                titulo: t('resultsPage.general.percentTitle'),
                itens: [
                  txtCorteFav
                    ? t('resultsPage.general.favorableCut', { value: txtCorteFav })
                    : t('resultsPage.general.favorableDefault'),
                  txtPomp
                    ? t('resultsPage.general.percentPomp')
                    : t('resultsPage.general.percentFavorable'),
                  t('resultsPage.general.percentCompare'),
                ],
              },
              {
                titulo: t('resultsPage.general.consensusTitle'),
                itens: [
                  t('resultsPage.general.consensus1', { value: txtAdm }),
                  t('resultsPage.general.consensus2'),
                  t('resultsPage.general.consensus3'),
                ],
              },
            ]}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
              <p className="text-xs text-gray-500 font-semibold uppercase">
                {t('resultsPage.general.medianMeanTitle')}
              </p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                {resultados?.clima_geral?.indice_global?.mediana}{' '}
                <span className="text-sm font-normal text-gray-500">
                  {t('resultsPage.general.meanInline', {
                    value: resultados?.clima_geral?.indice_global?.media,
                  })}
                </span>
              </p>
            </div>

            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
              <p className="text-xs text-gray-500 font-semibold uppercase">
                {t('resultsPage.general.percentIndicator')}
              </p>
              <p className="text-2xl font-bold text-sky-800 mt-1">
                {resultados?.clima_geral?.indice_global?.percentual}%
              </p>
            </div>

            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
              <p className="text-xs text-gray-500 font-semibold uppercase">
                {t('resultsPage.general.admTitle')}
              </p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                {t('common.points', { value: consensoGeral.adm_medio ?? '—' })}
              </p>
              <p className="text-[11px] text-gray-500 mt-0.5">
                {t('resultsPage.general.consensusReference', {
                  value: consensoGeral.corte_adm_escala,
                })}
              </p>
            </div>

            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
              <p className="text-xs text-gray-500 font-semibold uppercase">
                {t('resultsPage.general.agreementTitle')}
              </p>
              <p className="text-lg font-bold text-sky-900 mt-1.5">
                {consensoGeral.consenso_interno_ok
                  ? t('resultsPage.general.agreementConvergent')
                  : t('resultsPage.general.agreementHeterogeneous')}
              </p>
              <p className="text-[11px] text-gray-500 mt-0.5">
                {t('resultsPage.general.globalIqr', {
                  value: resultados?.clima_geral?.indice_global?.iiq,
                })}
              </p>
            </div>
          </div>

          <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
            <h2 className="text-base font-bold text-gray-800 mb-4">
              {t('resultsPage.general.scoresByDimensionTitle', {
                min: escala.min,
                max: escala.max,
              })}
            </h2>
            <div className="h-80 w-full" role="img" aria-label={t('resultsPage.general.chartAria')}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dadosBarrasGeral}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="dimensao" tick={{ fontSize: 11, fill: '#334155' }} />
                  <YAxis
                    domain={[escala.min, escala.max]}
                    tick={{ fontSize: 11, fill: '#334155' }}
                  />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar
                    dataKey="Mediana"
                    name={t('common.median')}
                    fill={CORES_CATEGORIAS[0]}
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="Media"
                    name={t('common.mean')}
                    fill={CORES_CATEGORIAS[1]}
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                <tr>
                  <th className="px-4 py-3">{t('common.dimension')}</th>
                  <th className="px-3 py-3 text-right">{t('common.respondents')}</th>
                  <th className="px-3 py-3 text-right">{t('common.medianIqr')}</th>
                  <th className="px-3 py-3 text-right">{t('common.mean')}</th>
                  <th className="px-3 py-3 text-right">
                    {t('resultsPage.general.favorableHeader')}
                  </th>
                  <th className="px-3 py-3 text-right">{t('resultsPage.general.admHeader')}</th>
                  <th className="px-3 py-3 text-center">{t('common.consensus')}</th>
                  <th className="px-4 py-3 text-right">
                    <abbr title={t('resultsPage.general.alphaHint')}>
                      {t('common.cronbachAlphaSymbol')}
                    </abbr>
                  </th>
                </tr>
              </thead>
              <tbody>
                {dimensoesNomes.map((dim) => {
                  const d = resultados?.clima_geral?.dimensoes?.[dim] || {};
                  const ps = d.psicometria || {};
                  const coeso = d.concordancia_global?.homogeneo;
                  if (d.oculto_por_sigilo) {
                    return (
                      <tr key={dim} className="border-b border-gray-100">
                        <td className="px-4 py-2.5 font-medium text-gray-800">{dim}</td>
                        <td colSpan={7} className="px-3 py-2.5 text-gray-500 italic">
                          {t('resultsPage.general.hiddenByPrivacy', { min: txtNMin })}
                        </td>
                      </tr>
                    );
                  }
                  const alfa = ps.alfa_cronbach;

                  return (
                    <tr key={dim} className="border-b border-gray-100">
                      <td className="px-4 py-2.5 font-medium text-gray-800">{dim}</td>
                      <td className="px-3 py-2.5 text-right text-gray-600">{d.n_validos ?? '—'}</td>
                      <td className="px-3 py-2.5 text-right font-medium text-gray-800">
                        {d.mediana ?? '—'}{' '}
                        <span className="text-gray-500 font-normal">({d.iiq ?? '—'})</span>
                      </td>
                      <td className="px-3 py-2.5 text-right">{d.media ?? '—'}</td>
                      <td className="px-3 py-2.5 text-right">{d.percentual_favoravel ?? '—'}%</td>
                      <td className="px-3 py-2.5 text-right">
                        {d.concordancia_global?.adm !== null &&
                        d.concordancia_global?.adm !== undefined
                          ? t('common.points', { value: d.concordancia_global.adm })
                          : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            coeso ? 'bg-sky-100 text-sky-900' : 'bg-gray-200 text-gray-800'
                          }`}
                        >
                          {coeso ? t('common.cohesive') : t('common.dispersed')}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold text-sky-900">
                        {alfa ?? '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =====================================================================
          ABA 3: VIA DEMOGRÁFICA (KRUSKAL-WALLIS E ÁRVORE DE DECISÃO)
      ===================================================================== */}
      {abaAtiva === 'demografia' && (
        <div
          id="painel-demografia"
          role="tabpanel"
          aria-labelledby="aba-demografia"
          className="grid grid-cols-1 lg:grid-cols-3 gap-6"
        >
          <PainelExplicativo
            className="lg:col-span-3"
            titulo={t('resultsPage.demographics.howToTitle')}
            cards={[
              {
                titulo: t('resultsPage.demographics.comparisonTitle'),
                itens: [
                  t('resultsPage.demographics.comparison1'),
                  t('resultsPage.demographics.comparison2'),
                  t('resultsPage.demographics.comparison3'),
                ],
              },
              {
                titulo: t('resultsPage.demographics.contrastTitle'),
                itens: [
                  t('resultsPage.demographics.contrast1'),
                  t('resultsPage.demographics.contrast2'),
                  t('common.pairRule'),
                  t('resultsPage.demographics.contrast3'),
                ],
              },
              {
                titulo: t('resultsPage.demographics.treeTitle'),
                itens: [
                  t('resultsPage.demographics.tree1'),
                  t('resultsPage.demographics.tree2', { min: txtNMin }),
                ],
              },
            ]}
          />
          {/* Coluna esquerda: Variáveis demográficas + Estrutura da Árvore */}
          <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm space-y-4">
            <div>
              <h2 className="text-sm font-bold text-gray-800 uppercase tracking-wider">
                {t('resultsPage.demographics.variablesTitle')}
              </h2>
              <p className="text-[11px] text-gray-500 mt-0.5">
                {t('resultsPage.demographics.variablesHint')}
              </p>
            </div>

            <div className="space-y-2">
              {variaveisDemoNomes.map((varDemo, idx) => {
                const infoD = resultados.demografia[varDemo] || {};
                const postHoc = infoD.post_hoc || {};
                const qtdDimsSig = Object.values(postHoc).filter((x) => x.significativo).length;
                const ativa = variavelDemoSelecionada === varDemo;

                return (
                  <button
                    key={varDemo}
                    type="button"
                    aria-pressed={ativa}
                    onClick={() => setVariavelDemoSelecionada(varDemo)}
                    className={`w-full text-left p-3 rounded-lg border transition-colors ${
                      ativa
                        ? 'bg-sky-50 border-sky-500'
                        : 'bg-gray-50 border-gray-200 hover:bg-gray-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 font-bold text-sm text-gray-800">
                        <span
                          className="w-2.5 h-2.5 rounded-full"
                          style={{
                            backgroundColor: CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length],
                          }}
                          aria-hidden="true"
                        />
                        <span>{varDemo}</span>
                      </span>
                      <span className="text-xs font-semibold text-sky-900">
                        {t('resultsPage.demographics.differentDimensions', { count: qtdDimsSig })}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-gray-500">
                      {t('resultsPage.demographics.meanImpact', {
                        value: infoD.impacto_medio_epsilon2 ?? 0,
                      })}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="pt-3 border-t border-gray-200 space-y-2">
              <h3 className="text-xs font-bold text-gray-700 uppercase">
                {t('resultsPage.demographics.decisionTreeTitle')}
              </h3>
              <NoEstruturaArvore no={resultados?.via_supervisionada_4a?.arvore_estrutura} />
            </div>
          </div>

          {/* Coluna direita: Gráfico de barras por categoria + Maiores contrastes par-a-par */}
          <div className="lg:col-span-2 space-y-6">
            <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-gray-800">
                    {t('common.comparisonBy', { variable: variavelDemoSelecionada || '—' })}
                  </h2>
                  <p className="text-xs text-gray-500">
                    {t('resultsPage.demographics.privacyNote', {
                      note:
                        temMediaArredondada && metricaDemoGrafico === 'medias'
                          ? t('resultsPage.demographics.privacyNoteRounded')
                          : '',
                    })}
                  </p>
                </div>

                <div
                  role="radiogroup"
                  aria-label={t('resultsPage.demographics.metricLabel')}
                  className="inline-flex p-1 bg-gray-100 rounded-lg border border-gray-200"
                >
                  {[
                    { valor: 'medianas', rotulo: t('common.medians') },
                    { valor: 'medias', rotulo: t('common.means') },
                  ].map((op) => (
                    <button
                      key={op.valor}
                      type="button"
                      role="radio"
                      aria-checked={metricaDemoGrafico === op.valor}
                      onClick={() => setMetricaDemoGrafico(op.valor)}
                      className={`px-3 py-1 rounded-md text-xs font-semibold ${
                        metricaDemoGrafico === op.valor
                          ? 'bg-sky-800 text-white'
                          : 'text-gray-700 hover:bg-white'
                      }`}
                    >
                      {op.rotulo}
                    </button>
                  ))}
                </div>
              </div>

              <div
                className="h-80 w-full"
                role="img"
                aria-label={t(
                  metricaDemoGrafico === 'medianas'
                    ? 'resultsPage.demographics.chartAriaMedians'
                    : 'resultsPage.demographics.chartAriaMeans',
                  {
                    variable:
                      variavelDemoSelecionada || t('resultsPage.demographics.variableFallback'),
                  },
                )}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dadosBarrasDemografia}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="dimensao" tick={{ fontSize: 11, fill: '#334155' }} />
                    <YAxis
                      domain={[escala.min, escala.max]}
                      tick={{ fontSize: 11, fill: '#334155' }}
                    />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    {categoriasDemoAtuais.map((cat, idx) => (
                      <Bar
                        key={cat}
                        dataKey={cat}
                        fill={CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length]}
                        radius={[3, 3, 0, 0]}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Teste geral de todos os fatores, significativo ou não */}
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
              <div className="px-5 py-3.5 bg-gray-50 border-b border-gray-200">
                <h3 className="text-xs font-bold text-gray-800 uppercase">
                  {t('resultsPage.demographics.generalTestTitle', {
                    variable: variavelDemoSelecionada,
                  })}
                </h3>
              </div>
              <table className="w-full text-xs text-left">
                <caption className="sr-only">
                  {t('common.kruskalCaption', { variable: variavelDemoSelecionada })}
                </caption>
                <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                  <tr>
                    <th scope="col" className="px-4 py-2.5">
                      {t('common.dimension')}
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right normal-case">
                      {t('common.epsilon2')}
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      {t('common.p')}
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      {t('common.adjustedP')}
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-center">
                      {t('common.significant')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {dimensoesNomes.map((dim) => {
                    const st = postHocAtual[dim];
                    return (
                      <tr key={dim} className="border-b border-gray-100">
                        <th scope="row" className="px-4 py-2 font-medium text-gray-800 text-left">
                          {dim}
                        </th>
                        {st ? (
                          <>
                            <td className="px-4 py-2 text-right">
                              {formatarNumero(st.epsilon2, 3)}
                            </td>
                            <td className="px-4 py-2 text-right text-gray-600">
                              {formatarP(t, st.p_value)}
                            </td>
                            <td className="px-4 py-2 text-right text-gray-600">
                              {formatarP(t, st.p_bh ?? st.p_value)}
                            </td>
                            <td className="px-4 py-2 text-center">
                              {st.significativo ? (
                                <span className="font-semibold text-sky-900">
                                  {t('common.yes')}
                                </span>
                              ) : (
                                t('common.no')
                              )}
                            </td>
                          </>
                        ) : (
                          <td colSpan={4} className="px-4 py-2 text-gray-500 italic">
                            {t('resultsPage.demographics.notAssessedFewPeople')}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Tabela de diferenças significativas e tamanho de efeito (Delta de Cliff) */}
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
              <div className="px-5 py-3.5 bg-gray-50 border-b border-gray-200">
                <h3 className="text-xs font-bold text-gray-800 uppercase">
                  {t('resultsPage.demographics.contrastsTitle', {
                    variable: variavelDemoSelecionada,
                  })}
                </h3>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  {t('resultsPage.demographics.contrastsNote', {
                    note:
                      destaquesParesDemografia.length > 12
                        ? ` ${t('resultsPage.demographics.contrastsNoteTop', { count: destaquesParesDemografia.length })}`
                        : '',
                  })}
                </p>
                <p className="text-[11px] text-gray-500 mt-0.5">{t('common.pairRule')}</p>
              </div>

              {destaquesParesDemografia.length === 0 ? (
                <p className="p-5 text-xs text-gray-500">{t('common.noPairMeetsCriteria')}</p>
              ) : (
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                    <tr>
                      <th className="px-4 py-2.5">
                        {t('resultsPage.demographics.affectedDimension')}
                      </th>
                      <th className="px-4 py-2.5">
                        {t('resultsPage.demographics.comparisonHeader')}
                      </th>
                      <th className="px-4 py-2.5 text-right">{t('common.generalTestP')}</th>
                      <th className="px-4 py-2.5 text-right">{t('common.pairP')}</th>
                      <th className="px-4 py-2.5 text-right">{t('common.cliffDelta')}</th>
                      <th className="px-4 py-2.5 text-center">
                        {t('resultsPage.demographics.differenceSize')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {destaquesParesDemografia.slice(0, 12).map((item, i) => (
                      <tr key={i} className="border-b border-gray-100">
                        <td className="px-4 py-2.5 font-medium text-gray-800">{item.dimensao}</td>
                        <td className="px-4 py-2.5 text-gray-700">{item.par}</td>
                        <td className="px-4 py-2.5 text-right text-gray-600">
                          {formatarP(t, item.p_geral)}
                        </td>
                        <td className="px-4 py-2.5 text-right text-gray-600">
                          {formatarP(t, item.p_par)}
                          {item.significativo_par === false && (
                            <span className="block text-[10px] text-gray-500">
                              {t('resultsPage.demographics.notSignificant')}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold text-sky-900">
                          {item.delta_cliff > 0 ? '+' : ''}
                          {item.delta_cliff}
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <span className="px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-900 font-semibold capitalize">
                            {traduzirTextoMotor(t, item.magnitude)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          ABA 4: VIA DE PERCEPÇÃO (CLUSTERS PAM / GOWER)
      ===================================================================== */}
      {abaAtiva === 'clusters' && (
        <div
          id="painel-clusters"
          role="tabpanel"
          aria-labelledby="aba-clusters"
          className="space-y-6"
        >
          <PainelExplicativo
            titulo={t('resultsPage.profiles.howToTitle')}
            cards={[
              {
                titulo: t('resultsPage.profiles.exploratoryTitle'),
                itens: [
                  t('resultsPage.profiles.exploratory1'),
                  t('resultsPage.profiles.exploratory2'),
                ],
              },
              {
                titulo: t('resultsPage.profiles.formationTitle'),
                itens: [
                  t('resultsPage.profiles.formation1'),
                  t('resultsPage.profiles.formation2'),
                  t('resultsPage.profiles.formation3'),
                ],
              },
              {
                titulo: t('resultsPage.profiles.demographyTitle'),
                itens: [
                  t('resultsPage.profiles.demography1'),
                  t('resultsPage.profiles.demography2'),
                  t('resultsPage.profiles.demography3'),
                ],
              },
            ]}
          />

          {/* Resumo da qualidade da divisão PAM */}
          <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-gray-800">
                {t('resultsPage.profiles.title', { k: blocoPam.k_otimo })}
              </h2>
              <p className="text-xs text-gray-600 mt-0.5">
                {t('resultsPage.profiles.meanSilhouetteLabel')}{' '}
                <strong>{blocoPam.silhueta_media}</strong> —{' '}
                {rotuloSilhueta(t, blocoPam.silhueta_media, blocoPam.silhueta_classificacao)}
              </p>
            </div>

            <div className="flex flex-wrap gap-2 text-xs">
              {(blocoPam.curva_selecao_k || []).map((itemK) => (
                <span
                  key={itemK.k}
                  className={`px-2.5 py-1 rounded-lg border ${
                    itemK.k === blocoPam.k_otimo
                      ? 'bg-sky-800 text-white border-sky-800 font-semibold'
                      : 'bg-gray-50 text-gray-600 border-gray-200'
                  }`}
                >
                  {t('resultsPage.profiles.silhouetteByK', {
                    k: itemK.k,
                    value: itemK.silhueta_media,
                  })}
                </span>
              ))}
            </div>
          </div>

          {/* Gráfico comparando as médias dos k clusters lado a lado */}
          {dadosBarrasClusters.length > 0 && (
            <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
              <h3 className="text-sm font-bold text-gray-800 mb-4">
                {t('resultsPage.profiles.chartTitle', { min: escala.min, max: escala.max })}
              </h3>
              <div
                className="h-80 w-full"
                role="img"
                aria-label={t('resultsPage.profiles.chartAria')}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dadosBarrasClusters}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="dimensao" tick={{ fontSize: 11, fill: '#334155' }} />
                    <YAxis
                      domain={[escala.min, escala.max]}
                      tick={{ fontSize: 11, fill: '#334155' }}
                    />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    {clustersNivel.map((cl, idx) => (
                      <Bar
                        key={cl.codigo_curto}
                        name={t('common.profileWithSize', { id: cl.codigo_curto, n: cl.n })}
                        dataKey={cl.codigo_curto}
                        fill={CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length]}
                        radius={[3, 3, 0, 0]}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* Cartões de cada Cluster PAM */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {clustersNivel.map((cl, idx) => (
              <div
                key={cl.id_grupo}
                className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm space-y-3 flex flex-col justify-between"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 font-bold text-gray-800">
                      <span
                        className="w-3 h-3 rounded-full"
                        style={{
                          backgroundColor: CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length],
                        }}
                        aria-hidden="true"
                      />
                      <span>{t('common.profile', { id: cl.codigo_curto })}</span>
                    </span>
                    <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-sky-100 text-sky-800">
                      {t('common.sampleSizePercent', { n: cl.n, percent: cl.percentual_amostra })}
                    </span>
                  </div>

                  <p className="text-xs font-semibold text-sky-900">
                    {traduzirTextoMotor(t, cl.tipologia_diagnostica)}
                  </p>

                  <div className="text-xs text-gray-600 space-y-1">
                    <div>
                      {t('resultsPage.profiles.internalDeviationLabel')}{' '}
                      <strong>
                        {t('common.points', { value: cl.concordancia?.adm_medio ?? '—' })}
                      </strong>
                    </div>
                    <div>
                      {t('resultsPage.profiles.mostDistinctiveLabel')}{' '}
                      <strong>{cl.perfil?.dimensao_mais_distintiva || '—'}</strong>{' '}
                      {t('resultsPage.profiles.deltaInline', {
                        value: cl.perfil?.delta_cliff_dimensao_chave ?? '—',
                      })}
                    </div>
                  </div>

                  {(cl.marcadores_demograficos_super_representados || []).length > 0 && (
                    <div className="pt-2 border-t border-gray-100">
                      <p className="text-[11px] font-semibold text-gray-700 mb-1">
                        {t('resultsPage.profiles.concentratedCategories')}
                      </p>
                      <div className="flex flex-wrap gap-1">
                        {cl.marcadores_demograficos_super_representados.slice(0, 4).map((m, i) => (
                          <span
                            key={`${m.variavel}-${m.categoria}-${i}`}
                            className="text-[11px] px-2 py-0.5 rounded bg-sky-50 text-sky-900 border border-sky-200"
                            title={traduzirTextoMotor(t, m.faixa_significancia)}
                          >
                            {m.variavel}: {m.categoria}
                            <span className="text-gray-500">
                              {' '}
                              {t('resultsPage.profiles.categoryStats', {
                                p: formatarP(t, m.p_bh_variavel),
                                v: formatarNumero(m.v_cramer_variavel),
                              })}
                            </span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {(cl.ressalvas || []).length > 0 && (
                  <div className="pt-2.5 border-t border-gray-100 text-[11px] text-gray-500">
                    <strong>{t('resultsPage.profiles.caveatLabel')}</strong>{' '}
                    {traduzirTextoMotor(t, cl.ressalvas[0])}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Cruzamento entre as duas vias (Folhas da Árvore x Clusters PAM) */}
          {linhasFolhasTab.length > 0 && colunasClustersTab.length > 0 && (
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
              <div className="px-5 py-3.5 bg-gray-50 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-gray-800 uppercase">
                  {t('resultsPage.profiles.crossTitle')}
                </h3>
                {associacaoVias && (
                  <span className="text-xs text-gray-500">
                    {t('resultsPage.profiles.crossAssociation', {
                      p: formatarP(t, associacaoVias.p_value),
                      v: formatarNumero(associacaoVias.v_cramer),
                      note: associacaoVias.aviso_esperados_baixos
                        ? ` ${t('resultsPage.profiles.crossAssociationCaution')}`
                        : '',
                    })}
                  </span>
                )}
              </div>
              <p className="px-5 pt-3 text-[11px] text-gray-500">
                {t('resultsPage.profiles.crossHelp')}
              </p>
              <table className="w-full text-xs text-left">
                <caption className="sr-only">{t('resultsPage.profiles.crossCaption')}</caption>
                <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                  <tr>
                    <th scope="col" className="px-4 py-2.5">
                      {t('resultsPage.profiles.crossTreeGroup')}
                    </th>
                    {colunasClustersTab.map((colC) => (
                      <th scope="col" key={colC} className="px-4 py-2.5 text-center">
                        {t('common.profile', { id: colC })}
                      </th>
                    ))}
                    <th scope="col" className="px-4 py-2.5">
                      {t('common.concentrationHeader')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {linhasFolhasTab.map((idFolha) => {
                    const concentracoes = concentracaoVias[idFolha] || [];
                    return (
                      <tr key={idFolha} className="border-b border-gray-100">
                        <th
                          scope="row"
                          className="px-4 py-2.5 font-semibold text-gray-800 text-left"
                        >
                          {t('common.group', { id: idFolha })}
                        </th>
                        {colunasClustersTab.map((colC) => {
                          const val = tabCruzadaVias[colC]?.[idFolha];
                          const z = residuosVias[idFolha]?.[colC];
                          const destaque = z !== null && z !== undefined && z >= 1.96;
                          return (
                            <td
                              key={colC}
                              className={`px-4 py-2.5 text-center ${
                                destaque ? 'bg-sky-50 font-semibold text-sky-900' : 'text-gray-700'
                              }`}
                            >
                              {val === null ? (
                                <span className="text-gray-500 italic">
                                  {t('resultsPage.profiles.hiddenByPrivacy')}
                                </span>
                              ) : (
                                <>
                                  {val}
                                  {z !== null && z !== undefined && (
                                    <span className="block text-[11px] font-normal text-gray-500">
                                      {t('resultsPage.profiles.zValue', {
                                        value: formatarNumero(z),
                                      })}
                                      {destaque && (
                                        <>
                                          {' '}
                                          <span aria-hidden="true">▲</span>
                                          <span className="sr-only">
                                            {t('resultsPage.profiles.aboveExpected')}
                                          </span>
                                        </>
                                      )}
                                    </span>
                                  )}
                                </>
                              )}
                            </td>
                          );
                        })}
                        <td className="px-4 py-2.5 text-gray-700">
                          {concentracoes.length === 0
                            ? '—'
                            : concentracoes
                                .map((c) =>
                                  c.oculto_por_sigilo
                                    ? t('common.concentrationHidden', { id: c.perfil_percepcao })
                                    : t('common.concentrationValue', {
                                        id: c.perfil_percepcao,
                                        z: formatarNumero(c.z_haberman),
                                      }),
                                )
                                .join('; ')}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Associação entre perfis de percepção e cada variável demográfica (p e V de Cramér) */}
          {Object.keys(cruzamentoClustersDemo).length > 0 && (
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
              <div className="px-5 py-3.5 bg-gray-50 border-b border-gray-200">
                <h3 className="text-xs font-bold text-gray-800 uppercase">
                  {t('resultsPage.profiles.byDemographyTitle')}
                </h3>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  {t('resultsPage.profiles.byDemographyHelp')}
                </p>
              </div>
              <table className="w-full text-xs text-left">
                <caption className="sr-only">{t('common.profilesByDemographyCaption')}</caption>
                <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                  <tr>
                    <th scope="col" className="px-4 py-2.5">
                      {t('common.variable')}
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      {t('common.adjustedP')}
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      {t('common.cramerV')}
                    </th>
                    <th scope="col" className="px-4 py-2.5">
                      {t('common.observation')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(cruzamentoClustersDemo).map(([variavel, info]) => (
                    <tr key={variavel} className="border-b border-gray-100">
                      <th scope="row" className="px-4 py-2 font-medium text-gray-800 text-left">
                        {variavel}
                      </th>
                      <td className="px-4 py-2 text-right text-gray-700">
                        {formatarP(t, info.p_bh ?? info.p_value)}
                      </td>
                      <td className="px-4 py-2 text-right font-semibold text-sky-900">
                        {formatarNumero(info.v_cramer)}
                      </td>
                      <td className="px-4 py-2 text-gray-600">
                        {[
                          info.significativo
                            ? t('common.associationSignificant')
                            : t('common.associationNotSignificant'),
                          info.aviso_esperados_baixos ? t('common.cautiousReadingCells') : null,
                          info.celulas_suprimidas_lgpd > 0
                            ? t('common.hiddenCells', { count: info.celulas_suprimidas_lgpd })
                            : null,
                          (info.categorias_ignoradas_menos_de_5 || []).length > 0
                            ? t('common.outsideTest', {
                                categories: info.categorias_ignoradas_menos_de_5.join(', '),
                              })
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' • ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          ABA 5: AUDITORIA DE RESPOSTAS (NA ÚNICO) E COBERTURA DOS ITENS
      ===================================================================== */}
      {abaAtiva === 'auditoria' && (
        <div
          id="painel-auditoria"
          role="tabpanel"
          aria-labelledby="aba-auditoria"
          className="space-y-6"
        >
          <PainelExplicativo
            titulo={t('resultsPage.audit.howToTitle')}
            cards={[
              {
                titulo: t('resultsPage.audit.naTitle'),
                itens: [t('resultsPage.audit.na1'), t('resultsPage.audit.na2')],
              },
              {
                titulo: t('resultsPage.audit.exclusionsTitle'),
                itens: [
                  t('resultsPage.audit.exclusions1'),
                  t('resultsPage.audit.exclusions2'),
                  t('resultsPage.audit.exclusions3', { min: txtNMin }),
                ],
              },
              {
                titulo: t('resultsPage.audit.groupsTitle'),
                itens: [t('resultsPage.audit.groups1'), t('resultsPage.audit.groups2')],
              },
            ]}
          />
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
            <div className="p-4 bg-gray-50 border-b border-gray-200">
              <h2 className="font-bold text-gray-800 text-sm">
                {t('resultsPage.audit.coverageTitle')}
              </h2>
              <p className="text-[11px] text-gray-500 mt-0.5">
                {t('resultsPage.audit.coverageHelp')}
              </p>
            </div>
            <table className="w-full text-xs text-left">
              <caption className="sr-only">{t('common.coverageCaption')}</caption>
              <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                <tr>
                  <th scope="col" className="px-4 py-3">
                    {t('common.statement')}
                  </th>
                  <th scope="col" className="px-3 py-3">
                    {t('common.dimension')}
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    {t('common.valid')}
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    {t('common.median')}
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    {t('common.naTotal')}
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    {t('common.naNotApplicable')}
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    {t('common.naDontKnow')}
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    {t('common.naBlank')}
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    {t('common.naOutOfScale')}
                  </th>
                  <th scope="col" className="px-4 py-3 text-center">
                    {t('resultsPage.audit.inGrouping')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(resultados?.auditoria_qualidade?.itens || {}).map(
                  ([itemNome, st]) => {
                    const excluido = (resultados?.meta?.itens_excluidos_agrupamento || []).includes(
                      itemNome,
                    );
                    const foraDaRodada = st.usado_na_rodada === false && !excluido;
                    const pct = (v) => `${((v || 0) * 100).toFixed(1)}%`;
                    return (
                      <tr key={itemNome} className="border-b border-gray-100">
                        <th
                          scope="row"
                          className="px-4 py-2.5 font-medium text-gray-800 max-w-sm truncate text-left"
                          title={itemNome}
                        >
                          {itemNome}
                        </th>
                        <td className="px-3 py-2.5 text-gray-600">{st.dimensao}</td>
                        <td className="px-3 py-2.5 text-right">{st.n_validos}</td>
                        <td className="px-3 py-2.5 text-right font-medium text-gray-800">
                          {st.mediana ?? '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-semibold text-sky-900">
                          {st.taxa_na_total !== undefined ? pct(st.taxa_na_total) : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right text-gray-500">
                          {pct(st.taxa_nao_se_aplica)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-gray-500">
                          {pct(st.taxa_nao_sei)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-gray-500">
                          {pct(st.taxa_branco)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-gray-500">
                          {pct(st.taxa_fora_escala)}
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                              excluido || foraDaRodada
                                ? 'bg-gray-200 text-gray-700'
                                : 'bg-sky-100 text-sky-800'
                            }`}
                          >
                            {excluido
                              ? t('common.statusRemoved')
                              : foraDaRodada
                                ? t('common.statusOutside')
                                : t('common.statusIncluded')}
                          </span>
                        </td>
                      </tr>
                    );
                  },
                )}
              </tbody>
            </table>
          </div>

          {exclusoesSigilo?.n_excluidos_total > 0 && exclusoesSigilo.motivo && (
            <p
              role="note"
              className="px-4 py-3 bg-white rounded-xl border border-gray-200 text-xs text-gray-600"
            >
              <strong>{t('resultsPage.audit.excludedLabel')}</strong>{' '}
              {traduzirTextoMotor(t, exclusoesSigilo.motivo)}
              {!exclusoesSigilo.tabela_oculta && exclusoesSigilo.variaveis_ocultas?.length > 0
                ? ` ${t('common.variablesList', { variables: exclusoesSigilo.variaveis_ocultas.join(', ') })}`
                : ''}
            </p>
          )}

          {/* Exclusões por categoria demográfica (corte de NA por respondente) */}
          {Object.keys(exclusoesPorCategoria).length > 0 && (
            <details className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
              <summary className="px-4 py-3 bg-gray-50 cursor-pointer text-xs font-semibold text-gray-700 focus:outline-none focus:ring-2 focus:ring-sky-400">
                {t('common.excludedTitle', {
                  percent: Math.round(
                    (resultados?.auditoria_qualidade?.corte_na_resp ?? 0.5) * 100,
                  ),
                })}
              </summary>
              <div className="border-t border-gray-200">
                <p className="px-4 py-2.5 text-[11px] text-gray-500">
                  {t('resultsPage.audit.excludedHelp')}
                </p>
                <table className="w-full text-xs text-left">
                  <caption className="sr-only">{t('common.excludedCaption')}</caption>
                  <thead className="bg-gray-50 text-gray-600 uppercase border-y border-gray-200">
                    <tr>
                      <th scope="col" className="px-4 py-2.5">
                        {t('common.variable')}
                      </th>
                      <th scope="col" className="px-4 py-2.5">
                        {t('common.category')}
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-right">
                        {t('common.total')}
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-right">
                        {t('common.excluded')}
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-right">
                        {t('common.percentExcluded')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(exclusoesPorCategoria).flatMap(([variavel, cats]) =>
                      Object.entries(cats || {}).map(([cat, info]) => (
                        <tr key={`${variavel}-${cat}`} className="border-b border-gray-100">
                          <td className="px-4 py-2 text-gray-600">{variavel}</td>
                          <td className="px-4 py-2 font-medium text-gray-800">{cat}</td>
                          <td className="px-4 py-2 text-right text-gray-700">{info.n_total}</td>
                          <td className="px-4 py-2 text-right text-gray-700">
                            {info.menos_de_minimo ? (
                              <span className="text-gray-400 italic">
                                {t('common.lessThanTen')}
                              </span>
                            ) : (
                              info.n_excluidos
                            )}
                          </td>
                          <td className="px-4 py-2 text-right font-semibold text-sky-900">
                            {info.taxa_exclusao === null || info.taxa_exclusao === undefined
                              ? '—'
                              : `${(info.taxa_exclusao * 100).toFixed(1)}%`}
                          </td>
                        </tr>
                      )),
                    )}
                  </tbody>
                </table>
              </div>
            </details>
          )}

          {/* NA por demografia: exibido de forma discreta, recolhido por padrão */}
          <details className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
            <summary className="px-4 py-3 bg-gray-50 cursor-pointer text-xs font-semibold text-gray-700 focus:outline-none focus:ring-2 focus:ring-sky-400">
              {t('resultsPage.audit.naConcentrationTitle', { count: assocAusencias.length })}
            </summary>
            <div className="border-t border-gray-200">
              <p className="px-4 py-2.5 text-[11px] text-gray-500">
                {t('resultsPage.audit.naConcentrationHelp')}
              </p>
              {assocAusencias.length === 0 ? (
                <p className="px-4 pb-4 text-xs text-gray-500">{t('common.naConcentrationNone')}</p>
              ) : (
                <table className="w-full text-xs text-left">
                  <caption className="sr-only">{t('common.naConcentrationCaption')}</caption>
                  <thead className="bg-gray-50 text-gray-600 uppercase border-y border-gray-200">
                    <tr>
                      <th scope="col" className="px-4 py-2.5">
                        {t('common.dimension')}
                      </th>
                      <th scope="col" className="px-4 py-2.5">
                        {t('common.statement')}
                      </th>
                      <th scope="col" className="px-4 py-2.5">
                        {t('resultsPage.audit.associatedVariable')}
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-right">
                        {t('common.adjustedP')}
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-right">
                        {t('common.cramerV')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {assocAusencias.map((a, i) => (
                      <tr key={i} className="border-b border-gray-100">
                        <td className="px-4 py-2 text-gray-600">{a.dimensao}</td>
                        <td className="px-4 py-2 font-medium text-gray-800">{a.item}</td>
                        <td className="px-4 py-2 text-gray-700">{a.variavel_demo}</td>
                        <td className="px-4 py-2 text-right text-gray-700">
                          {formatarP(t, a.p_bh ?? a.p_value)}
                          {a.aviso_esperados_baixos && (
                            <span className="block text-[10px] text-gray-500">
                              {t('resultsPage.audit.cautiousReading')}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right font-semibold text-sky-900">
                          {formatarNumero(a.v_cramer)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
