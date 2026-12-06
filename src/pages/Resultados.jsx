import { useState, useEffect, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import {
    BarChart2, ArrowLeft, FileSpreadsheet,
    Users, CheckCircle, AlertTriangle,
    ShieldCheck, SlidersHorizontal, X,
    RotateCcw, Cloud, UserGroup, Blocks, CheckCheck,
    Layers, GitMerge,
    Network,
    PlusCircle,
    FileText,
    Download
} from 'lucide-react';
import {
    ResponsiveContainer, Tooltip as RechartsTooltip,
    Radar, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Legend
} from 'recharts';

import RelatorioPDF from './RelatorioPDF';

const CORES_CATEGORIAS = ['#08273D', '#D62828', '#F4A261', '#4361EE', '#E76F51', '#52B788', '#9B2226', '#2EC4B6', '#7209B7', '#E9C46A', '#168AAD', '#6C757D'];
const COR_PRIMARIA = '#08273D';

const calcularPOMP = (media) => {
    if (!media || media <= 0) return 0;
    return Math.max(0, Math.min(100, ((media - 1) / 5) * 100));
};

const calcularPercentualClima = (media, metodo = 'pomp') => {
    if (!media || media <= 0) return 0;
    if (metodo === 'proporcional') {
        return Math.max(0, Math.min(100, (media / 6) * 100));
    }
    return calcularPOMP(media);
};

export default function Resultados() {
    const { t } = useTranslation();
    const location = useLocation();
    const datasets = useLiveQuery(() => db.datasets.toArray());

    const [datasetAtivo, setDatasetAtivo] = useState(null);
    const [variavelSelecionada, setVariavelSelecionada] = useState(null);
    const [parSelecionado, setParSelecionado] = useState(null);

    // Novos estados de navegabilidade
    const [modoVisao, setModoVisao] = useState('microclimas');
    const [drawerCronbachAberto, setDrawerCronbachAberto] = useState(false);
    const [filtroPermanova, setFiltroPermanova] = useState('significativas');
    const [filtroPostHoc, setFiltroPostHoc] = useState('significativas');
    const [filtroParesInteracao, setFiltroParesInteracao] = useState('significativas');
    const [filtroPostHocInteracao, setFiltroPostHocInteracao] = useState('significativas');
    const [filtrosGerais, setFiltrosGerais] = useState({});

    const [statusExportacao, setStatusExportacao] = useState('');
    const [datasetParaImprimir, setDatasetParaImprimir] = useState(null);

    useEffect(() => {
        if (!datasetParaImprimir) return;

        const handleAfterPrint = () => {
            setDatasetParaImprimir(null);
        };

        window.addEventListener('afterprint', handleAfterPrint);

        // Aguarda um frame para garantir que os SVGs do Recharts foram montados
        const timer = setTimeout(() => {
            window.print();
        }, 300);

        return () => {
            clearTimeout(timer);
            window.removeEventListener('afterprint', handleAfterPrint);
        };
    }, [datasetParaImprimir]);

    const exportarDatasetCompletoCSV = (dataset) => {
        if (!dataset) return;

        // Garante que aspas, quebras de linha e ponto-e-vírgula não quebrem o CSV
        const escaparCelulaCSV = (valor) => {
            const texto = String(valor ?? '');
            return `"${texto.replace(/"/g, '""')}"`;
        };

        try {
            // Separa o id do IndexedDB para não gerar conflito em uma futura importação
            const { id, ...restoDoDataset } = dataset;

            // Monta o objeto final com metadados de versão para validação futura
            const payloadExportacao = {
                _meta: {
                    formato: 'climalens_json_csv',
                    versao: 1,
                    exportadoEm: new Date().toISOString(),
                    idOriginal: id ?? null
                },
                ...restoDoDataset
            };

            // Converte cada chave do objeto em uma linha: "chave";"valor_em_json"
            const linhas = [
                'chave;valor_json',
                ...Object.entries(payloadExportacao).map(
                    ([chave, valor]) =>
                        `${escaparCelulaCSV(chave)};${escaparCelulaCSV(JSON.stringify(valor))}`
                )
            ];

            // Adiciona BOM UTF-8 para compatibilidade com acentos no Excel/sistemas
            const BOM = '\uFEFF';
            const blob = new Blob([BOM + linhas.join('\r\n')], {
                type: 'text/csv;charset=utf-8;'
            });

            // Dispara o download do arquivo
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            const nomeSanitizado = (dataset.nome || 'repositorio')
                .trim()
                .replace(/[^\w\-À-ÿ]+/g, '_');

            link.href = url;
            link.download = `ClimaLens_${nomeSanitizado}_completo.csv`;

            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);

            // Anuncia sucesso para leitores de tela (região aria-live)
            setStatusExportacao(
                t('resultsPage.exportCsvSuccess', { name: dataset.nome })
            );
        } catch (erro) {
            console.error('Erro ao exportar CSV completo:', erro);
            setStatusExportacao(
                t('resultsPage.exportCsvError', { name: dataset.nome })
            );
        }
    };

    // Reseta estados ao clicar no menu lateral principal da aplicação
    useEffect(() => {
        setDatasetAtivo(null);
        setVariavelSelecionada(null);
        setParSelecionado(null);
        setModoVisao('microclimas');
        setDrawerCronbachAberto(false);
        setFiltroPermanova('significativas');
        setFiltroPostHoc('significativas');
        setFiltroParesInteracao('significativas');
        setFiltroPostHocInteracao('significativas');
        setFiltrosGerais({});
        setStatusExportacao('');
        setDatasetParaImprimir(null);
    }, [location.key]);

    // Fecha a gaveta do Alfa de Cronbach ao pressionar Escape
    useEffect(() => {
        if (!drawerCronbachAberto) return;
        const handleKeyDown = (event) => {
            if (event.key === 'Escape') {
                setDrawerCronbachAberto(false);
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [drawerCronbachAberto]);

    const repositoriosProcessados = datasets?.filter(d => d.estadoProcessamento?.resultadosGerais) || [];

    const resultados = datasetAtivo?.estadoProcessamento?.resultadosGerais;
    const demografia = resultados?.demografia || {};
    const dimensoes = resultados?.dimensoes_avaliadas || [];
    const mediaGeral = resultados?.media_geral || {};
    const panoramaGeral = resultados?.panorama_geral || null;
    const perfisRespondentes = resultados?.perfis_respondentes || [];
    const modeloAditivo = resultados?.modelo_aditivo || null;
    const interacoes2a2 = resultados?.interacoes_2a2 || [];

    // Opções de cálculo do Clima Geral (com fallback seguro para repositórios antigos)
    const opcoesCalculo = resultados?.opcoes_calculo || datasetAtivo?.estadoProcessamento?.opcoesCalculo || {};
    const metodoMediaGeral = opcoesCalculo.metodoMedia || 'respondente';
    const metodoPercentualGeral = opcoesCalculo.metodoPercentual || 'pomp';

    // Cálculos dinâmicos para o Palco 2 (Visão Geral com Filtros Cruzados)
    const dadosVisaoGeral = useMemo(() => {
        if (!resultados) return null;

        const filtrosAtivos = Object.entries(filtrosGerais).filter(([_, valor]) => valor && valor !== 'TODOS');
        const temFiltro = filtrosAtivos.length > 0;
        const totalBaseGeral = resultados.total_populacao_geral ?? resultados.total_populacao;
        const mediasRefGeral = resultados.media_geral_clima || mediaGeral;

        if (!temFiltro && panoramaGeral?.estatisticas_dimensoes) {
            return {
                n: totalBaseGeral,
                total: totalBaseGeral,
                temFiltro: false,
                mediaGlobal: Number((panoramaGeral.media_global ?? 0).toFixed(2)),
                percentualGlobal: Number((panoramaGeral.percentual_global ?? 0).toFixed(1)),
                diferencaPerc: 0,
                statsDim: panoramaGeral.estatisticas_dimensoes,
                mediasRefGeral
            };
        }

        if (perfisRespondentes.length > 0) {
            const filtrados = perfisRespondentes.filter(resp =>
                filtrosAtivos.every(([col, val]) => resp[col] === val)
            );

            const nFiltrado = filtrados.length;
            const statsDim = {};
            let mediaGlobalFiltrada = 0;

            if (metodoMediaGeral === 'itens_dimensao') {
                let somaTotalGlobal = 0;
                let pesoTotalGlobal = 0;

                dimensoes.forEach(dim => {
                    let somaDim = 0;
                    let ssDim = 0;
                    let pesoDim = 0;
                    let nRespValidosDim = 0;

                    filtrados.forEach(r => {
                        const nota = r[dim];
                        if (nota !== null && nota !== undefined && !Number.isNaN(Number(nota))) {
                            const peso = r._pesos?.[dim] ?? 1;
                            const soma = r._somas?.[dim] ?? (Number(nota) * peso);
                            const ss = r._ss?.[dim] ?? (Math.pow(Number(nota), 2) * peso);

                            if (peso > 0) {
                                somaDim += soma;
                                ssDim += ss;
                                pesoDim += peso;
                                nRespValidosDim += 1;
                            }
                        }
                    });

                    somaTotalGlobal += somaDim;
                    pesoTotalGlobal += pesoDim;

                    if (pesoDim > 0) {
                        const media = somaDim / pesoDim;
                        const variancia = pesoDim > 1
                            ? Math.max(0, (ssDim - (Math.pow(somaDim, 2) / pesoDim)) / (pesoDim - 1))
                            : 0;
                        statsDim[dim] = {
                            media: Number(media.toFixed(2)),
                            dp: Number(Math.sqrt(variancia).toFixed(2)),
                            n_validos: nRespValidosDim,
                            n_respostas_itens: pesoDim,
                            percentual: Number(calcularPercentualClima(media, metodoPercentualGeral).toFixed(1))
                        };
                    } else {
                        statsDim[dim] = { media: 0, dp: 0, n_validos: 0, n_respostas_itens: 0, percentual: 0 };
                    }
                });

                mediaGlobalFiltrada = pesoTotalGlobal > 0
                    ? Number((somaTotalGlobal / pesoTotalGlobal).toFixed(2))
                    : 0;
            } else {
                const mediasIndividuaisValidas = [];

                dimensoes.forEach(dim => {
                    const valoresValidos = filtrados
                        .map(r => r[dim])
                        .filter(v => v !== null && v !== undefined && !Number.isNaN(Number(v)))
                        .map(Number);

                    const nDim = valoresValidos.length;
                    if (nDim > 0) {
                        const media = valoresValidos.reduce((a, b) => a + b, 0) / nDim;
                        const variancia = nDim > 1
                            ? valoresValidos.reduce((acc, val) => acc + Math.pow(val - media, 2), 0) / (nDim - 1)
                            : 0;
                        statsDim[dim] = {
                            media: Number(media.toFixed(2)),
                            dp: Number(Math.sqrt(variancia).toFixed(2)),
                            n_validos: nDim,
                            percentual: Number(calcularPercentualClima(media, metodoPercentualGeral).toFixed(1))
                        };
                    } else {
                        statsDim[dim] = { media: 0, dp: 0, n_validos: 0, percentual: 0 };
                    }
                });

                filtrados.forEach(r => {
                    const notasValidasResp = dimensoes
                        .map(d => r[d])
                        .filter(v => v !== null && v !== undefined && !Number.isNaN(Number(v)))
                        .map(Number);

                    if (notasValidasResp.length > 0) {
                        const mediaResp = notasValidasResp.reduce((a, b) => a + b, 0) / notasValidasResp.length;
                        mediasIndividuaisValidas.push(mediaResp);
                    }
                });

                mediaGlobalFiltrada = mediasIndividuaisValidas.length > 0
                    ? Number((mediasIndividuaisValidas.reduce((a, b) => a + b, 0) / mediasIndividuaisValidas.length).toFixed(2))
                    : 0;
            }

            const percGlobalFiltrado = mediaGlobalFiltrada > 0
                ? Number(calcularPercentualClima(mediaGlobalFiltrada, metodoPercentualGeral).toFixed(1))
                : 0;

            const percBase = panoramaGeral?.percentual_global ?? Number(
                calcularPercentualClima(
                    Object.values(mediasRefGeral).reduce((a, b) => a + b, 0) / (dimensoes.length || 1),
                    metodoPercentualGeral
                ).toFixed(1)
            );

            return {
                n: nFiltrado,
                total: totalBaseGeral,
                temFiltro,
                mediaGlobal: mediaGlobalFiltrada,
                percentualGlobal: percGlobalFiltrado,
                diferencaPerc: Number((percGlobalFiltrado - percBase).toFixed(1)),
                statsDim,
                mediasRefGeral
            };
        }

        const statsFallback = {};
        dimensoes.forEach(dim => {
            const m = mediasRefGeral[dim] || 0;
            statsFallback[dim] = {
                media: m,
                dp: 0,
                n_validos: totalBaseGeral,
                percentual: Number(calcularPercentualClima(m, metodoPercentualGeral).toFixed(1))
            };
        });
        const mGlobal = dimensoes.length > 0 ? Object.values(mediasRefGeral).reduce((a, b) => a + b, 0) / dimensoes.length : 0;

        return {
            n: totalBaseGeral,
            total: totalBaseGeral,
            temFiltro: false,
            mediaGlobal: Number(mGlobal.toFixed(2)),
            percentualGlobal: Number(calcularPercentualClima(mGlobal, metodoPercentualGeral).toFixed(1)),
            diferencaPerc: 0,
            statsDim: statsFallback,
            mediasRefGeral
        };
    }, [resultados, filtrosGerais, perfisRespondentes, dimensoes, mediaGeral, panoramaGeral, metodoMediaGeral, metodoPercentualGeral]);

    // VISÃO DE SELEÇÃO DE REPOSITÓRIOS
    if (!datasetAtivo) {
        return (
            <>
                <div className="space-y-8 print:hidden">
                    <h1 className="text-2xl font-bold flex items-center gap-2 text-slate-900" style={{ color: COR_PRIMARIA }}>
                        <BarChart2 className="text-sky-800" aria-hidden="true" />
                        <span>{t('resultsPage.pageTitle')}</span>
                    </h1>
                    <p className="text-sm text-slate-600">
                        {t('resultsPage.selectRepoDescription')}
                    </p>
                    <div role="status" aria-live="polite" className="sr-only">
                        {statusExportacao}
                    </div>
                    <div aria-live="polite">
                        {!datasets ? (
                            <p className="text-sm text-slate-500">{t('resultsPage.loading')}</p>
                        ) : repositoriosProcessados.length === 0 ? (
                            <div className="text-center py-10 bg-white border border-gray-200 rounded-xl border-dashed">
                                <FileSpreadsheet className="mx-auto h-12 w-12 text-slate-400 mb-3" aria-hidden="true" />
                                <p className="text-sm text-slate-500">{t('resultsPage.emptyRepos')}</p>
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                                {repositoriosProcessados.map((dataset) => {
                                    const res = dataset.estadoProcessamento.resultadosGerais.demografia || {};
                                    const qtdSig = Object.values(res).filter(v => v.significativo).length;
                                    return (
                                        <div
                                            key={dataset.id}
                                            className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm hover:shadow-md hover:border-sky-400 transition-all group flex flex-col justify-between"
                                        >
                                            <div>
                                                <h2 className="font-bold text-lg truncate group-hover:text-sky-800 text-slate-900" style={{ color: COR_PRIMARIA }}>
                                                    {dataset.nome}
                                                </h2>
                                                <p className="text-sm text-slate-500 mt-2">
                                                    {t('resultsPage.provenImpactCount', { count: qtdSig })}
                                                </p>
                                            </div>
                                            <div className="mt-4 pt-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setDatasetAtivo(dataset);
                                                        setVariavelSelecionada(null);
                                                        setParSelecionado(null);
                                                        setModoVisao('microclimas');
                                                        setFiltrosGerais({});
                                                    }}
                                                    aria-label={`${t('resultsPage.openPanels')}: ${dataset.nome}`}
                                                    className="inline-flex items-center text-sm font-semibold text-sky-800 hover:text-sky-950 focus:outline-none focus:ring-2 focus:ring-sky-400 rounded"
                                                >
                                                    <span>{t('resultsPage.openPanels')}</span>
                                                    <BarChart2 size={16} className="ml-1" aria-hidden="true" />
                                                </button>

                                                <div
                                                    role="group"
                                                    aria-label={t('resultsPage.exportActionsGroup', { name: dataset.nome })}
                                                    className="flex items-center gap-1.5"
                                                >
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setStatusExportacao(t('resultsPage.exportPdfStarted', { name: dataset.nome }));
                                                            setDatasetParaImprimir(dataset);
                                                        }}
                                                        title={t('resultsPage.downloadPdfTitle')}
                                                        aria-label={`${t('resultsPage.downloadPdfTitle')}: ${dataset.nome}`}
                                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-gray-100 hover:bg-sky-50 hover:text-sky-800 border border-gray-200 hover:border-sky-300 rounded-md transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
                                                    >
                                                        <FileText size={14} aria-hidden="true" />
                                                        <span>{t('resultsPage.downloadPdf')}</span>
                                                    </button>

                                                    <button
                                                        type="button"
                                                        onClick={() => exportarDatasetCompletoCSV(dataset)}
                                                        title={t('resultsPage.downloadCsvTitle')}
                                                        aria-label={`${t('resultsPage.downloadCsvTitle')}: ${dataset.nome}`}
                                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-gray-100 hover:bg-sky-50 hover:text-sky-800 border border-gray-200 hover:border-sky-300 rounded-md transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
                                                    >
                                                        <Download size={14} aria-hidden="true" />
                                                        <span>{t('resultsPage.downloadCsv')}</span>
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
                {datasetParaImprimir && (
                    <div className="hidden print:block">
                        <RelatorioPDF dataset={datasetParaImprimir} />
                    </div>
                )}
            </>
        );
    }

    // Separação de variáveis significativas e sem impacto
    const variaveisSignificativas = Object.entries(demografia)
        .filter(([_, dados]) => dados.significativo)
        .sort((a, b) => b[1].r2 - a[1].r2);

    const variaveisInsignificantes = Object.entries(demografia)
        .filter(([_, dados]) => !dados.significativo)
        .sort((a, b) => (b[1].r2 || 0) - (a[1].r2 || 0));

    const variavelAtual = (variavelSelecionada && demografia[variavelSelecionada])
        ? variavelSelecionada
        : (variaveisSignificativas[0]?.[0] || null);

    const dadosAtivos = variavelAtual ? demografia[variavelAtual] : null;

    // Separação de pares viáveis, significativos (FDR < 0,05) e inviáveis (Etapa 3)
    const paresViaveis = interacoes2a2.filter(p => p.viavel);
    const paresInviaveis = interacoes2a2.filter(p => !p.viavel);
    const paresSignificativos = paresViaveis.filter(p => p.interacao?.significativa);

    const paresExibidos = filtroParesInteracao === 'todas'
        ? paresViaveis
        : paresSignificativos;

    const parAtual = (parSelecionado && paresExibidos.find(p => p.par === parSelecionado))
        || paresExibidos[0]
        || null;

    const ticksEscalaGeometrica = [1, 8, 27, 64, 125, 216];

    // Radar de Microclimas (Palco 1)
    const dadosRadarMicroclimas = dadosAtivos ? dimensoes.map(dim => {
        const linha = {
            dimensao: dim,
            'Média Geral_real': mediaGeral[dim],
            'Média Geral': Math.pow(mediaGeral[dim] || 1, 3)
        };
        dadosAtivos.categorias.forEach(cat => {
            const notaReal = dadosAtivos.medias[cat]?.[dim] || 0;
            linha[`${cat}_real`] = notaReal;
            linha[cat] = Math.pow(notaReal, 3);
        });
        return linha;
    }) : [];

    // Radar da Visão Geral (Palco 2)
    const dadosRadarGeral = dadosVisaoGeral ? dimensoes.map(dim => {
        const notaGeral = dadosVisaoGeral.mediasRefGeral?.[dim] || 0;
        const notaRecorte = dadosVisaoGeral.statsDim[dim]?.media || 0;
        return {
            dimensao: dim,
            'Geral_real': notaGeral,
            'Geral': Math.pow(notaGeral || 1, 3),
            'Recorte Selecionado_real': notaRecorte,
            'Recorte Selecionado': Math.pow(notaRecorte || 1, 3)
        };
    }) : [];

    // Radar de Interações 2x2 (Palco 4)
    const subgruposParAtual = parAtual ? Object.entries(parAtual.subgrupos || {}) : [];
    const dadosRadarInteracao = parAtual ? dimensoes.map(dim => {
        const linha = {
            dimensao: dim,
            'Média Geral_real': mediaGeral[dim],
            'Média Geral': Math.pow(mediaGeral[dim] || 1, 3)
        };
        subgruposParAtual.forEach(([nomeSub, infoSub]) => {
            const notaReal = infoSub.medias?.[dim] || 0;
            linha[`${nomeSub}_real`] = notaReal;
            linha[nomeSub] = Math.pow(notaReal, 3);
        });
        return linha;
    }) : [];

    const formatarPValor = (val) => {
        if (val === undefined || val === null) return '-';
        if (val < 0.001) return t('resultsPage.pValueLessThan');
        return val.toFixed(3).replace('.', ',');
    };

    const CustomTooltip = ({ active, payload, label, metodoPerc = 'pomp' }) => {
        if (active && payload && payload.length) {
            return (
                <div className="bg-white p-3 border border-gray-200 rounded-lg shadow-lg min-w-[170px]">
                    <p className="font-bold text-slate-900 mb-2 border-b pb-1 text-xs">{label}</p>
                    <div className="space-y-1.5">
                        {payload.map((entry, index) => {
                            const valorReal = entry.payload[`${entry.dataKey}_real`];
                            const valorBase = valorReal !== undefined ? valorReal : Math.cbrt(entry.value);
                            const percentual = calcularPercentualClima(valorBase, metodoPerc).toFixed(1).replace('.', ',');
                            const notaFormatada = Number(valorBase).toFixed(2).replace('.', ',');

                            return (
                                <div key={index} className="flex items-center justify-between gap-4 text-xs">
                                    <div className="flex items-center gap-1.5">
                                        <span aria-hidden="true" className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: entry.color }} />
                                        <span className="text-slate-600 font-medium">{entry.name}:</span>
                                    </div>
                                    <span className="font-bold" style={{ color: entry.color }}>
                                        {percentual}% <span className="text-slate-400 font-normal">({notaFormatada})</span>
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                </div>
            );
        }
        return null;
    };

    // Lista filtrada de Post-Hoc para o Palco 1
    const listaPostHocOrdenada = dadosAtivos
        ? Object.entries(dadosAtivos.post_hoc || {})
            .sort((a, b) => a[1].p_fdr - b[1].p_fdr)
            .filter(([_, stats]) => filtroPostHoc === 'todas' ? true : stats.significativo)
        : [];

    const qtdPostHocSig = dadosAtivos
        ? Object.values(dadosAtivos.post_hoc || {}).filter(s => s.significativo).length
        : 0;

    // Lista filtrada de Post-Hoc para o Palco 4 (Interações 2x2)
    const totalPostHocInteracao = parAtual?.post_hoc ? Object.keys(parAtual.post_hoc).length : 0;

    const qtdPostHocInteracaoSig = parAtual?.post_hoc
        ? Object.values(parAtual.post_hoc).filter(s => s.significativo).length
        : 0;

    const listaPostHocInteracaoOrdenada = parAtual?.post_hoc
        ? Object.entries(parAtual.post_hoc)
            .sort((a, b) => a[1].p_fdr - b[1].p_fdr)
            .filter(([_, stats]) => filtroPostHocInteracao === 'todas' ? true : stats.significativo)
        : [];

    // Opções de filtros para o Palco 2 (apenas variáveis com >= 1 categorias reais)
    const opcoesFiltrosDisponiveis = Object.entries(panoramaGeral?.opcoes_filtros || {})
        .filter(([_, opcoes]) => opcoes && opcoes.length >= 1);

    // Títulos e subtítulos dinâmicos
    const titulosVisao = {
        microclimas: {
            titulo: t('resultsPage.views.microclimasTitle'),
            subtitulo: t('resultsPage.views.microclimasSubtitle')
        },
        geral: {
            titulo: t('resultsPage.views.geralTitle'),
            subtitulo: t('resultsPage.views.geralSubtitle')
        },
        aditivo: {
            titulo: t('resultsPage.views.aditivoTitle'),
            subtitulo: t('resultsPage.views.aditivoSubtitle')
        },
        interacoes: {
            titulo: t('resultsPage.views.interacoesTitle'),
            subtitulo: t('resultsPage.views.interacoesSubtitle')
        }
    };

    return (
        <div className="space-y-6 pb-12 relative">

            {/* 1. CABEÇALHO COMPACTO COM NAVEGAÇÃO PROGRESSIVA */}
            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <button
                        type="button"
                        onClick={() => setDatasetAtivo(null)}
                        className="p-2 bg-gray-100 hover:bg-gray-200 text-slate-700 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
                        title={t('resultsPage.backToReposTitle')}
                        aria-label={t('resultsPage.backToReposTitle')}
                    >
                        <ArrowLeft size={18} aria-hidden="true" />
                    </button>
                    <div>
                        <div className="flex items-center gap-2.5 flex-wrap">
                            <h1 className="text-xl font-bold text-sky-800">{datasetAtivo.nome}</h1>
                        </div>
                    </div>
                </div>

                {/* Controles de Visão e Auditoria Discreta */}
                <div className="flex flex-wrap items-center gap-2">
                    {/* Alternador de Palco */}
                    <div
                        role="group"
                        aria-label={t('resultsPage.pageTitle')}
                        className="inline-flex flex-wrap p-1 bg-gray-100 rounded-lg border border-gray-200 gap-0.5"
                    >
                        <button
                            type="button"
                            aria-pressed={modoVisao === 'geral'}
                            onClick={() => setModoVisao('geral')}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all focus:outline-none focus:ring-2 focus:ring-sky-400 ${modoVisao === 'geral'
                                ? 'bg-white text-sky-800 shadow-sm'
                                : 'text-slate-600 hover:text-slate-900'
                                }`}
                        >
                            <Cloud size={14} aria-hidden="true" />
                            <span>{t('resultsPage.viewOrganizationalClimate')}</span>
                        </button>
                        <button
                            type="button"
                            aria-pressed={modoVisao === 'microclimas'}
                            onClick={() => setModoVisao('microclimas')}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all focus:outline-none focus:ring-2 focus:ring-sky-400 ${modoVisao === 'microclimas'
                                ? 'bg-white text-sky-800 shadow-sm'
                                : 'text-slate-600 hover:text-slate-900'
                                }`}
                        >
                            <UserGroup size={14} aria-hidden="true" />
                            <span>{t('resultsPage.viewGroupClimate')}</span>
                        </button>
                        <button
                            type="button"
                            aria-pressed={modoVisao === 'aditivo'}
                            onClick={() => setModoVisao('aditivo')}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all focus:outline-none focus:ring-2 focus:ring-sky-400 ${modoVisao === 'aditivo'
                                ? 'bg-white text-sky-800 shadow-sm'
                                : 'text-slate-600 hover:text-slate-900'
                                }`}
                        >
                            <PlusCircle size={14} aria-hidden="true" />
                            <span>{t('resultsPage.viewGlobalModel')}</span>
                        </button>
                        <button
                            type="button"
                            aria-pressed={modoVisao === 'interacoes'}
                            onClick={() => setModoVisao('interacoes')}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all focus:outline-none focus:ring-2 focus:ring-sky-400 ${modoVisao === 'interacoes'
                                ? 'bg-white text-sky-800 shadow-sm'
                                : 'text-slate-600 hover:text-slate-900'
                                }`}
                        >
                            <Network size={14} aria-hidden="true" />
                            <span>{t('resultsPage.viewInteractions')}</span>
                        </button>
                    </div>

                    {/* Link Discreto para Gaveta do Alfa de Cronbach */}
                    {resultados.alfa_cronbach && (
                        <button
                            type="button"
                            aria-expanded={drawerCronbachAberto}
                            aria-controls="cronbach-drawer"
                            onClick={() => setDrawerCronbachAberto(true)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 hover:text-sky-800 hover:bg-sky-50 border border-gray-200 hover:border-sky-200 transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
                            title={t('resultsPage.cronbachTooltip')}
                        >
                            <Blocks size={15} className="text-sky-800" aria-hidden="true" />
                            <span>{t('resultsPage.cronbachButton')}</span>
                        </button>
                    )}
                </div>
            </div>

            {/* TÍTULO DINÂMICO DA VISÃO ATIVA */}
            <div className="px-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                    <h2 className="text-2xl font-bold text-slate-900 tracking-tight">
                        {titulosVisao[modoVisao]?.titulo}
                    </h2>
                    <p className="text-sm text-slate-500 mt-0.5">
                        {titulosVisao[modoVisao]?.subtitulo}
                    </p>
                </div>

                {/* Indicador do método ativo quando na aba Geral */}
                {modoVisao === 'geral' && (
                    <div className="inline-flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 self-start sm:self-center">
                        <span>
                            <strong>{t('resultsPage.activeMeansPrefix')}</strong> {metodoMediaGeral === 'itens_dimensao' ? t('resultsPage.activeWeightedMean') : t('resultsPage.activeRespondentMean')}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">•</span>
                        <span>
                            <strong>{t('resultsPage.activeScalePrefix')}</strong> {metodoPercentualGeral === 'proporcional' ? t('resultsPage.activeDirectScale') : t('resultsPage.activePompScale')}
                        </span>
                    </div>
                )}
            </div>

            {/* ===================================================================== */}
            {/* PALCO 1: BUSCA POR MICROCLIMAS ( FOCO PRINCIPAL DA DISSERTAÇÃO )      */}
            {/* ===================================================================== */}
            {modoVisao === 'microclimas' && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-600 leading-relaxed">
                    <p className="font-semibold text-slate-800 mb-1.5">{t('resultsPage.howToInterpretTitle')}</p>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <p>{t('resultsPage.interpretMicroclimas1')}</p>
                        <p>{t('resultsPage.interpretMicroclimas2')}</p>
                        <p>{t('resultsPage.interpretMicroclimas3')}</p>
                    </div>
                </div>
            )}
            {modoVisao === 'microclimas' && (
                variaveisSignificativas.length === 0 ? (
                    <div className="bg-white p-8 rounded-xl border border-gray-200 text-center shadow-sm">
                        <ShieldCheck size={48} className="mx-auto text-emerald-600 mb-4" aria-hidden="true" />
                        <h2 className="text-xl font-bold text-slate-900 mb-2">{t('resultsPage.homogeneousClimateTitle')}</h2>
                        <p className="text-sm text-slate-600 max-w-lg mx-auto">
                            {t('resultsPage.homogeneousClimateDescription')}
                        </p>
                    </div>
                ) : (
                    <div className="space-y-6">

                        {/* LINHA 1: PERMANOVA E VALIDAÇÃO ESTATÍSTICA LADO A LADO */}
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
                            {/* CARD 1: LISTA DE VARIÁVEIS COM E SEM IMPACTO */}
                            <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm space-y-3.5 h-full">
                                <div className="flex items-center justify-between gap-2">
                                    <h2 className="text-lg font-bold text-slate-900">{t('resultsPage.permanovaHeading')}</h2>
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-sky-50 text-sky-800 border border-sky-200">
                                        <Users size={13} aria-hidden="true" />
                                        <span>{t('resultsPage.validRespondentsBadge', { count: resultados.total_populacao })}</span>
                                    </span>
                                </div>

                                {variaveisInsignificantes.length > 0 && (
                                    <div role="group" aria-label={t('resultsPage.permanovaHeading')} className="inline-flex p-0.5 bg-gray-100 rounded-lg border border-gray-200">
                                        <button
                                            type="button"
                                            aria-pressed={filtroPermanova === 'todas'}
                                            onClick={() => setFiltroPermanova('todas')}
                                            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 ${filtroPermanova === 'todas' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                                                }`}
                                        >
                                            {t('resultsPage.filterAll', { count: Object.keys(demografia).length })}
                                        </button>
                                        <button
                                            type="button"
                                            aria-pressed={filtroPermanova === 'significativas'}
                                            onClick={() => setFiltroPermanova('significativas')}
                                            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 ${filtroPermanova === 'significativas' ? 'bg-white text-sky-800 shadow-sm' : 'text-slate-600'
                                                }`}
                                        >
                                            {t('resultsPage.filterSignificant', { count: variaveisSignificativas.length })}
                                        </button>
                                    </div>
                                )}
                                <div className="flex items-center justify-between pt-1">
                                    <h3 className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
                                        {t('resultsPage.significantVarsHeading')}
                                    </h3>
                                    <span className="text-xs font-semibold text-sky-800 bg-sky-50 px-2 py-0.5 rounded-full">
                                        {variaveisSignificativas.length}
                                    </span>
                                </div>

                                <div className="space-y-2.5">
                                    {variaveisSignificativas.map(([nome, dados]) => {
                                        const selecionada = variavelAtual === nome;
                                        return (
                                            <button
                                                key={nome}
                                                type="button"
                                                aria-pressed={selecionada}
                                                onClick={() => setVariavelSelecionada(nome)}
                                                className={`w-full text-left p-3.5 rounded-xl border cursor-pointer transition-all focus:outline-none focus:ring-2 focus:ring-sky-400 ${selecionada
                                                    ? 'bg-sky-200 border-sky-500 shadow-sm ring-1 ring-sky-400'
                                                    : 'bg-gray-100 border-gray-300 hover:border-sky-300 hover:bg-gray-200'
                                                    }`}
                                            >
                                                <div className="flex justify-between items-start gap-2 mb-1.5">
                                                    <span className={`font-semibold text-sm leading-snug block ${selecionada ? 'text-sky-900' : 'text-slate-800'}`}>
                                                        {nome}
                                                    </span>
                                                    <span className="text-xs font-bold px-2 py-0.5 rounded bg-sky-200 text-sky-900 shrink-0">
                                                        {(dados.r2 * 100).toFixed(1).replace('.', ',')}% R²
                                                    </span>
                                                </div>
                                                <div className="flex items-center justify-between text-[11px] text-slate-600">
                                                    <span>p = {formatarPValor(dados.p_permanova)}</span>
                                                    {dados.n_utilizado !== undefined && (
                                                        <span>
                                                            {dados.n_omitidos > 0
                                                                ? t('resultsPage.sampleSizeWithOmittedInline', { n: dados.n_utilizado, omitted: dados.n_omitidos })
                                                                : t('resultsPage.sampleSizeInline', { n: dados.n_utilizado })}
                                                        </span>
                                                    )}
                                                </div>
                                            </button>
                                        );
                                    })}
                                </div>

                                {/* Lista de Variáveis Sem Impacto ou Sem Variação (exibida apenas em 'todas') */}
                                {filtroPermanova === 'todas' && variaveisInsignificantes.length > 0 && (
                                    <div className="pt-4 mt-2 border-t border-gray-100">
                                        <div className="flex items-center justify-between mb-2.5">
                                            <h3 className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
                                                {t('resultsPage.nonSignificantVarsHeading')}
                                            </h3>
                                            <span className="text-xs font-medium text-slate-600 bg-gray-100 px-2 py-0.5 rounded-full">
                                                {variaveisInsignificantes.length}
                                            </span>
                                        </div>

                                        <div className="space-y-2">
                                            {variaveisInsignificantes.map(([nome, dados]) => (
                                                <div
                                                    key={nome}
                                                    className="p-2.5 bg-gray-50 rounded-lg border border-gray-100 flex justify-between items-center gap-2"
                                                >
                                                    <div>
                                                        <span className="text-xs font-medium text-slate-700">{nome}</span>
                                                        {dados.motivo_exclusao ? (
                                                            <p className="text-[11px] text-sky-800 mt-0.5">{dados.motivo_exclusao}</p>
                                                        ) : (
                                                            <p className="text-[11px] text-slate-500 mt-0.5">
                                                                p = {formatarPValor(dados.p_permanova)}
                                                                {dados.n_utilizado !== undefined && (
                                                                    <> • {dados.n_omitidos > 0
                                                                        ? t('resultsPage.sampleSizeWithOmittedInline', { n: dados.n_utilizado, omitted: dados.n_omitidos })
                                                                        : t('resultsPage.sampleSizeInline', { n: dados.n_utilizado })}</>
                                                                )}
                                                            </p>
                                                        )}
                                                    </div>
                                                    <span className="shrink-0 font-mono text-xs text-slate-600">
                                                        {dados.motivo_exclusao ? t('resultsPage.notAvailable') : `${(dados.r2 * 100).toFixed(1).replace('.', ',')}% R²`}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* CARD 2: MÉTRICAS MULTIVARIADAS DA VARIÁVEL SELECIONADA */}
                            {dadosAtivos && (
                                <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm h-full flex flex-col gap-5">
                                    <div className="border-b border-gray-100 pb-2.5 shrink-0">
                                        <h2 className="text-lg font-bold text-slate-900">
                                            {t('resultsPage.statisticalValidationTitle')}
                                        </h2>
                                        <h3 className="text-sm font-medium text-slate-600 truncate mt-0.5" title={variavelAtual}>
                                            {variavelAtual}
                                        </h3>
                                    </div>

                                    <div className="flex-1 flex flex-col gap-3.5">
                                        {/* R² e PERMANOVA lado a lado */}
                                        <div className="grid grid-cols-2 gap-3 flex-1">
                                            <div className="p-4 rounded-lg bg-slate-50 border border-slate-100 flex flex-col justify-center">
                                                <p className="text-xs font-medium text-slate-600">{t('resultsPage.explanationR2Label')}</p>
                                                <p className="text-2xl font-bold text-sky-800 mt-1">
                                                    {(dadosAtivos.r2 * 100).toFixed(1).replace('.', ',')}%
                                                </p>
                                                <p className="text-[11px] text-slate-500 mt-0.5">{t('resultsPage.varianceSublabel')}</p>
                                            </div>

                                            <div className="p-4 rounded-lg bg-slate-50 border border-slate-100 flex flex-col justify-center">
                                                <p className="text-xs font-medium text-slate-600">{t('resultsPage.permanovaHeading')}</p>
                                                <p className="text-lg font-bold text-slate-900 font-mono mt-1">
                                                    p = {formatarPValor(dadosAtivos.p_permanova)}
                                                </p>
                                                <p className="text-[11px] text-slate-500 mt-0.5">{t('resultsPage.permutationsLabel', { count: (resultados.n_permutacoes || 999).toLocaleString('pt-BR') })}</p>
                                            </div>
                                        </div>

                                        {/* PERMDISP ocupando a largura do card */}
                                        <div className="mt-4 p-4 rounded-lg border bg-slate-50 border-sky-200 flex-1 flex flex-col justify-center gap-1.5">
                                            <div className="flex items-center justify-between text-xs font-medium">
                                                <span className="text-slate-600">
                                                    {t('resultsPage.permdispValidationLabel')}
                                                </span>
                                                <span className="font-mono text-xs font-semibold text-sky-800">
                                                    p = {formatarPValor(dadosAtivos.p_permdisp)}
                                                </span>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                {dadosAtivos.dispersao_diferente ? (
                                                    <>
                                                        <AlertTriangle size={16} className="text-sky-800 shrink-0" aria-hidden="true" />
                                                        <span className="text-sm font-semibold text-sky-800">{t('resultsPage.mixedEffectLabel')}</span>
                                                    </>
                                                ) : (
                                                    <>
                                                        <CheckCircle size={16} className="text-sky-800 shrink-0" aria-hidden="true" />
                                                        <span className="text-sm font-semibold text-sky-800">{t('resultsPage.structuralShiftLabel')}</span>
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* LINHAS 2 E 3: RADAR E POST-HOC EM LARGURA TOTAL */}
                        {dadosAtivos && (
                            <div className="space-y-6">

                                {/* RADAR COMPARATIVO DOS GRUPOS */}
                                <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
                                    <h2 className="text-lg font-bold text-slate-900">
                                        {t('resultsPage.groupClimateProfileTitle')}
                                    </h2>
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2">
                                        <div>
                                            <h3 className="text-base font-bold text-slate-900">
                                                <span className="font-medium text-slate-600">{variavelAtual}</span>
                                            </h3>
                                        </div>
                                        {dadosAtivos.contagens && (
                                            <div className="flex flex-wrap gap-1.5">
                                                {dadosAtivos.categorias.map((cat, idx) => (
                                                    <span
                                                        key={cat}
                                                        className="text-xs px-2.5 py-0.5 rounded-full bg-gray-50 border border-gray-200 text-slate-600 font-medium"
                                                    >
                                                        <span aria-hidden="true" className="inline-block w-2 h-2 rounded-full mr-1" style={{ backgroundColor: CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length] }} />
                                                        {cat}: <strong className="font-semibold text-slate-800">{dadosAtivos.contagens[cat] ?? '-'}</strong>
                                                    </span>
                                                ))}
                                            </div>
                                        )}
                                        {dadosAtivos.categorias_omitidas && Object.keys(dadosAtivos.categorias_omitidas).length > 0 && (
                                            <div className="mt-2 mb-1 px-3 py-2 rounded-lg bg-sky-50/70 border border-sky-200 text-xs text-sky-900 flex items-start gap-2">
                                                <AlertTriangle size={14} className="text-sky-700 shrink-0 mt-0.5" aria-hidden="true" />
                                                <div>
                                                    <span className="font-semibold">
                                                        {t('resultsPage.omittedCategoriesPrefix')}
                                                    </span>{' '}
                                                    {Object.entries(dadosAtivos.categorias_omitidas)
                                                        .map(([cat, n]) => `${cat} (${t('resultsPage.sampleSizeInline', { n })})`)
                                                        .join(', ')}
                                                    .{' '}
                                                    <span className="text-sky-800">
                                                        {t('resultsPage.omittedCategoriesSuffix', { n: dadosAtivos.n_utilizado })}
                                                    </span>
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    <div className="h-[740px] w-full mt-2" role="region" aria-label={`${t('resultsPage.groupClimateProfileTitle')}: ${variavelAtual}`}>
                                        <ResponsiveContainer width="100%" height="100%">
                                            <RadarChart cx="50%" cy="50%" outerRadius="72%" data={dadosRadarMicroclimas}>
                                                <PolarGrid stroke="#e5e7eb" gridType="circle" />
                                                <PolarAngleAxis dataKey="dimensao" tick={{ fill: '#334155', fontSize: 11 }} />
                                                <PolarRadiusAxis
                                                    angle={30}
                                                    domain={[1, 216]}
                                                    ticks={ticksEscalaGeometrica}
                                                    tickFormatter={(val) => `${calcularPOMP(Math.cbrt(val)).toFixed(0)}%`}
                                                    tick={{ fill: '#64748b', fontSize: 10, fontWeight: 500 }}
                                                />
                                                <RechartsTooltip content={<CustomTooltip metodoPerc="pomp" />} />
                                                <Legend wrapperStyle={{ paddingTop: '14px', fontSize: '12px' }} />

                                                <Radar name={t('resultsPage.generalMeanLabel')} dataKey="Média Geral" stroke="#64748b" fill="none" strokeDasharray="4 4" strokeWidth={2} />

                                                {dadosAtivos.categorias.map((cat, idx) => (
                                                    <Radar
                                                        key={cat}
                                                        name={cat}
                                                        dataKey={cat}
                                                        stroke={CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length]}
                                                        fill={CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length]}
                                                        fillOpacity={0.18}
                                                        strokeWidth={2}
                                                    />
                                                ))}
                                            </RadarChart>
                                        </ResponsiveContainer>
                                    </div>
                                </div>

                                {/* ANÁLISE POST-HOC (KRUSKAL-WALLIS + FDR) */}
                                <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                                        <div>
                                            <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                                                {t('resultsPage.postHocTitle')}
                                            </h3>
                                            <p className="text-xs text-slate-500 mt-1">
                                                {t('resultsPage.postHocSubtitle')}
                                            </p>
                                        </div>

                                        {qtdPostHocSig > 0 && (
                                            <div role="group" aria-label={t('resultsPage.postHocTitle')} className="inline-flex p-0.5 bg-gray-100 rounded-lg border border-gray-200 self-start">
                                                <button
                                                    type="button"
                                                    aria-pressed={filtroPostHoc === 'todas'}
                                                    onClick={() => setFiltroPostHoc('todas')}
                                                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 ${filtroPostHoc === 'todas' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                                                        }`}
                                                >
                                                    {t('resultsPage.filterAll', { count: dimensoes.length })}
                                                </button>
                                                <button
                                                    type="button"
                                                    aria-pressed={filtroPostHoc === 'significativas'}
                                                    onClick={() => setFiltroPostHoc('significativas')}
                                                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 ${filtroPostHoc === 'significativas' ? 'bg-white text-sky-800 shadow-sm' : 'text-slate-600'
                                                        }`}
                                                >
                                                    {t('resultsPage.filterSignificant', { count: qtdPostHocSig })}
                                                </button>
                                            </div>
                                        )}
                                    </div>

                                    <div className="space-y-2.5" aria-live="polite">
                                        {listaPostHocOrdenada.map(([dimensao, stats]) => {
                                            const isSig = stats.significativo;
                                            const temDunn = isSig && Array.isArray(stats.dunn) && stats.dunn.length > 0;

                                            return (
                                                <div
                                                    key={dimensao}
                                                    className={`p-3.5 rounded-lg border transition-colors ${isSig
                                                        ? 'bg-sky-50/60 border-sky-200 text-sky-900'
                                                        : 'bg-gray-50/70 border-gray-200 text-slate-700'
                                                        }`}
                                                >
                                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                                        <div className="flex items-center gap-2.5">
                                                            <span aria-hidden="true" className={`w-2.5 h-2.5 rounded-full shrink-0 ${isSig ? 'bg-sky-600' : 'bg-gray-400'}`} />
                                                            <span className="font-semibold text-sm">{dimensao}</span>
                                                        </div>

                                                        <div className="flex flex-wrap items-center gap-2 text-xs font-mono shrink-0">
                                                            {(stats.eta2_h ?? stats.epsilon2) !== undefined && (
                                                                <span
                                                                    className={`px-2 py-0.5 rounded border ${isSig
                                                                        ? 'bg-white border-sky-200 text-sky-900 font-semibold'
                                                                        : 'bg-white border-gray-200 text-slate-600'
                                                                        }`}
                                                                    title={t('resultsPage.eta2Title')}
                                                                >
                                                                    η²<sub>H</sub> = {Number(stats.eta2_h ?? stats.epsilon2).toFixed(3).replace('.', ',')}
                                                                </span>
                                                            )}
                                                            <span
                                                                className="px-2 py-0.5 rounded bg-white border border-gray-200 text-slate-700"
                                                                title={t('resultsPage.kwTitle')}
                                                            >
                                                                KW: p = {formatarPValor(stats.p_raw)}
                                                            </span>
                                                            <span
                                                                className={`px-2 py-0.5 rounded font-semibold border ${isSig
                                                                    ? 'bg-sky-200 border-sky-400 text-sky-900'
                                                                    : 'bg-gray-100 border-gray-200 text-slate-600'
                                                                    }`}
                                                                title={t('resultsPage.fdrTitle')}
                                                            >
                                                                FDR: p = {formatarPValor(stats.p_fdr)}
                                                            </span>
                                                        </div>
                                                    </div>

                                                    {temDunn && (
                                                        <div className="mt-2.5 pt-2.5 border-t border-sky-200/70">
                                                            <p className="text-[11px] font-semibold text-sky-900/80 mb-1.5">
                                                                {t('resultsPage.dunnHeading')}
                                                            </p>
                                                            <div className="flex flex-wrap gap-1.5">
                                                                {stats.dunn.map((par, idx) => (
                                                                    <span
                                                                        key={idx}
                                                                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] border ${par.significativo
                                                                            ? 'bg-sky-200 border-sky-400 text-sky-900 font-semibold'
                                                                            : 'bg-white/80 border-gray-200 text-slate-600'
                                                                            }`}
                                                                        title={t('resultsPage.dunnTooltip', {
                                                                            z: Number(par.z).toFixed(2).replace('.', ','),
                                                                            pRaw: formatarPValor(par.p_raw)
                                                                        })}
                                                                    >
                                                                        <span>{par.grupo_a} × {par.grupo_b}</span>
                                                                        <span className="font-mono opacity-90">
                                                                            (p = {formatarPValor(par.p_adj)})
                                                                        </span>
                                                                    </span>
                                                                ))}
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}

                                        {qtdPostHocSig === 0 && (
                                            <div className="bg-slate-50 p-4 rounded-lg border border-slate-200 mt-2">
                                                <p className="text-sm text-slate-800 font-semibold mb-1">{t('resultsPage.systemicEffectTitle')}</p>
                                                <p className="text-xs text-slate-600 leading-relaxed">
                                                    {t('resultsPage.systemicEffectDescription')}
                                                </p>
                                            </div>
                                        )}
                                    </div>
                                </div>

                            </div>
                        )}

                    </div>
                )
            )}

            {/* ===================================================================== */}
            {/* PALCO 2: VISÃO GERAL DO CLIMA ORGANIZACIONAL & FILTROS CRUZADOS       */}
            {/* ===================================================================== */}
            {modoVisao === 'geral' && dadosVisaoGeral && (
                <div className="space-y-6">

                    {/* BARRA DE FILTROS DEMOGRÁFICOS CRUZADOS */}
                    {opcoesFiltrosDisponiveis.length > 0 && (
                        <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm space-y-3">
                            <div className="flex items-center justify-between">
                                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                                    <SlidersHorizontal size={16} className="text-sky-800" aria-hidden="true" />
                                    <span>{t('resultsPage.filtersTitle')}</span>
                                </h3>
                                {dadosVisaoGeral.temFiltro && (
                                    <button
                                        type="button"
                                        onClick={() => setFiltrosGerais({})}
                                        className="inline-flex items-center gap-1 text-xs font-semibold text-sky-800 hover:text-sky-950 focus:outline-none focus:ring-2 focus:ring-sky-400 rounded px-1.5 py-0.5"
                                    >
                                        <RotateCcw size={13} aria-hidden="true" />
                                        <span>{t('resultsPage.clearFilters')}</span>
                                    </button>
                                )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                                {opcoesFiltrosDisponiveis.map(([coluna, opcoes], idx) => {
                                    const filterId = `global-filter-${idx}`;
                                    return (
                                        <div key={coluna}>
                                            <label htmlFor={filterId} className="block text-xs font-medium text-slate-700 mb-1 truncate" title={coluna}>
                                                {coluna}
                                            </label>
                                            <select
                                                id={filterId}
                                                value={filtrosGerais[coluna] || 'TODOS'}
                                                onChange={(e) => setFiltrosGerais(prev => ({ ...prev, [coluna]: e.target.value }))}
                                                className="w-full text-xs rounded-lg border border-gray-300 bg-gray-50 px-2.5 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:bg-white"
                                            >
                                                <option value="TODOS">{t('resultsPage.allParticipantsOption')}</option>
                                                {opcoes.map(op => (
                                                    <option key={op} value={op}>{op}</option>
                                                ))}
                                            </select>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {/* HERO INDICADOR GERAL DE CLIMA */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4" aria-live="polite">
                        <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm md:col-span-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                            <div>
                                <span className="text-base font-bold text-slate-900 block">
                                    {t('resultsPage.generalClimateIndicatorTitle')}
                                </span>
                                <div className="flex items-baseline gap-3 mt-1.5">
                                    <span className="text-4xl font-extrabold text-sky-800">
                                        {dadosVisaoGeral.percentualGlobal.toFixed(1).replace('.', ',')}%
                                    </span>
                                    <span className="text-sm text-slate-600 font-medium">
                                        {t('resultsPage.meanOfSix', { media: dadosVisaoGeral.mediaGlobal.toFixed(2).replace('.', ',') })}
                                    </span>
                                </div>
                                <p className="text-xs text-slate-500 mt-1.5">
                                    {t('resultsPage.globalSynthesisDescription', { count: dimensoes.length })}
                                </p>
                            </div>

                            {dadosVisaoGeral.temFiltro && dadosVisaoGeral.n > 0 && (
                                <div className="px-4 py-3 rounded-xl border text-right shrink-0 bg-sky-50 border-sky-500 text-sky-800">
                                    <p className="text-xs font-medium">{t('resultsPage.comparedToOrg')}</p>
                                    <p className="text-xl font-bold mt-0.5">
                                        {dadosVisaoGeral.diferencaPerc > 0 ? '+' : ''}
                                        {dadosVisaoGeral.diferencaPerc.toFixed(1).replace('.', ',')}%
                                    </p>
                                </div>
                            )}
                        </div>

                        <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm flex flex-col justify-center">
                            <span className="text-base font-bold text-slate-900">{t('resultsPage.sampleSliceTitle')}</span>
                            <div className="flex items-baseline gap-2 mt-1.5">
                                <span className="text-3xl font-bold text-slate-900">{dadosVisaoGeral.n}</span>
                                <span className="text-sm text-slate-600">
                                    {t('resultsPage.sampleOfTotal', {
                                        total: dadosVisaoGeral.total,
                                        percent: ((dadosVisaoGeral.n / (dadosVisaoGeral.total || 1)) * 100).toFixed(0)
                                    })}
                                </span>
                            </div>
                            {dadosVisaoGeral.n > 0 && dadosVisaoGeral.n < 5 && (
                                <p className="flex items-center gap-1.5 text-xs text-amber-700 mt-1.5 font-medium">
                                    <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
                                    <span>{t('resultsPage.smallSampleWarning')}</span>
                                </p>
                            )}
                        </div>
                    </div>

                    {dadosVisaoGeral.n === 0 ? (
                        <div className="bg-white p-8 rounded-xl border border-gray-200 text-center" role="status" aria-live="polite">
                            <p className="text-sm text-slate-700 font-medium">{t('resultsPage.noMatchingParticipants')}</p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                            {/* RADAR DO CLIMA GERAL */}
                            <div className="lg:col-span-7 bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
                                <h3 className="text-lg font-bold text-slate-900">{t('resultsPage.orgClimateProfileTitle')}</h3>
                                <p className="text-xs text-slate-500 mt-0.5 mb-2">
                                    {dadosVisaoGeral.temFiltro
                                        ? t('resultsPage.radarSliceVsGlobal')
                                        : t('resultsPage.radarOrgByDim')}
                                </p>

                                <div className="h-[390px] w-full" role="region" aria-label={t('resultsPage.orgClimateProfileTitle')}>
                                    <ResponsiveContainer width="100%" height="100%">
                                        <RadarChart cx="50%" cy="50%" outerRadius="72%" data={dadosRadarGeral}>
                                            <PolarGrid stroke="#e5e7eb" gridType="circle" />
                                            <PolarAngleAxis dataKey="dimensao" tick={{ fill: '#334155', fontSize: 11 }} />
                                            <PolarRadiusAxis
                                                angle={30}
                                                domain={[1, 216]}
                                                ticks={ticksEscalaGeometrica}
                                                tickFormatter={(val) => `${calcularPercentualClima(Math.cbrt(val), metodoPercentualGeral).toFixed(0)}%`}
                                                tick={{ fill: '#64748b', fontSize: 10 }}
                                            />
                                            <RechartsTooltip content={<CustomTooltip metodoPerc={metodoPercentualGeral} />} />
                                            <Legend wrapperStyle={{ paddingTop: '12px', fontSize: '12px' }} />

                                            {dadosVisaoGeral.temFiltro && (
                                                <Radar
                                                    name={t('resultsPage.generalSeries')}
                                                    dataKey="Geral"
                                                    stroke="#94a3b8"
                                                    fill="none"
                                                    strokeDasharray="4 4"
                                                    strokeWidth={2}
                                                />
                                            )}

                                            <Radar
                                                name={dadosVisaoGeral.temFiltro ? t('resultsPage.selectedSliceSeries') : t('resultsPage.generalSeries')}
                                                dataKey={dadosVisaoGeral.temFiltro ? 'Recorte Selecionado' : 'Geral'}
                                                stroke="#083344"
                                                fill="#083344"
                                                fillOpacity={0.22}
                                                strokeWidth={2.5}
                                            />
                                        </RadarChart>
                                    </ResponsiveContainer>
                                </div>
                            </div>

                            {/* RANKING HORIZONTAL DAS DIMENSÕES */}
                            <div className="lg:col-span-5 bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
                                <h3 className="text-lg font-bold text-slate-900">{t('resultsPage.indicatorsByDimTitle')}</h3>
                                <p className="text-xs text-slate-500 mt-0.5 mb-4">{t('resultsPage.indicatorsByDimSubtitle')}</p>

                                <div className="space-y-3.5">
                                    {Object.entries(dadosVisaoGeral.statsDim)
                                        .sort((a, b) => b[1].media - a[1].media)
                                        .map(([dim, st]) => {
                                            const corBarra = st.percentual >= 80
                                                ? '#083344'
                                                : st.percentual >= 65
                                                    ? '#0ea5e9'
                                                    : '#7dd3fc';

                                            return (
                                                <div key={dim} className="space-y-1">
                                                    <div className="flex justify-between items-baseline gap-2">
                                                        <span className="text-sm font-medium text-slate-700 truncate" title={dim}>{dim}</span>
                                                        <span className="shrink-0 font-mono text-xs text-slate-700">
                                                            <span className="text-[11px] text-slate-500">
                                                                {t('resultsPage.dimStatsDetail', {
                                                                    media: st.media.toFixed(2).replace('.', ','),
                                                                    dp: st.dp.toFixed(2).replace('.', ','),
                                                                    n: st.n_validos
                                                                })}
                                                            </span>{' '}
                                                            <strong className="font-semibold text-slate-900">{st.percentual.toFixed(1).replace('.', ',')}%</strong>
                                                        </span>
                                                    </div>
                                                    <div className="w-full bg-gray-100 h-2 rounded-full overflow-hidden">
                                                        <div
                                                            className="h-2 rounded-full transition-all duration-300"
                                                            style={{
                                                                width: `${Math.min(100, Math.max(0, st.percentual))}%`,
                                                                backgroundColor: corBarra
                                                            }}
                                                        />
                                                    </div>
                                                </div>
                                            );
                                        })}
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* ===================================================================== */}
            {/* PALCO 3: MODELO ADITIVO GLOBAL (PERMANOVA MULTIFATORIAL - TIPO II)    */}
            {/* ===================================================================== */}
            {modoVisao === 'aditivo' && (
                <div className="space-y-6">
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-600 leading-relaxed">
                        <p className="font-semibold text-slate-800 mb-1.5">{t('resultsPage.additiveHowToTitle')}</p>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <p>{t('resultsPage.interpretAdditive1')}</p>
                            <p>{t('resultsPage.interpretAdditive2')}</p>
                            <p>{t('resultsPage.interpretAdditive3')}</p>
                        </div>
                    </div>

                    {!modeloAditivo ? (
                        <div className="bg-white p-8 rounded-xl border border-gray-200 text-center shadow-sm">
                            <Layers size={40} className="mx-auto text-sky-700 mb-3" aria-hidden="true" />
                            <h3 className="text-base font-bold text-slate-900">{t('resultsPage.additiveNotProcessedTitle')}</h3>
                            <p className="text-xs text-slate-600 mt-1 max-w-md mx-auto">
                                {t('resultsPage.additiveNotProcessedDesc')}
                            </p>
                        </div>
                    ) : !modeloAditivo.viavel ? (
                        <div className="bg-white p-8 rounded-xl border border-gray-200 text-center shadow-sm">
                            <AlertTriangle size={40} className="mx-auto text-sky-700 mb-3" aria-hidden="true" />
                            <h3 className="text-base font-bold text-slate-900">{t('resultsPage.additiveUnavailableTitle')}</h3>
                            <p className="text-xs text-slate-600 mt-1 max-w-md mx-auto">
                                {modeloAditivo.motivo}
                            </p>
                        </div>
                    ) : (
                        <>
                            {/* HERO KPIs DO MODELO GLOBAL */}
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm">
                                    <span className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
                                        {t('resultsPage.jointExplanationLabel')}
                                    </span>
                                    <div className="flex items-baseline gap-2.5 mt-1.5 flex-wrap">
                                        <span className="text-3xl font-extrabold text-sky-800">
                                            {modeloAditivo.r2_conjunto_pct.toFixed(1).replace('.', ',')}%
                                        </span>
                                        {modeloAditivo.r2_ajustado_pct !== undefined && (
                                            <span
                                                className="text-xs font-semibold px-2 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 font-mono"
                                                title={t('resultsPage.adjustedR2Title')}
                                            >
                                                {t('resultsPage.adjustedR2Badge', { value: modeloAditivo.r2_ajustado_pct.toFixed(1).replace('.', ',') })}
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-xs text-slate-500 mt-1">
                                        {t('resultsPage.residualLabel', { value: modeloAditivo.r2_residuo_pct.toFixed(1).replace('.', ',') })}
                                    </p>
                                </div>

                                <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm">
                                    <span className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
                                        {t('resultsPage.jointSampleLabel')}
                                    </span>
                                    <div className="flex items-baseline gap-2 mt-1.5">
                                        <span className="text-3xl font-bold text-slate-900">
                                            {modeloAditivo.n_utilizado}
                                        </span>
                                        <span className="text-xs text-slate-600">
                                            {t('resultsPage.jointSampleOfTotal', {
                                                total: modeloAditivo.n_original,
                                                percent: modeloAditivo.retencao_pct.toFixed(1).replace('.', ',')
                                            })}
                                        </span>
                                    </div>
                                    <p className="text-xs text-slate-500 mt-1">
                                        {t('resultsPage.smallCategoriesRemovedNote')}
                                    </p>
                                </div>

                                <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm">
                                    <span className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
                                        {t('resultsPage.ownEffectsConfirmedLabel')}
                                    </span>
                                    <div className="flex items-baseline gap-2 mt-1.5">
                                        <span className="text-3xl font-bold text-sky-800">
                                            {modeloAditivo.termos.filter(termo => termo.significativo_marginal).length}
                                        </span>
                                        <span className="text-xs text-slate-600">
                                            {t('resultsPage.ofVarsInModel', { total: modeloAditivo.termos.length })}
                                        </span>
                                    </div>
                                    <p className="text-xs text-slate-500 mt-1">
                                        {t('resultsPage.residualDfAndPerms', {
                                            df: modeloAditivo.df_residuo,
                                            perms: (resultados.n_permutacoes || 999).toLocaleString('pt-BR')
                                        })}
                                    </p>
                                </div>
                            </div>

                            {/* TABELA COMPARATIVA: BRUTO VS. MARGINAL */}
                            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
                                <div className="p-5 border-b border-gray-100">
                                    <h3 className="text-lg font-bold text-slate-900">
                                        {t('resultsPage.marginalDecompositionTitle')}
                                    </h3>
                                    <p className="text-xs text-slate-500 mt-0.5">
                                        {t('resultsPage.marginalDecompositionSubtitle')}
                                    </p>
                                </div>

                                <div className="overflow-x-auto">
                                    <table className="w-full text-left border-collapse">
                                        <caption className="sr-only">
                                            {t('resultsPage.marginalDecompositionTitle')}
                                        </caption>
                                        <thead>
                                            <tr className="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-slate-600 uppercase tracking-wider">
                                                <th scope="col" className="p-4">{t('resultsPage.colDemographicVar')}</th>
                                                <th scope="col" className="p-4 text-right">{t('resultsPage.colRawR2')}</th>
                                                <th scope="col" className="p-4 text-right">{t('resultsPage.colRawP')}</th>
                                                <th scope="col" className="p-4 text-right">{t('resultsPage.colMarginalR2')}</th>
                                                <th scope="col" className="p-4 text-right">{t('resultsPage.colPseudoF')}</th>
                                                <th scope="col" className="p-4 text-right">{t('resultsPage.colMarginalP')}</th>
                                                <th scope="col" className="p-4 text-center">{t('resultsPage.colDiagnosis')}</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-gray-100 text-sm">
                                            {modeloAditivo.termos.map((termo) => {
                                                const sig = termo.significativo_marginal;
                                                return (
                                                    <tr
                                                        key={termo.variavel}
                                                        className={sig ? 'bg-sky-50/40 hover:bg-sky-50/70 transition-colors' : 'hover:bg-slate-50 transition-colors'}
                                                    >
                                                        <td className="p-4 font-semibold text-slate-800">
                                                            {termo.variavel}
                                                            <span className="ml-2 text-[11px] font-normal text-slate-500">
                                                                {t('resultsPage.degreesOfFreedomInline', { df: termo.df })}
                                                            </span>
                                                        </td>
                                                        <td className="p-4 text-right font-mono text-xs text-slate-600">
                                                            {termo.r2_bruto !== null ? `${termo.r2_bruto.toFixed(1).replace('.', ',')}%` : '-'}
                                                        </td>
                                                        <td className="p-4 text-right font-mono text-xs text-slate-600">
                                                            {formatarPValor(termo.p_bruto)}
                                                        </td>
                                                        <td className="p-4 text-right font-mono text-sm font-bold text-sky-800">
                                                            {termo.r2_marginal.toFixed(1).replace('.', ',')}%
                                                        </td>
                                                        <td className="p-4 text-right font-mono text-xs text-slate-700">
                                                            {termo.pseudo_f.toFixed(2).replace('.', ',')}
                                                        </td>
                                                        <td className="p-4 text-right font-mono text-xs font-semibold text-slate-800">
                                                            {formatarPValor(termo.p_marginal)}
                                                        </td>
                                                        <td className="p-4 text-center">
                                                            {sig ? (
                                                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-200 text-sky-900 border border-sky-300">
                                                                    <CheckCircle size={12} aria-hidden="true" />
                                                                    <span>{t('resultsPage.ownEffectBadge')}</span>
                                                                </span>
                                                            ) : (
                                                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-slate-600 border border-gray-200">
                                                                    {t('resultsPage.noNetEffectBadge')}
                                                                </span>
                                                            )}
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </>
                    )}
                </div>
            )}

            {/* ===================================================================== */}
            {/* PALCO 4: INTERAÇÕES 2 A 2 (MICROCLIMAS COMBINADOS)                    */}
            {/* ===================================================================== */}
            {modoVisao === 'interacoes' && (
                <div className="space-y-6">
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-600 leading-relaxed">
                        <p className="font-semibold text-slate-800 mb-1.5">{t('resultsPage.interactionsHowToTitle')}</p>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <p>{t('resultsPage.interpretInteractions1')}</p>
                            <p>{t('resultsPage.interpretInteractions2')}</p>
                            <p>{t('resultsPage.interpretInteractions3')}</p>
                        </div>
                    </div>

                    {interacoes2a2.length === 0 ? (
                        <div className="bg-white p-8 rounded-xl border border-gray-200 text-center shadow-sm">
                            <GitMerge size={40} className="mx-auto text-sky-700 mb-3" aria-hidden="true" />
                            <h3 className="text-base font-bold text-slate-900">{t('resultsPage.noInteractionsTitle')}</h3>
                            <p className="text-xs text-slate-600 mt-1 max-w-md mx-auto">
                                {t('resultsPage.noInteractionsDesc')}
                            </p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">

                            {/* COLUNA ESQUERDA: LISTA DE PARES + DECOMPOSIÇÃO FATORIAL */}
                            <div className="lg:col-span-4 space-y-4">
                                <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm space-y-3.5">
                                    <div className="flex items-center justify-between gap-2">
                                        <h2 className="text-base font-bold text-slate-900 tracking-tight">{t('resultsPage.evaluatedPairsTitle')}</h2>
                                        <span className="text-xs font-semibold text-sky-800 bg-sky-50 px-2 py-0.5 rounded-full">
                                            {t('resultsPage.viablePairsCount', { count: paresExibidos.length })}
                                        </span>
                                    </div>

                                    {(paresViaveis.length > 0 || paresInviaveis.length > 0) && (
                                        <div role="group" aria-label={t('resultsPage.evaluatedPairsTitle')} className="inline-flex p-0.5 bg-gray-100 rounded-lg border border-gray-200">
                                            <button
                                                type="button"
                                                aria-pressed={filtroParesInteracao === 'todas'}
                                                onClick={() => setFiltroParesInteracao('todas')}
                                                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 ${filtroParesInteracao === 'todas' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                                                    }`}
                                            >
                                                {t('resultsPage.filterAll', { count: interacoes2a2.length })}
                                            </button>
                                            <button
                                                type="button"
                                                aria-pressed={filtroParesInteracao === 'significativas'}
                                                onClick={() => setFiltroParesInteracao('significativas')}
                                                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 ${filtroParesInteracao === 'significativas' ? 'bg-white text-sky-800 shadow-sm' : 'text-slate-600'
                                                    }`}
                                            >
                                                {t('resultsPage.filterSignificant', { count: paresSignificativos.length })}
                                            </button>
                                        </div>
                                    )}

                                    <div aria-live="polite">
                                        {paresExibidos.length === 0 ? (
                                            <p className="text-xs text-slate-600">
                                                {filtroParesInteracao === 'significativas'
                                                    ? t('resultsPage.noInteractionBadge')
                                                    : t('resultsPage.noViablePairsNote')}
                                            </p>
                                        ) : (
                                            <div className="space-y-2.5">
                                                {paresExibidos.map((item) => {
                                                    const selecionado = parAtual?.par === item.par;
                                                    const sig = item.interacao?.significativa;
                                                    return (
                                                        <button
                                                            key={item.par}
                                                            type="button"
                                                            aria-pressed={selecionado}
                                                            onClick={() => setParSelecionado(item.par)}
                                                            className={`w-full text-left p-3.5 rounded-xl border cursor-pointer transition-all focus:outline-none focus:ring-2 focus:ring-sky-400 ${selecionado
                                                                ? 'bg-sky-200 border-sky-500 shadow-sm ring-1 ring-sky-400'
                                                                : 'bg-gray-50 border-gray-200 hover:border-sky-200 hover:bg-gray-100'
                                                                }`}
                                                        >
                                                            <div className="flex justify-between items-start gap-2 mb-1.5">
                                                                <span className={`font-semibold text-sm leading-snug block ${selecionado ? 'text-sky-900' : 'text-slate-800'}`}>
                                                                    {item.par}
                                                                </span>
                                                                <span className={`text-xs font-bold px-2 py-0.5 rounded shrink-0 ${sig
                                                                    ? 'bg-sky-800 text-white'
                                                                    : 'bg-sky-200 text-sky-900'
                                                                    }`}>
                                                                    {item.interacao.r2_pct.toFixed(1).replace('.', ',')}% R²
                                                                </span>
                                                            </div>
                                                            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                                                                <span>
                                                                    p = {formatarPValor(item.interacao.p_valor)}
                                                                    {item.interacao.p_fdr !== undefined && (
                                                                        <strong className={`ml-1.5 ${sig ? 'text-sky-900' : 'text-slate-700'}`}>
                                                                            • FDR = {formatarPValor(item.interacao.p_fdr)}
                                                                        </strong>
                                                                    )}
                                                                </span>
                                                                <span className="shrink-0">{t('resultsPage.sampleSizeInline', { n: item.n_utilizado })} ({item.retencao_pct}%)</span>
                                                            </div>
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>

                                    {filtroParesInteracao === 'todas' && paresInviaveis.length > 0 && (
                                        <div className="pt-4 mt-2 border-t border-gray-100">
                                            <div className="flex items-center justify-between mb-2.5">
                                                <h3 className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
                                                    {t('resultsPage.inviablePairsTitle')}
                                                </h3>
                                                <span className="text-xs font-medium text-slate-600 bg-gray-100 px-2 py-0.5 rounded-full">
                                                    {paresInviaveis.length}
                                                </span>
                                            </div>
                                            <div className="space-y-2">
                                                {paresInviaveis.map((item) => (
                                                    <div key={item.par} className="p-2.5 bg-gray-50 rounded-lg border border-gray-100">
                                                        <p className="text-xs font-medium text-slate-700">{item.par}</p>
                                                        <p className="text-[11px] text-slate-500 mt-0.5">{item.motivo}</p>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {/* CARD DE DECOMPOSIÇÃO DO PAR SELECIONADO */}
                                {parAtual && (
                                    <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm space-y-3">
                                        <div className="border-b border-gray-100 pb-2.5">
                                            <h2 className="text-base font-bold text-slate-900 block">
                                                {t('resultsPage.factorialDecompositionTitle')}
                                            </h2>
                                            <p className="text-xs font-medium text-slate-600 mt-0.5">
                                                {t('resultsPage.factorialDecompositionSubtitle', { pair: parAtual.par, count: parAtual.n_subgrupos })}
                                            </p>
                                        </div>

                                        <div className="space-y-2 text-xs">
                                            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100 flex justify-between items-center">
                                                <span className="font-medium text-slate-700 truncate pr-2">{parAtual.var_a}</span>
                                                <span className="font-mono text-slate-600 shrink-0">
                                                    {parAtual.efeito_a.r2_pct.toFixed(1).replace('.', ',')}% R² • p = {formatarPValor(parAtual.efeito_a.p_valor)}
                                                </span>
                                            </div>

                                            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100 flex justify-between items-center">
                                                <span className="font-medium text-slate-700 truncate pr-2">{parAtual.var_b}</span>
                                                <span className="font-mono text-slate-600 shrink-0">
                                                    {parAtual.efeito_b.r2_pct.toFixed(1).replace('.', ',')}% R² • p = {formatarPValor(parAtual.efeito_b.p_valor)}
                                                </span>
                                            </div>

                                            <div className={`p-3 rounded-lg border ${parAtual.interacao.significativa
                                                ? 'bg-sky-50 border-sky-400'
                                                : 'bg-slate-50 border-slate-200'
                                                }`}>
                                                <div className="flex justify-between items-center mb-1">
                                                    <span className="font-semibold text-sky-900">
                                                        {t('resultsPage.interactionTermLabel', { varA: parAtual.var_a, varB: parAtual.var_b })}
                                                    </span>
                                                    <span className="font-mono font-bold text-sky-900">
                                                        {parAtual.interacao.r2_pct.toFixed(1).replace('.', ',')}% R²
                                                    </span>
                                                </div>
                                                <div className="flex flex-wrap justify-between items-center gap-1 text-[11px] text-slate-600">
                                                    <span>{t('resultsPage.fStatInline', { f: parAtual.interacao.pseudo_f.toFixed(2).replace('.', ','), df: parAtual.interacao.df })}</span>
                                                    <span className="font-mono">
                                                        p = {formatarPValor(parAtual.interacao.p_valor)}
                                                        {parAtual.interacao.p_fdr !== undefined && (
                                                            <strong className="ml-1.5 text-sky-900">
                                                                • FDR = {formatarPValor(parAtual.interacao.p_fdr)}
                                                            </strong>
                                                        )}
                                                    </span>
                                                </div>
                                            </div>

                                            {/* VALIDAÇÃO PERMDISP DOS SUBGRUPOS COMBINADOS */}
                                            {parAtual.permdisp && (
                                                <div className="p-3 rounded-lg border bg-slate-50 border-sky-200">
                                                    <div className="flex items-center justify-between text-xs font-medium mb-1">
                                                        <span className="text-slate-600">{t('resultsPage.permdispSubgroupsLabel')}</span>
                                                        <span className="font-mono text-[11px] text-sky-800">
                                                            p = {formatarPValor(parAtual.permdisp.p_valor)}
                                                        </span>
                                                    </div>
                                                    <div className="flex items-center gap-1.5">
                                                        {parAtual.permdisp.dispersao_diferente ? (
                                                            <>
                                                                <AlertTriangle size={15} className="text-sky-800 shrink-0" aria-hidden="true" />
                                                                <span className="text-xs font-semibold text-sky-800">
                                                                    {t('resultsPage.mixedEffectLabel')}
                                                                </span>
                                                            </>
                                                        ) : (
                                                            <>
                                                                <CheckCircle size={15} className="text-sky-800 shrink-0" aria-hidden="true" />
                                                                <span className="text-xs font-semibold text-sky-800">
                                                                    {t('resultsPage.homogeneousDispersionLabel')}
                                                                </span>
                                                            </>
                                                        )}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* COLUNA DIREITA: RADAR DOS SUBGRUPOS COMBINADOS */}
                            {parAtual && (
                                <div className="lg:col-span-8 space-y-6">
                                    <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
                                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                                            <div>
                                                <h2 className="text-lg font-bold text-slate-900">
                                                    {t('resultsPage.combinedSubgroupsProfileTitle')}
                                                </h2>
                                                <p className="text-xs text-slate-600 mt-0.5">
                                                    {parAtual.par} — {parAtual.interacao.significativa
                                                        ? t('resultsPage.interactionSignificantNote')
                                                        : t('resultsPage.interactionNotSignificantNote')}
                                                </p>
                                            </div>
                                            <span className={`text-xs font-semibold px-2.5 py-1 rounded-full self-start shrink-0 ${parAtual.interacao.significativa
                                                ? 'bg-sky-200 text-sky-900 border border-sky-300'
                                                : 'bg-gray-100 text-slate-700 border border-gray-200'
                                                }`}>
                                                {parAtual.interacao.significativa ? t('resultsPage.combinedMicroclimateBadge') : t('resultsPage.noInteractionBadge')}
                                            </span>
                                        </div>

                                        <div className="flex flex-wrap gap-1.5 mb-3">
                                            {subgruposParAtual.map(([nomeSub, infoSub], idx) => (
                                                <span
                                                    key={nomeSub}
                                                    className="text-xs px-2.5 py-0.5 rounded-full bg-gray-50 border border-gray-200 text-slate-700 font-medium"
                                                >
                                                    <span
                                                        aria-hidden="true"
                                                        className="inline-block w-2 h-2 rounded-full mr-1"
                                                        style={{ backgroundColor: CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length] }}
                                                    />
                                                    {nomeSub}: <strong className="font-semibold text-slate-900">{infoSub.n}</strong>
                                                </span>
                                            ))}
                                        </div>

                                        <div className="h-[740px] w-full mt-2" role="region" aria-label={`${t('resultsPage.combinedSubgroupsProfileTitle')}: ${parAtual.par}`}>
                                            <ResponsiveContainer width="100%" height="100%">
                                                <RadarChart cx="50%" cy="50%" outerRadius="78%" data={dadosRadarInteracao}>
                                                    <PolarGrid stroke="#e5e7eb" gridType="circle" />
                                                    <PolarAngleAxis dataKey="dimensao" tick={{ fill: '#334155', fontSize: 11 }} />
                                                    <PolarRadiusAxis
                                                        angle={30}
                                                        domain={[1, 216]}
                                                        ticks={ticksEscalaGeometrica}
                                                        tickFormatter={(val) => `${calcularPOMP(Math.cbrt(val)).toFixed(0)}%`}
                                                        tick={{ fill: '#64748b', fontSize: 10, fontWeight: 500 }}
                                                    />
                                                    <RechartsTooltip content={<CustomTooltip metodoPerc="pomp" />} />
                                                    <Legend wrapperStyle={{ paddingTop: '14px', fontSize: '12px' }} />

                                                    <Radar name={t('resultsPage.generalMeanLabel')} dataKey="Média Geral" stroke="#64748b" fill="none" strokeDasharray="4 4" strokeWidth={2} />

                                                    {subgruposParAtual.map(([nomeSub], idx) => (
                                                        <Radar
                                                            key={nomeSub}
                                                            name={nomeSub}
                                                            dataKey={nomeSub}
                                                            stroke={CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length]}
                                                            fill={CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length]}
                                                            fillOpacity={0.14}
                                                            strokeWidth={2}
                                                        />
                                                    ))}
                                                </RadarChart>
                                            </ResponsiveContainer>
                                        </div>
                                    </div>

                                    {/* POST-HOC POR DIMENSÃO */}
                                    {parAtual.interacao.significativa && parAtual.post_hoc && totalPostHocInteracao > 0 && (
                                        <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
                                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                                                <div>
                                                    <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                                                        <CheckCheck size={18} className="text-sky-800" aria-hidden="true" />
                                                        <span>{t('resultsPage.leadingDimensionsTitle')}</span>
                                                    </h3>
                                                    <p className="text-xs text-slate-500 mt-1">
                                                        {t('resultsPage.leadingDimensionsSubtitle')}
                                                    </p>
                                                </div>

                                                <div role="group" aria-label={t('resultsPage.leadingDimensionsTitle')} className="inline-flex p-0.5 bg-gray-100 rounded-lg border border-gray-200 self-start">
                                                    <button
                                                        type="button"
                                                        aria-pressed={filtroPostHocInteracao === 'todas'}
                                                        onClick={() => setFiltroPostHocInteracao('todas')}
                                                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 ${filtroPostHocInteracao === 'todas' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                                                            }`}
                                                    >
                                                        {t('resultsPage.filterAll', { count: totalPostHocInteracao })}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        aria-pressed={filtroPostHocInteracao === 'significativas'}
                                                        onClick={() => setFiltroPostHocInteracao('significativas')}
                                                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 ${filtroPostHocInteracao === 'significativas' ? 'bg-white text-sky-800 shadow-sm' : 'text-slate-600'
                                                            }`}
                                                    >
                                                        {t('resultsPage.filterSignificant', { count: qtdPostHocInteracaoSig })}
                                                    </button>
                                                </div>
                                            </div>

                                            <div className="space-y-2" aria-live="polite">
                                                {listaPostHocInteracaoOrdenada.map(([dim, stats]) => (
                                                    <div
                                                        key={dim}
                                                        className={`p-3 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${stats.significativo
                                                            ? 'bg-sky-50/60 border-sky-200 text-sky-900'
                                                            : 'bg-gray-50/70 border-gray-200 text-slate-700'
                                                            }`}
                                                    >
                                                        <div className="flex items-center gap-2.5">
                                                            <span aria-hidden="true" className={`w-2.5 h-2.5 rounded-full shrink-0 ${stats.significativo ? 'bg-sky-600' : 'bg-gray-400'}`} />
                                                            <span className="font-semibold text-sm">{dim}</span>
                                                        </div>
                                                        <div className="flex items-center gap-2 text-xs font-mono shrink-0">
                                                            <span className="px-2 py-0.5 rounded bg-white border border-gray-200 text-slate-700">
                                                                KW: p = {formatarPValor(stats.p_raw)}
                                                            </span>
                                                            <span className={`px-2 py-0.5 rounded font-semibold border ${stats.significativo
                                                                ? 'bg-sky-200 border-sky-400 text-sky-900'
                                                                : 'bg-gray-100 border-gray-200 text-slate-600'
                                                                }`}>
                                                                FDR: p = {formatarPValor(stats.p_fdr)}
                                                            </span>
                                                        </div>
                                                    </div>
                                                ))}

                                                {qtdPostHocInteracaoSig === 0 && filtroPostHocInteracao === 'significativas' && (
                                                    <div className="bg-slate-50 p-4 rounded-lg border border-slate-200 mt-2">
                                                        <p className="text-sm text-slate-800 font-semibold mb-1">{t('resultsPage.systemicEffectTitle')}</p>
                                                        <p className="text-xs text-slate-600 leading-relaxed">
                                                            {t('resultsPage.systemicEffectDescription')}
                                                        </p>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* ===================================================================== */}
            {/* GAVETA LATERAL (DRAWER): AUDITORIA PSICOMÉTRICA (ALFA DE CRONBACH)    */}
            {/* ===================================================================== */}
            {drawerCronbachAberto && resultados.alfa_cronbach && (
                <div
                    id="cronbach-drawer"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="cronbach-drawer-title"
                    className="fixed inset-0 z-50 flex justify-end"
                >
                    <div
                        aria-hidden="true"
                        className="fixed inset-0 bg-black/30 backdrop-blur-[1px] transition-opacity"
                        onClick={() => setDrawerCronbachAberto(false)}
                    />

                    <div className="relative z-10 w-full max-w-md bg-white h-full shadow-2xl border-l border-gray-200 flex flex-col">
                        <div className="p-5 border-b border-gray-100 flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <Blocks className="text-sky-800" size={22} aria-hidden="true" />
                                <div>
                                    <h2 id="cronbach-drawer-title" className="font-bold text-slate-900 text-lg">
                                        {t('resultsPage.cronbachDrawerTitle')}
                                    </h2>
                                    <p className="text-xs text-slate-600">{t('resultsPage.cronbachDrawerSubtitle')}</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setDrawerCronbachAberto(false)}
                                aria-label={t('categorizationPage.doneButton')}
                                className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-sky-400"
                            >
                                <X size={20} aria-hidden="true" />
                            </button>
                        </div>

                        <div className="p-5 overflow-y-auto flex-1 space-y-3">
                            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed">
                                {t('resultsPage.cronbachGuideText')}
                            </div>

                            {Object.entries(resultados.alfa_cronbach)
                                .sort((a, b) => (typeof b[1].alfa === 'number' ? b[1].alfa : -Infinity) - (typeof a[1].alfa === 'number' ? a[1].alfa : -Infinity))
                                .map(([dim, stats]) => {
                                    const isNum = typeof stats.alfa === 'number';
                                    const alfaVal = isNum ? stats.alfa : 0;

                                    const statusColor = !isNum
                                        ? 'text-slate-700 bg-gray-50 border-gray-200'
                                        : alfaVal >= 0.7
                                            ? 'text-sky-900 bg-sky-50/70 border-sky-200'
                                            : alfaVal >= 0.6
                                                ? 'text-sky-800 bg-sky-50/70 border-sky-200'
                                                : 'text-red-700 bg-red-50/60 border-red-200';

                                    return (
                                        <div key={dim} className={`p-3.5 rounded-xl border ${statusColor} flex justify-between items-center gap-3`}>
                                            <div>
                                                <p className="font-semibold text-sm">{dim}</p>
                                                <p className="text-xs opacity-85">
                                                    {t('resultsPage.itemsEvaluatedLabel', { count: stats.itens })} {stats.n_validos ? `• ${t('resultsPage.sampleSizeInline', { n: stats.n_validos })}` : ''}
                                                </p>
                                            </div>
                                            <div className="text-right shrink-0">
                                                <p className="text-lg font-bold font-mono">
                                                    {isNum ? alfaVal.toFixed(3).replace('.', ',') : t('resultsPage.notAvailable')}
                                                </p>
                                                {isNum && alfaVal < 0.6 && (
                                                    <span className="text-[11px] font-semibold uppercase inline-flex items-center gap-1 mt-0.5">
                                                        <AlertTriangle size={11} aria-hidden="true" />
                                                        <span>{alfaVal < 0 ? t('resultsPage.checkReversedItems') : t('resultsPage.reviewScale')}</span>
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                        </div>
                    </div>
                </div>
            )}

        </div>
    );
}
