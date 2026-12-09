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

const ATALHOS_ESCALA = [
  { label: '1 a 5 (Likert 5 pts)', min: 1, max: 5, corteFavoravel: 4 },
  { label: '1 a 6 (Sem neutro)', min: 1, max: 6, corteFavoravel: 4 },
  { label: '1 a 7 (Likert 7 pts)', min: 1, max: 7, corteFavoravel: 5 },
  { label: '0 a 10 (11 pts)', min: 0, max: 10, corteFavoravel: 7 },
];

const ESCALA_UI_PADRAO = {
  modo: 'auto', // 'auto' | 'manual'
  min: 1,
  max: 6,
  corteFavoravel: 4,
  apenasNumerosPuros: false,
  mapaTextual: {},
};

const parseInteiroSeguro = (valor, padrao) => {
  if (valor === '' || valor === null || valor === undefined) return padrao;
  const num = Number(valor);
  return Number.isFinite(num) ? Math.trunc(num) : padrao;
};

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
      const escalaSalva = datasetAtivo.estadoCategorizacao?.escalaUI;
      if (escalaSalva) {
        setEscalaUI({
          ...ESCALA_UI_PADRAO,
          ...escalaSalva,
          apenasNumerosPuros: Boolean(escalaSalva.apenasNumerosPuros),
          mapaTextual: escalaSalva.mapaTextual || {},
        });
      } else {
        setEscalaUI(ESCALA_UI_PADRAO);
      }
    }
  }, [datasetAtivo]);

  // Extrai respostas textuais não numéricas presentes nas colunas mapeadas como dimensão
  const textosEncontradosNasDimensoes = useMemo(() => {
    if (!dadosAtivos.length) return [];
    const colsDim = Object.entries(mapeamento)
      .filter(([, info]) => info?.tipo === 'dim' && info?.valor)
      .map(([col]) => col);

    if (!colsDim.length) return [];

    const contagemTextos = new Map();
    dadosAtivos.forEach((linha) => {
      colsDim.forEach((col) => {
        const val = linha[col];
        if (val === null || val === undefined) return;
        if (typeof val === 'number') return;
        const txt = String(val).trim();
        if (!txt) return;
        if (/^[+-]?\d+([.,]\d+)?$/.test(txt)) return;
        contagemTextos.set(txt, (contagemTextos.get(txt) || 0) + 1);
      });
    });

    return Array.from(contagemTextos.entries())
      .map(([texto, frequencia]) => ({ texto, frequencia }))
      .sort((a, b) => a.texto.localeCompare(b.texto));
  }, [dadosAtivos, mapeamento]);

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

  // Monta o objeto escalaConfig no contrato exato do pyodideWorker.js v3.1.0
  const construirEscalaConfigWorker = (uiState) => {
    const mapaLimpo = {};
    Object.entries(uiState.mapaTextual || {}).forEach(([chave, val]) => {
      if (val !== '' && val !== null && val !== undefined) {
        const ehNumero = !Number.isNaN(Number(val)) && String(val).trim() !== '';
        mapaLimpo[chave] = ehNumero ? Math.trunc(Number(val)) : val;
      }
    });

    const apenasNumerosPuros = Boolean(uiState.apenasNumerosPuros);

    if (uiState.modo === 'manual') {
      const minNum = parseInteiroSeguro(uiState.min, 1);
      const maxNum = Math.max(minNum + 1, parseInteiroSeguro(uiState.max, minNum + 5));
      const cortePadrao = Math.floor((minNum + maxNum) / 2) + 1;
      const corteNum = Math.min(
        maxNum,
        Math.max(minNum, parseInteiroSeguro(uiState.corteFavoravel, cortePadrao))
      );

      const opcoes = [];
      const limiteLoop = Math.min(maxNum, minNum + 50);
      for (let v = minNum; v <= limiteLoop; v += 1) {
        opcoes.push(v);
      }

      return {
        min: minNum,
        max: limiteLoop,
        opcoes,
        corte_favoravel: corteNum,
        apenasNumerosPuros,
        mapaTextual: mapaLimpo,
      };
    }

    return {
      min: null,
      max: null,
      opcoes: null,
      corte_favoravel: null,
      apenasNumerosPuros,
      mapaTextual: mapaLimpo,
    };
  };

  const salvarMapeamento = async () => {
    if (!datasetAtivo) return;

    const mapeamentoLimpo = {};
    Object.entries(mapeamento).forEach(([col, info]) => {
      if (
        colunas.includes(col) &&
        (info?.tipo === 'demo' || (info?.tipo === 'dim' && info?.valor))
      ) {
        mapeamentoLimpo[col] = info;
      }
    });

    const escalaConfig = construirEscalaConfigWorker(escalaUI);

    await db.datasets.update(datasetAtivo.id, {
      mapeamento: mapeamentoLimpo,
      escalaConfig,
      estadoCategorizacao: {
        mapeamento: mapeamentoLimpo,
        dimensoes,
        escalaUI,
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

  // --- Funções do Modal de Escala ---
  const aplicarAtalhoEscala = (atalho) => {
    setEscalaUI((prev) => ({
      ...prev,
      modo: 'manual',
      min: atalho.min,
      max: atalho.max,
      corteFavoravel: atalho.corteFavoravel,
    }));
  };

  const atualizarMapaTextual = (textoOriginal, destino) => {
    setEscalaUI((prev) => {
      const novoMapa = { ...(prev.mapaTextual || {}) };
      if (destino === '') delete novoMapa[textoOriginal];
      else novoMapa[textoOriginal] = destino;
      return { ...prev, mapaTextual: novoMapa };
    });
  };

  const opcoesNotasEscala = useMemo(() => {
    const min = parseInteiroSeguro(escalaUI.min, 1);
    const max = Math.max(min + 1, Math.min(min + 20, parseInteiroSeguro(escalaUI.max, 6)));
    const lista = [];
    for (let n = min; n <= max; n += 1) {
      lista.push(n);
    }
    return lista;
  }, [escalaUI.min, escalaUI.max]);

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
              {escalaUI.modo === 'manual'
                ? `Escala (${escalaUI.min}–${escalaUI.max})`
                : 'Escala (Auto)'}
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
          role="status"
          aria-live="polite"
          className="px-4 py-3 rounded-lg text-sm font-medium bg-sky-50 text-sky-800 border border-sky-200"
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
                          ? 'bg-sky-50 border-sky-400 text-sky-900 font-medium'
                          : isDim
                            ? 'bg-sky-100 border-sky-500 text-sky-950 font-medium'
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
                            ? 'bg-sky-800 border-sky-800 text-white hover:bg-sky-900'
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
                      className="p-1.5 text-gray-500 hover:text-sky-900 hover:bg-sky-100 rounded-md transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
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
                            ? 'bg-gray-200 text-gray-900 border-gray-500 border-dashed'
                            : alertaLgpd
                              ? 'bg-sky-50 text-sky-900 border-sky-400 border-dashed'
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
                        {critico && <span className="text-[10px] uppercase">• fundir</span>}
                        {alertaLgpd && <span className="text-[10px] uppercase">• &lt;10 LGPD</span>}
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

      {/* MODAL 3: CONFIGURAÇÃO FLEXÍVEL DE ESCALA E RESPOSTAS EM TEXTO */}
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
                  <span>Configuração da Escala e Textos</span>
                </h2>
                <p className="text-sm text-gray-500">
                  Compatível com escalas de qualquer amplitude (ex.: 1 a 5, 1 a 6, 1 a 7, 0 a 10)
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
              {/* Modo de detecção dos limites da escala */}
              <div className="space-y-3">
                <p className="text-sm font-semibold text-gray-800">Limites Numéricos da Escala</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setEscalaUI((prev) => ({ ...prev, modo: 'auto' }))}
                    className={`p-3.5 rounded-xl border text-left transition-all ${
                      escalaUI.modo === 'auto'
                        ? 'bg-sky-50 border-sky-500 ring-1 ring-sky-500'
                        : 'bg-white border-gray-200 hover:bg-gray-50'
                    }`}
                  >
                    <div className="font-semibold text-sm text-gray-800">Detecção Automática</div>
                    <p className="text-xs text-gray-500 mt-1">
                      Deduz o mínimo, o máximo e o ponto de favorabilidade na Fase 1, pedindo
                      confirmação antes dos agrupamentos.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setEscalaUI((prev) => ({ ...prev, modo: 'manual' }))}
                    className={`p-3.5 rounded-xl border text-left transition-all ${
                      escalaUI.modo === 'manual'
                        ? 'bg-sky-50 border-sky-500 ring-1 ring-sky-500'
                        : 'bg-white border-gray-200 hover:bg-gray-50'
                    }`}
                  >
                    <div className="font-semibold text-sm text-gray-800">
                      Definição Manual Fixa (Recomendado)
                    </div>
                    <p className="text-xs text-gray-500 mt-1">
                      Fixa explicitamente os inteiros da escala e trata qualquer número fora da
                      faixa como ausente (com alerta).
                    </p>
                  </button>
                </div>

                {/* Atalhos rápidos de escala */}
                <div className="flex flex-wrap gap-2 pt-1">
                  {ATALHOS_ESCALA.map((atalho) => {
                    const ativo =
                      escalaUI.modo === 'manual' &&
                      parseInteiroSeguro(escalaUI.min, -999) === atalho.min &&
                      parseInteiroSeguro(escalaUI.max, -999) === atalho.max;
                    return (
                      <button
                        key={atalho.label}
                        type="button"
                        onClick={() => aplicarAtalhoEscala(atalho)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          ativo
                            ? 'bg-sky-800 text-white border-sky-800'
                            : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-sky-50 hover:border-sky-300'
                        }`}
                      >
                        {atalho.label}
                      </button>
                    );
                  })}
                </div>

                {escalaUI.modo === 'manual' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 bg-gray-50 p-4 rounded-xl border border-gray-200">
                    <div>
                      <label
                        htmlFor="scale-min"
                        className="block text-xs font-semibold text-gray-700 mb-1"
                      >
                        Menor Nota (Inteiro)
                      </label>
                      <input
                        id="scale-min"
                        type="number"
                        step="1"
                        value={escalaUI.min}
                        onChange={(e) =>
                          setEscalaUI((prev) => ({
                            ...prev,
                            min: e.target.value === '' ? '' : parseInteiroSeguro(e.target.value, 0),
                          }))
                        }
                        className="w-full p-2 border border-gray-300 rounded-lg text-sm bg-white"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="scale-max"
                        className="block text-xs font-semibold text-gray-700 mb-1"
                      >
                        Maior Nota (Inteiro)
                      </label>
                      <input
                        id="scale-max"
                        type="number"
                        step="1"
                        value={escalaUI.max}
                        onChange={(e) =>
                          setEscalaUI((prev) => ({
                            ...prev,
                            max: e.target.value === '' ? '' : parseInteiroSeguro(e.target.value, 6),
                          }))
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
                      <input
                        id="scale-fav"
                        type="number"
                        step="1"
                        value={escalaUI.corteFavoravel}
                        onChange={(e) =>
                          setEscalaUI((prev) => ({
                            ...prev,
                            corteFavoravel:
                              e.target.value === '' ? '' : parseInteiroSeguro(e.target.value, 4),
                          }))
                        }
                        className="w-full p-2 border border-gray-300 rounded-lg text-sm bg-white"
                      />
                    </div>
                  </div>
                )}

                {/* Interruptor: aceitar apenas números puros */}
                <div className="flex items-start justify-between gap-4 p-3.5 bg-gray-50 rounded-xl border border-gray-200">
                  <div className="space-y-0.5">
                    <p id="strict-numbers-label" className="text-sm font-semibold text-gray-800">
                      Aceitar apenas números puros na planilha
                    </p>
                    <p className="text-xs text-gray-500">
                      Quando ativado, ignora rótulos textuais e números com descrição (ex.: &quot;6
                      - Concordo&quot;), convertendo qualquer texto não mapeado abaixo em vazio
                      (NA).
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(escalaUI.apenasNumerosPuros)}
                    aria-labelledby="strict-numbers-label"
                    onClick={() =>
                      setEscalaUI((prev) => ({
                        ...prev,
                        apenasNumerosPuros: !prev.apenasNumerosPuros,
                      }))
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                      escalaUI.apenasNumerosPuros ? 'bg-sky-800' : 'bg-gray-300'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                        escalaUI.apenasNumerosPuros ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Tratamento de respostas em texto detectadas nas afirmativas */}
              <div className="space-y-3 border-t border-gray-200 pt-5">
                <div>
                  <p className="text-sm font-semibold text-gray-800">
                    Respostas em Texto Detectadas nas Afirmativas (
                    {textosEncontradosNasDimensoes.length})
                  </p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {escalaUI.apenasNumerosPuros
                      ? 'Modo estrito ativo: textos deixados em "Automático" serão desconsiderados (NA), exceto se você atribuir uma nota explícita abaixo.'
                      : 'O motor já reconhece automaticamente expressões em português (como "Concordo plenamente", "6 - Concordo" e "Não se aplica"). Ajuste abaixo se o órgão usar nomenclatura própria.'}
                  </p>
                </div>

                {textosEncontradosNasDimensoes.length === 0 ? (
                  <div className="p-4 bg-gray-50 rounded-xl border border-gray-200 text-xs text-gray-500">
                    Nenhum texto não numérico encontrado nas colunas atualmente associadas às
                    dimensões do clima.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {textosEncontradosNasDimensoes.map(({ texto, frequencia }, i) => {
                      const valorMapeado = escalaUI.mapaTextual?.[texto] ?? '';
                      const selectTxtId = `map-text-${i}`;

                      return (
                        <div
                          key={texto}
                          className="flex items-center justify-between gap-3 p-2.5 bg-gray-50 rounded-lg border border-gray-100"
                        >
                          <div className="min-w-0 flex-1">
                            <div
                              className="text-sm font-medium text-gray-800 truncate"
                              title={texto}
                            >
                              {texto}
                            </div>
                            <span className="text-xs text-gray-500">
                              {frequencia} ocorrência(s)
                            </span>
                          </div>

                          <label htmlFor={selectTxtId} className="sr-only">
                            Mapear resposta {texto}
                          </label>
                          <select
                            id={selectTxtId}
                            value={valorMapeado}
                            onChange={(e) => atualizarMapaTextual(texto, e.target.value)}
                            className="p-2 border border-gray-300 rounded-lg text-xs bg-white focus:ring-2 focus:ring-sky-800 outline-none w-56"
                          >
                            <option value="">
                              {escalaUI.apenasNumerosPuros
                                ? 'Automático (desconsiderar / NA)'
                                : 'Automático (reconhecimento do motor)'}
                            </option>
                            <optgroup label="Desconsiderar na nota (vira vazio / NaN)">
                              <option value="NA_ESTRUTURAL">
                                Desconsiderar — &quot;Não se aplica&quot;
                              </option>
                              <option value="NAO_SEI">
                                Desconsiderar — &quot;Não sei / Sem opinião&quot;
                              </option>
                              <option value="PREFIRO_NAO_RESP">
                                Desconsiderar — &quot;Prefiro não responder&quot;
                              </option>
                            </optgroup>
                            <optgroup label="Converter em nota numérica">
                              {opcoesNotasEscala.map((nota) => (
                                <option key={nota} value={String(nota)}>
                                  Nota {nota}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                        </div>
                      );
                    })}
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