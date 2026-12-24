import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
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

/**
 * Relatório dos resultados em layout sequencial, próprio para PDF (A4 em pé).
 *
 * Tudo o que na página depende de clique (abas, seleção de grupo, seleção de variável,
 * medianas/médias, blocos recolhidos) aparece aberto, um bloco após o outro, na largura da página.
 *
 * O componente é montado só durante a geração: fica fora da área visível da tela, abre a janela de
 * impressão do navegador ("Salvar como PDF") e avisa o fim por `onConcluir`.
 */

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

function formatarP(valor) {
  if (valor === null || valor === undefined) return '—';
  return Number(valor) < 0.001 ? '< 0,001' : Number(valor).toFixed(3);
}

function formatarSinal(valor, casas = 2) {
  return `${valor > 0 ? '+' : ''}${formatarNumero(valor, casas)}`;
}

const formatarPct = (valor) => `${((valor || 0) * 100).toFixed(1)}%`;

/** Mesmas faixas do worker; usada quando o resultado foi gerado por uma versão anterior. */
function rotuloSilhueta(valor, classificacao) {
  if (classificacao?.rotulo) return classificacao.rotulo;
  if (valor === null || valor === undefined) return 'Não calculada';
  const v = Math.round(Number(valor) * 100) / 100;
  if (v >= 0.71) return 'Estrutura forte';
  if (v >= 0.51) return 'Estrutura razoável';
  if (v >= 0.26) return 'Estrutura fraca, pode ser artificial';
  return 'Sem estrutura substancial';
}

function descreverGrupo(grupo) {
  return (
    grupo.regra_definicao ||
    (grupo.marcadores_demograficos_super_representados || [])
      .map((m) => `${m.variavel}: ${m.categoria}`)
      .join(', ') ||
    'Perfil transversal às variáveis demográficas'
  );
}

const grauDoGrupo = (grupo) =>
  grupo.grau_evidencia || grupo.checklist_homologacao?.grau_evidencia || 'Indício';

const ressalvasDoGrupo = (grupo) =>
  grupo.ressalvas || grupo.checklist_homologacao?.ressalvas || [];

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
    ...dados.map((d) => quebrarTexto(d.dimensao, maxCaracteres).length)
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
              )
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
      legenda={partes.length > 1 ? `${legenda} (parte ${i + 1} de ${partes.length})` : legenda}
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

const Subtitulo = ({ children }) => (
  <h3 className="text-sm font-bold text-gray-800">{children}</h3>
);

