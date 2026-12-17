import { Component, DestroyRef, ElementRef, OnInit, PLATFORM_ID, ViewChild, computed, inject, signal } from '@angular/core';
import { CommonModule, DOCUMENT, Location, isPlatformBrowser } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NotificationService } from '../../core/services/notification.service';
import { DecAcervoPublico, DecDecisaoPublica, DecDetalhe, DecRecomendacaoPublica, DecTermoPublico } from '../../../api/decisoes/interface';
import { DecPublicoService } from './dec-publico.service';
import { DecEscolhaMultiplaComponent, OpcaoEscolha } from './dec-escolha-multipla.component';
import { DecIncorporarComponent } from './dec-incorporar.component';
import { DecRealcePipe } from './dec-realce.pipe';
import {
  CAMINHO_PAGINA_PUBLICA,
  CHAVES_FILTRO,
  ChaveFiltro,
  FiltrosPagina,
  MENSAGEM_ALTURA,
  SECOES_DETALHE,
  copiarTexto,
  dataBr,
  filtrosDoHashAntigo,
  filtrosDosParametros,
  normalizar,
  parametrosDosFiltros,
  rotuloMes,
  termosDaBusca,
  textoCsv,
  textoRecomendacoes
} from './pagina-publica';

interface DecisaoP extends DecDecisaoPublica {
  /** "AAAA-MM" da data da decisão (vazio sem data). */
  mes: string;
  /** Tudo o que a busca livre alcança, sem acento nem caixa (o detalhe inclusive). */
  texto: string;
  /** As seções do detalhe que têm conteúdo, na ordem da página. */
  secoes: SecaoDetalhe[];
  /** As mesmas seções repartidas nas duas colunas do resumo. */
  colunas: SecaoDetalhe[][];
}

interface SecaoDetalhe {
  rotulo: string;
  texto: string | null;
  itens: string[];
  destaque: boolean;
}

/** Os cabeçalhos ordenam por órgão, decisão (a data) e objeto; a ordem padrão é a decisão mais recente. */
type Coluna = 'orgao' | 'data' | 'objeto';

interface Chip {
  rotulo: string;
  tirar: () => void;
}

const ROTULO_FILTRO: Record<ChaveFiltro, string> = {
  area: 'Tecnologia',
  eixo: 'Tema',
  mes: 'Mês',
  emissor: 'Emissor',
  tipo: 'Tipo'
};

/**
 * Página pública das decisões e orientações em contratações de TIC (/decisoes-tic), aberta e
 * sem login, no visual do painel público da Supervisão Contínua. Desde 2026-12-07 (material do
 * cliente) é uma linha por decisão:
 *
 * - números (documentos e órgãos) pelo que a busca e os filtros deixam, com os documentos por tipo
 *   (decisão, portaria, parecer...), que também filtram;
 * - aviso "Sobre esta página": os resumos não substituem os originais, nos sites do TCDF, da PGDF
 *   e do SINJ-DF;
 * - busca livre sem acento nem caixa (também no resumo detalhado), com o termo realçado;
 * - "Navegar por tecnologias e temas" (etiquetas de uma linha com a contagem; a descrição no hover);
 * - filtros encadeados (tecnologia, tema, mês e emissor; cada lista conta pelos outros) com chips;
 * - tabela Órgão, Decisão, Objeto e Resumo da decisão, com o botão "Resumo" que abre
 *   as seis seções (contexto, análise técnica, relatório e voto, o que foi decidido, determinações e
 *   lições, esta em destaque);
 * - "Copiar recomendações": a lista sem repetidas (dicionário que a IA mantém no servidor) das
 *   decisões que os filtros deixam;
 * - CSV com as seções e o link da busca.
 *
 * Sem número do processo, sem valor estimado e sem PDF em lugar nenhum (o servidor não os manda).
 * Os filtros vão na query com os nomes do índice antigo (`q`, `area`, `eixo`, `mes`, `emissor`); o
 * link antigo (no `#`) é traduzido para a query ao abrir. A lista só é pedida no navegador. Em
 * /decisoes-tic/incorporar é a mesma página para outro site pôr num iframe.
 */
