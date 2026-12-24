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
  RotateCcw,
  Coffee,
  Settings2,
} from 'lucide-react';

const PARAMETROS_METODOLOGICOS_PADRAO = {
  corte_na_item: 0.20,
  min_itens_dim: 0.50,
  corte_na_resp: 0.50, // Exclui quem tem mais de 50% de NA (qualquer tipo)
  n_min_lgpd: 10,
  corte_delta_cliff: 0.33, // Limiar de diferença moderada (|delta de Cliff|)
  k_max: 5,
  n_perm: 1999,
};

const ALFA_MINIMO = 0.7;

const normalizarNome = (texto) =>
  String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

/**
 * Atalhos de escolha de fatores. Cada um devolve os fatores que ficam FORA da rodada;
 * só aparece na tela quando há algum fator correspondente na base.
 */
const ATALHOS_FATORES = [
  {
    id: 'sem-carreira-politica',
    rotulo: 'Sem Carreira e Política de Gestão de Pessoas',
    motivo: 'Rodada sem os fatores Carreira e Política de Gestão de Pessoas.',
    retirar: (fatores) =>
      fatores.filter(({ nome }) =>
        ['carreira', 'politica de gestao'].some((p) => normalizarNome(nome).startsWith(p))
      ),
  },
  {
    id: 'alfa-minimo',
    rotulo: 'Sem fatores com alfa abaixo de 0,70',
    motivo: 'Rodada sem os fatores com alfa de Cronbach abaixo de 0,70.',
    retirar: (fatores) =>
      fatores.filter(({ alfa }) => alfa !== null && alfa !== undefined && alfa < ALFA_MINIMO),
  },
  {
    id: 'fatores-comuns',
    rotulo: 'Só os fatores comuns (sem Ambiente e Condições de Trabalho)',
    motivo:
      'Rodada só com os fatores comuns às edições (sem Ambiente e Condições de Trabalho).',
    retirar: (fatores) =>
      fatores.filter(({ nome }) => normalizarNome(nome).startsWith('ambiente e condicoes')),
  },
];

const parseInteiroSeguro = (valor, padrao) => {
  if (valor === '' || valor === null || valor === undefined) return padrao;
  const num = Number(valor);
  return Number.isFinite(num) ? Math.trunc(num) : padrao;
};

/**
 * Controle segmentado padronizado para todas as escolhas metodológicas
 * tanto na Preparação quanto na Pausa Diagnóstica.
 */
/**
 * Estimativa de tempo exibida durante o processamento, conforme o tamanho da base.
 * Referência aproximada: no navegador, o motor é mais lento que em um computador servidor.
 */
