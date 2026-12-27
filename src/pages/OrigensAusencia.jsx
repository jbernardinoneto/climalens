//ClimaLens - versão 1.0.0
import { useTranslation } from 'react-i18next';

const CAMPO_POR_TIPO = {
  branco: 'common.naOriginBlank',
  fora_escala: 'common.naOriginOutOfScale',
  outros_textos: 'common.naOriginOtherTexts',
};

/**
 * Origem das ausências de uma afirmativa, na tela e no PDF. Os textos aparecem como estão na
 * planilha. Resultados de versões do motor anteriores à 4.2.2 não têm esse dado e mostram "—".
 */
export default function OrigensAusencia({ origens }) {
  const { t } = useTranslation();
  if (!origens) return '—';
  if (origens.length === 0) return t('common.naOriginNone');

  return (
    <ul className="space-y-0.5">
      {origens.map(({ tipo, texto, taxa }) => (
        <li key={`${tipo}-${texto ?? ''}`} className="break-words">
          {tipo === 'texto'
            ? t('common.naOriginText', { text: texto })
            : t(CAMPO_POR_TIPO[tipo])}
          : <strong className="font-semibold">{(taxa * 100).toFixed(1)}%</strong>
        </li>
      ))}
    </ul>
  );
}
