import { useState, useRef, useEffect } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Home, Database, Eraser,
  Tags, Cpu, BarChart3, Settings,
  PanelLeftClose, PanelLeft, Check, Globe
} from 'lucide-react';

const LANGUAGES = [
  { code: 'pt', label: 'Português', short: 'PT' },
  { code: 'en', label: 'English', short: 'EN' },
  { code: 'es', label: 'Español', short: 'ES' },
  { code: 'fr', label: 'Français', short: 'FR' },
  { code: 'it', label: 'Italiano', short: 'IT' },
  { code: 'de', label: 'Deutsch', short: 'DE' },
  { code: 'ja', label: '日本語', short: 'JA' },
  { code: 'ko', label: '한국어', short: 'KO' },
  { code: 'zh', label: '中文', short: 'ZH' },
];

export default function Layout() {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const [resetKey, setResetKey] = useState(0);
  const [isExpanded, setIsExpanded] = useState(true);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [popupPos, setPopupPos] = useState({ bottom: 72, left: 12 });
  const settingsBtnRef = useRef(null);
  const settingsRef = useRef(null);
  const currentYear = new Date().getFullYear();

  const currentLangCode = (i18n.language || 'pt').split('-')[0];

  // Mantém o atributo lang do <html> sincronizado com o idioma ativo para leitores de tela
  useEffect(() => {
    document.documentElement.lang = currentLangCode;
  }, [currentLangCode]);

  const handleLanguageChange = (code) => {
    i18n.changeLanguage(code);
    localStorage.setItem('climalens_lng', code);
    setIsSettingsOpen(false);
    settingsBtnRef.current?.focus();
  };

  // Fecha o menu de idiomas ao clicar fora ou pressionar Escape
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (settingsRef.current && !settingsRef.current.contains(event.target)) {
        setIsSettingsOpen(false);
      }
    };

    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && isSettingsOpen) {
        setIsSettingsOpen(false);
        settingsBtnRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isSettingsOpen]);

  const menuItems = [
    { path: '/', name: t('menu.home'), icon: Home },
    { path: '/dados', name: t('menu.data'), icon: Database },
    { path: '/limpeza', name: t('menu.clean'), icon: Eraser },
    { path: '/categorizacao', name: t('menu.categorize'), icon: Tags },
    { path: '/processamento', name: t('menu.process'), icon: Cpu },
    { path: '/resultados', name: t('menu.results'), icon: BarChart3 },
  ];

  const sidebarToggleLabel = isExpanded
    ? t('layout.collapseSidebar', { defaultValue: 'Recolher menu lateral' })
    : t('layout.expandSidebar', { defaultValue: 'Expandir menu lateral' });

  const newWindowNotice = t('layout.opensInNewTab', {
    defaultValue: '(abre em nova janela)'
  });

  return (
    <div className="fixed inset-0 flex bg-slate-50 font-sans text-slate-900 overflow-hidden print:static print:block print:h-auto print:overflow-visible print:bg-white">
      {/* Sidebar Retrátil */}
      <aside
        aria-label={t('layout.sidebarLabel', { defaultValue: 'Barra lateral de navegação' })}
        className={`${isExpanded ? 'w-64' : 'w-20'}
        bg-white border-r border-slate-200 transition-all duration-300 ease-in-out flex flex-col shrink-0 h-full z-20 print:hidden`}
      >
        <div className="mx-auto block shrink-0 pt-2">
          <a
            href="/"
            aria-label={`${t('layout.brandNameAlt')} - ${t('layout.brandHomeAlt')}`}
          >
            <img
              src="public/logo.png"
              alt=""
              aria-hidden="true"
              width="150"
              height="170"
              className="h-auto w-auto max-w-full max-h-28 object-contain"
            />
          </a>
        </div>

        {/* Header da Sidebar */}
        <div className="h-9 shrink-0 flex items-center justify-between px-3 border-b border-slate-100">
          <div
            className={`flex items-center overflow-hidden transition-all duration-300 ${
              isExpanded ? 'w-full opacity-100' : 'w-0 opacity-0'
            }`}
          />
          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            aria-label={sidebarToggleLabel}
            aria-expanded={isExpanded}
            className={`p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors ${
              isExpanded ? '' : 'mx-auto w-full flex justify-center'
            }`}
          >
            {isExpanded ? (
              <PanelLeftClose size={17} aria-hidden="true" />
            ) : (
              <PanelLeft size={17} aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Navegação Principal */}
        <nav
          aria-label={t('layout.mainNavLabel', { defaultValue: 'Navegação principal' })}
          className="flex-1 min-h-0 px-3 py-2 space-y-0.5 overflow-y-auto overflow-x-hidden"
        >
          {menuItems.map((item) => (
            <NavLink
              key={item.path}
              to={item.path}
              onClick={() => {
                if (location.pathname === item.path) {
                  setResetKey((prev) => prev + 1);
                }
              }}
              aria-label={item.name}
              className={({ isActive }) =>
                `group relative flex items-center px-3 py-1.5 text-sm rounded-lg transition-all duration-200 ${
                  isActive
                    ? 'bg-sky-100 text-sky-800 font-medium'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                } ${!isExpanded && 'justify-center'}`
              }
            >
              <item.icon size={17} className="shrink-0" aria-hidden="true" />

              <span
                className={`ml-2.5 whitespace-nowrap transition-all duration-300 ${
                  isExpanded ? 'opacity-100 translate-x-0 block' : 'opacity-0 -translate-x-4 hidden'
                }`}
              >
                {item.name}
              </span>

              {!isExpanded && (
                <div
                  role="tooltip"
                  className="absolute left-full ml-4 px-2.5 py-1.5 bg-slate-800 text-white text-sm font-medium rounded-md shadow-md opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-50 whitespace-nowrap"
                >
                  {item.name}
                  <div className="absolute top-1/2 -left-1 -translate-y-1/2 w-2 h-2 bg-slate-800 rotate-45" />
                </div>
              )}
            </NavLink>
          ))}
        </nav>

        {/* Copyright / Créditos */}
        <div
          className={`shrink-0 text-[11px] leading-tight text-gray-500 text-center transition-all duration-300 overflow-hidden ${
            isExpanded ? 'opacity-100 max-h-40 px-3 py-1.5 block' : 'opacity-0 max-h-0 hidden'
          }`}
        >
          <div className="flex items-center justify-center gap-2">
            <a
              href="http://www.uft.edu.br/"
              aria-label={`${t('layout.uftAlt')} ${newWindowNotice}`}
              target="_blank"
              rel="noopener noreferrer"
              className="p-1 hover:bg-slate-100 rounded-lg transition-colors"
            >
              <img src="public/uft.png" alt="" aria-hidden="true" width="24" />
            </a>
            <a
              href="https://profiap.org.br/"
              aria-label={`${t('layout.profiapAlt')} ${newWindowNotice}`}
              target="_blank"
              rel="noopener noreferrer"
              className="p-1 hover:bg-slate-100 rounded-lg transition-colors"
            >
              <img src="public/profiap.png" alt="" aria-hidden="true" width="40" />
            </a>
          </div>
          <p>
            {t('layout.creditsPrefix', { year: currentYear })}{' '}
            <a
              href="https://github.com/jbernardinoneto/climalens"
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-600 hover:underline"
            >
              {t('layout.openSourceLicense')}
              <span className="sr-only"> {newWindowNotice}</span>
            </a>
            . {t('layout.author')}
          </p>
        </div>

        {/* Configurações / Seletor de Idioma no rodapé */}
        <div ref={settingsRef} className="relative shrink-0 px-3 py-1.5 border-t border-slate-100">
          {isSettingsOpen && (
            <div
              role="menu"
              aria-label={t('menu.settings')}
              style={{
                bottom: `${popupPos.bottom}px`,
                left: `${popupPos.left}px`,
              }}
              className="fixed z-[9999] w-56 bg-white border border-slate-200 rounded-xl shadow-xl py-1.5"
            >
              <div className="px-3 py-1.5 text-xs font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1.5 border-b border-slate-100">
                <Globe size={13} aria-hidden="true" />
                <span>{t('menu.settings')}</span>
              </div>
              <div className="max-h-64 overflow-y-auto py-1">
                {LANGUAGES.map((lang) => {
                  const isSelected = currentLangCode === lang.code;
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isSelected}
                      onClick={() => handleLanguageChange(lang.code)}
                      className={`w-full flex items-center justify-between px-3 py-2 text-sm transition-colors ${
                        isSelected
                          ? 'bg-sky-50 text-sky-800 font-medium'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="text-[11px] font-mono uppercase text-slate-400 w-5"
                        >
                          {lang.short}
                        </span>
                        <span lang={lang.code}>{lang.label}</span>
                      </span>
                      {isSelected && (
                        <Check size={16} className="text-sky-600 shrink-0" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <button
            ref={settingsBtnRef}
            type="button"
            onClick={() => {
              if (!isSettingsOpen && settingsBtnRef.current) {
                const rect = settingsBtnRef.current.getBoundingClientRect();
                setPopupPos({
                  bottom: window.innerHeight - rect.top + 8,
                  left: isExpanded ? rect.left : rect.right + 12,
                });
              }
              setIsSettingsOpen((prev) => !prev);
            }}
            aria-label={t('menu.settings')}
            aria-expanded={isSettingsOpen}
            aria-haspopup="menu"
            className={`w-full group relative flex items-center px-3 py-1.5 text-sm rounded-lg transition-all duration-200 ${
              isSettingsOpen
                ? 'bg-sky-100 text-sky-800 font-medium'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            } ${!isExpanded && 'justify-center'}`}
          >
            <Settings size={17} className="shrink-0" aria-hidden="true" />

            <span
              className={`ml-2.5 whitespace-nowrap transition-all duration-300 flex-1 text-left ${
                isExpanded ? 'opacity-100 translate-x-0 block' : 'opacity-0 -translate-x-4 hidden'
              }`}
            >
              {t('menu.settings')}
            </span>

            {isExpanded && (
              <span
                aria-hidden="true"
                className="text-[11px] font-mono uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-600"
              >
                {currentLangCode}
              </span>
            )}
          </button>
        </div>
      </aside>

      {/* Área de Conteúdo Principal */}
      <main className="relative flex-1 min-w-0 overflow-y-auto print:static print:block print:h-auto print:overflow-visible">
        <div className="p-6 md:p-8 h-full print:p-0 print:h-auto">
          <div className="max-w-7xl mx-auto bg-white rounded-2xl shadow-sm border border-slate-200 p-8 min-h-[calc(100vh-4rem)] print:max-w-none print:shadow-none print:border-0 print:rounded-none print:p-0 print:min-h-0">
            <Outlet key={resetKey} />
          </div>
        </div>
      </main>
    </div>
  );
}