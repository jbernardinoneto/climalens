import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import RelatorioResultadosPdf from './RelatorioResultadosPdf';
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
function rotuloSilhueta(valor, classificacao) {
  if (classificacao?.rotulo) return classificacao.rotulo;
  if (valor === null || valor === undefined) return 'Não calculada';
  const v = Math.round(Number(valor) * 100) / 100;
  if (v >= 0.71) return 'Estrutura forte';
  if (v >= 0.51) return 'Estrutura razoável';
  if (v >= 0.26) return 'Estrutura fraca, pode ser artificial';
  return 'Sem estrutura substancial';
}

function formatarNumero(valor, casas = 2) {
  if (valor === null || valor === undefined || Number.isNaN(Number(valor))) return '—';
  return Number(valor).toFixed(casas);
}

function formatarP(valor) {
  if (valor === null || valor === undefined) return '—';
  return Number(valor) < 0.001 ? '< 0,001' : Number(valor).toFixed(3);
}

function NoEstruturaArvore({ no, profundidade = 0 }) {
  if (!no) return null;

  if (no.tipo === 'folha') {
    return (
      <div
        style={{ marginLeft: `${profundidade * 14}px` }}
        className="p-3 rounded-lg bg-sky-50 border border-sky-200 text-xs text-gray-800"
      >
        <div className="flex items-center justify-between gap-2 font-semibold text-sky-900">
          <span>Grupo {no.id_folha}</span>
          <span className="px-2 py-0.5 rounded-full bg-sky-100 border border-sky-300 text-sky-800">
            n = {no.n}
          </span>
        </div>
        <p className="text-gray-700 mt-1">{no.regra}</p>
      </div>
    );
  }

  return (
    <div style={{ marginLeft: `${profundidade * 14}px` }} className="space-y-2">
      <div className="p-3 rounded-lg bg-gray-50 border border-gray-200 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold text-sky-900">
            Divisão por {no.variavel_divisao}
          </span>
          <span className="text-gray-500">
            n = {no.n} • p = {no.p_ajustado_sidak ?? no.p_bonferroni}
          </span>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-2 text-gray-600">
          <span className="bg-sky-100 text-sky-900 px-2 py-0.5 rounded">
            Ramo 1: [{(no.categorias_esquerda || []).join(', ')}]
          </span>
          <span className="bg-gray-200 text-gray-800 px-2 py-0.5 rounded">
            Ramo 2: [{(no.categorias_direita || []).join(', ')}]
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
const pPlanilha = (p) => {
  if (p === null || p === undefined) return '';
  return Number(p) === 0 ? '< 0,0001' : p;
};
const simNao = (valor) => (valor === null || valor === undefined ? '' : valor ? 'Sim' : 'Não');

const NOTA_PAR_SIGNIFICATIVO =
  'Par significativo: teste geral e teste do par com p ajustado < 0,05.';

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
function montarPlanilhaCompleta(repositorio) {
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
      res.demografia?.[l.variavel]?.post_hoc?.[l.fator]?.significativo
    ),
  }));
  const paresAvaliados = pares.filter((l) => l.avaliado);

  const rodada = [
    ['Repositório', repositorio.nome],
    ['Processado em', dataConclusao ? new Date(dataConclusao).toLocaleString('pt-BR') : ''],
    ['Versão do motor', res.meta?.versao_motor],
    ['Respondentes analisados', res.meta?.n_valido_analise],
    ['Fatores usados', (selecao?.usados || []).join('; ')],
    [
      'Fatores fora da rodada',
      naoUsados.length > 0
        ? naoUsados.map((f) => `${f.fator} (alfa ${f.alfa_cronbach ?? 'não calculado'}; ${f.motivo})`).join('; ')
        : 'nenhum',
    ],
    ['Motivo informado', selecao?.motivo_informado || ''],
    ['Nível de significância', exp.resumo.alpha_sig],
    ['Ajuste dos testes gerais', exp.resumo.ajuste_testes_gerais],
    ['Ajuste dos pares', exp.resumo.ajuste_pares],
    ['Mínimo de notas válidas por fator em um grupo', criterios.n_min_fator ?? ''],
    ['Testes gerais (significativos / total)', `${exp.resumo.n_testes_gerais_significativos} / ${exp.resumo.n_testes_gerais}`],
    [
      'Pares (significativos / avaliados)',
      `${paresAvaliados.filter((l) => l.significativo).length} / ${paresAvaliados.length}`,
    ],
    ['Regra do par significativo', NOTA_PAR_SIGNIFICATIVO],
    ['Pares não avaliados (categoria com poucas notas válidas)', exp.resumo.n_contrastes_nao_avaliados],
  ];

  const testes = exp.testes_gerais.map((l) => ({
    'Variável': l.variavel,
    Fator: l.fator,
    'Situação': l.avaliado ? 'Avaliado' : 'Não avaliado',
    'H (Kruskal-Wallis)': l.kw_stat ?? '',
    'Graus de liberdade': l.graus_liberdade ?? '',
    'Épsilon-quadrado': l.epsilon2 ?? '',
    'Valor-p': pPlanilha(l.p_value),
    'Valor-p ajustado (BH)': pPlanilha(l.p_bh),
    Significativo: simNao(l.significativo),
  }));

  const contrastes = pares.map((l) => ({
    'Variável': l.variavel,
    Fator: l.fator,
    'Categoria 1': l.categoria_1,
    'Categoria 2': l.categoria_2,
    'Situação': l.avaliado ? 'Avaliado' : 'Não avaliado',
    'p ajustado do teste geral': pPlanilha(l.teste_geral_p_bh),
    'p ajustado do par': pPlanilha(l.p_bh),
    'Delta de Cliff': l.delta_cliff ?? '',
    'Significativo (sim/não)': simNao(l.significativo),
    Magnitude: l.avaliado ? l.magnitude : '',
    'H do par': l.kw_stat ?? '',
    'p do par sem ajuste': pPlanilha(l.p_value),
  }));

  const itemResto = exp.correlacao_item_resto.map((l) => ({
    Fator: l.fator,
    Afirmativa: l.afirmativa,
    'Usada na rodada': simNao(l.usado_na_rodada),
    'Correlação item-resto (Spearman)': l.correlacao_item_resto ?? 'não calculada',
    'Pares válidos': l.n ?? '',
    'Alfa de Cronbach do fator': l.alfa_cronbach_fator ?? '',
  }));

  const pasta = XLSX.utils.book_new();
  const incluir = (nome, folha, larguras) => {
    folha['!cols'] = larguras.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(pasta, folha, nome);
  };
  incluir('Rodada', XLSX.utils.aoa_to_sheet(rodada), [48, 90]);
  incluir('Testes gerais', XLSX.utils.json_to_sheet(testes), [22, 38, 14, 18, 18, 18, 12, 22, 14]);
  incluir(
    'Contrastes',
    XLSX.utils.json_to_sheet(contrastes),
    [22, 38, 28, 28, 14, 24, 18, 14, 22, 14, 10, 20]
  );
  incluir('Item-resto', XLSX.utils.json_to_sheet(itemResto), [38, 70, 16, 32, 14, 26]);
  return pasta;
}

