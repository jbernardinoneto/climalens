//ClimaLens - versão 1.0.0
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Legend,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  Radar,
} from 'recharts';
import OrigensAusencia from './OrigensAusencia';
import { traduzirRegra, traduzirTextoMotor } from './textosMotor';

/**
 * Relatório dos resultados em layout sequencial, próprio para PDF (A4 em pé).
 *
 * Tudo o que na página depende de clique (abas, seleção de grupo, seleção de variável,
 * medianas/médias, blocos recolhidos) aparece aberto, um bloco após o outro, na largura da página.
 *
 * O componente é montado só durante a geração: fica fora da área visível da tela, abre a janela de
 * impressão do navegador ("Salvar como PDF") e avisa o fim por `onConcluir`.
 */

// Endereço público do ClimaLens, ex.: 'www.exemplo.com.br'. Vazio, a linha do link não aparece no PDF.
const ENDERECO_SISTEMA = 'https://jbernardinoneto.github.io/climalens';
// Imagens da pasta public/, as mesmas do menu lateral
const LOGO = `${import.meta.env.BASE_URL}src/assets/logo.png`;
const LOGO_UFT = `${import.meta.env.BASE_URL}src/assets/uft.png`;
const LOGO_PROFIAP = `${import.meta.env.BASE_URL}src/assets/profiap.png`;
const REPOSITORIO_CODIGO = 'https://github.com/jbernardinoneto/climalens';

const LARGURA = 700; // largura útil do A4 (210 mm menos margens), em pixels
const MAX_COLUNAS = 6; // colunas de valores por tabela; acima disso, a tabela é dividida
const LIMITE_CONTRASTES = 12; // mesmo limite da página de Resultados

const CSS_RELATORIO = `
  @page { size: A4 portrait; margin: 14mm 12mm; }
  #relatorio-pdf { width: ${LARGURA}px; background: #fff; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  #relatorio-pdf .bloco { break-inside: avoid; }
  #relatorio-pdf .secao, #relatorio-pdf .nova-pagina { break-before: page; }
  #relatorio-pdf h2, #relatorio-pdf h3, #relatorio-pdf h4 { break-after: avoid; }
  #relatorio-pdf tr { break-inside: avoid; }
  #relatorio-pdf thead { display: table-header-group; }
  #relatorio-pdf td, #relatorio-pdf th { overflow-wrap: break-word; hyphens: auto; }
  @media screen {
    #relatorio-pdf { position: absolute; top: 0; left: -10000px; }
  }
  @media print {
    html, body { height: auto !important; overflow: visible !important; background: #fff !important; }
    body > *:not(#relatorio-pdf) { display: none !important; }
    #relatorio-pdf { width: 100%; }
  }
`;

const ouTraco = (valor) => (valor === null || valor === undefined || valor === '' ? '—' : valor);

function formatarNumero(valor, casas = 2) {
  if (valor === null || valor === undefined || Number.isNaN(Number(valor))) return '—';
  return Number(valor).toFixed(casas);
}

function formatarP(t, valor) {
  if (valor === null || valor === undefined) return '—';
  return Number(valor) < 0.001 ? t('resultsPage.pValueLessThan') : Number(valor).toFixed(3);
}

function formatarSinal(valor, casas = 2) {
  return `${valor > 0 ? '+' : ''}${formatarNumero(valor, casas)}`;
}

const formatarPct = (valor) => `${((valor || 0) * 100).toFixed(1)}%`;

/** Mesmas faixas do worker; usada quando o resultado foi gerado por uma versão anterior. */
function rotuloSilhueta(t, valor, classificacao) {
  if (classificacao?.rotulo) return traduzirTextoMotor(t, classificacao.rotulo);
  if (valor === null || valor === undefined) return t('engineTexts.silhouetteNotCalculated');
  const v = Math.round(Number(valor) * 100) / 100;
  if (v >= 0.71) return t('engineTexts.silhouetteStrong');
  if (v >= 0.51) return t('engineTexts.silhouetteReasonable');
  if (v >= 0.26) return t('engineTexts.silhouetteWeak');
  return t('engineTexts.silhouetteNone');
}

function descreverGrupo(t, grupo) {
  return (
    traduzirRegra(t, grupo.regra_definicao) ||
    (grupo.marcadores_demograficos_super_representados || [])
      .map((m) => `${m.variavel}: ${m.categoria}`)
      .join(', ') ||
    t('common.crossProfile')
  );
}

const grauDoGrupo = (t, grupo) =>
  traduzirTextoMotor(t, grupo.grau_evidencia || grupo.checklist_homologacao?.grau_evidencia) ||
  t('resultsPage.evidenceFallback');

const ressalvasDoGrupo = (grupo) => grupo.ressalvas || grupo.checklist_homologacao?.ressalvas || [];

// ---------------------------------------------------------------------------
// Peças de layout
// ---------------------------------------------------------------------------

/** Quebra o nome da dimensão em linhas, para que apareça inteiro no eixo do gráfico. */
function quebrarTexto(texto, maxCaracteres) {
  const linhas = [];
  String(texto)
    .split(/\s+/)
    .forEach((palavra) => {
      const ultima = linhas[linhas.length - 1];
      if (ultima !== undefined && `${ultima} ${palavra}`.length <= maxCaracteres) {
        linhas[linhas.length - 1] = `${ultima} ${palavra}`;
      } else {
        linhas.push(palavra);
      }
    });
  return linhas;
}

function RotuloEixo({ x, y, payload, textAnchor = 'middle', maxCaracteres = 14, radial = false }) {
  const linhas = quebrarTexto(payload?.value ?? '', maxCaracteres);
  const inicio = radial ? y - ((linhas.length - 1) * 11) / 2 + 3 : y + 10;
  return (
    <text x={x} y={inicio} textAnchor={textAnchor} fontSize={9.5} fill="#334155">
      {linhas.map((linha, i) => (
        <tspan key={i} x={x} dy={i === 0 ? 0 : 11}>
          {linha}
        </tspan>
      ))}
    </text>
  );
}

/** Uma marca por ponto da escala; em escalas longas, o próprio gráfico escolhe as marcas. */
function marcasEscala({ min, max }) {
  if (max - min > 10) return undefined;
  return Array.from({ length: max - min + 1 }, (_, i) => min + i);
}

