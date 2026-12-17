/**
 * Endereços da página pública das decisões e orientações de TIC, o código que um site de fora
 * cola para incorporá-la e as funções puras da página (busca sem acento, realce, CSV e a
 * tradução dos links do índice antigo). Usado pela página pública e pelo aviso do topo do
 * módulo interno (/decisoes).
 */

/** Página inteira, aberta, sem login. */
export const CAMINHO_PAGINA_PUBLICA = '/decisoes-tic';

/**
 * A mesma página para ir num iframe: sem a barra de acessibilidade e sem o cabeçalho. É um
 * caminho, e não um parâmetro, para o `index.html` e o `App` saberem antes da primeira pintura
 * (o tema pode vir em `?tema=`). Mudar o caminho exige mudar os três pontos.
 */
export const CAMINHO_PAGINA_INCORPORADA = '/decisoes-tic/incorporar';

/** Chave da mensagem com a altura da página, que o iframe manda para a página de fora. */
export const MENSAGEM_ALTURA = 'decisoesTicAltura';

export type TemaIncorporado = '' | 'claro' | 'escuro' | 'alto-contraste';

/** Filtros no endereço, com os mesmos nomes e valores do índice antigo (o nome do termo). */
export interface FiltrosPagina {
  q: string;
  area: string[];
  eixo: string[];
  mes: string[];
  emissor: string[];
  tipo: string[];
}

export const CHAVES_FILTRO = ['area', 'eixo', 'mes', 'emissor', 'tipo'] as const;
export type ChaveFiltro = typeof CHAVES_FILTRO[number];

export function filtrosVazios(): FiltrosPagina {
  return { q: '', area: [], eixo: [], mes: [], emissor: [], tipo: [] };
}

export function temFiltro(f: FiltrosPagina | null | undefined): boolean {
  return !!f && (!!f.q.trim() || CHAVES_FILTRO.some(k => f[k].length > 0));
}

/** Parâmetros na ordem do índice antigo: `q` e os filtros repetidos. */
export function parametrosDosFiltros(f: FiltrosPagina | null | undefined): URLSearchParams {
  const q = new URLSearchParams();
  if (!f) return q;
  if (f.q.trim()) q.set('q', f.q.trim());
  CHAVES_FILTRO.forEach(k => f[k].forEach(v => q.append(k, v)));
  return q;
}

/** Lê os filtros de uma consulta (a query de agora ou o `#` do índice antigo). */
export function filtrosDosParametros(p: URLSearchParams): FiltrosPagina {
  const valores = (nome: string) => [...new Set(p.getAll(nome).map(v => v.trim()).filter(Boolean))];
  return {
    q: (p.get('q') ?? '').trim(),
    area: valores('area'),
    eixo: valores('eixo'),
    mes: valores('mes').filter(m => /^\d{4}-\d{2}$/.test(m)),
    emissor: valores('emissor'),
    tipo: valores('tipo')
  };
}

/**
 * O índice antigo guardava a busca no `#` (`#q=...&area=...`). Quando o endereço chega assim e
 * sem query, a página traduz para a query. Devolve nulo quando o `#` não é do formato antigo.
 */
export function filtrosDoHashAntigo(hash: string): URLSearchParams | null {
  const texto = hash.replace(/^#/, '');
  if (!texto) return null;
  const p = new URLSearchParams(texto);
  const conhecidas = ['q', ...CHAVES_FILTRO];
  return [...p.keys()].some(k => conhecidas.includes(k)) ? p : null;
}

/** Endereço da página na origem dada (a do próprio site: produção ou homologação). */
export function enderecoDaPagina(origem: string, opcoes: {
  incorporado?: boolean;
  filtros?: FiltrosPagina | null;
  tema?: TemaIncorporado;
} = {}): string {
  const q = parametrosDosFiltros(opcoes.filtros);
  if (opcoes.incorporado && opcoes.tema) q.set('tema', opcoes.tema);
  const consulta = q.toString();
  return origem + (opcoes.incorporado ? CAMINHO_PAGINA_INCORPORADA : CAMINHO_PAGINA_PUBLICA) + (consulta ? '?' + consulta : '');
}

/**
 * Código para colar no site de fora: o iframe e um script opcional que ajusta a altura do
 * quadro (a página avisa a altura por postMessage; o script só aceita a origem do SGDP).
 */
export function codigoParaIncorporar(origem: string, endereco: string): string {
  return [
    '<iframe id="decisoes-tic-gdf"',
    `        src="${endereco}"`,
    '        title="Decisões e orientações em contratações de TIC"',
    '        style="width: 100%; height: 1200px; border: 0;"',
    '        loading="lazy"></iframe>',
    '<script>',
    '  // Opcional: ajusta a altura do quadro ao tamanho da página',
    '  window.addEventListener("message", function (e) {',
    `    if (e.origin !== "${origem}" || !e.data || !e.data.${MENSAGEM_ALTURA}) return;`,
    `    document.getElementById("decisoes-tic-gdf").style.height = e.data.${MENSAGEM_ALTURA} + "px";`,
    '  });',
    '</' + 'script>'
  ].join('\n');
}

/** Copia para a área de transferência; sem a API (página sem HTTPS), cai no jeito antigo. */
export async function copiarTexto(texto: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(texto);
      return true;
    }
  } catch {
    // segue para o jeito antigo
  }
  const antes = document.activeElement as HTMLElement | null;
  const area = document.createElement('textarea');
  area.value = texto;
  area.setAttribute('readonly', '');
  area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(area);
  area.select();
  let copiou = false;
  try {
    copiou = document.execCommand('copy');
  } catch {
    copiou = false;
  }
  area.remove();
  antes?.focus();
  return copiou;
}

