import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import {
  ArrowLeft,
  Save,
  Settings2,
  X,
  AlertCircle,
  Plus,
  Trash2,
  Tags,
  CheckCircle,
  Sliders,
  RotateCcw,
} from 'lucide-react';

const DIMENSOES_PADRAO = [
  "Comunicação",
  "Estilo de chefia",
  "Relacionamento Interpessoal",
  "Desempenho e Qualidade",
  "Ambiente e Condições de Trabalho",
  "Imagem do Tribunal",
  "Sentido de Realização",
  "Política de Gestão de Pessoas e Benefícios",
  "Carreira",
  "Qualidade de Vida e Saúde",
];

// Escala do questionário: o worker exige a lista completa de opções (inteiros consecutivos).
// Só número puro dentro da lista vale como nota; texto, branco e número fora da escala viram NA.
const ESCALA_UI_PADRAO = {
  min: 1,
  max: 6,
  corteFavoravel: 4,
};

const LIMITE_OPCOES_ESCALA = 20;

// Gera a lista de opções (inteiros consecutivos de min a max)
const gerarOpcoesEscala = (min, max) => {
  if (min === '' || max === '' || min === null || max === null) return [];
  const minNum = Number(min);
  const maxNum = Number(max);
  if (!Number.isInteger(minNum) || !Number.isInteger(maxNum) || maxNum <= minNum) return [];
  if (maxNum - minNum + 1 > LIMITE_OPCOES_ESCALA) return [];
  const lista = [];
  for (let n = minNum; n <= maxNum; n += 1) lista.push(n);
  return lista;
};

// Converte para número; devolve null para vazio, nulo ou não numérico
const numeroOuNulo = (valor) => {
  if (valor === null || valor === undefined || valor === '') return null;
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
};

// Mesma regra do worker para número puro (aceita vírgula ou ponto decimal)
const REGEX_NUMERO_PURO = /^[+-]?\d+(?:[.,]\d+)?$/;

