import { useState, useEffect, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import {
    BarChart2, ArrowLeft, FileSpreadsheet,
    Users, CheckCircle, AlertTriangle,
    ShieldCheck, SlidersHorizontal, X,
    RotateCcw, Cloud, UserGroup, Blocks, CheckCheck
} from 'lucide-react';
import {
    ResponsiveContainer, Tooltip as RechartsTooltip,
    Radar, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Legend
} from 'recharts';

const CORES_CATEGORIAS = ['#00b4d8', '#9d4edd', '#f72585', '#ff7b00', '#48cae4', '#7209b7', '#03045e'];
const COR_PRIMARIA = '#0a2540';

export default function Resultados() {
    const { t } = useTranslation();
    const location = useLocation();
    const datasets = useLiveQuery(() => db.datasets.toArray());

    const [datasetAtivo, setDatasetAtivo] = useState(null);
    const [variavelSelecionada, setVariavelSelecionada] = useState(null);

    // Novos estados de navegabilidade
    const [modoVisao, setModoVisao] = useState('microclimas'); // 'microclimas' | 'geral'
    const [drawerCronbachAberto, setDrawerCronbachAberto] = useState(false);
    const [semImpactoAberto, setSemImpactoAberto] = useState(false);
    const [filtroPostHoc, setFiltroPostHoc] = useState('significativas'); // 'significativas' | 'todas'
    const [filtrosGerais, setFiltrosGerais] = useState({});

    // Reseta estados ao clicar no menu lateral principal da aplicação
    useEffect(() => {
        setDatasetAtivo(null);
        setVariavelSelecionada(null);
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
                        percentual: Number(((media / 6) * 100).toFixed(1))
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
                ? Number(((mediaGlobalFiltrada / 6) * 100).toFixed(1))
                : 0;
            const percBase = panoramaGeral?.percentual_global ?? Number((((Object.values(mediasRefGeral).reduce((a, b) => a + b, 0) / (dimensoes.length || 1)) / 6) * 100).toFixed(1));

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
            statsFallback[dim] = { media: m, dp: 0, n_validos: totalBaseGeral, percentual: Number(((m / 6) * 100).toFixed(1)) };
        });
        const mGlobal = dimensoes.length > 0 ? Object.values(mediasRefGeral).reduce((a, b) => a + b, 0) / dimensoes.length : 0;

        return {
            n: totalBaseGeral,
            total: totalBaseGeral,
            temFiltro: false,
            mediaGlobal: Number(mGlobal.toFixed(2)),
            percentualGlobal: Number(((mGlobal / 6) * 100).toFixed(1)),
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
                            const percentual = ((valorBase / 6) * 100).toFixed(1).replace('.', ',');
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
                    <div className="inline-flex p-1 bg-gray-100 rounded-lg border border-gray-200">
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
                            onClick={() => setModoVisao('geral')}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${modoVisao === 'geral'
                                ? 'bg-white text-indigo-600 shadow-sm'
                                : 'text-slate-600 hover:text-slate-900'
                                }`}
                        >
                            <Cloud size={14} /> Clima Organizacional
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
                    {modoVisao === 'microclimas' ? 'Clima de Grupo' : 'Clima Organizacional'}
                </h2>
                <p className="text-sm text-slate-500 mt-0.5">
                    {modoVisao === 'microclimas'
                        ? 'Análise multivariada de microclimas por variáveis demográficas (PERMANOVA)'
                        : 'Panorama descritivo geral e recortes demográficos'}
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
                            Nenhuma das variáveis demográficas testadas apresentou impacto estatístico comprovado (PERMANOVA p &gt; 0,05). A percepção do clima é sistêmica entre os grupos avaliados.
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
                                                Sem Impacto Comprovado (p &gt; 0,05)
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
                                                            <p className="text-[11px] text-slate-400 mt-0.5">p = {formatarPValor(dados.p_permanova)}</p>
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
                                            <p className="text-[11px] text-slate-400">999 permutações</p>
                                        </div>
                                    </div>

                                    {/* PERMDISP ocupando a largura do card */}
                                    <div className={`p-3 rounded-lg border ${dadosAtivos.dispersao_diferente
                                        ? 'bg-slate-50 border-indigo-200'
                                        : 'bg-slate-50 border-indigo-200'
                                        }`}>
                                        <div className="flex items-center justify-between text-xs font-medium mb-1">
                                            <span className={dadosAtivos.dispersao_diferente ? 'text-slate-600' : 'text-slate-600'}>
                                                Validação PERMDISP
                                            </span>
                                            <span className={`font-mono text-[11px] ${dadosAtivos.dispersao_diferente ? 'text-indigo-700' : 'text-indigo-700'}`}>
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
                                                    tickFormatter={(val) => `${((Math.cbrt(val) / 6) * 100).toFixed(0)}%`}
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

                                    <div className="space-y-2">
                                        {listaPostHocOrdenada.map(([dimensao, stats]) => {
                                            const isSig = stats.significativo;
                                            return (
                                                <div
                                                    key={dimensao}
                                                    className={`p-3 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-colors ${isSig
                                                        ? 'bg-indigo-50/60 border-indigo-200 text-indigo-950'
                                                        : 'bg-gray-50/70 border-gray-200 text-slate-600'
                                                        }`}
                                                >
                                                    <div className="flex items-center gap-2.5">
                                                        <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${isSig ? 'bg-indigo-500' : 'bg-gray-300'}`} />
                                                        <span className="font-semibold text-sm">{dimensao}</span>
                                                    </div>

                                                    <div className="flex items-center gap-2 text-xs font-mono shrink-0">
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
                                <div className={`px-4 py-3 rounded-xl border text-right shrink-0 ${dadosVisaoGeral.diferencaPerc >= 0
                                    ? 'bg-indigo-50 border-indigo-400 text-indigo-600'
                                    : 'bg-indigo-50 border-indigo-400 text-indigo-600'
                                    }`}>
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
                                                tickFormatter={(val) => `${((Math.cbrt(val) / 6) * 100).toFixed(0)}%`}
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
                                                        <div className="h-2 rounded-full transition-all duration-300" style={{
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
                                .sort((a, b) => (typeof b[1].alfa === 'number' ? b[1].alfa : -1) - (typeof a[1].alfa === 'number' ? a[1].alfa : -1))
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
                                                        <AlertTriangle size={11} /> Revisar escala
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