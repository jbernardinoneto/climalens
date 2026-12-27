//ClimaLens - versão 1.0.0
import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  BookOpen, FileSpreadsheet, FileDown, Database, Eraser, Tags, Cpu, BarChart3,
  Save, Info, ArrowRight, ChevronDown
} from 'lucide-react';

// Arquivos guardados em public/exemplos/
const EXEMPLOS = [
  { id: 'raw', arquivo: 'ClimaLens_Repositorio_Exemplo.csv' },
  { id: 'processed', arquivo: 'ClimaLens_Repositorio_Exemplo_Processado.csv' },
];

const ETAPAS = [
  { id: 'data', path: '/dados', menu: 'menu.data', icon: Database },
  { id: 'clean', path: '/limpeza', menu: 'menu.clean', icon: Eraser },
  { id: 'categorize', path: '/categorizacao', menu: 'menu.categorize', icon: Tags },
  { id: 'process', path: '/processamento', menu: 'menu.process', icon: Cpu },
  { id: 'results', path: '/resultados', menu: 'menu.results', icon: BarChart3 },
];

// Mostra em negrito os nomes de botões e campos, escritos entre “aspas” no i18n
function Texto({ children }) {
  return String(children)
    .split(/“([^”]+)”/)
    .map((parte, i) =>
      i % 2 === 1 ? (
        <strong key={i} className="font-semibold text-gray-900">
          {parte}
        </strong>
      ) : (
        parte
      )
    );
}

function Lista({ itens, numerada = false }) {
  const Marcador = numerada ? 'ol' : 'ul';
  return (
    <Marcador
      className={`${numerada ? 'list-decimal' : 'list-disc'} pl-6 space-y-2 marker:text-sky-800 marker:font-semibold`}
    >
      {itens.map((item, i) => (
        <li key={i} className="pl-1">
          <Texto>{item}</Texto>
        </li>
      ))}
    </Marcador>
  );
}

function Aviso({ children }) {
  return (
    <div className="flex items-start gap-3 p-4 bg-sky-50 border border-sky-100 rounded-xl">
      <Info size={18} className="shrink-0 mt-1 text-sky-800" aria-hidden="true" />
      <p>
        <Texto>{children}</Texto>
      </p>
    </div>
  );
}