const nomeParaArquivo = (nome) => nome.trim().replace(/[\s\\/:*?"<>|]+/g, '_');

export default function Resultados() {
  const { t } = useTranslation();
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
    [datasets]
  );

  const resultados = datasetAtivo?.estadoProcessamento?.resultadosGerais || null;
  const escala = resultados?.meta?.escala || { min: 1, max: 6 };
  const criteriosTexto = resultados?.triangulacao_homologacao?.criterios_aplicados || {};
  const opcoesTexto = resultados?.meta?.opcoes_calculo || {};
  const txtNMin = criteriosTexto.n_min_lgpd ?? 10;
  const txtDelta = formatarNumero(criteriosTexto.delta_cliff_min ?? 0.33);
  const txtAdm = formatarNumero(criteriosTexto.adm_max_escala);
  const txtNFator = criteriosTexto.n_min_fator ?? txtNMin;
  const txtCorteFav = escala?.corte_favoravel != null ? formatarNumero(escala.corte_favoravel, 1) : null;
  const txtPomp = (opcoesTexto.metodoPercentual || 'pomp') === 'pomp';
  const dimensoesNomes = useMemo(
    () => Object.keys(resultados?.clima_geral?.dimensoes || {}),
    [resultados]
  );
  const variaveisDemoNomes = useMemo(
    () => Object.keys(resultados?.demografia || {}),
    [resultados]
  );

  // Worker 4.1.x: só grupos demográficos (folhas da árvore) podem receber indício de microclima.
  // Os clusters de percepção ficam apenas na aba exploratória.
  const microclimasDestaque = useMemo(
    () => resultados?.triangulacao_homologacao?.climas_de_grupo_homologados || [],
    [resultados]
  );
  const outrosGrupos = useMemo(
    () => resultados?.triangulacao_homologacao?.grupos_candidatos_rejeitados || [],
    [resultados]
  );
  const todosGrupos = useMemo(
    () => [...microclimasDestaque, ...outrosGrupos],
    [microclimasDestaque, outrosGrupos]
  );

  useEffect(() => {
    if (resultados) {
      if (microclimasDestaque.length > 0) {
        setGrupoSelecionadoId((prev) =>
          todosGrupos.some((g) => g.id_grupo === prev)
            ? prev
            : microclimasDestaque[0].id_grupo
        );
      } else if (outrosGrupos.length > 0) {
        setGrupoSelecionadoId(outrosGrupos[0].id_grupo);
      } else {
        setGrupoSelecionadoId(null);
      }

      if (variaveisDemoNomes.length > 0) {
        setVariavelDemoSelecionada((prev) =>
          variaveisDemoNomes.includes(prev) ? prev : variaveisDemoNomes[0]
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
    [todosGrupos, microclimasDestaque, outrosGrupos, grupoSelecionadoId]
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
  }, [variavelDemoSelecionada, resultados, dimensoesNomes, categoriasDemoAtuais, metricaDemoGrafico]);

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
            par: (cp.par || []).join(' vs. '),
            delta_cliff: cp.delta_cliff,
            magnitude: cp.magnitude,
          });
        }
      });
    });

    return lista.sort((a, b) => Math.abs(b.delta_cliff) - Math.abs(a.delta_cliff));
  }, [variavelDemoSelecionada, resultados]);

  // Dados para gráfico comparando todos os clusters PAM simultaneamente
  const clustersNivel = useMemo(
    () => resultados?.via_nao_supervisionada_4b?.nivel?.clusters || [],
    [resultados]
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
        message: t('resultsPage.exportFullOutdated', {
          defaultValue:
            'Este resultado foi gerado por uma versão anterior do motor. Processe a base novamente para exportar os resultados completos.',
        }),
      });
      return;
    }
    try {
      XLSX.writeFile(
        montarPlanilhaCompleta(datasetAtivo),
        `ClimaLens_Resultados_Completos_${nomeParaArquivo(datasetAtivo.nome)}.xlsx`
      );
      setFeedbackExportacao({
        type: 'success',
        message: t('resultsPage.exportFullSuccess', {
          defaultValue: 'Resultados completos exportados em planilha.',
        }),
      });
    } catch (error) {
      console.error(error);
      setFeedbackExportacao({
        type: 'error',
        message: t('resultsPage.exportFullError', {
          defaultValue: 'Não foi possível exportar os resultados completos.',
        }),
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
      link.download = `ClimaLens_Repositorio_${nomeArquivo}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      setFeedbackExportacao({
        type: 'success',
        message: t('resultsPage.exportRepoSuccess', {
          name: repositorio.nome,
          defaultValue: `Repositório "${repositorio.nome}" exportado. Para restaurá-lo, carregue o arquivo na página Dados.`,
        }),
      });
    } catch (error) {
      console.error(error);
      setFeedbackExportacao({
        type: 'error',
        message: t('resultsPage.exportRepoError', {
          defaultValue: 'Não foi possível exportar o repositório.',
        }),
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
          <span>{t('menu.results', { defaultValue: 'Resultados e Microclimas' })}</span>
        </h1>

        <p className="text-gray-600">
          Selecione uma pesquisa processada para explorar os indícios de microclima, o painel de
          ressalvas, as comparações demográficas e os perfis de percepção.
        </p>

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
            <p className="text-gray-500">Carregando repositórios...</p>
          ) : repositoriosProcessados.length === 0 ? (
            <div className="text-center py-10 bg-white border border-gray-200 rounded-xl border-dashed">
              <FileSpreadsheet className="mx-auto h-12 w-12 text-gray-400 mb-3" aria-hidden="true" />
              <p className="text-gray-500">Nenhum repositório com análise concluída.</p>
              <p className="text-sm text-gray-400 mt-1">
                Conclua o processamento estatístico na etapa anterior para abrir os resultados.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {repositoriosProcessados.map((dataset) => {
                const res = dataset.estadoProcessamento.resultadosGerais;
                const totalDestaque =
                  res?.triangulacao_homologacao?.total_climas_homologados ?? 0;
                const rotuloAbrirResultados = t('resultsPage.openResultsWithName', {
                  name: dataset.nome,
                  defaultValue: `${t('resultsPage.openResults', {
                    defaultValue: 'Abrir resultados',
                  })}: ${dataset.nome}`,
                });
                const rotuloPdf = t('resultsPage.exportPdfWithName', {
                  name: dataset.nome,
                  defaultValue: `Gerar PDF dos resultados: ${dataset.nome}`,
                });
                const rotuloExportar = t('resultsPage.exportRepoWithName', {
                  name: dataset.nome,
                  defaultValue: `Exportar repositório completo em CSV: ${dataset.nome}`,
                });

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
                        {res?.meta?.n_valido_analise} respondentes                    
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
                          {t('resultsPage.highlightedMicroclimatesBadge', {
                            count: totalDestaque,
                            defaultValue: `${totalDestaque} indício(s) de microclima`,
                          })}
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
                          <span>{t('resultsPage.exportRepo', { defaultValue: 'Exportar' })}</span>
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
                              ? t('resultsPage.exportPdfBusy', { defaultValue: 'Gerando PDF...' })
                              : t('resultsPage.exportPdf', { defaultValue: 'Gerar PDF' })}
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
                          className="inline-flex items-center gap-1.5 max-w-full px-3.5 py-1.5 bg-sky-800 hover:bg-sky-900 text-white text-xs font-semibold rounded-lg shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 focus:ring-offset-1"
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
  const associacaoVias = resultados?.triangulacao_homologacao?.associacao_folhas_vs_clusters || null;
  const cruzamentoClustersDemo = blocoPam.cruzamento_demografico || {};
  const colunasClustersTab = Object.keys(tabCruzadaVias);
  const linhasFolhasTab =
    colunasClustersTab.length > 0 ? Object.keys(tabCruzadaVias[colunasClustersTab[0]] || {}) : [];

  const exclusoesSigilo = resultados?.auditoria_qualidade?.exclusoes_sigilo || null;
  const selecaoFatores = resultados?.meta?.selecao_fatores || null;
  const naoAvaliadosGrupo = grupoSelecionado?.perfil?.dimensoes_nao_avaliadas || [];
  const postHocAtual = resultados?.demografia?.[variavelDemoSelecionada]?.post_hoc || {};
  const temMediaArredondada = Object.values(postHocAtual).some(
    (st) => st.medias_arredondadas_por_sigilo
  );

  const ressalvasGrupoAtual =
    grupoSelecionado?.ressalvas || grupoSelecionado?.checklist_homologacao?.ressalvas || [];
  const grauEvidenciaAtual =
    grupoSelecionado?.grau_evidencia ||
    grupoSelecionado?.checklist_homologacao?.grau_evidencia ||
    'Indício';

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
            aria-label="Voltar para lista de repositórios"
            className="p-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
          >
            <ArrowLeft size={20} aria-hidden="true" />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-gray-800">{datasetAtivo.nome}</h1>
            <p className="text-xs text-gray-500 mt-0.5">
              N válido: {resultados?.meta?.n_valido_analise} • Escala {escala.min} a {escala.max} •
              Limite de consenso (AD_M): ≤ {consensoGeral.corte_adm_escala ?? escala.corte_adm_critico} pt
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={exportarResultadosCompletos}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 text-xs font-semibold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 shrink-0"
        >
          <Download size={14} className="shrink-0" aria-hidden="true" />
          <span>
            {t('resultsPage.exportFull', { defaultValue: 'Exportar resultados completos (Excel)' })}
          </span>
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
        <div role="note" className="p-4 bg-sky-50 rounded-xl border border-sky-200 text-xs text-gray-800 space-y-1">
          <p className="font-bold text-sky-950">
            Rodada com {selecaoFatores.n_usados} de {selecaoFatores.n_disponiveis} fatores
          </p>
          <p>
            <strong>Fora da rodada:</strong>{' '}
            {selecaoFatores.nao_usados
              .map((f) => `${f.fator} (alfa ${f.alfa_cronbach ?? 'não calculado'})`)
              .join(', ')}
          </p>
          {selecaoFatores.motivo_informado && (
            <p>
              <strong>Motivo:</strong> {selecaoFatores.motivo_informado}
            </p>
          )}
        </div>
      )}

      <div>
        {/* Navegação por abas */}
        <div
          role="tablist"
          aria-label="Seções de resultados"
          className="flex flex-wrap gap-2"
        >
          {[
            { id: 'microclimas', label: 'Indícios de Microclima', icon: Award },
            { id: 'geral', label: 'Clima Geral e Consistência', icon: BarChart3 },
            { id: 'demografia', label: 'Via Demográfica (Árvore)', icon: GitBranch },
            { id: 'clusters', label: 'Perfis de Percepção (Exploratório)', icon: Layers },
            { id: 'auditoria', label: 'Auditoria de Respostas (NA)', icon: ShieldAlert },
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
            titulo="Como ler esta aba: indícios de microclima"
            cards={[
              {
                titulo: 'Como os grupos são formados',
                itens: [
                  'Uma árvore de decisão divide as pessoas pelas variáveis demográficas (sozinhas ou combinadas) sempre que a divisão separa notas diferentes.',
                  'Cada divisão é testada por sorteio (permutação): os rótulos são embaralhados muitas vezes para ver se a diferença surgiria por acaso. Só entram divisões com p ajustado menor que 0,05.',
                  `Nenhum grupo final pode ter menos de ${txtNMin} pessoas.`,
                ],
              },
              {
                titulo: 'O que define o grau do indício',
                itens: [
                  `Forte: o grupo tem ao menos ${txtNMin} pessoas e, numa mesma dimensão, é distinto do restante (|δ de Cliff| ≥ ${txtDelta}) e concordante por dentro (AD_M ≤ ${txtAdm} pontos), sem ressalvas.`,
                  'Moderado: atende às mesmas condições, mas tem ressalvas (grupo pequeno, muitas ausências, dimensão dividida, fator não avaliado).',
                  `Não avaliado: fator com menos de ${txtNFator} pessoas com nota válida, no grupo ou no restante. Não conta para o indício.`,
                  'Fraco: o grupo foi separado pela árvore, mas não reúne as três condições na mesma dimensão.',
                  'Referência institucional: grupo com mais de 65% da amostra; representa o próprio órgão.',
                ],
              },
              {
                titulo: 'Como interpretar',
                itens: [
                  'Indício não é diagnóstico: aponta onde vale olhar com mais atenção, confirmando com outras edições da pesquisa, comentários abertos ou conversas.',
                  'δ positivo: o grupo avalia melhor que o restante; δ negativo: avalia pior.',
                  'Leia primeiro a dimensão marcada como "distinta e concordante": é nela que o grupo se diferencia e concorda internamente.',
                  `Valores de grupos com menos de ${txtNMin} pessoas ficam ocultos para proteger o sigilo.`,
                ],
              },
            ]}
          />
          {microclimasDestaque.length === 0 && (
            <div className="bg-sky-50 p-5 rounded-xl border border-sky-200 flex items-start gap-3">
              <AlertCircle size={20} className="text-sky-800 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="text-sm text-gray-800">
                <p className="font-bold text-sky-950">
                  Nenhum grupo demográfico reuniu as três condições de indício de microclima
                </p>
                <p className="text-xs text-gray-600 mt-1">
                  As condições são: pelo menos {resultados?.triangulacao_homologacao?.criterios_aplicados?.n_min_lgpd ?? 10}{' '}
                  pessoas e ao menos uma dimensão em que o grupo seja, ao mesmo tempo, diferente do
                  restante (|δ de Cliff| ≥{' '}
                  {resultados?.triangulacao_homologacao?.criterios_aplicados?.delta_cliff_min ?? 0.33})
                  e concordante por dentro (AD_M da dimensão ≤{' '}
                  {resultados?.triangulacao_homologacao?.criterios_aplicados?.adm_max_escala ?? '—'} pt).
                  Isso sugere percepção relativamente uniforme ou diferenças suaves. Abaixo você ainda
                  pode inspecionar os demais grupos e suas ressalvas.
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
                      Indícios de Microclima ({microclimasDestaque.length})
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
                              n = {grp.n} ({grp.percentual_amostra}%)
                            </span>
                          </div>

                          <p className="text-xs font-semibold text-sky-900 mt-1.5">
                            {grp.tipologia_diagnostica}
                          </p>
                          <p className="text-xs text-gray-600 mt-1 line-clamp-2">
                            {grp.regra_definicao ||
                              (grp.marcadores_demograficos_super_representados || [])
                                .map((m) => `${m.variavel}: ${m.categoria}`)
                                .join(', ') ||
                              'Perfil transversal às variáveis demográficas'}
                          </p>

                          <div className="mt-2.5 pt-2 border-t border-gray-200/70 flex items-center justify-between text-[11px] text-gray-600">
                            <span>AD_M: {grp.concordancia?.adm_medio ?? '—'} pt</span>
                            <span>|δ| máx: {grp.perfil?.max_abs_delta_cliff ?? '—'}</span>
                            <span>
                              {qtdRessalvas === 0
                                ? 'Sem ressalvas'
                                : `${qtdRessalvas} ressalva(s)`}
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
                      <span>Outros Grupos Demográficos ({outrosGrupos.length})</span>
                      <span className="text-sky-800">
                        {mostrarExploratorios ? 'Ocultar' : 'Mostrar'}
                      </span>
                    </button>

                    {(mostrarExploratorios || microclimasDestaque.length === 0) && (
                      <div id="lista-outros-grupos" className="p-2.5 space-y-2 border-t border-gray-200">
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
                                <span>n = {grp.n} ({grp.percentual_amostra}%)</span>
                              </div>
                              <p className="text-gray-600 mt-0.5">{grp.tipologia_diagnostica}</p>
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
                        {grupoSelecionado.origem}
                      </span>
                      <h2 className="text-xl font-bold text-gray-800 mt-0.5">
                        {grupoSelecionado.tipologia_diagnostica}
                      </h2>
                      <p className="text-sm text-gray-600 mt-1">
                        {grupoSelecionado.regra_definicao ||
                          `Perfil ${grupoSelecionado.codigo_curto} (n = ${grupoSelecionado.n} respondentes)`}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2 text-xs">
                      <span className="px-2.5 py-1 rounded-lg bg-sky-100 border border-sky-300 text-sky-950 font-semibold">
                        Grau do indício: {grauEvidenciaAtual}
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-gray-100 border border-gray-200 text-gray-800 font-medium">
                        Desvio AD_M: {grupoSelecionado.concordancia?.adm_medio ?? '—'} pt
                      </span>
                    </div>
                  </div>

                  {/* Dimensões em que o grupo é, ao mesmo tempo, distinto e concordante */}
                  <div className="text-xs text-gray-700 space-y-1">
                    <p>
                      <strong>Dimensões distintas e concordantes:</strong>{' '}
                      {(grupoSelecionado.perfil?.dimensoes_distintas_e_concordantes || []).length > 0
                        ? grupoSelecionado.perfil.dimensoes_distintas_e_concordantes.join(', ')
                        : 'nenhuma'}
                    </p>
                    {grupoSelecionado.perfil?.dimensao_maior_contraste_geral &&
                      grupoSelecionado.perfil.dimensao_maior_contraste_geral !==
                        grupoSelecionado.perfil.dimensao_mais_distintiva && (
                        <p className="text-gray-500">
                          Maior contraste geral: {grupoSelecionado.perfil.dimensao_maior_contraste_geral}{' '}
                          (δ = {formatarNumero(grupoSelecionado.perfil.delta_cliff_maior_contraste_geral)}),
                          mas sem concordância interna nessa dimensão.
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
                          Painel de Ressalvas e Verificação Gerencial
                        </h3>
                        {ressalvasGrupoAtual.length === 0 ? (
                          <p className="text-xs text-gray-700">
                            Nenhuma ressalva identificada: o grupo respeita o limite de anonimato,
                            apresenta concordância interna (AD_M dentro da referência) e diferencia-se
                            do restante da instituição. Trata-se de um indício, a ser confirmado com
                            outras edições da pesquisa ou com informações qualitativas.
                          </p>
                        ) : (
                          <ul className="list-disc pl-4 space-y-1 text-xs text-gray-700 leading-relaxed">
                            {ressalvasGrupoAtual.map((textoRessalva, i) => (
                              <li key={i}>{textoRessalva}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </div>

                  {naoAvaliadosGrupo.length > 0 && (
                    <p role="note" className="text-xs text-gray-600">
                      <strong>Fora do gráfico (não avaliados):</strong> {naoAvaliadosGrupo.join(', ')}.
                    </p>
                  )}

                  {/* Gráfico de Radar na escala original (os valores também estão na tabela abaixo) */}
                  <div
                    className="h-72 w-full"
                    role="img"
                    aria-label={`Gráfico radar comparando as médias do grupo ${grupoSelecionado.id_grupo} com a média institucional em cada dimensão. Os mesmos valores aparecem na tabela a seguir.`}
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
                          name={`Grupo ${grupoSelecionado.id_grupo}`}
                          dataKey="Grupo"
                          stroke={corRadarGrupo}
                          fill={corRadarGrupo}
                          fillOpacity={0.28}
                        />
                        <Radar
                          name="Média Institucional"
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
                        Perfil do grupo {grupoSelecionado.id_grupo} por dimensão, na escala original
                      </caption>
                      <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                        <tr>
                          <th scope="col" className="px-3 py-2.5">Dimensão</th>
                          <th className="px-3 py-2.5 text-right">Mediana (Dif.)</th>
                          <th className="px-3 py-2.5 text-right">Média</th>
                          <th className="px-3 py-2.5 text-right">% Fav.</th>
                          <th className="px-3 py-2.5 text-right">AD_M Grupo</th>
                          <th className="px-3 py-2.5 text-right">Contraste (Cliff)</th>
                          <th className="px-3 py-2.5 text-center">Distinta e concordante</th>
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
                                  {pDim.motivo_nao_avaliado}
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
                                  ? `${cDim.adm.toFixed(2)} pt`
                                  : '—'}
                              </td>
                              <td className="px-3 py-2 text-right font-semibold text-sky-900">
                                {pDim.delta_cliff_vs_resto > 0 ? '+' : ''}
                                {formatarNumero(pDim.delta_cliff_vs_resto)}{' '}
                                <span className="font-normal text-gray-500">
                                  ({pDim.magnitude_efeito || '—'})
                                </span>
                              </td>
                              <td className="px-3 py-2 text-center text-gray-700">
                                {pDim.distinta && pDim.concordante ? (
                                  <span className="font-semibold text-sky-900">Sim</span>
                                ) : pDim.distinta ? (
                                  <span className="text-gray-500">Distinta, mas dividida</span>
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
        <div
          id="painel-geral"
          role="tabpanel"
          aria-labelledby="aba-geral"
          className="space-y-6"
        >
          <PainelExplicativo
            titulo="Como ler esta aba: clima geral, consenso e confiabilidade"
            cards={[
              {
                titulo: 'Como as notas são calculadas',
                itens: [
                  'A nota de cada pessoa numa dimensão é a média das afirmativas que ela respondeu, na escala original do questionário.',
                  'Respostas NA não entram na conta e não são substituídas por estimativas.',
                  'A mediana mostra a nota "do meio"; o intervalo interquartil (IIQ) mostra onde está a metade central das pessoas.',
                ],
              },
              {
                titulo: 'Percentual favorável e indicador',
                itens: [
                  txtCorteFav
                    ? `Favorável é a resposta igual ou acima de ${txtCorteFav} na escala.`
                    : 'Favorável é a resposta igual ou acima do corte definido para a escala.',
                  txtPomp
                    ? 'O indicador percentual converte a nota para 0 a 100 (0 = menor opção da escala, 100 = maior opção).'
                    : 'O indicador percentual mostra a proporção de respostas favoráveis.',
                  'Compare dimensões entre si: as mais baixas indicam pontos de atenção do órgão como um todo.',
                ],
              },
              {
                titulo: 'Consenso (AD_M) e alfa de Cronbach',
                itens: [
                  `AD_M é a distância média, em pontos da escala, entre as respostas e a média do grupo. Quanto menor, mais as pessoas concordam. Até ${txtAdm} pontos indica concordância aceitável.`,
                  'O alfa de Cronbach indica se as afirmativas de uma dimensão medem a mesma coisa. A partir de 0,70 a consistência é boa; abaixo disso, leia a dimensão com cautela.',
                  'O alfa é recalculado só com as afirmativas mantidas após a pausa diagnóstica.',
                ],
              },
            ]}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
              <p className="text-xs text-gray-500 font-semibold uppercase">Mediana / Média Global</p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                {resultados?.clima_geral?.indice_global?.mediana}{' '}
                <span className="text-sm font-normal text-gray-500">
                  (média {resultados?.clima_geral?.indice_global?.media})
                </span>
              </p>
            </div>

            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
              <p className="text-xs text-gray-500 font-semibold uppercase">Indicador Percentual</p>
              <p className="text-2xl font-bold text-sky-800 mt-1">
                {resultados?.clima_geral?.indice_global?.percentual}%
              </p>
            </div>

            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
              <p className="text-xs text-gray-500 font-semibold uppercase">
                Desvio Médio Geral (AD_M)
              </p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                {consensoGeral.adm_medio ?? '—'} pt
              </p>
              <p className="text-[11px] text-gray-500 mt-0.5">
                Referência de consenso: ≤ {consensoGeral.corte_adm_escala} pt
              </p>
            </div>

            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
              <p className="text-xs text-gray-500 font-semibold uppercase">Concordância Geral</p>
              <p className="text-lg font-bold text-sky-900 mt-1.5">
                {consensoGeral.consenso_interno_ok
                  ? 'Percepções Convergentes'
                  : 'Percepções Heterogêneas'}
              </p>
              <p className="text-[11px] text-gray-500 mt-0.5">
                IIQ global: {resultados?.clima_geral?.indice_global?.iiq} pt
              </p>
            </div>
          </div>

          <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
            <h2 className="text-base font-bold text-gray-800 mb-4">
              Notas por Dimensão na Escala Original ({escala.min} a {escala.max})
            </h2>
            <div
              className="h-80 w-full"
              role="img"
              aria-label="Gráfico de barras com a mediana e a média de cada dimensão na escala original. Os mesmos valores aparecem na tabela abaixo."
            >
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
                  <Bar dataKey="Mediana" fill={CORES_CATEGORIAS[0]} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Media" fill={CORES_CATEGORIAS[1]} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                <tr>
                  <th className="px-4 py-3">Dimensão</th>
                  <th className="px-3 py-3 text-right">Respondentes</th>
                  <th className="px-3 py-3 text-right">Mediana (IIQ)</th>
                  <th className="px-3 py-3 text-right">Média</th>
                  <th className="px-3 py-3 text-right">% Favorável</th>
                  <th className="px-3 py-3 text-right">Desvio AD_M</th>
                  <th className="px-3 py-3 text-center">Consenso</th>
                  <th className="px-4 py-3 text-right">
                    <abbr title="Alfa de Cronbach: consistência interna das afirmativas da dimensão">
                      Alfa de Cronbach (α)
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
                          Oculto por sigilo: menos de {txtNMin} pessoas com nota válida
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
                        {d.concordancia_global?.adm !== null && d.concordancia_global?.adm !== undefined
                          ? `${d.concordancia_global.adm} pt`
                          : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            coeso
                              ? 'bg-sky-100 text-sky-900'
                              : 'bg-gray-200 text-gray-800'
                          }`}
                        >
                          {coeso ? 'Coeso' : 'Disperso'}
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
            titulo="Como ler esta aba: via demográfica"
            cards={[
              {
                titulo: 'Comparação entre categorias',
                itens: [
                  'O teste de Kruskal-Wallis verifica se as notas diferem entre as categorias de uma variável (por exemplo, lotação), sem exigir que os dados sigam a curva normal.',
                  'O p ajustado corrige o fato de muitos testes serem feitos ao mesmo tempo, reduzindo falsos achados. Abaixo de 0,05, a diferença dificilmente é obra do acaso.',
                  'O ε² (épsilon²) mostra o tamanho da diferença, de 0 a 1: um p pequeno com ε² próximo de zero indica diferença real, mas pequena.',
                ],
              },
              {
                titulo: 'Tamanho do contraste (δ de Cliff)',
                itens: [
                  'Compara as duas categorias do par: vai de −1 a +1. Positivo, a primeira categoria avalia melhor; negativo, avalia pior.',
                  'Cada par tem o próprio valor-p: o mesmo teste, só com as duas categorias, ajustado (Benjamini-Hochberg) sobre todos os pares da rodada.',
                  NOTA_PAR_SIGNIFICATIVO,
                  'Faixas: abaixo de 0,15 desprezível; 0,15 a 0,32 pequeno; 0,33 a 0,46 moderado; 0,47 ou mais grande.',
                ],
              },
              {
                titulo: 'Árvore de decisão e sigilo',
                itens: [
                  'Cada divisão da árvore mostra a variável escolhida e o p do teste por sorteio. Os grupos finais são os mesmos da aba de indícios.',
                  `Só aparecem categorias com ao menos ${txtNMin} pessoas. Categorias com menos de 5 pessoas ficam fora dos testes, para não distorcê-los.`,
                ],
              },
            ]}
          />
          {/* Coluna esquerda: Variáveis demográficas + Estrutura da Árvore */}
          <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm space-y-4">
            <div>
              <h2 className="text-sm font-bold text-gray-800 uppercase tracking-wider">
                Variáveis Demográficas (Kruskal-Wallis)
              </h2>
              <p className="text-[11px] text-gray-500 mt-0.5">
                Clique em uma variável para comparar suas categorias nas dimensões.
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
                        {qtdDimsSig} dim. diferente(s)
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-gray-500">
                      Impacto médio (ε²): {infoD.impacto_medio_epsilon2 ?? 0}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="pt-3 border-t border-gray-200 space-y-2">
              <h3 className="text-xs font-bold text-gray-700 uppercase">
                Árvore de Decisão Interseccional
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
                    Comparação por {variavelDemoSelecionada || '—'}
                  </h2>
                  <p className="text-xs text-gray-500">
                    Exibindo apenas categorias com efetivo ≥ limite LGPD
                    {temMediaArredondada && metricaDemoGrafico === 'medias'
                      ? '. Onde há categoria oculta, as médias aparecem com uma casa decimal.'
                      : ''}
                  </p>
                </div>

                <div
                  role="radiogroup"
                  aria-label="Métrica exibida no gráfico"
                  className="inline-flex p-1 bg-gray-100 rounded-lg border border-gray-200"
                >
                  {[
                    { valor: 'medianas', rotulo: 'Medianas' },
                    { valor: 'medias', rotulo: 'Médias' },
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
                aria-label={`Gráfico de barras com as ${metricaDemoGrafico} de cada categoria de ${variavelDemoSelecionada || 'variável'} por dimensão.`}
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
                  Teste Geral por Dimensão ({variavelDemoSelecionada})
                </h3>
              </div>
              <table className="w-full text-xs text-left">
                <caption className="sr-only">
                  Kruskal-Wallis e épsilon-quadrado de cada dimensão para {variavelDemoSelecionada}
                </caption>
                <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                  <tr>
                    <th scope="col" className="px-4 py-2.5">Dimensão</th>
                    <th scope="col" className="px-4 py-2.5 text-right normal-case">ε²</th>
                    <th scope="col" className="px-4 py-2.5 text-right">p</th>
                    <th scope="col" className="px-4 py-2.5 text-right">p ajustado</th>
                    <th scope="col" className="px-4 py-2.5 text-center">Significativo</th>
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
                            <td className="px-4 py-2 text-right">{formatarNumero(st.epsilon2, 3)}</td>
                            <td className="px-4 py-2 text-right text-gray-600">{formatarP(st.p_value)}</td>
                            <td className="px-4 py-2 text-right text-gray-600">
                              {formatarP(st.p_bh ?? st.p_value)}
                            </td>
                            <td className="px-4 py-2 text-center">
                              {st.significativo ? (
                                <span className="font-semibold text-sky-900">Sim</span>
                              ) : (
                                'Não'
                              )}
                            </td>
                          </>
                        ) : (
                          <td colSpan={4} className="px-4 py-2 text-gray-500 italic">
                            Não avaliado (poucas pessoas com nota válida)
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
                  Contrastes entre Categorias de {variavelDemoSelecionada}
                </h3>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  Pares com |δ| ≥ 0,15 nas dimensões em que o teste geral foi significativo.
                  {destaquesParesDemografia.length > 12
                    ? ` São mostrados os 12 maiores de ${destaquesParesDemografia.length}.`
                    : ''}{' '}
                  Todos os contrastes estão na planilha de resultados completos.
                </p>
                <p className="text-[11px] text-gray-500 mt-0.5">{NOTA_PAR_SIGNIFICATIVO}</p>
              </div>

              {destaquesParesDemografia.length === 0 ? (
                <p className="p-5 text-xs text-gray-500">
                  Nenhum par atende a esses critérios nesta variável.
                </p>
              ) : (
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                    <tr>
                      <th className="px-4 py-2.5">Dimensão Afetada</th>
                      <th className="px-4 py-2.5">Comparação (Categorias LGPD)</th>
                      <th className="px-4 py-2.5 text-right">p do teste geral</th>
                      <th className="px-4 py-2.5 text-right">p do par</th>
                      <th className="px-4 py-2.5 text-right">Delta de Cliff</th>
                      <th className="px-4 py-2.5 text-center">Tamanho da Diferença</th>
                    </tr>
                  </thead>
                  <tbody>
                    {destaquesParesDemografia.slice(0, 12).map((item, i) => (
                      <tr key={i} className="border-b border-gray-100">
                        <td className="px-4 py-2.5 font-medium text-gray-800">{item.dimensao}</td>
                        <td className="px-4 py-2.5 text-gray-700">{item.par}</td>
                        <td className="px-4 py-2.5 text-right text-gray-600">{formatarP(item.p_geral)}</td>
                        <td className="px-4 py-2.5 text-right text-gray-600">
                          {formatarP(item.p_par)}
                          {item.significativo_par === false && (
                            <span className="block text-[10px] text-gray-500">não significativo</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold text-sky-900">
                          {item.delta_cliff > 0 ? '+' : ''}
                          {item.delta_cliff}
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <span className="px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-900 font-semibold capitalize">
                            {item.magnitude}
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
            titulo="Como ler esta aba: perfis de percepção (leitura exploratória)"
            cards={[
              {
                titulo: 'Leitura exploratória',
                itens: [
                  'O agrupamento sempre separa as pessoas em perfis, mesmo quando não existem grupos reais (por exemplo, apenas pessoas mais e menos satisfeitas).',
                  'Por isso, os perfis servem para descrever a base e nunca são tratados como indício de microclima. Indícios vêm apenas da via demográfica.',
                ],
              },
              {
                titulo: 'Como os perfis são formados',
                itens: [
                  'Pessoas com notas parecidas em todas as dimensões ficam no mesmo perfil (método PAM; em bases grandes, sua versão por amostras, CLARA).',
                  'O número de perfis é escolhido pela silhueta média: quanto maior, mais nítida a separação.',
                  'Faixas da silhueta: 0,71 a 1,00 estrutura forte; 0,51 a 0,70 razoável; 0,26 a 0,50 fraca, pode ser artificial; até 0,25 sem estrutura substancial.',
                ],
              },
              {
                titulo: 'Perfis e demografia',
                itens: [
                  'O p ajustado e o V de Cramér (0 a 1) mostram se uma variável demográfica se distribui de forma desigual entre os perfis; V abaixo de 0,10 indica associação muito fraca.',
                  'O resíduo de Haberman (z) de 1,96 ou mais indica que uma categoria aparece num perfil mais do que o esperado.',
                  'Quando os grupos da árvore se concentram em certos perfis, as duas vias apontam na mesma direção, o que reforça a leitura, mas não muda o grau do indício.',
                ],
              },
            ]}
          />

          {/* Resumo da qualidade da divisão PAM */}
          <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-gray-800">
                Perfis de Percepção (k = {blocoPam.k_otimo} perfis)
              </h2>
              <p className="text-xs text-gray-600 mt-0.5">
                Silhueta média: <strong>{blocoPam.silhueta_media}</strong> —{' '}
                {rotuloSilhueta(blocoPam.silhueta_media, blocoPam.silhueta_classificacao)}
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
                  k={itemK.k}: sil {itemK.silhueta_media}
                </span>
              ))}
            </div>
          </div>

          {/* Gráfico comparando as médias dos k clusters lado a lado */}
          {dadosBarrasClusters.length > 0 && (
            <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
              <h3 className="text-sm font-bold text-gray-800 mb-4">
                Comparação Visual entre os Perfis de Percepção (Escala {escala.min} a {escala.max})
              </h3>
              <div
                className="h-80 w-full"
                role="img"
                aria-label="Gráfico de barras com a média de cada perfil de percepção por dimensão."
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
                        name={`Perfil ${cl.codigo_curto} (n=${cl.n})`}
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
                      <span>Perfil {cl.codigo_curto}</span>
                    </span>
                    <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-sky-100 text-sky-800">
                      n = {cl.n} ({cl.percentual_amostra}%)
                    </span>
                  </div>

                  <p className="text-xs font-semibold text-sky-900">{cl.tipologia_diagnostica}</p>

                  <div className="text-xs text-gray-600 space-y-1">
                    <div>
                      Desvio interno (AD_M): <strong>{cl.concordancia?.adm_medio ?? '—'} pt</strong>
                    </div>
                    <div>
                      Dimensão mais distintiva:{' '}
                      <strong>{cl.perfil?.dimensao_mais_distintiva || '—'}</strong> (δ ={' '}
                      {cl.perfil?.delta_cliff_dimensao_chave ?? '—'})
                    </div>
                  </div>

                  {(cl.marcadores_demograficos_super_representados || []).length > 0 && (
                    <div className="pt-2 border-t border-gray-100">
                      <p className="text-[11px] font-semibold text-gray-700 mb-1">
                        Perfis demográficos concentrados neste grupo:
                      </p>
                      <div className="flex flex-wrap gap-1">
                        {cl.marcadores_demograficos_super_representados.slice(0, 4).map((m, i) => (
                          <span
                            key={`${m.variavel}-${m.categoria}-${i}`}
                            className="text-[11px] px-2 py-0.5 rounded bg-sky-50 text-sky-900 border border-sky-200"
                            title={m.faixa_significancia}
                          >
                            {m.variavel}: {m.categoria}
                            <span className="text-gray-500">
                              {' '}
                              (p = {formatarP(m.p_bh_variavel)}; V = {formatarNumero(m.v_cramer_variavel)})
                            </span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {(cl.ressalvas || []).length > 0 && (
                  <div className="pt-2.5 border-t border-gray-100 text-[11px] text-gray-500">
                    <strong>Ressalva:</strong> {cl.ressalvas[0]}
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
                  Cruzamento entre as Duas Vias (Grupos Demográficos × Perfis de Percepção)
                </h3>
                {associacaoVias && (
                  <span className="text-xs text-gray-500">
                    Associação geral: p = {formatarP(associacaoVias.p_value)} • V de Cramér ={' '}
                    {formatarNumero(associacaoVias.v_cramer)}
                    {associacaoVias.aviso_esperados_baixos ? ' • leitura cautelosa (poucas pessoas por célula)' : ''}
                  </span>
                )}
              </div>
              <p className="px-5 pt-3 text-[11px] text-gray-500">
                Cada célula mostra o número de pessoas e o resíduo de Haberman (z). Valores de z
                iguais ou maiores que 1,96, marcados com ▲, indicam que o grupo aparece naquele
                perfil mais do que o esperado ao acaso. Células ocultas não têm necessariamente poucas
                pessoas: algumas são ocultadas só para impedir a dedução das demais.
              </p>
              <table className="w-full text-xs text-left">
                <caption className="sr-only">
                  Número de pessoas e resíduo de Haberman de cada grupo da árvore em cada perfil de
                  percepção
                </caption>
                <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                  <tr>
                    <th scope="col" className="px-4 py-2.5">Grupo da Árvore Demográfica</th>
                    {colunasClustersTab.map((colC) => (
                      <th scope="col" key={colC} className="px-4 py-2.5 text-center">
                        Perfil {colC}
                      </th>
                    ))}
                    <th scope="col" className="px-4 py-2.5">Concentração acima do esperado</th>
                  </tr>
                </thead>
                <tbody>
                  {linhasFolhasTab.map((idFolha) => {
                    const concentracoes = concentracaoVias[idFolha] || [];
                    return (
                      <tr key={idFolha} className="border-b border-gray-100">
                        <th scope="row" className="px-4 py-2.5 font-semibold text-gray-800 text-left">
                          Grupo {idFolha}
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
                                <span className="text-gray-500 italic">oculto por sigilo</span>
                              ) : (
                                <>
                                  {val}
                                  {z !== null && z !== undefined && (
                                    <span className="block text-[11px] font-normal text-gray-500">
                                      z = {formatarNumero(z)}
                                      {destaque && (
                                        <>
                                          {' '}
                                          <span aria-hidden="true">▲</span>
                                          <span className="sr-only">(acima do esperado)</span>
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
                                    ? `Perfil ${c.perfil_percepcao} (valores ocultos por sigilo)`
                                    : `Perfil ${c.perfil_percepcao} (z = ${formatarNumero(c.z_haberman)})`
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
                  Perfis de Percepção × Variáveis Demográficas
                </h3>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  O p-valor indica se a associação pode ser fruto do acaso. O V de Cramér (0 a 1) indica
                  o tamanho da associação. Em bases grandes, associações pequenas podem ser
                  significativas.
                </p>
              </div>
              <table className="w-full text-xs text-left">
                <caption className="sr-only">
                  Associação entre os perfis de percepção e cada variável demográfica
                </caption>
                <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                  <tr>
                    <th scope="col" className="px-4 py-2.5">Variável</th>
                    <th scope="col" className="px-4 py-2.5 text-right">p ajustado</th>
                    <th scope="col" className="px-4 py-2.5 text-right">V de Cramér</th>
                    <th scope="col" className="px-4 py-2.5">Observação</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(cruzamentoClustersDemo).map(([variavel, info]) => (
                    <tr key={variavel} className="border-b border-gray-100">
                      <th scope="row" className="px-4 py-2 font-medium text-gray-800 text-left">
                        {variavel}
                      </th>
                      <td className="px-4 py-2 text-right text-gray-700">
                        {formatarP(info.p_bh ?? info.p_value)}
                      </td>
                      <td className="px-4 py-2 text-right font-semibold text-sky-900">
                        {formatarNumero(info.v_cramer)}
                      </td>
                      <td className="px-4 py-2 text-gray-600">
                        {[
                          info.significativo ? 'Associação significativa' : 'Sem associação significativa',
                          info.aviso_esperados_baixos ? 'leitura cautelosa (poucas pessoas por célula)' : null,
                          info.celulas_suprimidas_lgpd > 0
                            ? `${info.celulas_suprimidas_lgpd} célula(s) oculta(s) por sigilo`
                            : null,
                          (info.categorias_ignoradas_menos_de_5 || []).length > 0
                            ? `fora do teste (menos de 5 pessoas): ${info.categorias_ignoradas_menos_de_5.join(', ')}`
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
            titulo="Como ler esta aba: auditoria de qualidade e ausências"
            cards={[
              {
                titulo: 'O que conta como NA',
                itens: [
                  'Branco, texto não associado a uma nota na Categorização, "não se aplica", "não sei" e números fora da escala são tratados da mesma forma: resposta ausente (NA).',
                  'A coluna de origem do NA serve só para conferência; todas as ausências pesam igual nas regras.',
                ],
              },
              {
                titulo: 'Exclusões e alertas',
                itens: [
                  'Quem deixou mais da metade das afirmativas sem resposta válida é excluído da análise.',
                  'Afirmativas com mais de 20% de NA recebem alerta: a pergunta pode não se aplicar a parte do público ou estar confusa.',
                  `Excluídos por categoria mostram se a exclusão atingiu mais um grupo. Com menos de ${txtNMin} excluídos no total, a tabela é omitida; acima disso, só aparecem as variáveis em que nada precisa ser ocultado.`,
                ],
              },
              {
                titulo: 'NA concentrado em grupos',
                itens: [
                  'O teste qui-quadrado (ou de Fisher, em tabelas pequenas) verifica se as ausências se concentram em alguma categoria demográfica.',
                  'Com p ajustado abaixo de 0,05 e V de Cramér acima de 0,10, as ausências não são aleatórias: os resultados desse grupo devem ser lidos com cautela.',
                ],
              },
            ]}
          />
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
            <div className="p-4 bg-gray-50 border-b border-gray-200">
              <h2 className="font-bold text-gray-800 text-sm">
                Cobertura de Respostas por Afirmativa
              </h2>
              <p className="text-[11px] text-gray-500 mt-0.5">
                NA reúne toda resposta desconsiderada: branco, texto não associado na Categorização,
                &quot;não se aplica&quot;, &quot;não sei&quot; e número fora da escala. As colunas à
                direita mostram a origem do NA, apenas para conferência.
              </p>
            </div>
            <table className="w-full text-xs text-left">
              <caption className="sr-only">
                Respostas válidas e respostas desconsideradas (NA) de cada afirmativa
              </caption>
              <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                <tr>
                  <th scope="col" className="px-4 py-3">Afirmativa</th>
                  <th scope="col" className="px-3 py-3">Dimensão</th>
                  <th scope="col" className="px-3 py-3 text-right">Válidos</th>
                  <th scope="col" className="px-3 py-3 text-right">Mediana</th>
                  <th scope="col" className="px-3 py-3 text-right">% NA total</th>
                  <th scope="col" className="px-3 py-3 text-right">% Não se aplica</th>
                  <th scope="col" className="px-3 py-3 text-right">% Não sei</th>
                  <th scope="col" className="px-3 py-3 text-right">% Branco</th>
                  <th scope="col" className="px-3 py-3 text-right">% Fora da escala</th>
                  <th scope="col" className="px-4 py-3 text-center">No Agrupamento</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(resultados?.auditoria_qualidade?.itens || {}).map(
                  ([itemNome, st]) => {
                    const excluido = (resultados?.meta?.itens_excluidos_agrupamento || []).includes(
                      itemNome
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
                        <td className="px-3 py-2.5 text-right text-gray-500">{pct(st.taxa_nao_sei)}</td>
                        <td className="px-3 py-2.5 text-right text-gray-500">{pct(st.taxa_branco)}</td>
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
                            {excluido ? 'Retirado' : foraDaRodada ? 'Fora da rodada' : 'Incluído'}
                          </span>
                        </td>
                      </tr>
                    );
                  }
                )}
              </tbody>
            </table>
          </div>

          {exclusoesSigilo?.n_excluidos_total > 0 && exclusoesSigilo.motivo && (
            <p role="note" className="px-4 py-3 bg-white rounded-xl border border-gray-200 text-xs text-gray-600">
              <strong>Respondentes excluídos por categoria demográfica.</strong> {exclusoesSigilo.motivo}
              {!exclusoesSigilo.tabela_oculta && exclusoesSigilo.variaveis_ocultas?.length > 0
                ? ` Variáveis: ${exclusoesSigilo.variaveis_ocultas.join(', ')}.`
                : ''}
            </p>
          )}

          {/* Exclusões por categoria demográfica (corte de NA por respondente) */}
          {Object.keys(exclusoesPorCategoria).length > 0 && (
            <details className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
              <summary className="px-4 py-3 bg-gray-50 cursor-pointer text-xs font-semibold text-gray-700 focus:outline-none focus:ring-2 focus:ring-sky-400">
                Respondentes excluídos por categoria demográfica (mais de{' '}
                {Math.round((resultados?.auditoria_qualidade?.corte_na_resp ?? 0.5) * 100)}% de NA)
              </summary>
              <div className="border-t border-gray-200">
                <p className="px-4 py-2.5 text-[11px] text-gray-500">
                  Ajuda a perceber se a exclusão se concentra em algum vínculo ou lotação (por exemplo,
                  quem tem muitas afirmativas que não se aplicam à rotina). Só aparecem variáveis em
                  que nenhuma quantidade precisa ser ocultada por sigilo.
                </p>
                <table className="w-full text-xs text-left">
                  <caption className="sr-only">
                    Número e percentual de respondentes excluídos em cada categoria demográfica
                  </caption>
                  <thead className="bg-gray-50 text-gray-600 uppercase border-y border-gray-200">
                    <tr>
                      <th scope="col" className="px-4 py-2.5">Variável</th>
                      <th scope="col" className="px-4 py-2.5">Categoria</th>
                      <th scope="col" className="px-4 py-2.5 text-right">Total</th>
                      <th scope="col" className="px-4 py-2.5 text-right">Excluídos</th>
                      <th scope="col" className="px-4 py-2.5 text-right">% excluídos</th>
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
                              <span className="text-gray-400 italic">&lt;10 (sigilo)</span>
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
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </details>
          )}

          {/* NA por demografia: exibido de forma discreta, recolhido por padrão */}
          <details className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
            <summary className="px-4 py-3 bg-gray-50 cursor-pointer text-xs font-semibold text-gray-700 focus:outline-none focus:ring-2 focus:ring-sky-400">
              Onde o NA se concentrou por variável demográfica ({assocAusencias.length}{' '}
              associação(ões) significativa(s))
            </summary>
            <div className="border-t border-gray-200">
              <p className="px-4 py-2.5 text-[11px] text-gray-500">
                Pode indicar afirmativas que não alcançam todos os vínculos ou lotações da mesma
                maneira. O p ajustado indica se a concentração pode ser fruto do acaso. O V de Cramér
                (0 a 1) indica o tamanho da associação.
              </p>
              {assocAusencias.length === 0 ? (
                <p className="px-4 pb-4 text-xs text-gray-500">
                  Nenhuma concentração significativa de NA foi encontrada.
                </p>
              ) : (
                <table className="w-full text-xs text-left">
                  <caption className="sr-only">
                    Afirmativas em que o NA se concentrou em alguma categoria demográfica
                  </caption>
                  <thead className="bg-gray-50 text-gray-600 uppercase border-y border-gray-200">
                    <tr>
                      <th scope="col" className="px-4 py-2.5">Dimensão</th>
                      <th scope="col" className="px-4 py-2.5">Afirmativa</th>
                      <th scope="col" className="px-4 py-2.5">Variável Associada</th>
                      <th scope="col" className="px-4 py-2.5 text-right">p ajustado</th>
                      <th scope="col" className="px-4 py-2.5 text-right">V de Cramér</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assocAusencias.map((a, i) => (
                      <tr key={i} className="border-b border-gray-100">
                        <td className="px-4 py-2 text-gray-600">{a.dimensao}</td>
                        <td className="px-4 py-2 font-medium text-gray-800">{a.item}</td>
                        <td className="px-4 py-2 text-gray-700">{a.variavel_demo}</td>
                        <td className="px-4 py-2 text-right text-gray-700">
                          {formatarP(a.p_bh ?? a.p_value)}
                          {a.aviso_esperados_baixos && (
                            <span className="block text-[10px] text-gray-500">leitura cautelosa</span>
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