function estimarTempoProcessamento(n) {
  if (!Number.isFinite(n) || n <= 0) {
    return { texto: 'O processamento pode levar alguns segundos ou minutos.', grande: false };
  }
  if (n <= 500) {
    return { texto: 'Costuma levar alguns segundos.', grande: false };
  }
  if (n <= 1500) {
    return { texto: 'Pode levar de alguns segundos a cerca de um minuto.', grande: false };
  }
  if (n <= 3000) {
    return { texto: 'Pode levar alguns minutos.', grande: false };
  }
  return {
    texto:
      'Base grande: pode levar vários minutos e exigir muita memória do computador. ' +
      'Feche outras abas e programas pesados. Se a página parecer travada, aguarde: ' +
      'o cálculo continua em segundo plano.',
    grande: true,
  };
}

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
  const [nBaseProcessamento, setNBaseProcessamento] = useState(null);
  const [motorAquecido, setMotorAquecido] = useState(false);

  // Escolhas metodológicas enxutas (worker 4.2)
  const [metodoMedia, setMetodoMedia] = useState('respondente');
  const [metodoPercentual, setMetodoPercentual] = useState('pomp');
  const [mostrarAvancado, setMostrarAvancado] = useState(false);
  const [parametros, setParametros] = useState(PARAMETROS_METODOLOGICOS_PADRAO);

  // Estados da Pausa Diagnóstica (Fase 1 -> Fase 2)
  const [diagnostico, setDiagnostico] = useState(null);
  const [itensExcluidos, setItensExcluidos] = useState([]);
  const [itensInvertidosExtras, setItensInvertidosExtras] = useState([]);
  const [fusoesDemograficas, setFusoesDemograficas] = useState({});
  // Fatores retirados desta rodada (vazio = todos os fatores entram)
  const [fatoresRetirados, setFatoresRetirados] = useState([]);
  const [motivoFatores, setMotivoFatores] = useState('');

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
      setParametros((prev) => ({
        ...prev,
        corte_na_item: opSalvas.corte_na_item ?? prev.corte_na_item,
        min_itens_dim: opSalvas.min_itens_dim ?? prev.min_itens_dim,
        corte_na_resp: opSalvas.corte_na_resp ?? prev.corte_na_resp,
        n_min_lgpd: opSalvas.n_min_lgpd ?? prev.n_min_lgpd,
        corte_delta_cliff: opSalvas.corte_delta_cliff ?? prev.corte_delta_cliff,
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
    setFatoresRetirados([]);
    setMotivoFatores('');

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
    setNBaseProcessamento(dadosLimpos.length);

    const worker = obterOuCriarWorker();

    worker.onmessage = (event) => {
      const { type, mensagem, progresso: novoProgresso, payload } = event.data;

      if (type === 'STATUS') {
        setMensagemProgresso(mensagem);
        // A barra nunca retrocede durante um mesmo processamento
        setProgresso((anterior) =>
          Number.isFinite(Number(novoProgresso))
            ? Math.max(anterior, Number(novoProgresso))
            : anterior
        );
      } else if (type === 'DIAGNOSTICO_CONCLUIDO') {
        setMotorAquecido(true);
        sessaoPythonAtivaRef.current = true;
        setProgresso(100);
        setDiagnostico(payload);

        setItensExcluidos([]);
        setItensInvertidosExtras([]);
        setFusoesDemograficas({});
        setFatoresRetirados([]);
        setMotivoFatores('');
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

  // FASE 2: Kruskal-Wallis, Árvore de Decisão, PAM/Gower e Painel de Ressalvas
  const iniciarFase2Agrupamentos = (modoDireto = false) => {
    setFeedback(null);
    setEtapaEmExecucao('fase2');
    setFase('processando');
    setProgresso(modoDireto ? 10 : 40);
    setMensagemProgresso(
      modoDireto
        ? 'Executando diagnóstico e identificação de indícios de microclima...'
        : 'Identificando grupos demográficos, perfis de percepção e ressalvas...'
    );

    const { dadosLimpos, mapeamentoValido, escalaConfig: escalaOriginal } =
      extrairPayloadBase(datasetAtivo);
    setNBaseProcessamento(dadosLimpos.length);

    // A escala vem sempre da Categorização (obrigatória); não é ajustada na pausa.
    const escalaConfigFinal = escalaOriginal;

    const fatoresDaBase = Object.keys(diagnostico?.psicometria_dimensoes || {});
    const usaSelecao = !modoDireto && fatoresRetirados.length > 0;

    const opcoesConsolidadas = {
      metodoMedia,
      metodoPercentual,
      ...parametros,
      escalaConfig: escalaConfigFinal,
      itensExcluidos: modoDireto ? [] : itensExcluidos,
      itensInvertidosExtras: modoDireto ? [] : itensInvertidosExtras,
      fusoesDemograficas: modoDireto ? {} : fusoesDemograficas,
      // null = todos os fatores; a escolha fica registrada no relatório
      dimensoesSelecionadas: usaSelecao
        ? fatoresDaBase.filter((f) => !fatoresRetirados.includes(f))
        : null,
      motivoSelecaoDimensoes: usaSelecao ? motivoFatores.trim() || null : null,
      // Perfis de percepção são exploratórios: número de perfis sempre automático (silhueta)
      kForcadoNivel: null,
    };

    const worker = obterOuCriarWorker();

    worker.onmessage = async (event) => {
      const { type, mensagem, progresso: novoProgresso, payload } = event.data;

      if (type === 'STATUS') {
        setMensagemProgresso(mensagem);
        // A barra nunca retrocede durante um mesmo processamento
        setProgresso((anterior) =>
          Number.isFinite(Number(novoProgresso))
            ? Math.max(anterior, Number(novoProgresso))
            : anterior
        );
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

  const alternarFator = (fator) => {
    setFatoresRetirados((prev) =>
      prev.includes(fator) ? prev.filter((f) => f !== fator) : [...prev, fator]
    );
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

  // Contadores da Pausa diagnóstica (decisões no alto, informativos recolhidos)
  const qtdCategoriasRaras = Object.values(
    diagnostico?.alertas_revisao_humana?.categorias_demograficas_abaixo_fusao || {}
  ).reduce((acc, lista) => acc + (lista || []).length, 0);
  const qtdItensNaAlto = (diagnostico?.auditoria_ausencias?.itens_alerta_excesso_na || []).length;
  const qtdInvertidas = (diagnostico?.alertas_revisao_humana?.possiveis_itens_nao_invertidos || [])
    .length;
  const temDecisoes = qtdCategoriasRaras + qtdItensNaAlto + qtdInvertidas > 0;
  const qtdAlfaBaixo = Object.values(diagnostico?.psicometria_dimensoes || {}).filter(
    (ps) => ps?.alfa_cronbach !== null && ps?.alfa_cronbach !== undefined && ps.alfa_cronbach < 0.7
  ).length;
  const fatoresDisponiveis = Object.entries(diagnostico?.psicometria_dimensoes || {}).map(
    ([nome, ps]) => ({ nome, alfa: ps?.alfa_cronbach, nItens: ps?.n_itens })
  );
  const qtdFatoresUsados = fatoresDisponiveis.length - fatoresRetirados.length;
  const atalhosDisponiveis = ATALHOS_FATORES.map((atalho) => ({
    ...atalho,
    nomes: atalho.retirar(fatoresDisponiveis).map((f) => f.nome),
  })).filter((atalho) => atalho.nomes.length > 0 && atalho.nomes.length < fatoresDisponiveis.length);
  const mesmosRetirados = (nomes) =>
    nomes.length === fatoresRetirados.length && nomes.every((n) => fatoresRetirados.includes(n));

  const exclusoesSigilo = diagnostico?.exclusoes_sigilo || null;
  const categoriasExclusao = Object.values(diagnostico?.exclusoes_por_categoria || {}).flatMap(
    (cats) => Object.values(cats || {})
  );
  const qtdCategoriasExclusao = categoriasExclusao.length;
  const qtdCategoriasComExclusao = categoriasExclusao.filter(
    (c) => c.menos_de_minimo || (c.n_excluidos || 0) > 0
  ).length;
  const qtdTextosNa = Object.keys(
    diagnostico?.alertas_revisao_humana?.tokens_texto_nao_reconhecidos || {}
  ).length;
  const qtdColunasForaEscala = Object.keys(
    diagnostico?.alertas_revisao_humana?.numeros_fora_da_escala || {}
  ).length;
  const qtdAssocNa = (diagnostico?.auditoria_ausencias?.associacoes_significativas_na_demografia || [])
    .length;
  const classeResumoInfo =
    'px-5 py-3 cursor-pointer text-sm font-semibold text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-sky-400';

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
              Motor Estatístico 4.2 •{' '}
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
            3. Indícios e Ressalvas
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
            subtitulo="O consenso interno é medido diretamente em pontos da escala pelo Desvio Médio (AD_M ≤ número de opções da escala ÷ 6), acompanhado de painel de ressalvas."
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
                  <label
                    htmlFor="param-corte-na-resp"
                    className="block text-xs font-semibold text-gray-700 mb-1"
                  >
                    Teto de NA por Respondente
                  </label>
                  <input
                    id="param-corte-na-resp"
                    type="number"
                    step="0.05"
                    min={0.1}
                    max={0.9}
                    value={parametros.corte_na_resp}
                    aria-describedby="ajuda-corte-na-resp"
                    onChange={(e) =>
                      setParametros((p) => ({ ...p, corte_na_resp: Number(e.target.value) }))
                    }
                    className="w-full p-2 border border-gray-300 rounded-lg text-sm bg-white"
                  />
                  <p id="ajuda-corte-na-resp" className="text-[11px] text-gray-500 mt-1">
                    Exclui quem deixou mais que essa proporção de respostas como NA (branco, texto,
                    não se aplica, não sei ou fora da escala).
                  </p>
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

          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-sky-50 text-sky-800 border border-sky-200">
              <Coffee size={13} className="shrink-0" aria-hidden="true" />
              <span>Hora do café!</span>
            </span>
            {(() => {
              const estimativa = estimarTempoProcessamento(nBaseProcessamento);
              return (
                <p
                  role="note"
                  className={`max-w-xl mx-auto text-xs leading-relaxed ${
                    estimativa.grande
                      ? 'bg-amber-50 text-amber-900 border border-amber-300 rounded-lg px-3 py-2'
                      : 'text-gray-600'
                  }`}
                >
                  {Number.isFinite(nBaseProcessamento) && nBaseProcessamento > 0 && (
                    <strong>
                      Base com {nBaseProcessamento.toLocaleString('pt-BR')} respondentes.{' '}
                    </strong>
                  )}
                  {estimativa.texto} Mantenha esta aba aberta até o fim.
                </p>
              );
            })()}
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
                {diagnostico.meta_fase1?.n_excluidos_por_excesso_na ??
                  diagnostico.meta_fase1?.n_excluidos_por_branco_ou_erro ??
                  0}{' '}
                excluído(s) por mais de{' '}
                {Math.round((diagnostico.meta_fase1?.corte_na_resp ?? parametros.corte_na_resp) * 100)}%
                de NA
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
                {temDecisoes ? 'Há decisões abaixo' : 'Nenhuma decisão necessária'}
              </p>
            </div>
          </div>

          {/* =============== DECISÕES (aparecem só quando há algo a decidir) =============== */}
          {!temDecisoes && (
            <div
              role="status"
              className="p-4 bg-sky-50 border border-sky-200 rounded-xl text-sm text-sky-900 flex items-center gap-2"
            >
              <CheckCircle2 size={18} aria-hidden="true" />
              <span>Nenhuma decisão necessária. Você pode seguir para o Passo 2.</span>
            </div>
          )}

          {/* Decisão 1: Fusão de categorias demográficas com menos de 5 pessoas */}
          {qtdCategoriasRaras > 0 && (
            <CartaoSecao
              destaque
              titulo="Categorias Demográficas com Menos de 5 Pessoas"
              subtitulo="Categorias mantidas separadas com menos de 5 pessoas ficam fora dos testes de associação e da árvore de decisão. Agrupe-as a um perfil próximo para que essas pessoas contem nas comparações."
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
                        aria-label={`Destino da categoria ${catRara} da variável ${colDemo}`}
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

          {/* Decisão 2: Itens com NA acima do limite */}
          {qtdItensNaAlto > 0 && (
            <CartaoSecao
              titulo="Afirmativas com NA Alto"
              subtitulo="Por padrão todas as perguntas entram na dimensão (sem imputar notas). Retire apenas itens com NA muito alto, se desejar."
            >
              <div className="divide-y divide-gray-200/70">
                {diagnostico.auditoria_ausencias.itens_alerta_excesso_na.map((item) => {
                  const infoIt = diagnostico.auditoria_ausencias.itens?.[item] || {};
                  return (
                    <LinhaOpcaoSegmentada
                      compacto
                      key={item}
                      titulo={item}
                      descricao={`Dimensão: ${infoIt.dimensao} • ${((infoIt.taxa_na_total ?? 0) * 100).toFixed(1)}% de NA (branco, texto, não se aplica, não sei ou fora da escala)`}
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
            </CartaoSecao>
          )}

          {/* Decisão 3: Possíveis perguntas invertidas */}
          {qtdInvertidas > 0 && (
            <CartaoSecao
              titulo="Possíveis Perguntas Invertidas"
              subtitulo="Estas afirmativas apresentaram correlação de Spearman negativa com o restante da dimensão. Inverta apenas se a frase tiver sentido negativo."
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

          {/* Escolha dos fatores da rodada (testes, árvore, perfis e índice geral) */}
          {fatoresDisponiveis.length > 1 && (
            <CartaoSecao
              titulo={`Fatores desta Rodada (${qtdFatoresUsados} de ${fatoresDisponiveis.length})`}
              subtitulo="Vale para os testes, a árvore, os perfis de percepção e o índice geral. A escolha fica registrada em Resultados, no PDF e na planilha."
            >
              <div className="space-y-4">
                <div role="group" aria-label="Atalhos de escolha de fatores" className="flex flex-wrap gap-2">
                  {[{ id: 'todos', rotulo: 'Todos os fatores', motivo: '', nomes: [] }, ...atalhosDisponiveis].map(
                    (atalho) => {
                      const ativo = mesmosRetirados(atalho.nomes);
                      return (
                        <button
                          key={atalho.id}
                          type="button"
                          aria-pressed={ativo}
                          onClick={() => {
                            setFatoresRetirados(atalho.nomes);
                            setMotivoFatores(atalho.motivo);
                          }}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 ${
                            ativo
                              ? 'bg-sky-800 text-white border-sky-800'
                              : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                          }`}
                        >
                          {atalho.rotulo}
                        </button>
                      );
                    }
                  )}
                </div>

                <fieldset>
                  <legend className="text-xs font-semibold text-gray-700 mb-2">
                    Marque os fatores que entram na análise
                  </legend>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1">
                    {fatoresDisponiveis.map(({ nome, alfa }) => (
                      <label
                        key={nome}
                        className="flex items-start gap-2 py-1 text-sm text-gray-800 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={!fatoresRetirados.includes(nome)}
                          onChange={() => alternarFator(nome)}
                          className="mt-0.5 h-4 w-4 accent-sky-800 focus:ring-2 focus:ring-sky-400"
                        />
                        <span>
                          {nome}{' '}
                          <span className="text-xs text-gray-500">
                            (alfa {alfa ?? 'não calculado'}
                            {alfa !== null && alfa !== undefined && alfa < ALFA_MINIMO
                              ? ', abaixo de 0,70'
                              : ''}
                            )
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                {qtdFatoresUsados === 0 && (
                  <p role="alert" className="text-xs font-semibold text-gray-900">
                    Marque ao menos um fator para seguir ao Passo 2.
                  </p>
                )}

                {fatoresRetirados.length > 0 && (
                  <div>
                    <label
                      htmlFor="motivo-fatores"
                      className="block text-xs font-semibold text-gray-700 mb-1"
                    >
                      Motivo da escolha (opcional, aparece no relatório)
                    </label>
                    <input
                      id="motivo-fatores"
                      type="text"
                      value={motivoFatores}
                      onChange={(e) => setMotivoFatores(e.target.value)}
                      className="w-full p-2 border border-gray-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-sky-400 outline-none"
                    />
                    <p className="text-[11px] text-gray-500 mt-1">
                      A exclusão por excesso de NA continua calculada sobre o questionário inteiro,
                      para que as rodadas partam da mesma base.
                    </p>
                  </div>
                )}
              </div>
            </CartaoSecao>
          )}

          {/* =============== INFORMAÇÕES PARA CONSULTA (recolhidas) =============== */}
          <section
            aria-labelledby="titulo-info-consulta"
            className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden"
          >
            <h2
              id="titulo-info-consulta"
              className="px-5 py-3.5 bg-gray-50 border-b border-gray-200 text-sm font-bold text-gray-800"
            >
              Informações para Consulta
            </h2>
            <div className="divide-y divide-gray-200">
              <details className="group">
                <summary className={classeResumoInfo}>
                  Consistência interna das dimensões (alfa de Cronbach)
                  {qtdAlfaBaixo > 0 ? ` — ${qtdAlfaBaixo} abaixo de 0,70` : ''}
                </summary>
                <div className="px-5 pb-4">
                  <p className="text-xs text-gray-500 mb-2">
                    Alfa de Cronbach ≥ 0,70 indica boa consistência do bloco. Correlação de Spearman
                    negativa sugere pergunta invertida.
                  </p>
            <div className="overflow-x-auto">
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
                    const alfa = ps.alfa_cronbach;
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
                </div>
              </details>

              {exclusoesSigilo?.n_excluidos_total > 0 && exclusoesSigilo.motivo && (
                <p role="note" className="px-5 py-3 text-xs text-gray-600">
                  <strong>Respondentes excluídos por categoria.</strong> {exclusoesSigilo.motivo}
                  {!exclusoesSigilo.tabela_oculta && exclusoesSigilo.variaveis_ocultas?.length > 0
                    ? ` Variáveis: ${exclusoesSigilo.variaveis_ocultas.join(', ')}.`
                    : ''}
                </p>
              )}

              {qtdCategoriasExclusao > 0 && (
                <details className="group">
                  <summary className={classeResumoInfo}>
                    Respondentes excluídos por categoria ({qtdCategoriasExclusao} categoria(s)
                    {qtdCategoriasComExclusao > 0 ? `, ${qtdCategoriasComExclusao} com exclusões` : ''})
                  </summary>
                  <div className="px-5 pb-4 overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <caption className="text-left text-xs font-semibold text-gray-800 pb-2">
                        Respondentes excluídos por categoria (só aparecem variáveis em que nenhuma
                        quantidade precisa ser ocultada por sigilo)
                      </caption>
                      <thead className="bg-gray-50 text-gray-600 uppercase border-y border-gray-200">
                        <tr>
                          <th scope="col" className="px-3 py-2">Variável</th>
                          <th scope="col" className="px-3 py-2">Categoria</th>
                          <th scope="col" className="px-3 py-2 text-right">Total</th>
                          <th scope="col" className="px-3 py-2 text-right">Excluídos</th>
                          <th scope="col" className="px-3 py-2 text-right">% excluídos</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(diagnostico.exclusoes_por_categoria).flatMap(
                          ([variavel, cats]) =>
                            Object.entries(cats || {}).map(([cat, info]) => (
                              <tr key={`${variavel}-${cat}`} className="border-b border-gray-100">
                                <td className="px-3 py-1.5 text-gray-600">{variavel}</td>
                                <td className="px-3 py-1.5 font-medium text-gray-800">{cat}</td>
                                <td className="px-3 py-1.5 text-right">{info.n_total}</td>
                                <td className="px-3 py-1.5 text-right">
                                  {info.menos_de_minimo ? (
                                    <span className="text-gray-400 italic">menos de 10 (sigilo)</span>
                                  ) : (
                                    info.n_excluidos
                                  )}
                                </td>
                                <td className="px-3 py-1.5 text-right font-semibold text-sky-900">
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

              {qtdTextosNa > 0 && (
                <details className="group">
                  <summary className={classeResumoInfo}>
                    Textos tratados como NA ({qtdTextosNa})
                  </summary>
                  <div className="px-5 pb-4 text-xs text-gray-700 space-y-1">
                    <p className="text-gray-600">
                      Textos encontrados nas afirmativas e não associados na Categorização:
                    </p>
                    <ul className="list-disc pl-5 space-y-0.5">
                      {Object.entries(
                        diagnostico.alertas_revisao_humana.tokens_texto_nao_reconhecidos
                      ).map(([texto, qtd]) => (
                        <li key={texto}>
                          &quot;{texto}&quot;: {qtd} ocorrência(s)
                        </li>
                      ))}
                    </ul>
                    <p className="text-[11px] text-gray-500">
                      Se algum deles deveria valer como nota, associe-o na página Categorização e
                      processe novamente.
                    </p>
                  </div>
                </details>
              )}

              {qtdColunasForaEscala > 0 && (
                <details className="group">
                  <summary className={classeResumoInfo}>
                    Valores fora da escala tratados como NA ({qtdColunasForaEscala} afirmativa(s))
                  </summary>
                  <div className="px-5 pb-4 text-xs text-gray-700">
                    <ul className="list-disc pl-5 space-y-0.5">
                      {Object.entries(diagnostico.alertas_revisao_humana.numeros_fora_da_escala)
                        .map(([col, info]) => (
                          <li key={col}>
                            <strong>{col}</strong>: {info.quantidade}x — [{info.valores.join(', ')}]
                          </li>
                        ))}
                    </ul>
                  </div>
                </details>
              )}

              {qtdAssocNa > 0 && (
                <details className="group">
                  <summary className={classeResumoInfo}>
                    NA concentrado por grupo demográfico ({qtdAssocNa})
                  </summary>
                  <div className="px-5 pb-4 text-xs text-gray-600">
                    <p className="mb-1">
                      Indica afirmativas que não alcançam todos os grupos da mesma maneira.
                    </p>
                    <ul className="list-disc pl-5 space-y-1">
                      {diagnostico.auditoria_ausencias.associacoes_significativas_na_demografia
                        .map((assoc, i) => (
                          <li key={`${assoc.item}-${assoc.variavel_demo}-${i}`}>
                            <strong>{assoc.variavel_demo}</strong> em <em>&quot;{assoc.item}&quot;</em>{' '}
                            (p ajustado = {assoc.p_bh ?? assoc.p_value}, V de Cramér = {assoc.v_cramer}
                            {assoc.aviso_esperados_baixos ? '; leitura cautelosa' : ''})
                          </li>
                        ))}
                    </ul>
                  </div>
                </details>
              )}
            </div>
          </section>

          {/* =============== RODAPÉ =============== */}
          <div className="bg-white border border-gray-200 rounded-xl shadow-sm p-5 space-y-4">
            <p className="text-xs text-gray-600" role="note">
              No Passo 2, os perfis de percepção são escolhidos automaticamente pela silhueta (até{' '}
              {parametros.k_max} perfis). Eles são exploratórios: descrevem a base e nunca são
              tratados como indício de microclima.
            </p>
            <div className="flex flex-wrap items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setFase('preparacao')}
                className="px-4 py-2.5 bg-gray-100 text-gray-700 font-semibold rounded-lg hover:bg-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                Voltar às Opções
              </button>
              <button
                type="button"
                onClick={() => iniciarFase2Agrupamentos(false)}
                disabled={fatoresDisponiveis.length > 0 && qtdFatoresUsados === 0}
                className="px-6 py-2.5 bg-sky-800 text-white font-bold rounded-lg hover:bg-sky-900 disabled:opacity-60 disabled:cursor-not-allowed transition-colors inline-flex items-center gap-2 shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                <Play size={18} aria-hidden="true" />
                <span>Passo 2: Identificar Indícios de Microclima</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          FASE: CONCLUÍDO (RESUMO ALINHADO AO MOTOR 4.2)
      ===================================================================== */}
      {fase === 'concluido' && resFinal && (
        <div className="bg-white p-8 rounded-xl border border-gray-200 shadow-sm space-y-6 text-center">
          <div className="w-16 h-16 bg-sky-100 text-sky-800 rounded-full flex items-center justify-center mx-auto">
            <CheckCircle2 size={40} aria-hidden="true" />
          </div>

          <div>
            <h2 className="text-2xl font-bold text-gray-800">
              Identificação de Indícios Concluída
            </h2>
            <p className="text-sm text-gray-600 mt-1">
              Escala {resFinal.meta?.escala?.min} a {resFinal.meta?.escala?.max} •{' '}
              {resFinal.meta?.n_valido_analise} respondentes analisados na escala original
            </p>
            {resFinal.meta?.selecao_fatores && !resFinal.meta.selecao_fatores.todos_os_fatores && (
              <p className="text-xs text-gray-600 mt-1">
                Rodada com {resFinal.meta.selecao_fatores.n_usados} de{' '}
                {resFinal.meta.selecao_fatores.n_disponiveis} fatores. Fora da rodada:{' '}
                {resFinal.meta.selecao_fatores.nao_usados.map((f) => f.fator).join(', ')}.
              </p>
            )}
            {resFinal.meta?.aviso_base_grande && (
              <p
                role="note"
                className="max-w-xl mx-auto mt-2 text-xs text-amber-900 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2"
              >
                {resFinal.meta.aviso_base_grande}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-left max-w-4xl mx-auto">
            <div className="p-4 bg-sky-50 border border-sky-200 rounded-xl">
              <p className="text-xs font-semibold text-sky-900 uppercase">
                Indícios de Microclima
              </p>
              <p className="text-2xl font-bold text-sky-900 mt-1">
                {resFinal.triangulacao_homologacao?.total_climas_homologados ?? 0}
              </p>
              <p className="text-xs text-sky-800 mt-0.5">
                Indício forte ou moderado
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
                Perfis de Percepção (Exploratório)
              </p>
              <p className="text-2xl font-bold text-gray-800 mt-1">
                k = {resFinal.via_nao_supervisionada_4b?.nivel?.k_otimo} perfis
              </p>
              <p className="text-xs text-gray-500 mt-0.5">
                Silhueta média: {resFinal.via_nao_supervisionada_4b?.nivel?.silhueta_media}
                {resFinal.via_nao_supervisionada_4b?.nivel?.silhueta_classificacao &&
                  ` (${resFinal.via_nao_supervisionada_4b.nivel.silhueta_classificacao.rotulo})`}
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