@Component({
  selector: 'app-dec-publico',
  standalone: true,
  imports: [CommonModule, DecEscolhaMultiplaComponent, DecIncorporarComponent, DecRealcePipe],
  templateUrl: './dec-publico.component.html',
  styles: [`
    .bloco-resumo { flex: 1 0 auto; }
  `]
})
export class DecPublicoComponent implements OnInit {
  private readonly servico = inject(DecPublicoService);
  private readonly rota = inject(ActivatedRoute);
  private readonly local = inject(Location);
  private readonly documento = inject(DOCUMENT);
  private readonly notificacoes = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly noNavegador = isPlatformBrowser(inject(PLATFORM_ID));

  @ViewChild('raiz', { static: true }) private raiz!: ElementRef<HTMLElement>;

  readonly incorporado = !!this.rota.snapshot.data['incorporado'];
  readonly rotuloFiltro = ROTULO_FILTRO;

  readonly carregando = signal(true);
  readonly erro = signal(false);
  readonly decisoes = signal<DecisaoP[]>([]);
  readonly vocabulario = signal<DecAcervoPublico['Vocabulario']>({ Tecnologias: [], Temas: [], Tipos: [], Emissores: [], Desfechos: [] });
  readonly atualizado = signal<string | null>(null);
  /** Recomendações sem repetidas (vazio enquanto não chegam ou se o servidor não as tem: o botão some). */
  readonly recomendacoes = signal<DecRecomendacaoPublica[]>([]);

  /** O que está no campo de busca (a busca vale 150 ms depois de parar de digitar). */
  readonly textoBusca = signal('');
  readonly q = signal('');
  readonly navegarPor = signal<'tecnologias' | 'temas'>('tecnologias');
  readonly area = signal<ReadonlySet<string>>(new Set<string>());
  readonly eixo = signal<ReadonlySet<string>>(new Set<string>());
  readonly mes = signal<ReadonlySet<string>>(new Set<string>());
  readonly emissor = signal<ReadonlySet<string>>(new Set<string>());
  readonly tipo = signal<ReadonlySet<string>>(new Set<string>());
  readonly ordem = signal<{ col: Coluna; asc: boolean }>({ col: 'data', asc: false });
  readonly abertos = signal<ReadonlySet<number>>(new Set<number>());
  readonly incorporarAberto = signal(false);
  readonly anuncio = signal('');

  private tempoBusca: ReturnType<typeof setTimeout> | null = null;
  private readonly inteiro = new Intl.NumberFormat('pt-BR');

  readonly termos = computed(() => termosDaBusca(this.q()));

  readonly resultado = computed(() => this.filtrar(null));

  readonly temFiltro = computed(() => !!this.q().trim() || CHAVES_FILTRO.some(k => this.selecao(k).size > 0));

  readonly numeros = computed(() => {
    const res = this.resultado();
    const filtro = this.temFiltro();
    const total = (n: number) => filtro ? `de ${this.inteiro.format(n)} no total` : 'no índice';
    const orgaos = (lista: DecisaoP[]) => new Set(lista.map(d => d.Orgao)).size;
    return [
      { rotulo: 'Documentos', icone: 'description', numero: res.length, contexto: total(this.decisoes().length) },
      { rotulo: 'Órgãos', icone: 'apartment', numero: orgaos(res), contexto: total(orgaos(this.decisoes())) }
    ].map(c => ({ ...c, texto: this.inteiro.format(c.numero) }));
  });

  readonly opcoesArea = computed(() => this.opcoes('area'));
  readonly opcoesEixo = computed(() => this.opcoes('eixo'));
  readonly opcoesMes = computed(() => this.opcoes('mes'));
  readonly opcoesEmissor = computed(() => this.opcoes('emissor'));

  /** Quantos documentos de cada tipo, pelos outros filtros (o escolhido fica, mesmo com zero); da maior quantidade para a menor. */
  readonly porTipo = computed(() => {
    const contagem = this.contar('tipo');
    const escolhidos = this.tipo();
    const nomes = new Set<string>([...contagem.keys(), ...escolhidos]);
    return [...nomes].map(nome => ({ nome, quantidade: contagem.get(nome) ?? 0, escolhido: escolhidos.has(nome) }))
      .sort((a, b) => b.quantidade - a.quantidade || a.nome.localeCompare(b.nome, 'pt-BR'));
  });

