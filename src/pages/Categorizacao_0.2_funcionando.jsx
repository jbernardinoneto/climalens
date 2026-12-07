import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import {
  ArrowLeft, Save, Settings2, X, AlertCircle,
  Plus, Trash2, Tags, CheckCircle
} from 'lucide-react';

const DIMENSOES_PADRAO = [
  //Dimensões do TRE-TO
  "Comunicação",
  "Estilo de chefia",
  "Relacionamento Interpessoal",
  "Desempenho e Qualidade",
  "Ambiente e Condições de Trabalho",
  "Imagem do Tribunal",
  "Sentido de Realização",
  "Política de Gestão de Pessoas e Benefícios",
  "Carreira",
  "Qualidade de Vida e Saúde" 
  // Dimensões de Litwin & Stringer
  //"Estrutura",
  //"Responsabilidade",
  //"Reconhecimento",
  //"Padrões",
  //"Apoio",
  //"Comprometimento"
];

export default function Categorizacao() {
  const { t } = useTranslation();
  const datasets = useLiveQuery(() => db.datasets.toArray());
  const [datasetAtivo, setDatasetAtivo] = useState(null);
  const [mapeamento, setMapeamento] = useState({});
  const [colunas, setColunas] = useState([]);
  const [feedback, setFeedback] = useState(null);

  // Estados do Modal de Agrupamento
  const [modalAberto, setModalAberto] = useState(false);
  const [colunaEmEdicao, setColunaEmEdicao] = useState(null);
  const [valoresUnicos, setValoresUnicos] = useState([]);

  // Estados do Modal de Dimensões
  const [modalDimensoesAberto, setModalDimensoesAberto] = useState(false);
  const [novaDimensao, setNovaDimensao] = useState("");

  // Carrega as dimensões do LocalStorage (Global) ou usa o Padrão
  const [dimensoes, setDimensoes] = useState(() => {
    const salvas = localStorage.getItem('climalens_dimensoes_v2');
    return salvas ? JSON.parse(salvas) : DIMENSOES_PADRAO;
  });

  // Fecha modais ao pressionar Escape
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        if (modalAberto) setModalAberto(false);
        else if (modalDimensoesAberto) setModalDimensoesAberto(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [modalAberto, modalDimensoesAberto]);

  // Salva dimensões no LocalStorage sempre que mudarem (para novos datasets)
  useEffect(() => {
    if (datasetAtivo && datasetAtivo.dados.length > 0) {
      const todasColunas = Object.keys(datasetAtivo.dados[0]);
      const estadoColunas = datasetAtivo.estadoLimpeza?.colunasAtivas || {};
      const colunasValidas = todasColunas.filter(coluna => estadoColunas[coluna] !== false);
      setColunas(colunasValidas);

      // 1. Carrega o mapeamento
      const mapaSalvo = datasetAtivo.mapeamento || datasetAtivo.estadoCategorizacao?.mapeamento || {};
      setMapeamento(mapaSalvo);

      // 2. RECUPERAÇÃO AUTOMÁTICA (SELF-HEALING)
      const dimensoesSalvas = datasetAtivo.estadoCategorizacao?.dimensoes || [];

      const dimensoesEmUso = Object.values(mapaSalvo)
        .filter(m => m.tipo === 'dim' && m.valor)
        .map(m => m.valor);

      const dimensoesUnificadas = [...new Set([...DIMENSOES_PADRAO, ...dimensoesSalvas, ...dimensoesEmUso])];

      setDimensoes(dimensoesUnificadas);
    }
  }, [datasetAtivo]);

  const handleMapeamento = (coluna, tipo, valor = null) => {
    setMapeamento(prev => ({
      ...prev,
      [coluna]: { tipo, valor, agrupamentos: prev[coluna]?.agrupamentos || {} }
    }));
  };

  // Salva o Mapeamento E AS DIMENSÕES no banco de dados
  const salvarMapeamento = async () => {
    if (datasetAtivo) {
      await db.datasets.update(datasetAtivo.id, {
        mapeamento,
        estadoCategorizacao: {
          mapeamento,
          dimensoes
        }
      });
      setFeedback({ type: 'success', message: t('categorizationPage.saveSuccessAlert') });
    }
  };

  // --- Funções de Agrupamento de Respostas ---
  const abrirModalAgrupamento = (coluna) => {
    const unicos = [...new Set(datasetAtivo.dados.map(item => item[coluna]).filter(Boolean))];
    setValoresUnicos(unicos.sort());
    setColunaEmEdicao(coluna);
    setModalAberto(true);
  };

  const atualizarAgrupamento = (valorOriginal, novoValor) => {
    setMapeamento(prev => {
      const mapeamentoAtual = { ...prev };
      if (!mapeamentoAtual[colunaEmEdicao]) return prev;
      const agrupamentosAtuais = { ...(mapeamentoAtual[colunaEmEdicao].agrupamentos || {}) };

      if (novoValor.trim() === "") delete agrupamentosAtuais[valorOriginal];
      else agrupamentosAtuais[valorOriginal] = novoValor.trim();

      mapeamentoAtual[colunaEmEdicao].agrupamentos = agrupamentosAtuais;
      return mapeamentoAtual;
    });
  };

  // --- Funções de Gestão de Dimensões ---
  const adicionarDimensao = () => {
    const nome = novaDimensao.trim();
    if (nome && !dimensoes.includes(nome)) {
      setDimensoes([...dimensoes, nome]);
      setNovaDimensao("");
    }
  };

  const removerDimensao = (dimParaRemover) => {
    if (window.confirm(t('categorizationPage.confirmDeleteDimension', { name: dimParaRemover }))) {
      setDimensoes(dimensoes.filter(d => d !== dimParaRemover));

      setMapeamento(prev => {
        const novoMap = { ...prev };
        Object.keys(novoMap).forEach(col => {
          if (novoMap[col].tipo === 'dim' && novoMap[col].valor === dimParaRemover) {
            novoMap[col] = { tipo: '', valor: null, agrupamentos: novoMap[col].agrupamentos };
          }
        });
        return novoMap;
      });
    }
  };

  if (!datasetAtivo) {
    return (
      <div className="space-y-8">
        <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
          <Tags className="text-sky-800" aria-hidden="true" />
          <span>{t('categorizationPage.pageTitle')}</span>
        </h1>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4" aria-live="polite">
          {datasets?.map((dataset) => {
            const mapaSalvo = dataset.mapeamento || dataset.estadoCategorizacao?.mapeamento || {};
            const colunasAssociadas = Object.values(mapaSalvo).filter(
              (m) => m?.tipo === 'demo' || m?.tipo === 'dim'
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
                  <p className="text-sm text-gray-500 mt-1">{t('categorizationPage.cardSubtitle')}</p>
                </div>

                <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between gap-2">
                  {jaCategorizado ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-sky-100 text-sky-800 border border-sky-400">
                      <CheckCircle size={13} className="shrink-0 text-sky-800" aria-hidden="true" />
                      <span>{t('categorizationPage.associatedBadge', { count: colunasAssociadas })}</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-700 border border-gray-200">
                      <AlertCircle size={13} className="shrink-0 text-gray-600" aria-hidden="true" />
                      <span>{t('categorizationPage.pendingBadge')}</span>
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setFeedback(null);
                      setDatasetAtivo(dataset);
                    }}
                    aria-label={`${t('categorizationPage.associateTitle', { name: dataset.nome })}`}
                    className="text-sm font-medium text-sky-800 hover:text-sky-950 focus:outline-none focus:ring-2 focus:ring-sky-400 rounded px-2 py-1"
                  >
                    {t('categorizationPage.associateTitle', { name: dataset.nome })}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12 relative">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-gray-200 pb-4">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => {
              setFeedback(null);
              setDatasetAtivo(null);
            }}
            aria-label={t('cleanPage.backButton')}
            className="p-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
          >
            <ArrowLeft size={20} aria-hidden="true" />
          </button>
          <h1 className="text-2xl font-bold text-gray-800">
            {t('categorizationPage.associateTitle', { name: datasetAtivo.nome })}
          </h1>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setModalDimensoesAberto(true)}
            className="flex items-center gap-2 px-4 py-2 bg-gray-100 text-gray-700 font-medium rounded-lg hover:bg-gray-200 transition-colors shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
          >
            <Tags size={18} aria-hidden="true" />
            <span>{t('categorizationPage.dimensionsButton')}</span>
          </button>
          <button
            type="button"
            onClick={salvarMapeamento}
            className="flex items-center gap-2 px-6 py-2 bg-sky-800 text-white font-medium rounded-lg hover:bg-sky-900 transition-colors shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
          >
            <Save size={18} aria-hidden="true" />
            <span>{t('categorizationPage.saveMappingButton')}</span>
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
            {t('categorizationPage.associateTitle', { name: datasetAtivo.nome })}
          </caption>
          <thead>
            <tr className="bg-gray-50 border-b border-gray-200">
              <th scope="col" className="p-4 font-semibold text-gray-700">
                {t('categorizationPage.originalColumnHeader')}
              </th>
              <th scope="col" className="p-4 font-semibold text-gray-700">
                {t('categorizationPage.classificationHeader')}
              </th>
              <th scope="col" className="p-4 font-semibold text-gray-700 w-48">
                {t('categorizationPage.advancedActionsHeader')}
              </th>
            </tr>
          </thead>
          <tbody>
            {colunas.map((coluna, idx) => {
              const mapInfo = mapeamento[coluna] || { tipo: '' };
              const isDemo = mapInfo.tipo === 'demo';
              const selectId = `classification-select-${idx}`;

              return (
                <tr key={coluna} className="border-b border-gray-100 hover:bg-slate-50 transition-colors">
                  <td className="p-4 text-gray-800 font-medium truncate max-w-md" title={coluna}>
                    {coluna}
                  </td>
                  <td className="p-4">
                    <label htmlFor={selectId} className="sr-only">
                      {t('categorizationPage.classificationHeader')}: {coluna}
                    </label>
                    <select
                      id={selectId}
                      value={mapInfo.tipo === 'dim' ? `dim-${mapInfo.valor}` : mapInfo.tipo}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val.startsWith('dim-')) handleMapeamento(coluna, 'dim', val.replace('dim-', ''));
                        else handleMapeamento(coluna, val);
                      }}
                      className={`w-full p-2 border rounded-lg outline-none transition-colors focus:ring-2 focus:ring-sky-400 ${isDemo
                        ? 'bg-sky-100 border-sky-400 text-sky-800'
                        : mapInfo.tipo === 'dim'
                          ? 'bg-sky-100 border-sky-400 text-sky-800'
                          : 'bg-gray-50 border-gray-200 text-gray-700'
                        }`}
                    >
                      <option value="" disabled>
                        {t('categorizationPage.selectClassificationPlaceholder')}
                      </option>
                      <option value="demo">{t('categorizationPage.demographicOption')}</option>
                      <optgroup label={t('categorizationPage.climateDimensionsGroup')}>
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
                        aria-label={`${Object.keys(mapInfo.agrupamentos || {}).length > 0
                          ? t('categorizationPage.editRulesButton')
                          : t('categorizationPage.groupButton')
                          }: ${coluna}`}
                        className="flex items-center justify-center gap-2 px-3 py-1.5 w-full bg-sky-100 hover:bg-sky-200 text-sky-900 rounded-lg text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
                      >
                        <Settings2 size={16} aria-hidden="true" />
                        <span>
                          {Object.keys(mapInfo.agrupamentos || {}).length > 0
                            ? t('categorizationPage.editRulesButton')
                            : t('categorizationPage.groupButton')}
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

      {/* MODAL DE GERENCIAMENTO DE DIMENSÕES */}
      {modalDimensoesAberto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="manage-dimensions-title"
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
        >
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden">
            <div className="p-5 border-b border-gray-200 flex justify-between items-center bg-gray-50">
              <h2 id="manage-dimensions-title" className="text-lg font-bold text-sky-800 flex items-center gap-2">
                <Tags size={20} className="text-sky-800" aria-hidden="true" />
                <span>{t('categorizationPage.manageDimensionsTitle')}</span>
              </h2>
              <button
                type="button"
                onClick={() => setModalDimensoesAberto(false)}
                aria-label={t('categorizationPage.doneButton')}
                className="p-2 text-gray-500 hover:text-gray-700 hover:bg-gray-200 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 bg-white">
              <div className="flex gap-2 mb-6">
                <label htmlFor="new-dimension-input" className="sr-only">
                  {t('categorizationPage.newDimensionPlaceholder')}
                </label>
                <input
                  id="new-dimension-input"
                  type="text"
                  placeholder={t('categorizationPage.newDimensionPlaceholder')}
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
                  <span>{t('categorizationPage.addButton')}</span>
                </button>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-gray-600 uppercase tracking-wider mb-2">
                  {t('categorizationPage.availableDimensionsLabel')}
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
                      title={t('categorizationPage.deleteDimensionTitle')}
                      aria-label={`${t('categorizationPage.deleteDimensionTitle')}: ${dim}`}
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

      {/* MODAL DE AGRUPAMENTO */}
      {modalAberto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="group-answers-title"
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
        >
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="p-5 border-b border-gray-200 flex justify-between items-center bg-gray-50">
              <div>
                <h2 id="group-answers-title" className="text-lg font-bold text-gray-800">
                  {t('categorizationPage.groupAnswersTitle')}
                </h2>
                <p className="text-sm text-gray-500">
                  {t('categorizationPage.variableLabel', { column: colunaEmEdicao })}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalAberto(false)}
                aria-label={t('categorizationPage.doneButton')}
                className="p-2 text-gray-500 hover:text-gray-700 hover:bg-gray-200 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto flex-1">
              <div className="flex items-start gap-3 p-3 bg-sky-100 text-sky-900 rounded-lg mb-6 text-sm">
                <AlertCircle size={20} className="shrink-0 mt-0.5" aria-hidden="true" />
                <p>{t('categorizationPage.groupHelpText')}</p>
              </div>
              <div className="space-y-3">
                {valoresUnicos.map((valorOriginal, index) => {
                  const valorAtual = mapeamento[colunaEmEdicao]?.agrupamentos?.[valorOriginal] || '';
                  const groupInputId = `group-answer-${index}`;

                  return (
                    <div
                      key={valorOriginal}
                      className="flex items-center gap-4 bg-gray-50 p-3 rounded-lg border border-gray-100"
                    >
                      <div className="flex-1 truncate font-medium text-gray-700" title={valorOriginal}>
                        {valorOriginal}
                      </div>
                      <span className="text-gray-500 shrink-0" aria-hidden="true">
                        ➜
                      </span>
                      <div className="flex-1">
                        <label htmlFor={groupInputId} className="sr-only">
                          {valorOriginal} — {t('categorizationPage.keepOriginalPlaceholder')}
                        </label>
                        <input
                          id={groupInputId}
                          type="text"
                          placeholder={t('categorizationPage.keepOriginalPlaceholder')}
                          value={valorAtual}
                          onChange={(e) => atualizarAgrupamento(valorOriginal, e.target.value)}
                          className="w-full p-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-sky-800 outline-none text-sm"
                        />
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
                {t('categorizationPage.doneButton')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}