// ── Busca sem acento nem caixa ──────────────────────────────────────────────

export function normalizar(texto: string | null | undefined): string {
  return String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** Os termos da busca (separados por espaço), já normalizados. */
export function termosDaBusca(q: string): string[] {
  return normalizar(q).split(/\s+/).filter(Boolean);
}

export interface ParteRealce {
  texto: string;
  realce: boolean;
}

/**
 * O texto em partes, com os termos da busca marcados (sem acento nem caixa). Como no índice
 * antigo, só termos com mais de duas letras são realçados.
 */
export function partesRealce(texto: string | null | undefined, termos: readonly string[]): ParteRealce[] {
  const original = String(texto ?? '');
  const uteis = termos.filter(t => t.length > 2);
  if (!original || !uteis.length) return [{ texto: original, realce: false }];
  // Um caractere normalizado por caractere original: os índices valem nos dois
  const base = Array.from(original, c => {
    const n = normalizar(c);
    return n.length === 1 ? n : c.toLowerCase().charAt(0) || c;
  });
  const plano = base.join('');
  const chars = Array.from(original);
  const marcado = new Array<boolean>(chars.length).fill(false);
  for (const termo of uteis) {
    let de = plano.indexOf(termo);
    while (de >= 0) {
      for (let i = de; i < de + termo.length && i < marcado.length; i++) marcado[i] = true;
      de = plano.indexOf(termo, de + termo.length);
    }
  }
  const partes: ParteRealce[] = [];
  chars.forEach((c, i) => {
    const ultima = partes[partes.length - 1];
    if (ultima && ultima.realce === marcado[i]) ultima.texto += c;
    else partes.push({ texto: c, realce: marcado[i] });
  });
  return partes;
}

// ── Datas ───────────────────────────────────────────────────────────────────

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** "2026-06" vira "jun/2026" (o rótulo do índice antigo). */
export function rotuloMes(mes: string): string {
  const [ano, n] = mes.split('-');
  return MESES[+n - 1] ? `${MESES[+n - 1]}/${ano}` : mes;
}

export function dataBr(iso: string | null | undefined): string {
  return iso ? iso.slice(0, 10).split('-').reverse().join('/') : 's/d';
}

// ── Resumo detalhado e CSV (as colunas do material de 2026-12-07) ──

/** As seis seções do resumo detalhado, na ordem da página. A de lições fica em destaque. */
export const SECOES_DETALHE = [
  { chave: 'Contexto', rotulo: 'Contexto' },
  { chave: 'AnaliseTecnica', rotulo: 'Análise da área técnica' },
  { chave: 'RelatorioVoto', rotulo: 'Relatório e voto' },
  { chave: 'DecisaoFinal', rotulo: 'O que foi decidido' },
  { chave: 'Determinacoes', rotulo: 'Determinações e recomendações' },
  { chave: 'Licoes', rotulo: 'Lições para quem planeja contratações de TIC' }
] as const;

export const CABECALHO_CSV = ['Órgão', 'Documento', 'Data', 'Objeto', 'Resumo', ...SECOES_DETALHE.map(s => s.rotulo),
  'Tecnologias', 'Temas'];

/**
 * Texto que começa com `=`, `+`, `-`, `@`, tabulação ou retorno vira fórmula na planilha (injeção
 * de CSV): leva um apóstrofo na frente. Número fica como está.
 */
function celulaSegura(c: string | number | null | undefined): string {
  const texto = String(c ?? '');
  return typeof c === 'string' && /^[=+\-@\t\r]/.test(texto) ? `'${texto}` : texto;
}

export function textoCsv(linhas: (string | number | null | undefined)[][]): string {
  return '\uFEFF' + [CABECALHO_CSV, ...linhas]
    .map(l => l.map(c => `"${celulaSegura(c).replace(/"/g, '""')}"`).join(';'))
    .join('\r\n');
}

/** As recomendações em texto para colar: um título por tema (na ordem que o servidor manda) e um item por linha. */
export function textoRecomendacoes(itens: readonly { Texto: string; Tema: string | null }[], filtros: string): string {
  const porTema = new Map<string, string[]>();
  itens.forEach(i => {
    const tema = i.Tema ?? 'Outras recomendações';
    porTema.set(tema, [...(porTema.get(tema) ?? []), `- ${i.Texto}`]);
  });
  return [
    'Recomendações e lições para contratações de TIC' + (filtros ? `\nFiltros: ${filtros}` : ''),
    ...[...porTema].map(([tema, linhas]) => [tema, ...linhas].join('\n'))
  ].join('\n\n');
}