  /** As recomendações que vêm de alguma das decisões que a busca e os filtros deixam. */
  readonly recomendacoesDoFiltro = computed(() => {
    const ids = new Set(this.resultado().map(d => d.Id));
    return this.recomendacoes().filter(r => r.Decisoes.some(id => ids.has(id)));
  });

  /** As etiquetas de "Navegar por tecnologias/temas" com decisões (ou já escolhidas), contadas pelos outros filtros. */
  readonly etiquetas = computed(() => {
    const chave: ChaveFiltro = this.navegarPor() === 'temas' ? 'eixo' : 'area';
    const termos: DecTermoPublico[] = chave === 'eixo' ? this.vocabulario().Temas : this.vocabulario().Tecnologias;
    const contagem = this.contar(chave);
    const escolhidos = this.selecao(chave);
    return termos.map(t => ({ chave, nome: t.Nome, descricao: t.Descricao, quantidade: contagem.get(t.Nome) ?? 0, escolhido: escolhidos.has(t.Nome) }))
      .filter(t => t.quantidade || t.escolhido);
  });

  readonly chips = computed<Chip[]>(() => {
    const chips: Chip[] = [];
    if (this.q().trim()) chips.push({ rotulo: `Busca: ${this.q().trim()}`, tirar: () => this.definirBusca('') });
    CHAVES_FILTRO.forEach(k => [...this.selecao(k)].forEach(v => chips.push({
      rotulo: `${ROTULO_FILTRO[k]}: ${k === 'mes' ? rotuloMes(v) : v}`,
      tirar: () => this.alternar(k, v)
    })));
    return chips;
  });

  readonly ordenados = computed(() => {
    const { col, asc } = this.ordem();
    const chave = (d: DecisaoP): string => col === 'orgao' ? d.Orgao : col === 'objeto' ? d.Objeto : (d.Data ?? '');
    return [...this.resultado()].sort((a, b) => {
      const x = chave(a), y = chave(b);
      // Sem data fica no fim nos dois sentidos
      if (col === 'data' && (!x || !y)) return x === y ? 0 : x ? -1 : 1;
      const r = x.localeCompare(y, 'pt-BR');
      return asc ? r : -r;
    });
  });

  readonly contagemTexto = computed(() => this.plural(this.resultado().length, 'documento', 'documentos'));

  readonly filtrosAtuais = computed<FiltrosPagina>(() => ({
    q: this.q(),
    area: [...this.area()],
    eixo: [...this.eixo()],
    mes: [...this.mes()],
    emissor: [...this.emissor()],
    tipo: [...this.tipo()]
  }));

  readonly resumoFiltros = computed(() => this.chips().map(c => c.rotulo).join('; '));

  readonly enderecoTelaCheia = computed(() => {
    const consulta = parametrosDosFiltros(this.filtrosAtuais()).toString();
    return CAMINHO_PAGINA_PUBLICA + (consulta ? '?' + consulta : '');
  });

  ngOnInit(): void {
    this.lerFiltros();
    if (!this.noNavegador) return;
    this.carregar();
    if (this.incorporado && window.parent !== window) this.avisarAlturaAoSiteDeFora();
    this.destroyRef.onDestroy(() => { if (this.tempoBusca) clearTimeout(this.tempoBusca); });
  }

