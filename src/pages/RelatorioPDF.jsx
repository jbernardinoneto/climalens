import { useTranslation } from 'react-i18next';
import {
    Radar,
    RadarChart,
    PolarGrid,
    PolarAngleAxis,
    PolarRadiusAxis,
    Legend,
} from 'recharts';
import { CheckCircle, AlertTriangle } from 'lucide-react';

const CORES_CATEGORIAS = [
    '#08273D', '#D62828', '#F4A261', '#4361EE', '#E76F51', '#52B788',
    '#9B2226', '#2EC4B6', '#7209B7', '#E9C46A', '#168AAD', '#6C757D',
];

const TICKS_ESCALA = [1, 8, 27, 64, 125, 216];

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

export default function RelatorioPDF({ dataset }) {
    const { t, i18n } = useTranslation();
    const resultados = dataset?.estadoProcessamento?.resultadosGerais;

    if (!dataset || !resultados) return null;

    const demografia = resultados.demografia || {};
    const dimensoes = resultados.dimensoes_avaliadas || [];
    const mediaGeral = resultados.media_geral || {};
    const panoramaGeral = resultados.panorama_geral || null;
    const modeloAditivo = resultados.modelo_aditivo || null;
    const interacoes2a2 = resultados.interacoes_2a2 || [];

    const opcoesCalculo =
        resultados.opcoes_calculo || dataset.estadoProcessamento?.opcoesCalculo || {};
    const metodoMediaGeral = opcoesCalculo.metodoMedia || 'respondente';
    const metodoPercentualGeral = opcoesCalculo.metodoPercentual || 'pomp';

    const formatarPValor = (val) => {
        if (val === undefined || val === null) return '-';
        if (val < 0.001) return t('resultsPage.pValueLessThan');
        return val.toFixed(3).replace('.', ',');
    };

    // --- Dados da Visão Geral ---
    const totalBaseGeral = resultados.total_populacao_geral ?? resultados.total_populacao;
    const mediasRefGeral = resultados.media_geral_clima || mediaGeral;
    const statsDimGeral = panoramaGeral?.estatisticas_dimensoes || {};
    const mediaGlobal = Number((panoramaGeral?.media_global ?? 0).toFixed(2));
    const percentualGlobal = Number((panoramaGeral?.percentual_global ?? 0).toFixed(1));

    const dadosRadarGeral = dimensoes.map((dim) => {
        const notaGeral = mediasRefGeral[dim] || 0;
        return {
            dimensao: dim,
            Geral: Math.pow(notaGeral || 1, 3),
        };
    });

    // --- Dados de Microclimas (Etapa 1) ---
    const variaveisSignificativas = Object.entries(demografia)
        .filter(([_, d]) => d.significativo)
        .sort((a, b) => b[1].r2 - a[1].r2);

    // --- Dados de Interações 2x2 (Etapa 3) ---
    const paresSignificativos = interacoes2a2.filter(
        (p) => p.viavel && p.interacao?.significativa
    );

    return (
        <div className="bg-white text-slate-900 p-4 space-y-8">
            {/* CABEÇALHO DO RELATÓRIO */}
            {/* CABEÇALHO INSTITUCIONAL (APENAS NA PRIMEIRA PÁGINA) */}
            <header className="border-b-2 border-sky-800 pb-4 space-y-4">
                <div className="flex items-start justify-between gap-4">
                    <div className="flex items-center gap-3.5">
                        <img
                            src="public/logo.png"
                            alt={t('resultsPage.pdfLogoAlt')}
                            className="h-12 w-auto object-contain shrink-0"
                        />
                        <div>
                            <p className="text-sm font-bold text-sky-900">
                                {t('resultsPage.pdfSystemDescription')}
                            </p>
                            <p className="text-xs text-slate-600 mt-0.5 leading-relaxed max-w-md">
                                {t('resultsPage.pdfSystemCredits')}
                            </p>
                        </div>
                    </div>

                    <div className="text-right text-xs text-slate-600 space-y-0.5 shrink-0">
                        <p>
                            {t('resultsPage.pdfGeneratedAt', {
                                date: new Date().toLocaleDateString(i18n.language),
                            })}
                        </p>
                        <p>
                            {t('resultsPage.validRespondentsBadge', { count: resultados.total_populacao })}
                        </p>
                    </div>
                </div>

                <div className="pt-2 border-t border-gray-200">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-sky-800">
                        {t('resultsPage.pdfReportHeaderTag')}
                    </p>
                    <h1 className="text-2xl font-bold text-slate-900 mt-0.5">{dataset.nome}</h1>
                </div>
            </header>

            {/* ================================================================= */}
            {/* SEÇÃO 1: CLIMA ORGANIZACIONAL GERAL                               */}
            {/* ================================================================= */}
            <section className="space-y-4">
                <div className="flex items-center justify-between border-b border-gray-200 pb-2">
                    <div>
                        <h2 className="text-xl font-bold text-slate-900">
                            1. {t('resultsPage.views.geralTitle')}
                        </h2>
                        <p className="text-xs text-slate-500">{t('resultsPage.views.geralSubtitle')}</p>
                    </div>
                    <div className="text-xs text-slate-600 text-right">
                        <span className="font-semibold">{t('resultsPage.activeMeansPrefix')}</span>{' '}
                        {metodoMediaGeral === 'itens_dimensao'
                            ? t('resultsPage.activeWeightedMean')
                            : t('resultsPage.activeRespondentMean')}{' '}
                        • <span className="font-semibold">{t('resultsPage.activeScalePrefix')}</span>{' '}
                        {metodoPercentualGeral === 'proporcional'
                            ? t('resultsPage.activeDirectScale')
                            : t('resultsPage.activePompScale')}
                    </div>
                </div>

                {/* KPIs Gerais */}
                <div className="grid grid-cols-3 gap-4">
                    <div className="col-span-2 p-4 rounded-xl border border-gray-200 bg-slate-50">
                        <p className="text-sm font-bold text-slate-900">
                            {t('resultsPage.generalClimateIndicatorTitle')}
                        </p>
                        <div className="flex items-baseline gap-3 mt-1">
                            <span className="text-3xl font-extrabold text-sky-800">
                                {percentualGlobal.toFixed(1).replace('.', ',')}%
                            </span>
                            <span className="text-sm text-slate-600">
                                {t('resultsPage.meanOfSix', {
                                    media: mediaGlobal.toFixed(2).replace('.', ','),
                                })}
                            </span>
                        </div>
                    </div>

                    <div className="p-4 rounded-xl border border-gray-200 bg-slate-50 flex flex-col justify-center">
                        <p className="text-sm font-bold text-slate-900">{t('resultsPage.sampleSliceTitle')}</p>
                        <p className="text-2xl font-bold text-slate-900 mt-1">{totalBaseGeral}</p>
                    </div>
                </div>

                {/* Radar Geral */}
                <div className="border border-gray-200 rounded-xl p-4 flex flex-col items-center break-inside-avoid">
                    <h3 className="text-sm font-bold text-slate-900 self-start mb-2">
                        {t('resultsPage.orgClimateProfileTitle')}
                    </h3>
                    <RadarChart width={620} height={360} cx="50%" cy="50%" outerRadius="72%" data={dadosRadarGeral}>
                        <PolarGrid stroke="#e5e7eb" gridType="circle" />
                        <PolarAngleAxis dataKey="dimensao" tick={{ fill: '#334155', fontSize: 10 }} />
                        <PolarRadiusAxis
                            angle={30}
                            domain={[1, 216]}
                            ticks={TICKS_ESCALA}
                            tickFormatter={(val) =>
                                `${calcularPercentualClima(Math.cbrt(val), metodoPercentualGeral).toFixed(0)}%`
                            }
                            tick={{ fill: '#64748b', fontSize: 9 }}
                        />
                        <Radar
                            name={t('resultsPage.generalSeries')}
                            dataKey="Geral"
                            stroke="#083344"
                            fill="#083344"
                            fillOpacity={0.22}
                            strokeWidth={2}
                            isAnimationActive={false}
                        />
                    </RadarChart>
                </div>

                {/* Ranking das Dimensões */}
                <div className="border border-gray-200 rounded-xl p-4 space-y-2.5 break-inside-avoid">
                    <h3 className="text-sm font-bold text-slate-900">
                        {t('resultsPage.indicatorsByDimTitle')}
                    </h3>
                    {Object.entries(statsDimGeral)
                        .sort((a, b) => b[1].media - a[1].media)
                        .map(([dim, st]) => {
                            const corBarra =
                                st.percentual >= 80 ? '#083344' : st.percentual >= 65 ? '#0ea5e9' : '#7dd3fc';
                            return (
                                <div key={dim} className="space-y-1">
                                    <div className="flex justify-between text-xs">
                                        <span className="font-medium text-slate-800">{dim}</span>
                                        <span className="font-mono text-slate-700">
                                            {t('resultsPage.dimStatsDetail', {
                                                media: st.media.toFixed(2).replace('.', ','),
                                                dp: st.dp.toFixed(2).replace('.', ','),
                                                n: st.n_validos,
                                            })}{' '}
                                            <strong>{st.percentual.toFixed(1).replace('.', ',')}%</strong>
                                        </span>
                                    </div>
                                    <div className="w-full bg-gray-100 h-2 rounded-full overflow-hidden">
                                        <div
                                            className="h-2 rounded-full"
                                            style={{
                                                width: `${Math.min(100, Math.max(0, st.percentual))}%`,
                                                backgroundColor: corBarra,
                                            }}
                                        />
                                    </div>
                                </div>
                            );
                        })}
                </div>
            </section>

            {/* ================================================================= */}
            {/* SEÇÃO 2: MICROCLIMAS (PERMANOVA UNIFATORIAL)                      */}
            {/* ================================================================= */}
            <section className="space-y-6 break-before-page">
                <div className="border-b border-gray-200 pb-2">
                    <h2 className="text-xl font-bold text-slate-900">
                        2. {t('resultsPage.views.microclimasTitle')}
                    </h2>
                    <p className="text-xs text-slate-500">{t('resultsPage.views.microclimasSubtitle')}</p>
                </div>

                {variaveisSignificativas.length === 0 ? (
                    <div className="p-6 rounded-xl border border-gray-200 text-center">
                        <p className="font-bold text-slate-900">{t('resultsPage.homogeneousClimateTitle')}</p>
                        <p className="text-xs text-slate-600 mt-1">
                            {t('resultsPage.homogeneousClimateDescription')}
                        </p>
                    </div>
                ) : (
                    variaveisSignificativas.map(([nomeVar, dadosVar]) => {
                        const dadosRadarVar = dimensoes.map((dim) => {
                            const linha = {
                                dimensao: dim,
                                'Média Geral': Math.pow(mediaGeral[dim] || 1, 3),
                            };
                            dadosVar.categorias.forEach((cat) => {
                                linha[cat] = Math.pow(dadosVar.medias[cat]?.[dim] || 0, 3);
                            });
                            return linha;
                        });

                        const postHocSig = Object.entries(dadosVar.post_hoc || {})
                            .filter(([_, st]) => st.significativo)
                            .sort((a, b) => a[1].p_fdr - b[1].p_fdr);

                        return (
                            <div
                                key={nomeVar}
                                className="border border-gray-200 rounded-xl p-4 space-y-4 break-inside-avoid"
                            >
                                <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                                    <h3 className="text-base font-bold text-sky-900">{nomeVar}</h3>
                                    <div className="flex items-center gap-3 text-xs font-mono">
                                        <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-900 font-bold">
                                            {(dadosVar.r2 * 100).toFixed(1).replace('.', ',')}% R²
                                        </span>
                                        <span>PERMANOVA: p = {formatarPValor(dadosVar.p_permanova)}</span>
                                        <span>PERMDISP: p = {formatarPValor(dadosVar.p_permdisp)}</span>
                                    </div>
                                </div>

                                {/* Radar da Variável */}
                                <div className="flex flex-col items-center">
                                    <RadarChart width={640} height={380} cx="50%" cy="50%" outerRadius="70%" data={dadosRadarVar}>
                                        <PolarGrid stroke="#e5e7eb" gridType="circle" />
                                        <PolarAngleAxis dataKey="dimensao" tick={{ fill: '#334155', fontSize: 10 }} />
                                        <PolarRadiusAxis
                                            angle={30}
                                            domain={[1, 216]}
                                            ticks={TICKS_ESCALA}
                                            tickFormatter={(val) => `${calcularPOMP(Math.cbrt(val)).toFixed(0)}%`}
                                            tick={{ fill: '#64748b', fontSize: 9 }}
                                        />
                                        <Legend wrapperStyle={{ fontSize: '10px' }} />
                                        <Radar
                                            name={t('resultsPage.generalMeanLabel')}
                                            dataKey="Média Geral"
                                            stroke="#64748b"
                                            fill="none"
                                            strokeDasharray="4 4"
                                            strokeWidth={1.5}
                                            isAnimationActive={false}
                                        />
                                        {dadosVar.categorias.map((cat, idx) => (
                                            <Radar
                                                key={cat}
                                                name={`${cat} (n=${dadosVar.contagens?.[cat] ?? '-'})`}
                                                dataKey={cat}
                                                stroke={CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length]}
                                                fill={CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length]}
                                                fillOpacity={0.14}
                                                strokeWidth={2}
                                                isAnimationActive={false}
                                            />
                                        ))}
                                    </RadarChart>
                                </div>

                                {/* Resumo Post-Hoc */}
                                {postHocSig.length > 0 && (
                                    <div className="pt-2 border-t border-gray-100 space-y-1.5">
                                        <p className="text-xs font-bold text-slate-800">
                                            {t('resultsPage.postHocTitle')} ({postHocSig.length})
                                        </p>
                                        <div className="grid grid-cols-2 gap-1.5">
                                            {postHocSig.map(([dim, st]) => (
                                                <div
                                                    key={dim}
                                                    className="p-2 rounded bg-sky-50/70 border border-sky-200 flex justify-between text-[11px]"
                                                >
                                                    <span className="font-semibold text-sky-900 truncate pr-2">{dim}</span>
                                                    <span className="font-mono text-sky-800 shrink-0">
                                                        FDR: p = {formatarPValor(st.p_fdr)}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                        );
                    })
                )}
            </section>

            {/* ================================================================= */}
            {/* SEÇÃO 3: MODELO ADITIVO GLOBAL (TIPO II)                          */}
            {/* ================================================================= */}
            {modeloAditivo && (
                <section className="space-y-4 break-before-page">
                    <div className="border-b border-gray-200 pb-2">
                        <h2 className="text-xl font-bold text-slate-900">
                            3. {t('resultsPage.views.aditivoTitle')}
                        </h2>
                        <p className="text-xs text-slate-500">{t('resultsPage.views.aditivoSubtitle')}</p>
                    </div>

                    {!modeloAditivo.viavel ? (
                        <p className="text-xs text-slate-600">{modeloAditivo.motivo}</p>
                    ) : (
                        <>
                            <div className="grid grid-cols-3 gap-3">
                                <div className="p-3 rounded-lg border border-gray-200 bg-slate-50">
                                    <p className="text-[11px] font-semibold uppercase text-slate-600">
                                        {t('resultsPage.jointExplanationLabel')}
                                    </p>
                                    <p className="text-2xl font-bold text-sky-800 mt-1">
                                        {modeloAditivo.r2_conjunto_pct.toFixed(1).replace('.', ',')}%
                                    </p>
                                </div>
                                <div className="p-3 rounded-lg border border-gray-200 bg-slate-50">
                                    <p className="text-[11px] font-semibold uppercase text-slate-600">
                                        {t('resultsPage.jointSampleLabel')}
                                    </p>
                                    <p className="text-2xl font-bold text-slate-900 mt-1">
                                        {modeloAditivo.n_utilizado}{' '}
                                        <span className="text-xs font-normal text-slate-600">
                                            ({modeloAditivo.retencao_pct.toFixed(1).replace('.', ',')}%)
                                        </span>
                                    </p>
                                </div>
                                <div className="p-3 rounded-lg border border-gray-200 bg-slate-50">
                                    <p className="text-[11px] font-semibold uppercase text-slate-600">
                                        {t('resultsPage.ownEffectsConfirmedLabel')}
                                    </p>
                                    <p className="text-2xl font-bold text-sky-800 mt-1">
                                        {modeloAditivo.termos.filter((tr) => tr.significativo_marginal).length} /{' '}
                                        {modeloAditivo.termos.length}
                                    </p>
                                </div>
                            </div>

                            <table className="w-full text-left border-collapse text-xs border border-gray-200">
                                <thead>
                                    <tr className="bg-gray-100 border-b border-gray-200 text-[11px] uppercase text-slate-600">
                                        <th className="p-2.5">{t('resultsPage.colDemographicVar')}</th>
                                        <th className="p-2.5 text-right">{t('resultsPage.colRawR2')}</th>
                                        <th className="p-2.5 text-right">{t('resultsPage.colMarginalR2')}</th>
                                        <th className="p-2.5 text-right">{t('resultsPage.colPseudoF')}</th>
                                        <th className="p-2.5 text-right">{t('resultsPage.colMarginalP')}</th>
                                        <th className="p-2.5 text-center">{t('resultsPage.colDiagnosis')}</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-200">
                                    {modeloAditivo.termos.map((termo) => (
                                        <tr
                                            key={termo.variavel}
                                            className={termo.significativo_marginal ? 'bg-sky-50/50' : ''}
                                        >
                                            <td className="p-2.5 font-semibold text-slate-800">{termo.variavel}</td>
                                            <td className="p-2.5 text-right font-mono">
                                                {termo.r2_bruto !== null
                                                    ? `${termo.r2_bruto.toFixed(1).replace('.', ',')}%`
                                                    : '-'}
                                            </td>
                                            <td className="p-2.5 text-right font-mono font-bold text-sky-800">
                                                {termo.r2_marginal.toFixed(1).replace('.', ',')}%
                                            </td>
                                            <td className="p-2.5 text-right font-mono">
                                                {termo.pseudo_f.toFixed(2).replace('.', ',')}
                                            </td>
                                            <td className="p-2.5 text-right font-mono">
                                                {formatarPValor(termo.p_marginal)}
                                            </td>
                                            <td className="p-2.5 text-center">
                                                {termo.significativo_marginal ? (
                                                    <span className="inline-flex items-center gap-1 font-semibold text-sky-900">
                                                        <CheckCircle size={12} aria-hidden="true" />
                                                        {t('resultsPage.ownEffectBadge')}
                                                    </span>
                                                ) : (
                                                    <span className="text-slate-500">{t('resultsPage.noNetEffectBadge')}</span>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </>
                    )}
                </section>
            )}

            {/* ================================================================= */}
            {/* SEÇÃO 4: INTERAÇÕES 2 A 2                                         */}
            {/* ================================================================= */}
            <section className="space-y-6 break-before-page">
                <div className="border-b border-gray-200 pb-2">
                    <h2 className="text-xl font-bold text-slate-900">
                        4. {t('resultsPage.views.interacoesTitle')}
                    </h2>
                    <p className="text-xs text-slate-500">{t('resultsPage.views.interacoesSubtitle')}</p>
                </div>

                {paresSignificativos.length === 0 ? (
                    <p className="text-xs text-slate-600">{t('resultsPage.noInteractionBadge')}</p>
                ) : (
                    paresSignificativos.map((parItem) => {
                        const subgrupos = Object.entries(parItem.subgrupos || {});
                        const dadosRadarPar = dimensoes.map((dim) => {
                            const linha = {
                                dimensao: dim,
                                'Média Geral': Math.pow(mediaGeral[dim] || 1, 3),
                            };
                            subgrupos.forEach(([nomeSub, infoSub]) => {
                                linha[nomeSub] = Math.pow(infoSub.medias?.[dim] || 0, 3);
                            });
                            return linha;
                        });

                        return (
                            <div
                                key={parItem.par}
                                className="border border-gray-200 rounded-xl p-4 space-y-3 break-inside-avoid"
                            >
                                <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                                    <h3 className="text-base font-bold text-sky-900">{parItem.par}</h3>
                                    <div className="flex items-center gap-3 text-xs font-mono">
                                        <span className="px-2 py-0.5 rounded bg-sky-800 text-white font-bold">
                                            {parItem.interacao.r2_pct.toFixed(1).replace('.', ',')}% R²
                                        </span>
                                        <span>FDR: p = {formatarPValor(parItem.interacao.p_fdr)}</span>
                                        {parItem.permdisp?.dispersao_diferente && (
                                            <span className="inline-flex items-center gap-1 text-amber-700 font-sans">
                                                <AlertTriangle size={12} aria-hidden="true" />
                                                {t('resultsPage.mixedEffectLabel')}
                                            </span>
                                        )}
                                    </div>
                                </div>

                                <div className="flex flex-col items-center">
                                    <RadarChart width={640} height={380} cx="50%" cy="50%" outerRadius="70%" data={dadosRadarPar}>
                                        <PolarGrid stroke="#e5e7eb" gridType="circle" />
                                        <PolarAngleAxis dataKey="dimensao" tick={{ fill: '#334155', fontSize: 10 }} />
                                        <PolarRadiusAxis
                                            angle={30}
                                            domain={[1, 216]}
                                            ticks={TICKS_ESCALA}
                                            tickFormatter={(val) => `${calcularPOMP(Math.cbrt(val)).toFixed(0)}%`}
                                            tick={{ fill: '#64748b', fontSize: 9 }}
                                        />
                                        <Legend wrapperStyle={{ fontSize: '10px' }} />
                                        <Radar
                                            name={t('resultsPage.generalMeanLabel')}
                                            dataKey="Média Geral"
                                            stroke="#64748b"
                                            fill="none"
                                            strokeDasharray="4 4"
                                            strokeWidth={1.5}
                                            isAnimationActive={false}
                                        />
                                        {subgrupos.map(([nomeSub, infoSub], idx) => (
                                            <Radar
                                                key={nomeSub}
                                                name={`${nomeSub} (n=${infoSub.n})`}
                                                dataKey={nomeSub}
                                                stroke={CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length]}
                                                fill={CORES_CATEGORIAS[idx % CORES_CATEGORIAS.length]}
                                                fillOpacity={0.12}
                                                strokeWidth={2}
                                                isAnimationActive={false}
                                            />
                                        ))}
                                    </RadarChart>
                                </div>
                            </div>
                        );
                    })
                )}
            </section>
        </div>
    );
}