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
  Sliders,
  AlertCircle,
  Settings2,
} from 'lucide-react';

const PARAMETROS_METODOLOGICOS_PADRAO = {
  corte_na_item: 0.20,
  min_itens_dim: 0.50,
  corte_branco_resp: 0.30,
  n_min_lgpd: 10,
  corte_awg: 0.70,
  corte_delta_cliff: 0.28,
  corte_jaccard: 0.75,
  k_max: 6,
  n_perm: 1999,
  n_boot: 500,
};

export default function Processamento() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const datasets = useLiveQuery(() => db.datasets.toArray());

  // Instância persistente do Web Worker durante a permanência na página
  const workerRef = useRef(null);
  const sessaoPythonAtivaRef = useRef(false);

  // Fases: 'lista' -> 'preparacao' -> 'processando' -> 'diagnostico' -> 'concluido'
  const [fase, setFase] = useState('lista');
  const [etapaEmExecucao, setEtapaEmExecucao] = useState('fase1'); // 'fase1' | 'fase2'
  const [datasetAtivo, setDatasetAtivo] = useState(null);
  const [feedback, setFeedback] = useState(null);

  // Progresso em tempo real vindo do Pyodide
  const [mensagemProgresso, setMensagemProgresso] = useState('');
  const [progresso, setProgresso] = useState(0);
  const [motorAquecido, setMotorAquecido] = useState(false);

  // Opções gerais e parâmetros metodológicos
  const [metodoMedia, setMetodoMedia] = useState('respondente');
  const [metodoPercentual, setMetodoPercentual] = useState('pomp');
  const [mostrarAvancado, setMostrarAvancado] = useState(false);
  const [parametros, setParametros] = useState(PARAMETROS_METODOLOGICOS_PADRAO);

  // Estado retornado pela Fase 1 e decisões humanas para a Fase 2
  const [diagnostico, setDiagnostico] = useState(null);
  const [itensExcluidos, setItensExcluidos] = useState([]);
  const [itensInvertidosExtras, setItensInvertidosExtras] = useState([]);
  const [fusoesDemograficas, setFusoesDemograficas] = useState({});
  const [kForcadoNivel, setKForcadoNivel] = useState('');
  const [kForcadoFormato, setKForcadoFormato] = useState('');

  // Encerra o Worker ao desmontar a página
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

  // Filtra repositórios que já possuem mapeamento válido na Categorização
  const repositoriosProntos =
    datasets?.filter((d) => {
      const mapa = d.estadoCategorizacao?.mapeamento || d.mapeamento || {};
      return Object.values(mapa).some(
        (m) => m?.tipo === 'demo' || (m?.tipo === 'dim' && m?.valor)
      );
    }) || [];

  // Prepara payload limpo respeitando estadoLimpeza e mapeamento válido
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

    // Pré-aquece o Pyodide em background enquanto o usuário revisa a tela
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
      setParametros((prev) => ({
        ...prev,
        corte_na_item: opSalvas.corte_na_item ?? prev.corte_na_item,
        min_itens_dim: opSalvas.min_itens_dim ?? prev.min_itens_dim,
        corte_branco_resp: opSalvas.corte_branco_resp ?? prev.corte_branco_resp,
        n_min_lgpd: opSalvas.n_min_lgpd ?? prev.n_min_lgpd,
        corte_awg: opSalvas.corte_awg ?? prev.corte_awg,
        corte_delta_cliff: opSalvas.corte_delta_cliff ?? prev.corte_delta_cliff,
        corte_jaccard: opSalvas.corte_jaccard ?? prev.corte_jaccard,
        k_max: opSalvas.k_max ?? prev.k_max,
      }));
    } else {
      setMetodoMedia('respondente');
      setMetodoPercentual('pomp');
      setParametros(PARAMETROS_METODOLOGICOS_PADRAO);
    }

    setDiagnostico(procSalvo?.diagnosticoFase1 || null);
    setItensExcluidos([]);
    setItensInvertidosExtras([]);
    setFusoesDemograficas({});
    setKForcadoNivel('');
    setKForcadoFormato('');

    setFase(procSalvo?.resultadosGerais ? 'concluido' : 'preparacao');
  };

  // FASE 1: Executa Etapas 1 e 2 (Diagnóstico de escala, ausências, LGPD e psicometria)
  const iniciarFase1Diagnostico = () => {
    setFeedback(null);
    setEtapaEmExecucao('fase1');
    setFase('processando');
    setProgresso(10);
    setMensagemProgresso('Preparando dados para diagnóstico psicométrico...');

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

        // Pré-seleciona sugestões automáticas de itens acima do corte de "Não se aplica"
        setItensExcluidos(
          payload?.auditoria_ausencias?.itens_sugeridos_excluir_agrupamento || []
        );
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
          ...parametros,
          escalaConfig,
        },
      },
    });
  };

  // FASE 2 (ou Execução Direta): Executa Etapas 3, 4A, 4B e 5
  const iniciarFase2Agrupamentos = (modoDireto = false) => {
    setFeedback(null);
    setEtapaEmExecucao('fase2');
    setFase('processando');
    setProgresso(modoDireto ? 10 : 38);
    setMensagemProgresso(
      modoDireto
        ? 'Iniciando processamento completo em etapa única...'
        : 'Iniciando agrupamentos supervisionados, não supervisionados e triangulação...'
    );

    const { dadosLimpos, mapeamentoValido, escalaConfig } =
      extrairPayloadBase(datasetAtivo);

    const opcoesConsolidadas = {
      metodoMedia,
      metodoPercentual,
      ...parametros,
      escalaConfig,
      itensExcluidos: modoDireto ? undefined : itensExcluidos,
      itensInvertidosExtras: modoDireto ? [] : itensInvertidosExtras,
      fusoesDemograficas: modoDireto ? {} : fusoesDemograficas,
      kForcadoNivel: kForcadoNivel ? Number(kForcadoNivel) : null,
      kForcadoFormato: kForcadoFormato ? Number(kForcadoFormato) : null,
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

    // Se a sessão da Fase 1 já está na memória RAM do Worker, envia apenas 'opcoes'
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

  // Manipuladores de decisão interativa na tela de Diagnóstico (Fase 1 -> Fase 2)
  const alternarExclusaoItem = (item) => {
    setItensExcluidos((prev) =>
      prev.includes(item) ? prev.filter((i) => i !== item) : [...prev, item]
    );
  };

  const alternarInversaoExtra = (item) => {
    setItensInvertidosExtras((prev) =>
      prev.includes(item) ? prev.filter((i) => i !== item) : [...prev, item]
    );
  };

  const definirFusaoCategoria = (variavelDemo, catRara, catDestino) => {
    setFusoesDemograficas((prev) => {
      const atualVar = { ...(prev[variavelDemo] || {}) };
      if (!catDestino) delete atualVar[catRara];
      else atualVar[catRara] = catDestino;
      return { ...prev, [variavelDemo]: atualVar };
    });
  };

  // Exportação CSV completa compatível com Excel PT-BR (; e vírgula decimal)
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
        return valor.toFixed(4).replace('.', ',');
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

    // 1. Psicometria e Clima Geral por Dimensão
    const linhasDimensoes = Object.entries(res.clima_geral?.dimensoes || {}).map(
      ([dim, d]) => ({
        Dimensao: dim,
        N_Validos: d.n_validos,
        Mediana: d.mediana,
        IIQ: d.iiq,
        Media: d.media,
        Percentual_Favoravel: d.percentual_favoravel,
        POMP: d.pomp,
        Concordancia_awg: d.concordancia_global?.awg,
        Desvio_ADM: d.concordancia_global?.adm,
        Omega_Ordinal: d.psicometria?.omega_ordinal,
        Alfa_Ordinal: d.psicometria?.alfa_ordinal,
        H_Mokken: d.psicometria?.h_mokken,
        SRMR: d.psicometria?.srmr,
      })
    );

    // 2. Via Supervisionada: PERMANOVA + Importância na Floresta
    const linhasPermanova = Object.entries(res.demografia || {}).map(
      ([variavel, info]) => ({
        Variavel_Demografica: variavel,
        R2_PERMANOVA: info.permanova?.R2,
        F_Pseudo: info.permanova?.F,
        P_Valor: info.permanova?.p_value,
        Significativo: info.permanova?.significativo,
        Importancia_Floresta: info.importancia_floresta,
      })
    );

    // 3. Pós-teste Kruskal-Wallis / Dunn / Delta de Cliff
    const linhasPostHoc = [];
    Object.entries(res.demografia || {}).forEach(([variavel, info]) => {
      Object.entries(info.post_hoc || {}).forEach(([dim, st]) => {
        const resumoMedianas = Object.entries(st.medianas || {})
          .map(([g, v]) => `${g}: ${Number(v).toFixed(2).replace('.', ',')}`)
          .join(' | ');
        linhasPostHoc.push({
          Variavel: variavel,
          Dimensao: dim,
          Kruskal_H: st.kw_stat,
          P_Valor: st.p_value,
          Epsilon2: st.epsilon2,
          Significativo: st.significativo,
          Medianas_Grupos_LGPD: resumoMedianas,
        });
      });
    });

    // 4. Climas de Grupo Homologados (Triangulação Etapa 5)
    const linhasHomologados = (
      res.triangulacao_homologacao?.climas_de_grupo_homologados || []
    ).map((g) => ({
      ID_Grupo: g.id_grupo,
      Origem: g.origem,
      Tipologia: g.tipologia_diagnostica,
      N_Respondentes: g.n,
      Percentual_Amostra: g.percentual_amostra,
      Regra_ou_Marcadores:
        g.regra_definicao ||
        (g.marcadores_demograficos_super_representados || [])
          .map((m) => `${m.variavel}=${m.categoria} (z=${m.z_haberman})`)
          .join(' | ') ||
        'Transversal',
      awg_Medio: g.concordancia?.awg_medio,
      ADM_Medio: g.concordancia?.adm_medio,
      Maior_Delta_Cliff_Abs: g.perfil?.max_abs_delta_cliff,
      Dimensao_Mais_Distintiva: g.perfil?.dimensao_mais_distintiva,
      Jaccard_Bootstrap: g.jaccard_bootstrap,
    }));

    let csvFinal = '';
    csvFinal += montarBlocoCSV('1. CLIMA GERAL E PSICOMETRIA POR DIMENSAO', linhasDimensoes);
    csvFinal += montarBlocoCSV('2. IMPACTO MULTIVARIADO (PERMANOVA E FLORESTA)', linhasPermanova);
    csvFinal += montarBlocoCSV('3. DIFERENCAS UNIVARIADAS (KRUSKAL-WALLIS)', linhasPostHoc);
    csvFinal += montarBlocoCSV('4. CLIMAS DE GRUPO HOMOLOGADOS (5 TRAVAS)', linhasHomologados);
    csvFinal += montarBlocoCSV('5. BASE INDIVIDUAL COM GRUPOS (ANONIMIZADA LGPD)', res.dados_com_clusters);

    const BOM = '\uFEFF';
    const blob = new Blob([BOM + csvFinal], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ClimaLens_Analise_${datasetAtivo.nome.replace(/\s+/g, '_')}.csv`;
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
              'Selecione um repositório categorizado para validar as dimensões do instrumento e identificar climas de grupo.',
          })}
        </p>

        <div aria-live="polite">
          {!datasets ? (
            <p className="text-gray-500">Carregando repositórios...</p>
          ) : repositoriosProntos.length === 0 ? (
            <div className="text-center py-10 bg-white border border-gray-200 rounded-xl border-dashed">
              <FileSpreadsheet className="mx-auto h-12 w-12 text-gray-400 mb-3" aria-hidden="true" />
              <p className="text-gray-500">
                {t('processingPage.emptyTitle', {
                  defaultValue: 'Nenhum repositório categorizado disponível.',
                })}
              </p>
              <p className="text-sm text-gray-400 mt-1">
                Conclua a etapa de Categorização antes de iniciar o motor estatístico.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {repositoriosProntos.map((dataset) => {
                const jaProcessado = Boolean(dataset.estadoProcessamento?.resultadosGerais);
                const actionLabel = jaProcessado
                  ? t('processingPage.verifyAction', { defaultValue: 'Ver resumo / Reprocessar' })
                  : t('processingPage.startAction', { defaultValue: 'Configurar análise' });

                return (
                  <div
                    key={dataset.id}
                    className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm hover:shadow-md hover:border-sky-400 transition-all group flex flex-col justify-between"
                  >
                    <div>
                      <h2 className="font-bold text-gray-800 text-lg truncate group-hover:text-sky-800">
                        {dataset.nome}
                      </h2>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-sky-100 text-sky-800 border border-sky-400">
                          <CheckCircle size={13} className="shrink-0 text-sky-800" aria-hidden="true" />
                          <span>{jaProcessado ? 'Processado' : 'Pronto para análise'}</span>
                        </span>
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-gray-100">
                      <button
                        type="button"
                        onClick={() => abrirDataset(dataset)}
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

  const resFinal = datasetAtivo?.estadoProcessamento?.resultadosGerais;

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
              Processamento 100% local via WebAssembly (Pyodide) •{' '}
              {motorAquecido ? 'Motor científico carregado em memória' : 'Inicializando ambiente...'}
            </p>
          </div>
        </div>

        {/* Indicador de etapas do fluxo */}
        <div className="flex items-center gap-2 text-xs font-semibold">
          <span
            className={`px-3 py-1 rounded-full border ${
              fase === 'preparacao'
                ? 'bg-sky-800 text-white border-sky-800'
                : 'bg-gray-100 text-gray-600 border-gray-200'
            }`}
          >
            1. Parâmetros
          </span>
          <span className="text-gray-400">→</span>
          <span
            className={`px-3 py-1 rounded-full border ${
              fase === 'diagnostico'
                ? 'bg-sky-800 text-white border-sky-800'
                : 'bg-gray-100 text-gray-600 border-gray-200'
            }`}
          >
            2. Diagnóstico Psicométrico
          </span>
          <span className="text-gray-400">→</span>
          <span
            className={`px-3 py-1 rounded-full border ${
              fase === 'concluido'
                ? 'bg-sky-800 text-white border-sky-800'
                : 'bg-gray-100 text-gray-600 border-gray-200'
            }`}
          >
            3. Grupos Homologados
          </span>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`px-4 py-3 rounded-lg text-sm font-medium border ${
            feedback.type === 'error'
              ? 'bg-red-50 text-red-800 border-red-200'
              : 'bg-sky-50 text-sky-800 border-sky-200'
          }`}
        >
          {feedback.message}
        </div>
      )}

      {/* =====================================================================
          FASE: PREPARAÇÃO E PARÂMETROS METODOLÓGICOS
      ===================================================================== */}
      {fase === 'preparacao' && (
        <div className="bg-white p-8 rounded-xl border border-gray-200 shadow-sm space-y-6">
          <div className="text-center max-w-xl mx-auto space-y-2">
            <h2 className="text-xl font-bold text-gray-800">
              Configuração do Protocolo Estatístico
            </h2>
            <p className="text-sm text-gray-600">
              Recomendamos executar primeiro o <strong>Diagnóstico (Fase 1)</strong> para validar a
              escala detectada, a confiabilidade ordinal das dimensões e o padrão de respostas não
              aplicáveis antes de formar os grupos.
            </p>
          </div>

          {/* Opções de indicadores descritivos gerais */}
          <div className="bg-gray-50 border border-gray-200 rounded-xl p-5 max-w-2xl mx-auto space-y-5">
            <div className="flex items-center gap-2 text-sm font-bold text-gray-700 border-b border-gray-200 pb-2.5">
              <Sliders size={16} className="text-sky-800" aria-hidden="true" />
              <span>Indicadores Descritivos do Clima Geral</span>
            </div>

            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <p id="mean-method-label" className="text-sm font-semibold text-gray-800">
                  Média Global Ponderada por Quantidade de Itens
                </p>
                <p id="mean-method-desc" className="text-xs text-gray-500 leading-relaxed">
                  {metodoMedia === 'respondente'
                    ? 'Desativado: cada dimensão oficial tem o mesmo peso no índice global do respondente.'
                    : 'Ativado: o índice global é calculado diretamente sobre todas as afirmativas válidas.'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={metodoMedia === 'itens_dimensao'}
                aria-labelledby="mean-method-label"
                onClick={() =>
                  setMetodoMedia((prev) =>
                    prev === 'respondente' ? 'itens_dimensao' : 'respondente'
                  )
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  metodoMedia === 'itens_dimensao' ? 'bg-sky-800' : 'bg-gray-300'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                    metodoMedia === 'itens_dimensao' ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-start justify-between gap-4 pt-3 border-t border-gray-200/70">
              <div className="space-y-1">
                <p id="percent-method-label" className="text-sm font-semibold text-gray-800">
                  Percentual por Taxa de Respostas Favoráveis
                </p>
                <p id="percent-method-desc" className="text-xs text-gray-500 leading-relaxed">
                  {metodoPercentual === 'pomp'
                    ? 'Desativado: exibe índice POMP (padronização linear 0% a 100% entre o mínimo e máximo da escala).'
                    : 'Ativado: exibe a proporção direta de respostas no polo favorável da escala.'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={metodoPercentual === 'proporcional'}
                aria-labelledby="percent-method-label"
                onClick={() =>
                  setMetodoPercentual((prev) => (prev === 'pomp' ? 'proporcional' : 'pomp'))
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  metodoPercentual === 'proporcional' ? 'bg-sky-800' : 'bg-gray-300'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                    metodoPercentual === 'proporcional' ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Parâmetros Metodológicos Avançados (Pontos de Corte) */}
          <div className="max-w-2xl mx-auto border border-gray-200 rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => setMostrarAvancado((prev) => !prev)}
              className="w-full p-4 bg-white hover:bg-gray-50 flex items-center justify-between text-sm font-semibold text-gray-700 transition-colors"
            >
              <span className="flex items-center gap-2">
                <Settings2 size={16} className="text-sky-800" aria-hidden="true" />
                <span>Pontos de Corte de Homologação e LGPD (Pré-configurados)</span>
              </span>
              <span className="text-xs text-sky-800">
                {mostrarAvancado ? 'Ocultar' : 'Revisar / Editar'}
              </span>
            </button>

            {mostrarAvancado && (
              <div className="p-5 bg-gray-50 border-t border-gray-200 grid grid-cols-1 sm:grid-cols-3 gap-4 text-left">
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
                    Teto &quot;Não se aplica&quot; Item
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
                    Concordância Mín. (awg)
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    min={0.4}
                    max={0.95}
                    value={parametros.corte_awg}
                    onChange={(e) =>
                      setParametros((p) => ({ ...p, corte_awg: Number(e.target.value) }))
                    }
                    className="w-full p-2 border border-gray-300 rounded-lg text-sm bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Efeito Mín. (|Delta de Cliff|)
                  </label>
                  <input
                    type="number"
                    step="0.02"
                    min={0.10}
                    max={0.80}
                    value={parametros.corte_delta_cliff}
                    onChange={(e) =>
                      setParametros((p) => ({
                        ...p,
                        corte_delta_cliff: Number(e.target.value),
                      }))
                    }
                    className="w-full p-2 border border-gray-300 rounded-lg text-sm bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Estabilidade Jaccard Mín.
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    min={0.5}
                    max={0.95}
                    value={parametros.corte_jaccard}
                    onChange={(e) =>
                      setParametros((p) => ({ ...p, corte_jaccard: Number(e.target.value) }))
                    }
                    className="w-full p-2 border border-gray-300 rounded-lg text-sm bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Máx. Clusters Testados (k)
                  </label>
                  <input
                    type="number"
                    min={3}
                    max={10}
                    value={parametros.k_max}
                    onChange={(e) =>
                      setParametros((p) => ({ ...p, k_max: Number(e.target.value) || 6 }))
                    }
                    className="w-full p-2 border border-gray-300 rounded-lg text-sm bg-white"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap justify-center items-center gap-4 pt-2">
            <button
              type="button"
              onClick={iniciarFase1Diagnostico}
              className="px-7 py-3 bg-sky-800 text-white font-bold rounded-lg hover:bg-sky-900 transition-colors inline-flex items-center gap-2 shadow-md focus:outline-none focus:ring-2 focus:ring-sky-400"
            >
              <Play size={20} aria-hidden="true" />
              <span>Passo 1: Diagnosticar Base e Dimensões</span>
            </button>

            <button
              type="button"
              onClick={() => iniciarFase2Agrupamentos(true)}
              className="px-5 py-3 bg-gray-100 text-gray-700 font-medium rounded-lg hover:bg-gray-200 transition-colors inline-flex items-center gap-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
            >
              <span>Executar Tudo Direto (Padrão)</span>
            </button>
          </div>
        </div>
      )}

      {/* =====================================================================
          FASE: PROCESSANDO (BARRA DE PROGRESSO EM TEMPO REAL)
      ===================================================================== */}
      {fase === 'processando' && (
        <div
          className="bg-white p-10 rounded-xl border border-gray-200 shadow-sm text-center space-y-6"
          aria-live="polite"
        >
          <h2 className="text-xl font-bold text-gray-800">
            {etapaEmExecucao === 'fase1'
              ? 'Executando Fase 1: Auditoria de Escala, Ausências e Psicometria...'
              : 'Executando Fase 2: Árvore Condicional, Clusters PAM e Bootstrap...'}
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
              <span>Os microdados permanecem 100% no seu navegador</span>
            </span>
          </div>
        </div>
      )}

      {/* =====================================================================
          FASE: DIAGNÓSTICO INTERATIVO (REVISÃO ENTRE ETAPA 2 E ETAPA 3)
      ===================================================================== */}
      {fase === 'diagnostico' && diagnostico && (
        <div className="space-y-6">
          {/* Resumo Superior da Escala e Amostra */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
              <p className="text-xs text-gray-500 font-medium uppercase">Respondentes Válidos</p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                {diagnostico.meta_fase1?.n_retido}{' '}
                <span className="text-sm font-normal text-gray-500">
                  / {diagnostico.meta_fase1?.n_bruto}
                </span>
              </p>
              <p className="text-xs text-gray-500 mt-1">
                {diagnostico.meta_fase1?.n_excluidos_por_branco} excluído(s) por excesso de branco
              </p>
            </div>

            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
              <p className="text-xs text-gray-500 font-medium uppercase">Escala Detectada</p>
              <p className="text-2xl font-bold text-sky-800 mt-1">
                {diagnostico.escala_detectada?.min} a {diagnostico.escala_detectada?.max}
              </p>
              <p className="text-xs text-gray-500 mt-1">
                {diagnostico.escala_detectada?.amplitude_categorias} pontos • Favorável ≥{' '}
                {diagnostico.escala_detectada?.corte_favoravel}
              </p>
            </div>

            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
              <p className="text-xs text-gray-500 font-medium uppercase">Estrutura Mapeada</p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                {diagnostico.meta_fase1?.n_dimensoes} dimensões
              </p>
              <p className="text-xs text-gray-500 mt-1">
                {diagnostico.meta_fase1?.n_afirmativas} afirmativas •{' '}
                {diagnostico.meta_fase1?.n_variaveis_demograficas} demográficas
              </p>
            </div>

            <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
              <p className="text-xs text-gray-500 font-medium uppercase">Status de Qualidade</p>
              <p
                className={`text-lg font-bold mt-1.5 ${
                  diagnostico.alertas_revisao_humana?.requer_atencao
                    ? 'text-amber-700'
                    : 'text-emerald-700'
                }`}
              >
                {diagnostico.alertas_revisao_humana?.requer_atencao
                  ? 'Revisão Recomendada'
                  : 'Pronto sem Alertas'}
              </p>
              <p className="text-xs text-gray-500 mt-1">
                Corte ADM da escala:{' '}
                {Number(diagnostico.escala_detectada?.corte_adm_critico || 0).toFixed(2)}
              </p>
            </div>
          </div>

          {/* Alerta caso algum texto na planilha não tenha sido reconhecido */}
          {Object.keys(diagnostico.escala_detectada?.tokens_nao_reconhecidos || {}).length > 0 && (
            <div className="p-4 bg-amber-50 border border-amber-300 rounded-xl text-sm text-amber-900 flex items-start gap-3">
              <AlertCircle size={20} className="shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-bold">
                  Textos fora do dicionário padrão foram desconsiderados como vazios:
                </p>
                <p className="text-xs mt-1">
                  {Object.entries(diagnostico.escala_detectada.tokens_nao_reconhecidos)
                    .map(([tok, qtd]) => `"${tok}" (${qtd}x)`)
                    .join(' • ')}
                  . Se algum deles representar uma nota da escala, mapeie-o no botão Escala da
                  tela de Categorização.
                </p>
              </div>
            </div>
          )}

          {/* Tabela 1: Psicometria das Dimensões Oficiais (Etapa 2) */}
          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="p-4 bg-gray-50 border-b border-gray-200">
              <h3 className="font-bold text-gray-800">
                Validação Psicométrica das Dimensões Oficiais (Matriz Policórica)
              </h3>
              <p className="text-xs text-gray-500">
                Referência recomendada: Ômega (ω) e Alfa Ordinal ≥ 0,70 • Escalabilidade H de Mokken
                ≥ 0,30 • SRMR ≤ 0,08
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-gray-50 text-xs text-gray-600 uppercase border-b border-gray-200">
                  <tr>
                    <th className="px-4 py-3">Dimensão</th>
                    <th className="px-4 py-3 text-center">Itens</th>
                    <th className="px-4 py-3 text-center">Ômega Ord. (ω)</th>
                    <th className="px-4 py-3 text-center">Alfa Ord. (α)</th>
                    <th className="px-4 py-3 text-center">H de Mokken</th>
                    <th className="px-4 py-3 text-center">SRMR</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(diagnostico.psicometria_dimensoes || {}).map(([dim, ps]) => {
                    const omegaBaixo = ps.omega_ordinal !== null && ps.omega_ordinal < 0.7;
                    const mokkenBaixo = ps.h_mokken !== null && ps.h_mokken < 0.3;

                    return (
                      <tr key={dim} className="border-b border-gray-100">
                        <td className="px-4 py-2.5 font-medium text-gray-800">{dim}</td>
                        <td className="px-4 py-2.5 text-center text-gray-600">{ps.n_itens}</td>
                        <td
                          className={`px-4 py-2.5 text-center font-semibold ${
                            omegaBaixo ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {ps.omega_ordinal ?? '—'}
                        </td>
                        <td className="px-4 py-2.5 text-center text-gray-700">
                          {ps.alfa_ordinal ?? '—'}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-center font-semibold ${
                            mokkenBaixo ? 'text-amber-700' : 'text-gray-700'
                          }`}
                        >
                          {ps.h_mokken ?? '—'}
                        </td>
                        <td className="px-4 py-2.5 text-center text-gray-600">
                          {ps.modelo_saturado_3_itens ? 'Saturado (3 itens)' : ps.srmr ?? '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Decisão Interativa A: Possíveis itens negativos não invertidos */}
          {(diagnostico.alertas_revisao_humana?.possiveis_itens_nao_invertidos || []).length >
            0 && (
            <div className="bg-amber-50 p-5 rounded-xl border border-amber-300 space-y-3">
              <div className="flex items-start gap-3 text-amber-900">
                <AlertCircle size={20} className="shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <h3 className="font-bold text-sm">
                    Afirmativas com carga negativa detectadas dentro da dimensão
                  </h3>
                  <p className="text-xs mt-0.5">
                    Marque abaixo caso alguma destas perguntas tenha sentido negativo para que o
                    motor inverta sua nota antes dos agrupamentos:
                  </p>
                </div>
              </div>

              <div className="space-y-2 pl-7">
                {diagnostico.alertas_revisao_humana.possiveis_itens_nao_invertidos.map(
                  ({ dimensao, item }) => (
                    <label
                      key={item}
                      className="flex items-center gap-2.5 text-sm text-gray-800 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={itensInvertidosExtras.includes(item)}
                        onChange={() => alternarInversaoExtra(item)}
                        className="w-4 h-4 accent-sky-800 rounded"
                      />
                      <span>
                        <strong>[{dimensao}]</strong> {item}
                      </span>
                    </label>
                  )
                )}
              </div>
            </div>
          )}

          {/* Decisão Interativa B: Auditoria de "Não se aplica" e exclusão do agrupamento */}
          {((diagnostico.auditoria_ausencias?.itens_sugeridos_excluir_agrupamento || []).length >
            0 ||
            (diagnostico.auditoria_ausencias?.associacoes_significativas_na_demografia || [])
              .length > 0) && (
            <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm space-y-4">
              <div>
                <h3 className="font-bold text-gray-800 text-sm">
                  Auditoria de Alcance (&quot;Não se aplica&quot; / &quot;Não sei&quot;)
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Itens marcados abaixo ficam fora apenas do cálculo de agrupamento global para não
                  distorcer perfis, mantendo todas as pessoas na amostra.
                </p>
              </div>

              {(diagnostico.auditoria_ausencias?.itens_sugeridos_excluir_agrupamento || []).length >
                0 && (
                <div className="space-y-2 bg-gray-50 p-3.5 rounded-lg border border-gray-200">
                  <p className="text-xs font-semibold text-gray-700">
                    Itens acima do teto de {(parametros.corte_na_item * 100).toFixed(0)}% de
                    &quot;Não se aplica&quot; (marque para retirar do agrupamento global):
                  </p>
                  {diagnostico.auditoria_ausencias.itens_sugeridos_excluir_agrupamento.map(
                    (item) => {
                      const infoIt = diagnostico.auditoria_ausencias.itens?.[item] || {};
                      return (
                        <label
                          key={item}
                          className="flex items-center gap-2.5 text-sm text-gray-800 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={itensExcluidos.includes(item)}
                            onChange={() => alternarExclusaoItem(item)}
                            className="w-4 h-4 accent-sky-800 rounded"
                          />
                          <span>
                            <strong>[{infoIt.dimensao}]</strong> {item} —{' '}
                            <span className="text-amber-800 font-medium">
                              {((infoIt.taxa_nao_se_aplica || 0) * 100).toFixed(1)}% N/A
                            </span>
                          </span>
                        </label>
                      );
                    }
                  )}
                </div>
              )}

              {(diagnostico.auditoria_ausencias?.associacoes_significativas_na_demografia || [])
                .length > 0 && (
                <div className="text-xs text-gray-600 space-y-1">
                  <p className="font-semibold text-gray-700">
                    Fronteiras funcionais detectadas (Associação significativa do N/A com
                    demografia):
                  </p>
                  <ul className="list-disc pl-5 space-y-1">
                    {diagnostico.auditoria_ausencias.associacoes_significativas_na_demografia
                      .slice(0, 6)
                      .map((assoc, i) => (
                        <li key={`${assoc.item}-${assoc.variavel_demo}-${i}`}>
                          <strong>{assoc.variavel_demo}</strong> em <em>&quot;{assoc.item}&quot;</em>{' '}
                          (p = {assoc.p_value}, V de Cramér = {assoc.v_cramer})
                        </li>
                      ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Decisão Interativa C: Fusão rápida de categorias demográficas < 5 */}
          {Object.keys(
            diagnostico.alertas_revisao_humana?.categorias_demograficas_abaixo_fusao || {}
          ).length > 0 && (
            <div className="bg-white p-5 rounded-xl border border-amber-300 shadow-sm space-y-4">
              <div>
                <h3 className="font-bold text-gray-800 text-sm">
                  Categorias Demográficas com Menos de 5 Respondentes (Proteção Estatística e LGPD)
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Você pode fundi-las opcionalmente a uma categoria próxima antes de rodar a Árvore
                  Condicional:
                </p>
              </div>

              <div className="space-y-3">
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
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-amber-50/60 rounded-lg border border-amber-200 text-sm"
                    >
                      <div>
                        <span className="font-semibold text-gray-800">{colDemo}:</span>{' '}
                        <span className="text-amber-900">&quot;{catRara}&quot;</span>{' '}
                        <span className="text-xs text-gray-500">
                          ({todasContagens[catRara]} resp.)
                        </span>
                      </div>
                      <select
                        value={fusoesDemograficas[colDemo]?.[catRara] || ''}
                        onChange={(e) =>
                          definirFusaoCategoria(colDemo, catRara, e.target.value)
                        }
                        className="p-2 border border-gray-300 rounded-lg text-xs bg-white sm:w-64"
                      >
                        <option value="">Manter separada (não formará folha isolada)</option>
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
            </div>
          )}

          {/* Controle opcional de número de clusters e disparo da Fase 2 */}
          <div className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-4 text-xs text-gray-600">
              <div>
                <label htmlFor="k-nivel-override" className="font-semibold mr-2">
                  Nº Clusters Nível (PAM):
                </label>
                <select
                  id="k-nivel-override"
                  value={kForcadoNivel}
                  onChange={(e) => setKForcadoNivel(e.target.value)}
                  className="p-1.5 border border-gray-300 rounded-lg bg-white"
                >
                  <option value="">Automático (Silhueta + Gap + LGPD)</option>
                  {[2, 3, 4, 5, 6].map((k) => (
                    <option key={k} value={String(k)}>
                      Fixar k = {k}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="k-formato-override" className="font-semibold mr-2">
                  Nº Clusters Formato:
                </label>
                <select
                  id="k-formato-override"
                  value={kForcadoFormato}
                  onChange={(e) => setKForcadoFormato(e.target.value)}
                  className="p-1.5 border border-gray-300 rounded-lg bg-white"
                >
                  <option value="">Automático</option>
                  {[2, 3, 4, 5, 6].map((k) => (
                    <option key={k} value={String(k)}>
                      Fixar k = {k}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
              <button
                type="button"
                onClick={() => setFase('preparacao')}
                className="px-4 py-2.5 bg-gray-100 text-gray-700 font-medium rounded-lg hover:bg-gray-200 text-sm"
              >
                Voltar
              </button>
              <button
                type="button"
                onClick={() => iniciarFase2Agrupamentos(false)}
                className="px-6 py-2.5 bg-sky-800 text-white font-bold rounded-lg hover:bg-sky-900 transition-colors inline-flex items-center gap-2 shadow-md focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                <Play size={18} aria-hidden="true" />
                <span>Passo 2: Identificar e Homologar Grupos</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          FASE: CONCLUÍDO (SÍNTESE EXECUTIVA E NAVEGAÇÃO PARA RESULTADOS)
      ===================================================================== */}
      {fase === 'concluido' && resFinal && (
        <div className="bg-white p-8 rounded-xl border border-gray-200 shadow-sm space-y-6 text-center">
          <div className="w-16 h-16 bg-sky-100 text-sky-800 rounded-full flex items-center justify-center mx-auto">
            <CheckCircle2 size={40} aria-hidden="true" />
          </div>

          <div>
            <h2 className="text-2xl font-bold text-gray-800">
              Análise Estatística e Triangulação Concluídas
            </h2>
            <p className="text-sm text-gray-600 mt-1">
              Escala {resFinal.meta?.escala?.min} a {resFinal.meta?.escala?.max} •{' '}
              {resFinal.meta?.n_valido_analise} respondentes analisados sem imputação artificial
            </p>
          </div>

          {/* Cartões de síntese rápida da execução */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-left max-w-4xl mx-auto">
            <div className="p-4 bg-sky-50 border border-sky-200 rounded-xl">
              <p className="text-xs font-semibold text-sky-900 uppercase">
                Climas Homologados (5 Travas)
              </p>
              <p className="text-2xl font-bold text-sky-900 mt-1">
                {resFinal.triangulacao_homologacao?.total_climas_homologados ?? 0}
              </p>
              <p className="text-xs text-sky-800 mt-0.5">
                ARI entre vias: {resFinal.triangulacao_homologacao?.ari_arvore_vs_clusters_nivel}
              </p>
            </div>

            <div className="p-4 bg-gray-50 border border-gray-200 rounded-xl">
              <p className="text-xs font-semibold text-gray-600 uppercase">
                Via 4A (Árvore Condicional)
              </p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                {(resFinal.via_supervisionada_4a?.folhas_grupos || []).length} folha(s)
              </p>
              <p className="text-xs text-gray-500 mt-0.5">
                Mínimo LGPD ≥ {resFinal.meta?.opcoes_calculo?.n_min_lgpd || 10}
              </p>
            </div>

            <div className="p-4 bg-gray-50 border border-gray-200 rounded-xl">
              <p className="text-xs font-semibold text-gray-600 uppercase">
                Via 4B (PAM Gower Nível)
              </p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                k = {resFinal.via_nao_supervisionada_4b?.nivel?.k_otimo}
              </p>
              <p className="text-xs text-gray-500 mt-0.5">
                Silhueta: {resFinal.via_nao_supervisionada_4b?.nivel?.silhueta_media}
              </p>
            </div>

            <div className="p-4 bg-gray-50 border border-gray-200 rounded-xl">
              <p className="text-xs font-semibold text-gray-600 uppercase">
                Tendência Espacial (Hopkins)
              </p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                {resFinal.clima_geral?.indice_global?.hopkins_tendencia_cluster}
              </p>
              <p className="text-xs text-gray-500 mt-0.5">
                Mediana global: {resFinal.clima_geral?.indice_global?.mediana}
              </p>
            </div>
          </div>

          {/* Barra de ações finais */}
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
              <span>Ajustar Parâmetros / Reprocessar</span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/resultados')}
              className="flex items-center gap-2 px-6 py-2.5 bg-sky-800 text-white font-bold rounded-lg hover:bg-sky-900 transition-colors shadow-md focus:outline-none focus:ring-2 focus:ring-sky-400"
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