  carregar(): void {
    this.carregando.set(true);
    this.erro.set(false);
    this.servico.acervo().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: acervo => {
        this.vocabulario.set(acervo.Vocabulario);
        this.atualizado.set(acervo.Atualizado ?? null);
        this.decisoes.set((acervo.Decisoes ?? []).map(d => preparar(d)));
        this.carregando.set(false);
      },
      error: () => {
        this.carregando.set(false);
        this.erro.set(true);
      }
    });
    this.servico.recomendacoes().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: r => this.recomendacoes.set(r.Itens ?? []),
      error: () => this.recomendacoes.set([])
    });
  }

  // ── Busca e filtros ───────────────────────────────────────────────────────

  aoDigitar(valor: string): void {
    this.textoBusca.set(valor);
    if (this.tempoBusca) clearTimeout(this.tempoBusca);
    this.tempoBusca = setTimeout(() => {
      this.q.set(valor);
      this.depoisDoFiltro();
    }, 150);
  }

  definirBusca(valor: string): void {
    if (this.tempoBusca) clearTimeout(this.tempoBusca);
    this.textoBusca.set(valor);
    this.q.set(valor);
    this.depoisDoFiltro();
  }

  selecao(k: ChaveFiltro): ReadonlySet<string> {
    switch (k) {
      case 'area': return this.area();
      case 'eixo': return this.eixo();
      case 'mes': return this.mes();
      case 'tipo': return this.tipo();
      default: return this.emissor();
    }
  }

  alternar(k: ChaveFiltro, valor: string): void {
    this.sinal(k).set(alternado(this.selecao(k), valor));
    this.depoisDoFiltro();
  }

  limparFiltro(k: ChaveFiltro): void {
    this.sinal(k).set(new Set<string>());
    this.depoisDoFiltro();
  }

  limparTudo(): void {
    if (this.tempoBusca) clearTimeout(this.tempoBusca);
    this.textoBusca.set('');
    this.q.set('');
    CHAVES_FILTRO.forEach(k => this.sinal(k).set(new Set<string>()));
    this.depoisDoFiltro();
    this.focar('#dec-pub-busca');
  }

  /** O chip some com o clique: o foco vai para o próximo chip ou, sem nenhum, para a busca. */
  tirarChip(chip: Chip): void {
    chip.tirar();
    this.focar('[data-chip]', '#dec-pub-busca');
  }

  // ── Tabela ────────────────────────────────────────────────────────────────

  ordenarPor(col: Coluna): void {
    const atual = this.ordem();
    this.ordem.set(atual.col === col ? { col, asc: !atual.asc } : { col, asc: col !== 'data' });
  }

  ordenarPeloSeletor(valor: string): void {
    const [col, sentido] = valor.split('-') as [Coluna, string];
    this.ordem.set({ col, asc: sentido === 'asc' });
  }

  ariaSort(col: Coluna): string | null {
    const o = this.ordem();
    return o.col === col ? (o.asc ? 'ascending' : 'descending') : null;
  }

  seta(col: Coluna): string {
    const o = this.ordem();
    return o.col !== col ? 'unfold_more' : o.asc ? 'arrow_upward' : 'arrow_downward';
  }

  aberto(id: number): boolean {
    return this.abertos().has(id);
  }

  alternarDetalhe(id: number): void {
    this.abertos.set(alternado(this.abertos(), id));
  }

  /** Nome do botão para o leitor de tela: começa pelo texto visível e diz qual decisão abre. */
  rotuloDetalhar(d: DecisaoP): string {
    return `Resumo: ${d.Orgao}, ${d.Decisao || d.Tipo || 'documento'}`;
  }

  porId(_: number, d: DecisaoP): number {
    return d.Id;
  }

  porNome(_: number, t: { nome: string }): string {
    return t.nome;
  }

  // ── Exibição ──────────────────────────────────────────────────────────────

  data(iso: string | null | undefined): string {
    return dataBr(iso);
  }

  // ── Ações ─────────────────────────────────────────────────────────────────

  /** CSV das decisões que os filtros deixam, com as seis seções do detalhe (handler de clique). */
  exportarCsv(): void {
    const linhas = this.ordenados().map(d => [
      d.Orgao, d.Decisao, dataBr(d.Data), d.Objeto, d.Resumo,
      ...SECOES_DETALHE.map(s => {
        const v = d.Detalhe?.[s.chave];
        return Array.isArray(v) ? v.join(' | ') : v ?? '';
      }),
      d.Tecnologias.join('; '), d.Temas.join('; ')
    ]);
    const url = URL.createObjectURL(new Blob([textoCsv(linhas)], { type: 'text/csv;charset=utf-8' }));
    const link = this.documento.createElement('a');
    link.href = url;
    link.download = 'decisoes-tic.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.anunciar('CSV gerado.');
  }

  /** Copia as recomendações das decisões que os filtros deixam, por tema e sem repetidas. */
  async copiarRecomendacoes(): Promise<void> {
    const itens = this.recomendacoesDoFiltro();
    if (await copiarTexto(textoRecomendacoes(itens, this.resumoFiltros())))
      this.notificacoes.success(`${this.plural(itens.length, 'recomendação copiada', 'recomendações copiadas')}.`, 3000);
    else this.notificacoes.warning('Não foi possível copiar as recomendações.');
  }

  async copiarLink(): Promise<void> {
    const consulta = parametrosDosFiltros(this.filtrosAtuais()).toString();
    const endereco = (this.documento.location?.origin ?? '') + CAMINHO_PAGINA_PUBLICA + (consulta ? '?' + consulta : '');
    if (await copiarTexto(endereco)) this.notificacoes.success('Link da busca copiado.', 3000);
    else this.notificacoes.warning('Não foi possível copiar. Copie o endereço da barra do navegador.');
  }

  // ── Interno ───────────────────────────────────────────────────────────────

  private sinal(k: ChaveFiltro) {
    switch (k) {
      case 'area': return this.area;
      case 'eixo': return this.eixo;
      case 'mes': return this.mes;
      case 'tipo': return this.tipo;
      default: return this.emissor;
    }
  }

  private valores(k: ChaveFiltro, d: DecisaoP): string[] {
    switch (k) {
      case 'area': return d.Tecnologias;
      case 'eixo': return d.Temas;
      case 'mes': return d.mes ? [d.mes] : [];
      case 'tipo': return d.Tipo ? [d.Tipo] : [];
      default: return [d.Emissor];
    }
  }

  /** As decisões que passam pela busca e pelos filtros; `ignorar` deixa um filtro de fora (contagens encadeadas). */
  private filtrar(ignorar: ChaveFiltro | null): DecisaoP[] {
    const termos = this.termos();
    const ativos = CHAVES_FILTRO.filter(k => k !== ignorar && this.selecao(k).size);
    return this.decisoes().filter(d =>
      (!termos.length || termos.every(t => d.texto.includes(t)))
      && ativos.every(k => this.valores(k, d).some(v => this.selecao(k).has(v))));
  }

  /** Decisões por valor do filtro, contadas pelos outros filtros. */
  private contar(k: ChaveFiltro): Map<string, number> {
    const contagem = new Map<string, number>();
    for (const d of this.filtrar(k)) this.valores(k, d).forEach(v => contagem.set(v, (contagem.get(v) ?? 0) + 1));
    return contagem;
  }

  private opcoes(k: ChaveFiltro): OpcaoEscolha[] {
    const existentes = new Set<string>();
    this.decisoes().forEach(d => this.valores(k, d).forEach(v => v && existentes.add(v)));
    this.selecao(k).forEach(v => existentes.add(v));
    const contagem = this.contar(k);
    const ordemVocabulario = k === 'area' ? this.vocabulario().Tecnologias.map(t => t.Nome)
      : k === 'eixo' ? this.vocabulario().Temas.map(t => t.Nome) : null;
    let valores = [...existentes];
    if (ordemVocabulario) {
      const pos = (v: string) => { const i = ordemVocabulario.indexOf(v); return i < 0 ? 999 : i; };
      valores.sort((a, b) => pos(a) - pos(b) || a.localeCompare(b, 'pt-BR'));
    } else if (k === 'mes') {
      valores = valores.sort().reverse();
    } else {
      valores.sort((a, b) => a.localeCompare(b, 'pt-BR'));
    }
    return valores.map(v => ({ valor: v, rotulo: k === 'mes' ? rotuloMes(v) : v, quantidade: contagem.get(v) ?? 0 }));
  }

  private depoisDoFiltro(): void {
    const n = this.resultado().length;
    this.anunciar(n ? `${this.plural(n, 'documento encontrado', 'documentos encontrados')}.` : 'Nenhum documento com esses filtros.');
    this.gravarNoEndereco();
  }

  private gravarNoEndereco(): void {
    if (!this.noNavegador) return;
    this.local.replaceState(this.local.path().split('?')[0].split('#')[0], parametrosDosFiltros(this.filtrosAtuais()).toString());
  }

  /** Filtros da query; sem query e com o `#` do índice antigo, traduz o antigo para a query. */
  private lerFiltros(): void {
    let parametros = new URLSearchParams();
    this.rota.snapshot.queryParamMap.keys.forEach(k => this.rota.snapshot.queryParamMap.getAll(k).forEach(v => parametros.append(k, v)));
    let veioDoHash = false;
    if (this.noNavegador && !parametros.toString()) {
      const antigo = filtrosDoHashAntigo(this.documento.location?.hash ?? '');
      if (antigo) {
        parametros = antigo;
        veioDoHash = true;
      }
    }
    const f = filtrosDosParametros(parametros);
    this.textoBusca.set(f.q);
    this.q.set(f.q);
    this.area.set(new Set(f.area));
    this.eixo.set(new Set(f.eixo));
    this.mes.set(new Set(f.mes));
    this.emissor.set(new Set(f.emissor));
    this.tipo.set(new Set(f.tipo));
    if (veioDoHash) this.gravarNoEndereco();
  }

  private avisarAlturaAoSiteDeFora(): void {
    if (typeof ResizeObserver === 'undefined') return;
    const raiz = this.raiz.nativeElement;
    const observador = new ResizeObserver(() => {
      window.parent.postMessage({ [MENSAGEM_ALTURA]: Math.ceil(raiz.getBoundingClientRect().height) }, '*');
    });
    observador.observe(raiz);
    this.destroyRef.onDestroy(() => observador.disconnect());
  }

  private focar(...seletores: string[]): void {
    setTimeout(() => {
      const raiz = this.raiz.nativeElement;
      for (const seletor of seletores) {
        const alvo = raiz.querySelector<HTMLElement>(seletor);
        if (alvo) {
          alvo.focus();
          return;
        }
      }
    });
  }

  private anunciar(texto: string): void {
    this.anuncio.set('');
    setTimeout(() => this.anuncio.set(texto), 120);
  }

  private plural(n: number, um: string, varios: string): string {
    return `${this.inteiro.format(n)} ${n === 1 ? um : varios}`;
  }
}

