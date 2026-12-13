import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import {
  Eraser,
  ArrowLeft,
  Save,
  FileSpreadsheet,
  CheckSquare,
  CheckCircle,
} from 'lucide-react';

export default function Limpeza() {
  const { t } = useTranslation();
  const datasets = useLiveQuery(() => db.datasets.toArray());

  // Controle de tela e estado do repositório selecionado
  const [datasetAtivo, setDatasetAtivo] = useState(null);
  const [colunasAtivas, setColunasAtivas] = useState({});
  const [linhasAtivas, setLinhasAtivas] = useState({});
  const [salvando, setSalvando] = useState(false);
  const [feedback, setFeedback] = useState(null);

  // Carrega as configurações de limpeza ou cria o padrão (tudo ativado)
  const abrirDataset = (dataset) => {
    const colunas = Object.keys(dataset.dados[0] || {});
    let estadoCols = {};
    let estadoLins = {};

    if (dataset.estadoLimpeza) {
      estadoCols = { ...dataset.estadoLimpeza.colunasAtivas };
      estadoLins = { ...dataset.estadoLimpeza.linhasAtivas };
    } else {
      // Se for a primeira vez, marca tudo como ativo
      colunas.forEach((col) => {
        estadoCols[col] = true;
      });
      dataset.dados.forEach((_, index) => {
        estadoLins[index] = true;
      });
    }

    setColunasAtivas(estadoCols);
    setLinhasAtivas(estadoLins);
    setFeedback(null);
    setDatasetAtivo(dataset);
  };

  const alternarColuna = (coluna) => {
    setColunasAtivas((prev) => ({ ...prev, [coluna]: !prev[coluna] }));
  };

  const alternarLinha = (index) => {
    setLinhasAtivas((prev) => ({ ...prev, [index]: !prev[index] }));
  };

  const salvarLimpeza = async () => {
    setSalvando(true);
    setFeedback(null);
    try {
      const atualizacao = {
        estadoLimpeza: { colunasAtivas, linhasAtivas },
      };

      // Se o dataset já possui mapeamento salvo, remove dele as colunas desmarcadas
      if (datasetAtivo.mapeamento) {
        const mapeamentoAtualizado = {};
        for (const [col, info] of Object.entries(datasetAtivo.mapeamento)) {
          if (colunasAtivas[col] !== false) {
            mapeamentoAtualizado[col] = info;
          }
        }
        atualizacao.mapeamento = mapeamentoAtualizado;
      }

      await db.datasets.update(datasetAtivo.id, atualizacao);

      // Atualiza o estado local para manter consistência caso salve novamente
      setDatasetAtivo((prev) => ({
        ...prev,
        ...atualizacao,
      }));

      setFeedback({ type: 'success', message: t('cleanPage.saveSuccessAlert') });
    } catch (error) {
      console.error(error);
      setFeedback({ type: 'error', message: t('cleanPage.saveErrorAlert') });
    } finally {
      setSalvando(false);
    }
  };

  // Visão 1: Tabela de Edição
  if (datasetAtivo) {
    const colunas = Object.keys(datasetAtivo.dados[0] || {});

    return (
      <div className="space-y-6 flex flex-col h-[80vh]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setDatasetAtivo(null);
              }}
              aria-label={t('cleanPage.backButton', { defaultValue: 'Voltar' })}
              title={t('cleanPage.backButton', { defaultValue: 'Voltar' })}
              className="p-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg transition-colors shrink-0 focus:outline-none focus:ring-2 focus:ring-sky-400"
            >
              <ArrowLeft size={20} aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
                <Eraser className="text-sky-800 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {t('cleanPage.curationTitle', {
                    name: datasetAtivo.nome,
                    defaultValue: datasetAtivo.nome,
                  })}
                </span>
              </h1>
            </div>
          </div>

          <button
            type="button"
            onClick={salvarLimpeza}
            disabled={salvando}
            aria-busy={salvando}
            className="px-6 py-2 bg-sky-800 text-white font-medium rounded-lg hover:bg-sky-900 disabled:bg-gray-300 disabled:text-gray-600 disabled:cursor-not-allowed transition-colors flex items-center gap-2 focus:outline-none focus:ring-2 focus:ring-sky-400"
          >
            <Save size={20} aria-hidden="true" />
            <span>{salvando ? t('cleanPage.savingButton') : t('cleanPage.saveButton')}</span>
          </button>
        </div>

        {feedback && (
          <div
            role={feedback.type === 'error' ? 'alert' : 'status'}
            aria-live="polite"
            className={`px-4 py-3 rounded-lg text-sm font-medium border ${
              feedback.type === 'error'
                ? 'bg-gray-100 text-gray-900 border-gray-400 border-dashed'
                : 'bg-sky-50 text-sky-800 border-sky-200'
            }`}
          >
            {feedback.message}
          </div>
        )}

        {/* Tabela com Scroll */}
        <div className="flex-1 overflow-auto bg-white border border-gray-200 rounded-xl shadow-sm">
          <table className="w-full text-sm text-left whitespace-nowrap">
            <caption className="sr-only">
              {t('cleanPage.curationTitle', { name: datasetAtivo.nome })}
            </caption>
            <thead className="text-xs text-gray-700 bg-gray-50 sticky top-0 z-10 shadow-sm">
              <tr>
                <th
                  scope="col"
                  className="px-4 py-3 border-b border-r border-gray-200 bg-gray-100 w-16 text-center"
                >
                  <span className="sr-only">
                    {t('cleanPage.toggleRowColumnHeader', {
                      defaultValue: 'Ativar ou desativar linha',
                    })}
                  </span>
                  <CheckSquare size={16} className="inline text-gray-600" aria-hidden="true" />
                </th>
                {colunas.map((col) => {
                  const colunaAtiva = colunasAtivas[col] !== false;
                  return (
                    <th
                      key={col}
                      scope="col"
                      className="px-4 py-3 border-b border-gray-200 bg-gray-50"
                    >
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={colunaAtiva}
                          onChange={() => alternarColuna(col)}
                          aria-label={`${col} — ${
                            colunaAtiva
                              ? t('cleanPage.columnEnabledLabel', {
                                  defaultValue: 'Coluna habilitada',
                                })
                              : t('cleanPage.columnDisabledLabel', {
                                  defaultValue: 'Coluna desabilitada',
                                })
                          }`}
                          className="w-4 h-4 accent-sky-800 text-sky-800 rounded border-gray-300 focus:ring-2 focus:ring-sky-800 cursor-pointer"
                        />
                        <span className={!colunaAtiva ? 'line-through text-gray-500' : ''}>
                          {col}
                        </span>
                      </label>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {datasetAtivo.dados.map((linha, index) => {
                const linhaAtiva = linhasAtivas[index] !== false;

                return (
                  <tr
                    key={index}
                    className={`border-b border-gray-100 hover:bg-sky-50 transition-colors ${
                      !linhaAtiva ? 'bg-gray-50 opacity-70' : 'bg-white'
                    }`}
                  >
                    <td className="px-4 py-2 border-r border-gray-200 text-center bg-gray-50 sticky left-0">
                      <input
                        type="checkbox"
                        checked={linhaAtiva}
                        onChange={() => alternarLinha(index)}
                        aria-label={`${t('cleanPage.rowCheckboxLabel', {
                          number: index + 1,
                          defaultValue: 'Linha {{number}}',
                        })}`}
                        className="w-4 h-4 accent-sky-800 text-sky-800 rounded border-gray-300 focus:ring-2 focus:ring-sky-800 cursor-pointer"
                      />
                    </td>
                    {colunas.map((col) => (
                      <td
                        key={col}
                        className={`px-4 py-2 ${
                          colunasAtivas[col] === false ? 'text-gray-400 bg-gray-50' : 'text-gray-700'
                        }`}
                      >
                        {linha[col]}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // Visão 2: Lista de Repositórios
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
        <Eraser className="text-sky-800" aria-hidden="true" />
        <span>{t('menu.clean')}</span>
      </h1>

      <p className="text-gray-600">{t('cleanPage.introDescription')}</p>

      <div aria-live="polite">
        {!datasets ? (
          <p className="text-gray-500">{t('cleanPage.loadingList')}</p>
        ) : datasets.length === 0 ? (
          <div className="text-center py-10 bg-white border border-gray-200 rounded-xl border-dashed">
            <FileSpreadsheet className="mx-auto h-12 w-12 text-gray-400 mb-3" aria-hidden="true" />
            <p className="text-gray-500">{t('cleanPage.emptyState')}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {datasets.map((dataset) => {
              const totalLinhas = dataset.dados.length;
              const totalColunas = Object.keys(dataset.dados[0] || {}).length;
              const jaRevisado = Boolean(dataset.estadoLimpeza);
              const rotuloAbrirTabela = t('cleanPage.openTableWithName', {
                name: dataset.nome,
                defaultValue: `${t('cleanPage.openTable', {
                  defaultValue: 'Abrir tabela',
                })}: ${dataset.nome}`,
              });

              return (
                <div
                  key={dataset.id}
                  className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm hover:shadow-md hover:border-sky-400 transition-all flex flex-col justify-between"
                >
                  <div>
                    <h2
                      className="font-bold text-gray-800 text-lg truncate"
                      title={dataset.nome}
                    >
                      {dataset.nome}
                    </h2>
                    <p className="text-sm text-gray-500 mt-1">
                      {t('cleanPage.totalRows', { count: totalLinhas })} •{' '}
                      {t('cleanPage.totalColumns', { count: totalColunas })}
                    </p>
                  </div>

                  <div className="mt-4 pt-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3">
                    {jaRevisado ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-800 min-w-0">
                        <CheckCircle
                          size={14}
                          className="shrink-0 text-sky-700"
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {t('cleanPage.curatedBadge', { defaultValue: 'Curadoria salva' })}
                        </span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs text-gray-500 min-w-0">
                        <FileSpreadsheet
                          size={14}
                          className="shrink-0 text-gray-400"
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {t('cleanPage.originalBadge', { defaultValue: 'Base original' })}
                        </span>
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => abrirDataset(dataset)}
                      aria-label={rotuloAbrirTabela}
                      title={rotuloAbrirTabela}
                      className="inline-flex items-center gap-1.5 max-w-full px-3.5 py-1.5 bg-sky-800 hover:bg-sky-900 text-white text-xs font-semibold rounded-lg shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 focus:ring-offset-1"
                    >
                      <Eraser size={14} className="shrink-0" aria-hidden="true" />
                      <span className="truncate">{rotuloAbrirTabela}</span>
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