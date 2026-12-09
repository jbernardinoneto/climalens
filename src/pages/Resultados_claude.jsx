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

function NoEstruturaArvore({ no, profundidade = 0 }) {
  if (!no) return null;

  if (no.tipo === 'folha') {
    return (
      <div
        style={{ marginLeft: `${profundidade * 16}px` }}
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
    <div style={{ marginLeft: `${profundidade * 16}px` }} className="space-y-2">
      <div className="p-3 rounded-lg bg-gray-50 border border-gray-200 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold text-sky-900">
            {no.id_no}: Divisão por {no.variavel_divisao}
          </span>
          <span className="text-gray-500">
            n = {no.n} • p (Šidák) = {no.p_bonferroni}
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
  const [variavelDemoSelecionada, setVariavelDemoSelecionada] = useState('');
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
    () => climasHomologados.find((g) => g.id_grupo === grupoSelecionadoId) || climasHomologados[0] || null,
    [climasHomologados, grupoSelecionadoId]
  );

  // Dados para gráfico de radar do grupo homologado selecionado vs. clima geral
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

  // Dados para gráfico de barras das dimensões no clima geral
  const dadosBarrasGeral = useMemo(() => {
    const dimsGeral = resultados?.clima_geral?.dimensoes || {};
    return dimensoesNomes.map((dim) => ({
      dimensao: dim.length > 16 ? `${dim.slice(0, 16)}…` : dim,
      dimensaoCompleta: dim,
      Mediana: dimsGeral[dim]?.mediana ?? 0,
      Media: dimsGeral[dim]?.media ?? 0,
      PercentualFavoravel: dimsGeral[dim]?.percentual_favoravel ?? 0,
    }));
  }, [resultados, dimensoesNomes]);

  // Dados de pós-teste da variável demográfica selecionada na Via 4A
  const dadosBarrasDemografia = useMemo(() => {
    if (!variavelDemoSelecionada || !resultados?.demografia?.[variavelDemoSelecionada]) return [];
    const postHoc = resultados.demografia[variavelDemoSelecionada].post_hoc || {};
    const categoriasSet = new Set();

    Object.values(postHoc).forEach((st) => {
      Object.keys(st.medias || {}).forEach((cat) => categoriasSet.add(cat));
    });
    const categorias = Array.from(categoriasSet);

    return dimensoesNomes.map((dim) => {
      const linha = {
        dimensao: dim.length > 15 ? `${dim.slice(0, 15)}…` : dim,
        dimensaoCompleta: dim,
      };
      categorias.forEach((cat) => {
        linha[cat] = postHoc[dim]?.medias?.[cat] ?? 0;
      });
      return linha;
    });
  }, [variavelDemoSelecionada, resultados, dimensoesNomes]);

  const categoriasDemoAtuais = useMemo(() => {
    if (!variavelDemoSelecionada || !resultados?.demografia?.[variavelDemoSelecionada]) return [];
    const postHoc = resultados.demografia[variavelDemoSelecionada].post_hoc || {};
    const setCats = new Set();
    Object.values(postHoc).forEach((st) => {
      Object.keys(st.medias || {}).forEach((cat) => setCats.add(cat));
    });
    return Array.from(setCats);
  }, [variavelDemoSelecionada, resultados]);

  // Dados para gráfico de dispersão da ACM (Via 4B)
  const dadosAcmPorTipo = useMemo(() => {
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
        z: pt.tipo === 'cluster' ? 180 : 90,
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
          árvore demográfica e os clusters de percepção.
        </p>

        <div aria-live="polite">
          {!datasets ? (
            <p className="text-gray-500">Carregando repositórios...</p>
          ) : repositoriosProcessados.length === 0 ? (
            <div className="text-center py-10 bg-white border border-gray-200 rounded-xl border-dashed">
              <FileSpreadsheet className="mx-auto h-12 w-12 text-gray-400 mb-3" aria-hidden="true" />
              <p className="text-gray-500">Nenhum repositório com análise concluída.</p>
              <p className="text-sm text-gray-400 mt-1">
                Execute o processamento na etapa anterior para gerar os resultados.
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

  const alphaSig = resultados?.meta?.opcoes_calculo?.alpha_sig ?? 0.05;
  const floresta = resultados?.via_supervisionada_4a?.floresta || null;
  const interacoesSignificativas = (
    resultados?.via_supervisionada_4a?.permanova_interacoes_2a_ordem || []
  ).filter((it) => it.significativo);
  const postHocAtual = resultados?.demografia?.[variavelDemoSelecionada]?.post_hoc || {};
  const linhasKruskal = dimensoesNomes
    .filter((dim) => postHocAtual[dim])
    .map((dim) => ({ dim, st: postHocAtual[dim] }));

  const blocoClusterAtual =
    resultados?.via_nao_supervisionada_4b?.[tipoClusterAba] ||
    resultados?.via_nao_supervisionada_4b?.nivel;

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
              ARI entre vias: {resultados?.triangulacao_homologacao?.ari_arvore_vs_clusters_nivel}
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
            { id: 'auditoria', label: 'Auditoria de Ausências (NA)', icon: ShieldAlert },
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
              <p className="text-sm text-gray-600 max-w-xl mx-auto">
                Isso indica que a percepção institucional apresenta elevada convergência ou que os
                subgrupos candidatos não reuniram simultaneamente concordância interna (rwg(j) ou
                awg), tamanho de efeito moderado (folhas da árvore) ou teste de existência de grupos
                (clusters), estabilidade por reamostragem e efetivo mínimo (n ≥{' '}
                {resultados?.triangulacao_homologacao?.criterios_aplicados?.n_min_lgpd || 10}).
                Consulte as abas de Demografia e Clusters para inspeção exploratória.
              </p>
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
                        <span>awg: {grp.concordancia?.awg_medio ?? '—'}</span>
                        <span>rwg(j): {grp.concordancia?.rwg_j_medio ?? '—'}</span>
                        <span>|δ| máx: {grp.perfil?.max_abs_delta_cliff ?? '—'}</span>
                        <span>Jaccard: {grp.jaccard_bootstrap}</span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Detalhes e Gráfico Radar do grupo selecionado */}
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
                    </div>

                    <div className="flex flex-wrap gap-2 text-xs">
                      <span className="px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-medium">
                        awg: {grupoSelecionado.concordancia?.awg_medio ?? '—'}
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-medium">
                        rwg(j): {grupoSelecionado.concordancia?.rwg_j_medio ?? '—'}
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-medium">
                        ADM: {grupoSelecionado.concordancia?.adm_medio ?? '—'}
                      </span>
                      {grupoSelecionado.checklist_homologacao?.existencia_de_grupos_ok !==
                        undefined && (
                        <span className="px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-medium">
                          Existência de grupos:{' '}
                          {grupoSelecionado.checklist_homologacao.existencia_de_grupos_ok
                            ? 'confirmada'
                            : 'não confirmada'}
                        </span>
                      )}
                      <span className="px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 font-medium">
                        Jaccard: {grupoSelecionado.jaccard_bootstrap}
                      </span>
                    </div>
                  </div>

                  {/* Gráfico de Radar (Grupo vs. Instituição) */}
                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <RadarChart data={dadosRadarGrupo}>
                        <PolarGrid stroke="#cbd5e1" />
                        <PolarAngleAxis dataKey="dimensao" tick={{ fontSize: 11, fill: '#334155' }} />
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
                    {grupoSelecionado.checklist_homologacao?.efeito_apenas_descritivo && (
                      <p className="text-[11px] text-gray-500 mb-2">
                        Em clusters, o Delta de Cliff é alto por construção e serve apenas como
                        descrição (não é trava de homologação).
                      </p>
                    )}
                    <table className="w-full text-xs text-left">
                      <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                        <tr>
                          <th className="px-3 py-2">Dimensão</th>
                          <th className="px-3 py-2 text-right">Média</th>
                          <th className="px-3 py-2 text-right">Mediana</th>
                          <th className="px-3 py-2 text-right">% Favorável</th>
                          <th className="px-3 py-2 text-right">Delta de Cliff</th>
                          <th className="px-3 py-2 text-right">IC 95%</th>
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
                Tendência a Clusters (Hopkins)
              </p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                {resultados?.clima_geral?.indice_global?.hopkins_tendencia_cluster ?? '—'}
              </p>
              <p className="text-xs text-gray-500 mt-1">
                p = {resultados?.clima_geral?.indice_global?.hopkins?.p_valor ?? '—'} • H sem grupos
                (simulado) = {resultados?.clima_geral?.indice_global?.hopkins?.H_nulo_medio ?? '—'}
              </p>
              <p className="text-xs text-gray-500 mt-0.5">
                Existência de grupos: p ={' '}
                {resultados?.clima_geral?.indice_global?.teste_existencia_grupos_nivel
                  ?.p_valor_combinado_bonferroni ?? '—'}{' '}
                •{' '}
                <span
                  className={
                    resultados?.clima_geral?.indice_global?.teste_existencia_grupos_nivel
                      ?.grupos_detectados
                      ? 'font-semibold text-sky-800'
                      : ''
                  }
                >
                  {resultados?.clima_geral?.indice_global?.teste_existencia_grupos_nivel
                    ?.grupos_detectados
                    ? 'grupos detectados'
                    : 'sem evidência de grupos'}
                </span>
              </p>
            </div>

            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
              <p className="text-xs text-gray-500 font-semibold uppercase">
                Concordância Geral (awg)
              </p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                {resultados?.clima_geral?.indice_global?.concordancia_institucional?.awg_medio ??
                  '—'}
              </p>
              <p className="text-xs text-gray-500 mt-1">
                rwg(j) médio:{' '}
                {resultados?.clima_geral?.indice_global?.concordancia_institucional?.rwg_j_medio ??
                  '—'}
              </p>
            </div>
          </div>

          <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
            <h2 className="text-base font-bold text-gray-800 mb-4">
              Média e Mediana por Dimensão do Clima
            </h2>
            <div className="h-80 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dadosBarrasGeral}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="dimensao" tick={{ fontSize: 11, fill: '#334155' }} />
                  <YAxis domain={[escala.min, escala.max]} tick={{ fontSize: 11, fill: '#334155' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar dataKey="Mediana" fill={CORES_CATEGORIAS[0]} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Media" fill={CORES_CATEGORIAS[3]} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
            <p className="px-4 pt-3 text-[11px] text-gray-500">
              Psicometria: verificação de unidimensionalidade (1 fator, ULS aproximado sobre a matriz
              policórica); não substitui a AFC com WLSMV.
            </p>
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                <tr>
                  <th className="px-4 py-3">Dimensão</th>
                  <th className="px-4 py-3 text-right">Mediana</th>
                  <th className="px-4 py-3 text-right">Média</th>
                  <th className="px-4 py-3 text-right">% Favorável</th>
                  <th className="px-4 py-3 text-right">Ômega (ω)</th>
                  <th className="px-4 py-3 text-right">Alfa Ord. (α)</th>
                  <th className="px-4 py-3 text-right">H Mokken</th>
                  <th className="px-4 py-3 text-right">awg</th>
                  <th className="px-4 py-3 text-right">rwg(j)</th>
                </tr>
              </thead>
              <tbody>
                {dimensoesNomes.map((dim) => {
                  const d = resultados?.clima_geral?.dimensoes?.[dim] || {};
                  const ps = d.psicometria || {};
                  return (
                    <tr key={dim} className="border-b border-gray-100">
                      <td className="px-4 py-2.5 font-medium text-gray-800">{dim}</td>
                      <td className="px-4 py-2.5 text-right">{d.mediana ?? '—'}</td>
                      <td className="px-4 py-2.5 text-right">{d.media ?? '—'}</td>
                      <td className="px-4 py-2.5 text-right">{d.percentual_favoravel ?? '—'}%</td>
                      <td className="px-4 py-2.5 text-right font-semibold text-sky-900">
                        {ps.omega_ordinal ?? '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right">{ps.alfa_ordinal ?? '—'}</td>
                      <td className="px-4 py-2.5 text-right">{ps.h_mokken ?? '—'}</td>
                      <td className="px-4 py-2.5 text-right">
                        {d.concordancia_global?.awg ?? '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {d.concordancia_global?.rwg_j ?? '—'}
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
          ABA 3: VIA 4A — ÁRVORE CONDICIONAL E VARIÁVEIS DEMOGRÁFICAS
      ===================================================================== */}
      {abaAtiva === 'supervisionada' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* PERMANOVA + Importância na Floresta */}
          <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm space-y-4">
            <h2 className="text-sm font-bold text-gray-800 uppercase tracking-wider">
              Impacto Multivariado (PERMANOVA e Floresta)
            </h2>

            <div className="space-y-2.5">
              {variaveisDemoNomes.map((varDemo, idx) => {
                const infoD = resultados.demografia[varDemo] || {};
                const perm = infoD.permanova || {};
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
                    <div className="mt-1 flex items-center justify-between text-xs text-gray-500">
                      <span>
                        p = {perm.p_value ?? 1} • Holm = {perm.p_holm ?? '—'}
                      </span>
                      <span>
                        Importância Floresta: {((infoD.importancia_floresta || 0) * 100).toFixed(1)}%
                      </span>
                    </div>
                    {perm.ajustado_pelas_demais && (
                      <div className="mt-1 text-xs text-gray-500">
                        Ajustado pelas demais: R² = {perm.ajustado_pelas_demais.R2 ?? '—'} • Holm ={' '}
                        {perm.ajustado_pelas_demais.p_holm ?? '—'}
                        {perm.ajustado_pelas_demais.significativo ? ' (significativo)' : ''}
                      </div>
                    )}
                    {perm.dispersao && (
                      <div
                        className={`mt-1 text-xs ${
                          perm.dispersao.p_value < alphaSig ? 'text-amber-700' : 'text-gray-500'
                        }`}
                      >
                        Dispersão: p = {perm.dispersao.p_value ?? '—'}
                        {perm.dispersao.p_value < alphaSig
                          ? ' — dispersões diferentes; interpretar R² com cautela'
                          : ''}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {floresta && (
              <div
                className={`p-3 rounded-lg border text-xs ${
                  floresta.interpretavel
                    ? 'bg-gray-50 border-gray-200 text-gray-600'
                    : 'bg-amber-50 border-amber-300 text-amber-900'
                }`}
              >
                <p>
                  Floresta (importância fora da amostra): R² de validação cruzada ={' '}
                  {floresta.r2_validacao_cruzada ?? '—'}
                </p>
                {!floresta.interpretavel && (
                  <p className="mt-1 font-semibold">
                    R² ≤ 0,01: a demografia não prediz a percepção; o ranking de importância não deve
                    ser interpretado.
                  </p>
                )}
              </div>
            )}

            {interacoesSignificativas.length > 0 && (
              <div className="pt-3 border-t border-gray-200 space-y-1.5">
                <h3 className="text-xs font-bold text-gray-700 uppercase">
                  Interações de 2ª Ordem Significativas (Holm)
                </h3>
                <ul className="text-xs text-gray-600 space-y-1">
                  {interacoesSignificativas.map((it) => (
                    <li key={(it.par_variaveis || []).join('×')}>
                      <strong>{(it.par_variaveis || []).join(' × ')}</strong>: acréscimo de R² ={' '}
                      {it.R2} • Holm = {it.p_holm}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="pt-3 border-t border-gray-200 space-y-2">
              <h3 className="text-xs font-bold text-gray-700 uppercase">
                Árvore de Inferência Condicional (CTree)
              </h3>
              <NoEstruturaArvore
                no={resultados?.via_supervisionada_4a?.arvore_estrutura}
              />
            </div>
          </div>

          {/* Gráfico comparativo da variável demográfica selecionada */}
          <div className="lg:col-span-2 bg-white p-6 rounded-xl border border-gray-200 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-gray-800">
                  Perfil por Categoria: {variavelDemoSelecionada || '—'}
                </h2>
                <p className="text-xs text-gray-500">
                  Médias por dimensão para categorias com efetivo ≥ limite LGPD
                </p>
              </div>
            </div>

            <div className="h-80 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dadosBarrasDemografia}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="dimensao" tick={{ fontSize: 11, fill: '#334155' }} />
                  <YAxis domain={[escala.min, escala.max]} tick={{ fontSize: 11, fill: '#334155' }} />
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

            {/* Kruskal-Wallis por dimensão com correção global de Benjamini-Hochberg */}
            {linhasKruskal.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                    <tr>
                      <th className="px-3 py-2">Dimensão</th>
                      <th className="px-3 py-2 text-right">H (Kruskal-Wallis)</th>
                      <th className="px-3 py-2 text-right">ε²</th>
                      <th className="px-3 py-2 text-right">p</th>
                      <th className="px-3 py-2 text-right">p (BH)</th>
                      <th className="px-3 py-2 text-center">Significativo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {linhasKruskal.map(({ dim, st }) => (
                      <tr key={dim} className="border-b border-gray-100">
                        <td className="px-3 py-2 font-medium text-gray-800">{dim}</td>
                        <td className="px-3 py-2 text-right">{st.kw_stat ?? '—'}</td>
                        <td className="px-3 py-2 text-right">{st.epsilon2 ?? '—'}</td>
                        <td className="px-3 py-2 text-right">{st.p_value ?? '—'}</td>
                        <td className="px-3 py-2 text-right font-semibold text-sky-900">
                          {st.p_bh ?? '—'}
                        </td>
                        <td className="px-3 py-2 text-center">{st.significativo ? 'Sim' : 'Não'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          ABA 4: VIA 4B — CLUSTERS PAM (NÍVEL / FORMATO) E MAPA ACM
      ===================================================================== */}
      {abaAtiva === 'clusters' && blocoClusterAtual && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setTipoClusterAba('nivel')}
                className={`px-4 py-2 rounded-lg text-xs font-semibold ${
                  tipoClusterAba === 'nivel'
                    ? 'bg-sky-800 text-white'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                Clusters de Nível (k = {resultados?.via_nao_supervisionada_4b?.nivel?.k_otimo})
              </button>
              <button
                type="button"
                onClick={() => setTipoClusterAba('formato_centrado')}
                className={`px-4 py-2 rounded-lg text-xs font-semibold ${
                  tipoClusterAba === 'formato_centrado'
                    ? 'bg-sky-800 text-white'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                Clusters de Formato Centrado (k ={' '}
                {resultados?.via_nao_supervisionada_4b?.formato_centrado?.k_otimo})
              </button>
            </div>

            <div className="text-xs text-gray-600 flex flex-wrap gap-3">
              <span>
                <strong>Silhueta:</strong> {blocoClusterAtual.silhueta_media}
              </span>
              <span>
                <strong>ARI vs. LPA:</strong> {blocoClusterAtual.ari_vs_lpa_sensibilidade ?? '—'}
              </span>
              {blocoClusterAtual.teste_existencia_grupos && (
                <span>
                  <strong>Existência de grupos:</strong> silhueta máx.{' '}
                  {blocoClusterAtual.teste_existencia_grupos.silhueta_max_obs ?? '—'} vs.{' '}
                  {blocoClusterAtual.teste_existencia_grupos.silhueta_max_nula_media ?? '—'} sem
                  grupos • p ={' '}
                  {blocoClusterAtual.teste_existencia_grupos.p_valor_combinado_bonferroni ??
                    blocoClusterAtual.teste_existencia_grupos.p_valor ??
                    '—'}{' '}
                  •{' '}
                  <span
                    className={
                      blocoClusterAtual.teste_existencia_grupos.grupos_detectados
                        ? 'font-semibold text-sky-800'
                        : 'font-semibold text-amber-700'
                    }
                  >
                    {blocoClusterAtual.teste_existencia_grupos.grupos_detectados
                      ? 'grupos detectados'
                      : 'sem evidência de grupos'}
                  </span>
                </span>
              )}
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
                  <div>awg médio: {cl.concordancia?.awg_medio ?? '—'}</div>
                  <div>rwg(j) médio: {cl.concordancia?.rwg_j_medio ?? '—'}</div>
                  <div>Jaccard bootstrap: {cl.jaccard_bootstrap}</div>
                  <div>
                    Maior |Delta de Cliff| (descritivo): {cl.perfil?.max_abs_delta_cliff} (
                    {cl.perfil?.dimensao_mais_distintiva || '—'})
                  </div>
                </div>

                {(cl.marcadores_demograficos_super_representados || []).length > 0 && (
                  <div className="pt-2 border-t border-gray-100">
                    <p className="text-[11px] font-semibold text-gray-700 mb-1">
                      Marcadores super-representados (Haberman z ≥ 1,96):
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {cl.marcadores_demograficos_super_representados.slice(0, 4).map((m, i) => (
                        <span
                          key={`${m.variavel}-${m.categoria}-${i}`}
                          className="text-[11px] px-2 py-0.5 rounded bg-sky-50 text-sky-900 border border-sky-200"
                        >
                          {m.categoria} (z={m.z_haberman})
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Gráfico ACM (Análise de Correspondências Múltiplas) */}
          {dadosAcmPorTipo.length > 0 && (
            <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm space-y-3">
              <div>
                <h2 className="text-base font-bold text-gray-800">
                  Mapa de Correspondências Múltiplas (ACM — Clusters de Nível × Demografia)
                </h2>
                <p className="text-xs text-gray-500">
                  Categorias com menos de{' '}
                  {resultados?.triangulacao_homologacao?.criterios_aplicados?.n_min_lgpd || 10}{' '}
                  pessoas não aparecem no mapa (LGPD) • Inércia explicada: Eixo 1 ={' '}
                  {resultados?.via_nao_supervisionada_4b?.nivel?.mapa_acm?.inercia_explicada?.[0] ??
                    0}
                  % • Eixo 2 ={' '}
                  {resultados?.via_nao_supervisionada_4b?.nivel?.mapa_acm?.inercia_explicada?.[1] ??
                    0}
                  %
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
                        `${item?.payload?.variavel}: ${item?.payload?.categoria}`,
                        'Categoria',
                      ]}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    {dadosAcmPorTipo.map((serie) => (
                      <Scatter
                        key={serie.nomeSerie}
                        name={serie.nomeSerie}
                        data={serie.pontos}
                        fill={serie.cor}
                      >
                        {serie.pontos.map((pt, i) => (
                          <Cell
                            key={`cell-${i}`}
                            fill={
                              pt.tipo === 'cluster'
                                ? CORES_CATEGORIAS[1]
                                : serie.cor
                            }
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
          ABA 5: AUDITORIA DE RESPOSTAS AUSENTES — NA (ETAPA 1)
      ===================================================================== */}
      {abaAtiva === 'auditoria' && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
            <div className="p-4 bg-gray-50 border-b border-gray-200">
              <h2 className="font-bold text-gray-800 text-sm">
                Respostas Ausentes (NA) por Afirmativa
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Todo texto, branco e número fora da escala conta como NA, sem distinção de tipo.
              </p>
            </div>
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                <tr>
                  <th className="px-4 py-3">Afirmativa</th>
                  <th className="px-4 py-3">Dimensão</th>
                  <th className="px-4 py-3 text-right">Válidos</th>
                  <th className="px-4 py-3 text-right">NA</th>
                  <th className="px-4 py-3 text-right">% NA</th>
                  <th className="px-4 py-3 text-right">Fora da escala</th>
                  <th className="px-4 py-3 text-center">No Agrupamento</th>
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
                        <td className="px-4 py-2.5 text-gray-600">{st.dimensao}</td>
                        <td className="px-4 py-2.5 text-right">{st.n_validos}</td>
                        <td className="px-4 py-2.5 text-right">{st.n_na ?? '—'}</td>
                        <td
                          className={`px-4 py-2.5 text-right font-semibold ${
                            st.alerta_excesso_na ? 'text-amber-700' : 'text-sky-900'
                          }`}
                          title={st.alerta_excesso_na ? 'Acima do teto de alerta de NA' : undefined}
                        >
                          {((st.taxa_na || 0) * 100).toFixed(1)}%
                          {st.alerta_excesso_na ? ' ⚠' : ''}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right ${
                            st.n_fora_da_escala > 0 ? 'text-amber-700 font-semibold' : ''
                          }`}
                        >
                          {st.n_fora_da_escala ?? 0}
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                              excluido
                                ? 'bg-gray-200 text-gray-700'
                                : 'bg-sky-100 text-sky-800'
                            }`}
                          >
                            {excluido ? 'Excluído do cluster' : 'Incluído'}
                          </span>
                        </td>
                      </tr>
                    );
                  }
                )}
              </tbody>
            </table>
          </div>

          {(resultados?.auditoria_qualidade?.ausencias_associadas_demografia || []).length > 0 && (
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
              <div className="p-4 bg-gray-50 border-b border-gray-200">
                <h2 className="font-bold text-gray-800 text-sm">
                  NA Associado à Demografia (Benjamini-Hochberg)
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Somente associações significativas após a correção. Taxas exibidas apenas para
                  categorias com efetivo ≥ limite LGPD.
                </p>
              </div>
              <table className="w-full text-xs text-left">
                <thead className="bg-gray-50 text-gray-600 uppercase border-b border-gray-200">
                  <tr>
                    <th className="px-4 py-3">Afirmativa</th>
                    <th className="px-4 py-3">Variável</th>
                    <th className="px-4 py-3 text-right">V de Cramér</th>
                    <th className="px-4 py-3 text-right">p (BH)</th>
                    <th className="px-4 py-3">% NA por Categoria</th>
                  </tr>
                </thead>
                <tbody>
                  {resultados.auditoria_qualidade.ausencias_associadas_demografia.map((a, i) => (
                    <tr key={`${a.item}-${a.variavel_demo}-${i}`} className="border-b border-gray-100">
                      <td className="px-4 py-2.5 font-medium text-gray-800 max-w-sm truncate" title={a.item}>
                        {a.item}
                      </td>
                      <td className="px-4 py-2.5 text-gray-600">{a.variavel_demo}</td>
                      <td className="px-4 py-2.5 text-right">{a.v_cramer}</td>
                      <td className="px-4 py-2.5 text-right font-semibold text-sky-900">
                        {a.p_bh ?? a.p_value}
                      </td>
                      <td className="px-4 py-2.5 text-gray-600">
                        {Object.entries(a.taxa_na_por_grupo || {})
                          .map(([cat, tx]) => `${cat}: ${(tx * 100).toFixed(1)}%`)
                          .join(' • ') || '—'}
                      </td>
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