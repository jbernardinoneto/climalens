import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useNavigate } from 'react-router-dom';
import {
  Cpu, ArrowLeft, Play, FileSpreadsheet,
  Loader2, CheckCircle2, CheckCircle, BarChart2, Download, RotateCcw,
  Coffee, Sliders
} from 'lucide-react';

export default function Processamento() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const datasets = useLiveQuery(() => db.datasets.toArray());

  // Fases: 'lista' -> 'preparacao' -> 'processando' -> 'concluido'
  const [fase, setFase] = useState('lista');
  const [datasetAtivo, setDatasetAtivo] = useState(null);
  const [feedback, setFeedback] = useState(null);

  // Estados do processamento
  const [mensagemProgresso, setMensagemProgresso] = useState('');
  const [progresso, setProgresso] = useState(0);

  // Opções de cálculo para o Clima Organizacional Geral
  const [metodoMedia, setMetodoMedia] = useState('respondente'); // 'respondente' | 'itens_dimensao'
  const [metodoPercentual, setMetodoPercentual] = useState('pomp'); // 'pomp' | 'proporcional'

  // Filtra apenas repositórios que já passaram pela Categorização
  const repositoriosProntos = datasets?.filter((d) => d.estadoCategorizacao) || [];

  // Função para exportar os dados para CSV (compatível com Excel PT-BR)
  const exportarResultados = () => {
    const dadosBrutos =
      datasetAtivo?.estadoProcessamento?.resultadosGerais ||
      datasetAtivo?.resultados ||
      datasetAtivo?.estadoProcessamento;

    if (!dadosBrutos) {
      setFeedback({ type: 'error', message: t('processingPage.noResultsToExportAlert') });
      return;
    }

    setFeedback(null);

    // 1. Descasca o JSON (se for texto)
    let dadosLimpos = dadosBrutos;
    while (typeof dadosLimpos === 'string') {
      try {
        dadosLimpos = JSON.parse(dadosLimpos);
      } catch {
        break;
      }
    }

    const demografias = dadosLimpos.demografia || {};

    // 2. Extrai os dados estatísticos (PERMANOVA e Post-Hoc)
    const linhasPermanova = [];
    const linhasPostHoc = [];

    Object.entries(demografias).forEach(([nomeVariavel, dadosVar]) => {
      // PERMANOVA
      if (dadosVar.permanova) {
        linhasPermanova.push({
          'Variável Demográfica': nomeVariavel,
          'Impacto (R²)': dadosVar.permanova.R2 ?? dadosVar.permanova.r2 ?? 0,
          'P-Valor': dadosVar.permanova.p_value ?? dadosVar.permanova.p ?? 0,
          'Significativo?': dadosVar.permanova.significativo ? 'Sim' : 'Não',
        });
      }

      // POST-HOC
      if (dadosVar.post_hoc) {
        Object.entries(dadosVar.post_hoc).forEach(([nomeDimensao, stats]) => {
          let mediasFormatadas = '';
          if (stats.medias) {
            mediasFormatadas = Object.entries(stats.medias)
              // Já formata a média com vírgula no próprio texto
              .map(([grupo, nota]) => `${grupo}: ${Number(nota).toFixed(2).replace('.', ',')}`)
              .join('  |  ');
          }

          linhasPostHoc.push({
            'Variável Analisada': nomeVariavel,
            'Dimensão do Clima Afetada': nomeDimensao,
            'Significativo?': stats.significativo ? 'Sim' : 'Não',
            'Notas Médias dos Grupos': mediasFormatadas || 'N/A',
          });
        });
      }
    });

    // 3. Formatação CSV compatível com PT-BR
    const formatarLinhaCSV = (linha, colunas) => {
      return colunas
        .map((col) => {
          let valor = linha[col];
          if (valor === null || valor === undefined) valor = '';
          if (typeof valor === 'string') {
            return `"${valor.replace(/"/g, '""')}"`;
          }
          if (typeof valor === 'number' && !Number.isInteger(valor)) {
            return valor.toFixed(4).replace('.', ',');
          }
          return valor;
        })
        .join(';');
    };

    // 4. Monta o conteúdo final do CSV
    let csvContent = '';

    if (linhasPermanova.length > 0) {
      const colunasPerm = Object.keys(linhasPermanova[0]);
      csvContent += '--- VISAO GERAL (PERMANOVA) ---\n';
      csvContent += `${colunasPerm.join(';')}\n`;
      csvContent += linhasPermanova.map((linha) => formatarLinhaCSV(linha, colunasPerm)).join('\n');
      csvContent += '\n\n';
    }

    if (linhasPostHoc.length > 0) {
      const colunasPost = Object.keys(linhasPostHoc[0]);
      csvContent += '--- DIMENSOES AFETADAS (POST-HOC) ---\n';
      csvContent += `${colunasPost.join(';')}\n`;
      csvContent += linhasPostHoc.map((linha) => formatarLinhaCSV(linha, colunasPost)).join('\n');
      csvContent += '\n\n';
    }

    const dadosComClusters = dadosLimpos.dados_com_clusters;
    if (dadosComClusters && dadosComClusters.length > 0) {
      const colunasClusters = Object.keys(dadosComClusters[0]);
      csvContent += '--- DADOS DOS RESPONDENTES (BRUTOS) ---\n';
      csvContent += `${colunasClusters.join(';')}\n`;
      csvContent += dadosComClusters
        .map((linha) => formatarLinhaCSV(linha, colunasClusters))
        .join('\n');
    }

    // 5. Gera e baixa o arquivo com BOM UTF-8
    const BOM = '\uFEFF';
    const blob = new Blob([BOM + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = url;
    link.download = `ClimaLens_Resultados_${datasetAtivo.nome.replace(/\s+/g, '_')}.csv`;

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const abrirDataset = (dataset) => {
    setDatasetAtivo(dataset);
    setFeedback(null);

    const opcoesSalvas =
      dataset.estadoProcessamento?.opcoesCalculo ||
      dataset.estadoProcessamento?.resultadosGerais?.opcoes_calculo;

    if (opcoesSalvas) {
      setMetodoMedia(opcoesSalvas.metodoMedia || 'respondente');
      setMetodoPercentual(opcoesSalvas.metodoPercentual || 'pomp');
    } else {
      setMetodoMedia('respondente');
      setMetodoPercentual('pomp');
    }

    setFase(dataset.estadoProcessamento ? 'concluido' : 'preparacao');
  };

  const iniciarAnalise = () => {
    setFeedback(null);
    setFase('processando');
    setProgresso(0);
    setMensagemProgresso(t('processingPage.initialProgressMessage'));

    const worker = new Worker(new URL('../workers/pyodideWorker.js', import.meta.url), {
      type: 'module',
    });

    worker.onmessage = async (event) => {
      const { type, mensagem, progresso: novoProgresso, payload } = event.data;

      if (type === 'STATUS') {
        setMensagemProgresso(mensagem);
        setProgresso(novoProgresso);
      } else if (type === 'SUCESSO') {
        setProgresso(100);
        const opcoesUtilizadas = { metodoMedia, metodoPercentual };

        await db.datasets.update(datasetAtivo.id, {
          estadoProcessamento: {
            dataConclusao: new Date().toISOString(),
            status: 'sucesso',
            opcoesCalculo: opcoesUtilizadas,
            resultadosGerais: payload,
          },
        });

        setDatasetAtivo((prev) => ({
          ...prev,
          estadoProcessamento: {
            status: 'sucesso',
            opcoesCalculo: opcoesUtilizadas,
            resultadosGerais: payload,
          },
        }));

        setFase('concluido');
        worker.terminate();
      } else if (type === 'ERRO') {
        setFeedback({
          type: 'error',
          message: t('processingPage.pythonErrorAlert', { error: payload }),
        });
        setFase('preparacao');
        worker.terminate();
      }
    };

    const colunasAtivas = Object.keys(datasetAtivo.estadoCategorizacao.mapeamento);
    const linhasAtivas = datasetAtivo.dados.filter(
      (_, index) => datasetAtivo.estadoLimpeza?.linhasAtivas[index] !== false
    );

    const dadosLimpos = linhasAtivas.map((linha) => {
      const novaLinha = {};
      colunasAtivas.forEach((col) => {
        novaLinha[col] = linha[col];
      });
      return novaLinha;
    });

    worker.postMessage({
      tipo: 'INICIAR_ANALISE',
      payload: {
        dados: dadosLimpos,
        estadoLimpeza: datasetAtivo.estadoLimpeza,
        mapeamento: datasetAtivo.estadoCategorizacao?.mapeamento || {},
        opcoes: {
          metodoMedia,
          metodoPercentual,
        },
      },
    });
  };

  // VISÃO 1: Lista de Repositórios Aptos
  if (fase === 'lista') {
    return (
      <div className="space-y-8">
        <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
          <Cpu className="text-sky-800" aria-hidden="true" />
          <span>{t('menu.process')}</span>
        </h1>
        <p className="text-gray-600">{t('processingPage.introDescription')}</p>

        <div aria-live="polite">
          {!datasets ? (
            <p className="text-gray-500">{t('processingPage.loadingList')}</p>
          ) : repositoriosProntos.length === 0 ? (
            <div className="text-center py-10 bg-white border border-gray-200 rounded-xl border-dashed">
              <FileSpreadsheet className="mx-auto h-12 w-12 text-gray-400 mb-3" aria-hidden="true" />
              <p className="text-gray-500">{t('processingPage.emptyTitle')}</p>
              <p className="text-sm text-gray-400 mt-1">{t('processingPage.emptySubtitle')}</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {repositoriosProntos.map((dataset) => {
                const actionLabel = dataset.estadoProcessamento
                  ? t('processingPage.verifyAction')
                  : t('processingPage.startAction');

                return (
                  <div
                    key={dataset.id}
                    className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm hover:shadow-md hover:border-sky-400 transition-all group flex flex-col justify-between"
                  >
                    <div>
                      <h2 className="font-bold text-gray-800 text-lg truncate group-hover:text-sky-800">
                        {dataset.nome}
                      </h2>
                      <div className="mt-2 text-sm">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-sky-100 text-sky-800 border border-sky-400">
                          <CheckCircle size={13} className="shrink-0 text-sky-800" aria-hidden="true" />
                          <span>
                            {dataset.estadoProcessamento
                              ? t('processingPage.processedBadge')
                              : t('processingPage.readyBadge')}
                          </span>
                        </span>
                      </div>
                    </div>
                    <div className="mt-4 pt-3 border-t border-gray-100">
                      <button
                        type="button"
                        onClick={() => abrirDataset(dataset)}
                        aria-label={`${actionLabel}: ${dataset.nome}`}
                        className="inline-flex items-center text-sky-800 hover:text-sky-950 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-sky-400 rounded"
                      >
                        <span>{actionLabel}</span>
                        <Play size={16} className="ml-1" aria-hidden="true" />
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

  // VISÃO 2, 3 e 4: Preparação, Processando e Concluído
  return (
    <div className="space-y-6 max-w-3xl mx-auto mt-8">
      <div className="flex items-center gap-4 mb-8">
        {fase !== 'processando' && (
          <button
            type="button"
            onClick={() => {
              setFeedback(null);
              setFase('lista');
            }}
            className="p-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
            title={t('processingPage.backTitle')}
            aria-label={t('processingPage.backTitle')}
          >
            <ArrowLeft size={20} aria-hidden="true" />
          </button>
        )}
        <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
          {fase === 'processando' ? (
            <Loader2 className="text-sky-800 animate-spin" aria-hidden="true" />
          ) : (
            <Cpu className="text-sky-800" aria-hidden="true" />
          )}
          <span>{datasetAtivo.nome}</span>
        </h1>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`px-4 py-3 rounded-lg text-sm font-medium border ${
            feedback.type === 'error'
              ? 'bg-red-50 text-red-800 border-red-200'
              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
          }`}
        >
          {feedback.message}
        </div>
      )}

      <div className="bg-white p-8 rounded-xl border border-gray-200 shadow-sm text-center">
        {fase === 'preparacao' && (
          <div className="space-y-6">
            <div className="w-20 h-20 bg-sky-100 text-sky-800 rounded-full flex items-center justify-center mx-auto mb-4">
              <Cpu size={40} aria-hidden="true" />
            </div>
            <h2 className="text-xl font-bold text-gray-800">
              {t('processingPage.readyToStartTitle')}
            </h2>
            <p className="text-gray-600 max-w-md mx-auto">
              {t('processingPage.readyToStartDescription')}
            </p>

            {/* PAINEL DE OPÇÕES DE CÁLCULO (TOGGLES) */}
            <div className="bg-gray-50 border border-gray-200 rounded-xl p-5 text-left max-w-xl mx-auto space-y-5">
              <div className="flex items-center gap-2 text-sm font-bold text-gray-700 border-b border-gray-200 pb-2.5">
                <Sliders size={16} className="text-sky-800" aria-hidden="true" />
                <span>{t('processingPage.calculationMethodTitle')}</span>
              </div>

              {/* Toggle 1: Método de cálculo das médias */}
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <p id="mean-method-label" className="text-sm font-semibold text-gray-800">
                    {t('processingPage.weightedMeanLabel')}
                  </p>
                  <p
                    id="mean-method-desc"
                    aria-live="polite"
                    className="text-xs text-gray-500 leading-relaxed"
                  >
                    {metodoMedia === 'respondente'
                      ? t('processingPage.weightedMeanOffDesc')
                      : t('processingPage.weightedMeanOnDesc')}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={metodoMedia === 'itens_dimensao'}
                  aria-labelledby="mean-method-label"
                  aria-describedby="mean-method-desc"
                  onClick={() =>
                    setMetodoMedia((prev) =>
                      prev === 'respondente' ? 'itens_dimensao' : 'respondente'
                    )
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-sky-400 ${
                    metodoMedia === 'itens_dimensao' ? 'bg-sky-800' : 'bg-gray-300'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                      metodoMedia === 'itens_dimensao' ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Toggle 2: Método de cálculo do percentual */}
              <div className="flex items-start justify-between gap-4 pt-3 border-t border-gray-200/70">
                <div className="space-y-1">
                  <p id="percent-method-label" className="text-sm font-semibold text-gray-800">
                    {t('processingPage.directPercentLabel')}
                  </p>
                  <p
                    id="percent-method-desc"
                    aria-live="polite"
                    className="text-xs text-gray-500 leading-relaxed"
                  >
                    {metodoPercentual === 'pomp'
                      ? t('processingPage.directPercentOffDesc')
                      : t('processingPage.directPercentOnDesc')}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={metodoPercentual === 'proporcional'}
                  aria-labelledby="percent-method-label"
                  aria-describedby="percent-method-desc"
                  onClick={() =>
                    setMetodoPercentual((prev) =>
                      prev === 'pomp' ? 'proporcional' : 'pomp'
                    )
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-sky-400 ${
                    metodoPercentual === 'proporcional' ? 'bg-sky-800' : 'bg-gray-300'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                      metodoPercentual === 'proporcional' ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={iniciarAnalise}
              className="px-8 py-3 bg-sky-800 text-white font-bold rounded-lg hover:bg-sky-900 transition-colors inline-flex items-center gap-2 text-lg shadow-md hover:shadow-lg focus:outline-none focus:ring-2 focus:ring-sky-400"
            >
              <Play size={24} aria-hidden="true" />
              <span>{t('processingPage.processButton')}</span>
            </button>
          </div>
        )}

        {fase === 'processando' && (
          <div className="space-y-8 py-8" aria-live="polite">
            <h2 className="text-xl font-bold text-gray-800">
              {t('processingPage.processingTitle')}
            </h2>

            <div
              role="progressbar"
              aria-valuenow={progresso}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={t('processingPage.processingTitle')}
              className="w-full bg-gray-100 rounded-full h-4 overflow-hidden"
            >
              <div
                className="bg-sky-800 h-4 transition-all duration-500 ease-out"
                style={{ width: `${progresso}%` }}
              />
            </div>

            <p className="text-sky-800 font-medium animate-pulse">{mensagemProgresso}</p>

            <p className="text-sm text-gray-400">{t('processingPage.processingTimeHint')}</p>
            <p>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-sky-100 text-sky-800 border border-sky-400">
                <Coffee size={13} className="shrink-0 text-sky-800" aria-hidden="true" />
                <span>{t('processingPage.coffeeBreakBadge')}</span>
              </span>
            </p>
          </div>
        )}

        {fase === 'concluido' && (
          <div className="space-y-6 py-4">
            <div className="w-20 h-20 bg-sky-100 text-sky-800 rounded-full flex items-center justify-center mx-auto mb-4">
              <CheckCircle2 size={48} aria-hidden="true" />
            </div>
            <h2 className="text-2xl font-bold text-gray-800">
              {t('processingPage.completedTitle')}
            </h2>
            <p className="text-gray-600 mb-6">{t('processingPage.completedDescription')}</p>

            {/* Resumo discreto do método utilizado */}
            <div className="inline-flex flex-wrap justify-center items-center gap-2 px-3.5 py-1.5 rounded-full bg-gray-50 border border-gray-200 text-xs text-gray-600">
              <span>
                <strong>{t('processingPage.summaryMeansPrefix')}</strong>{' '}
                {metodoMedia === 'itens_dimensao'
                  ? t('processingPage.summaryWeightedMean')
                  : t('processingPage.summaryRespondentMean')}
              </span>
              <span className="text-gray-300" aria-hidden="true">
                •
              </span>
              <span>
                <strong>{t('processingPage.summaryPercentPrefix')}</strong>{' '}
                {metodoPercentual === 'proporcional'
                  ? t('processingPage.summaryDirectPercent')
                  : t('processingPage.summaryPompPercent')}
              </span>
            </div>

            {/* BARRA DE BOTÕES ALINHADA */}
            <div className="flex flex-wrap justify-center items-center gap-3 pt-4 border-t border-gray-100">
              <button
                type="button"
                onClick={exportarResultados}
                className="flex items-center gap-2 px-5 py-2.5 bg-gray-100 text-gray-700 font-medium rounded-lg hover:bg-gray-200 transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                <Download size={18} aria-hidden="true" />
                <span>{t('processingPage.exportButton')}</span>
              </button>

              <button
                type="button"
                onClick={() => setFase('preparacao')}
                className="flex items-center gap-2 px-5 py-2.5 bg-sky-100 text-sky-800 border border-sky-400 font-medium rounded-lg hover:bg-sky-200 transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                <RotateCcw size={18} aria-hidden="true" />
                <span>{t('processingPage.reprocessButton')}</span>
              </button>

              <button
                type="button"
                onClick={() => navigate('/resultados')}
                className="flex items-center gap-2 px-6 py-2.5 bg-sky-800 text-white font-bold rounded-lg hover:bg-sky-900 transition-colors shadow-md ml-2 focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                <BarChart2 size={20} aria-hidden="true" />
                <span>{t('processingPage.viewResultsButton')}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}