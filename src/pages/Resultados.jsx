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
    Earth,
    Network
} from 'lucide-react';
import {
    ResponsiveContainer, Tooltip as RechartsTooltip,
    Radar, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Legend
} from 'recharts';

const CORES_CATEGORIAS = ['#00b4d8', '#9d4edd', '#f72585', '#ff7b00', '#48cae4', '#7209b7', '#03045e'];
const COR_PRIMARIA = '#0a2540';
const calcularPOMP = (media) => {
    if (!media || media <= 0) return 0;
    return Math.max(0, Math.min(100, ((media - 1) / 5) * 100));
};

export default function Resultados() {
    const { t } = useTranslation();
    const location = useLocation();
    const datasets = useLiveQuery(() => db.datasets.toArray());

    const [datasetAtivo, setDatasetAtivo] = useState(null);
    const [variavelSelecionada, setVariavelSelecionada] = useState(null);
    const [parSelecionado, setParSelecionado] = useState(null);

    // Novos estados de navegabilidade
    const [modoVisao, setModoVisao] = useState('microclimas'); // 'microclimas' | 'geral' | 'aditivo' | 'interacoes'
    const [drawerCronbachAberto, setDrawerCronbachAberto] = useState(false);
    const [semImpactoAberto, setSemImpactoAberto] = useState(false);
    const [filtroPostHoc, setFiltroPostHoc] = useState('significativas'); // 'significativas' | 'todas'
    const [filtrosGerais, setFiltrosGerais] = useState({});

    // Reseta estados ao clicar no menu lateral principal da aplicação
    useEffect(() => {
        setDatasetAtivo(null);
        setVariavelSelecionada(null);
        setParSelecionado(null);
        setModoVisao('microclimas');
        setDrawerCronbachAberto(false);
        setFiltrosGerais({});
    }, [location.key]);

    const repositoriosProcessados = datasets?.filter(d => d.estadoProcessamento?.resultadosGerais) || [];

    const resultados = datasetAtivo?.estadoProcessamento?.resultadosGerais;
    const demografia = resultados?.demografia || {};
    const dimensoes = resultados?.dimensoes_avaliadas || [];
    const mediaGeral = resultados?.media_geral || {};
    const panoramaGeral = resultados?.panorama_geral || null;
    const perfisRespondentes = resultados?.perfis_respondentes || [];
    const modeloAditivo = resultados?.modelo_aditivo || null;
    const interacoes2a2 = resultados?.interacoes_2a2 || [];

    // Cálculos dinâmicos para o Palco 2 (Visão Geral com Filtros Cruzados)
    const dadosVisaoGeral = useMemo(() => {
        if (!resultados) return null;

        const filtrosAtivos = Object.entries(filtrosGerais).filter(([_, valor]) => valor && valor !== 'TODOS');
        const temFiltro = filtrosAtivos.length > 0;
        const totalBaseGeral = resultados.total_populacao_geral ?? resultados.total_populacao;
        const mediasRefGeral = resultados.media_geral_clima || mediaGeral;

        if (perfisRespondentes.length > 0) {
            const filtrados = perfisRespondentes.filter(resp =>
                filtrosAtivos.every(([col, val]) => resp[col] === val)
            );

            const nFiltrado = filtrados.length;
            const statsDim = {};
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
                        percentual: Number(calcularPOMP(media).toFixed(1))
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

            const mediaGlobalFiltrada = mediasIndividuaisValidas.length > 0
                ? Number((mediasIndividuaisValidas.reduce((a, b) => a + b, 0) / mediasIndividuaisValidas.length).toFixed(2))
                : 0;
            const percGlobalFiltrado = mediasIndividuaisValidas.length > 0
                ? Number(calcularPOMP(mediaGlobalFiltrada).toFixed(1))
                : 0;
            const percBase = panoramaGeral?.percentual_global ?? Number(
                calcularPOMP(Object.values(mediasRefGeral).reduce((a, b) => a + b, 0) / (dimensoes.length || 1)).toFixed(1)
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
            statsFallback[dim] = { media: m, dp: 0, n_validos: totalBaseGeral, percentual: Number(calcularPOMP(m).toFixed(1)) };
        });
        const mGlobal = dimensoes.length > 0 ? Object.values(mediasRefGeral).reduce((a, b) => a + b, 0) / dimensoes.length : 0;

        return {
            n: totalBaseGeral,
            total: totalBaseGeral,
            temFiltro: false,
            mediaGlobal: Number(mGlobal.toFixed(2)),
            percentualGlobal: Number(calcularPOMP(mGlobal).toFixed(1)),
            diferencaPerc: 0,
            statsDim: statsFallback,
            mediasRefGeral
        };
    }, [resultados, filtrosGerais, perfisRespondentes, dimensoes, mediaGeral, panoramaGeral]);

    // VISÃO DE SELEÇÃO DE REPOSITÓRIOS
    if (!datasetAtivo) {
        return (
            <div className="space-y-8">
                <h1 className="text-2xl font-bold flex items-center gap-2 text-slate-900" style={{ color: COR_PRIMARIA }}>
                    <BarChart2 className="text-indigo-600" /> Resultados Analíticos
                </h1>
                <p className="text-sm text-slate-600">
                    Selecione um repositório processado para investigar microclimas organizacionais ou explorar o panorama geral da instituição.
                </p>
                {!datasets ? (
                    <p className="text-sm text-slate-400">A carregar...</p>
                ) : repositoriosProcessados.length === 0 ? (
                    <div className="text-center py-10 bg-white border border-gray-200 rounded-xl border-dashed">
                        <FileSpreadsheet className="mx-auto h-12 w-12 text-slate-400 mb-3" />
                        <p className="text-sm text-slate-500">Nenhum repositório com análise supervisionada concluída.</p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                        {repositoriosProcessados.map((dataset) => {
                            const res = dataset.estadoProcessamento.resultadosGerais.demografia || {};
                            const qtdSig = Object.values(res).filter(v => v.significativo).length;
                            return (
                                <div
                                    key={dataset.id}
                                    onClick={() => {
                                        setDatasetAtivo(dataset);
                                        setVariavelSelecionada(null);
                                        setParSelecionado(null);
                                        setModoVisao('microclimas');
                                        setFiltrosGerais({});
                                    }}
                                    className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm hover:shadow-md hover:border-indigo-300 transition-all cursor-pointer group flex flex-col justify-between"
                                >
                                    <div>
                                        <h3 className="font-bold text-lg truncate group-hover:text-indigo-700 text-slate-900" style={{ color: COR_PRIMARIA }}>
                                            {dataset.nome}
                                        </h3>
                                        <p className="text-sm text-slate-500 mt-2">
                                            <span className="font-semibold text-slate-800">{qtdSig}</span> variáveis com impacto comprovado
                                        </p>
                                    </div>
                                    <div className="mt-4 pt-3 border-t border-gray-100 flex items-center text-sm font-semibold text-indigo-600">
                                        Abrir Painéis <BarChart2 size={16} className="ml-1" />
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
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

    // Separação de pares viáveis e inviáveis (Etapa 3)
    const paresViaveis = interacoes2a2.filter(p => p.viavel);
    const paresInviaveis = interacoes2a2.filter(p => !p.viavel);
    const parAtual = (parSelecionado && paresViaveis.find(p => p.par === parSelecionado))
        || paresViaveis[0]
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
        if (val < 0.001) return '< 0,001';
        return val.toFixed(3).replace('.', ',');
    };

    const CustomTooltip = ({ active, payload, label }) => {
        if (active && payload && payload.length) {
            return (
                <div className="bg-white p-3 border border-gray-200 rounded-lg shadow-lg min-w-[170px]">
                    <p className="font-bold text-slate-900 mb-2 border-b pb-1 text-xs">{label}</p>
                    <div className="space-y-1.5">
                        {payload.map((entry, index) => {
                            const valorReal = entry.payload[`${entry.dataKey}_real`];
                            const valorBase = valorReal !== undefined ? valorReal : Math.cbrt(entry.value);
                            const percentual = calcularPOMP(valorBase).toFixed(1).replace('.', ',');
                            const notaFormatada = Number(valorBase).toFixed(2).replace('.', ',');

                            return (
                                <div key={index} className="flex items-center justify-between gap-4 text-xs">
                                    <div className="flex items-center gap-1.5">
                                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: entry.color }}></span>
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

    // Opções de filtros para o Palco 2 (apenas variáveis com >= 1 categorias reais)
    const opcoesFiltrosDisponiveis = Object.entries(panoramaGeral?.opcoes_filtros || {})
        .filter(([_, opcoes]) => opcoes && opcoes.length >= 1);

    // Títulos e subtítulos dinâmicos
    const titulosVisao = {
        microclimas: {
            titulo: 'Clima de Grupo',
            subtitulo: 'Análise multivariada de microclimas por variáveis demográficas (PERMANOVA)'
        },
        geral: {
            titulo: 'Clima Organizacional',
            subtitulo: 'Panorama descritivo geral e recortes demográficos'
        },
        aditivo: {
            titulo: 'Modelo Aditivo Global',
            subtitulo: 'PERMANOVA multifatorial com somas de quadrados marginais (Tipo II)'
        },
        interacoes: {
            titulo: 'Interações 2×2',
            subtitulo: 'Detecção de microclimas combinados via PERMANOVA fatorial (VarA + VarB + VarA×VarB)'
        }
    };

    return (
        <div className="space-y-6 pb-12 relative">

            {/* 1. CABEÇALHO COMPACTO COM NAVEGAÇÃO PROGRESSIVA */}
            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <button
                        onClick={() => setDatasetAtivo(null)}
                        className="p-2 bg-gray-100 hover:bg-gray-200 text-slate-700 rounded-lg transition-colors"
                        title="Voltar aos repositórios"
                    >
                        <ArrowLeft size={18} />
                    </button>
                    <div>
                        <div className="flex items-center gap-2.5 flex-wrap">
                            <h1 className="text-xl font-bold text-indigo-600">{datasetAtivo.nome}</h1>
                        </div>
                    </div>
                </div>

                {/* Controles de Visão e Auditoria Discreta */}
                <div className="flex flex-wrap items-center gap-2">
                    {/* Alternador de Palco */}
                    <div className="inline-flex flex-wrap p-1 bg-gray-100 rounded-lg border border-gray-200 gap-0.5">
                        <button
                            onClick={() => setModoVisao('geral')}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${modoVisao === 'geral'
                                ? 'bg-white text-indigo-600 shadow-sm'
                                : 'text-slate-600 hover:text-slate-900'
                                }`}
                        >
                            <Cloud size={14} /> Clima Organizacional
                        </button>

                        <button
                            onClick={() => setModoVisao('microclimas')}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${modoVisao === 'microclimas'
                                ? 'bg-white text-indigo-600 shadow-sm'
                                : 'text-slate-600 hover:text-slate-900'
                                }`}
                        >
                            <UserGroup size={14} /> Clima de grupos
                        </button>

                        <button
                            onClick={() => setModoVisao('aditivo')}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${modoVisao === 'aditivo'
                                ? 'bg-white text-indigo-600 shadow-sm'
                                : 'text-slate-600 hover:text-slate-900'
                                }`}
                        >
                            <Earth size={14} /> Modelo Global
                        </button>
                        <button
                            onClick={() => setModoVisao('interacoes')}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${modoVisao === 'interacoes'
                                ? 'bg-white text-indigo-600 shadow-sm'
                                : 'text-slate-600 hover:text-slate-900'
                                }`}
                        >
                            <Network size={14} /> Interações 2×2
                        </button>
                    </div>

                    {/* Link Discreto para Gaveta do Alfa de Cronbach */}
                    {resultados.alfa_cronbach && (
                        <button
                            onClick={() => setDrawerCronbachAberto(true)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 hover:text-indigo-600 hover:bg-indigo-50 border border-gray-200 hover:border-indigo-200 transition-colors"
                            title="Verificar consistência interna das dimensões"
                        >
                            <Blocks size={15} className="text-indigo-600" />
                            Alpha de Cronbach
                        </button>
                    )}
                </div>
            </div>

            {/* TÍTULO DINÂMICO DA VISÃO ATIVA */}
            <div className="px-1">
                <h2 className="text-2xl font-bold text-slate-900 tracking-tight">
                    {titulosVisao[modoVisao]?.titulo}
                </h2>
                <p className="text-sm text-slate-500 mt-0.5">
                    {titulosVisao[modoVisao]?.subtitulo}
                </p>
            </div>

            {/* ===================================================================== */}
            {/* PALCO 1: BUSCA POR MICROCLIMAS ( FOCO PRINCIPAL DA DISSERTAÇÃO )      */}
            {/* ===================================================================== */}
            {modoVisao === 'microclimas' && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-600 leading-relaxed">
                    <p className="font-semibold text-slate-800 mb-1.5">Como interpretar os resultados:</p>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <p>
                            <strong className="text-slate-800">1. PERMANOVA (p &lt; 0,05):</strong> indica se a variável separa microclimas. O <strong className="text-slate-800">R²</strong> mostra o quanto ela explica da variação do clima (1%–5,9% pequeno; 6%–13,9% médio; &ge; 14% grande. Cohen, 1988).
                        </p>
                        <p>
                            <strong className="text-slate-800">2. PERMDISP:</strong> verifica se a diferença é um deslocamento real entre médias (p &ge; 0,05) ou se há dispersão desigual nos grupos (p &lt; 0,05).
                        </p>
                        <p>
                            <strong className="text-slate-800">3. Radar e Post-Hoc:</strong> o gráfico compara os grupos à média geral; o Post-Hoc (FDR &lt; 0,05) aponta em quais dimensões a diferença se concentra.
                        </p>
                    </div>
                </div>
            )}
            {modoVisao === 'microclimas' && (
                variaveisSignificativas.length === 0 ? (
                    <div className="bg-white p-8 rounded-xl border border-gray-200 text-center shadow-sm">
                        <ShieldCheck size={48} className="mx-auto text-emerald-500 mb-4" />
                        <h2 className="text-xl font-bold text-slate-900 mb-2">Clima Organizacional Homogêneo</h2>
                        <p className="text-sm text-slate-600 max-w-lg mx-auto">
                            Nenhuma das variáveis demográficas testadas apresentou impacto estatístico comprovado (PERMANOVA p &ge; 0,05). A percepção do clima é sistêmica entre os grupos avaliados.
                        </p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">

                        {/* COLUNA ESQUERDA: SELETOR DE VARIÁVEIS + MÉTRICAS GLOBAIS */}
                        <div className="lg:col-span-4 space-y-4">
                            {/* CARD 1: LISTA DE VARIÁVEIS COM E SEM IMPACTO */}
                            <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm space-y-3.5">
                                <div className="flex items-center justify-between gap-2">
                                    <h2 className="text-base font-bold text-slate-900 tracking-tight">PERMANOVA</h2>
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-indigo-50 text-indigo-700 border border-indigo-100">
                                        <Users size={13} /> {resultados.total_populacao} respondentes válidos
                                    </span>
                                </div>
                                <div className="flex items-center justify-between pt-1">
                                    <h2 className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
                                        Variáveis com Impacto Comprovado (p &lt; 0,05)
                                    </h2>
                                    <span className="text-xs font-semibold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full">
                                        {variaveisSignificativas.length}
                                    </span>
                                </div>

                                <div className="space-y-2.5">
                                    {variaveisSignificativas.map(([nome, dados]) => {
                                        const selecionada = variavelAtual === nome;
                                        return (
                                            <div
                                                key={nome}
                                                onClick={() => setVariavelSelecionada(nome)}
                                                className={`p-3.5 rounded-xl border cursor-pointer transition-all ${selecionada
                                                    ? 'bg-indigo-100 border-indigo-400 shadow-sm ring-1 ring-indigo-300'
                                                    : 'bg-gray-100 border-gray-400 hover:border-indigo-200 hover:bg-gray-200'
                                                    }`}
                                            >
                                                <div className="flex justify-between items-start gap-2 mb-1.5">
                                                    <h3 className={`font-semibold text-sm leading-snug ${selecionada ? 'text-indigo-900' : 'text-slate-800'}`}>
                                                        {nome}
                                                    </h3>
                                                    <span className="text-xs font-bold px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 shrink-0">
                                                        {(dados.r2 * 100).toFixed(1).replace('.', ',')}% R²
                                                    </span>
                                                </div>
                                                <div className="flex items-center justify-between text-[11px] text-slate-400">
                                                    <span>p = {formatarPValor(dados.p_permanova)}</span>
                                                    {dados.n_utilizado !== undefined && (
                                                        <span>
                                                            n = {dados.n_utilizado}
                                                            {dados.n_omitidos > 0 ? ` (-${dados.n_omitidos})` : ''}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>

                                {/* Lista Fixa para Variáveis Sem Impacto ou Sem Variação */}
                                {variaveisInsignificantes.length > 0 && (
                                    <div className="pt-4 mt-2 border-t border-gray-100">
                                        <div className="flex items-center justify-between mb-2.5">
                                            <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                                                Sem Impacto Comprovado (p &ge; 0,05)
                                            </h3>
                                            <span className="text-xs font-medium text-slate-400 bg-gray-100 px-2 py-0.5 rounded-full">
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
                                                        <span className="text-xs font-medium text-slate-600">{nome}</span>
                                                        {dados.motivo_exclusao ? (
                                                            <p className="text-[11px] text-indigo-600 mt-0.5">{dados.motivo_exclusao}</p>
                                                        ) : (
                                                            <p className="text-[11px] text-slate-400 mt-0.5">
                                                                p = {formatarPValor(dados.p_permanova)}
                                                                {dados.n_utilizado !== undefined && (
                                                                    <> • n = {dados.n_utilizado}{dados.n_omitidos > 0 ? ` (-${dados.n_omitidos})` : ''}</>
                                                                )}
                                                            </p>
                                                        )}
                                                    </div>
                                                    <span className="shrink-0 font-mono text-xs text-slate-400">
                                                        {dados.motivo_exclusao ? 'N/A' : `${(dados.r2 * 100).toFixed(1).replace('.', ',')}% R²`}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* CARD 2: MÉTRICAS MULTIVARIADAS DA VARIÁVEL SELECIONADA */}
                            {dadosAtivos && (
                                <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm space-y-3.5">
                                    <div className="border-b border-gray-100 pb-2.5">
                                        <span className="text-base font-bold text-slate-900 block">
                                            Validação Estatística
                                        </span>
                                        <h3 className="text-sm font-medium text-slate-500 truncate mt-0.5" title={variavelAtual}>
                                            {variavelAtual}
                                        </h3>
                                    </div>

                                    {/* R² e PERMANOVA lado a lado */}
                                    <div className="grid grid-cols-2 gap-2.5">
                                        <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                                            <p className="text-xs font-medium text-slate-600">Explicação (R²)</p>
                                            <p className="text-xl font-bold text-indigo-600 mt-0.5">
                                                {(dadosAtivos.r2 * 100).toFixed(1).replace('.', ',')}%
                                            </p>
                                            <p className="text-[11px] text-slate-400">da variância</p>
                                        </div>

                                        <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                                            <p className="text-xs font-medium text-slate-600">PERMANOVA</p>
                                            <p className="text-base font-bold text-slate-900 font-mono mt-1">
                                                p = {formatarPValor(dadosAtivos.p_permanova)}
                                            </p>
                                            <p className="text-[11px] text-slate-400">{(resultados.n_permutacoes || 999).toLocaleString('pt-BR')} permutações</p>
                                        </div>
                                    </div>

                                    {/* PERMDISP ocupando a largura do card */}
                                    <div className="p-3 rounded-lg border bg-slate-50 border-indigo-200">
                                        <div className="flex items-center justify-between text-xs font-medium mb-1">
                                            <span className="text-slate-600">
                                                Validação PERMDISP
                                            </span>
                                            <span className="font-mono text-[11px] text-indigo-700">
                                                p = {formatarPValor(dadosAtivos.p_permdisp)}
                                            </span>
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                            {dadosAtivos.dispersao_diferente ? (
                                                <>
                                                    <AlertTriangle size={15} className="text-indigo-600 shrink-0" />
                                                    <span className="text-xs font-semibold text-indigo-600">Efeito Misto (Local + Dispersão)</span>
                                                </>
                                            ) : (
                                                <>
                                                    <CheckCircle size={15} className="text-indigo-600 shrink-0" />
                                                    <span className="text-xs font-semibold text-indigo-600">Deslocamento Estrutural Real</span>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* COLUNA DIREITA: DETALHES DA VARIÁVEL SELECIONADA */}
                        {dadosAtivos && (
                            <div className="lg:col-span-8 space-y-6">

                                {/* RADAR COMPARATIVO DOS GRUPOS (DESTAQUE VISUAL IMEDIATO) */}
                                <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
                                    <h2 className="text-lg font-bold text-slate-900">
                                        Perfil do Clima de Grupos
                                    </h2>
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2">
                                        <div>
                                            <h2 className="text-lg font-bold text-slate-900">
                                                <span className="font-medium text-slate-600">{variavelAtual}</span>
                                            </h2>
                                        </div>
                                        {dadosAtivos.contagens && (
                                            <div className="flex flex-wrap gap-1.5">
                                                {dadosAtivos.categorias.map((cat, idx) => (
                                                    <span
                                                        key={cat}
                                                        className="text-xs px-2.5 py-0.5 rounded-full bg-gray-50 border border-gray-200 text-slate-600 font-medium"
                                                    >
                                                        <span className="inline-block w-2 h-2 rounded-full mr-1" style={{ backgroundColor: CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length] }} />
                                                        {cat}: <strong className="font-semibold text-slate-800">{dadosAtivos.contagens[cat] ?? '-'}</strong>
                                                    </span>
                                                ))}
                                            </div>
                                        )}
                                        {dadosAtivos.categorias_omitidas && Object.keys(dadosAtivos.categorias_omitidas).length > 0 && (
                                            <div className="mt-2 mb-1 px-3 py-2 rounded-lg bg-amber-50/70 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                                                <AlertTriangle size={14} className="text-amber-600 shrink-0 mt-0.5" />
                                                <div>
                                                    <span className="font-semibold">
                                                        Categorias omitidas da inferência (n &lt; 5):
                                                    </span>{' '}
                                                    {Object.entries(dadosAtivos.categorias_omitidas)
                                                        .map(([cat, n]) => `${cat} (n = ${n})`)
                                                        .join(', ')}
                                                    .{' '}
                                                    <span className="text-amber-700">
                                                        Total analisado nesta variável: n = {dadosAtivos.n_utilizado}. Os registros permanecem disponíveis na visão descritiva geral.
                                                    </span>
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    <div className="h-[400px] w-full mt-2">
                                        <ResponsiveContainer width="100%" height="100%">
                                            <RadarChart cx="50%" cy="50%" outerRadius="72%" data={dadosRadarMicroclimas}>
                                                <PolarGrid stroke="#e5e7eb" gridType="circle" />
                                                <PolarAngleAxis dataKey="dimensao" tick={{ fill: '#334155', fontSize: 11 }} />
                                                <PolarRadiusAxis
                                                    angle={30}
                                                    domain={[1, 216]}
                                                    ticks={ticksEscalaGeometrica}
                                                    tickFormatter={(val) => `${calcularPOMP(Math.cbrt(val)).toFixed(0)}%`}
                                                    tick={{ fill: '#94a3b8', fontSize: 10, fontWeight: 500 }}
                                                />
                                                <RechartsTooltip content={<CustomTooltip />} />
                                                <Legend wrapperStyle={{ paddingTop: '14px', fontSize: '12px' }} />

                                                <Radar name="Média Geral" dataKey="Média Geral" stroke="#64748b" fill="none" strokeDasharray="4 4" strokeWidth={2} />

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
                                                <CheckCheck size={18} className="text-indigo-600" /> Validação Post-Hoc por Dimensão (Kruskal-Wallis + FDR)
                                            </h3>
                                            <p className="text-xs text-slate-400 mt-1">
                                                Correção Benjamini-Hochberg para falsos positivos (FDR &lt; 0,05 em destaque).
                                            </p>
                                        </div>

                                        {qtdPostHocSig > 0 && (
                                            <div className="inline-flex p-0.5 bg-gray-100 rounded-lg border border-gray-200 self-start">
                                                <button
                                                    onClick={() => setFiltroPostHoc('todas')}
                                                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${filtroPostHoc === 'todas' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
                                                        }`}
                                                >
                                                    Todas ({dimensoes.length})
                                                </button>
                                                <button
                                                    onClick={() => setFiltroPostHoc('significativas')}
                                                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${filtroPostHoc === 'significativas' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500'
                                                        }`}
                                                >
                                                    Significativas ({qtdPostHocSig})
                                                </button>
                                            </div>
                                        )}
                                    </div>

                                    <div className="space-y-2.5">
                                        {listaPostHocOrdenada.map(([dimensao, stats]) => {
                                            const isSig = stats.significativo;
                                            const temDunn = isSig && Array.isArray(stats.dunn) && stats.dunn.length > 0;

                                            return (
                                                <div
                                                    key={dimensao}
                                                    className={`p-3.5 rounded-lg border transition-colors ${isSig
                                                        ? 'bg-indigo-50/60 border-indigo-200 text-indigo-950'
                                                        : 'bg-gray-50/70 border-gray-200 text-slate-600'
                                                        }`}
                                                >
                                                    {/* Linha principal: Dimensão + η²H + KW + FDR */}
                                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                                        <div className="flex items-center gap-2.5">
                                                            <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${isSig ? 'bg-indigo-500' : 'bg-gray-300'}`} />
                                                            <span className="font-semibold text-sm">{dimensao}</span>
                                                        </div>

                                                        <div className="flex flex-wrap items-center gap-2 text-xs font-mono shrink-0">
                                                            {(stats.eta2_h ?? stats.epsilon2) !== undefined && (
                                                                <span
                                                                    className={`px-2 py-0.5 rounded border ${isSig
                                                                        ? 'bg-white border-indigo-200 text-indigo-700 font-semibold'
                                                                        : 'bg-white border-gray-200 text-slate-500'
                                                                        }`}
                                                                    title="Tamanho de efeito Eta-quadrado de Kruskal-Wallis (η²H)"
                                                                >
                                                                    η²<sub>H</sub> = {Number(stats.eta2_h ?? stats.epsilon2).toFixed(3).replace('.', ',')}
                                                                </span>
                                                            )}
                                                            <span
                                                                className="px-2 py-0.5 rounded bg-white border border-gray-200 text-slate-600"
                                                                title="P-valor bruto de Kruskal-Wallis"
                                                            >
                                                                KW: p = {formatarPValor(stats.p_raw)}
                                                            </span>
                                                            <span
                                                                className={`px-2 py-0.5 rounded font-semibold border ${isSig
                                                                    ? 'bg-indigo-100 border-indigo-300 text-indigo-800'
                                                                    : 'bg-gray-100 border-gray-200 text-slate-500'
                                                                    }`}
                                                                title="P-valor ajustado por False Discovery Rate"
                                                            >
                                                                FDR: p = {formatarPValor(stats.p_fdr)}
                                                            </span>
                                                        </div>
                                                    </div>

                                                    {/* Subseção do Pós-Teste de Dunn (exibida apenas se FDR < 0,05 e k >= 3) */}
                                                    {temDunn && (
                                                        <div className="mt-2.5 pt-2.5 border-t border-indigo-200/70">
                                                            <p className="text-[11px] font-semibold text-indigo-900/80 mb-1.5">
                                                                Teste de Dunn par-a-par (BH ajustado):
                                                            </p>
                                                            <div className="flex flex-wrap gap-1.5">
                                                                {stats.dunn.map((par, idx) => (
                                                                    <span
                                                                        key={idx}
                                                                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] border ${par.significativo
                                                                            ? 'bg-indigo-100 border-indigo-300 text-indigo-900 font-semibold'
                                                                            : 'bg-white/80 border-gray-200 text-slate-500'
                                                                            }`}
                                                                        title={`z = ${Number(par.z).toFixed(2).replace('.', ',')} | p bruto = ${formatarPValor(par.p_raw)}`}
                                                                    >
                                                                        <span>{par.grupo_a} × {par.grupo_b}</span>
                                                                        <span className="font-mono opacity-85">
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
                                                <p className="text-sm text-slate-800 font-semibold mb-1">Efeito Sistêmico (Padrão Multivariado)</p>
                                                <p className="text-xs text-slate-500 leading-relaxed">
                                                    A diferença entre os grupos é comprovada globalmente na PERMANOVA, mas dilui-se suavemente ao longo de todo o instrumento sem concentrar ruptura isolada numa única dimensão após a correção FDR.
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
                                    <SlidersHorizontal size={16} className="text-indigo-600" />
                                    Filtros
                                </h3>
                                {dadosVisaoGeral.temFiltro && (
                                    <button
                                        onClick={() => setFiltrosGerais({})}
                                        className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                                    >
                                        <RotateCcw size={13} /> Limpar filtros
                                    </button>
                                )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                                {opcoesFiltrosDisponiveis.map(([coluna, opcoes]) => (
                                    <div key={coluna}>
                                        <label className="block text-xs font-medium text-slate-600 mb-1 truncate" title={coluna}>
                                            {coluna}
                                        </label>
                                        <select
                                            value={filtrosGerais[coluna] || 'TODOS'}
                                            onChange={(e) => setFiltrosGerais(prev => ({ ...prev, [coluna]: e.target.value }))}
                                            className="w-full text-xs rounded-lg border border-gray-300 bg-gray-50 px-2.5 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white"
                                        >
                                            <option value="TODOS">Todos os participantes</option>
                                            {opcoes.map(op => (
                                                <option key={op} value={op}>{op}</option>
                                            ))}
                                        </select>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* HERO INDICADOR GERAL DE CLIMA */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm md:col-span-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                            <div>
                                <span className="text-base font-bold text-slate-900 block">
                                    Indicador Geral de Clima Organizacional
                                </span>
                                <div className="flex items-baseline gap-3 mt-1.5">
                                    <span className="text-4xl font-extrabold text-indigo-600">
                                        {dadosVisaoGeral.percentualGlobal.toFixed(1).replace('.', ',')}%
                                    </span>
                                    <span className="text-sm text-slate-600 font-medium">
                                        (Média {dadosVisaoGeral.mediaGlobal.toFixed(2).replace('.', ',')} de 6,00)
                                    </span>
                                </div>
                                <p className="text-xs text-slate-400 mt-1.5">
                                    Síntese global das {dimensoes.length} dimensões avaliadas no recorte atual.
                                </p>
                            </div>

                            {dadosVisaoGeral.temFiltro && dadosVisaoGeral.n > 0 && (
                                <div className="px-4 py-3 rounded-xl border text-right shrink-0 bg-indigo-50 border-indigo-400 text-indigo-600">
                                    <p className="text-xs font-medium">Comparado à organização</p>
                                    <p className="text-xl font-bold mt-0.5">
                                        {dadosVisaoGeral.diferencaPerc > 0 ? '+' : ''}
                                        {dadosVisaoGeral.diferencaPerc.toFixed(1).replace('.', ',')}%
                                    </p>
                                </div>
                            )}
                        </div>

                        <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm flex flex-col justify-center">
                            <span className="text-base font-bold text-slate-900">Amostra do Recorte</span>
                            <div className="flex items-baseline gap-2 mt-1.5">
                                <span className="text-3xl font-bold text-slate-900">{dadosVisaoGeral.n}</span>
                                <span className="text-sm text-slate-500">
                                    de {dadosVisaoGeral.total} respondentes ({((dadosVisaoGeral.n / (dadosVisaoGeral.total || 1)) * 100).toFixed(0)}%)
                                </span>
                            </div>
                            {dadosVisaoGeral.n > 0 && dadosVisaoGeral.n < 5 && (
                                <p className="flex items-center gap-1.5 text-xs text-amber-600 mt-1.5 font-medium">
                                    <AlertTriangle size={14} className="shrink-0" />
                                    <span>Subamostra reduzida. Interprete com cautela.</span>
                                </p>
                            )}
                        </div>
                    </div>

                    {dadosVisaoGeral.n === 0 ? (
                        <div className="bg-white p-8 rounded-xl border border-gray-200 text-center">
                            <p className="text-sm text-slate-600 font-medium">Nenhum participante corresponde simultaneamente aos filtros selecionados.</p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                            {/* RADAR DO CLIMA GERAL */}
                            <div className="lg:col-span-7 bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
                                <h3 className="text-lg font-bold text-slate-900">Perfil do Clima Organizacional</h3>
                                <p className="text-xs text-slate-400 mt-0.5 mb-2">
                                    {dadosVisaoGeral.temFiltro
                                        ? 'Comparativo entre o recorte selecionado e a média global da organização'
                                        : 'Perfil do clima organizacional por dimensões.'}
                                </p>

                                <div className="h-[390px] w-full">
                                    <ResponsiveContainer width="100%" height="100%">
                                        <RadarChart cx="50%" cy="50%" outerRadius="72%" data={dadosRadarGeral}>
                                            <PolarGrid stroke="#e5e7eb" gridType="circle" />
                                            <PolarAngleAxis dataKey="dimensao" tick={{ fill: '#334155', fontSize: 11 }} />
                                            <PolarRadiusAxis
                                                angle={30}
                                                domain={[1, 216]}
                                                ticks={ticksEscalaGeometrica}
                                                tickFormatter={(val) => `${calcularPOMP(Math.cbrt(val)).toFixed(0)}%`}
                                                tick={{ fill: '#94a3b8', fontSize: 10 }}
                                            />
                                            <RechartsTooltip content={<CustomTooltip />} />
                                            <Legend wrapperStyle={{ paddingTop: '12px', fontSize: '12px' }} />

                                            {dadosVisaoGeral.temFiltro && (
                                                <Radar
                                                    name="Geral"
                                                    dataKey="Geral"
                                                    stroke="#94a3b8"
                                                    fill="none"
                                                    strokeDasharray="4 4"
                                                    strokeWidth={2}
                                                />
                                            )}

                                            <Radar
                                                name={dadosVisaoGeral.temFiltro ? 'Recorte Selecionado' : 'Geral'}
                                                dataKey={dadosVisaoGeral.temFiltro ? 'Recorte Selecionado' : 'Geral'}
                                                stroke="#4f46e5"
                                                fill="#4f46e5"
                                                fillOpacity={0.22}
                                                strokeWidth={2.5}
                                            />
                                        </RadarChart>
                                    </ResponsiveContainer>
                                </div>
                            </div>

                            {/* RANKING HORIZONTAL DAS DIMENSÕES */}
                            <div className="lg:col-span-5 bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
                                <h3 className="text-lg font-bold text-slate-900">Indicadores por Dimensão</h3>
                                <p className="text-xs text-slate-400 mt-0.5 mb-4">Ordenados do maior nível de satisfação ao mais crítico</p>

                                <div className="space-y-3.5">
                                    {Object.entries(dadosVisaoGeral.statsDim)
                                        .sort((a, b) => b[1].media - a[1].media)
                                        .map(([dim, st]) => {
                                            const corBarra = st.percentual >= 80
                                                ? '#4f46e5' // indigo-600
                                                : st.percentual >= 65
                                                    ? '#818cf8' // indigo-400
                                                    : '#c7d2fe'; // indigo-200

                                            return (
                                                <div key={dim} className="space-y-1">
                                                    <div className="flex justify-between items-baseline gap-2">
                                                        <span className="text-sm font-medium text-slate-700 truncate" title={dim}>{dim}</span>
                                                        <span className="shrink-0 font-mono text-xs text-slate-600">
                                                            <span className="text-[11px] text-slate-400">
                                                                (média:{st.media.toFixed(2).replace('.', ',')} desvio-padrão: ± {st.dp.toFixed(2).replace('.', ',')} • n={st.n_validos})
                                                            </span>
                                                            <strong className="font-semibold text-slate-900">{st.percentual.toFixed(1).replace('.', ',')}%</strong>{' '}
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
                        <p className="font-semibold text-slate-800 mb-1.5">Como interpretar o Modelo Aditivo Global:</p>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <p>
                                <strong className="text-slate-800">1. Controle de Confundimento:</strong> avalia todas as variáveis demográficas ao mesmo tempo, descontando a sobreposição entre elas.
                            </p>
                            <p>
                                <strong className="text-slate-800">2. R² Bruto vs. Marginal:</strong> se uma variável perde força no R² marginal (p &ge; 0,05), parte do seu efeito isolado era compartilhado com outro fator.
                            </p>
                            <p>
                                <strong className="text-slate-800">3. R² Conjunto:</strong> mostra o percentual total da variação do clima explicado simultaneamente pelo conjunto de variáveis.
                            </p>
                        </div>
                    </div>

                    {!modeloAditivo ? (
                        <div className="bg-white p-8 rounded-xl border border-gray-200 text-center shadow-sm">
                            <Layers size={40} className="mx-auto text-indigo-400 mb-3" />
                            <h3 className="text-base font-bold text-slate-900">Modelo Multifatorial ainda não processado</h3>
                            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                                Reprocesse este repositório na tela de Processamento para gerar o Modelo Aditivo Global e as Interações 2×2.
                            </p>
                        </div>
                    ) : !modeloAditivo.viavel ? (
                        <div className="bg-white p-8 rounded-xl border border-gray-200 text-center shadow-sm">
                            <AlertTriangle size={40} className="mx-auto text-indigo-500 mb-3" />
                            <h3 className="text-base font-bold text-slate-900">Modelo Aditivo Indisponível</h3>
                            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                                {modeloAditivo.motivo}
                            </p>
                        </div>
                    ) : (
                        <>
                            {/* HERO KPIs DO MODELO GLOBAL */}
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm">
                                    <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                                        Explicação Conjunta (R² Total)
                                    </span>
                                    <div className="flex items-baseline gap-2.5 mt-1.5 flex-wrap">
                                        <span className="text-3xl font-extrabold text-indigo-600">
                                            {modeloAditivo.r2_conjunto_pct.toFixed(1).replace('.', ',')}%
                                        </span>
                                        {modeloAditivo.r2_ajustado_pct !== undefined && (
                                            <span
                                                className="text-xs font-semibold px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 font-mono"
                                                title="R² ajustado de Peres-Neto et al. (2006)"
                                            >
                                                R² adj: {modeloAditivo.r2_ajustado_pct.toFixed(1).replace('.', ',')}%
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-xs text-slate-400 mt-1">
                                        Resíduo não explicado: {modeloAditivo.r2_residuo_pct.toFixed(1).replace('.', ',')}%
                                    </p>
                                </div>

                                <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm">
                                    <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                                        Amostra Conjunta (Listwise)
                                    </span>
                                    <div className="flex items-baseline gap-2 mt-1.5">
                                        <span className="text-3xl font-bold text-slate-900">
                                            {modeloAditivo.n_utilizado}
                                        </span>
                                        <span className="text-xs text-slate-500">
                                            de {modeloAditivo.n_original} ({modeloAditivo.retencao_pct.toFixed(1).replace('.', ',')}%)
                                        </span>
                                    </div>
                                    <p className="text-xs text-slate-400 mt-1">
                                        Categorias com n &lt; 5 removidas automaticamente.
                                    </p>
                                </div>

                                <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm">
                                    <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                                        Efeitos Próprios Confirmados
                                    </span>
                                    <div className="flex items-baseline gap-2 mt-1.5">
                                        <span className="text-3xl font-bold text-indigo-600">
                                            {modeloAditivo.termos.filter(t => t.significativo_marginal).length}
                                        </span>
                                        <span className="text-xs text-slate-500">
                                            de {modeloAditivo.termos.length} variáveis no modelo
                                        </span>
                                    </div>
                                    <p className="text-xs text-slate-400 mt-1">
                                        df do resíduo: {modeloAditivo.df_residuo} • {(resultados.n_permutacoes || 999).toLocaleString('pt-BR')} permutações.
                                    </p>
                                </div>
                            </div>

                            {/* TABELA COMPARATIVA: BRUTO VS. MARGINAL */}
                            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
                                <div className="p-5 border-b border-gray-100">
                                    <h3 className="text-lg font-bold text-slate-900">
                                        Decomposição Marginal por Variável (Tipo II)
                                    </h3>
                                    <p className="text-xs text-slate-400 mt-0.5">
                                        Comparativo entre o efeito isolado (unifatorial) e o efeito líquido controlado pelas demais variáveis.
                                    </p>
                                </div>

                                <div className="overflow-x-auto">
                                    <table className="w-full text-left border-collapse">
                                        <thead>
                                            <tr className="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-slate-600 uppercase tracking-wider">
                                                <th className="p-4">Variável Demográfica</th>
                                                <th className="p-4 text-right">R² Bruto</th>
                                                <th className="p-4 text-right">p Bruto</th>
                                                <th className="p-4 text-right">R² Marginal</th>
                                                <th className="p-4 text-right">Pseudo-F</th>
                                                <th className="p-4 text-right">p Marginal</th>
                                                <th className="p-4 text-center">Diagnóstico</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-gray-100 text-sm">
                                            {modeloAditivo.termos.map((termo) => {
                                                const sig = termo.significativo_marginal;
                                                return (
                                                    <tr
                                                        key={termo.variavel}
                                                        className={sig ? 'bg-indigo-50/40 hover:bg-indigo-50/70 transition-colors' : 'hover:bg-slate-50 transition-colors'}
                                                    >
                                                        <td className="p-4 font-semibold text-slate-800">
                                                            {termo.variavel}
                                                            <span className="ml-2 text-[11px] font-normal text-slate-400">
                                                                (df = {termo.df})
                                                            </span>
                                                        </td>
                                                        <td className="p-4 text-right font-mono text-xs text-slate-500">
                                                            {termo.r2_bruto !== null ? `${termo.r2_bruto.toFixed(1).replace('.', ',')}%` : '-'}
                                                        </td>
                                                        <td className="p-4 text-right font-mono text-xs text-slate-500">
                                                            {formatarPValor(termo.p_bruto)}
                                                        </td>
                                                        <td className="p-4 text-right font-mono text-sm font-bold text-indigo-700">
                                                            {termo.r2_marginal.toFixed(1).replace('.', ',')}%
                                                        </td>
                                                        <td className="p-4 text-right font-mono text-xs text-slate-600">
                                                            {termo.pseudo_f.toFixed(2).replace('.', ',')}
                                                        </td>
                                                        <td className="p-4 text-right font-mono text-xs font-semibold text-slate-800">
                                                            {formatarPValor(termo.p_marginal)}
                                                        </td>
                                                        <td className="p-4 text-center">
                                                            {sig ? (
                                                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-100 text-indigo-800 border border-indigo-200">
                                                                    <CheckCircle size={12} /> Efeito próprio
                                                                </span>
                                                            ) : (
                                                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-slate-500 border border-gray-200">
                                                                    Sem efeito líquido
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
                        <p className="font-semibold text-slate-800 mb-1.5">Como interpretar as Interações 2×2:</p>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <p>
                                <strong className="text-slate-800">1. Interação Significativa (FDR &lt; 0,05):</strong> comprova, após correção Benjamini-Hochberg para múltiplos pares, que a combinação dos dois fatores gera um microclima próprio além da soma dos efeitos isolados.
                            </p>
                            <p>
                                <strong className="text-slate-800">2. Trava de Subgrupos (n &ge; 5):</strong> combinações raras são descartadas; pares que retêm menos de 65% da amostra são marcados como inviáveis.
                            </p>
                            <p>
                                <strong className="text-slate-800">3. Radar Combinado:</strong> exibe o perfil médio de cada subgrupo válido (ex.: Fator A + Fator B) em comparação à média geral.
                            </p>
                        </div>
                    </div>

                    {interacoes2a2.length === 0 ? (
                        <div className="bg-white p-8 rounded-xl border border-gray-200 text-center shadow-sm">
                            <GitMerge size={40} className="mx-auto text-indigo-400 mb-3" />
                            <h3 className="text-base font-bold text-slate-900">Nenhuma interação 2×2 disponível</h3>
                            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                                Reprocesse este repositório na tela de Processamento ou verifique se há ao menos 2 variáveis demográficas mapeadas.
                            </p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">

                            {/* COLUNA ESQUERDA: LISTA DE PARES + DECOMPOSIÇÃO FATORIAL */}
                            <div className="lg:col-span-4 space-y-4">
                                <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm space-y-3.5">
                                    <div className="flex items-center justify-between gap-2">
                                        <h2 className="text-base font-bold text-slate-900 tracking-tight">Pares Avaliados</h2>
                                        <span className="text-xs font-semibold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full">
                                            {paresViaveis.length} viáveis
                                        </span>
                                    </div>

                                    {paresViaveis.length === 0 ? (
                                        <p className="text-xs text-slate-500">
                                            Nenhum par atingiu a retenção amostral mínima após filtrar subgrupos com n &lt; 5.
                                        </p>
                                    ) : (
                                        <div className="space-y-2.5">
                                            {paresViaveis.map((item) => {
                                                const selecionado = parAtual?.par === item.par;
                                                const sig = item.interacao?.significativa;
                                                return (
                                                    <div
                                                        key={item.par}
                                                        onClick={() => setParSelecionado(item.par)}
                                                        className={`p-3.5 rounded-xl border cursor-pointer transition-all ${selecionado
                                                            ? 'bg-indigo-100 border-indigo-400 shadow-sm ring-1 ring-indigo-300'
                                                            : 'bg-gray-50 border-gray-200 hover:border-indigo-200 hover:bg-gray-100'
                                                            }`}
                                                    >
                                                        <div className="flex justify-between items-start gap-2 mb-1.5">
                                                            <h3 className={`font-semibold text-sm leading-snug ${selecionado ? 'text-indigo-900' : 'text-slate-800'}`}>
                                                                {item.par}
                                                            </h3>
                                                            <span className={`text-xs font-bold px-2 py-0.5 rounded shrink-0 ${sig
                                                                ? 'bg-indigo-600 text-white'
                                                                : 'bg-indigo-100 text-indigo-800'
                                                                }`}>
                                                                {item.interacao.r2_pct.toFixed(1).replace('.', ',')}% R²
                                                            </span>
                                                        </div>
                                                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                                                            <span>
                                                                p = {formatarPValor(item.interacao.p_valor)}
                                                                {item.interacao.p_fdr !== undefined && (
                                                                    <strong className={`ml-1.5 ${sig ? 'text-indigo-700' : 'text-slate-600'}`}>
                                                                        • FDR = {formatarPValor(item.interacao.p_fdr)}
                                                                    </strong>
                                                                )}
                                                            </span>
                                                            <span className="shrink-0">n = {item.n_utilizado} ({item.retencao_pct}%)</span>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}

                                    {paresInviaveis.length > 0 && (
                                        <div className="pt-4 mt-2 border-t border-gray-100">
                                            <div className="flex items-center justify-between mb-2.5">
                                                <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                                                    Pares Inviáveis
                                                </h3>
                                                <span className="text-xs font-medium text-slate-400 bg-gray-100 px-2 py-0.5 rounded-full">
                                                    {paresInviaveis.length}
                                                </span>
                                            </div>
                                            <div className="space-y-2">
                                                {paresInviaveis.map((item) => (
                                                    <div key={item.par} className="p-2.5 bg-gray-50 rounded-lg border border-gray-100">
                                                        <p className="text-xs font-medium text-slate-600">{item.par}</p>
                                                        <p className="text-[11px] text-slate-400 mt-0.5">{item.motivo}</p>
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
                                            <span className="text-base font-bold text-slate-900 block">
                                                Decomposição Fatorial
                                            </span>
                                            <h3 className="text-xs font-medium text-slate-500 mt-0.5">
                                                {parAtual.par} • {parAtual.n_subgrupos} subgrupos válidos
                                            </h3>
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
                                                ? 'bg-indigo-50 border-indigo-300'
                                                : 'bg-slate-50 border-slate-200'
                                                }`}>
                                                <div className="flex justify-between items-center mb-1">
                                                    <span className="font-semibold text-indigo-900">
                                                        Interação ({parAtual.var_a} × {parAtual.var_b})
                                                    </span>
                                                    <span className="font-mono font-bold text-indigo-700">
                                                        {parAtual.interacao.r2_pct.toFixed(1).replace('.', ',')}% R²
                                                    </span>
                                                </div>
                                                <div className="flex flex-wrap justify-between items-center gap-1 text-[11px] text-slate-600">
                                                    <span>F = {parAtual.interacao.pseudo_f.toFixed(2).replace('.', ',')} (df = {parAtual.interacao.df})</span>
                                                    <span className="font-mono">
                                                        p = {formatarPValor(parAtual.interacao.p_valor)}
                                                        {parAtual.interacao.p_fdr !== undefined && (
                                                            <strong className="ml-1.5 text-indigo-800">
                                                                • FDR = {formatarPValor(parAtual.interacao.p_fdr)}
                                                            </strong>
                                                        )}
                                                    </span>
                                                </div>
                                            </div>

                                            {/* VALIDAÇÃO PERMDISP DOS SUBGRUPOS COMBINADOS */}
                                            {parAtual.permdisp && (
                                                <div className="p-3 rounded-lg border bg-slate-50 border-indigo-200">
                                                    <div className="flex items-center justify-between text-xs font-medium mb-1">
                                                        <span className="text-slate-600">Validação PERMDISP (subgrupos)</span>
                                                        <span className="font-mono text-[11px] text-indigo-700">
                                                            p = {formatarPValor(parAtual.permdisp.p_valor)}
                                                        </span>
                                                    </div>
                                                    <div className="flex items-center gap-1.5">
                                                        {parAtual.permdisp.dispersao_diferente ? (
                                                            <>
                                                                <AlertTriangle size={15} className="text-indigo-600 shrink-0" />
                                                                <span className="text-xs font-semibold text-indigo-600">
                                                                    Efeito Misto (Local + Dispersão)
                                                                </span>
                                                            </>
                                                        ) : (
                                                            <>
                                                                <CheckCircle size={15} className="text-indigo-600 shrink-0" />
                                                                <span className="text-xs font-semibold text-indigo-600">
                                                                    Dispersão Homogênea entre Subgrupos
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
                                                    Perfil dos Subgrupos Combinados
                                                </h2>
                                                <p className="text-xs text-slate-500 mt-0.5">
                                                    {parAtual.par} — {parAtual.interacao.significativa
                                                        ? 'Interação estatisticamente significativa (FDR < 0,05).'
                                                        : 'Interação não significativa após correção FDR (efeitos atuam de forma aditiva).'}
                                                </p>
                                            </div>
                                            <span className={`text-xs font-semibold px-2.5 py-1 rounded-full self-start shrink-0 ${parAtual.interacao.significativa
                                                ? 'bg-indigo-100 text-indigo-800 border border-indigo-200'
                                                : 'bg-gray-100 text-slate-600 border border-gray-200'
                                                }`}>
                                                {parAtual.interacao.significativa ? 'Microclima combinado' : 'Sem interação'}
                                            </span>
                                        </div>

                                        <div className="flex flex-wrap gap-1.5 mb-3">
                                            {subgruposParAtual.map(([nomeSub, infoSub], idx) => (
                                                <span
                                                    key={nomeSub}
                                                    className="text-xs px-2.5 py-0.5 rounded-full bg-gray-50 border border-gray-200 text-slate-600 font-medium"
                                                >
                                                    <span
                                                        className="inline-block w-2 h-2 rounded-full mr-1"
                                                        style={{ backgroundColor: CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length] }}
                                                    />
                                                    {nomeSub}: <strong className="font-semibold text-slate-800">{infoSub.n}</strong>
                                                </span>
                                            ))}
                                        </div>

                                        <div className="h-[420px] w-full mt-2">
                                            <ResponsiveContainer width="100%" height="100%">
                                                <RadarChart cx="50%" cy="50%" outerRadius="72%" data={dadosRadarInteracao}>
                                                    <PolarGrid stroke="#e5e7eb" gridType="circle" />
                                                    <PolarAngleAxis dataKey="dimensao" tick={{ fill: '#334155', fontSize: 11 }} />
                                                    <PolarRadiusAxis
                                                        angle={30}
                                                        domain={[1, 216]}
                                                        ticks={ticksEscalaGeometrica}
                                                        tickFormatter={(val) => `${calcularPOMP(Math.cbrt(val)).toFixed(0)}%`}
                                                        tick={{ fill: '#94a3b8', fontSize: 10, fontWeight: 500 }}
                                                    />
                                                    <RechartsTooltip content={<CustomTooltip />} />
                                                    <Legend wrapperStyle={{ paddingTop: '14px', fontSize: '12px' }} />

                                                    <Radar name="Média Geral" dataKey="Média Geral" stroke="#64748b" fill="none" strokeDasharray="4 4" strokeWidth={2} />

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
                                    {/* POST-HOC POR DIMENSÃO (EXIBIDO APENAS SE A INTERAÇÃO FOR SIGNIFICATIVA NO FDR) */}
                                    {parAtual.interacao.significativa && parAtual.post_hoc && Object.keys(parAtual.post_hoc).length > 0 && (
                                        <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
                                            <div className="mb-4">
                                                <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                                                    <CheckCheck size={18} className="text-indigo-600" /> Dimensões que Lideram a Divergência
                                                </h3>
                                                <p className="text-xs text-slate-400 mt-1">
                                                    Teste de Kruskal-Wallis entre os subgrupos combinados (efeito conjunto) com correção FDR (destaque para FDR &lt; 0,05).
                                                </p>
                                            </div>

                                            <div className="space-y-2">
                                                {Object.entries(parAtual.post_hoc)
                                                    .sort((a, b) => a[1].p_fdr - b[1].p_fdr)
                                                    .map(([dim, stats]) => (
                                                        <div
                                                            key={dim}
                                                            className={`p-3 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${stats.significativo
                                                                ? 'bg-indigo-50/60 border-indigo-200 text-indigo-950'
                                                                : 'bg-gray-50/70 border-gray-200 text-slate-600'
                                                                }`}
                                                        >
                                                            <div className="flex items-center gap-2.5">
                                                                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${stats.significativo ? 'bg-indigo-500' : 'bg-gray-300'}`} />
                                                                <span className="font-semibold text-sm">{dim}</span>
                                                            </div>
                                                            <div className="flex items-center gap-2 text-xs font-mono shrink-0">
                                                                <span className="px-2 py-0.5 rounded bg-white border border-gray-200 text-slate-600">
                                                                    KW: p = {formatarPValor(stats.p_raw)}
                                                                </span>
                                                                <span className={`px-2 py-0.5 rounded font-semibold border ${stats.significativo
                                                                    ? 'bg-indigo-100 border-indigo-300 text-indigo-800'
                                                                    : 'bg-gray-100 border-gray-200 text-slate-500'
                                                                    }`}>
                                                                    FDR: p = {formatarPValor(stats.p_fdr)}
                                                                </span>
                                                            </div>
                                                        </div>
                                                    ))}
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
                <div className="fixed inset-0 z-50 flex justify-end">
                    {/* Fundo escurecido clicável */}
                    <div
                        className="fixed inset-0 bg-black/30 backdrop-blur-[1px] transition-opacity"
                        onClick={() => setDrawerCronbachAberto(false)}
                    />

                    {/* Painel Lateral */}
                    <div className="relative z-10 w-full max-w-md bg-white h-full shadow-2xl border-l border-gray-200 flex flex-col">
                        <div className="p-5 border-b border-gray-100 flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <Blocks className="text-indigo-600" size={22} />
                                <div>
                                    <h3 className="font-bold text-slate-900 text-lg">Consistência Interna</h3>
                                    <p className="text-xs text-slate-500">Coeficiente Alfa de Cronbach (α)</p>
                                </div>
                            </div>
                            <button
                                onClick={() => setDrawerCronbachAberto(false)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-gray-100"
                            >
                                <X size={20} />
                            </button>
                        </div>

                        <div className="p-5 overflow-y-auto flex-1 space-y-3">
                            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-500 leading-relaxed">
                                Valores <strong className="text-slate-700">α ≥ 0,70</strong> indicam alta confiabilidade psicométrica. Valores entre <strong className="text-slate-700">0,60 e 0,69</strong> são aceitáveis em pesquisas exploratórias.
                            </div>

                            {Object.entries(resultados.alfa_cronbach)
                                .sort((a, b) => (typeof b[1].alfa === 'number' ? b[1].alfa : -Infinity) - (typeof a[1].alfa === 'number' ? a[1].alfa : -Infinity))
                                .map(([dim, stats]) => {
                                    const isNum = typeof stats.alfa === 'number';
                                    const alfaVal = isNum ? stats.alfa : 0;

                                    const statusColor = !isNum
                                        ? 'text-slate-500 bg-gray-50 border-gray-200'
                                        : alfaVal >= 0.7
                                            ? 'text-indigo-600 bg-indigo-50/70 border-indigo-200'
                                            : alfaVal >= 0.6
                                                ? 'text-indigo-300 bg-indigo-50/70 border-indigo-200'
                                                : 'text-red-400 bg-indigo-50/70 border-indigo-200';

                                    return (
                                        <div key={dim} className={`p-3.5 rounded-xl border ${statusColor} flex justify-between items-center gap-3`}>
                                            <div>
                                                <p className="font-semibold text-sm">{dim}</p>
                                                <p className="text-xs opacity-75">
                                                    {stats.itens} itens avaliados {stats.n_validos ? `• n = ${stats.n_validos}` : ''}
                                                </p>
                                            </div>
                                            <div className="text-right shrink-0">
                                                <p className="text-lg font-bold font-mono">
                                                    {isNum ? alfaVal.toFixed(3).replace('.', ',') : 'N/A'}
                                                </p>
                                                {isNum && alfaVal < 0.6 && (
                                                    <span className="text-[11px] font-semibold uppercase inline-flex items-center gap-1 mt-0.5">
                                                        <AlertTriangle size={11} /> {alfaVal < 0 ? 'Verificar itens invertidos' : 'Revisar escala'}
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