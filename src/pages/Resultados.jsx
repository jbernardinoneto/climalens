import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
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
  ScatterChart,
  Scatter,
  ZAxis,
  Cell,
} from 'recharts';
import {
  BarChart2,
  ArrowLeft,
  CheckCircle,
  AlertCircle,
  Award,
  Layers,
  GitBranch,
  FileSpreadsheet,
  ShieldAlert,
} from 'lucide-react';

const CORES_CATEGORIAS = [
  '#08273D',
  '#D62828',
  '#F4A261',
  '#4361EE',
  '#E76F51',
  '#52B788',
  '#9B2226',
  '#2EC4B6',
  '#7209B7',
  '#E9C46A',
  '#168AAD',
  '#6C757D',
];

// v3.1.2: nomes dos critérios de concordância enviados pelo worker
const ROTULOS_CRITERIO_CONCORDANCIA = {
  relativa_permutacao: 'Relativa por permutação',
  awg_ou_adm: 'awg ou ADM',
  awg_apenas: 'Somente awg',
  awg_ou_rwg: 'awg ou rwg(j)',
};

// v3.1.2: folha marcada como grupo de referência (maioria da amostra)
const ehGrupoReferencia = (grp) => Boolean(grp?.checklist_homologacao?.grupo_referencia_maioria);

// v3.1.2: leitura curta das tipologias novas
const explicarTipologia = (tipologia, pctMaxFolha) => {
  const texto = String(tipologia || '');
  const inter = texto.endsWith('Interseccional')
    ? ' A regra combina duas ou mais variáveis demográficas.'
    : '';
  if (texto.startsWith('Grupo de Referência')) {
    return `Folha com mais de ${pctMaxFolha}% da amostra. Não é uma rejeição: é o grupo de referência da comparação e, por isso, não é homologada como clima de grupo.`;
  }
  if (texto.startsWith('Clima de Grupo Estrutural')) {
    return `Passou nas travas e está sobrerrepresentada em um cluster de nível (p BH < alfa e z ≥ 1,96).${inter}`;
  }
  if (texto.startsWith('Clima de Grupo Demográfico Homogêneo')) {
    return `Passou nas travas, sem sobrerrepresentação em cluster de nível.${inter}`;
  }
  return null;
};

/**
 * v3.1.2: concordância relativa por permutação (awg do grupo × awg de grupos sorteados
 * com o mesmo n). Não mostra nada em resultados sem esse teste (critérios alternativos).
 */
function ResumoConcordanciaRelativa({ concordancia, variante = 'chips' }) {
  const rel = concordancia?.concordancia_relativa;
  if (!rel) return null;

  if (!rel.aplicavel) {
    return variante === 'chips' ? (
      <span className="px-2.5 py-1 rounded-lg bg-gray-50 border border-gray-200 text-gray-600 font-medium">
        Concordância relativa: não aplicável
      </span>
    ) : (
      <div>Concordância relativa: não aplicável</div>
    );
  }

  const ok = Boolean(rel.concordancia_relativa_ok);
  if (variante === 'chips') {
    return (
      <>
        <span className="px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-medium">
          awg referência: {rel.awg_referencia_media ?? '—'} (p95 {rel.awg_referencia_p95 ?? '—'})
        </span>
        <span
          className={`px-2.5 py-1 rounded-lg font-medium border ${
            ok
              ? 'bg-sky-100 border-sky-300 text-sky-900'
              : 'bg-gray-100 border-gray-400 border-dashed text-gray-700'
          }`}
        >
          p conc. relativa: {rel.p_valor ?? '—'} ({rel.n_sorteios ?? '—'} sorteios)
        </span>
      </>
    );
  }

  return (
    <div>
      awg grupo × referência: {rel.awg_grupo ?? '—'} × {rel.awg_referencia_media ?? '—'} • p ={' '}
      <span className={ok ? 'font-semibold text-sky-900' : ''}>{rel.p_valor ?? '—'}</span>
    </div>
  );
}

/**
 * v3.1.2: p da concordância relativa em cada dimensão (lista recolhível).
 */