function GraficoBarras({ dados, series, escala, descricao }) {
  const maxCaracteres = Math.max(8, Math.floor((LARGURA - 60) / Math.max(dados.length, 1) / 5.4));
  const maxLinhas = Math.max(
    1,
    ...dados.map((d) => quebrarTexto(d.dimensao, maxCaracteres).length),
  );
  // Reserva altura para a legenda, para que muitas categorias não achatem o gráfico
  const larguraLegenda = series.reduce((soma, serie) => soma + serie.nome.length * 6 + 30, 0);
  const linhasLegenda = Math.ceil(larguraLegenda / (LARGURA - 120));
  return (
    <div role="img" aria-label={descricao}>
      <BarChart
        width={LARGURA}
        height={215 + maxLinhas * 11 + linhasLegenda * 17}
        data={dados}
        barGap={series.length > 6 ? 0 : 4}
        barCategoryGap={series.length > 6 ? '6%' : '10%'}
        margin={{ top: 8, right: 8, left: 0, bottom: 4 }}
      >
        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
        <XAxis
          dataKey="dimensao"
          interval={0}
          height={14 + maxLinhas * 11}
          tick={<RotuloEixo maxCaracteres={maxCaracteres} />}
        />
        <YAxis
          width={36}
          domain={[escala.min, escala.max]}
          ticks={marcasEscala(escala)}
          tick={{ fontSize: 10, fill: '#334155' }}
        />
        <Legend wrapperStyle={{ fontSize: '11px' }} />
        {series.map((serie) => (
          <Bar
            key={serie.chave}
            name={serie.nome}
            dataKey={(linha) => linha.valores[serie.chave]}
            fill={serie.cor}
            radius={[3, 3, 0, 0]}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </div>
  );
}

/** Colunas: { titulo, alinhar?: 'right' | 'center', largura? }. Linhas: listas de células. */
function Tabela({ legenda, colunas, linhas }) {
  const alinhamento = { right: 'text-right', center: 'text-center' };
  return (
    <table
      className={`w-full text-[10px] leading-snug text-left border border-gray-200 ${
        linhas.length <= 15 ? 'bloco' : ''
      }`}
    >
      <caption className="sr-only">{legenda}</caption>
      <thead className="bg-gray-100 text-gray-700">
        <tr>
          {colunas.map((col, i) => (
            <th
              key={i}
              scope="col"
              style={col.largura ? { width: col.largura } : undefined}
              className={`px-2 py-1.5 font-semibold border-b border-gray-300 ${
                alinhamento[col.alinhar] || ''
              }`}
            >
              {col.titulo}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {linhas.map((celulas, i) => (
          <tr key={i} className="border-b border-gray-200">
            {celulas.map((celula, j) =>
              j === 0 ? (
                <th key={j} scope="row" className="px-2 py-1.5 font-medium text-gray-900">
                  {celula}
                </th>
              ) : (
                <td
                  key={j}
                  className={`px-2 py-1.5 text-gray-700 ${alinhamento[colunas[j].alinhar] || ''}`}
                >
                  {celula}
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Tabela de dupla entrada (categorias × dimensões). Coloca nas colunas o lado com menos itens e,
 * se ainda houver colunas demais para a página, divide em tabelas sucessivas.
 */
function TabelaCruzada({ legenda, rotuloLinhas, rotuloColunas, linhas, colunas, valor }) {
  const { t } = useTranslation();
  const inverter = colunas.length > linhas.length;
  const eixoLinhas = inverter ? colunas : linhas;
  const eixoColunas = inverter ? linhas : colunas;
  const partes = [];
  for (let i = 0; i < eixoColunas.length; i += MAX_COLUNAS) {
    partes.push(eixoColunas.slice(i, i + MAX_COLUNAS));
  }
  return partes.map((parte, i) => (
    <Tabela
      key={i}
      legenda={
        partes.length > 1
          ? t('pdfReport.tablePart', { caption: legenda, part: i + 1, total: partes.length })
          : legenda
      }
      colunas={[
        { titulo: inverter ? rotuloColunas : rotuloLinhas, largura: '24%' },
        ...parte.map((nome) => ({ titulo: nome, alinhar: 'right' })),
      ]}
      linhas={eixoLinhas.map((nomeLinha) => [
        nomeLinha,
        ...parte.map((nome) => (inverter ? valor(nome, nomeLinha) : valor(nomeLinha, nome))),
      ])}
    />
  ));
}

function Secao({ titulo, primeira = false, children }) {
  return (
    <section className={`space-y-4 ${primeira ? '' : 'secao'}`}>
      <h2 className="text-lg font-bold text-sky-900 border-b-2 border-sky-800 pb-1">{titulo}</h2>
      {children}
    </section>
  );
}

const Subtitulo = ({ children }) => <h3 className="text-sm font-bold text-gray-800">{children}</h3>;

const Nota = ({ children }) => <p className="text-[10px] leading-snug text-gray-600">{children}</p>;

/** Lista "rótulo: valor", uma informação por linha. */
function ListaDados({ itens }) {
  return (
    <dl className="bloco text-xs text-gray-800 border border-gray-200 rounded-lg divide-y divide-gray-200">
      {itens.map(([rotulo, valor]) => (
        <div key={rotulo} className="flex justify-between gap-4 px-3 py-1.5">
          <dt className="text-gray-600">{rotulo}</dt>
          <dd className="font-semibold text-right">{valor}</dd>
        </div>
      ))}
    </dl>
  );
}

function NoArvore({ no, nivel = 0 }) {
  const { t } = useTranslation();
  if (!no) return null;
  const recuo = { marginLeft: `${Math.min(nivel, 10) * 16}px` };

  if (no.tipo === 'folha') {
    return (
      <div
        style={recuo}
        className="bloco px-3 py-2 rounded-lg bg-sky-50 border border-sky-200 text-[10px] text-gray-800"
      >
        <p className="font-semibold text-sky-900">
          {t('pdfReport.treeGroup', { id: no.id_folha, n: no.n })}
        </p>
        <p>{traduzirRegra(t, no.regra)}</p>
      </div>
    );
  }

  return (
    <>
      <div
        style={recuo}
        className="bloco px-3 py-2 rounded-lg bg-gray-50 border border-gray-300 text-[10px] text-gray-700"
      >
        <p className="font-semibold text-gray-900">
          {t('pdfReport.treeSplit', {
            variable: no.variavel_divisao,
            n: no.n,
            p: ouTraco(no.p_ajustado_sidak ?? no.p_bonferroni),
          })}
        </p>
        <p>
          {t('pdfReport.treeBranch1', { categories: (no.categorias_esquerda || []).join(', ') })}
        </p>
        <p>
          {t('pdfReport.treeBranch2', { categories: (no.categorias_direita || []).join(', ') })}
        </p>
      </div>
      <NoArvore no={no.esquerda} nivel={nivel + 1} />
      <NoArvore no={no.direita} nivel={nivel + 1} />
    </>
  );
}

/** Identificação do sistema no alto da primeira página: logos, créditos e endereço. */
function CabecalhoSistema({ cabecalhoRef }) {
  const { t } = useTranslation();
  const endereco = ENDERECO_SISTEMA.trim().replace(/^https?:\/\//i, '').replace(/\/$/, '');
  return (
    <div
      ref={cabecalhoRef}
      className="bloco flex items-center gap-4 pb-3 border-b border-gray-300"
    >
      <img
        src={LOGO}
        alt={t('layout.brandNameAlt')}
        className="h-20 w-auto max-w-[160px] object-contain shrink-0"
      />
      <div className="flex-1 min-w-0 text-[10px] leading-snug text-gray-600 space-y-1">
        <p>
          {t('layout.creditsPrefix', { year: new Date().getFullYear() })}{' '}
          <a href={REPOSITORIO_CODIGO} className="text-blue-700 underline">
            {t('layout.openSourceLicense')}
          </a>
          . {t('layout.author')}
        </p>
        {endereco && (
          <p>
            <a href={`https://${endereco}`} className="font-semibold text-blue-700 underline">
              {endereco}
            </a>
          </p>
        )}
      </div>
      <div className="flex items-center gap-3 shrink-0">
        <a href="http://www.uft.edu.br/">
          <img src={LOGO_UFT} alt={t('layout.uftAlt')} width="24" />
        </a>
        <a href="https://profiap.org.br/">
          <img src={LOGO_PROFIAP} alt={t('layout.profiapAlt')} width="40" />
        </a>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Seções do relatório
// ---------------------------------------------------------------------------

function DetalheGrupo({ grupo, cor, corInstituicao, dimensoes, dimsGeral, escala }) {
  const { t } = useTranslation();
  const perfil = grupo.perfil || {};
  const ressalvas = ressalvasDoGrupo(grupo);
  const distintas = perfil.dimensoes_distintas_e_concordantes || [];
  const dimsComDados = dimensoes.filter((dim) => perfil.dimensoes?.[dim]);
  // Fator não avaliado aparece na tabela, mas não no radar
  const dimsAvaliadas = dimsComDados.filter((dim) => perfil.dimensoes[dim].avaliado !== false);
  const dadosRadar = dimsAvaliadas.map((dim) => ({
    dimensao: dim,
    Grupo: perfil.dimensoes[dim].media_bruta,
    Instituicao: dimsGeral[dim]?.media,
  }));

  return (
    <article className="nova-pagina space-y-3">
      <div className="bloco space-y-3">
        <div>
          <h3 className="text-sm font-bold text-gray-900 flex items-center gap-2">
            <span
              className="w-3 h-3 rounded-full shrink-0"
              style={{ backgroundColor: cor }}
              aria-hidden="true"
            />
            <span>
              {grupo.id_grupo}: {traduzirTextoMotor(t, grupo.tipologia_diagnostica)}
            </span>
          </h3>
          <p className="text-xs text-gray-700 mt-0.5">{descreverGrupo(t, grupo)}</p>
        </div>

        <ListaDados
          itens={[
            [t('pdfReport.origin'), ouTraco(traduzirTextoMotor(t, grupo.origem))],
            [t('pdfReport.evidenceDegree'), grauDoGrupo(t, grupo)],
            [
              t('common.respondents'),
              t('pdfReport.respondentsValue', { n: grupo.n, percent: grupo.percentual_amostra }),
            ],
            [
              t('pdfReport.admDeviation'),
              t('common.points', { value: ouTraco(grupo.concordancia?.adm_medio) }),
            ],
            [t('pdfReport.greatestContrast'), ouTraco(perfil.max_abs_delta_cliff)],
            [
              t('pdfReport.distinctConcordantDimensions'),
              distintas.length > 0 ? distintas.join(', ') : t('common.none'),
            ],
          ]}
        />

        {perfil.dimensao_maior_contraste_geral &&
          perfil.dimensao_maior_contraste_geral !== perfil.dimensao_mais_distintiva && (
            <Nota>
              {t('common.greatestContrast', {
                dimension: perfil.dimensao_maior_contraste_geral,
                delta: formatarNumero(perfil.delta_cliff_maior_contraste_geral),
              })}
            </Nota>
          )}

        <div className="text-xs text-gray-800">
          <h4 className="font-bold">{t('pdfReport.caveats')}</h4>
          {ressalvas.length === 0 ? (
            <p>{t('pdfReport.noCaveats')}</p>
          ) : (
            <ul className="list-disc pl-4 space-y-0.5">
              {ressalvas.map((texto, i) => (
                <li key={i}>{traduzirTextoMotor(t, texto)}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {dadosRadar.length > 0 && (
        <div
          className="bloco"
          role="img"
          aria-label={t('pdfReport.radarAria', { id: grupo.id_grupo })}
        >
          <RadarChart width={LARGURA} height={350} data={dadosRadar} outerRadius={125}>
            <PolarGrid stroke="#cbd5e1" />
            <PolarAngleAxis dataKey="dimensao" tick={<RotuloEixo maxCaracteres={22} radial />} />
            <PolarRadiusAxis
              angle={30}
              domain={[escala.min, escala.max]}
              tick={{ fontSize: 9, fill: '#64748b' }}
            />
            <Radar
              name={t('common.group', { id: grupo.id_grupo })}
              dataKey="Grupo"
              stroke={cor}
              fill={cor}
              fillOpacity={0.28}
              isAnimationActive={false}
            />
            <Radar
              name={t('common.institutionalMean')}
              dataKey="Instituicao"
              stroke={corInstituicao}
              fill={corInstituicao}
              strokeDasharray="5 3"
              fillOpacity={0.18}
              isAnimationActive={false}
            />
            <Legend wrapperStyle={{ fontSize: '11px' }} />
          </RadarChart>
        </div>
      )}

      <Tabela
        legenda={t('common.groupProfileCaption', { id: grupo.id_grupo })}
        colunas={[
          { titulo: t('common.dimension'), largura: '22%' },
          { titulo: t('pdfReport.medianDiffHeader'), alinhar: 'right' },
          { titulo: t('common.mean'), alinhar: 'right' },
          { titulo: t('pdfReport.institutionalMeanHeader'), alinhar: 'right' },
          { titulo: t('pdfReport.favorableShortHeader'), alinhar: 'right' },
          { titulo: t('pdfReport.adm'), alinhar: 'right' },
          { titulo: t('pdfReport.contrastHeader'), alinhar: 'right' },
          { titulo: t('common.distinctConcordant'), alinhar: 'center' },
        ]}
        linhas={dimsComDados.map((dim) => {
          const p = perfil.dimensoes[dim];
          const adm = grupo.concordancia?.por_dimensao?.[dim]?.adm;
          if (p.avaliado === false) {
            return [
              dim,
              '—',
              '—',
              formatarNumero(dimsGeral[dim]?.media),
              '—',
              '—',
              '—',
              t('common.notAssessed'),
            ];
          }
          const arred = p.valores_arredondados_por_sigilo;
          let situacao = '—';
          if (p.distinta) situacao = p.concordante ? t('common.yes') : t('common.distinctDivided');
          return [
            dim,
            `${formatarNumero(p.mediana_bruta)} (${formatarSinal(p.diferenca_mediana_vs_resto ?? 0)})`,
            formatarNumero(p.media_bruta, arred ? 1 : 2),
            formatarNumero(dimsGeral[dim]?.media),
            `${formatarNumero(p.percentual_favoravel, arred ? 0 : 1)}%`,
            formatarNumero(adm),
            `${formatarSinal(p.delta_cliff_vs_resto)} (${traduzirTextoMotor(t, p.magnitude_efeito) || '—'})`,
            situacao,
          ];
        })}
      />
    </article>
  );
}

function SecaoMicroclimas({ resultados, dimensoes, escala, cores, corInstituicao }) {
  const { t } = useTranslation();
  const triangulacao = resultados.triangulacao_homologacao || {};
  const criterios = triangulacao.criterios_aplicados || {};
  const destaque = triangulacao.climas_de_grupo_homologados || [];
  const outros = triangulacao.grupos_candidatos_rejeitados || [];
  const dimsGeral = resultados.clima_geral?.dimensoes || {};
  const propsGrupo = { corInstituicao, dimensoes, dimsGeral, escala };

  const resumo = (grupos) => (
    <Tabela
      legenda={t('pdfReport.groupsSummaryCaption')}
      colunas={[
        { titulo: t('pdfReport.group'), largura: '8%' },
        { titulo: t('pdfReport.definition'), largura: '30%' },
        { titulo: t('pdfReport.evidenceDegree') },
        { titulo: t('pdfReport.sampleHeader'), alinhar: 'right' },
        { titulo: t('pdfReport.adm'), alinhar: 'right' },
        { titulo: t('pdfReport.maxDeltaHeader'), alinhar: 'right' },
        { titulo: t('pdfReport.caveats'), alinhar: 'right' },
      ]}
      linhas={grupos.map((g) => [
        g.id_grupo,
        descreverGrupo(t, g),
        grauDoGrupo(t, g),
        `${g.n}\u00a0(${g.percentual_amostra}%)`,
        ouTraco(g.concordancia?.adm_medio),
        ouTraco(g.perfil?.max_abs_delta_cliff),
        ressalvasDoGrupo(g).length,
      ])}
    />
  );

  return (
    <Secao titulo={t('pdfReport.sections.microclimates')} primeira>
      {destaque.length === 0 ? (
        <p className="text-xs text-gray-800">
          {t('pdfReport.noneDescription', {
            min: criterios.n_min_lgpd ?? 10,
            delta: criterios.delta_cliff_min ?? 0.33,
            adm: criterios.adm_max_escala ?? '—',
          })}
        </p>
      ) : (
        <>
          <Subtitulo>{t('pdfReport.evidenceSummaryTitle', { count: destaque.length })}</Subtitulo>
          {resumo(destaque)}
        </>
      )}

      {outros.length > 0 && (
        <>
          <Subtitulo>{t('pdfReport.otherGroupsTitle', { count: outros.length })}</Subtitulo>
          {resumo(outros)}
        </>
      )}

      {destaque.map((g, i) => (
        <DetalheGrupo key={g.id_grupo} grupo={g} cor={cores[i % cores.length]} {...propsGrupo} />
      ))}
      {outros.map((g) => (
        <DetalheGrupo key={g.id_grupo} grupo={g} cor={cores[1]} {...propsGrupo} />
      ))}
    </Secao>
  );
}

function SecaoGeral({ resultados, dimensoes, escala, cores }) {
  const { t } = useTranslation();
  const geral = resultados.clima_geral?.indice_global || {};
  const consenso = geral.concordancia_institucional || {};
  const dims = resultados.clima_geral?.dimensoes || {};

  return (
    <Secao titulo={t('pdfReport.sections.general')}>
      <ListaDados
        itens={[
          [t('pdfReport.globalMedian'), ouTraco(geral.mediana)],
          [t('pdfReport.globalMean'), ouTraco(geral.media)],
          [t('pdfReport.percentIndicator'), `${ouTraco(geral.percentual)}%`],
          [t('pdfReport.globalIqr'), t('common.points', { value: ouTraco(geral.iiq) })],
          [
            t('pdfReport.generalAdm'),
            t('pdfReport.generalAdmValue', {
              value: ouTraco(consenso.adm_medio),
              limit: ouTraco(consenso.corte_adm_escala),
            }),
          ],
          [
            t('pdfReport.generalAgreement'),
            consenso.consenso_interno_ok
              ? t('pdfReport.agreementConvergent')
              : t('pdfReport.agreementHeterogeneous'),
          ],
        ]}
      />

      <div className="bloco space-y-2">
        <Subtitulo>
          {t('pdfReport.scoresByDimensionTitle', { min: escala.min, max: escala.max })}
        </Subtitulo>
        <GraficoBarras
          escala={escala}
          descricao={t('pdfReport.generalChartAria')}
          dados={dimensoes.map((dim) => ({
            dimensao: dim,
            valores: { mediana: dims[dim]?.mediana, media: dims[dim]?.media },
          }))}
          series={[
            { chave: 'mediana', nome: t('common.median'), cor: cores[0] },
            { chave: 'media', nome: t('common.mean'), cor: cores[3] },
          ]}
        />
      </div>

      <Tabela
        legenda={t('pdfReport.indicatorsCaption')}
        colunas={[
          { titulo: t('common.dimension'), largura: '24%' },
          { titulo: t('common.respondents'), alinhar: 'right' },
          { titulo: t('common.medianIqr'), alinhar: 'right' },
          { titulo: t('common.mean'), alinhar: 'right' },
          { titulo: t('pdfReport.favorableHeader'), alinhar: 'right' },
          { titulo: t('pdfReport.adm'), alinhar: 'right' },
          { titulo: t('common.consensus'), alinhar: 'center' },
          { titulo: t('pdfReport.cronbachAlpha'), alinhar: 'right' },
        ]}
        linhas={dimensoes.map((dim) => {
          const d = dims[dim] || {};
          if (d.oculto_por_sigilo) {
            return [
              dim,
              t('pdfReport.hidden'),
              '—',
              '—',
              '—',
              '—',
              '—',
              ouTraco(d.psicometria?.alfa_cronbach),
            ];
          }
          return [
            dim,
            ouTraco(d.n_validos),
            `${ouTraco(d.mediana)} (${ouTraco(d.iiq)})`,
            ouTraco(d.media),
            `${ouTraco(d.percentual_favoravel)}%`,
            ouTraco(d.concordancia_global?.adm),
            d.concordancia_global?.homogeneo ? t('common.cohesive') : t('common.dispersed'),
            ouTraco(d.psicometria?.alfa_cronbach),
          ];
        })}
      />
    </Secao>
  );
}

function BlocoVariavel({ primeira, variavel, info, dimensoes, escala, cores }) {
  const { t } = useTranslation();
  const postHoc = info.post_hoc || {};
  const diferentes = Object.values(postHoc).filter((x) => x.significativo).length;
  const categoriasDe = (metrica) => [
    ...new Set(Object.values(postHoc).flatMap((st) => Object.keys(st[metrica] || {}))),
  ];
  const categorias = [...new Set([...categoriasDe('medianas'), ...categoriasDe('medias')])];

  const contrastes = Object.entries(postHoc)
    .filter(([, st]) => st.significativo)
    .flatMap(([dim, st]) =>
      (st.comparacoes_pares || [])
        .filter((cp) => Math.abs(cp.delta_cliff || 0) >= 0.15)
        .map((cp) => ({ ...cp, dimensao: dim, pGeral: st.p_bh ?? st.p_value })),
    )
    .sort((a, b) => Math.abs(b.delta_cliff) - Math.abs(a.delta_cliff));

  const temMediaArredondada = Object.values(postHoc).some(
    (st) => st.medias_arredondadas_por_sigilo,
  );

  return (
    <article
      className={primeira ? 'space-y-3 pt-3 border-t border-gray-300' : 'nova-pagina space-y-3'}
    >
      {[
        ['medianas', t('common.medians')],
        ['medias', t('common.means')],
      ].map(([metrica, rotulo], i) => {
        const cats = categoriasDe(metrica);
        return (
          <div key={metrica} className="bloco space-y-2">
            {i === 0 && (
              <div>
                <Subtitulo>{t('common.comparisonBy', { variable: variavel })}</Subtitulo>
                <Nota>
                  {t('pdfReport.differencesNote', {
                    count: diferentes,
                    impact: info.impacto_medio_epsilon2 ?? 0,
                  })}
                </Nota>
              </div>
            )}
            {cats.length > 0 && (
              <>
                <h4 className="text-xs font-semibold text-gray-700">{rotulo}</h4>
                <GraficoBarras
                  escala={escala}
                  descricao={t(
                    metrica === 'medianas'
                      ? 'pdfReport.categoriesChartAriaMedians'
                      : 'pdfReport.categoriesChartAriaMeans',
                    { variable: variavel },
                  )}
                  dados={dimensoes.map((dim) => ({
                    dimensao: dim,
                    valores: postHoc[dim]?.[metrica] || {},
                  }))}
                  series={cats.map((cat, j) => ({
                    chave: cat,
                    nome: cat,
                    cor: cores[j % cores.length],
                  }))}
                />
              </>
            )}
          </div>
        );
      })}

      {categorias.length > 0 && (
        <>
          <h4 className="text-xs font-semibold text-gray-700">
            {t('pdfReport.valuesByCategoryTitle')}
          </h4>
          <TabelaCruzada
            legenda={t('pdfReport.valuesByCategoryCaption', { variable: variavel })}
            rotuloLinhas={t('common.category')}
            rotuloColunas={t('common.dimension')}
            linhas={categorias}
            colunas={dimensoes}
            valor={(cat, dim) =>
              `${formatarNumero(postHoc[dim]?.medianas?.[cat])}\u00a0(${formatarNumero(postHoc[dim]?.medias?.[cat], postHoc[dim]?.medias_arredondadas_por_sigilo ? 1 : 2)})`
            }
          />
          {temMediaArredondada && <Nota>{t('pdfReport.roundedMeansNote')}</Nota>}
        </>
      )}

      <h4 className="text-xs font-semibold text-gray-700">{t('pdfReport.generalTestTitle')}</h4>
      <Tabela
        legenda={t('common.kruskalCaption', { variable: variavel })}
        colunas={[
          { titulo: t('common.dimension'), largura: '40%' },
          { titulo: t('common.epsilon2'), alinhar: 'right' },
          { titulo: t('common.p'), alinhar: 'right' },
          { titulo: t('common.adjustedP'), alinhar: 'right' },
          { titulo: t('common.significant'), alinhar: 'center' },
        ]}
        linhas={dimensoes.map((dim) => {
          const st = postHoc[dim];
          if (!st) return [dim, '—', '—', '—', t('common.notAssessed')];
          return [
            dim,
            formatarNumero(st.epsilon2, 3),
            formatarP(t, st.p_value),
            formatarP(t, st.p_bh ?? st.p_value),
            st.significativo ? t('common.yes') : t('common.no'),
          ];
        })}
      />

      <h4 className="text-xs font-semibold text-gray-700">
        {t('pdfReport.contrastsTitle', { variable: variavel })}
      </h4>
      <Nota>{t('pdfReport.contrastsNote')}</Nota>
      <Nota>{t('common.pairRule')}</Nota>
      {contrastes.length === 0 ? (
        <Nota>{t('common.noPairMeetsCriteria')}</Nota>
      ) : (
        <>
          {contrastes.length > LIMITE_CONTRASTES && (
            <Nota>
              {t('pdfReport.contrastsTop', { shown: LIMITE_CONTRASTES, total: contrastes.length })}
            </Nota>
          )}
          {contrastes.slice(0, LIMITE_CONTRASTES).some((c) => c.significativo === false) && (
            <Nota>{t('pdfReport.notSignificantNote')}</Nota>
          )}
          <Tabela
            legenda={t('pdfReport.contrastsCaption', { variable: variavel })}
            colunas={[
              { titulo: t('common.dimension'), largura: '24%' },
              { titulo: t('pdfReport.comparison'), largura: '30%' },
              { titulo: t('common.generalTestP'), alinhar: 'right' },
              { titulo: t('common.pairP'), alinhar: 'right' },
              { titulo: t('common.cliffDelta'), alinhar: 'right' },
              { titulo: t('pdfReport.size'), alinhar: 'center' },
            ]}
            linhas={contrastes
              .slice(0, LIMITE_CONTRASTES)
              .map((c) => [
                c.dimensao,
                (c.par || []).join(` ${t('common.versus')} `),
                formatarP(t, c.pGeral),
                `${formatarP(t, c.p_bh)}${c.significativo === false ? ` ${t('pdfReport.notSignificantMark')}` : ''}`,
                `${c.delta_cliff > 0 ? '+' : ''}${c.delta_cliff}`,
                ouTraco(traduzirTextoMotor(t, c.magnitude)),
              ])}
          />
        </>
      )}
    </article>
  );
}

function SecaoDemografia({ resultados, dimensoes, escala, cores }) {
  const { t } = useTranslation();
  const arvore = resultados.via_supervisionada_4a?.arvore_estrutura;
  return (
    <Secao titulo={t('pdfReport.sections.demographics')}>
      {arvore && (
        <div className="space-y-2">
          <Subtitulo>{t('pdfReport.decisionTreeTitle')}</Subtitulo>
          <NoArvore no={arvore} />
        </div>
      )}
      {Object.entries(resultados.demografia || {}).map(([variavel, info], i) => (
        <BlocoVariavel
          key={variavel}
          primeira={i === 0}
          variavel={variavel}
          info={info || {}}
          dimensoes={dimensoes}
          escala={escala}
          cores={cores}
        />
      ))}
    </Secao>
  );
}

function SecaoPerfis({ resultados, dimensoes, escala, cores }) {
  const { t } = useTranslation();
  const bloco = resultados.via_nao_supervisionada_4b?.nivel || {};
  const clusters = bloco.clusters || [];
  const cruzamentoDemo = Object.entries(bloco.cruzamento_demografico || {});
  const triangulacao = resultados.triangulacao_homologacao || {};
  const tabVias = triangulacao.tabela_cruzada_folhas_vs_clusters || {};
  const residuos = triangulacao.residuos_haberman_folhas_vs_clusters || {};
  const concentracao = triangulacao.concentracao_folhas_em_perfis || {};
  const associacao = triangulacao.associacao_folhas_vs_clusters;
  const colunasVias = Object.keys(tabVias);
  const linhasVias = colunasVias.length > 0 ? Object.keys(tabVias[colunasVias[0]] || {}) : [];

  return (
    <Secao titulo={t('pdfReport.sections.profiles')}>
      <ListaDados
        itens={[
          [t('pdfReport.profilesNumber'), ouTraco(bloco.k_otimo)],
          [
            t('pdfReport.meanSilhouette'),
            `${ouTraco(bloco.silhueta_media)}: ${rotuloSilhueta(t, bloco.silhueta_media, bloco.silhueta_classificacao)}`,
          ],
          ...((bloco.curva_selecao_k || []).length > 0
            ? [
                [
                  t('pdfReport.silhouetteByKLabel'),
                  bloco.curva_selecao_k
                    .map((c) => t('pdfReport.silhouetteByK', { k: c.k, value: c.silhueta_media }))
                    .join('; '),
                ],
              ]
            : []),
        ]}
      />

      {clusters.length > 0 && (
        <>
          <div className="bloco space-y-2">
            <Subtitulo>
              {t('pdfReport.profilesChartTitle', { min: escala.min, max: escala.max })}
            </Subtitulo>
            <GraficoBarras
              escala={escala}
              descricao={t('pdfReport.profilesChartAria')}
              dados={dimensoes.map((dim) => ({
                dimensao: dim,
                valores: Object.fromEntries(
                  clusters.map((cl) => [cl.codigo_curto, cl.perfil?.dimensoes?.[dim]?.media_bruta]),
                ),
              }))}
              series={clusters.map((cl, i) => ({
                chave: cl.codigo_curto,
                nome: t('common.profileWithSize', { id: cl.codigo_curto, n: cl.n }),
                cor: cores[i % cores.length],
              }))}
            />
          </div>
          <Tabela
            legenda={t('pdfReport.profilesMeansCaption')}
            colunas={[
              { titulo: t('common.dimension'), largura: '30%' },
              ...clusters.map((cl) => ({
                titulo: t('common.profile', { id: cl.codigo_curto }),
                alinhar: 'right',
              })),
            ]}
            linhas={dimensoes.map((dim) => [
              dim,
              ...clusters.map((cl) => formatarNumero(cl.perfil?.dimensoes?.[dim]?.media_bruta)),
            ])}
          />
        </>
      )}

      {clusters.map((cl, i) => {
        const marcadores = cl.marcadores_demograficos_super_representados || [];
        const ressalvas = cl.ressalvas || [];
        return (
          <article
            key={cl.id_grupo}
            className="bloco border border-gray-200 rounded-lg p-3 text-xs text-gray-800 space-y-1"
          >
            <h3 className="font-bold flex items-center gap-2">
              <span
                className="w-3 h-3 rounded-full shrink-0"
                style={{ backgroundColor: cores[i % cores.length] }}
                aria-hidden="true"
              />
              <span>
                {t('pdfReport.profileTitle', {
                  id: cl.codigo_curto,
                  n: cl.n,
                  percent: cl.percentual_amostra,
                })}
              </span>
            </h3>
            <p className="font-semibold text-sky-900">
              {traduzirTextoMotor(t, cl.tipologia_diagnostica)}
            </p>
            <p>
              {t('pdfReport.internalDeviation', { value: ouTraco(cl.concordancia?.adm_medio) })}
            </p>
            <p>
              {t('pdfReport.mostDistinctive', {
                dimension: ouTraco(cl.perfil?.dimensao_mais_distintiva),
                delta: ouTraco(cl.perfil?.delta_cliff_dimensao_chave),
              })}
            </p>
            {marcadores.length > 0 && (
              <div>
                <p>{t('pdfReport.concentratedCategories')}</p>
                <ul className="list-disc pl-4">
                  {marcadores.map((m, j) => (
                    <li key={j}>
                      {t('pdfReport.categoryStats', {
                        variable: m.variavel,
                        category: m.categoria,
                        p: formatarP(t, m.p_bh_variavel),
                        v: formatarNumero(m.v_cramer_variavel),
                      })}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {ressalvas.length > 0 && (
              <div>
                <p>{t('pdfReport.caveatsLabel')}</p>
                <ul className="list-disc pl-4">
                  {ressalvas.map((texto, j) => (
                    <li key={j}>{traduzirTextoMotor(t, texto)}</li>
                  ))}
                </ul>
              </div>
            )}
          </article>
        );
      })}

      {linhasVias.length > 0 && (
        <div className={`space-y-2 ${linhasVias.length <= 15 ? 'bloco' : ''}`}>
          <Subtitulo>{t('pdfReport.crossTitle')}</Subtitulo>
          <Nota>
            {t('pdfReport.crossHelp', {
              association:
                (associacao &&
                  `${t('pdfReport.crossAssociation', { p: formatarP(t, associacao.p_value), v: formatarNumero(associacao.v_cramer), note: associacao.aviso_esperados_baixos ? ` ${t('pdfReport.crossAssociationCaution')}` : '' })} `) ||
                '',
            })}
          </Nota>
          <Tabela
            legenda={t('pdfReport.crossCaption')}
            colunas={[
              { titulo: t('pdfReport.crossTreeGroup') },
              ...colunasVias.map((c) => ({
                titulo: t('common.profile', { id: c }),
                alinhar: 'center',
              })),
              { titulo: t('common.concentrationHeader'), largura: '28%' },
            ]}
            linhas={linhasVias.map((folha) => [
              t('common.group', { id: folha }),
              ...colunasVias.map((c) => {
                const n = tabVias[c]?.[folha];
                const z = residuos[folha]?.[c];
                if (n === null || n === undefined) return t('pdfReport.hiddenPrivacy');
                if (z === null || z === undefined) return n;
                return t('pdfReport.crossCell', {
                  n,
                  z: formatarNumero(z),
                  mark: z >= 1.96 ? ' ▲' : '',
                });
              }),
              (concentracao[folha] || [])
                .map((c) =>
                  c.oculto_por_sigilo
                    ? t('common.concentrationHidden', { id: c.perfil_percepcao })
                    : t('common.concentrationValue', {
                        id: c.perfil_percepcao,
                        z: formatarNumero(c.z_haberman),
                      }),
                )
                .join('; ') || '—',
            ])}
          />
        </div>
      )}

      {cruzamentoDemo.length > 0 && (
        <div className="space-y-2">
          <Subtitulo>{t('pdfReport.byDemographyTitle')}</Subtitulo>
          <Tabela
            legenda={t('common.profilesByDemographyCaption')}
            colunas={[
              { titulo: t('common.variable'), largura: '24%' },
              { titulo: t('common.adjustedP'), alinhar: 'right' },
              { titulo: t('common.cramerV'), alinhar: 'right' },
              { titulo: t('common.observation'), largura: '50%' },
            ]}
            linhas={cruzamentoDemo.map(([variavel, info]) => [
              variavel,
              formatarP(t, info.p_bh ?? info.p_value),
              formatarNumero(info.v_cramer),
              [
                info.significativo
                  ? t('common.associationSignificant')
                  : t('common.associationNotSignificant'),
                info.aviso_esperados_baixos && t('common.cautiousReadingCells'),
                info.celulas_suprimidas_lgpd > 0 &&
                  t('common.hiddenCells', { count: info.celulas_suprimidas_lgpd }),
                (info.categorias_ignoradas_menos_de_5 || []).length > 0 &&
                  t('common.outsideTest', {
                    categories: info.categorias_ignoradas_menos_de_5.join(', '),
                  }),
              ]
                .filter(Boolean)
                .join('; '),
            ])}
          />
        </div>
      )}
    </Secao>
  );
}

function SecaoAuditoria({ resultados }) {
  const { t } = useTranslation();
  const auditoria = resultados.auditoria_qualidade || {};
  const retirados = resultados.meta?.itens_excluidos_agrupamento || [];
  const ausencias = auditoria.ausencias_associadas_demografia || [];
  const sigilo = auditoria.exclusoes_sigilo;
  const nMin = resultados.triangulacao_homologacao?.criterios_aplicados?.n_min_lgpd ?? 10;
  const exclusoes = Object.entries(auditoria.exclusoes_por_categoria || {}).flatMap(
    ([variavel, cats]) => Object.entries(cats || {}).map(([cat, info]) => [variavel, cat, info]),
  );

  return (
    <Secao titulo={t('pdfReport.sections.audit')}>
      <Subtitulo>{t('pdfReport.coverageTitle')}</Subtitulo>
      <Nota>
        {t('pdfReport.coverageHelp')} {t('common.naOriginHelp', { min: nMin })}
      </Nota>
      <Tabela
        legenda={t('common.coverageCaption')}
        colunas={[
          { titulo: t('common.statement'), largura: '26%' },
          { titulo: t('common.dimension'), largura: '14%' },
          { titulo: t('common.valid'), alinhar: 'right' },
          { titulo: t('common.median'), alinhar: 'right' },
          { titulo: t('common.naTotal'), alinhar: 'right' },
          { titulo: t('common.naOrigin'), largura: '28%' },
          { titulo: t('pdfReport.grouping'), alinhar: 'center' },
        ]}
        linhas={Object.entries(auditoria.itens || {}).map(([item, st]) => [
          item,
          st.dimensao,
          st.n_validos,
          ouTraco(st.mediana),
          st.taxa_na_total !== undefined ? formatarPct(st.taxa_na_total) : '—',
          <OrigensAusencia origens={st.origens_ausencia} />,
          retirados.includes(item)
            ? t('common.statusRemoved')
            : st.usado_na_rodada === false
              ? t('common.statusOutside')
              : t('common.statusIncluded'),
        ])}
      />

      {exclusoes.length > 0 && (
        <>
          <Subtitulo>
            {t('common.excludedTitle', {
              percent: Math.round((auditoria.corte_na_resp ?? 0.5) * 100),
            })}
          </Subtitulo>
          <Tabela
            legenda={t('common.excludedCaption')}
            colunas={[
              { titulo: t('common.variable'), largura: '26%' },
              { titulo: t('common.category'), largura: '34%' },
              { titulo: t('common.total'), alinhar: 'right' },
              { titulo: t('common.excluded'), alinhar: 'right' },
              { titulo: t('common.percentExcluded'), alinhar: 'right' },
            ]}
            linhas={exclusoes.map(([variavel, cat, info]) => [
              variavel,
              cat,
              info.n_total,
              info.menos_de_minimo ? t('common.lessThanTen') : info.n_excluidos,
              info.taxa_exclusao === null || info.taxa_exclusao === undefined
                ? '—'
                : formatarPct(info.taxa_exclusao),
            ])}
          />
        </>
      )}

      {sigilo?.n_excluidos_total > 0 && sigilo.motivo && (
        <Nota>
          {t('pdfReport.excludedReason', {
            reason: traduzirTextoMotor(t, sigilo.motivo),
            variables:
              !sigilo.tabela_oculta && sigilo.variaveis_ocultas?.length > 0
                ? ` ${t('common.variablesList', { variables: sigilo.variaveis_ocultas.join(', ') })}`
                : '',
          })}
        </Nota>
      )}

      <Subtitulo>{t('pdfReport.naConcentrationTitle')}</Subtitulo>
      {ausencias.length === 0 ? (
        <Nota>{t('common.naConcentrationNone')}</Nota>
      ) : (
        <Tabela
          legenda={t('common.naConcentrationCaption')}
          colunas={[
            { titulo: t('common.statement'), largura: '34%' },
            { titulo: t('common.dimension') },
            { titulo: t('pdfReport.associatedVariable') },
            { titulo: t('common.adjustedP'), alinhar: 'right' },
            { titulo: t('common.cramerV'), alinhar: 'right' },
          ]}
          linhas={ausencias.map((a) => [
            a.item,
            a.dimensao,
            a.variavel_demo,
            `${formatarP(t, a.p_bh ?? a.p_value)}${a.aviso_esperados_baixos ? ` ${t('pdfReport.cautiousReadingMark')}` : ''}`,
            formatarNumero(a.v_cramer),
          ])}
        />
      )}
    </Secao>
  );
}

// ---------------------------------------------------------------------------
// Componente principal
// ---------------------------------------------------------------------------

export default function RelatorioResultadosPdf({ repositorio, cores, corInstituicao, onConcluir }) {
  const { t, i18n } = useTranslation();
  const concluirRef = useRef(onConcluir);
  const cabecalhoRef = useRef(null);
  useEffect(() => {
    concluirRef.current = onConcluir;
  }, [onConcluir]);

  useEffect(() => {
    // O navegador usa o título da página como nome sugerido para o PDF
    const tituloOriginal = document.title;
    const encerrar = () => {
      document.title = tituloOriginal;
      concluirRef.current?.();
    };
    window.addEventListener('afterprint', encerrar);

    // Pequena espera para os gráficos terminarem de se desenhar e as logos carregarem.
    // Se alguma logo falhar, o PDF é gerado sem a imagem.
    let cancelado = false;
    const espera = setTimeout(async () => {
      const logos = [...(cabecalhoRef.current?.querySelectorAll('img') || [])];
      await Promise.all(logos.map((img) => img.decode().catch(() => {})));
      if (cancelado) return;
      document.title = t('pdfReport.fileName', {
        name: repositorio.nome.trim().replace(/[\s\\/:*?"<>|]+/g, '_'),
      });
      window.print();
    }, 500);

    return () => {
      cancelado = true;
      clearTimeout(espera);
      window.removeEventListener('afterprint', encerrar);
      document.title = tituloOriginal;
    };
  }, [repositorio, t]);

  const processamento = repositorio.estadoProcessamento;
  const resultados = processamento.resultadosGerais;
  const escala = resultados.meta?.escala || { min: 1, max: 6 };
  const dimensoes = Object.keys(resultados.clima_geral?.dimensoes || {});
  const consenso = resultados.clima_geral?.indice_global?.concordancia_institucional || {};
  const selecao = resultados.meta?.selecao_fatores;
  const comuns = { resultados, dimensoes, escala, cores };

  return createPortal(
    <div id="relatorio-pdf" lang={i18n.language} className="font-sans text-gray-900 space-y-6">
      <style>{CSS_RELATORIO}</style>
      <header>
        <CabecalhoSistema cabecalhoRef={cabecalhoRef} />
        <h1 className="mt-4 text-2xl font-bold text-gray-900">{repositorio.nome}</h1>
        <p className="text-xs text-gray-600 mt-1">
          {t('pdfReport.summaryLine', {
            n: resultados.meta?.n_valido_analise,
            min: escala.min,
            max: escala.max,
            limit: consenso.corte_adm_escala ?? escala.corte_adm_critico,
            processed:
              (processamento.dataConclusao &&
                ` ${t('pdfReport.summaryProcessedAt', { date: new Date(processamento.dataConclusao).toLocaleDateString(i18n.language) })}`) ||
              '',
          })}
        </p>
        {selecao && (
          <div className="bloco mt-2 px-3 py-2 rounded-lg bg-sky-50 border border-sky-200 text-[10px] text-gray-800">
            <p>
              <strong>
                {t('pdfReport.factorsUsedTitle', {
                  used: selecao.n_usados,
                  total: selecao.n_disponiveis,
                })}
              </strong>{' '}
              {selecao.usados.join(', ')}.
            </p>
            {selecao.nao_usados.length > 0 && (
              <p>
                <strong>{t('common.outsideRoundLabel')}</strong>{' '}
                {selecao.nao_usados
                  .map((f) =>
                    t('common.factorWithAlpha', {
                      factor: f.fator,
                      alpha: f.alfa_cronbach ?? t('common.notCalculated'),
                    }),
                  )
                  .join(', ')}
                .
              </p>
            )}
            {selecao.motivo_informado && (
              <p>
                <strong>{t('common.reasonLabel')}</strong> {selecao.motivo_informado}
              </p>
            )}
          </div>
        )}
      </header>
      <SecaoMicroclimas {...comuns} corInstituicao={corInstituicao} />
      <SecaoGeral {...comuns} />
      <SecaoDemografia {...comuns} />
      <SecaoPerfis {...comuns} />
      <SecaoAuditoria resultados={resultados} />
    </div>,
    document.body,
  );
}