export default function Categorizacao() {
  const { t } = useTranslation();
  const datasets = useLiveQuery(() => db.datasets.toArray());

  const [datasetAtivo, setDatasetAtivo] = useState(null);
  const [mapeamento, setMapeamento] = useState({});
  const [colunas, setColunas] = useState([]);
  const [escalaUI, setEscalaUI] = useState(ESCALA_UI_PADRAO);
  const [feedback, setFeedback] = useState(null);

  // Estados do Modal de Agrupamento Demográfico
  const [modalAberto, setModalAberto] = useState(false);
  const [colunaEmEdicao, setColunaEmEdicao] = useState(null);
  const [valoresUnicosDemo, setValoresUnicosDemo] = useState([]);

  // Estados do Modal de Dimensões
  const [modalDimensoesAberto, setModalDimensoesAberto] = useState(false);
  const [novaDimensao, setNovaDimensao] = useState('');

  // Estado do Modal de Configuração de Escala
  const [modalEscalaAberto, setModalEscalaAberto] = useState(false);

  // Carrega dimensões globais salvas ou lista padrão
  const [dimensoes, setDimensoes] = useState(() => {
    const salvas = localStorage.getItem('climalens_dimensoes_v2');
    return salvas ? JSON.parse(salvas) : DIMENSOES_PADRAO;
  });

  // Persistência leve da lista global de dimensões para novos datasets
  useEffect(() => {
    localStorage.setItem('climalens_dimensoes_v2', JSON.stringify(dimensoes));
  }, [dimensoes]);

  // Fecha modais ao pressionar Escape
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        if (modalAberto) setModalAberto(false);
        else if (modalDimensoesAberto) setModalDimensoesAberto(false);
        else if (modalEscalaAberto) setModalEscalaAberto(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [modalAberto, modalDimensoesAberto, modalEscalaAberto]);

  // Linhas ativas pós-limpeza (para contagens fiéis à amostra real)
  const dadosAtivos = useMemo(() => {
    if (!datasetAtivo || !Array.isArray(datasetAtivo.dados)) return [];
    const linhasAtivas = datasetAtivo.estadoLimpeza?.linhasAtivas;
    if (!linhasAtivas) return datasetAtivo.dados;
    return datasetAtivo.dados.filter((_, idx) => linhasAtivas[idx] !== false);
  }, [datasetAtivo]);

  // Carrega dados do dataset selecionado
  useEffect(() => {
    if (datasetAtivo && datasetAtivo.dados.length > 0) {
      const todasColunas = Object.keys(datasetAtivo.dados[0]);
      const estadoColunas = datasetAtivo.estadoLimpeza?.colunasAtivas || {};
      const colunasValidas = todasColunas.filter((coluna) => estadoColunas[coluna] !== false);
      setColunas(colunasValidas);

      // 1. Carrega mapeamento salvo
      const mapaSalvo =
        datasetAtivo.estadoCategorizacao?.mapeamento || datasetAtivo.mapeamento || {};
      setMapeamento(mapaSalvo);

      // 2. Recuperação automática (self-healing) das dimensões em uso
      const dimensoesSalvas = datasetAtivo.estadoCategorizacao?.dimensoes || [];
      const dimensoesEmUso = Object.values(mapaSalvo)
        .filter((m) => m?.tipo === 'dim' && m?.valor)
        .map((m) => m.valor);

      const dimensoesUnificadas = [
        ...new Set([...DIMENSOES_PADRAO, ...dimensoesSalvas, ...dimensoesEmUso]),
      ];
      setDimensoes(dimensoesUnificadas);

      // 3. Carrega configuração de escala salva (se existir)
      // Configurações antigas (modo automático / mapa textual) são descartadas:
      // aproveita só min, max e corte favorável, se existirem.
      const escalaSalva = datasetAtivo.estadoCategorizacao?.escalaUI;
      if (escalaSalva) {
        setEscalaUI({
          min: numeroOuNulo(escalaSalva.min) ?? ESCALA_UI_PADRAO.min,
          max: numeroOuNulo(escalaSalva.max) ?? ESCALA_UI_PADRAO.max,
          // null = padrão do motor (acima do ponto médio)
          corteFavoravel:
            'corteFavoravel' in escalaSalva
              ? numeroOuNulo(escalaSalva.corteFavoravel)
              : ESCALA_UI_PADRAO.corteFavoravel,
        });
      } else {
        setEscalaUI(ESCALA_UI_PADRAO);
      }
    }
  }, [datasetAtivo]);

  // Lista de opções da escala informada (enviada ao worker em escalaConfig.opcoes)
  const opcoesEscala = useMemo(
    () => gerarOpcoesEscala(escalaUI.min, escalaUI.max),
    [escalaUI.min, escalaUI.max]
  );
  const escalaValida = opcoesEscala.length >= 2;
  const corteFavoravelValido =
    escalaValida &&
    numeroOuNulo(escalaUI.corteFavoravel) !== null &&
    opcoesEscala.includes(numeroOuNulo(escalaUI.corteFavoravel));

  // Prévia (somente leitura) do que o worker vai tratar como NA nas colunas de dimensão:
  // textos (inclusive números com rótulo) e números fora da escala informada.
  const previaRespostasNA = useMemo(() => {
    const vazio = { textos: [], foraDaEscala: [] };
    if (!dadosAtivos.length) return vazio;
    const colsDim = Object.entries(mapeamento)
      .filter(([, info]) => info?.tipo === 'dim' && info?.valor)
      .map(([col]) => col);

    if (!colsDim.length) return vazio;

    const conjuntoOpcoes = new Set(opcoesEscala);
    const contagemTextos = new Map();
    const contagemFora = new Map();
    dadosAtivos.forEach((linha) => {
      colsDim.forEach((col) => {
        const val = linha[col];
        if (val === null || val === undefined || typeof val === 'boolean') return;
        const txt = String(val).trim();
        if (!txt) return;
        if (typeof val === 'number' || REGEX_NUMERO_PURO.test(txt)) {
          const num = typeof val === 'number' ? val : Number(txt.replace(',', '.'));
          if (Number.isNaN(num)) return;
          if (!conjuntoOpcoes.has(num)) {
            contagemFora.set(txt, (contagemFora.get(txt) || 0) + 1);
          }
          return;
        }
        contagemTextos.set(txt, (contagemTextos.get(txt) || 0) + 1);
      });
    });

    const ordenar = (mapa) =>
      Array.from(mapa.entries())
        .map(([texto, frequencia]) => ({ texto, frequencia }))
        .sort((a, b) => b.frequencia - a.frequencia || a.texto.localeCompare(b.texto));

    return { textos: ordenar(contagemTextos), foraDaEscala: ordenar(contagemFora) };
  }, [dadosAtivos, mapeamento, opcoesEscala]);

  // Resumo de contagens pós-agrupamento para a variável demográfica aberta no modal
  const resumoCategoriasAgrupadas = useMemo(() => {
    if (!colunaEmEdicao || !valoresUnicosDemo.length) return [];
    const regras = mapeamento[colunaEmEdicao]?.agrupamentos || {};
    const acumulador = new Map();

    valoresUnicosDemo.forEach(({ valor, contagem }) => {
      const destino = regras[valor]?.trim() ? regras[valor].trim() : valor;
      acumulador.set(destino, (acumulador.get(destino) || 0) + contagem);
    });

    return Array.from(acumulador.entries())
      .map(([categoria, total]) => ({ categoria, total }))
      .sort((a, b) => a.total - b.total);
  }, [colunaEmEdicao, valoresUnicosDemo, mapeamento]);

  // Resumo rápido do mapeamento atual
  const estatisticasMapeamento = useMemo(() => {
    let nDemo = 0;
    let nDim = 0;
    let nInvertidas = 0;
    const dimsUsadas = new Set();

    colunas.forEach((col) => {
      const info = mapeamento[col];
      if (info?.tipo === 'demo') nDemo += 1;
      else if (info?.tipo === 'dim' && info?.valor) {
        nDim += 1;
        dimsUsadas.add(info.valor);
        if (info.invertida) nInvertidas += 1;
      }
    });

    return {
      nDemo,
      nDim,
      nInvertidas,
      nDimensoesAtivas: dimsUsadas.size,
      nIgnoradas: Math.max(0, colunas.length - nDemo - nDim),
    };
  }, [colunas, mapeamento]);

  const handleMapeamento = (coluna, tipo, valor = null) => {
    setMapeamento((prev) => {
      if (!tipo) {
        const copia = { ...prev };
        delete copia[coluna];
        return copia;
      }
      return {
        ...prev,
        [coluna]: {
          tipo,
          valor,
          invertida: tipo === 'dim' ? Boolean(prev[coluna]?.invertida) : false,
          agrupamentos: tipo === 'demo' ? prev[coluna]?.agrupamentos || {} : {},
        },
      };
    });
  };

  const alternarInversaoItem = (coluna) => {
    setMapeamento((prev) => {
      const atual = prev[coluna];
      if (!atual || atual.tipo !== 'dim') return prev;
      return {
        ...prev,
        [coluna]: {
          ...atual,
          invertida: !atual.invertida,
        },
      };
    });
  };

  // Monta o objeto escalaConfig no contrato do pyodideWorker.js (v3):
  // { opcoes: [1, 2, ..., n], corte_favoravel }
  const construirEscalaConfigWorker = (uiState) => {
    const opcoes = gerarOpcoesEscala(uiState.min, uiState.max);
    const corteNum = numeroOuNulo(uiState.corteFavoravel);
    return {
      opcoes,
      corte_favoravel: corteNum !== null && opcoes.includes(corteNum) ? corteNum : null,
    };
  };

  const salvarMapeamento = async () => {
    if (!datasetAtivo) return;

    if (!escalaValida) {
      setFeedback({
        type: 'error',
        message:
          'Informe a escala do questionário (menor e maior opção, inteiros, com no máximo 20 opções) antes de salvar.',
      });
      setModalEscalaAberto(true);
      return;
    }

    // Filtra apenas entradas válidas ('demo' ou 'dim')
    const mapeamentoLimpo = {};
    Object.entries(mapeamento).forEach(([col, info]) => {
      if (colunas.includes(col) && (info?.tipo === 'demo' || (info?.tipo === 'dim' && info?.valor))) {
        mapeamentoLimpo[col] = info;
      }
    });

    const escalaConfig = construirEscalaConfigWorker(escalaUI);
    const escalaUISalva = {
      min: opcoesEscala[0],
      max: opcoesEscala[opcoesEscala.length - 1],
      corteFavoravel: escalaConfig.corte_favoravel,
    };

    await db.datasets.update(datasetAtivo.id, {
      mapeamento: mapeamentoLimpo,
      escalaConfig,
      estadoCategorizacao: {
        mapeamento: mapeamentoLimpo,
        dimensoes,
        escalaUI: escalaUISalva,
        escalaConfig,
      },
    });

    setMapeamento(mapeamentoLimpo);
    setFeedback({
      type: 'success',
      message: t('categorizationPage.saveSuccessAlert', {
        defaultValue: 'Categorização e configurações de escala salvas com sucesso.',
      }),
    });
  };

  // --- Funções do Modal de Agrupamento Demográfico ---
  const abrirModalAgrupamento = (coluna) => {
    const mapaContagem = new Map();
    let vazios = 0;

    dadosAtivos.forEach((item) => {
      const bruto = item[coluna];
      const str = bruto === null || bruto === undefined ? '' : String(bruto).trim();
      if (!str) {
        vazios += 1;
      } else {
        mapaContagem.set(str, (mapaContagem.get(str) || 0) + 1);
      }
    });

    const listaOrdenada = Array.from(mapaContagem.entries())
      .map(([valor, contagem]) => ({ valor, contagem }))
      .sort((a, b) => a.valor.localeCompare(b.valor));

    if (vazios > 0) {
      listaOrdenada.push({
        valor: 'Prefiro não informar / Em branco',
        contagem: vazios,
        somenteLeitura: true,
      });
    }

    setValoresUnicosDemo(listaOrdenada);
    setColunaEmEdicao(coluna);
    setModalAberto(true);
  };

  const atualizarAgrupamento = (valorOriginal, novoValor) => {
    setMapeamento((prev) => {
      const mapeamentoAtual = { ...prev };
      if (!mapeamentoAtual[colunaEmEdicao]) return prev;
      const agrupamentosAtuais = { ...(mapeamentoAtual[colunaEmEdicao].agrupamentos || {}) };

      if (novoValor === '') delete agrupamentosAtuais[valorOriginal];
      else agrupamentosAtuais[valorOriginal] = novoValor;

      mapeamentoAtual[colunaEmEdicao] = {
        ...mapeamentoAtual[colunaEmEdicao],
        agrupamentos: agrupamentosAtuais,
      };
      return mapeamentoAtual;
    });
  };

  // --- Funções do Modal de Dimensões ---
  const adicionarDimensao = () => {
    const nome = novaDimensao.trim();
    if (nome && !dimensoes.includes(nome)) {
      setDimensoes([...dimensoes, nome]);
      setNovaDimensao('');
    }
  };

  const removerDimensao = (dimParaRemover) => {
    if (
      window.confirm(
        t('categorizationPage.confirmDeleteDimension', {
          name: dimParaRemover,
          defaultValue: `Deseja remover a dimensão "${dimParaRemover}"?`,
        })
      )
    ) {
      setDimensoes(dimensoes.filter((d) => d !== dimParaRemover));
      setMapeamento((prev) => {
        const novoMap = { ...prev };
        Object.keys(novoMap).forEach((col) => {
          if (novoMap[col]?.tipo === 'dim' && novoMap[col]?.valor === dimParaRemover) {
            delete novoMap[col];
          }
        });
        return novoMap;
      });
    }
  };

  // VISÃO 1: Seleção de Repositório
  if (!datasetAtivo) {
    return (
      <div className="space-y-8">
        <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
          <Tags className="text-sky-800" aria-hidden="true" />
          <span>{t('categorizationPage.pageTitle', { defaultValue: 'Categorização' })}</span>
        </h1>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4" aria-live="polite">
          {datasets?.map((dataset) => {
            const mapaSalvo =
              dataset.estadoCategorizacao?.mapeamento || dataset.mapeamento || {};
            const colunasAssociadas = Object.values(mapaSalvo).filter(
              (m) => m?.tipo === 'demo' || (m?.tipo === 'dim' && m?.valor)
            ).length;
            const jaCategorizado = colunasAssociadas > 0;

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
                    {t('categorizationPage.cardSubtitle', {
                      defaultValue: 'Associe variáveis demográficas, dimensões e escala.',
                    })}
                  </p>
                </div>

                <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between gap-2">
                  {jaCategorizado ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-sky-100 text-sky-800 border border-sky-400">
                      <CheckCircle size={13} className="shrink-0 text-sky-800" aria-hidden="true" />
                      <span>
                        {t('categorizationPage.associatedBadge', {
                          count: colunasAssociadas,
                          defaultValue: `${colunasAssociadas} colunas mapeadas`,
                        })}
                      </span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-700 border border-gray-200">
                      <AlertCircle size={13} className="shrink-0 text-gray-600" aria-hidden="true" />
                      <span>
                        {t('categorizationPage.pendingBadge', { defaultValue: 'Pendente' })}
                      </span>
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setFeedback(null);
                      setDatasetAtivo(dataset);
                    }}
                    aria-label={t('categorizationPage.associateTitle', {
                      name: dataset.nome,
                      defaultValue: `Categorizar ${dataset.nome}`,
                    })}
                    className="text-sm font-medium text-sky-800 hover:text-sky-950 focus:outline-none focus:ring-2 focus:ring-sky-400 rounded px-2 py-1"
                  >
                    {t('categorizationPage.associateTitle', {
                      name: dataset.nome,
                      defaultValue: 'Configurar',
                    })}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // VISÃO 2: Mapeamento de Colunas, Inversão, Agrupamentos e Escala
  return (
    <div className="space-y-6 pb-12 relative">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-gray-200 pb-4">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => {
              setFeedback(null);
              setDatasetAtivo(null);
            }}
            aria-label={t('cleanPage.backButton', { defaultValue: 'Voltar' })}
            className="p-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
          >
            <ArrowLeft size={20} aria-hidden="true" />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-gray-800">
              {t('categorizationPage.associateTitle', {
                name: datasetAtivo.nome,
                defaultValue: datasetAtivo.nome,
              })}
            </h1>
            <p className="text-xs text-gray-500 mt-0.5">
              {estatisticasMapeamento.nDemo} demográficas • {estatisticasMapeamento.nDim} afirmativas em{' '}
              {estatisticasMapeamento.nDimensoesAtivas} dimensões
              {estatisticasMapeamento.nInvertidas > 0
                ? ` (${estatisticasMapeamento.nInvertidas} invertidas)`
                : ''}{' '}
              • {estatisticasMapeamento.nIgnoradas} ignoradas
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setModalEscalaAberto(true)}
            className="flex items-center gap-2 px-4 py-2 bg-gray-100 text-gray-700 font-medium rounded-lg hover:bg-gray-200 transition-colors shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
          >
            <Sliders size={18} aria-hidden="true" />
            <span>
              {t('categorizationPage.scaleButton', {
                defaultValue: escalaValida
                  ? `Escala (${opcoesEscala[0]}–${opcoesEscala[opcoesEscala.length - 1]})`
                  : 'Escala (definir)',
              })}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setModalDimensoesAberto(true)}
            className="flex items-center gap-2 px-4 py-2 bg-gray-100 text-gray-700 font-medium rounded-lg hover:bg-gray-200 transition-colors shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
          >
            <Tags size={18} aria-hidden="true" />
            <span>
              {t('categorizationPage.dimensionsButton', { defaultValue: 'Dimensões' })}
            </span>
          </button>

          <button
            type="button"
            onClick={salvarMapeamento}
            className="flex items-center gap-2 px-6 py-2 bg-sky-800 text-white font-medium rounded-lg hover:bg-sky-900 transition-colors shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
          >
            <Save size={18} aria-hidden="true" />
            <span>
              {t('categorizationPage.saveMappingButton', { defaultValue: 'Salvar Categorização' })}
            </span>
          </button>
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

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <caption className="sr-only">
            {t('categorizationPage.associateTitle', {
              name: datasetAtivo.nome,
              defaultValue: `Mapeamento de ${datasetAtivo.nome}`,
            })}
          </caption>
          <thead>
            <tr className="bg-gray-50 border-b border-gray-200">
              <th scope="col" className="p-4 font-semibold text-gray-700">
                {t('categorizationPage.originalColumnHeader', {
                  defaultValue: 'Coluna da Planilha',
                })}
              </th>
              <th scope="col" className="p-4 font-semibold text-gray-700 w-80">
                {t('categorizationPage.classificationHeader', {
                  defaultValue: 'Classificação',
                })}
              </th>
              <th scope="col" className="p-4 font-semibold text-gray-700 w-56 text-center">
                {t('categorizationPage.advancedActionsHeader', {
                  defaultValue: 'Ações Avançadas',
                })}
              </th>
            </tr>
          </thead>
          <tbody>
            {colunas.map((coluna, idx) => {
              const mapInfo = mapeamento[coluna] || { tipo: '' };
              const isDemo = mapInfo.tipo === 'demo';
              const isDim = mapInfo.tipo === 'dim' && Boolean(mapInfo.valor);
              const isInvertida = Boolean(mapInfo.invertida);
              const qtdRegrasDemo = Object.keys(mapInfo.agrupamentos || {}).length;
              const selectId = `classification-select-${idx}`;

              return (
                <tr
                  key={coluna}
                  className="border-b border-gray-100 hover:bg-slate-50 transition-colors"
                >
                  <td className="p-4 text-gray-800 font-medium max-w-md" title={coluna}>
                    <div className="line-clamp-2">{coluna}</div>
                  </td>

                  <td className="p-4">
                    <label htmlFor={selectId} className="sr-only">
                      {t('categorizationPage.classificationHeader', {
                        defaultValue: 'Classificação',
                      })}
                      : {coluna}
                    </label>
                    <select
                      id={selectId}
                      value={isDim ? `dim-${mapInfo.valor}` : mapInfo.tipo || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val.startsWith('dim-')) {
                          handleMapeamento(coluna, 'dim', val.replace('dim-', ''));
                        } else {
                          handleMapeamento(coluna, val);
                        }
                      }}
                      className={`w-full p-2 border rounded-lg outline-none transition-colors focus:ring-2 focus:ring-sky-400 text-sm ${
                        isDemo
                          ? 'bg-amber-50 border-amber-400 text-amber-900 font-medium'
                          : isDim
                            ? 'bg-sky-100 border-sky-400 text-sky-900 font-medium'
                            : 'bg-gray-50 border-gray-200 text-gray-600'
                      }`}
                    >
                      <option value="">
                        {t('categorizationPage.ignoreColumnOption', {
                          defaultValue: '— Ignorar / Não utilizar na análise —',
                        })}
                      </option>
                      <option value="demo">
                        {t('categorizationPage.demographicOption', {
                          defaultValue: 'Variável Demográfica / Funcional',
                        })}
                      </option>
                      <optgroup
                        label={t('categorizationPage.climateDimensionsGroup', {
                          defaultValue: 'Dimensões do Clima Organizacional',
                        })}
                      >
                        {dimensoes.map((dim) => (
                          <option key={dim} value={`dim-${dim}`}>
                            {dim}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </td>

                  <td className="p-4 text-center">
                    {isDemo && (
                      <button
                        type="button"
                        onClick={() => abrirModalAgrupamento(coluna)}
                        aria-label={`${
                          qtdRegrasDemo > 0
                            ? t('categorizationPage.editRulesButton', {
                                defaultValue: 'Editar regras',
                              })
                            : t('categorizationPage.groupButton', {
                                defaultValue: 'Agrupar respostas',
                              })
                        }: ${coluna}`}
                        className="flex items-center justify-center gap-2 px-3 py-1.5 w-full bg-sky-100 hover:bg-sky-200 text-sky-900 rounded-lg text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
                      >
                        <Settings2 size={16} aria-hidden="true" />
                        <span>
                          {qtdRegrasDemo > 0
                            ? `${t('categorizationPage.editRulesButton', {
                                defaultValue: 'Regras',
                              })} (${qtdRegrasDemo})`
                            : t('categorizationPage.groupButton', {
                                defaultValue: 'Agrupar respostas',
                              })}
                        </span>
                      </button>
                    )}

                    {isDim && (
                      <button
                        type="button"
                        aria-pressed={isInvertida}
                        onClick={() => alternarInversaoItem(coluna)}
                        title={t('categorizationPage.invertItemHint', {
                          defaultValue:
                            'Marque caso a afirmativa tenha sentido negativo (ex.: sobrecarga, conflito) para inverter a pontuação na escala.',
                        })}
                        className={`flex items-center justify-center gap-2 px-3 py-1.5 w-full rounded-lg text-sm font-medium border transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 ${
                          isInvertida
                            ? 'bg-amber-100 border-amber-400 text-amber-900 hover:bg-amber-200'
                            : 'bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
                        }`}
                      >
                        <RotateCcw size={15} aria-hidden="true" />
                        <span>
                          {isInvertida
                            ? t('categorizationPage.invertedItemActive', {
                                defaultValue: 'Item Invertido',
                              })
                            : t('categorizationPage.normalDirectionItem', {
                                defaultValue: 'Sentido Direto',
                              })}
                        </span>
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* MODAL 1: GERENCIAMENTO DE DIMENSÕES */}
      {modalDimensoesAberto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="manage-dimensions-title"
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
        >
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden">
            <div className="p-5 border-b border-gray-200 flex justify-between items-center bg-gray-50">
              <h2
                id="manage-dimensions-title"
                className="text-lg font-bold text-sky-800 flex items-center gap-2"
              >
                <Tags size={20} className="text-sky-800" aria-hidden="true" />
                <span>
                  {t('categorizationPage.manageDimensionsTitle', {
                    defaultValue: 'Gerenciar Dimensões',
                  })}
                </span>
              </h2>
              <button
                type="button"
                onClick={() => setModalDimensoesAberto(false)}
                aria-label={t('categorizationPage.doneButton', { defaultValue: 'Concluir' })}
                className="p-2 text-gray-500 hover:text-gray-700 hover:bg-gray-200 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 bg-white">
              <div className="flex gap-2 mb-6">
                <label htmlFor="new-dimension-input" className="sr-only">
                  {t('categorizationPage.newDimensionPlaceholder', {
                    defaultValue: 'Nova dimensão',
                  })}
                </label>
                <input
                  id="new-dimension-input"
                  type="text"
                  placeholder={t('categorizationPage.newDimensionPlaceholder', {
                    defaultValue: 'Nome da nova dimensão...',
                  })}
                  value={novaDimensao}
                  onChange={(e) => setNovaDimensao(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && adicionarDimensao()}
                  className="flex-1 p-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-sky-800 outline-none text-sm"
                />
                <button
                  type="button"
                  onClick={adicionarDimensao}
                  disabled={!novaDimensao.trim()}
                  className="px-4 py-2 bg-sky-800 text-white font-medium rounded-lg hover:bg-sky-900 disabled:opacity-50 transition-colors flex items-center gap-1 focus:outline-none focus:ring-2 focus:ring-sky-400"
                >
                  <Plus size={18} aria-hidden="true" />
                  <span>{t('categorizationPage.addButton', { defaultValue: 'Adicionar' })}</span>
                </button>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-gray-600 uppercase tracking-wider mb-2">
                  {t('categorizationPage.availableDimensionsLabel', {
                    defaultValue: 'Dimensões Disponíveis',
                  })}
                </p>
                {dimensoes.map((dim) => (
                  <div
                    key={dim}
                    className="flex items-center justify-between p-3 bg-gray-50 rounded-lg border border-gray-100"
                  >
                    <span className="font-medium text-gray-700">{dim}</span>
                    <button
                      type="button"
                      onClick={() => removerDimensao(dim)}
                      className="p-1.5 text-gray-500 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
                      title={t('categorizationPage.deleteDimensionTitle', {
                        defaultValue: 'Remover dimensão',
                      })}
                      aria-label={`${t('categorizationPage.deleteDimensionTitle', {
                        defaultValue: 'Remover dimensão',
                      })}: ${dim}`}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: AGRUPAMENTO DE RESPOSTAS DEMOGRÁFICAS COM AUDITORIA LGPD */}
      {modalAberto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="group-answers-title"
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
        >
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="p-5 border-b border-gray-200 flex justify-between items-center bg-gray-50">
              <div>
                <h2 id="group-answers-title" className="text-lg font-bold text-gray-800">
                  {t('categorizationPage.groupAnswersTitle', {
                    defaultValue: 'Agrupar Categorias Demográficas',
                  })}
                </h2>
                <p className="text-sm text-gray-500">
                  {t('categorizationPage.variableLabel', {
                    column: colunaEmEdicao,
                    defaultValue: `Variável: ${colunaEmEdicao}`,
                  })}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalAberto(false)}
                aria-label={t('categorizationPage.doneButton', { defaultValue: 'Concluir' })}
                className="p-2 text-gray-500 hover:text-gray-700 hover:bg-gray-200 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 space-y-5">
              <div className="flex items-start gap-3 p-3 bg-sky-100 text-sky-900 rounded-lg text-sm">
                <AlertCircle size={20} className="shrink-0 mt-0.5" aria-hidden="true" />
                <p>
                  {t('categorizationPage.groupHelpText', {
                    defaultValue:
                      'Digite o mesmo rótulo de destino para fundir lotações ou vínculos equivalentes (ex.: "Almoxarifado" e "Protocolo" → "Sede"). Para análise estatística e proteção de anonimato (LGPD), recomenda-se evitar categorias finais com menos de 10 respondentes.',
                  })}
                </p>
              </div>

              {/* Resumo ao vivo das categorias resultantes */}
              <div className="bg-gray-50 p-3.5 rounded-xl border border-gray-200">
                <p className="text-xs font-semibold text-gray-600 uppercase tracking-wider mb-2">
                  Categorias Resultantes ({resumoCategoriasAgrupadas.length})
                </p>
                <div className="flex flex-wrap gap-2">
                  {resumoCategoriasAgrupadas.map(({ categoria, total }) => {
                    const critico = total < 5;
                    const alertaLgpd = total >= 5 && total < 10;
                    return (
                      <span
                        key={categoria}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${
                          critico
                            ? 'bg-red-50 text-red-800 border-red-300'
                            : alertaLgpd
                              ? 'bg-amber-50 text-amber-800 border-amber-300'
                              : 'bg-white text-gray-700 border-gray-300'
                        }`}
                        title={
                          critico
                            ? 'Abaixo de 5 respondentes: recomenda-se agrupar a outra categoria próxima.'
                            : alertaLgpd
                              ? 'Abaixo de 10 respondentes: não poderá formar folha isolada por proteção LGPD.'
                              : 'Efetivo adequado para análise e divulgação.'
                        }
                      >
                        <span>{categoria}</span>
                        <strong>({total})</strong>
                      </span>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2.5">
                {valoresUnicosDemo.map(({ valor, contagem, somenteLeitura }, index) => {
                  const valorAtual = mapeamento[colunaEmEdicao]?.agrupamentos?.[valor] || '';
                  const groupInputId = `group-answer-${index}`;

                  return (
                    <div
                      key={valor}
                      className="flex items-center gap-4 bg-gray-50 p-3 rounded-lg border border-gray-100"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="truncate font-medium text-gray-700" title={valor}>
                          {valor}
                        </div>
                        <span className="text-xs text-gray-500">{contagem} respondente(s)</span>
                      </div>
                      <span className="text-gray-400 shrink-0" aria-hidden="true">
                        ➜
                      </span>
                      <div className="flex-1">
                        <label htmlFor={groupInputId} className="sr-only">
                          {valor}
                        </label>
                        {somenteLeitura ? (
                          <span className="block w-full p-2 text-xs text-gray-500 italic">
                            Tratado automaticamente como categoria de omissão
                          </span>
                        ) : (
                          <input
                            id={groupInputId}
                            type="text"
                            placeholder={t('categorizationPage.keepOriginalPlaceholder', {
                              defaultValue: 'Manter valor original',
                            })}
                            value={valorAtual}
                            onChange={(e) => atualizarAgrupamento(valor, e.target.value)}
                            onBlur={(e) => atualizarAgrupamento(valor, e.target.value.trim())}
                            className="w-full p-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-sky-800 outline-none text-sm bg-white"
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="p-4 border-t border-gray-200 bg-gray-50 flex justify-end">
              <button
                type="button"
                onClick={() => setModalAberto(false)}
                className="px-6 py-2 bg-sky-800 text-white font-medium rounded-lg hover:bg-sky-900 focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                {t('categorizationPage.doneButton', { defaultValue: 'Concluir' })}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: ESCALA DO QUESTIONÁRIO (LISTA COMPLETA DE OPÇÕES) */}
      {modalEscalaAberto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="scale-config-title"
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
        >
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="p-5 border-b border-gray-200 flex justify-between items-center bg-gray-50">
              <div>
                <h2
                  id="scale-config-title"
                  className="text-lg font-bold text-gray-800 flex items-center gap-2"
                >
                  <Sliders size={20} className="text-sky-800" aria-hidden="true" />
                  <span>Configuração da Escala</span>
                </h2>
                <p className="text-sm text-gray-500">
                  Compatível com escalas de qualquer amplitude (ex.: 1 a 5, 1 a 6, 0 a 10)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalEscalaAberto(false)}
                aria-label="Fechar modal de escala"
                className="p-2 text-gray-500 hover:text-gray-700 hover:bg-gray-200 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 space-y-6">
              {/* Opções da escala do questionário (lista completa, inteiros consecutivos) */}
              <div className="space-y-3">
                <div>
                  <p className="text-sm font-semibold text-gray-800">Opções de Resposta da Escala</p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Informe a menor e a maior opção do questionário. Todas as opções entre elas são
                    consideradas válidas (inteiros consecutivos).
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-gray-50 p-4 rounded-xl border border-gray-200">
                  <div>
                    <label
                      htmlFor="scale-min"
                      className="block text-xs font-semibold text-gray-700 mb-1"
                    >
                      Menor Opção (Discordo tot.)
                    </label>
                    <input
                      id="scale-min"
                      type="number"
                      step={1}
                      value={escalaUI.min}
                      onChange={(e) =>
                        setEscalaUI((prev) => ({ ...prev, min: e.target.value === '' ? '' : Number(e.target.value) }))
                      }
                      className="w-full p-2 border border-gray-300 rounded-lg text-sm bg-white"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="scale-max"
                      className="block text-xs font-semibold text-gray-700 mb-1"
                    >
                      Maior Opção (Concordo plen.)
                    </label>
                    <input
                      id="scale-max"
                      type="number"
                      step={1}
                      value={escalaUI.max}
                      onChange={(e) =>
                        setEscalaUI((prev) => ({ ...prev, max: e.target.value === '' ? '' : Number(e.target.value) }))
                      }
                      className="w-full p-2 border border-gray-300 rounded-lg text-sm bg-white"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="scale-fav"
                      className="block text-xs font-semibold text-gray-700 mb-1"
                    >
                      Nota Mín. Favorável (≥)
                    </label>
                    <select
                      id="scale-fav"
                      value={corteFavoravelValido ? String(escalaUI.corteFavoravel) : ''}
                      onChange={(e) =>
                        setEscalaUI((prev) => ({
                          ...prev,
                          corteFavoravel: e.target.value === '' ? null : Number(e.target.value),
                        }))
                      }
                      disabled={!escalaValida}
                      className="w-full p-2 border border-gray-300 rounded-lg text-sm bg-white"
                    >
                      <option value="">Padrão do motor (acima do ponto médio)</option>
                      {opcoesEscala.map((nota) => (
                        <option key={nota} value={String(nota)}>
                          {nota}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {escalaValida ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-gray-600">
                      Opções válidas ({opcoesEscala.length}):
                    </span>
                    {opcoesEscala.map((nota) => (
                      <span
                        key={nota}
                        className={`inline-flex items-center justify-center min-w-[2rem] px-2 py-0.5 rounded-full text-xs font-medium border ${
                          corteFavoravelValido && nota >= Number(escalaUI.corteFavoravel)
                            ? 'bg-sky-100 text-sky-800 border-sky-400'
                            : 'bg-white text-gray-700 border-gray-300'
                        }`}
                      >
                        {nota}
                      </span>
                    ))}
                  </div>
                ) : (
                  <div
                    role="alert"
                    className="flex items-start gap-2 p-3 bg-red-50 text-red-800 border border-red-200 rounded-lg text-xs"
                  >
                    <AlertCircle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      Escala inválida: use números inteiros, com a maior opção acima da menor e no
                      máximo {LIMITE_OPCOES_ESCALA} opções.
                    </span>
                  </div>
                )}
              </div>

              {/* Prévia das respostas que serão tratadas como NA (somente leitura) */}
              <div className="space-y-3 border-t border-gray-200 pt-5">
                <div>
                  <p className="text-sm font-semibold text-gray-800">
                    Respostas que Serão Tratadas como NA nas Afirmativas
                  </p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Só valem números puros presentes na escala. Todo texto (inclusive{' '}
                    <em>&quot;Não se aplica&quot;</em>, <em>&quot;Não sei&quot;</em> e números com
                    rótulo, como <em>&quot;6 - Concordo&quot;</em>), todo branco e todo número fora da
                    escala viram NA. A base não é corrigida.
                  </p>
                </div>

                {previaRespostasNA.textos.length === 0 &&
                previaRespostasNA.foraDaEscala.length === 0 ? (
                  <div className="p-4 bg-gray-50 rounded-xl border border-gray-200 text-xs text-gray-500">
                    Nenhum texto ou número fora da escala encontrado nas colunas atualmente
                    associadas às dimensões do clima.
                  </div>
                ) : (
                  <div className="space-y-4 max-h-64 overflow-y-auto pr-1">
                    {previaRespostasNA.foraDaEscala.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-amber-800">
                          Números fora da escala ({previaRespostasNA.foraDaEscala.length}) — o motor
                          emitirá aviso
                        </p>
                        {previaRespostasNA.foraDaEscala.map(({ texto, frequencia }) => (
                          <div
                            key={`fora-${texto}`}
                            className="flex items-center justify-between gap-3 p-2.5 bg-amber-50 rounded-lg border border-amber-200"
                          >
                            <span className="text-sm font-medium text-gray-800 truncate" title={texto}>
                              {texto}
                            </span>
                            <span className="text-xs text-gray-500 shrink-0">
                              {frequencia} ocorrência(s) → NA
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {previaRespostasNA.textos.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-gray-700">
                          Textos ({previaRespostasNA.textos.length})
                        </p>
                        {previaRespostasNA.textos.map(({ texto, frequencia }) => (
                          <div
                            key={`txt-${texto}`}
                            className="flex items-center justify-between gap-3 p-2.5 bg-gray-50 rounded-lg border border-gray-100"
                          >
                            <span className="text-sm font-medium text-gray-800 truncate" title={texto}>
                              {texto}
                            </span>
                            <span className="text-xs text-gray-500 shrink-0">
                              {frequencia} ocorrência(s) → NA
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="p-4 border-t border-gray-200 bg-gray-50 flex justify-end">
              <button
                type="button"
                onClick={() => setModalEscalaAberto(false)}
                className="px-6 py-2 bg-sky-800 text-white font-medium rounded-lg hover:bg-sky-900 focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                Concluir
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}