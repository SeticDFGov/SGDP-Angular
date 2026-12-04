import { Component, DestroyRef, ElementRef, OnInit, PLATFORM_ID, ViewChild, computed, inject, signal } from '@angular/core';
import { CommonModule, DOCUMENT, Location, isPlatformBrowser } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NotificationService } from '../../core/services/notification.service';
import {
  CategoriaDesfecho,
  DecAcervoPublico,
  DecDocumentoPublico,
  DecProcessoPublico,
  DecTermoPublico
} from '../../../api/decisoes/interface';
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
  Vista,
  copiarTexto,
  dataBr,
  filtrosDoHashAntigo,
  filtrosDosParametros,
  mesPorExtenso,
  normalizar,
  parametrosDosFiltros,
  rotuloMes,
  termosDaBusca,
  textoCsv
} from './pagina-publica';

interface DocumentoP extends DecDocumentoPublico {
  /** "AAAA-MM" da data do documento (vazio sem data). */
  mes: string;
}

interface ProcessoP extends DecProcessoPublico {
  docs: DocumentoP[];
  /** Data do documento mais recente. */
  ultimaData: string;
  /** Todos os desfechos dos documentos, sem repetição. */
  desfechos: string[];
  /** Tudo o que a busca livre alcança, sem acento nem caixa. */
  texto: string;
}

interface Resultado {
  proc: ProcessoP;
  /** Os documentos que passam pelo filtro de mês (todos, sem ele). */
  docs: DocumentoP[];
}

interface GrupoMes {
  mes: string;
  titulo: string;
  itens: { proc: ProcessoP; doc: DocumentoP }[];
}

type Coluna = 'processo' | 'orgao' | 'objeto' | 'valor' | 'ultimaData' | 'desfechos' | 'tecnologias';

interface Chip {
  rotulo: string;
  tirar: () => void;
}

/** Cor de cada categoria de desfecho (classes literais; os temas as adaptam). */
const COR_DESFECHO: Record<CategoriaDesfecho, string> = {
  suspensao: 'bg-red-50 text-red-800 border-red-200',
  favoravel: 'bg-green-50 text-green-800 border-green-200',
  providencia: 'bg-amber-50 text-amber-800 border-amber-200',
  neutro: 'bg-gray-50 text-gray-700 border-gray-300'
};

const ROTULO_FILTRO: Record<ChaveFiltro, string> = {
  area: 'Tecnologia',
  eixo: 'Tema',
  mes: 'Mês',
  emissor: 'Emissor'
};

/**
 * Página pública das decisões e orientações em contratações de TIC (/decisoes-tic), aberta e
 * sem login. Substitui o índice estático da SGDI com as mesmas funções, no visual do painel
 * público da Supervisão Contínua:
 *
 * - números (processos, documentos, órgãos e com suspensão de certame) pelo que os filtros deixam;
 * - busca livre sem acento nem caixa, com o termo realçado;
 * - "Navegar por tecnologias/temas" (cartões com a descrição e a contagem);
 * - filtros encadeados (cada lista conta pelos outros filtros) com chips removíveis;
 * - duas vistas: a tabela-resumo por processo (ordenável, a linha abre a situação, os dados e a
 *   linha do tempo dos documentos com o PDF) e os documentos por mês;
 * - CSV com as colunas do índice antigo e o link da busca.
 *
 * Os filtros vão na query com os nomes do índice antigo (`q`, `vista`, `area`, `eixo`, `mes`,
 * `emissor`); o link antigo (no `#`) é traduzido para a query ao abrir. A lista só é pedida no
 * navegador: no servidor a página sai com o "Carregando". Em /decisoes-tic/incorporar é a mesma
 * página para outro site pôr num iframe.
 */
