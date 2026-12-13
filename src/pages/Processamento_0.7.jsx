import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useNavigate } from 'react-router-dom';
import {
  Cpu,
  ArrowLeft,
  Play,
  FileSpreadsheet,
  Loader2,
  CheckCircle2,
  CheckCircle,
  BarChart2,
  Download,
  RotateCcw,
  Coffee,
  AlertCircle,
  Settings2,
} from 'lucide-react';

const PARAMETROS_METODOLOGICOS_PADRAO = {
  corte_na_item: 0.20,
  min_itens_dim: 0.50,
  corte_branco_resp: 0.30,
  n_min_lgpd: 10,
  corte_delta_cliff: 0.33, // Limiar clássico de efeito moderado (Romano et al., 2006)
  k_max: 5,
  n_perm: 499,
};

const parseInteiroSeguro = (valor, padrao) => {
  if (valor === '' || valor === null || valor === undefined) return padrao;
  const num = Number(valor);
  return Number.isFinite(num) ? Math.trunc(num) : padrao;
};

/**
 * Controle segmentado padronizado para todas as escolhas metodológicas
 * tanto na Preparação quanto na Pausa Diagnóstica.
 */
function LinhaOpcaoSegmentada({ titulo, descricao, valorAtual, opcoes, onChange, compacto = false }) {
  return (
    <div
      className={`flex flex-col md:flex-row md:items-center justify-between gap-3 ${
        compacto ? 'py-2.5' : 'py-3.5'
      } border-b border-gray-200/70 last:border-b-0`}
    >
      <div className="space-y-0.5 flex-1 min-w-0">
        <p className="text-sm font-semibold text-gray-800">{titulo}</p>
        {descricao && <p className="text-xs text-gray-500 leading-relaxed">{descricao}</p>}
      </div>

      <div
        role="radiogroup"
        aria-label={titulo}
        className="inline-flex flex-wrap items-center gap-1 p-1 bg-gray-100 rounded-lg border border-gray-200 shrink-0 self-start md:self-center"
      >
        {opcoes.map((op) => {
          const selecionado = valorAtual === op.valor;
          return (
            <button
              key={String(op.valor)}
              type="button"
              role="radio"
              aria-checked={selecionado}
              onClick={() => onChange(op.valor)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all focus:outline-none focus:ring-2 focus:ring-sky-400 ${
                selecionado
                  ? 'bg-sky-800 text-white shadow-sm'
                  : 'text-gray-700 hover:bg-white hover:text-sky-900'
              }`}
            >
              {op.rotulo}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function CartaoSecao({ titulo, subtitulo, destaque = false, children }) {
  return (
    <section
      className={`rounded-xl border shadow-sm overflow-hidden ${
        destaque ? 'bg-sky-50/40 border-sky-300' : 'bg-white border-gray-200'
      }`}
    >
      <div
        className={`px-5 py-3.5 border-b ${
          destaque ? 'bg-sky-50 border-sky-200' : 'bg-gray-50 border-gray-200'
        }`}
      >
        <h3 className="text-sm font-bold text-gray-800">{titulo}</h3>
        {subtitulo && <p className="text-xs text-gray-500 mt-0.5">{subtitulo}</p>}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

export default function Processamento() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const datasets = useLiveQuery(() => db.datasets.toArray());

  const workerRef = useRef(null);
  const sessaoPythonAtivaRef = useRef(false);

  // Fases: 'lista' -> 'preparacao' -> 'processando' -> 'diagnostico' -> 'concluido'
  const [fase, setFase] = useState('lista');
  const [etapaEmExecucao, setEtapaEmExecucao] = useState('fase1');
  const [datasetAtivo, setDatasetAtivo] = useState(null);
  const [feedback, setFeedback] = useState(null);

  const [mensagemProgresso, setMensagemProgresso] = useState('');
  const [progresso, setProgresso] = useState(0);
  const [motorAquecido, setMotorAquecido] = useState(false);

  // Escolhas metodológicas enxutas (v4.0)
  const [metodoMedia, setMetodoMedia] = useState('respondente');
  const [metodoPercentual, setMetodoPercentual] = useState('pomp');
  const [exportarMicrodados, setExportarMicrodados] = useState(false);
  const [mostrarAvancado, setMostrarAvancado] = useState(false);
  const [parametros, setParametros] = useState(PARAMETROS_METODOLOGICOS_PADRAO);

  // Estados da Pausa Diagnóstica (Fase 1 -> Fase 2)
  const [diagnostico, setDiagnostico] = useState(null);
  const [ajustarEscalaNaPausa, setAjustarEscalaNaPausa] = useState(false);
  const [escalaPausa, setEscalaPausa] = useState({ min: 1, max: 6, corteFavoravel: 4 });
  const [itensExcluidos, setItensExcluidos] = useState([]);
  const [itensInvertidosExtras, setItensInvertidosExtras] = useState([]);
  const [fusoesDemograficas, setFusoesDemograficas] = useState({});
  const [kForcadoNivel, setKForcadoNivel] = useState('');

  useEffect(() => {
    return () => {
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
    };
  }, []);

  const obterOuCriarWorker = () => {
    if (!workerRef.current) {
      workerRef.current = new Worker(
        new URL('../workers/pyodideWorker.js', import.meta.url),
        { type: 'module' }
      );
    }
    return workerRef.current;
  };

  const repositoriosProntos =
    datasets?.filter((d) => {
      const mapa = d.estadoCategorizacao?.mapeamento || d.mapeamento || {};
      return Object.values(mapa).some(
        (m) => m?.tipo === 'demo' || (m?.tipo === 'dim' && m?.valor)
      );
    }) || [];

  const extrairPayloadBase = (dataset) => {
    const mapaCompleto =
      dataset.estadoCategorizacao?.mapeamento || dataset.mapeamento || {};
    const estadoCols = dataset.estadoLimpeza?.colunasAtivas || {};
    const estadoLins = dataset.estadoLimpeza?.linhasAtivas || {};

    const mapeamentoValido = {};
    Object.entries(mapaCompleto).forEach(([col, info]) => {
      if (
        estadoCols[col] !== false &&
        (info?.tipo === 'demo' || (info?.tipo === 'dim' && info?.valor))
      ) {
        mapeamentoValido[col] = info;
      }
    });

    const colunasAtivas = Object.keys(mapeamentoValido);
    const linhasFiltradas = dataset.dados.filter(
      (_, idx) => estadoLins[idx] !== false
    );

    const dadosLimpos = linhasFiltradas.map((linha) => {
      const registro = {};
      colunasAtivas.forEach((col) => {
        registro[col] = linha[col];
      });
      return registro;
    });

    const escalaConfig =
      dataset.estadoCategorizacao?.escalaConfig || dataset.escalaConfig || null;

    return { dadosLimpos, mapeamentoValido, escalaConfig };
  };

  const abrirDataset = (dataset) => {
    setDatasetAtivo(dataset);
    setFeedback(null);
    sessaoPythonAtivaRef.current = false;

    const worker = obterOuCriarWorker();
    worker.onmessage = (ev) => {
      if (ev.data?.type === 'MOTOR_PRONTO') {
        setMotorAquecido(true);
      }
    };
    worker.postMessage({ tipo: 'INICIALIZAR_MOTOR' });

    const procSalvo = dataset.estadoProcessamento;
    const opSalvas = procSalvo?.opcoesCalculo;

    if (opSalvas) {
      setMetodoMedia(opSalvas.metodoMedia || 'respondente');
      setMetodoPercentual(opSalvas.metodoPercentual || 'pomp');
      setExportarMicrodados(Boolean(opSalvas.exportarMicrodados));
      setParametros((prev) => ({
        ...prev,
        corte_na_item: opSalvas.corte_na_item ?? prev.corte_na_item,
        min_itens_dim: opSalvas.min_itens_dim ?? prev.min_itens_dim,
        corte_branco_resp: opSalvas.corte_branco_resp ?? prev.corte_branco_resp,
        n_min_lgpd: opSalvas.n_min_lgpd ?? prev.n_min_lgpd,
        corte_delta_cliff: opSalvas.corte_delta_cliff ?? prev.corte_delta_cliff,
        k_max: opSalvas.k_max ?? prev.k_max,
      }));
    } else {
      setMetodoMedia('respondente');
      setMetodoPercentual('pomp');
      setExportarMicrodados(false);
      setParametros(PARAMETROS_METODOLOGICOS_PADRAO);
    }

    setDiagnostico(procSalvo?.diagnosticoFase1 || null);
    setAjustarEscalaNaPausa(false);
    setItensExcluidos([]);
    setItensInvertidosExtras([]);
    setFusoesDemograficas({});
    setKForcadoNivel('');

    setFase(procSalvo?.resultadosGerais ? 'concluido' : 'preparacao');
  };

  // FASE 1: Validação da escala, auditoria de N/A e Alfa de Cronbach + Spearman
  const iniciarFase1Diagnostico = () => {
    setFeedback(null);
    setEtapaEmExecucao('fase1');
    setFase('processando');
    setProgresso(10);
    setMensagemProgresso('Preparando base para validação das dimensões...');

    const { dadosLimpos, mapeamentoValido, escalaConfig } =
      extrairPayloadBase(datasetAtivo);

    const worker = obterOuCriarWorker();

    worker.onmessage = (event) => {
      const { type, mensagem, progresso: novoProgresso, payload } = event.data;

      if (type === 'STATUS') {
        setMensagemProgresso(mensagem);
        setProgresso(novoProgresso);
      } else if (type === 'DIAGNOSTICO_CONCLUIDO') {
        setMotorAquecido(true);
        sessaoPythonAtivaRef.current = true;
        setProgresso(100);
        setDiagnostico(payload);

        const escDet = payload?.escala_detectada || {};
        setEscalaPausa({
          min: parseInteiroSeguro(escDet.min, 1),
          max: parseInteiroSeguro(escDet.max, 6),
          corteFavoravel: parseInteiroSeguro(escDet.corte_favoravel, 4),
        });
        setAjustarEscalaNaPausa(false);
        setItensExcluidos([]);
        setItensInvertidosExtras([]);
        setFusoesDemograficas({});
        setFase('diagnostico');
      } else if (type === 'ERRO') {
        sessaoPythonAtivaRef.current = false;
        setFeedback({
          type: 'error',
          message: `Erro no diagnóstico Python: ${payload}`,
        });
        setFase('preparacao');
      }
    };

    worker.postMessage({
      tipo: 'DIAGNOSTICAR_BASE',
      payload: {
        dados: dadosLimpos,
        mapeamento: mapeamentoValido,
        opcoes: {
          metodoMedia,
          metodoPercentual,
          exportarMicrodados,
          ...parametros,
          escalaConfig,
        },
      },
    });
  };

  // FASE 2: Kruskal-Wallis, Árvore de Decisão, PAM/Gower e Painel de Ressalvas
  const iniciarFase2Agrupamentos = (modoDireto = false) => {
    setFeedback(null);
    setEtapaEmExecucao('fase2');
    setFase('processando');
    setProgresso(modoDireto ? 10 : 40);
    setMensagemProgresso(
      modoDireto
        ? 'Executando diagnóstico e identificação de microclimas...'
        : 'Identificando grupos demográficos, clusters PAM e ressalvas...'
    );

    const { dadosLimpos, mapeamentoValido, escalaConfig: escalaOriginal } =
      extrairPayloadBase(datasetAtivo);

    let escalaConfigFinal = escalaOriginal;
    if (!modoDireto && ajustarEscalaNaPausa) {
      const minNum = parseInteiroSeguro(escalaPausa.min, 1);
      const maxNum = Math.max(minNum + 1, parseInteiroSeguro(escalaPausa.max, minNum + 5));
      const opcoes = [];
      for (let v = minNum; v <= Math.min(maxNum, minNum + 50); v += 1) {
        opcoes.push(v);
      }
      escalaConfigFinal = {
        ...(escalaOriginal || {}),
        min: minNum,
        max: maxNum,
        opcoes,
        corte_favoravel: Math.min(
          maxNum,
          Math.max(
            minNum,
            parseInteiroSeguro(escalaPausa.corteFavoravel, Math.floor((minNum + maxNum) / 2) + 1)
          )
        ),
      };
    }

    const opcoesConsolidadas = {
      metodoMedia,
      metodoPercentual,
      exportarMicrodados,
      ...parametros,
      escalaConfig: escalaConfigFinal,
      itensExcluidos: modoDireto ? [] : itensExcluidos,
      itensInvertidosExtras: modoDireto ? [] : itensInvertidosExtras,
      fusoesDemograficas: modoDireto ? {} : fusoesDemograficas,
      kForcadoNivel: kForcadoNivel ? Number(kForcadoNivel) : null,
    };

    const worker = obterOuCriarWorker();

    worker.onmessage = async (event) => {
      const { type, mensagem, progresso: novoProgresso, payload } = event.data;

      if (type === 'STATUS') {
        setMensagemProgresso(mensagem);
        setProgresso(novoProgresso);
      } else if (type === 'SUCESSO') {
        setMotorAquecido(true);
        sessaoPythonAtivaRef.current = true;
        setProgresso(100);

        const novoEstadoProcessamento = {
          dataConclusao: new Date().toISOString(),
          status: 'sucesso',
          opcoesCalculo: opcoesConsolidadas,
          diagnosticoFase1: diagnostico,
          resultadosGerais: payload,
        };

        await db.datasets.update(datasetAtivo.id, {
          estadoProcessamento: novoEstadoProcessamento,
        });

        setDatasetAtivo((prev) => ({
          ...prev,
          estadoProcessamento: novoEstadoProcessamento,
        }));

        setFase('concluido');
      } else if (type === 'ERRO') {
        setFeedback({
          type: 'error',
          message: `Erro no motor estatístico: ${payload}`,
        });
        setFase(diagnostico && !modoDireto ? 'diagnostico' : 'preparacao');
      }
    };

    const payloadEnvio =
      sessaoPythonAtivaRef.current && !modoDireto
        ? { opcoes: opcoesConsolidadas }
        : {
            dados: dadosLimpos,
            mapeamento: mapeamentoValido,
            opcoes: opcoesConsolidadas,
          };

    worker.postMessage({
      tipo: 'EXECUTAR_ANALISE',
      payload: payloadEnvio,
    });
  };

  const definirExclusaoItem = (item, excluir) => {
    setItensExcluidos((prev) => {
      const jaEsta = prev.includes(item);
      if (excluir && !jaEsta) return [...prev, item];
      if (!excluir && jaEsta) return prev.filter((i) => i !== item);
      return prev;
    });
  };

  const definirInversaoExtra = (item, inverter) => {
    setItensInvertidosExtras((prev) => {
      const jaEsta = prev.includes(item);
      if (inverter && !jaEsta) return [...prev, item];
      if (!inverter && jaEsta) return prev.filter((i) => i !== item);
      return prev;
    });
  };

  const definirFusaoCategoria = (variavelDemo, catRara, catDestino) => {
    setFusoesDemograficas((prev) => {
      const atualVar = { ...(prev[variavelDemo] || {}) };
      if (!catDestino) delete atualVar[catRara];
      else atualVar[catRara] = catDestino;
      return { ...prev, [variavelDemo]: atualVar };
    });
  };

  // Exportação CSV PT-BR alinhada às chaves do motor enxuto v4.0
  const exportarResultados = () => {
    const res = datasetAtivo?.estadoProcessamento?.resultadosGerais;
    if (!res) {
      setFeedback({
        type: 'error',
        message: 'Nenhum resultado processado encontrado para exportação.',
      });
      return;
    }

    const formatarCelula = (valor) => {
      if (valor === null || valor === undefined) return '';
      if (typeof valor === 'boolean') return valor ? 'Sim' : 'Não';
      if (typeof valor === 'number') {
        if (Number.isInteger(valor)) return String(valor);
        return valor.toFixed(3).replace('.', ',');
      }
      return `"${String(valor).replace(/"/g, '""')}"`;
    };

    const montarBlocoCSV = (titulo, linhas) => {
      if (!linhas || linhas.length === 0) return '';
      const cols = Object.keys(linhas[0]);
      let bloco = `--- ${titulo} ---\n`;
      bloco += `${cols.join(';')}\n`;
      bloco += linhas
        .map((l) => cols.map((c) => formatarCelula(l[c])).join(';'))
        .join('\n');
      return `${bloco}\n\n`;
    };

    // 1. Clima Geral e Consistência (Alfa de Cronbach + AD_M)
    const linhasDimensoes = Object.entries(res.clima_geral?.dimensoes || {}).map(
      ([dim, d]) => ({
        Dimensao: dim,
        N_Validos: d.n_validos,
        Mediana: d.mediana,
        IIQ: d.iiq,
        Media: d.media,
        Percentual_Favoravel: d.percentual_favoravel,
        POMP: d.pomp,
        Desvio_Medio_ADM: d.concordancia_global?.adm,
        Consenso_Interno_OK: d.concordancia_global?.homogeneo,
        Alfa_Cronbach: d.psicometria?.alfa_cronbach,
      })
    );

    // 2. Comparações Demográficas (Kruskal-Wallis + Delta de Cliff)
    const linhasDemografia = [];
    Object.entries(res.demografia || {}).forEach(([variavel, info]) => {
      Object.entries(info.post_hoc || {}).forEach(([dim, st]) => {
        const resumoMedianas = Object.entries(st.medianas || {})
          .map(([g, v]) => `${g}: ${Number(v).toFixed(2).replace('.', ',')}`)
          .join(' | ');
        linhasDemografia.push({
          Variavel_Demografica: variavel,
          Dimensao: dim,
          Kruskal_H: st.kw_stat,
          P_Ajustado_FDR: st.p_bh ?? st.p_value,
          Epsilon2: st.epsilon2,
          Diferenca_Significativa: st.significativo,
          Medianas_Grupos_LGPD: resumoMedianas,
        });
      });
    });

    // 3. Microclimas Identificados + Grau de Evidência + Painel de Ressalvas
    const todosGrupos = [
      ...(res.triangulacao_homologacao?.climas_de_grupo_homologados || []),
      ...(res.triangulacao_homologacao?.grupos_candidatos_rejeitados || []),
    ];

    const linhasMicroclimas = todosGrupos.map((g) => ({
      ID_Grupo: g.id_grupo,
      Origem: g.origem,
      Grau_Evidencia: g.grau_evidencia || g.checklist_homologacao?.grau_evidencia || '',
      Classificacao: g.tipologia_diagnostica,
      N_Respondentes: g.n,
      Percentual_Amostra: g.percentual_amostra,
      Definicao_ou_Perfil:
        g.regra_definicao ||
        (g.marcadores_demograficos_super_representados || [])
          .map((m) => `${m.variavel}: ${m.categoria}`)
          .join(' | ') ||
        'Perfil transversal',
      Desvio_Medio_ADM: g.concordancia?.adm_medio,
      Consenso_Interno_OK: g.concordancia?.consenso_interno_ok,
      Maior_Delta_Cliff_Abs: g.perfil?.max_abs_delta_cliff,
      Dimensao_Mais_Distintiva: g.perfil?.dimensao_mais_distintiva,
      Ressalvas_Para_Verificacao: (g.ressalvas || []).join(' || ') || 'Nenhuma ressalva crítica',
    }));

    let csvFinal = '';
    csvFinal += montarBlocoCSV('1. CLIMA GERAL, CONSENSO (ADM) E ALFA DE CRONBACH', linhasDimensoes);
    csvFinal += montarBlocoCSV('2. COMPARACOES DEMOGRAFICAS (KRUSKAL-WALLIS)', linhasDemografia);
    csvFinal += montarBlocoCSV('3. MICROCLIMAS E PAINEL DE RESSALVAS', linhasMicroclimas);

    if (Array.isArray(res.dados_com_clusters) && res.dados_com_clusters.length > 0) {
      csvFinal += montarBlocoCSV(
        '4. BASE INDIVIDUAL COM GRUPOS (ANONIMIZADA LGPD)',
        res.dados_com_clusters
      );
    }

    const BOM = '\uFEFF';
    const blob = new Blob([BOM + csvFinal], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ClimaLens_Microclimas_${datasetAtivo.nome.replace(/\s+/g, '_')}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // ============================================================================
  // VISÃO 1: LISTA DE REPOSITÓRIOS APTOS
  // ============================================================================
  if (fase === 'lista') {
    return (
      <div className="space-y-8">
        <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
          <Cpu className="text-sky-800" aria-hidden="true" />
          <span>{t('menu.process', { defaultValue: 'Processamento Estatístico' })}</span>
        </h1>
        <p className="text-gray-600">
          {t('processingPage.introDescription', {
            defaultValue:
              'Selecione um repositório categorizado para validar as dimensões e identificar microclimas com painel de ressalvas.',
          })}
        </p>

        <div aria-live="polite">
          {!datasets ? (
            <p className="text-gray-500">Carregando repositórios...</p>
          ) : repositoriosProntos.length === 0 ? (
            <div className="text-center py-10 bg-white border border-gray-200 rounded-xl border-dashed">
              <FileSpreadsheet className="mx-auto h-12 w-12 text-gray-400 mb-3" aria-hidden="true" />
              <p className="text-gray-500">Nenhum repositório categorizado disponível.</p>
              <p className="text-sm text-gray-400 mt-1">
                Conclua a etapa de Categorização antes de iniciar o processamento.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {repositoriosProntos.map((dataset) => {
                const jaProcessado = Boolean(dataset.estadoProcessamento?.resultadosGerais);
                const actionLabel = jaProcessado
                  ? t('processingPage.viewOrReprocessAction', {
                      name: dataset.nome,
                      defaultValue: `Ver resumo de ${dataset.nome}`,
                    })
                  : t('processingPage.configureAction', {
                      name: dataset.nome,
                      defaultValue: `Processar ${dataset.nome}`,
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
                        {t('processingPage.cardSubtitle', {
                          defaultValue:
                            'Valide as dimensões e identifique microclimas com ressalvas.',
                        })}
                      </p>
                    </div>

                    <div className="mt-4 pt-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs min-w-0 ${
                          jaProcessado ? 'font-medium text-sky-800' : 'text-gray-600'
                        }`}
                      >
                        <CheckCircle
                          size={14}
                          className={`shrink-0 ${
                            jaProcessado ? 'text-sky-700' : 'text-gray-400'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {jaProcessado
                            ? t('processingPage.processedBadge', { defaultValue: 'Processado' })
                            : t('processingPage.readyBadge', {
                                defaultValue: 'Pronto para análise',
                              })}
                        </span>
                      </span>

                      <button
                        type="button"
                        onClick={() => abrirDataset(dataset)}
                        aria-label={actionLabel}
                        className="inline-flex items-center gap-1.5 max-w-full px-3.5 py-1.5 bg-sky-800 hover:bg-sky-900 text-white text-xs font-semibold rounded-lg shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 focus:ring-offset-1"
                      >
                        <Play size={14} className="shrink-0" aria-hidden="true" />
                        <span className="truncate">{actionLabel}</span>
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

  const resFinal = datasetAtivo?.estadoProcessamento?.resultadosGerais;
  const maxKOpcao = Math.max(2, Math.min(6, parseInteiroSeguro(parametros.k_max, 5)));
  const opcoesKSegmentado = [
    { valor: '', rotulo: 'Automático (Maior Silhueta)' },
    ...Array.from({ length: maxKOpcao - 1 }, (_, i) => ({
      valor: String(i + 2),
      rotulo: `k = ${i + 2}`,
    })),
  ];

  // ============================================================================
  // VISÕES 2, 3, 4 e 5: PREPARAÇÃO -> PROCESSANDO -> DIAGNÓSTICO -> CONCLUÍDO
  // ============================================================================
  return (
    <div className="space-y-6 max-w-5xl mx-auto mt-6 pb-12">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-gray-200 pb-4">
        <div className="flex items-center gap-4">
          {fase !== 'processando' && (
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setFase('lista');
              }}
              className="p-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
              aria-label="Voltar para a lista"
            >
              <ArrowLeft size={20} aria-hidden="true" />
            </button>
          )}
          <div>
            <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
              {fase === 'processando' ? (
                <Loader2 className="text-sky-800 animate-spin" aria-hidden="true" />
              ) : (
                <Cpu className="text-sky-800" aria-hidden="true" />
              )}
              <span>{datasetAtivo.nome}</span>
            </h1>
            <p className="text-xs text-gray-500 mt-0.5">
              Motor Estatístico Enxuto (Pyodide v4.0) •{' '}
              {motorAquecido ? 'Pronto em memória' : 'Inicializando ambiente...'}
            </p>
          </div>
        </div>

        {/* Indicador de etapas */}
        <div className="flex items-center gap-2 text-xs font-semibold">
          <span
            className={`px-3 py-1 rounded-full border ${
              fase === 'preparacao'
                ? 'bg-sky-800 text-white border-sky-800'
                : 'bg-gray-100 text-gray-600 border-gray-200'
            }`}
          >
            1. Opções
          </span>
          <span className="text-gray-400">→</span>
          <span
            className={`px-3 py-1 rounded-full border ${
              fase === 'diagnostico'
                ? 'bg-sky-800 text-white border-sky-800'
                : 'bg-gray-100 text-gray-600 border-gray-200'
            }`}
          >
            2. Pausa Diagnóstica
          </span>
          <span className="text-gray-400">→</span>
          <span
            className={`px-3 py-1 rounded-full border ${
              fase === 'concluido'
                ? 'bg-sky-800 text-white border-sky-800'
                : 'bg-gray-100 text-gray-600 border-gray-200'
            }`}
          >
            3. Microclimas e Ressalvas
          </span>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`px-4 py-3 rounded-lg text-sm font-medium border ${
            feedback.type === 'error'
              ? 'bg-gray-100 text-gray-900 border-gray-400 border-dashed'
              : 'bg-sky-50 text-sky-900 border-sky-300'
          }`}
        >
          {feedback.message}
        </div>
      )}

      {/* =====================================================================
          FASE 1: OPÇÕES METODOLÓGICAS ENXUTAS
      ===================================================================== */}
      {fase === 'preparacao' && (
        <div className="space-y-6">
          <CartaoSecao
            titulo="Opções de Cálculo e Governança"
            subtitulo="O consenso interno é medido diretamente em pontos da escala pelo Desvio Médio (AD_M ≤ Amplitude/6), acompanhado de painel de ressalvas."
          >
            <div className="divide-y divide-gray-200/70">
              <LinhaOpcaoSegmentada
                titulo="Cálculo do Índice Global de Clima"
                descricao="Define se cada dimensão oficial tem o mesmo peso ou se o índice global é ponderado pelo total de perguntas respondidas."
                valorAtual={metodoMedia}
                onChange={setMetodoMedia}
                opcoes={[
                  { valor: 'respondente', rotulo: 'Peso igual por dimensão' },
                  { valor: 'itens_dimensao', rotulo: 'Ponderado por itens' },
                ]}
              />

              <LinhaOpcaoSegmentada
                titulo="Formato do Indicador Percentual"
                descricao="POMP converte linearmente a nota para 0%–100%; Favorabilidade mede a proporção direta de respostas no polo positivo."
                valorAtual={metodoPercentual}
                onChange={setMetodoPercentual}
                opcoes={[
                  { valor: 'pomp', rotulo: 'Índice POMP (0–100%)' },
                  { valor: 'proporcional', rotulo: '% Favoráveis' },
                ]}
              />

              <LinhaOpcaoSegmentada
                titulo="Microdados Individuais na Exportação CSV (LGPD)"
                descricao="Por padrão, exporta apenas resultados agregados. Ative apenas se precisar auditar as linhas anonimizadas."
                valorAtual={exportarMicrodados}
                onChange={setExportarMicrodados}
                opcoes={[
                  { valor: false, rotulo: 'Somente agregados' },
                  { valor: true, rotulo: 'Incluir linhas anonimizadas' },
                ]}
              />
            </div>
          </CartaoSecao>

          {/* Parâmetros Numéricos de Referência */}
          <div className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden">
            <button
              type="button"
              onClick={() => setMostrarAvancado((prev) => !prev)}
              className="w-full px-5 py-4 bg-gray-50 hover:bg-gray-100 flex items-center justify-between text-sm font-semibold text-gray-800 transition-colors"
            >
              <span className="flex items-center gap-2">
                <Settings2 size={16} className="text-sky-800" aria-hidden="true" />
                <span>Valores de Referência e Proteção LGPD (Padrões Recomendados)</span>
              </span>
              <span className="text-xs font-semibold text-sky-800">
                {mostrarAvancado ? 'Ocultar' : 'Revisar / Editar'}
              </span>
            </button>

            {mostrarAvancado && (
              <div className="p-5 border-t border-gray-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Mínimo por Grupo — LGPD (n)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={100}
                    value={parametros.n_min_lgpd}
                    onChange={(e) =>
                      setParametros((p) => ({ ...p, n_min_lgpd: Number(e.target.value) || 10 }))
                    }
                    className="w-full p-2 border border-gray-300 rounded-lg text-sm bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Alerta de &quot;Não se aplica&quot; por Item
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    min={0.05}
                    max={0.9}
                    value={parametros.corte_na_item}
                    onChange={(e) =>
                      setParametros((p) => ({ ...p, corte_na_item: Number(e.target.value) }))
                    }
                    className="w-full p-2 border border-gray-300 rounded-lg text-sm bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Teto de Brancos por Respondente
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    min={0.1}
                    max={0.9}
                    value={parametros.corte_branco_resp}
                    onChange={(e) =>
                      setParametros((p) => ({ ...p, corte_branco_resp: Number(e.target.value) }))
                    }
                    className="w-full p-2 border border-gray-300 rounded-lg text-sm bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Contraste Mínimo Moderado (|Delta de Cliff|)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={0.15}
                    max={0.8}
                    value={parametros.corte_delta_cliff}
                    onChange={(e) =>
                      setParametros((p) => ({ ...p, corte_delta_cliff: Number(e.target.value) }))
                    }
                    className="w-full p-2 border border-gray-300 rounded-lg text-sm bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Máximo de Clusters Testados (k)
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={6}
                    value={parametros.k_max}
                    onChange={(e) =>
                      setParametros((p) => ({
                        ...p,
                        k_max: parseInteiroSeguro(e.target.value, 5),
                      }))
                    }
                    className="w-full p-2 border border-gray-300 rounded-lg text-sm bg-white"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap justify-end items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => iniciarFase2Agrupamentos(true)}
              className="px-5 py-2.5 bg-gray-100 text-gray-700 font-semibold rounded-lg hover:bg-gray-200 transition-colors text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
            >
              Executar Tudo Direto
            </button>
            <button
              type="button"
              onClick={iniciarFase1Diagnostico}
              className="px-6 py-2.5 bg-sky-800 text-white font-bold rounded-lg hover:bg-sky-900 transition-colors inline-flex items-center gap-2 shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
            >
              <Play size={18} aria-hidden="true" />
              <span>Passo 1: Validar Base e Dimensões</span>
            </button>
          </div>
        </div>
      )}

      {/* =====================================================================
          FASE: PROCESSANDO
      ===================================================================== */}
      {fase === 'processando' && (
        <div
          className="bg-white p-10 rounded-xl border border-gray-200 shadow-sm text-center space-y-6"
          aria-live="polite"
        >
          <h2 className="text-xl font-bold text-gray-800">
            {etapaEmExecucao === 'fase1'
              ? 'Passo 1: Auditando Escala, Ausências e Consistência (Alfa de Cronbach)...'
              : 'Passo 2: Executando Kruskal-Wallis, Árvore de Decisão e Clusters PAM...'}
          </h2>

          <div
            role="progressbar"
            aria-valuenow={progresso}
            aria-valuemin={0}
            aria-valuemax={100}
            className="w-full max-w-xl mx-auto bg-gray-100 rounded-full h-4 overflow-hidden"
          >
            <div
              className="bg-sky-800 h-4 transition-all duration-300 ease-out"
              style={{ width: `${progresso}%` }}
            />
          </div>

          <p className="text-sky-800 font-medium animate-pulse">{mensagemProgresso}</p>

          <div>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-sky-50 text-sky-800 border border-sky-200">
              <Coffee size={13} className="shrink-0" aria-hidden="true" />
              <span>Processamento 100% local no navegador</span>
            </span>
          </div>
        </div>
      )}

      {/* =====================================================================
          PAUSA DIAGNÓSTICA (ENTRE PASSO 1 E PASSO 2)
      ===================================================================== */}
      {fase === 'diagnostico' && diagnostico && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
              <p className="text-xs text-gray-500 font-semibold uppercase">Respondentes Válidos</p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                {diagnostico.meta_fase1?.n_retido}{' '}
                <span className="text-sm font-normal text-gray-500">
                  / {diagnostico.meta_fase1?.n_bruto}
                </span>
              </p>
              <p className="text-xs text-gray-500 mt-1">
                {diagnostico.meta_fase1?.n_excluidos_por_branco_ou_erro ?? 0} excluído(s) por branco/erro
              </p>
            </div>

            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
              <p className="text-xs text-gray-500 font-semibold uppercase">Escala Aplicada</p>
              <p className="text-2xl font-bold text-sky-800 mt-1">
                {diagnostico.escala_detectada?.min} a {diagnostico.escala_detectada?.max}
              </p>
              <p className="text-xs text-gray-500 mt-1">
                {diagnostico.escala_detectada?.amplitude_categorias} pontos • Favorável ≥{' '}
                {diagnostico.escala_detectada?.corte_favoravel}
              </p>
            </div>

            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
              <p className="text-xs text-gray-500 font-semibold uppercase">Estrutura Mapeada</p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                {diagnostico.meta_fase1?.n_dimensoes} dimensões
              </p>
              <p className="text-xs text-gray-500 mt-1">
                {diagnostico.meta_fase1?.n_afirmativas} afirmativas •{' '}
                {diagnostico.meta_fase1?.n_variaveis_demograficas} demográficas
              </p>
            </div>

            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
              <p className="text-xs text-gray-500 font-semibold uppercase">Referência de Consenso</p>
              <p className="text-lg font-bold text-sky-900 mt-1.5">
                AD_M ≤ {Number(diagnostico.escala_detectada?.corte_adm_critico || 0).toFixed(2)} pt
              </p>
              <p className="text-xs text-gray-500 mt-1">
                {diagnostico.alertas_revisao_humana?.requer_atencao
                  ? 'Há alertas opcionais abaixo'
                  : 'Nenhum alerta crítico'}
              </p>
            </div>
          </div>

          {/* Verificação opcional de escala */}
          {(diagnostico.alertas_revisao_humana?.requer_confirmacao_escala ||
            Object.keys(diagnostico.alertas_revisao_humana?.numeros_fora_da_escala || {}).length >
              0) && (
            <CartaoSecao
              destaque
              titulo="Verificação da Escala e Valores Fora da Faixa"
              subtitulo="Confirme os limites da escala caso ela tenha sido detectada automaticamente."
            >
              <div className="space-y-4">
                {Object.keys(diagnostico.alertas_revisao_humana?.numeros_fora_da_escala || {})
                  .length > 0 && (
                  <div className="p-3 bg-white rounded-lg border border-sky-200 text-xs text-gray-700 space-y-1">
                    <p className="font-semibold text-sky-900 flex items-center gap-1.5">
                      <AlertCircle size={15} aria-hidden="true" />
                      <span>Valores fora da escala ignorados como vazios (NA):</span>
                    </p>
                    <ul className="list-disc pl-5 space-y-0.5">
                      {Object.entries(diagnostico.alertas_revisao_humana.numeros_fora_da_escala)
                        .slice(0, 6)
                        .map(([col, info]) => (
                          <li key={col}>
                            <strong>{col}</strong>: {info.quantidade}x — [{info.valores.join(', ')}]
                          </li>
                        ))}
                    </ul>
                  </div>
                )}

                <LinhaOpcaoSegmentada
                  compacto
                  titulo={`Confirmar escala de ${diagnostico.escala_detectada?.min} a ${diagnostico.escala_detectada?.max}`}
                  descricao="Ajuste manualmente apenas se o questionário possuir notas extremas que ninguém marcou na amostra."
                  valorAtual={ajustarEscalaNaPausa}
                  onChange={setAjustarEscalaNaPausa}
                  opcoes={[
                    { valor: false, rotulo: 'Manter detectada' },
                    { valor: true, rotulo: 'Ajustar limites agora' },
                  ]}
                />

                {ajustarEscalaNaPausa && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-white p-4 rounded-lg border border-sky-200">
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Menor Nota
                      </label>
                      <input
                        type="number"
                        step="1"
                        value={escalaPausa.min}
                        onChange={(e) =>
                          setEscalaPausa((p) => ({
                            ...p,
                            min: e.target.value === '' ? '' : parseInteiroSeguro(e.target.value, 0),
                          }))
                        }
                        className="w-full p-2 border border-gray-300 rounded-lg text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Maior Nota
                      </label>
                      <input
                        type="number"
                        step="1"
                        value={escalaPausa.max}
                        onChange={(e) =>
                          setEscalaPausa((p) => ({
                            ...p,
                            max: e.target.value === '' ? '' : parseInteiroSeguro(e.target.value, 6),
                          }))
                        }
                        className="w-full p-2 border border-gray-300 rounded-lg text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Nota Mín. Favorável (≥)
                      </label>
                      <input
                        type="number"
                        step="1"
                        value={escalaPausa.corteFavoravel}
                        onChange={(e) =>
                          setEscalaPausa((p) => ({
                            ...p,
                            corteFavoravel:
                              e.target.value === '' ? '' : parseInteiroSeguro(e.target.value, 4),
                          }))
                        }
                        className="w-full p-2 border border-gray-300 rounded-lg text-sm"
                      />
                    </div>
                  </div>
                )}
              </div>
            </CartaoSecao>
          )}

          {/* Tabela Enxuta de Consistência Interna (Alfa de Cronbach + Spearman) */}
          <CartaoSecao
            titulo="Consistência Interna das Dimensões Oficiais"
            subtitulo="Alfa de Cronbach ≥ 0,70 indica boa consistência do bloco • Correlação de Spearman negativa sugere pergunta invertida."
          >
            <div className="overflow-x-auto -mx-5 -my-5">
              <table className="w-full text-sm text-left">
                <thead className="bg-gray-50 text-xs text-gray-600 uppercase border-b border-gray-200">
                  <tr>
                    <th className="px-5 py-3">Dimensão</th>
                    <th className="px-4 py-3 text-center">Afirmativas</th>
                    <th className="px-4 py-3 text-center">Alfa de Cronbach (α)</th>
                    <th className="px-5 py-3 text-center">Menor Correlação Item-Bloco (Spearman)</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(diagnostico.psicometria_dimensoes || {}).map(([dim, ps]) => {
                    const alfa = ps.alfa_cronbach ?? ps.alfa_ordinal;
                    const alfaBaixo = alfa !== null && alfa !== undefined && alfa < 0.7;
                    const valoresSpearman = Object.values(
                      ps.correlacao_item_resto_spearman || {}
                    );
                    const menorSpearman =
                      valoresSpearman.length > 0 ? Math.min(...valoresSpearman) : null;

                    return (
                      <tr key={dim} className="border-b border-gray-100 last:border-b-0">
                        <td className="px-5 py-2.5 font-medium text-gray-800">{dim}</td>
                        <td className="px-4 py-2.5 text-center text-gray-600">{ps.n_itens}</td>
                        <td className="px-4 py-2.5 text-center">
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded font-semibold text-xs ${
                              alfaBaixo
                                ? 'bg-gray-200 text-gray-900 border border-gray-400 border-dashed'
                                : 'bg-sky-50 text-sky-900'
                            }`}
                          >
                            {alfa ?? '—'}
                          </span>
                        </td>
                        <td className="px-5 py-2.5 text-center text-xs text-gray-700">
                          {menorSpearman !== null ? menorSpearman.toFixed(3) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CartaoSecao>

          {/* Decisão A: Perguntas com correlação negativa */}
          {(diagnostico.alertas_revisao_humana?.possiveis_itens_nao_invertidos || []).length >
            0 && (
            <CartaoSecao
              destaque
              titulo="Possíveis Perguntas Invertidas Detectadas"
              subtitulo="Estas afirmativas apresentaram correlação de Spearman negativa com o restante da dimensão."
            >
              <div className="divide-y divide-gray-200/70">
                {diagnostico.alertas_revisao_humana.possiveis_itens_nao_invertidos.map(
                  ({ dimensao, item }) => (
                    <LinhaOpcaoSegmentada
                      compacto
                      key={item}
                      titulo={item}
                      descricao={`Dimensão: ${dimensao}`}
                      valorAtual={itensInvertidosExtras.includes(item)}
                      onChange={(val) => definirInversaoExtra(item, val)}
                      opcoes={[
                        { valor: false, rotulo: 'Manter sentido direto' },
                        { valor: true, rotulo: 'Inverter pontuação' },
                      ]}
                    />
                  )
                )}
              </div>
            </CartaoSecao>
          )}

          {/* Decisão B: Auditoria de "Não se aplica" */}
          {((diagnostico.auditoria_ausencias?.itens_alerta_excesso_na || []).length > 0 ||
            (diagnostico.auditoria_ausencias?.associacoes_significativas_na_demografia || [])
              .length > 0) && (
            <CartaoSecao
              titulo="Auditoria de 'Não se aplica'"
              subtitulo="Por padrão todas as perguntas entram na dimensão (sem imputar notas). Retire apenas itens muito restritos se desejar."
            >
              <div className="space-y-4">
                {(diagnostico.auditoria_ausencias?.itens_alerta_excesso_na || []).length > 0 && (
                  <div className="divide-y divide-gray-200/70">
                    {diagnostico.auditoria_ausencias.itens_alerta_excesso_na.map((item) => {
                      const infoIt = diagnostico.auditoria_ausencias.itens?.[item] || {};
                      return (
                        <LinhaOpcaoSegmentada
                          compacto
                          key={item}
                          titulo={item}
                          descricao={`Dimensão: ${infoIt.dimensao} • ${((infoIt.taxa_nao_se_aplica || 0) * 100).toFixed(1)}% marcaram "Não se aplica"`}
                          valorAtual={itensExcluidos.includes(item)}
                          onChange={(val) => definirExclusaoItem(item, val)}
                          opcoes={[
                            { valor: false, rotulo: 'Manter na dimensão' },
                            { valor: true, rotulo: 'Retirar do agrupamento' },
                          ]}
                        />
                      );
                    })}
                  </div>
                )}

                {(diagnostico.auditoria_ausencias?.associacoes_significativas_na_demografia || [])
                  .length > 0 && (
                  <div className="p-3.5 bg-gray-50 rounded-lg border border-gray-200 text-xs text-gray-600 space-y-1">
                    <p className="font-semibold text-gray-800">
                      Diferenças de alcance do questionário entre grupos demográficos:
                    </p>
                    <ul className="list-disc pl-5 space-y-1">
                      {diagnostico.auditoria_ausencias.associacoes_significativas_na_demografia
                        .slice(0, 6)
                        .map((assoc, i) => (
                          <li key={`${assoc.item}-${assoc.variavel_demo}-${i}`}>
                            <strong>{assoc.variavel_demo}</strong> em <em>&quot;{assoc.item}&quot;</em>{' '}
                            (p = {assoc.p_bh ?? assoc.p_value}, V de Cramér = {assoc.v_cramer})
                          </li>
                        ))}
                    </ul>
                  </div>
                )}
              </div>
            </CartaoSecao>
          )}

          {/* Decisão C: Fusão de categorias demográficas raras */}
          {Object.keys(
            diagnostico.alertas_revisao_humana?.categorias_demograficas_abaixo_fusao || {}
          ).length > 0 && (
            <CartaoSecao
              titulo="Categorias Demográficas com Menos de 5 Pessoas"
              subtitulo="Se desejar, agrupe categorias muito pequenas a um perfil próximo antes de gerar a Árvore de Decisão."
            >
              <div className="divide-y divide-gray-200/70">
                {Object.entries(
                  diagnostico.alertas_revisao_humana.categorias_demograficas_abaixo_fusao
                ).map(([colDemo, listaRaras]) => {
                  const todasContagens =
                    diagnostico.auditoria_demografica?.[colDemo]?.contagens || {};
                  const opcoesDestino = Object.keys(todasContagens).filter(
                    (c) => !listaRaras.includes(c)
                  );

                  return listaRaras.map((catRara) => (
                    <div
                      key={`${colDemo}-${catRara}`}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div>
                        <p className="text-sm font-semibold text-gray-800">
                          {colDemo}: &quot;{catRara}&quot;
                        </p>
                        <p className="text-xs text-gray-500">
                          {todasContagens[catRara]} respondente(s)
                        </p>
                      </div>
                      <select
                        value={fusoesDemograficas[colDemo]?.[catRara] || ''}
                        onChange={(e) =>
                          definirFusaoCategoria(colDemo, catRara, e.target.value)
                        }
                        className="p-2 border border-gray-300 rounded-lg text-xs bg-white sm:w-64 focus:ring-2 focus:ring-sky-400 outline-none"
                      >
                        <option value="">Manter separada (protegida pela LGPD)</option>
                        {opcoesDestino.map((dest) => (
                          <option key={dest} value={dest}>
                            Agrupar em &quot;{dest}&quot; ({todasContagens[dest]})
                          </option>
                        ))}
                      </select>
                    </div>
                  ));
                })}
              </div>
            </CartaoSecao>
          )}

          {/* Decisão D: Seleção do número de clusters PAM */}
          <CartaoSecao
            titulo="Agrupamento de Percepções (PAM / Gower)"
            subtitulo="No modo automático, o algoritmo escolhe entre 2 e k_max grupos pela maior Silhueta respeitando o piso da LGPD."
          >
            <LinhaOpcaoSegmentada
              compacto
              titulo="Quantidade de Perfis de Percepção (Clusters PAM)"
              descricao="Você pode deixar a escolha automática pela Silhueta ou fixar um número específico de grupos."
              valorAtual={kForcadoNivel}
              onChange={setKForcadoNivel}
              opcoes={opcoesKSegmentado}
            />

            <div className="mt-5 pt-4 border-t border-gray-200 flex flex-wrap items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setFase('preparacao')}
                className="px-4 py-2.5 bg-gray-100 text-gray-700 font-semibold rounded-lg hover:bg-gray-200 text-sm"
              >
                Voltar às Opções
              </button>
              <button
                type="button"
                onClick={() => iniciarFase2Agrupamentos(false)}
                className="px-6 py-2.5 bg-sky-800 text-white font-bold rounded-lg hover:bg-sky-900 transition-colors inline-flex items-center gap-2 shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                <Play size={18} aria-hidden="true" />
                <span>Passo 2: Identificar Microclimas e Ressalvas</span>
              </button>
            </div>
          </CartaoSecao>
        </div>
      )}

      {/* =====================================================================
          FASE: CONCLUÍDO (RESUMO ALINHADO AO MOTOR v4.0)
      ===================================================================== */}
      {fase === 'concluido' && resFinal && (
        <div className="bg-white p-8 rounded-xl border border-gray-200 shadow-sm space-y-6 text-center">
          <div className="w-16 h-16 bg-sky-100 text-sky-800 rounded-full flex items-center justify-center mx-auto">
            <CheckCircle2 size={40} aria-hidden="true" />
          </div>

          <div>
            <h2 className="text-2xl font-bold text-gray-800">
              Identificação de Microclimas Concluída
            </h2>
            <p className="text-sm text-gray-600 mt-1">
              Escala {resFinal.meta?.escala?.min} a {resFinal.meta?.escala?.max} •{' '}
              {resFinal.meta?.n_valido_analise} respondentes analisados na escala original
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-left max-w-4xl mx-auto">
            <div className="p-4 bg-sky-50 border border-sky-200 rounded-xl">
              <p className="text-xs font-semibold text-sky-900 uppercase">
                Microclimas em Destaque
              </p>
              <p className="text-2xl font-bold text-sky-900 mt-1">
                {resFinal.triangulacao_homologacao?.total_climas_homologados ?? 0}
              </p>
              <p className="text-xs text-sky-800 mt-0.5">
                Evidência forte ou moderada
              </p>
            </div>

            <div className="p-4 bg-gray-50 border border-gray-200 rounded-xl">
              <p className="text-xs font-semibold text-gray-600 uppercase">
                Via Demográfica (Árvore)
              </p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                {(resFinal.via_supervisionada_4a?.folhas_grupos || []).length} grupo(s)
              </p>
              <p className="text-xs text-gray-500 mt-0.5">
                Piso LGPD ≥ {resFinal.meta?.opcoes_calculo?.n_min_lgpd || 10} pessoas
              </p>
            </div>

            <div className="p-4 bg-gray-50 border border-gray-200 rounded-xl">
              <p className="text-xs font-semibold text-gray-600 uppercase">
                Via de Percepção (PAM)
              </p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                k = {resFinal.via_nao_supervisionada_4b?.nivel?.k_otimo} perfis
              </p>
              <p className="text-xs text-gray-500 mt-0.5">
                Silhueta média: {resFinal.via_nao_supervisionada_4b?.nivel?.silhueta_media}
              </p>
            </div>

            <div className="p-4 bg-gray-50 border border-gray-200 rounded-xl">
              <p className="text-xs font-semibold text-gray-600 uppercase">
                Consenso Geral (AD_M)
              </p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                {resFinal.clima_geral?.indice_global?.concordancia_institucional?.adm_medio ?? '—'} pt
              </p>
              <p className="text-xs text-gray-500 mt-0.5">
                Mediana global: {resFinal.clima_geral?.indice_global?.mediana}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap justify-center items-center gap-3 pt-4 border-t border-gray-100">
            <button
              type="button"
              onClick={exportarResultados}
              className="flex items-center gap-2 px-5 py-2.5 bg-white text-gray-700 border border-gray-300 font-medium rounded-lg hover:bg-gray-50 transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
            >
              <Download size={18} aria-hidden="true" />
              <span>Exportar Relatório CSV (PT-BR)</span>
            </button>

            <button
              type="button"
              onClick={() => setFase('preparacao')}
              className="flex items-center gap-2 px-5 py-2.5 bg-sky-100 text-sky-800 border border-sky-400 font-medium rounded-lg hover:bg-sky-200 transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
            >
              <RotateCcw size={18} aria-hidden="true" />
              <span>Ajustar Opções / Reprocessar</span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/resultados')}
              className="flex items-center gap-2 px-6 py-2.5 bg-sky-800 text-white font-bold rounded-lg hover:bg-sky-900 transition-colors shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
            >
              <BarChart2 size={20} aria-hidden="true" />
              <span>Abrir Painel de Resultados</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}