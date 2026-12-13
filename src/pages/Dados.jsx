import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { Database, FileUp, Trash2, FileSpreadsheet, Pencil, CheckCircle } from 'lucide-react';

export default function Dados() {
  const { t, i18n } = useTranslation();
  const [nomeRepositorio, setNomeRepositorio] = useState('');
  const [arquivo, setArquivo] = useState(null);
  const [carregando, setCarregando] = useState(false);
  const [feedback, setFeedback] = useState(null);

  // Estados para edição inline do título do repositório
  const [editandoId, setEditandoId] = useState(null);
  const [novoNome, setNovoNome] = useState('');

  // useLiveQuery atualiza a lista automaticamente sempre que o banco muda
  const datasets = useLiveQuery(() => db.datasets.toArray());

  const processarExcel = (file) => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();

      reader.onload = (e) => {
        try {
          // Lê o arquivo binário
          const data = new Uint8Array(e.target.result);
          const workbook = XLSX.read(data, { type: 'array' });

          // Pega a primeira aba da planilha
          const primeiraAba = workbook.SheetNames[0];
          const worksheet = workbook.Sheets[primeiraAba];

          // Converte para um Array de Objetos JSON.
          // defval: '' garante que TODAS as colunas do cabeçalho existam em todas as linhas,
          // mesmo quando a célula está vazia (sem isso, uma coluna cuja 1ª resposta está
          // em branco some, pois as demais páginas leem as colunas a partir da 1ª linha).
          const linhasBrutas = XLSX.utils.sheet_to_json(worksheet, { defval: '' });

          // Descarta colunas sem título (__EMPTY...) que estejam totalmente vazias,
          // comuns quando a planilha tem formatação além da última coluna usada.
          const colunasSemTituloVazias = Object.keys(linhasBrutas[0] || {}).filter(
            (col) =>
              col.startsWith('__EMPTY') &&
              linhasBrutas.every((linha) => String(linha[col] ?? '').trim() === '')
          );
          const jsonDados = colunasSemTituloVazias.length
            ? linhasBrutas.map((linha) => {
                const limpa = { ...linha };
                colunasSemTituloVazias.forEach((col) => delete limpa[col]);
                return limpa;
              })
            : linhasBrutas;
          resolve(jsonDados);
        } catch (error) {
          reject(error);
        }
      };

      reader.onerror = (error) => reject(error);
      reader.readAsArrayBuffer(file);
    });
  };

  const processarCSV = (file) => {
    return new Promise((resolve, reject) => {
      Papa.parse(file, {
        header: true,
        skipEmptyLines: true,
        // Remove o BOM UTF-8 do primeiro cabeçalho para garantir a leitura exata da chave
        transformHeader: (header) => header.replace(/^\uFEFF/, '').trim(),
        complete: (results) => resolve(results.data),
        error: (error) => reject(error),
      });
    });
  };

  const extrairBackupClimaLens = (linhasCSV) => {
    if (!Array.isArray(linhasCSV) || linhasCSV.length === 0) return null;

    const primeiraLinha = linhasCSV[0];
    if (!('chave' in primeiraLinha) || !('valor_json' in primeiraLinha)) {
      return null;
    }

    const reconstruido = {};
    for (const linha of linhasCSV) {
      if (!linha.chave) continue;
      reconstruido[linha.chave] = JSON.parse(linha.valor_json);
    }

    if (reconstruido._meta?.formato !== 'climalens_json_csv') {
      return null;
    }

    const { _meta, id, ...dadosDoRepositorio } = reconstruido;
    if (!Array.isArray(dadosDoRepositorio.dados)) {
      throw new Error('Backup inválido: campo "dados" ausente ou corrompido.');
    }

    return dadosDoRepositorio;
  };

  const handleSalvarDados = async (e) => {
    e.preventDefault();
    if (!arquivo || !nomeRepositorio.trim()) return;
    setCarregando(true);
    setFeedback(null);

    try {
      const extensao = arquivo.name.split('.').pop().toLowerCase();
      let backupRestaurado = null;
      let jsonDados = [];

      if (extensao === 'csv') {
        const linhasCSV = await processarCSV(arquivo);
        backupRestaurado = extrairBackupClimaLens(linhasCSV);
        if (!backupRestaurado) {
          jsonDados = linhasCSV;
        }
      } else if (extensao === 'xlsx') {
        jsonDados = await processarExcel(arquivo);
      } else {
        setFeedback({ type: 'error', message: t('dataPage.unsupportedFormatAlert') });
        setCarregando(false);
        return;
      }

      if (backupRestaurado) {
        // Restaura o repositório completo (dados, limpeza, categorização e processamento)
        await db.datasets.add({
          ...backupRestaurado,
          nome: nomeRepositorio.trim(),
          dataCriacao: backupRestaurado.dataCriacao || new Date().toISOString(),
        });

        setFeedback({
          type: 'success',
          message: t('dataPage.restoreBackupSuccessAlert', {
            defaultValue:
              'Backup completo restaurado com sucesso (limpeza, categorização e resultados incluídos).',
          }),
        });
      } else {
        // Fluxo padrão para planilhas comuns
        await db.datasets.add({
          nome: nomeRepositorio.trim(),
          dados: jsonDados,
          dataCriacao: new Date().toISOString(),
        });

        setFeedback({
          type: 'success',
          message: t('dataPage.saveSuccessAlert', {
            defaultValue: 'Repositório salvo com sucesso.',
          }),
        });
      }

      // Limpa os campos após salvar
      setNomeRepositorio('');
      setArquivo(null);
      const fileInput = document.getElementById('file-upload');
      if (fileInput) fileInput.value = '';
    } catch (error) {
      console.error(error);
      setFeedback({ type: 'error', message: t('dataPage.readErrorAlert') });
    } finally {
      setCarregando(false);
    }
  };

  const deletarDataset = async (id, nome) => {
    const confirmMessage = t('dataPage.confirmDeleteWithName', {
      name: nome,
      defaultValue: t('dataPage.confirmDelete'),
    });
    if (window.confirm(confirmMessage)) {
      await db.datasets.delete(id);
      setFeedback({
        type: 'success',
        message: t('dataPage.deleteSuccessAlert', {
          defaultValue: 'Repositório removido.',
        }),
      });
    }
  };

  // Função para gravar o novo nome do repositório no IndexedDB
  const salvarNovoNome = async (id, nomeOriginal) => {
    if (novoNome.trim() !== '' && novoNome.trim() !== nomeOriginal) {
      await db.datasets.update(id, { nome: novoNome.trim() });
    }
    setEditandoId(null);
  };

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
        <Database className="text-sky-800" aria-hidden="true" />
        <span>{t('menu.data')}</span>
      </h1>

      {/* Sessão de Upload */}
      <section
        aria-labelledby="upload-section-title"
        className="bg-gray-50 p-6 rounded-xl border border-gray-200"
      >
        <h2 id="upload-section-title" className="text-lg font-semibold text-gray-700 mb-4">
          {t('dataPage.uploadTitle')}
        </h2>

        {feedback && (
          <div
            role={feedback.type === 'error' ? 'alert' : 'status'}
            aria-live="polite"
            className={`mb-4 px-4 py-3 rounded-lg text-sm font-medium border ${
              feedback.type === 'error'
                ? 'bg-red-50 text-red-800 border-red-200'
                : 'bg-sky-50 text-sky-800 border-sky-200'
            }`}
          >
            {feedback.message}
          </div>
        )}

        <form onSubmit={handleSalvarDados} className="flex flex-col md:flex-row gap-4 items-end">
          <div className="flex-1 w-full">
            <label htmlFor="repo-name" className="block text-sm font-medium text-gray-700 mb-1">
              {t('dataPage.repoNameLabel')}
            </label>
            <input
              id="repo-name"
              type="text"
              value={nomeRepositorio}
              onChange={(e) => setNomeRepositorio(e.target.value)}
              placeholder={t('dataPage.repoNamePlaceholder')}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-sky-400 focus:border-sky-400 outline-none transition-all"
            />
          </div>

          <div className="flex-1 w-full">
            <label htmlFor="file-upload" className="block text-sm font-medium text-gray-700 mb-1">
              {t('dataPage.fileLabel')}
            </label>
            <input
              id="file-upload"
              type="file"
              accept=".csv, .xlsx"
              onChange={(e) => setArquivo(e.target.files?.[0] || null)}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg bg-white file:mr-4 file:py-1 file:px-3 file:rounded-md file:border-0 file:text-sm file:font-semibold file:bg-sky-100 file:text-sky-900 hover:file:bg-sky-200"
            />
          </div>

          <button
            type="submit"
            disabled={!nomeRepositorio.trim() || !arquivo || carregando}
            aria-busy={carregando}
            className="px-6 py-2 bg-sky-800 text-white font-medium rounded-lg hover:bg-sky-900 disabled:bg-gray-300 disabled:text-gray-600 disabled:cursor-not-allowed transition-colors flex items-center gap-2"
          >
            <FileUp size={20} aria-hidden="true" />
            <span>{carregando ? t('dataPage.processingButton') : t('dataPage.saveButton')}</span>
          </button>
        </form>
      </section>

      {/* Lista de Repositórios Salvos */}
      <section aria-labelledby="local-repos-title">
        <h2 id="local-repos-title" className="text-lg font-semibold text-gray-700 mb-4">
          {t('dataPage.localReposTitle')}
        </h2>

        <div aria-live="polite">
          {!datasets ? (
            <p className="text-gray-500">{t('dataPage.loadingList')}</p>
          ) : datasets.length === 0 ? (
            <div className="text-center py-10 bg-white border border-gray-200 rounded-xl border-dashed">
              <FileSpreadsheet className="mx-auto h-12 w-12 text-gray-400 mb-3" aria-hidden="true" />
              <p className="text-gray-500">{t('dataPage.emptyState')}</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {datasets.map((dataset) => {
                const etapa = dataset.estadoProcessamento?.resultadosGerais
                  ? t('dataPage.stageProcessed', { defaultValue: 'Processado' })
                  : Object.keys(dataset.estadoCategorizacao?.mapeamento || {}).length > 0
                    ? t('dataPage.stageCategorized', { defaultValue: 'Categorizado' })
                    : dataset.estadoLimpeza
                      ? t('dataPage.stageCleaned', { defaultValue: 'Limpeza feita' })
                      : t('dataPage.stageLoaded', { defaultValue: 'Carregado' });
                const etapaAvancada = Boolean(
                  dataset.estadoProcessamento?.resultadosGerais ||
                    Object.keys(dataset.estadoCategorizacao?.mapeamento || {}).length > 0
                );

                return (
                  <div
                    key={dataset.id}
                    className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm hover:shadow-md hover:border-sky-400 transition-all flex flex-col justify-between"
                  >
                    <div>
                      {editandoId === dataset.id ? (
                        <div>
                          <label htmlFor={`rename-repo-${dataset.id}`} className="sr-only">
                            {t('dataPage.clickToRename')}
                          </label>
                          <input
                            id={`rename-repo-${dataset.id}`}
                            type="text"
                            value={novoNome}
                            onChange={(e) => setNovoNome(e.target.value)}
                            onBlur={() => salvarNovoNome(dataset.id, dataset.nome)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                salvarNovoNome(dataset.id, dataset.nome);
                              }
                              if (e.key === 'Escape') setEditandoId(null);
                            }}
                            autoFocus
                            className="w-full font-bold text-gray-800 text-lg bg-transparent border-b-2 border-sky-500 outline-none focus:ring-0 px-0 py-0"
                          />
                          <p className="text-xs text-gray-500 mt-1">
                            {t('dataPage.renameHint', {
                              defaultValue: 'Enter para salvar, Esc para cancelar.',
                            })}
                          </p>
                        </div>
                      ) : (
                        <h3 className="font-bold text-gray-800 text-lg truncate" title={dataset.nome}>
                          {dataset.nome}
                        </h3>
                      )}

                      <p className="text-sm text-gray-500 mt-1">
                        {t('dataPage.recordsCount', { count: dataset.dados.length })}
                      </p>
                      <p className="text-xs text-gray-400 mt-1">
                        {t('dataPage.createdAt', {
                          date: new Date(dataset.dataCriacao).toLocaleDateString(i18n.language),
                        })}
                      </p>
                    </div>

                    <div className="mt-4 pt-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs min-w-0 ${
                          etapaAvancada ? 'font-medium text-sky-800' : 'text-gray-600'
                        }`}
                      >
                        <CheckCircle
                          size={14}
                          className={`shrink-0 ${etapaAvancada ? 'text-sky-700' : 'text-gray-400'}`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{etapa}</span>
                      </span>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditandoId(dataset.id);
                            setNovoNome(dataset.nome);
                          }}
                          title={t('dataPage.clickToRename')}
                          aria-label={`${t('dataPage.clickToRename')}: ${dataset.nome}`}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-sky-800 hover:bg-sky-900 text-white text-xs font-semibold rounded-lg shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 focus:ring-offset-1"
                        >
                          <Pencil size={14} className="shrink-0" aria-hidden="true" />
                          <span>{t('dataPage.renameButton', { defaultValue: 'Renomear' })}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => deletarDataset(dataset.id, dataset.nome)}
                          title={t('dataPage.deleteRepoTitle')}
                          aria-label={`${t('dataPage.deleteRepoTitle')}: ${dataset.nome}`}
                          className="inline-flex items-center p-1.5 text-red-700 border border-red-200 hover:bg-red-50 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-red-400 focus:ring-offset-1"
                        >
                          <Trash2 size={16} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