function PConcordanciaPorDimensao({ concordancia }) {
  const porDim = concordancia?.por_dimensao || {};
  const linhas = Object.entries(porDim).filter(
    ([, info]) => info?.p_concordancia_relativa !== undefined
  );
  if (linhas.length === 0) return null;
  return (
    <details className="text-[11px] text-gray-600">
      <summary className="cursor-pointer font-semibold text-gray-700">
        p da concordância relativa por dimensão
      </summary>
      <ul className="mt-1 space-y-0.5">
        {linhas.map(([dim, info]) => (
          <li key={dim} className="flex justify-between gap-2">
            <span>{dim}</span>
            <span className={info.homogeneo ? 'font-semibold text-sky-900' : ''}>
              {info.p_concordancia_relativa ?? '—'}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * v3.1.2: associação da folha com os clusters de nível (tabela 2 × k, BH entre folhas,
 * resíduo ajustado de Haberman). z vazio = célula abaixo do mínimo LGPD.
 */
function AssociacaoClustersNivel({ assoc }) {
  if (!assoc) {
    return (
      <p className="text-xs text-gray-500">
        Associação com os clusters de nível não calculada (a árvore não dividiu ou há um só
        cluster).
      </p>
    );
  }
  return (
    <div className="flex flex-wrap gap-2 text-xs">
      <span
        className={`px-2.5 py-1 rounded-lg font-medium border ${
          assoc.sobrerrepresentada
            ? 'bg-sky-100 border-sky-300 text-sky-900'
            : 'bg-gray-100 border-gray-400 border-dashed text-gray-700'
        }`}
      >
        Cluster sobrerrepresentado: {assoc.cluster_sobrerrepresentado ?? 'nenhum'}
      </span>
      <span className="px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-medium">
        z máx.: {assoc.z_haberman_max ?? 'suprimido (LGPD)'} ({assoc.faixa_z})
      </span>
      <span className="px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-medium">
        p = {assoc.p_value} • p BH = {assoc.p_bh}
      </span>
      <span className="px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-medium">
        V de Cramér: {assoc.v_cramer}
      </span>
    </div>
  );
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
          <span>Folha {no.id_folha}</span>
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
            {no.id_no}: Divisão por {no.variavel_divisao}
          </span>
          <span className="text-gray-500">
            n = {no.n} • p (Šidák) = {no.p_ajustado_sidak ?? no.p_bonferroni}
          </span>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-2 text-gray-600">
          <span className="bg-sky-100 text-sky-900 px-2 py-0.5 rounded">
            Esq: [{(no.categorias_esquerda || []).join(', ')}]
          </span>
          <span className="bg-gray-200 text-gray-800 px-2 py-0.5 rounded">
            Dir: [{(no.categorias_direita || []).join(', ')}]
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

export default function Resultados() {
  const { t } = useTranslation();
  const datasets = useLiveQuery(() => db.datasets.toArray());

  const [datasetAtivo, setDatasetAtivo] = useState(null);
  const [abaAtiva, setAbaAtiva] = useState('homologados'); // 'homologados' | 'geral' | 'supervisionada' | 'clusters' | 'auditoria'
  const [grupoSelecionadoId, setGrupoSelecionadoId] = useState(null);
  const [mostrarRejeitados, setMostrarRejeitados] = useState(false);
  const [variavelDemoSelecionada, setVariavelDemoSelecionada] = useState('');
  const [metricaDemoGrafico, setMetricaDemoGrafico] = useState('medianas'); // 'medianas' | 'medias'
  const [tipoClusterAba, setTipoClusterAba] = useState('nivel'); // 'nivel' | 'formato_centrado'

  const repositoriosProcessados = useMemo(
    () => (datasets || []).filter((d) => Boolean(d.estadoProcessamento?.resultadosGerais)),
    [datasets]
  );

  const resultados = datasetAtivo?.estadoProcessamento?.resultadosGerais || null;
  const escala = resultados?.meta?.escala || { min: 1, max: 6 };
  const dimensoesNomes = useMemo(
    () => Object.keys(resultados?.clima_geral?.dimensoes || {}),
    [resultados]
  );
  const variaveisDemoNomes = useMemo(
    () => Object.keys(resultados?.demografia || {}),
    [resultados]
  );

  const climasHomologados = useMemo(
    () => resultados?.triangulacao_homologacao?.climas_de_grupo_homologados || [],
    [resultados]
  );
  const candidatosRejeitados = useMemo(
    () => resultados?.triangulacao_homologacao?.grupos_candidatos_rejeitados || [],
    [resultados]
  );

  useEffect(() => {
    if (resultados) {
      if (climasHomologados.length > 0) {
        setGrupoSelecionadoId((prev) =>
          climasHomologados.some((g) => g.id_grupo === prev)
            ? prev
            : climasHomologados[0].id_grupo
        );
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
  }, [resultados, climasHomologados, variaveisDemoNomes]);

  const grupoSelecionado = useMemo(
    () =>
      climasHomologados.find((g) => g.id_grupo === grupoSelecionadoId) ||
      climasHomologados[0] ||
      null,
    [climasHomologados, grupoSelecionadoId]
  );

  // Dados para gráfico de radar do grupo homologado selecionado vs. instituição
  const dadosRadarGrupo = useMemo(() => {
    if (!grupoSelecionado || !resultados?.clima_geral?.dimensoes) return [];
    const dimsGeral = resultados.clima_geral.dimensoes;
    const dimsGrupo = grupoSelecionado.perfil?.dimensoes || {};

    return dimensoesNomes.map((dim) => ({
      dimensao: dim.length > 18 ? `${dim.slice(0, 18)}…` : dim,
      dimensaoCompleta: dim,
      Grupo: dimsGrupo[dim]?.media_bruta ?? 0,
      Instituicao: dimsGeral[dim]?.media ?? 0,
    }));
  }, [grupoSelecionado, resultados, dimensoesNomes]);

  // Dados para gráfico de barras do clima geral
  const dadosBarrasGeral = useMemo(() => {
    const dimsGeral = resultados?.clima_geral?.dimensoes || {};
    return dimensoesNomes.map((dim) => ({
      dimensao: dim.length > 16 ? `${dim.slice(0, 16)}…` : dim,
      dimensaoCompleta: dim,
      Mediana: dimsGeral[dim]?.mediana ?? 0,
      Media: dimsGeral[dim]?.media ?? 0,
    }));
  }, [resultados, dimensoesNomes]);

  // Dados de pós-teste da variável demográfica selecionada (Via 4A)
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
        linha[cat] = mapaValores[cat] ?? 0;
      });
      return linha;
    });
  }, [variavelDemoSelecionada, resultados, dimensoesNomes, categoriasDemoAtuais, metricaDemoGrafico]);

  // Dados para gráfico de dispersão da ACM (Via 4B)
  const dadosAcmPorSerie = useMemo(() => {
    const pontos = resultados?.via_nao_supervisionada_4b?.nivel?.mapa_acm?.pontos || [];
    const agrupado = new Map();
    pontos.forEach((pt, idx) => {
      const chave = pt.tipo === 'cluster' ? 'Clusters de Percepção' : pt.variavel;
      if (!agrupado.has(chave)) {
        agrupado.set(chave, {
          nomeSerie: chave,
          cor: CORES_CATEGORIAS[agrupado.size % CORES_CATEGORIAS.length],
          pontos: [],
        });
      }
      agrupado.get(chave).pontos.push({
        ...pt,
        z: pt.tipo === 'cluster' ? 190 : 95,
        ordem: idx,
      });
    });
    return Array.from(agrupado.values());
  }, [resultados]);

  // VISÃO 1: Seleção de Repositório Processado
  if (!datasetAtivo) {
    return (
      <div className="space-y-8">
        <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
          <BarChart2 className="text-sky-800" aria-hidden="true" />
          <span>{t('menu.results', { defaultValue: 'Resultados' })}</span>
        </h1>

        <p className="text-gray-600">
          Selecione um repositório já processado para inspecionar os climas de grupo homologados, a
          árvore condicional, os clusters de percepção e a auditoria psicométrica.
        </p>

        <div aria-live="polite">
          {!datasets ? (
            <p className="text-gray-500">Carregando repositórios...</p>
          ) : repositoriosProcessados.length === 0 ? (
            <div className="text-center py-10 bg-white border border-gray-200 rounded-xl border-dashed">
              <FileSpreadsheet className="mx-auto h-12 w-12 text-gray-400 mb-3" aria-hidden="true" />
              <p className="text-gray-500">Nenhum repositório com análise concluída.</p>
              <p className="text-sm text-gray-400 mt-1">
                Execute o processamento estatístico na etapa anterior para gerar os resultados.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {repositoriosProcessados.map((dataset) => {
                const res = dataset.estadoProcessamento.resultadosGerais;
                const totalHomologados =
                  res?.triangulacao_homologacao?.total_climas_homologados ?? 0;

                return (
                  <div
                    key={dataset.id}
                    className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm hover:shadow-md hover:border-sky-400 transition-all flex flex-col justify-between"
                  >
                    <div>
                      <h2 className="font-bold text-gray-800 text-lg truncate" title={dataset.nome}>
                        {dataset.nome}
                      </h2>
                      <p className="text-xs text-gray-500 mt-1">
                        {res?.meta?.n_valido_analise} respondentes • Escala {res?.meta?.escala?.min}–
                        {res?.meta?.escala?.max}
                      </p>
                      <div className="mt-3">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-sky-100 text-sky-800 border border-sky-400">
                          <CheckCircle size={13} className="shrink-0 text-sky-800" aria-hidden="true" />
                          <span>{totalHomologados} clima(s) homologado(s)</span>
                        </span>
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-gray-100">
                      <button
                        type="button"
                        onClick={() => setDatasetAtivo(dataset)}
                        className="inline-flex items-center text-sky-800 hover:text-sky-950 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-sky-400 rounded"
                      >
                        <span>Visualizar resultados</span>
                        <ArrowLeft size={16} className="ml-1 rotate-180" aria-hidden="true" />
                      </button>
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

  const blocoClusterAtual =
    resultados?.via_nao_supervisionada_4b?.[tipoClusterAba] ||
    resultados?.via_nao_supervisionada_4b?.nivel;
  const hopkinsInfo = resultados?.clima_geral?.indice_global?.hopkins || {};
  const florestaInfo = resultados?.via_supervisionada_4a?.floresta || {};
  const interacoes2a = resultados?.via_supervisionada_4a?.permanova_interacoes_2a_ordem || [];
  const alertasDif = resultados?.auditoria_qualidade?.alertas_dif || [];
  const assocAusencias = resultados?.auditoria_qualidade?.ausencias_associadas_demografia || [];
  // v3.1.2: grupo de referência e critério da concordância institucional
  const pctMaxFolha = Math.round(
    (datasetAtivo?.estadoProcessamento?.opcoesCalculo?.max_prop_folha_clima ?? 0.5) * 100
  );
  const nGruposReferencia = candidatosRejeitados.filter(ehGrupoReferencia).length;
  const criterioInstitucional =
    resultados?.clima_geral?.indice_global?.concordancia_institucional?.criterio;

  // VISÃO 2: Painel de Resultados
  return (
    <div className="space-y-6 pb-12">
      {/* Cabeçalho */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200 pb-4">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => setDatasetAtivo(null)}
            aria-label="Voltar para lista de repositórios"
            className="p-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
          >
            <ArrowLeft size={20} aria-hidden="true" />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-gray-800">{datasetAtivo.nome}</h1>
            <p className="text-xs text-gray-500 mt-0.5">
              N válido: {resultados?.meta?.n_valido_analise} • Escala {escala.min} a {escala.max} •
              ARI entre vias: {resultados?.triangulacao_homologacao?.ari_arvore_vs_clusters_nivel} •
              NMI: {resultados?.triangulacao_homologacao?.nmi_arvore_vs_clusters_nivel}
            </p>
          </div>
        </div>

        {/* Navegação por abas */}
        <div
          role="tablist"
          aria-label="Seções de resultados estatísticos"
          className="flex flex-wrap gap-2"
        >
          {[
            { id: 'homologados', label: 'Climas Homologados', icon: Award },
            { id: 'geral', label: 'Clima Geral e Psicometria', icon: BarChart2 },
            { id: 'supervisionada', label: 'Via 4A: Árvore e Demografia', icon: GitBranch },
            { id: 'clusters', label: 'Via 4B: Clusters e ACM', icon: Layers },
            { id: 'auditoria', label: 'Auditoria e DIF', icon: ShieldAlert },
          ].map(({ id, label, icon: Icone }) => {
            const ativa = abaAtiva === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={ativa}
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
          ABA 1: CLIMAS DE GRUPO HOMOLOGADOS (ETAPA 5)
      ===================================================================== */}
      {abaAtiva === 'homologados' && (
        <div className="space-y-6">
          {climasHomologados.length === 0 ? (
            <div className="bg-white p-8 rounded-xl border border-gray-200 shadow-sm text-center space-y-2">
              <AlertCircle size={32} className="mx-auto text-sky-800" aria-hidden="true" />
              <h2 className="text-lg font-bold text-gray-800">
                Nenhum subgrupo atingiu cumulativamente todas as travas de homologação
              </h2>
              <p className="text-sm text-gray-600 max-w-2xl mx-auto">
                Isso indica convergência institucional ou que os candidatos não reuniram
                simultaneamente concordância interna, estrutura de grupos/separação moderada,
                estabilidade por reamostragem e efetivo mínimo LGPD (n ≥{' '}
                {resultados?.triangulacao_homologacao?.criterios_aplicados?.n_min_lgpd || 10}).
              </p>
              {nGruposReferencia > 0 && (
                <p className="text-xs text-gray-500 max-w-2xl mx-auto">
                  A folha com mais de {pctMaxFolha}% da amostra é o grupo de referência e aparece
                  na auditoria abaixo, sem ser uma rejeição.
                </p>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Lista de grupos aprovados */}
              <div className="space-y-3">
                <h2 className="text-sm font-bold text-gray-700 uppercase tracking-wider">
                  Grupos Homologados ({climasHomologados.length})
                </h2>

                {climasHomologados.map((grp, idx) => {
                  const selecionado = grupoSelecionado?.id_grupo === grp.id_grupo;
                  const corIndicador = CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length];
                  const jaccardVal = grp.jaccard_reamostragem ?? grp.jaccard_bootstrap;

                  return (
                    <button
                      key={grp.id_grupo}
                      type="button"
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
                          'Agrupamento transversal'}
                      </p>

                      <div className="mt-2.5 pt-2 border-t border-gray-200/70 flex items-center justify-between text-[11px] text-gray-600">
                        <span>
                          awg: {grp.concordancia?.awg_medio ?? '—'}
                          {grp.concordancia?.concordancia_relativa?.p_valor != null &&
                            ` (p ${grp.concordancia.concordancia_relativa.p_valor})`}
                        </span>
                        <span>
                          |δ|: {grp.perfil?.delta_cliff_vs_cluster_mais_proximo ?? grp.perfil?.max_abs_delta_cliff ?? '—'}
                        </span>
                        <span>Jaccard: {jaccardVal ?? '—'}</span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Detalhes e Radar do grupo selecionado */}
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
                          `Cluster ${grupoSelecionado.codigo_curto} (n = ${grupoSelecionado.n})`}
                      </p>
                      {explicarTipologia(grupoSelecionado.tipologia_diagnostica, pctMaxFolha) && (
                        <p className="text-xs text-gray-500 mt-1">
                          {explicarTipologia(grupoSelecionado.tipologia_diagnostica, pctMaxFolha)}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2 text-xs">
                      <span className="px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-medium">
                        awg: {grupoSelecionado.concordancia?.awg_medio ?? '—'}
                      </span>
                      <ResumoConcordanciaRelativa concordancia={grupoSelecionado.concordancia} />
                      <span className="px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-medium">
                        ADM: {grupoSelecionado.concordancia?.adm_medio ?? '—'}
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-medium">
                        Jaccard:{' '}
                        {grupoSelecionado.jaccard_reamostragem ??
                          grupoSelecionado.jaccard_bootstrap}
                      </span>
                    </div>
                  </div>

                  {/* v3.1.2: associação da folha com os clusters de nível */}
                  {grupoSelecionado.associacao_clusters_nivel !== undefined && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                        Associação com os Clusters de Nível
                      </h3>
                      <AssociacaoClustersNivel assoc={grupoSelecionado.associacao_clusters_nivel} />
                    </div>
                  )}

                  {/* Gráfico de Radar (Grupo vs. Instituição) */}
                  <div className="h-72 w-full">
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
                          name={grupoSelecionado.id_grupo}
                          dataKey="Grupo"
                          stroke={CORES_CATEGORIAS[1]}
                          fill={CORES_CATEGORIAS[1]}
                          fillOpacity={0.28}
                        />
                        <Radar
                          name="Média Institucional"
                          dataKey="Instituicao"
                          stroke={CORES_CATEGORIAS[0]}
                          fill={CORES_CATEGORIAS[0]}
                          fillOpacity={0.18}
                        />
                        <Legend wrapperStyle={{ fontSize: '12px' }} />
                        <Tooltip />
                      </RadarChart>
                    </ResponsiveContainer>
                  </div>

                  {/* Tabela por dimensão com Delta de Cliff e IC 95% */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                        <tr>
                          <th className="px-3 py-2">Dimensão</th>
                          <th className="px-3 py-2 text-right">Média</th>
                          <th className="px-3 py-2 text-right">Mediana</th>
                          <th className="px-3 py-2 text-right">% Favorável</th>
                          <th className="px-3 py-2 text-right">Delta de Cliff</th>
                          <th className="px-3 py-2 text-right">IC 95%</th>
                          <th className="px-3 py-2 text-right">p Conc. Relativa</th>
                        </tr>
                      </thead>
                      <tbody>
                        {dimensoesNomes.map((dim) => {
                          const pDim = grupoSelecionado.perfil?.dimensoes?.[dim];
                          if (!pDim) return null;
                          return (
                            <tr key={dim} className="border-b border-gray-100">
                              <td className="px-3 py-2 font-medium text-gray-800">{dim}</td>
                              <td className="px-3 py-2 text-right text-gray-700">
                                {pDim.media_bruta?.toFixed(2)}
                              </td>
                              <td className="px-3 py-2 text-right text-gray-700">
                                {pDim.mediana_bruta?.toFixed(2)}
                              </td>
                              <td className="px-3 py-2 text-right text-gray-700">
                                {pDim.percentual_favoravel?.toFixed(1)}%
                              </td>
                              <td className="px-3 py-2 text-right font-semibold text-sky-900">
                                {pDim.delta_cliff_vs_resto > 0 ? '+' : ''}
                                {pDim.delta_cliff_vs_resto?.toFixed(3)}
                              </td>
                              <td className="px-3 py-2 text-right text-gray-500">
                                [{pDim.ic95_delta_cliff?.[0]}, {pDim.ic95_delta_cliff?.[1]}]
                              </td>
                              <td className="px-3 py-2 text-right text-gray-700">
                                {grupoSelecionado.concordancia?.por_dimensao?.[dim]
                                  ?.p_concordancia_relativa ?? '—'}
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

          {/* Bloco expansível: Grupos Candidatos Não Homologados (transparência metodológica) */}
          {candidatosRejeitados.length > 0 && (
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
              <button
                type="button"
                onClick={() => setMostrarRejeitados((prev) => !prev)}
                className="w-full px-5 py-3.5 bg-gray-50 hover:bg-gray-100 flex items-center justify-between text-xs font-bold text-gray-700 uppercase tracking-wider"
              >
                <span>
                  Grupos Candidatos Não Homologados ({candidatosRejeitados.length}
                  {nGruposReferencia > 0 && `, dos quais ${nGruposReferencia} de referência`}) —
                  Auditoria das Travas
                </span>
                <span className="text-sky-800">{mostrarRejeitados ? 'Ocultar' : 'Inspecionar'}</span>
              </button>

              {mostrarRejeitados && (
                <div className="overflow-x-auto border-t border-gray-200">
                  {nGruposReferencia > 0 && (
                    <p className="px-5 py-2.5 text-xs text-sky-900 bg-sky-50 border-b border-sky-200">
                      O grupo de referência reúne mais de {pctMaxFolha}% da amostra. Ele não foi
                      rejeitado: é o termo de comparação dos demais grupos e, por isso, não é
                      homologado como clima de grupo.
                    </p>
                  )}
                  <table className="w-full text-xs text-left">
                    <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                      <tr>
                        <th className="px-4 py-2.5">Grupo</th>
                        <th className="px-4 py-2.5">Diagnóstico</th>
                        <th className="px-3 py-2.5 text-center">n</th>
                        <th className="px-3 py-2.5 text-center">Concordância</th>
                        <th className="px-3 py-2.5 text-center">Cluster de Nível</th>
                        <th className="px-3 py-2.5 text-center">Efeito / Estrutura</th>
                        <th className="px-3 py-2.5 text-center">Estabilidade</th>
                        <th className="px-3 py-2.5 text-center">LGPD</th>
                      </tr>
                    </thead>
                    <tbody>
                      {candidatosRejeitados.map((rej) => {
                        const chk = rej.checklist_homologacao || {};
                        const selo = (ok) => (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                              ok
                                ? 'bg-sky-100 text-sky-900'
                                : 'bg-gray-200 text-gray-700 border border-gray-400 border-dashed'
                            }`}
                          >
                            {ok ? 'OK' : 'Falhou'}
                          </span>
                        );
                        const referencia = ehGrupoReferencia(rej);
                        const pRel = rej.concordancia?.concordancia_relativa?.p_valor;
                        const assoc = rej.associacao_clusters_nivel;
                        return (
                          <tr
                            key={rej.id_grupo}
                            className={`border-b border-gray-100 ${referencia ? 'bg-sky-50/50' : ''}`}
                          >
                            <td className="px-4 py-2.5 font-semibold text-gray-800">
                              {rej.id_grupo}
                            </td>
                            <td className="px-4 py-2.5 text-gray-600">
                              {rej.tipologia_diagnostica}
                              {referencia && (
                                <div className="mt-1 space-y-0.5">
                                  <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-100 text-sky-900 border border-sky-300">
                                    Referência — não é rejeição
                                  </span>
                                  <p className="text-[11px] text-gray-500">
                                    Nas demais travas:{' '}
                                    {chk.aprovado_todas_travas_antes_regra_referencia
                                      ? 'passaria'
                                      : 'não passaria'}
                                  </p>
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-center">{rej.n}</td>
                            <td className="px-3 py-2.5 text-center">
                              {selo(chk.concordancia_interna_ok)}
                              {pRel != null && (
                                <div className="text-[11px] text-gray-500 mt-0.5">p = {pRel}</div>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-center text-gray-600">
                              {assoc
                                ? `${assoc.cluster_sobrerrepresentado ?? 'nenhum'} (${assoc.faixa_z}; p BH ${assoc.p_bh})`
                                : '—'}
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              {selo(chk.tamanho_efeito_moderado_ok)}
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              {selo(
                                chk.estabilidade_reamostragem_ok ?? chk.estabilidade_bootstrap_ok
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              {selo(chk.anonimato_lgpd_ok)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          ABA 2: CLIMA GERAL E PSICOMETRIA POR DIMENSÃO
      ===================================================================== */}
      {abaAtiva === 'geral' && (
        <div className="space-y-6">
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
                Hopkins Calibrado (Nuvem Única)
              </p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                {hopkinsInfo.H ?? '—'}
              </p>
              <p className="text-[11px] text-gray-500 mt-0.5">
                Nulo: {hopkinsInfo.H_nulo_medio ?? '—'} • p = {hopkinsInfo.p_valor ?? '—'}
              </p>
            </div>

            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
              <p className="text-xs text-gray-500 font-semibold uppercase">
                Concordância Geral (awg / ADM)
              </p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                {resultados?.clima_geral?.indice_global?.concordancia_institucional?.awg_medio ??
                  '—'}
              </p>
              <p className="text-[11px] text-gray-500 mt-0.5">
                ADM médio:{' '}
                {resultados?.clima_geral?.indice_global?.concordancia_institucional?.adm_medio ??
                  '—'}
              </p>
              {criterioInstitucional && (
                <p className="text-[11px] text-gray-500 mt-0.5">
                  Critério:{' '}
                  {ROTULOS_CRITERIO_CONCORDANCIA[criterioInstitucional] || criterioInstitucional}
                  {criterioInstitucional === 'awg_apenas' &&
                    ' (amostra inteira: só descritivo, sem teste relativo)'}
                </p>
              )}
            </div>
          </div>

          <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
            <h2 className="text-base font-bold text-gray-800 mb-4">
              Mediana e Média por Dimensão do Clima
            </h2>
            <div className="h-80 w-full">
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
                  <Bar dataKey="Media" fill={CORES_CATEGORIAS[3]} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                <tr>
                  <th className="px-4 py-3">Dimensão</th>
                  <th className="px-3 py-3 text-right">Mediana</th>
                  <th className="px-3 py-3 text-right">Média</th>
                  <th className="px-3 py-3 text-right">% Fav.</th>
                  <th className="px-3 py-3 text-right">Ômega (ω)</th>
                  <th className="px-3 py-3 text-right">Alfa Ord.</th>
                  <th className="px-3 py-3 text-right">H Mokken</th>
                  <th className="px-3 py-3 text-right">SRMR</th>
                  <th className="px-4 py-3 text-right">awg / ADM</th>
                </tr>
              </thead>
              <tbody>
                {dimensoesNomes.map((dim) => {
                  const d = resultados?.clima_geral?.dimensoes?.[dim] || {};
                  const ps = d.psicometria || {};
                  return (
                    <tr key={dim} className="border-b border-gray-100">
                      <td className="px-4 py-2.5 font-medium text-gray-800">{dim}</td>
                      <td className="px-3 py-2.5 text-right">{d.mediana ?? '—'}</td>
                      <td className="px-3 py-2.5 text-right">{d.media ?? '—'}</td>
                      <td className="px-3 py-2.5 text-right">{d.percentual_favoravel ?? '—'}%</td>
                      <td className="px-3 py-2.5 text-right font-semibold text-sky-900">
                        {ps.omega_ordinal ?? '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right">{ps.alfa_ordinal ?? '—'}</td>
                      <td className="px-3 py-2.5 text-right">{ps.h_mokken ?? '—'}</td>
                      <td className="px-3 py-2.5 text-right">
                        {ps.modelo_saturado_3_itens ? '3 itens' : ps.srmr ?? '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {d.concordancia_global?.awg ?? '—'} / {d.concordancia_global?.adm ?? '—'}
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
          ABA 3: VIA 4A — ÁRVORE CONDICIONAL, PERMANOVA E FLORESTA CV
      ===================================================================== */}
      {abaAtiva === 'supervisionada' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* PERMANOVA (Marginal + Tipo III + PERMDISP) e Árvore */}
            <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm space-y-4">
              <div>
                <h2 className="text-sm font-bold text-gray-800 uppercase tracking-wider">
                  Impacto Multivariado (PERMANOVA)
                </h2>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  R² CV Floresta: <strong>{florestaInfo.r2_validacao_cruzada ?? '—'}</strong> (
                  {florestaInfo.interpretavel
                    ? 'ranking interpretável'
                    : 'baixo poder preditivo fora da amostra'}
                  )
                </p>
              </div>

              <div className="space-y-2.5">
                {variaveisDemoNomes.map((varDemo, idx) => {
                  const infoD = resultados.demografia[varDemo] || {};
                  const perm = infoD.permanova || {};
                  const ajust = perm.ajustado_pelas_demais || {};
                  const dispHet = Boolean(perm.dispersao?.dispersao_heterogenea);
                  const ativa = variavelDemoSelecionada === varDemo;

                  return (
                    <button
                      key={varDemo}
                      type="button"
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
                          R² = {perm.R2 ?? 0}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-gray-500">
                        <span>p (Holm) = {perm.p_holm ?? perm.p_value ?? 1}</span>
                        <span>
                          Tipo III: R²={ajust.R2 ?? 0} (p={ajust.p_holm ?? ajust.p_value ?? 1})
                        </span>
                      </div>

                      {dispHet && (
                        <p className="mt-1 text-[11px] text-sky-900 bg-sky-100/80 px-2 py-0.5 rounded inline-block">
                          PERMDISP p={perm.dispersao?.p_value}: dispersão heterogênea
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="pt-3 border-t border-gray-200 space-y-2">
                <h3 className="text-xs font-bold text-gray-700 uppercase">
                  Árvore de Inferência Condicional (CTree)
                </h3>
                <NoEstruturaArvore no={resultados?.via_supervisionada_4a?.arvore_estrutura} />
              </div>
            </div>

            {/* Gráfico comparativo da variável demográfica + Interações de 2ª ordem */}
            <div className="lg:col-span-2 space-y-6">
              <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-gray-800">
                      Perfil por Categoria: {variavelDemoSelecionada || '—'}
                    </h2>
                    <p className="text-xs text-gray-500">
                      Apenas categorias com efetivo ≥ limite LGPD
                    </p>
                  </div>

                  <div
                    role="radiogroup"
                    aria-label="Métrica do gráfico demográfico"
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

                <div className="h-80 w-full">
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

              {interacoes2a.length > 0 && (
                <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
                  <div className="px-5 py-3 bg-gray-50 border-b border-gray-200">
                    <h3 className="text-xs font-bold text-gray-800 uppercase">
                      Interações de 2ª Ordem (Acréscimo sobre o Modelo Aditivo A + B)
                    </h3>
                  </div>
                  <table className="w-full text-xs text-left">
                    <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                      <tr>
                        <th className="px-4 py-2.5">Par de Variáveis</th>
                        <th className="px-4 py-2.5 text-right">ΔR²</th>
                        <th className="px-4 py-2.5 text-right">F-pseudo</th>
                        <th className="px-4 py-2.5 text-right">p (Holm)</th>
                        <th className="px-4 py-2.5 text-center">Significativa</th>
                      </tr>
                    </thead>
                    <tbody>
                      {interacoes2a.slice(0, 8).map((it, i) => (
                        <tr key={i} className="border-b border-gray-100">
                          <td className="px-4 py-2 font-medium text-gray-800">
                            {(it.par_variaveis || []).join(' × ')}
                          </td>
                          <td className="px-4 py-2 text-right">{it.R2}</td>
                          <td className="px-4 py-2 text-right">{it.F}</td>
                          <td className="px-4 py-2 text-right">{it.p_holm ?? it.p_value}</td>
                          <td className="px-4 py-2 text-center">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                                it.significativo
                                  ? 'bg-sky-100 text-sky-900'
                                  : 'bg-gray-100 text-gray-600'
                              }`}
                            >
                              {it.significativo ? 'Sim' : 'Não'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          ABA 4: VIA 4B — CLUSTERS PAM (NÍVEL / FORMATO) E MAPA ACM
      ===================================================================== */}
      {abaAtiva === 'clusters' && blocoClusterAtual && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
            <div
              role="radiogroup"
              aria-label="Tipo de clusterização"
              className="inline-flex p-1 bg-gray-100 rounded-lg border border-gray-200"
            >
              <button
                type="button"
                role="radio"
                aria-checked={tipoClusterAba === 'nivel'}
                onClick={() => setTipoClusterAba('nivel')}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold ${
                  tipoClusterAba === 'nivel'
                    ? 'bg-sky-800 text-white'
                    : 'text-gray-700 hover:bg-white'
                }`}
              >
                Clusters de Nível (k = {resultados?.via_nao_supervisionada_4b?.nivel?.k_otimo})
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={tipoClusterAba === 'formato_centrado'}
                onClick={() => setTipoClusterAba('formato_centrado')}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold ${
                  tipoClusterAba === 'formato_centrado'
                    ? 'bg-sky-800 text-white'
                    : 'text-gray-700 hover:bg-white'
                }`}
              >
                Clusters de Formato Centrado (k ={' '}
                {resultados?.via_nao_supervisionada_4b?.formato_centrado?.k_otimo})
              </button>
            </div>

            <div className="text-xs text-gray-600 flex flex-wrap items-center gap-3">
              <span>
                <strong>Silhueta:</strong> {blocoClusterAtual.silhueta_media}
              </span>
              <span>
                <strong>Gap 1-EP:</strong> k = {blocoClusterAtual.k_sugerido_gap_1se ?? '—'}
              </span>
              <span>
                <strong>ARI vs. GMM:</strong>{' '}
                {blocoClusterAtual.ari_vs_mistura_gaussiana_pcoa ?? '—'}
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-full font-semibold border ${
                  blocoClusterAtual.teste_existencia_grupos?.grupos_detectados
                    ? 'bg-sky-100 text-sky-900 border-sky-300'
                    : 'bg-gray-100 text-gray-700 border-gray-300 border-dashed'
                }`}
              >
                Teste Nulo: p = {blocoClusterAtual.teste_existencia_grupos?.p_valor ?? '—'} (
                {blocoClusterAtual.teste_existencia_grupos?.grupos_detectados
                  ? 'Estrutura sig.'
                  : 'Nuvem única'}
                )
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {(blocoClusterAtual.clusters || []).map((cl, idx) => (
              <div
                key={cl.id_grupo}
                className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 font-bold text-gray-800">
                    <span
                      className="w-3 h-3 rounded-full"
                      style={{
                        backgroundColor: CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length],
                      }}
                      aria-hidden="true"
                    />
                    <span>{cl.codigo_curto}</span>
                  </span>
                  <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-sky-100 text-sky-800">
                    n = {cl.n} ({cl.percentual_amostra}%)
                  </span>
                </div>

                <p className="text-xs font-semibold text-sky-900">{cl.tipologia_diagnostica}</p>

                <div className="text-xs text-gray-600 space-y-1">
                  <div>
                    awg / ADM: {cl.concordancia?.awg_medio ?? '—'} /{' '}
                    {cl.concordancia?.adm_medio ?? '—'}
                  </div>
                  <ResumoConcordanciaRelativa concordancia={cl.concordancia} variante="linha" />
                  <div>
                    Jaccard bootstrap: {cl.jaccard_reamostragem ?? cl.jaccard_bootstrap}
                  </div>
                  <div>
                    Separação cluster vizinho (|δ|):{' '}
                    {cl.perfil?.delta_cliff_vs_cluster_mais_proximo ?? '—'}
                  </div>
                </div>

                <PConcordanciaPorDimensao concordancia={cl.concordancia} />

                {(cl.marcadores_demograficos_super_representados || []).length > 0 && (
                  <div className="pt-2 border-t border-gray-100">
                    <p className="text-[11px] font-semibold text-gray-700 mb-1">
                      Marcadores super-representados (FDR sig.):
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {cl.marcadores_demograficos_super_representados.slice(0, 4).map((m, i) => (
                        <span
                          key={`${m.variavel}-${m.categoria}-${i}`}
                          className="text-[11px] px-2 py-0.5 rounded bg-sky-50 text-sky-900 border border-sky-200"
                        >
                          {m.categoria}{' '}
                          {m.z_haberman !== null && m.z_haberman !== undefined
                            ? `(z=${m.z_haberman})`
                            : `(${m.faixa_significancia})`}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Gráfico ACM (Análise de Correspondências Múltiplas) */}
          {dadosAcmPorSerie.length > 0 && (
            <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm space-y-3">
              <div>
                <h2 className="text-base font-bold text-gray-800">
                  Mapa de Correspondências Múltiplas (ACM — Clusters de Nível × Demografia)
                </h2>
                <p className="text-xs text-gray-500">
                  Inércia explicada: Eixo 1 ={' '}
                  {resultados?.via_nao_supervisionada_4b?.nivel?.mapa_acm?.inercia_explicada?.[0] ??
                    0}
                  % • Eixo 2 ={' '}
                  {resultados?.via_nao_supervisionada_4b?.nivel?.mapa_acm?.inercia_explicada?.[1] ??
                    0}
                  % (exibindo apenas categorias ≥ limite LGPD)
                </p>
              </div>

              <div className="h-80 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ScatterChart>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis type="number" dataKey="x" name="Eixo 1" tick={{ fontSize: 11 }} />
                    <YAxis type="number" dataKey="y" name="Eixo 2" tick={{ fontSize: 11 }} />
                    <ZAxis type="number" dataKey="z" range={[70, 220]} />
                    <Tooltip
                      cursor={{ strokeDasharray: '3 3' }}
                      formatter={(_, __, item) => [
                        `${item?.payload?.variavel}: ${item?.payload?.categoria} (n=${item?.payload?.n_categoria ?? '—'})`,
                        'Ponto ACM',
                      ]}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    {dadosAcmPorSerie.map((serie) => (
                      <Scatter
                        key={serie.nomeSerie}
                        name={serie.nomeSerie}
                        data={serie.pontos}
                        fill={serie.cor}
                      >
                        {serie.pontos.map((pt, i) => (
                          <Cell
                            key={`cell-${i}`}
                            fill={pt.tipo === 'cluster' ? CORES_CATEGORIAS[1] : serie.cor}
                          />
                        ))}
                      </Scatter>
                    ))}
                  </ScatterChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          ABA 5: AUDITORIA DE AUSÊNCIAS, VALORES FORA DA ESCALA E DIF
      ===================================================================== */}
      {abaAtiva === 'auditoria' && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
            <div className="p-4 bg-gray-50 border-b border-gray-200">
              <h2 className="font-bold text-gray-800 text-sm">
                Frequência de Respostas Desconsideradas (NA) por Afirmativa
              </h2>
            </div>
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                <tr>
                  <th className="px-4 py-3">Afirmativa</th>
                  <th className="px-3 py-3">Dimensão</th>
                  <th className="px-3 py-3 text-right">Válidos</th>
                  <th className="px-3 py-3 text-right">% N/A</th>
                  <th className="px-3 py-3 text-right">% Não sei</th>
                  <th className="px-3 py-3 text-right">% Branco</th>
                  <th className="px-3 py-3 text-right">% Fora Escala</th>
                  <th className="px-4 py-3 text-center">No Cluster</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(resultados?.auditoria_qualidade?.itens || {}).map(
                  ([itemNome, st]) => {
                    const excluido = (resultados?.meta?.itens_excluidos_agrupamento || []).includes(
                      itemNome
                    );
                    return (
                      <tr key={itemNome} className="border-b border-gray-100">
                        <td className="px-4 py-2.5 font-medium text-gray-800 max-w-sm truncate">
                          {itemNome}
                        </td>
                        <td className="px-3 py-2.5 text-gray-600">{st.dimensao}</td>
                        <td className="px-3 py-2.5 text-right">{st.n_validos}</td>
                        <td className="px-3 py-2.5 text-right font-semibold text-sky-900">
                          {((st.taxa_nao_se_aplica || 0) * 100).toFixed(1)}%
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {((st.taxa_nao_sei || 0) * 100).toFixed(1)}%
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {((st.taxa_branco || 0) * 100).toFixed(1)}%
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {((st.taxa_fora_escala || 0) * 100).toFixed(1)}%
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                              excluido
                                ? 'bg-gray-200 text-gray-700'
                                : 'bg-sky-100 text-sky-800'
                            }`}
                          >
                            {excluido ? 'Excluído' : 'Incluído'}
                          </span>
                        </td>
                      </tr>
                    );
                  }
                )}
              </tbody>
            </table>
          </div>

          {assocAusencias.length > 0 && (
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
              <div className="p-4 bg-gray-50 border-b border-gray-200">
                <h2 className="font-bold text-gray-800 text-sm">
                  Fronteiras Funcionais — Ausências Significativamente Associadas à Demografia (FDR)
                </h2>
              </div>
              <table className="w-full text-xs text-left">
                <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                  <tr>
                    <th className="px-4 py-2.5">Afirmativa</th>
                    <th className="px-4 py-2.5">Variável Demográfica</th>
                    <th className="px-4 py-2.5 text-right">p (FDR BH)</th>
                    <th className="px-4 py-2.5 text-right">V de Cramér</th>
                  </tr>
                </thead>
                <tbody>
                  {assocAusencias.map((a, i) => (
                    <tr key={i} className="border-b border-gray-100">
                      <td className="px-4 py-2 font-medium text-gray-800">{a.item}</td>
                      <td className="px-4 py-2 text-gray-600">{a.variavel_demo}</td>
                      <td className="px-4 py-2 text-right font-semibold text-sky-900">
                        {a.p_bh ?? a.p_value}
                      </td>
                      <td className="px-4 py-2 text-right">{a.v_cramer}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {alertasDif.length > 0 && (
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
              <div className="p-4 bg-gray-50 border-b border-gray-200">
                <h2 className="font-bold text-gray-800 text-sm">
                  Triagem de Funcionamento Diferencial do Item (DIF — ΔR² ≥ 0,035 e p FDR &lt; 0,05)
                </h2>
              </div>
              <table className="w-full text-xs text-left">
                <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                  <tr>
                    <th className="px-4 py-2.5">Dimensão</th>
                    <th className="px-4 py-2.5">Afirmativa</th>
                    <th className="px-4 py-2.5">Variável</th>
                    <th className="px-4 py-2.5 text-right">ΔR²</th>
                    <th className="px-4 py-2.5 text-right">p (FDR BH)</th>
                  </tr>
                </thead>
                <tbody>
                  {alertasDif.map((d, i) => (
                    <tr key={i} className="border-b border-gray-100">
                      <td className="px-4 py-2 text-gray-600">{d.dimensao}</td>
                      <td className="px-4 py-2 font-medium text-gray-800">{d.item}</td>
                      <td className="px-4 py-2 text-gray-600">{d.variavel_demo}</td>
                      <td className="px-4 py-2 text-right font-semibold text-sky-900">
                        {d.delta_r2}
                      </td>
                      <td className="px-4 py-2 text-right">{d.p_bh ?? d.p_value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}