import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Home, Database, Eraser, Tags, Cpu, BarChart3,
  SlidersHorizontal, ShieldCheck, ArrowRight
} from 'lucide-react';

const ETAPAS = [
  { path: '/dados', menu: 'menu.data', texto: 'homePage.steps.data', icon: Database },
  { path: '/limpeza', menu: 'menu.clean', texto: 'homePage.steps.clean', icon: Eraser },
  { path: '/categorizacao', menu: 'menu.categorize', texto: 'homePage.steps.categorize', icon: Tags },
  { path: '/processamento', menu: 'menu.process', texto: 'homePage.steps.process', icon: Cpu },
  { path: '/resultados', menu: 'menu.results', texto: 'homePage.steps.results', icon: BarChart3 },
];

export default function Inicio() {
  const { t } = useTranslation();

  return (
    <div className="max-w-4xl space-y-8 text-gray-700 leading-relaxed">
      <header className="space-y-3">
        <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
          <Home className="shrink-0 text-sky-700" aria-hidden="true" />
          {t('homePage.title')}
        </h1>
        <p className="text-lg">{t('homePage.intro')}</p>
      </header>

      <section aria-labelledby="inicio-finalidade" className="space-y-3">
        <h2 id="inicio-finalidade" className="text-lg font-semibold text-gray-800">
          {t('homePage.purposeTitle')}
        </h2>
        <p>{t('homePage.purposeContext')}</p>
        <p>{t('homePage.purposeAnalysis')}</p>
        <p>{t('homePage.purposeLimits')}</p>
      </section>

      <section aria-labelledby="inicio-origem" className="space-y-3">
        <h2 id="inicio-origem" className="text-lg font-semibold text-gray-800">
          {t('homePage.originTitle')}
        </h2>
        <p>{t('homePage.originProduct')}</p>
        <p>{t('homePage.originResearch')}</p>
        <p>{t('homePage.originMotivation')}</p>
      </section>

      <section aria-labelledby="inicio-etapas" className="space-y-3">
        <h2 id="inicio-etapas" className="text-lg font-semibold text-gray-800">
          {t('homePage.stepsTitle')}
        </h2>
        <ol className="border border-slate-200 rounded-xl divide-y divide-slate-200">
          {ETAPAS.map(({ path, menu, texto, icon: Icone }) => (
            <li key={path} className="flex items-start gap-3 p-4">
              <Icone size={20} className="shrink-0 mt-1 text-sky-700" aria-hidden="true" />
              <p>
                <Link to={path} className="font-semibold text-sky-800 hover:underline">
                  {t(menu)}
                </Link>
                : {t(texto)}
              </p>
            </li>
          ))}
        </ol>
      </section>

      <div className="grid gap-8 md:grid-cols-2">
        <section aria-labelledby="inicio-flexibilidade" className="space-y-3">
          <h2
            id="inicio-flexibilidade"
            className="text-lg font-semibold text-gray-800 flex items-center gap-2"
          >
            <SlidersHorizontal size={20} className="text-sky-700" aria-hidden="true" />
            {t('homePage.flexibilityTitle')}
          </h2>
          <p>{t('homePage.flexibilityText')}</p>
        </section>

        <section aria-labelledby="inicio-sigilo" className="space-y-3">
          <h2
            id="inicio-sigilo"
            className="text-lg font-semibold text-gray-800 flex items-center gap-2"
          >
            <ShieldCheck size={20} className="text-sky-700" aria-hidden="true" />
            {t('homePage.privacyTitle')}
          </h2>
          <p>{t('homePage.privacyText')}</p>
        </section>
      </div>

      <section
        aria-labelledby="inicio-comecar"
        className="bg-sky-50 border border-sky-100 rounded-xl p-6 space-y-4"
      >
        <h2 id="inicio-comecar" className="text-lg font-semibold text-gray-800">
          {t('homePage.startTitle')}
        </h2>
        <p>{t('homePage.startText')}</p>
        <Link
          to="/dados"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-800 text-white font-medium hover:bg-sky-900 transition-colors"
        >
          {t('homePage.startButton')}
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
      </section>
    </div>
  );
}