function preparar(d: DecDecisaoPublica): DecisaoP {
  const tecnologias = d.Tecnologias ?? [];
  const temas = d.Temas ?? [];
  const secoes = secoesDoDetalhe(d.Detalhe);
  const texto = normalizar([
    d.Orgao, d.OrgaoNome, d.Decisao, d.Tipo, d.Objeto, d.Resumo, d.Emissor, ...tecnologias, ...temas,
    ...secoes.flatMap(s => [s.texto, ...s.itens])
  ].filter(Boolean).join(' '));
  return { ...d, Tecnologias: tecnologias, Temas: temas, mes: (d.Data ?? '').slice(0, 7), texto, secoes, colunas: colunasEquilibradas(secoes) };
}

/** As seções com conteúdo, na ordem da página (a análise técnica nula não aparece). */
function secoesDoDetalhe(detalhe: DecDetalhe | null | undefined): SecaoDetalhe[] {
  if (!detalhe) return [];
  return SECOES_DETALHE.map(s => {
    const v = detalhe[s.chave];
    const itens = Array.isArray(v) ? v.filter(Boolean) : [];
    const texto = Array.isArray(v) ? null : (v ?? '').trim() || null;
    return { rotulo: s.rotulo, texto, itens, destaque: s.chave === 'Licoes' };
  }).filter(s => s.texto || s.itens.length);
}

/** Corta a lista no ponto em que as duas colunas ficam mais parecidas (a ordem de leitura não muda). */
function colunasEquilibradas(secoes: SecaoDetalhe[]): SecaoDetalhe[][] {
  if (secoes.length < 2) return [secoes];
  // Altura estimada em linhas: o título e a borda, mais o texto
  const linhas = secoes.map(s => 3 + [s.texto ?? '', ...s.itens].reduce((n, t) => n + Math.ceil(t.length / 65), 0));
  const total = linhas.reduce((a, b) => a + b, 0);
  let corte = 1, menor = Infinity, soma = 0;
  for (let i = 1; i < secoes.length; i++) {
    soma += linhas[i - 1];
    const diferenca = Math.abs(total - 2 * soma);
    if (diferenca < menor) { menor = diferenca; corte = i; }
  }
  return [secoes.slice(0, corte), secoes.slice(corte)];
}

function alternado<T>(conjunto: ReadonlySet<T>, valor: T): Set<T> {
  const novo = new Set(conjunto);
  if (novo.has(valor)) novo.delete(valor); else novo.add(valor);
  return novo;
}
