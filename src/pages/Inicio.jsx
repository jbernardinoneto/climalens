//ClimaLens - versão 1.0.0
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Home, Database, Eraser, Tags, Cpu, BarChart3,
  SlidersHorizontal, ShieldCheck, ArrowRight, BookOpen
} from 'lucide-react';
import logo from '../assets/logo.png';

const ETAPAS = [
  { path: '/dados', menu: 'menu.data', texto: 'homePage.steps.data', icon: Database },
  { path: '/limpeza', menu: 'menu.clean', texto: 'homePage.steps.clean', icon: Eraser },
  { path: '/categorizacao', menu: 'menu.categorize', texto: 'homePage.steps.categorize', icon: Tags },
  { path: '/processamento', menu: 'menu.process', texto: 'homePage.steps.process', icon: Cpu },
  { path: '/resultados', menu: 'menu.results', texto: 'homePage.steps.results', icon: BarChart3 },
];

// Nomes que viram link para o Currículo Lattes onde aparecem no texto
const CURRICULOS = {
  'Jorge Bernardino de Sousa Neto': 'https://busca-cv-lattes.cnpq.br/curriculo/9931503249731680',
  'Darlene Teixeira Castro': 'https://busca-cv-lattes.cnpq.br/curriculo/8766578585291045',
};

function TextoComCurriculos({ texto, aviso }) {
  const partes = texto.split(new RegExp(`(${Object.keys(CURRICULOS).join('|')})`));
  return partes.map((parte, i) =>
    CURRICULOS[parte] ? (
      <a
        key={i}
        href={CURRICULOS[parte]}
        target="_blank"
        rel="noopener noreferrer"
        className="text-sky-800 underline hover:text-sky-900"
      >
        {parte}
        <span className="sr-only"> {aviso}</span>
      </a>
    ) : (
      parte
    )
  );
}

export default function Inicio() {
  const { t } = useTranslation();

  return (
    <div className="space-y-8 text-gray-700 leading-relaxed text-justify hyphens-auto">
      <header className="space-y-3">
        <img src={logo} alt="Logo" width="253" className="block mx-auto mb-4" />
        <h1 className="text-left text-2xl font-bold text-gray-800 flex items-center gap-2">
          
            <Home className="shrink-0 text-sky-700" aria-hidden="true" />
            {t('homePage.title')}          
        </h1>
        <p className="text-lg">{t('homePage.intro')}</p>
      </header>

      <section aria-labelledby="inicio-finalidade" className="space-y-3">
        <h2 id="inicio-finalidade" className="text-left text-lg font-semibold text-gray-800">
          {t('homePage.purposeTitle')}
        </h2>
        <p>{t('homePage.purposeContext')}</p>
        <p>{t('homePage.purposeAnalysis')}</p>
        <p>{t('homePage.purposeLimits')}</p>
      </section>

      <section aria-labelledby="inicio-origem" className="space-y-3">
        <h2 id="inicio-origem" className="text-left text-lg font-semibold text-gray-800">
          {t('homePage.originTitle')}
        </h2>
        <p>
          <TextoComCurriculos texto={t('homePage.originProduct')} aviso={t('layout.opensInNewTab')} />
        </p>
        <p>
          <TextoComCurriculos texto={t('homePage.originResearch')} aviso={t('layout.opensInNewTab')} />
        </p>
        <p>{t('homePage.originMotivation')}</p>
      </section>

      <section aria-labelledby="inicio-etapas" className="space-y-3">
        <h2 id="inicio-etapas" className="text-left text-lg font-semibold text-gray-800">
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
            className="text-left text-lg font-semibold text-gray-800 flex items-center gap-2"
          >
            <SlidersHorizontal size={20} className="text-sky-700" aria-hidden="true" />
            {t('homePage.flexibilityTitle')}
          </h2>
          <p>{t('homePage.flexibilityText')}</p>
        </section>

        <section aria-labelledby="inicio-sigilo" className="space-y-3">
          <h2
            id="inicio-sigilo"
            className="text-left text-lg font-semibold text-gray-800 flex items-center gap-2"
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
        <h2 id="inicio-comecar" className="text-left text-lg font-semibold text-gray-800">
          {t('homePage.startTitle')}
        </h2>
        <p>{t('homePage.startText')}</p>
        <div className="flex flex-wrap gap-3">
          <Link
            to="/dados"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-800 text-white font-medium hover:bg-sky-900 transition-colors"
          >
            {t('homePage.startButton')}
            <ArrowRight size={18} aria-hidden="true" />
          </Link>
          <Link
            to="/instrucoes"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white border border-sky-800 text-sky-800 font-medium hover:bg-sky-100 transition-colors"
          >
            <BookOpen size={18} aria-hidden="true" />
            {t('menu.instructions')}
          </Link>
        </div>
      </section>
    </div>
  );
}
