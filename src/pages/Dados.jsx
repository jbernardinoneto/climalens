import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { Database, FileUp, Trash2, FileSpreadsheet } from 'lucide-react';

export default function Dados() {
  const { t, i18n } = useTranslation();
  const [nomeRepositorio, setNomeRepositorio] = useState('');
  const [arquivo, setArquivo] = useState(null);
  const [carregando, setCarregando] = useState(false);

  // Estados para edição inline do título do repositório
  const [editandoId, setEditandoId] = useState(null);
  const [novoNome, setNovoNome] = useState("");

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

          // Converte automaticamente para um Array de Objetos JSON
          const jsonDados = XLSX.utils.sheet_to_json(worksheet);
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
        complete: (results) => resolve(results.data),
        error: (error) => reject(error)
      });
    });
  };

  const handleSalvarDados = async () => {
    if (!arquivo || !nomeRepositorio.trim()) return;
    setCarregando(true);

    try {
      let jsonDados = [];
      const extensao = arquivo.name.split('.').pop().toLowerCase();

      if (extensao === 'csv') {
        jsonDados = await processarCSV(arquivo);
      } else if (extensao === 'xlsx') {
        jsonDados = await processarExcel(arquivo);
      } else {
        alert(t('dataPage.unsupportedFormatAlert'));
        setCarregando(false);
        return;
      }

      // Salva no IndexedDB
      await db.datasets.add({
        nome: nomeRepositorio.trim(),
        dados: jsonDados,
        dataCriacao: new Date().toISOString()
      });

      // Limpa os campos após salvar
      setNomeRepositorio('');
      setArquivo(null);
      document.getElementById('file-upload').value = '';
    } catch (error) {
      console.error("Erro ao processar arquivo:", error);
      alert(t('dataPage.readErrorAlert'));
    } finally {
      setCarregando(false);
    }
  };

  const deletarDataset = async (id) => {
    if (window.confirm(t('dataPage.confirmDelete'))) {
      await db.datasets.delete(id);
    }
  };

  // Função para gravar o novo nome do repositório no IndexedDB
  const salvarNovoNome = async (id, nomeOriginal) => {
    if (novoNome.trim() !== "" && novoNome.trim() !== nomeOriginal) {
      await db.datasets.update(id, { nome: novoNome.trim() });
    }
    setEditandoId(null);
  };

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
        <Database className="text-sky-800" /> {t('menu.data', 'Dados')}
      </h1>

      {/* Sessão de Upload */}
      <div className="bg-gray-50 p-6 rounded-xl border border-gray-200">
        <h2 className="text-lg font-semibold text-gray-700 mb-4">{t('dataPage.uploadTitle')}</h2>
        <div className="flex flex-col md:flex-row gap-4 items-end">
          <div className="flex-1 w-full">
            <label className="block text-sm font-medium text-gray-700 mb-1">
              {t('dataPage.repoNameLabel')}
            </label>
            <input
              type="text"
              value={nomeRepositorio}
              onChange={(e) => setNomeRepositorio(e.target.value)}
              placeholder={t('dataPage.repoNamePlaceholder')}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-sky-400 focus:border-sky-400 outline-none transition-all"
            />
          </div>

          <div className="flex-1 w-full">
            <label className="block text-sm font-medium text-gray-700 mb-1">
              {t('dataPage.fileLabel')}
            </label>
            <input
              id="file-upload"
              type="file"
              accept=".csv, .xlsx"
              onChange={(e) => setArquivo(e.target.files[0])}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg bg-white file:mr-4 file:py-1 file:px-3 file:rounded-md file:border-0 file:text-sm file:font-semibold file:bg-sky-100 file:text-sky-1000 hover:file:bg-sky-1000"
            />
          </div>

          <button
            onClick={handleSalvarDados}
            disabled={!nomeRepositorio.trim() || !arquivo || carregando}
            className="px-6 py-2 bg-sky-800 text-white font-medium rounded-lg hover:bg-opacity-90 disabled:bg-gray-300 disabled:cursor-not-allowed transition-colors flex items-center gap-2"
          >
            <FileUp size={20} />
            {carregando ? t('dataPage.processingButton') : t('dataPage.saveButton')}
          </button>
        </div>
      </div>

      {/* Lista de Repositórios Salvos */}
      <div>
        <h2 className="text-lg font-semibold text-gray-700 mb-4">{t('dataPage.localReposTitle')}</h2>

        {!datasets ? (
          <p className="text-gray-500">{t('dataPage.loadingList')}</p>
        ) : datasets.length === 0 ? (
          <div className="text-center py-10 bg-white border border-gray-200 rounded-xl border-dashed">
            <FileSpreadsheet className="mx-auto h-12 w-12 text-gray-400 mb-3" />
            <p className="text-gray-500">{t('dataPage.emptyState')}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {datasets.map((dataset) => (
              <div key={dataset.id} className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between">
                <div>
                  {editandoId === dataset.id ? (
                    <input
                      type="text"
                      value={novoNome}
                      onChange={(e) => setNovoNome(e.target.value)}
                      onBlur={() => salvarNovoNome(dataset.id, dataset.nome)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') salvarNovoNome(dataset.id, dataset.nome);
                        if (e.key === 'Escape') setEditandoId(null);
                      }}
                      autoFocus
                      className="w-full font-bold text-gray-800 text-lg bg-transparent border-b-2 border-[#00b4d8] outline-none focus:ring-0 px-0 py-0"
                    />
                  ) : (
                    <h3
                      className="font-bold text-gray-800 text-lg truncate cursor-pointer hover:text-sky-800 transition-colors"
                      title={t('dataPage.clickToRename')}
                      onClick={() => {
                        setEditandoId(dataset.id);
                        setNovoNome(dataset.nome);
                      }}
                    >
                      {dataset.nome}
                    </h3>
                  )}

                  <p className="text-sm text-gray-500 mt-1">
                    {t('dataPage.recordsCount', { count: dataset.dados.length })}
                  </p>
                  <p className="text-xs text-gray-400 mt-1">
                    {t('dataPage.createdAt', {
                      date: new Date(dataset.dataCriacao).toLocaleDateString(i18n.language)
                    })}
                  </p>
                </div>
                <div className="mt-4 flex justify-end">
                  <button
                    onClick={() => deletarDataset(dataset.id)}
                    className="p-2 text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                    title={t('dataPage.deleteRepoTitle')}
                  >
                    <Trash2 size={20} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}