export default function Instrucoes() {
  const { t } = useTranslation();
  const titulosRef = useRef({});

  const lista = (chave) => t(`instructionsPage.${chave}`, { returnObjects: true });

  // As rotas usam "#", então o sumário rola a página por código, e não por âncoras
  const irPara = (id) => {
    const titulo = titulosRef.current[id];
    titulo?.scrollIntoView({ block: 'start' });
    titulo?.focus({ preventScroll: true });
  };

  const propsTitulo = (id) => ({
    id: `instrucoes-${id}`,
    ref: (el) => {
      titulosRef.current[id] = el;
    },
    tabIndex: -1,
    className:
      'text-left text-lg font-semibold text-gray-800 flex items-center gap-2 scroll-mt-6 outline-none',
  });

  const tituloEtapa = (indice, menu) =>
    t('instructionsPage.stepTitle', { number: indice + 1, name: t(menu) });

  const sumario = [
    { id: 'before', rotulo: t('instructionsPage.beforeTitle') },
    { id: 'examples', rotulo: t('instructionsPage.examplesTitle') },
    ...ETAPAS.map(({ id, menu }, i) => ({ id, rotulo: tituloEtapa(i, menu) })),
    { id: 'backup', rotulo: t('instructionsPage.backupTitle') },
    { id: 'help', rotulo: t('instructionsPage.helpTitle') },
  ];

  return (
    <div className="space-y-10 text-gray-700 leading-relaxed text-justify hyphens-auto">
      <header className="space-y-3">
        <h1 className="text-left text-2xl font-bold text-gray-800 flex items-center gap-2">
          <BookOpen className="shrink-0 text-sky-800" aria-hidden="true" />
          {t('menu.instructions')}
        </h1>
        <p className="text-lg">
          <Texto>{t('instructionsPage.intro')}</Texto>
        </p>
      </header>

      <nav aria-label={t('instructionsPage.summaryLabel')}>
        <ul className="flex flex-wrap gap-2">
          {sumario.map(({ id, rotulo }) => (
            <li key={id}>
              <button
                type="button"
                onClick={() => irPara(id)}
                className="px-3 py-1.5 text-sm font-medium text-sky-800 bg-sky-50 border border-sky-200 rounded-lg hover:bg-sky-100 transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                {rotulo}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <section aria-labelledby="instrucoes-before" className="space-y-3">
        <h2 {...propsTitulo('before')}>
          <FileSpreadsheet size={20} className="shrink-0 text-sky-700" aria-hidden="true" />
          {t('instructionsPage.beforeTitle')}
        </h2>
        <p>{t('instructionsPage.beforeText')}</p>
        <Lista itens={lista('beforeItems')} />
      </section>

      <section aria-labelledby="instrucoes-examples" className="space-y-4">
        <h2 {...propsTitulo('examples')}>
          <FileDown size={20} className="shrink-0 text-sky-700" aria-hidden="true" />
          {t('instructionsPage.examplesTitle')}
        </h2>
        <p>{t('instructionsPage.examplesText')}</p>
        <div className="grid gap-4 md:grid-cols-2">
          {EXEMPLOS.map(({ id, arquivo }) => (
            <div
              key={id}
              className="flex flex-col gap-3 p-5 border border-slate-200 rounded-xl text-left"
            >
              <h3 className="font-semibold text-gray-800">
                {t(`instructionsPage.examples.${id}.title`)}
              </h3>
              <p className="flex-1">
                <Texto>{t(`instructionsPage.examples.${id}.text`)}</Texto>
              </p>
              <a
                href={`${import.meta.env.BASE_URL}exemplos/${arquivo}`}
                download={arquivo}
                className="self-start inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-800 text-white text-sm font-medium hover:bg-sky-900 transition-colors focus:outline-none focus:ring-2 focus:ring-sky-400 focus:ring-offset-1"
              >
                <FileDown size={16} className="shrink-0" aria-hidden="true" />
                {t(`instructionsPage.examples.${id}.button`)}
              </a>
            </div>
          ))}
        </div>

        <details className="group border border-slate-200 rounded-xl">
          <summary className="flex items-center gap-2 px-5 py-3 cursor-pointer text-left font-semibold text-gray-800 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
            <span className="flex-1">{t('instructionsPage.exampleGuideTitle')}</span>
            <ChevronDown
              size={18}
              className="shrink-0 text-sky-800 transition-transform group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <div className="px-5 pb-5 space-y-4">
            <Lista numerada itens={lista('exampleGuideItems')} />
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left border border-slate-200">
                <caption className="sr-only">{t('instructionsPage.exampleGuideTitle')}</caption>
                <thead className="bg-gray-50 text-gray-800">
                  <tr>
                    <th scope="col" className="px-4 py-2">
                      {t('instructionsPage.exampleColumnsHeader')}
                    </th>
                    <th scope="col" className="px-4 py-2">
                      {t('categorizationPage.classificationHeader')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {lista('exampleRows').map(({ columns, classification }) => (
                    <tr key={columns} className="border-t border-slate-200">
                      <td className="px-4 py-2">{columns}</td>
                      <td className="px-4 py-2">{classification}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </details>
      </section>

      {ETAPAS.map(({ id, path, menu, icon: Icone }, i) => (
        <section key={id} aria-labelledby={`instrucoes-${id}`} className="space-y-3">
          <h2 {...propsTitulo(id)}>
            <Icone size={20} className="shrink-0 text-sky-700" aria-hidden="true" />
            {tituloEtapa(i, menu)}
          </h2>
          <p>
            <Texto>{t(`instructionsPage.steps.${id}.text`)}</Texto>
          </p>
          <Lista numerada itens={lista(`steps.${id}.items`)} />
          <Aviso>{t(`instructionsPage.steps.${id}.note`)}</Aviso>
          <Link
            to={path}
            className="inline-flex items-center gap-1.5 font-medium text-sky-800 hover:underline"
          >
            {t('instructionsPage.openPage', { name: t(menu) })}
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </section>
      ))}

      <section aria-labelledby="instrucoes-backup" className="space-y-3">
        <h2 {...propsTitulo('backup')}>
          <Save size={20} className="shrink-0 text-sky-700" aria-hidden="true" />
          {t('instructionsPage.backupTitle')}
        </h2>
        <p>{t('instructionsPage.backupText')}</p>
        <Lista numerada itens={lista('backupItems')} />
        <Aviso>{t('instructionsPage.backupNote')}</Aviso>
      </section>

      <section aria-labelledby="instrucoes-help" className="space-y-3">
        <h2 {...propsTitulo('help')}>
          <Info size={20} className="shrink-0 text-sky-700" aria-hidden="true" />
          {t('instructionsPage.helpTitle')}
        </h2>
        <dl className="border border-slate-200 rounded-xl divide-y divide-slate-200">
          {lista('helpItems').map(({ problem, solution }) => (
            <div key={problem} className="p-4 space-y-1">
              <dt className="text-left font-semibold text-gray-800">{problem}</dt>
              <dd>
                <Texto>{solution}</Texto>
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