const Nota = ({ children }) => (
  <p className="text-[10px] leading-snug text-gray-600">{children}</p>
);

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
  if (!no) return null;
  const recuo = { marginLeft: `${Math.min(nivel, 10) * 16}px` };

  if (no.tipo === 'folha') {
    return (
      <div
        style={recuo}
        className="bloco px-3 py-2 rounded-lg bg-sky-50 border border-sky-200 text-[10px] text-gray-800"
      >
        <p className="font-semibold text-sky-900">
          Grupo {no.id_folha} (n = {no.n})
        </p>
        <p>{no.regra}</p>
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
          Divisão por {no.variavel_divisao} (n = {no.n}; p ={' '}
          {ouTraco(no.p_ajustado_sidak ?? no.p_bonferroni)})
        </p>
        <p>Ramo 1: {(no.categorias_esquerda || []).join(', ')}</p>
        <p>Ramo 2: {(no.categorias_direita || []).join(', ')}</p>
      </div>
      <NoArvore no={no.esquerda} nivel={nivel + 1} />
      <NoArvore no={no.direita} nivel={nivel + 1} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Seções do relatório
// ---------------------------------------------------------------------------

function DetalheGrupo({ grupo, cor, corInstituicao, dimensoes, dimsGeral, escala }) {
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
              {grupo.id_grupo}: {grupo.tipologia_diagnostica}
            </span>
          </h3>
          <p className="text-xs text-gray-700 mt-0.5">{descreverGrupo(grupo)}</p>
        </div>

        <ListaDados
          itens={[
            ['Origem', ouTraco(grupo.origem)],
            ['Grau do indício', grauDoGrupo(grupo)],
            ['Respondentes', `${grupo.n} (${grupo.percentual_amostra}% da amostra)`],
            ['Desvio AD_M', `${ouTraco(grupo.concordancia?.adm_medio)} pt`],
            ['Maior contraste, |δ| de Cliff', ouTraco(perfil.max_abs_delta_cliff)],
            [
              'Dimensões distintas e concordantes',
              distintas.length > 0 ? distintas.join(', ') : 'nenhuma',
            ],
          ]}
        />

        {perfil.dimensao_maior_contraste_geral &&
          perfil.dimensao_maior_contraste_geral !== perfil.dimensao_mais_distintiva && (
            <Nota>
              Maior contraste geral: {perfil.dimensao_maior_contraste_geral} (δ ={' '}
              {formatarNumero(perfil.delta_cliff_maior_contraste_geral)}), mas sem concordância
              interna nessa dimensão.
            </Nota>
          )}

        <div className="text-xs text-gray-800">
          <h4 className="font-bold">Ressalvas</h4>
          {ressalvas.length === 0 ? (
            <p>Nenhuma ressalva identificada.</p>
          ) : (
            <ul className="list-disc pl-4 space-y-0.5">
              {ressalvas.map((texto, i) => (
                <li key={i}>{texto}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {dadosRadar.length > 0 && (
        <div
          className="bloco"
          role="img"
          aria-label={`Gráfico radar com as médias do grupo ${grupo.id_grupo} e da instituição em cada dimensão. Os valores estão na tabela a seguir.`}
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
              name={`Grupo ${grupo.id_grupo}`}
              dataKey="Grupo"
              stroke={cor}
              fill={cor}
              fillOpacity={0.28}
              isAnimationActive={false}
            />
            <Radar
              name="Média Institucional"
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
        legenda={`Perfil do grupo ${grupo.id_grupo} por dimensão, na escala original`}
        colunas={[
          { titulo: 'Dimensão', largura: '22%' },
          { titulo: 'Mediana (dif.)', alinhar: 'right' },
          { titulo: 'Média', alinhar: 'right' },
          { titulo: 'Média inst.', alinhar: 'right' },
          { titulo: '% fav.', alinhar: 'right' },
          { titulo: 'AD_M', alinhar: 'right' },
          { titulo: 'Contraste (δ de Cliff)', alinhar: 'right' },
          { titulo: 'Distinta e concordante', alinhar: 'center' },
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
              'Não avaliado',
            ];
          }
          const arred = p.valores_arredondados_por_sigilo;
          let situacao = '—';
          if (p.distinta) situacao = p.concordante ? 'Sim' : 'Distinta, mas dividida';
          return [
            dim,
            `${formatarNumero(p.mediana_bruta)} (${formatarSinal(p.diferenca_mediana_vs_resto ?? 0)})`,
            formatarNumero(p.media_bruta, arred ? 1 : 2),
            formatarNumero(dimsGeral[dim]?.media),
            `${formatarNumero(p.percentual_favoravel, arred ? 0 : 1)}%`,
            formatarNumero(adm),
            `${formatarSinal(p.delta_cliff_vs_resto)} (${p.magnitude_efeito || '—'})`,
            situacao,
          ];
        })}
      />
    </article>
  );
}

function SecaoMicroclimas({ resultados, dimensoes, escala, cores, corInstituicao }) {
  const triangulacao = resultados.triangulacao_homologacao || {};
  const criterios = triangulacao.criterios_aplicados || {};
  const destaque = triangulacao.climas_de_grupo_homologados || [];
  const outros = triangulacao.grupos_candidatos_rejeitados || [];
  const dimsGeral = resultados.clima_geral?.dimensoes || {};
  const propsGrupo = { corInstituicao, dimensoes, dimsGeral, escala };

  const resumo = (grupos) => (
    <Tabela
      legenda="Resumo dos grupos"
      colunas={[
        { titulo: 'Grupo', largura: '8%' },
        { titulo: 'Definição', largura: '30%' },
        { titulo: 'Grau do indício' },
        { titulo: 'n (%)', alinhar: 'right' },
        { titulo: 'AD_M', alinhar: 'right' },
        { titulo: '|δ| máx.', alinhar: 'right' },
        { titulo: 'Ressalvas', alinhar: 'right' },
      ]}
      linhas={grupos.map((g) => [
        g.id_grupo,
        descreverGrupo(g),
        grauDoGrupo(g),
        `${g.n}\u00a0(${g.percentual_amostra}%)`,
        ouTraco(g.concordancia?.adm_medio),
        ouTraco(g.perfil?.max_abs_delta_cliff),
        ressalvasDoGrupo(g).length,
      ])}
    />
  );

  return (
    <Secao titulo="1. Indícios de Microclima" primeira>
      {destaque.length === 0 ? (
        <p className="text-xs text-gray-800">
          Nenhum grupo demográfico reuniu as três condições de indício de microclima: pelo menos{' '}
          {criterios.n_min_lgpd ?? 10} pessoas e ao menos uma dimensão em que o grupo seja, ao mesmo
          tempo, diferente do restante (|δ de Cliff| ≥ {criterios.delta_cliff_min ?? 0.33}) e
          concordante por dentro (AD_M ≤ {criterios.adm_max_escala ?? '—'} pt).
        </p>
      ) : (
        <>
          <Subtitulo>Resumo dos indícios ({destaque.length})</Subtitulo>
          {resumo(destaque)}
        </>
      )}

      {outros.length > 0 && (
        <>
          <Subtitulo>Outros grupos demográficos ({outros.length})</Subtitulo>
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
  const geral = resultados.clima_geral?.indice_global || {};
  const consenso = geral.concordancia_institucional || {};
  const dims = resultados.clima_geral?.dimensoes || {};

  return (
    <Secao titulo="2. Clima Geral e Consistência">
      <ListaDados
        itens={[
          ['Mediana global', ouTraco(geral.mediana)],
          ['Média global', ouTraco(geral.media)],
          ['Indicador percentual', `${ouTraco(geral.percentual)}%`],
          ['IIQ global', `${ouTraco(geral.iiq)} pt`],
          [
            'Desvio médio geral (AD_M)',
            `${ouTraco(consenso.adm_medio)} pt (referência de consenso: ≤ ${ouTraco(consenso.corte_adm_escala)} pt)`,
          ],
          [
            'Concordância geral',
            consenso.consenso_interno_ok ? 'Percepções convergentes' : 'Percepções heterogêneas',
          ],
        ]}
      />

      <div className="bloco space-y-2">
        <Subtitulo>
          Notas por dimensão na escala original ({escala.min} a {escala.max})
        </Subtitulo>
        <GraficoBarras
          escala={escala}
          descricao="Gráfico de barras com a mediana e a média de cada dimensão. Os valores estão na tabela a seguir."
          dados={dimensoes.map((dim) => ({
            dimensao: dim,
            valores: { mediana: dims[dim]?.mediana, media: dims[dim]?.media },
          }))}
          series={[
            { chave: 'mediana', nome: 'Mediana', cor: cores[0] },
            { chave: 'media', nome: 'Média', cor: cores[3] },
          ]}
        />
      </div>

      <Tabela
        legenda="Indicadores de cada dimensão"
        colunas={[
          { titulo: 'Dimensão', largura: '24%' },
          { titulo: 'Respondentes', alinhar: 'right' },
          { titulo: 'Mediana (IIQ)', alinhar: 'right' },
          { titulo: 'Média', alinhar: 'right' },
          { titulo: '% favorável', alinhar: 'right' },
          { titulo: 'AD_M', alinhar: 'right' },
          { titulo: 'Consenso', alinhar: 'center' },
          { titulo: 'Alfa de Cronbach', alinhar: 'right' },
        ]}
        linhas={dimensoes.map((dim) => {
          const d = dims[dim] || {};
          if (d.oculto_por_sigilo) {
            return [dim, 'oculto', '—', '—', '—', '—', '—', ouTraco(d.psicometria?.alfa_cronbach)];
          }
          return [
            dim,
            ouTraco(d.n_validos),
            `${ouTraco(d.mediana)} (${ouTraco(d.iiq)})`,
            ouTraco(d.media),
            `${ouTraco(d.percentual_favoravel)}%`,
            ouTraco(d.concordancia_global?.adm),
            d.concordancia_global?.homogeneo ? 'Coeso' : 'Disperso',
            ouTraco(d.psicometria?.alfa_cronbach),
          ];
        })}
      />
    </Secao>
  );
}

function BlocoVariavel({ primeira, variavel, info, dimensoes, escala, cores }) {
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
        .map((cp) => ({ ...cp, dimensao: dim, pGeral: st.p_bh ?? st.p_value }))
    )
    .sort((a, b) => Math.abs(b.delta_cliff) - Math.abs(a.delta_cliff));

  const temMediaArredondada = Object.values(postHoc).some((st) => st.medias_arredondadas_por_sigilo);

  return (
    <article className={primeira ? 'space-y-3 pt-3 border-t border-gray-300' : 'nova-pagina space-y-3'}>
      {[
        ['medianas', 'Medianas'],
        ['medias', 'Médias'],
      ].map(([metrica, rotulo], i) => {
        const cats = categoriasDe(metrica);
        return (
          <div key={metrica} className="bloco space-y-2">
            {i === 0 && (
              <div>
                <Subtitulo>Comparação por {variavel}</Subtitulo>
                <Nota>
                  {diferentes} dimensão(ões) com diferença significativa. Impacto médio (ε²):{' '}
                  {info.impacto_medio_epsilon2 ?? 0}. Aparecem apenas categorias com efetivo igual ou
                  acima do limite de sigilo.
                </Nota>
              </div>
            )}
            {cats.length > 0 && (
              <>
                <h4 className="text-xs font-semibold text-gray-700">{rotulo}</h4>
                <GraficoBarras
                  escala={escala}
                  descricao={`Gráfico de barras com as ${metrica} de cada categoria de ${variavel} por dimensão. Os valores estão na tabela a seguir.`}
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
            Valores por categoria: mediana (média)
          </h4>
          <TabelaCruzada
            legenda={`Mediana e média de cada categoria de ${variavel} por dimensão`}
            rotuloLinhas="Categoria"
            rotuloColunas="Dimensão"
            linhas={categorias}
            colunas={dimensoes}
            valor={(cat, dim) =>
              `${formatarNumero(postHoc[dim]?.medianas?.[cat])}\u00a0(${formatarNumero(postHoc[dim]?.medias?.[cat], postHoc[dim]?.medias_arredondadas_por_sigilo ? 1 : 2)})`
            }
          />
          {temMediaArredondada && (
            <Nota>
              Onde há categoria oculta por sigilo, as médias aparecem com uma casa decimal.
            </Nota>
          )}
        </>
      )}

      <h4 className="text-xs font-semibold text-gray-700">
        Teste geral por dimensão (Kruskal-Wallis)
      </h4>
      <Tabela
        legenda={`Kruskal-Wallis e épsilon-quadrado de cada dimensão para ${variavel}`}
        colunas={[
          { titulo: 'Dimensão', largura: '40%' },
          { titulo: 'ε²', alinhar: 'right' },
          { titulo: 'p', alinhar: 'right' },
          { titulo: 'p ajustado', alinhar: 'right' },
          { titulo: 'Significativo', alinhar: 'center' },
        ]}
        linhas={dimensoes.map((dim) => {
          const st = postHoc[dim];
          if (!st) return [dim, '—', '—', '—', 'Não avaliado'];
          return [
            dim,
            formatarNumero(st.epsilon2, 3),
            formatarP(st.p_value),
            formatarP(st.p_bh ?? st.p_value),
            st.significativo ? 'Sim' : 'Não',
          ];
        })}
      />

      <h4 className="text-xs font-semibold text-gray-700">
        Contrastes entre categorias de {variavel}
      </h4>
      <Nota>
        Pares com |δ| ≥ 0,15 nas dimensões em que o teste geral foi significativo. O p do par compara só
        as duas categorias, ajustado sobre todos os pares da rodada. Os demais contrastes estão na
        planilha de resultados completos.
      </Nota>
      <Nota>Par significativo: teste geral e teste do par com p ajustado &lt; 0,05.</Nota>
      {contrastes.length === 0 ? (
        <Nota>
          Nenhum par atende a esses critérios nesta variável.
        </Nota>
      ) : (
        <>
          {contrastes.length > LIMITE_CONTRASTES && (
            <Nota>
              São mostrados os {LIMITE_CONTRASTES} maiores contrastes de um total de{' '}
              {contrastes.length}.
            </Nota>
          )}
          {contrastes.slice(0, LIMITE_CONTRASTES).some((c) => c.significativo === false) && (
            <Nota>n. s.: não significativo por essa regra.</Nota>
          )}
          <Tabela
            legenda={`Maiores contrastes entre categorias de ${variavel}`}
            colunas={[
              { titulo: 'Dimensão', largura: '24%' },
              { titulo: 'Comparação', largura: '30%' },
              { titulo: 'p do teste geral', alinhar: 'right' },
              { titulo: 'p do par', alinhar: 'right' },
              { titulo: 'Delta de Cliff', alinhar: 'right' },
              { titulo: 'Tamanho', alinhar: 'center' },
            ]}
            linhas={contrastes
              .slice(0, LIMITE_CONTRASTES)
              .map((c) => [
                c.dimensao,
                (c.par || []).join(' vs. '),
                formatarP(c.pGeral),
                `${formatarP(c.p_bh)}${c.significativo === false ? ' (n. s.)' : ''}`,
                `${c.delta_cliff > 0 ? '+' : ''}${c.delta_cliff}`,
                ouTraco(c.magnitude),
              ])}
          />
        </>
      )}
    </article>
  );
}

function SecaoDemografia({ resultados, dimensoes, escala, cores }) {
  const arvore = resultados.via_supervisionada_4a?.arvore_estrutura;
  return (
    <Secao titulo="3. Via Demográfica (Árvore)">
      {arvore && (
        <div className="space-y-2">
          <Subtitulo>Árvore de decisão interseccional</Subtitulo>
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
    <Secao titulo="4. Perfis de Percepção (Exploratório)">
      <ListaDados
        itens={[
          ['Número de perfis (k)', ouTraco(bloco.k_otimo)],
          [
            'Silhueta média',
            `${ouTraco(bloco.silhueta_media)}: ${rotuloSilhueta(bloco.silhueta_media, bloco.silhueta_classificacao)}`,
          ],
          ...((bloco.curva_selecao_k || []).length > 0
            ? [
                [
                  'Silhueta por número de perfis',
                  bloco.curva_selecao_k.map((c) => `k=${c.k}: ${c.silhueta_media}`).join('; '),
                ],
              ]
            : []),
        ]}
      />

      {clusters.length > 0 && (
        <>
          <div className="bloco space-y-2">
            <Subtitulo>
              Comparação entre os perfis: médias (escala {escala.min} a {escala.max})
            </Subtitulo>
            <GraficoBarras
              escala={escala}
              descricao="Gráfico de barras com a média de cada perfil de percepção por dimensão. Os valores estão na tabela a seguir."
              dados={dimensoes.map((dim) => ({
                dimensao: dim,
                valores: Object.fromEntries(
                  clusters.map((cl) => [cl.codigo_curto, cl.perfil?.dimensoes?.[dim]?.media_bruta])
                ),
              }))}
              series={clusters.map((cl, i) => ({
                chave: cl.codigo_curto,
                nome: `Perfil ${cl.codigo_curto} (n=${cl.n})`,
                cor: cores[i % cores.length],
              }))}
            />
          </div>
          <Tabela
            legenda="Média de cada perfil de percepção por dimensão"
            colunas={[
              { titulo: 'Dimensão', largura: '30%' },
              ...clusters.map((cl) => ({ titulo: `Perfil ${cl.codigo_curto}`, alinhar: 'right' })),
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
                Perfil {cl.codigo_curto}: n = {cl.n} ({cl.percentual_amostra}%)
              </span>
            </h3>
            <p className="font-semibold text-sky-900">{cl.tipologia_diagnostica}</p>
            <p>Desvio interno (AD_M): {ouTraco(cl.concordancia?.adm_medio)} pt</p>
            <p>
              Dimensão mais distintiva: {ouTraco(cl.perfil?.dimensao_mais_distintiva)} (δ ={' '}
              {ouTraco(cl.perfil?.delta_cliff_dimensao_chave)})
            </p>
            {marcadores.length > 0 && (
              <div>
                <p>Categorias demográficas concentradas neste perfil:</p>
                <ul className="list-disc pl-4">
                  {marcadores.map((m, j) => (
                    <li key={j}>
                      {m.variavel}: {m.categoria} (p = {formatarP(m.p_bh_variavel)}; V ={' '}
                      {formatarNumero(m.v_cramer_variavel)})
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {ressalvas.length > 0 && (
              <div>
                <p>Ressalvas:</p>
                <ul className="list-disc pl-4">
                  {ressalvas.map((texto, j) => (
                    <li key={j}>{texto}</li>
                  ))}
                </ul>
              </div>
            )}
          </article>
        );
      })}

      {linhasVias.length > 0 && (
        <div className={`space-y-2 ${linhasVias.length <= 15 ? 'bloco' : ''}`}>
          <Subtitulo>Grupos demográficos × perfis de percepção</Subtitulo>
          <Nota>
            {associacao &&
              `Associação geral: p = ${formatarP(associacao.p_value)}; V de Cramér = ${formatarNumero(associacao.v_cramer)}${
                associacao.aviso_esperados_baixos
                  ? ' (leitura cautelosa: poucas pessoas por célula)'
                  : ''
              }. `}
            Cada célula mostra o número de pessoas e o resíduo de Haberman (z). O sinal ▲ marca z
            igual ou maior que 1,96: o grupo aparece naquele perfil mais do que o esperado ao acaso.
            Células ocultas não têm necessariamente poucas pessoas: algumas são ocultadas só para
            impedir a dedução das demais.
          </Nota>
          <Tabela
            legenda="Número de pessoas e resíduo de Haberman de cada grupo da árvore em cada perfil"
            colunas={[
              { titulo: 'Grupo da árvore' },
              ...colunasVias.map((c) => ({ titulo: `Perfil ${c}`, alinhar: 'center' })),
              { titulo: 'Concentração acima do esperado', largura: '28%' },
            ]}
            linhas={linhasVias.map((folha) => [
              `Grupo ${folha}`,
              ...colunasVias.map((c) => {
                const n = tabVias[c]?.[folha];
                const z = residuos[folha]?.[c];
                if (n === null || n === undefined) return 'oculto (sigilo)';
                if (z === null || z === undefined) return n;
                return `${n} (z = ${formatarNumero(z)}${z >= 1.96 ? ' ▲' : ''})`;
              }),
              (concentracao[folha] || [])
                .map((c) =>
                  c.oculto_por_sigilo
                    ? `Perfil ${c.perfil_percepcao} (valores ocultos por sigilo)`
                    : `Perfil ${c.perfil_percepcao} (z = ${formatarNumero(c.z_haberman)})`
                )
                .join('; ') || '—',
            ])}
          />
        </div>
      )}

      {cruzamentoDemo.length > 0 && (
        <div className="space-y-2">
          <Subtitulo>Perfis de percepção × variáveis demográficas</Subtitulo>
          <Tabela
            legenda="Associação entre os perfis de percepção e cada variável demográfica"
            colunas={[
              { titulo: 'Variável', largura: '24%' },
              { titulo: 'p ajustado', alinhar: 'right' },
              { titulo: 'V de Cramér', alinhar: 'right' },
              { titulo: 'Observação', largura: '50%' },
            ]}
            linhas={cruzamentoDemo.map(([variavel, info]) => [
              variavel,
              formatarP(info.p_bh ?? info.p_value),
              formatarNumero(info.v_cramer),
              [
                info.significativo ? 'Associação significativa' : 'Sem associação significativa',
                info.aviso_esperados_baixos && 'leitura cautelosa (poucas pessoas por célula)',
                info.celulas_suprimidas_lgpd > 0 &&
                  `${info.celulas_suprimidas_lgpd} célula(s) oculta(s) por sigilo`,
                (info.categorias_ignoradas_menos_de_5 || []).length > 0 &&
                  `fora do teste (menos de 5 pessoas): ${info.categorias_ignoradas_menos_de_5.join(', ')}`,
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
  const auditoria = resultados.auditoria_qualidade || {};
  const retirados = resultados.meta?.itens_excluidos_agrupamento || [];
  const ausencias = auditoria.ausencias_associadas_demografia || [];
  const sigilo = auditoria.exclusoes_sigilo;
  const exclusoes = Object.entries(auditoria.exclusoes_por_categoria || {}).flatMap(
    ([variavel, cats]) => Object.entries(cats || {}).map(([cat, info]) => [variavel, cat, info])
  );

  return (
    <Secao titulo="5. Auditoria de Respostas (NA)">
      <Subtitulo>Cobertura de respostas por afirmativa</Subtitulo>
      <Nota>
        NA reúne toda resposta desconsiderada: branco, texto não associado na Categorização,
        &quot;não se aplica&quot;, &quot;não sei&quot; e número fora da escala.
      </Nota>
      <Tabela
        legenda="Respostas válidas e respostas desconsideradas (NA) de cada afirmativa"
        colunas={[
          { titulo: 'Afirmativa', largura: '26%' },
          { titulo: 'Dimensão', largura: '14%' },
          { titulo: 'Válidos', alinhar: 'right' },
          { titulo: 'Mediana', alinhar: 'right' },
          { titulo: '% NA total', alinhar: 'right' },
          { titulo: '% Não se aplica', alinhar: 'right' },
          { titulo: '% Não sei', alinhar: 'right' },
          { titulo: '% Branco', alinhar: 'right' },
          { titulo: '% Fora da escala', alinhar: 'right' },
          { titulo: 'Agrupamento', alinhar: 'center' },
        ]}
        linhas={Object.entries(auditoria.itens || {}).map(([item, st]) => [
          item,
          st.dimensao,
          st.n_validos,
          ouTraco(st.mediana),
          st.taxa_na_total !== undefined ? formatarPct(st.taxa_na_total) : '—',
          formatarPct(st.taxa_nao_se_aplica),
          formatarPct(st.taxa_nao_sei),
          formatarPct(st.taxa_branco),
          formatarPct(st.taxa_fora_escala),
          retirados.includes(item)
            ? 'Retirado'
            : st.usado_na_rodada === false
              ? 'Fora da rodada'
              : 'Incluído',
        ])}
      />

      {exclusoes.length > 0 && (
        <>
          <Subtitulo>
            Respondentes excluídos por categoria demográfica (mais de{' '}
            {Math.round((auditoria.corte_na_resp ?? 0.5) * 100)}% de NA)
          </Subtitulo>
          <Tabela
            legenda="Número e percentual de respondentes excluídos em cada categoria demográfica"
            colunas={[
              { titulo: 'Variável', largura: '26%' },
              { titulo: 'Categoria', largura: '34%' },
              { titulo: 'Total', alinhar: 'right' },
              { titulo: 'Excluídos', alinhar: 'right' },
              { titulo: '% excluídos', alinhar: 'right' },
            ]}
            linhas={exclusoes.map(([variavel, cat, info]) => [
              variavel,
              cat,
              info.n_total,
              info.menos_de_minimo ? '<10 (sigilo)' : info.n_excluidos,
              info.taxa_exclusao === null || info.taxa_exclusao === undefined
                ? '—'
                : formatarPct(info.taxa_exclusao),
            ])}
          />
        </>
      )}

      {sigilo?.n_excluidos_total > 0 && sigilo.motivo && (
        <Nota>
          Respondentes excluídos por categoria demográfica: {sigilo.motivo}
          {!sigilo.tabela_oculta && sigilo.variaveis_ocultas?.length > 0
            ? ` Variáveis: ${sigilo.variaveis_ocultas.join(', ')}.`
            : ''}
        </Nota>
      )}

      <Subtitulo>Onde o NA se concentrou por variável demográfica</Subtitulo>
      {ausencias.length === 0 ? (
        <Nota>Nenhuma concentração significativa de NA foi encontrada.</Nota>
      ) : (
        <Tabela
          legenda="Afirmativas em que o NA se concentrou em alguma categoria demográfica"
          colunas={[
            { titulo: 'Afirmativa', largura: '34%' },
            { titulo: 'Dimensão' },
            { titulo: 'Variável associada' },
            { titulo: 'p ajustado', alinhar: 'right' },
            { titulo: 'V de Cramér', alinhar: 'right' },
          ]}
          linhas={ausencias.map((a) => [
            a.item,
            a.dimensao,
            a.variavel_demo,
            `${formatarP(a.p_bh ?? a.p_value)}${a.aviso_esperados_baixos ? ' (leitura cautelosa)' : ''}`,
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
  const concluirRef = useRef(onConcluir);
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

    // Pequena espera para os gráficos terminarem de se desenhar
    const espera = setTimeout(() => {
      document.title = `ClimaLens_Resultados_${repositorio.nome
        .trim()
        .replace(/[\s\\/:*?"<>|]+/g, '_')}`;
      window.print();
    }, 500);

    return () => {
      clearTimeout(espera);
      window.removeEventListener('afterprint', encerrar);
      document.title = tituloOriginal;
    };
  }, [repositorio]);

  const processamento = repositorio.estadoProcessamento;
  const resultados = processamento.resultadosGerais;
  const escala = resultados.meta?.escala || { min: 1, max: 6 };
  const dimensoes = Object.keys(resultados.clima_geral?.dimensoes || {});
  const consenso = resultados.clima_geral?.indice_global?.concordancia_institucional || {};
  const selecao = resultados.meta?.selecao_fatores;
  const comuns = { resultados, dimensoes, escala, cores };

  return createPortal(
    <div id="relatorio-pdf" lang="pt-BR" className="font-sans text-gray-900 space-y-6">
      <style>{CSS_RELATORIO}</style>
      <header>
        <h1 className="text-2xl font-bold text-gray-900">{repositorio.nome}</h1>
        <p className="text-xs text-gray-600 mt-1">
          N válido: {resultados.meta?.n_valido_analise} • Escala {escala.min} a {escala.max} • Limite
          de consenso (AD_M): ≤ {consenso.corte_adm_escala ?? escala.corte_adm_critico} pt
          {processamento.dataConclusao &&
            ` • Processado em ${new Date(processamento.dataConclusao).toLocaleDateString('pt-BR')}`}
        </p>
        {selecao && (
          <div className="bloco mt-2 px-3 py-2 rounded-lg bg-sky-50 border border-sky-200 text-[10px] text-gray-800">
            <p>
              <strong>
                Fatores usados nesta rodada ({selecao.n_usados} de {selecao.n_disponiveis}):
              </strong>{' '}
              {selecao.usados.join(', ')}.
            </p>
            {selecao.nao_usados.length > 0 && (
              <p>
                <strong>Fora da rodada:</strong>{' '}
                {selecao.nao_usados
                  .map((f) => `${f.fator} (alfa ${f.alfa_cronbach ?? 'não calculado'})`)
                  .join(', ')}
                .
              </p>
            )}
            {selecao.motivo_informado && (
              <p>
                <strong>Motivo:</strong> {selecao.motivo_informado}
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
    document.body
  );
}