@Component({
  selector: 'app-dec-publico',
  standalone: true,
  imports: [CommonModule, DecEscolhaMultiplaComponent, DecIncorporarComponent, DecRealcePipe],
  templateUrl: './dec-publico.component.html'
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
  readonly processos = signal<ProcessoP[]>([]);
  readonly vocabulario = signal<DecAcervoPublico['Vocabulario']>({ Tecnologias: [], Temas: [], Tipos: [], Emissores: [], Desfechos: [] });
  readonly atualizado = signal<string | null>(null);

  /** O que está no campo de busca (a busca vale 150 ms depois de parar de digitar). */
  readonly textoBusca = signal('');
  readonly q = signal('');
  readonly vista = signal<Vista>('processos');
  readonly navegarPor = signal<'tecnologias' | 'temas'>('tecnologias');
  readonly area = signal<ReadonlySet<string>>(new Set<string>());
  readonly eixo = signal<ReadonlySet<string>>(new Set<string>());
  readonly mes = signal<ReadonlySet<string>>(new Set<string>());
  readonly emissor = signal<ReadonlySet<string>>(new Set<string>());
  readonly ordem = signal<{ col: Coluna; asc: boolean }>({ col: 'ultimaData', asc: false });
  readonly abertos = signal<ReadonlySet<string>>(new Set<string>());
  readonly incorporarAberto = signal(false);
  readonly anuncio = signal('');

  private tempoBusca: ReturnType<typeof setTimeout> | null = null;
  private readonly inteiro = new Intl.NumberFormat('pt-BR');
  private readonly moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

  readonly termos = computed(() => termosDaBusca(this.q()));

  /** Categoria e "conta como suspensão" de cada desfecho, pelo nome. */
  private readonly desfechos = computed(() => {
    const mapa = new Map<string, { categoria: CategoriaDesfecho; suspensao: boolean }>();
    this.vocabulario().Desfechos.forEach(d => mapa.set(d.Nome, { categoria: d.Categoria ?? 'neutro', suspensao: !!d.ContaComoSuspensao }));
    return mapa;
  });

  readonly resultado = computed(() => this.filtrar(null));

  readonly totalDocumentos = computed(() => this.processos().reduce((s, p) => s + p.docs.length, 0));

  readonly temFiltro = computed(() => !!this.q().trim() || CHAVES_FILTRO.some(k => this.selecao(k).size > 0));

  readonly numeros = computed(() => {
    const res = this.resultado();
    const suspensao = this.desfechos();
    const docs = res.reduce((s, r) => s + r.docs.length, 0);
    const comSuspensao = res.filter(r => r.docs.some(d => d.Desfechos.some(x => suspensao.get(x)?.suspensao))).length;
    const filtro = this.temFiltro();
    const total = (n: number) => filtro ? `de ${this.inteiro.format(n)} no total` : 'no índice';
    return [
      { rotulo: 'Processos', icone: 'folder_open', numero: res.length, contexto: total(this.processos().length) },
      { rotulo: 'Documentos', icone: 'description', numero: docs, contexto: total(this.totalDocumentos()) },
      { rotulo: 'Órgãos', icone: 'apartment', numero: new Set(res.map(r => r.proc.OrgaoSigla)).size, contexto: filtro ? 'nos filtros' : 'com decisões no índice' },
      { rotulo: 'Com suspensão de certame', icone: 'block', numero: comSuspensao, contexto: 'processos com suspensão cautelar ou mantida' }
    ].map(c => ({ ...c, texto: this.inteiro.format(c.numero) }));
  });

  readonly opcoesArea = computed(() => this.opcoes('area'));
  readonly opcoesEixo = computed(() => this.opcoes('eixo'));
  readonly opcoesMes = computed(() => this.opcoes('mes'));
  readonly opcoesEmissor = computed(() => this.opcoes('emissor'));

  /** Os cartões de "Navegar por tecnologias/temas", com a descrição e a contagem pelos outros filtros. */
  readonly cartoesTemas = computed(() => {
    const chave: ChaveFiltro = this.navegarPor() === 'temas' ? 'eixo' : 'area';
    const termos: DecTermoPublico[] = chave === 'eixo' ? this.vocabulario().Temas : this.vocabulario().Tecnologias;
    const contagem = this.contar(chave);
    const escolhidos = this.selecao(chave);
    return termos.map(t => ({ chave, nome: t.Nome, descricao: t.Descricao, quantidade: contagem.get(t.Nome) ?? 0, escolhido: escolhidos.has(t.Nome) }));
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
    const chave = (r: Resultado): string | number => {
      const p = r.proc;
      switch (col) {
        case 'processo': return p.Numero;
        case 'orgao': return p.OrgaoSigla;
        case 'objeto': return p.Objeto;
        case 'valor': return p.ValorEstimado ?? -1;
        case 'desfechos': return p.desfechos.join(', ');
        case 'tecnologias': return p.Tecnologias.join(', ');
        default: return p.ultimaData;
      }
    };
    return [...this.resultado()].sort((a, b) => {
      const x = chave(a), y = chave(b);
      const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR');
      return asc ? r : -r;
    });
  });

  readonly porMes = computed<GrupoMes[]>(() => {
    const itens = this.resultado()
      .flatMap(r => r.docs.map(doc => ({ proc: r.proc, doc })))
      .sort((a, b) => (b.doc.Data ?? '').localeCompare(a.doc.Data ?? ''));
    const grupos: GrupoMes[] = [];
    for (const item of itens) {
      const ultimo = grupos[grupos.length - 1];
      if (ultimo && ultimo.mes === item.doc.mes) ultimo.itens.push(item);
      else grupos.push({ mes: item.doc.mes, titulo: item.doc.mes ? maiuscula(mesPorExtenso(item.doc.mes)) : 'Sem data', itens: [item] });
    }
    return grupos;
  });

  readonly contagemTexto = computed(() => {
    const res = this.resultado();
    const docs = res.reduce((s, r) => s + r.docs.length, 0);
    return `${this.plural(res.length, 'processo', 'processos')} · ${this.plural(docs, 'documento', 'documentos')}`;
  });

  readonly filtrosAtuais = computed<FiltrosPagina>(() => ({
    q: this.q(),
    vista: this.vista(),
    area: [...this.area()],
    eixo: [...this.eixo()],
    mes: [...this.mes()],
    emissor: [...this.emissor()]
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
        this.processos.set((acervo.Processos ?? []).map(p => this.preparar(p)));
        this.carregando.set(false);
      },
      error: () => {
        this.carregando.set(false);
        this.erro.set(true);
      }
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

  mudarVista(vista: Vista): void {
    this.vista.set(vista);
    this.gravarNoEndereco();
  }

  // ── Tabela ────────────────────────────────────────────────────────────────

  ordenarPor(col: Coluna): void {
    const atual = this.ordem();
    this.ordem.set(atual.col === col ? { col, asc: !atual.asc } : { col, asc: col !== 'ultimaData' && col !== 'valor' });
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

  aberto(numero: string): boolean {
    return this.abertos().has(numero);
  }

  alternarProcesso(numero: string): void {
    this.abertos.set(alternado(this.abertos(), numero));
  }

  /** Clique na linha abre ou fecha, salvo quando o clique foi num link ou botão de dentro. */
  cliqueNaLinha(evento: MouseEvent, numero: string): void {
    if ((evento.target as HTMLElement | null)?.closest('a, button')) return;
    this.alternarProcesso(numero);
  }

  porNumero(_: number, r: Resultado): string {
    return r.proc.Numero;
  }

  // ── Exibição ──────────────────────────────────────────────────────────────

  corDesfecho(nome: string): string {
    return COR_DESFECHO[this.desfechos().get(nome)?.categoria ?? 'neutro'];
  }

  valor(v: number | null): string {
    return v == null ? '-' : this.moeda.format(v);
  }

  data(iso: string | null | undefined): string {
    return dataBr(iso);
  }

  enderecoPdf(id: number): string {
    return this.servico.enderecoPdf(id);
  }

  nomeDoDocumento(d: DecDocumentoPublico): string {
    return d.Numero || d.Tipo || d.NomeArquivo;
  }

  // ── Ações ─────────────────────────────────────────────────────────────────

  /** CSV com as colunas do índice antigo, do que os filtros deixam (handler de clique). */
  exportarCsv(): void {
    const linhas = this.resultado().flatMap(({ proc: p, docs }) => docs.map(d => [
      p.Numero, p.Emissor, p.OrgaoSigla, p.Licitacao, p.Modalidade, p.Objeto, p.ValorEstimado ?? '', p.Relator,
      p.Tecnologias.join('; '), p.Temas.join('; '), p.Situacao,
      d.Numero, d.Tipo, d.Data, d.Desfechos.join('; '), d.Resumo, d.NomeArquivo
    ]));
    const url = URL.createObjectURL(new Blob([textoCsv(linhas)], { type: 'text/csv;charset=utf-8' }));
    const link = this.documento.createElement('a');
    link.href = url;
    link.download = 'decisoes-tcdf-tic.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.anunciar('CSV gerado.');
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
      default: return this.emissor;
    }
  }

  private preparar(p: DecProcessoPublico): ProcessoP {
    const docs: DocumentoP[] = [...(p.Documentos ?? [])]
      .map(d => ({ ...d, Desfechos: d.Desfechos ?? [], Pontos: d.Pontos ?? [], mes: (d.Data ?? '').slice(0, 7) }))
      .sort((a, b) => (a.Data ?? '').localeCompare(b.Data ?? ''));
    const tecnologias = p.Tecnologias ?? [];
    const temas = p.Temas ?? [];
    const texto = normalizar([
      p.Numero, p.OrgaoSigla, p.OrgaoNome, p.Licitacao, p.Objeto, p.Relator, p.Situacao, ...tecnologias, ...temas, p.Emissor,
      ...docs.flatMap(d => [d.Numero, d.Tipo, d.Resumo, d.Unidade, d.NomeArquivo, ...d.Pontos])
    ].filter(Boolean).join(' '));
    return {
      ...p,
      Tecnologias: tecnologias,
      Temas: temas,
      docs,
      ultimaData: docs.length ? docs[docs.length - 1].Data ?? '' : '',
      desfechos: [...new Set(docs.flatMap(d => d.Desfechos))],
      texto
    };
  }

  /** Valores do filtro no processo (área, tema e emissor) ou nos documentos (mês). */
  private valoresDoProcesso(k: ChaveFiltro, p: ProcessoP): string[] {
    return k === 'area' ? p.Tecnologias : k === 'eixo' ? p.Temas : k === 'emissor' ? [p.Emissor] : [];
  }

  /** Os processos que passam pela busca e pelos filtros; `ignorar` deixa um filtro de fora (contagens encadeadas). */
  private filtrar(ignorar: ChaveFiltro | null): Resultado[] {
    const termos = this.termos();
    const meses = ignorar === 'mes' ? new Set<string>() : this.mes();
    const saida: Resultado[] = [];
    for (const p of this.processos()) {
      if (termos.length && !termos.every(t => p.texto.includes(t))) continue;
      const passa = (['area', 'eixo', 'emissor'] as ChaveFiltro[])
        .filter(k => k !== ignorar && this.selecao(k).size)
        .every(k => this.valoresDoProcesso(k, p).some(v => this.selecao(k).has(v)));
      if (!passa) continue;
      const docs = meses.size ? p.docs.filter(d => meses.has(d.mes)) : p.docs;
      if (!docs.length) continue;
      saida.push({ proc: p, docs });
    }
    return saida;
  }

  /** Processos por valor do filtro, contados pelos outros filtros. */
  private contar(k: ChaveFiltro): Map<string, number> {
    const contagem = new Map<string, number>();
    for (const { proc, docs } of this.filtrar(k)) {
      const valores = k === 'mes' ? [...new Set(docs.map(d => d.mes).filter(Boolean))] : this.valoresDoProcesso(k, proc);
      valores.forEach(v => contagem.set(v, (contagem.get(v) ?? 0) + 1));
    }
    return contagem;
  }

  private opcoes(k: ChaveFiltro): OpcaoEscolha[] {
    const existentes = new Set<string>();
    this.processos().forEach(p => (k === 'mes' ? p.docs.map(d => d.mes) : this.valoresDoProcesso(k, p)).forEach(v => v && existentes.add(v)));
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
    const res = this.resultado();
    const docs = res.reduce((s, r) => s + r.docs.length, 0);
    this.anunciar(res.length
      ? `${this.plural(res.length, 'processo encontrado', 'processos encontrados')}, ${this.plural(docs, 'documento', 'documentos')}.`
      : 'Nenhum resultado com esses filtros.');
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
    this.vista.set(f.vista);
    this.area.set(new Set(f.area));
    this.eixo.set(new Set(f.eixo));
    this.mes.set(new Set(f.mes));
    this.emissor.set(new Set(f.emissor));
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

function maiuscula(texto: string): string {
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

function alternado<T>(conjunto: ReadonlySet<T>, valor: T): Set<T> {
  const novo = new Set(conjunto);
  if (novo.has(valor)) novo.delete(valor); else novo.add(valor);
  return novo;
}
