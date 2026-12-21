import { AfterViewChecked, Component, DestroyRef, ElementRef, OnInit, PLATFORM_ID, ViewChild, inject, signal } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, forkJoin } from 'rxjs';
import { NotificationService } from '../../core/services/notification.service';
import { semCarregamento } from '../../core/carregamento/sem-carregamento';
import {
  DecDetalhe,
  DecDocumento,
  DecDocumentoForm,
  DecProcesso,
  DecProcessoForm,
  DecVocabulario,
  DecVocabularioItem,
  SituacoesDocumento
} from '../../../api/decisoes/interface';
import { DecDocumentosService } from '../services/dec-documentos.service';
import { DecCadastrosService } from '../services/dec-cadastros.service';
import { DecTermosComponent } from '../shared/dec-termos.component';
import { DecNovoTermoComponent } from '../shared/dec-novo-termo.component';
import { DecProcessoFormComponent, problemasDoProcesso, processoLimpo, processoVazio } from '../shared/dec-processo-form.component';
import {
  SITUACOES_EDITAVEIS,
  SITUACOES_NA_FILA,
  baixarBlob,
  dataBr,
  mensagemDoErro,
  nomeDoContentDisposition,
  rotuloSituacao,
  seloSituacao,
  tamanhoLegivel
} from '../shared/dec-rotulos';

/** Os tipos que só fundamentam a decisão e não vão para a página pública (DecDominios.TiposFundamento no servidor). */
const TIPOS_FUNDAMENTO = ['relatorio/voto', 'informacao tecnica', 'oficio'];

function normalizarTexto(texto: string): string {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

type ModoProcesso = 'existente' | 'novo' | 'nenhum';

const MAX_PONTOS = 6;
const INTERVALO_FILA_MS = 5000;
const DOCUMENTO_SUMIU = 'Este documento não existe mais (pode ter sido excluído).';
const TITULO = '#dec-conf-titulo';

/** As seis seções do resumo detalhado, na ordem da página pública. `itens`: lista, um item por linha, com o máximo. */
type ChaveDetalhe = 'Contexto' | 'AnaliseTecnica' | 'RelatorioVoto' | 'DecisaoFinal' | 'Determinacoes' | 'Licoes';
interface CampoDetalhe {
  chave: ChaveDetalhe;
  rotulo: string;
  ajuda: string;
  maximo: number;
  itens?: number;
}
const CAMPOS_DETALHE: CampoDetalhe[] = [
  { chave: 'Contexto', rotulo: 'Contexto', ajuda: 'O certame e o que motivou o exame. Até 4.000 caracteres.', maximo: 4000 },
  { chave: 'AnaliseTecnica', rotulo: 'Análise da área técnica', ajuda: 'O que a unidade técnica (ex.: DIFTI) apontou. Deixe em branco se não houver.', maximo: 4000 },
  { chave: 'RelatorioVoto', rotulo: 'Relatório e voto', ajuda: 'Os fundamentos do relator.', maximo: 4000 },
  { chave: 'DecisaoFinal', rotulo: 'O que foi decidido', ajuda: 'A decisão, com sessão, data e votação.', maximo: 4000 },
  { chave: 'Determinacoes', rotulo: 'Determinações e recomendações', ajuda: 'Até 8 itens, um por linha.', maximo: 8 * 1001, itens: 8 },
  { chave: 'Licoes', rotulo: 'Lições para quem planeja contratações de TIC', ajuda: 'De 2 a 4 lições práticas, uma por linha.', maximo: 4 * 1001, itens: 4 }
];

function detalheVazio(): Record<ChaveDetalhe, string> {
  return { Contexto: '', AnaliseTecnica: '', RelatorioVoto: '', DecisaoFinal: '', Determinacoes: '', Licoes: '' };
}

function linhas(texto: string): string[] {
  return texto.split('\n').map(x => x.trim()).filter(Boolean);
}

function detalheParaTexto(d: DecDetalhe | null | undefined): Record<ChaveDetalhe, string> {
  if (!d) return detalheVazio();
  return {
    Contexto: d.Contexto ?? '',
    AnaliseTecnica: d.AnaliseTecnica ?? '',
    RelatorioVoto: d.RelatorioVoto ?? '',
    DecisaoFinal: d.DecisaoFinal ?? '',
    Determinacoes: (d.Determinacoes ?? []).join('\n'),
    Licoes: (d.Licoes ?? []).join('\n')
  };
}

/** Sempre um objeto: tudo vazio tira o detalhe no servidor. */
function detalheDoTexto(t: Record<ChaveDetalhe, string>): DecDetalhe {
  const opcional = (v: string) => v.trim() || null;
  return {
    Contexto: opcional(t.Contexto),
    AnaliseTecnica: opcional(t.AnaliseTecnica),
    RelatorioVoto: opcional(t.RelatorioVoto),
    DecisaoFinal: opcional(t.DecisaoFinal),
    Determinacoes: linhas(t.Determinacoes),
    Licoes: linhas(t.Licoes)
  };
}

/**
 * Conferência de um documento (/decisoes/documentos/:id): o PDF à esquerda (o blob autorizado
 * no visualizador do navegador) e o formulário à direita, empilhados no celular. Os campos vêm
 * com o que já foi salvo ou, no que ainda não foi, com a sugestão da IA. Mostra os termos que a
 * IA sugeriu fora do vocabulário, a leitura parcial, o documento sem texto, o indício de sigilo
 * apontado pela IA (publicar exige "Conferi o indício") e o retido pela barreira, com o trecho
 * e "Liberar" ou "Excluir". Enquanto o documento está na fila de leitura, a tela se atualiza
 * sozinha (requisição silenciosa).
 */
@Component({
  selector: 'app-dec-conferencia',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, DecTermosComponent, DecProcessoFormComponent, DecNovoTermoComponent],
  templateUrl: './dec-conferencia.component.html'
})
export class DecConferenciaComponent implements OnInit, AfterViewChecked {
  private readonly documentos = inject(DecDocumentosService);
  private readonly cadastros = inject(DecCadastrosService);
  private readonly notificacoes = inject(NotificationService);
  private readonly rota = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly noNavegador = isPlatformBrowser(inject(PLATFORM_ID));

  @ViewChild('raiz') private raiz?: ElementRef<HTMLElement>;

  /**
   * O PDF vai no iframe pelo DOM: ligar [src] faria o Angular trazer a sanitização de endereço de
   * recurso (e o DomSanitizer) para o pacote inicial, que é compartilhado. O endereço é sempre um
   * blob criado aqui mesmo.
   */
  @ViewChild('quadroPdf') set quadroPdf(el: ElementRef<HTMLIFrameElement> | undefined) {
    if (el && this.pdfSeguro && el.nativeElement.src !== this.pdfSeguro) el.nativeElement.src = this.pdfSeguro;
  }

  readonly rotuloSituacao = rotuloSituacao;
  readonly seloSituacao = seloSituacao;
  readonly dataBr = dataBr;
  readonly tamanhoLegivel = tamanhoLegivel;
  readonly maxPontos = MAX_PONTOS;
  readonly S = SituacoesDocumento;

  readonly doc = signal<DecDocumento | null>(null);
  readonly erroCarga = signal<string | null>(null);
  vocabulario: DecVocabulario | null = null;
  processos: DecProcesso[] = [];

  /** Endereço local (blob) do PDF; o iframe recebe pelo DOM, sem a sanitização do Angular. */
  pdfSeguro: string | null = null;
  private pdfUrl: string | null = null;
  private pdfBlob: Blob | null = null;
  private pdfNome = '';
  erroPdf = false;

  // Formulário
  modo: ModoProcesso = 'nenhum';
  processoId: number | null = null;
  novoProcesso: DecProcessoForm = processoVazio();
  ajuste = { Situacao: '', TecnologiaIds: [] as number[], TemaIds: [] as number[] };
  TipoId: number | null = null;
  Numero = '';
  Data = '';
  Sessao = '';
  Unidade = '';
  DesfechoIds: number[] = [];
  Resumo = '';
  Pontos: string[] = [];
  /** O resumo detalhado como texto (as listas, um item por linha), pela chave do campo. */
  detalheTexto: Record<ChaveDetalhe, string> = detalheVazio();
  readonly camposDetalhe = CAMPOS_DETALHE;
  conferiIndicios = false;

  tentou = false;
  trabalhando = false;
  /** Resultado da última ação, lido pelo leitor de tela (região de status ao lado do título). */
  resultado = '';
  private focoPendente: string | null = null;
  private temporizador: ReturnType<typeof setTimeout> | null = null;
  private destruido = false;
  private id = 0;

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => {
      this.destruido = true;
      this.pararFila();
      this.soltarPdf();
    });
    this.rota.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
      const id = Number(p.get('id'));
      if (id !== this.id) {
        this.soltarPdf();
        this.doc.set(null);
        this.resultado = '';
      }
      this.id = id;
      if (this.noNavegador) this.carregar();
    });
  }

  ngAfterViewChecked(): void {
    if (!this.focoPendente || !this.raiz) return;
    const alvo = this.raiz.nativeElement.querySelector<HTMLElement>(this.focoPendente);
    this.focoPendente = null;
    alvo?.focus();
  }

  carregar(): void {
    this.pararFila();
    this.erroCarga.set(null);
    forkJoin({
      doc: this.documentos.obter(this.id),
      vocabulario: this.cadastros.vocabulario(),
      processos: this.cadastros.processos()
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ doc, vocabulario, processos }) => {
        this.vocabulario = vocabulario;
        this.processos = processos;
        this.aplicarDocumento(doc, true);
        this.carregarPdf();
      },
      error: erro => {
        if (erro?.status === 404) this.doc.set(null);
        this.erroCarga.set(erro?.status === 404 ? DOCUMENTO_SUMIU : mensagemDoErro(erro, 'Não foi possível carregar o documento.'));
      }
    });
  }

  // ── Estado ────────────────────────────────────────────────────────────────

  get situacao(): string {
    return this.doc()?.Situacao ?? '';
  }

  get naFila(): boolean {
    return SITUACOES_NA_FILA.includes(this.situacao);
  }

  get editavel(): boolean {
    return SITUACOES_EDITAVEIS.includes(this.situacao);
  }

  get publicado(): boolean {
    return this.situacao === SituacoesDocumento.Publicado;
  }

  /** Documento da importação do índice antigo: tipo e data são opcionais até para publicar (regra do servidor). */
  get importado(): boolean {
    return !!this.doc()?.Importado;
  }

  get indicios(): string[] {
    return this.doc()?.Sugestao?.IndiciosSigilo ?? [];
  }

  get processoEscolhido(): DecProcesso | null {
    return this.modo === 'existente' ? this.processos.find(p => p.Id === this.processoId) ?? null : null;
  }

  get tipos(): DecVocabularioItem[] {
    return (this.vocabulario?.Tipos ?? []).filter(t => t.Ativo || t.Id === this.TipoId);
  }

  /** O tipo que a IA achou e não está na lista ("Tipo: Portaria"): vai pronto para o "Novo tipo". */
  get tipoForaDoVocabulario(): string | null {
    const t = this.doc()?.TermosForaDoVocabulario?.find(x => x.startsWith('Tipo: '));
    return t ? t.slice(6).trim() || null : null;
  }

  /** Nome do tipo escolhido na lista (para os avisos de publicação). */
  get tipoDoDocumento(): string {
    return this.vocabulario?.Tipos.find(t => t.Id === this.TipoId)?.Nome ?? '';
  }

  /** Tipo que não vai para a página pública (fundamenta a decisão): o aviso evita publicar achando que aparece. */
  get tipoForaDaPagina(): boolean {
    const nome = this.tipoDoDocumento;
    return !!nome && TIPOS_FUNDAMENTO.includes(normalizarTexto(nome));
  }

  tipoCriado(item: DecVocabularioItem): void {
    if (this.vocabulario && !this.vocabulario.Tipos.some(t => t.Id === item.Id)) this.vocabulario.Tipos = [...this.vocabulario.Tipos, item];
    this.TipoId = item.Id;
  }

  get desfechosTermos(): DecVocabularioItem[] {
    return this.vocabulario?.Desfechos ?? [];
  }

  /** Sugestões da IA para o processo existente que ainda não estão nele. */
  get tecnologiasAcrescentar(): DecVocabularioItem[] {
    const s = this.doc()?.Sugestao?.TecnologiaIds ?? [];
    return (this.vocabulario?.Tecnologias ?? []).filter(t => s.includes(t.Id) && !this.ajuste.TecnologiaIds.includes(t.Id));
  }

  get temasAcrescentar(): DecVocabularioItem[] {
    const s = this.doc()?.Sugestao?.TemaIds ?? [];
    return (this.vocabulario?.Temas ?? []).filter(t => s.includes(t.Id) && !this.ajuste.TemaIds.includes(t.Id));
  }

  get situacaoSugerida(): string | null {
    const s = this.doc()?.Sugestao?.SituacaoSugerida?.trim();
    return s && s !== this.ajuste.Situacao.trim() ? s : null;
  }

  // ── Problemas para publicar ───────────────────────────────────────────────

  /** O que falta para publicar (no rascunho só valem os limites de tamanho). */
  problemas(paraPublicar: boolean): { campo: string; texto: string }[] {
    const p: { campo: string; texto: string }[] = [];
    if (paraPublicar) {
      if (this.modo === 'nenhum') p.push({ campo: '#dec-conf-modo-existente', texto: 'Escolha o processo ou cadastre um novo.' });
      if (this.modo === 'existente' && !this.processoId) p.push({ campo: '#dec-conf-processo', texto: 'Escolha o processo.' });
      if (this.modo === 'novo') {
        Object.values(problemasDoProcesso(this.novoProcesso)).forEach(texto => p.push({ campo: '[data-erro="sim"]', texto: `Novo processo: ${texto}` }));
      }
      if (!this.TipoId && !this.importado) p.push({ campo: '#dec-conf-tipo', texto: 'Escolha o tipo do documento.' });
      if (!this.Data && !this.importado) p.push({ campo: '#dec-conf-data', texto: 'Informe a data do documento.' });
      if (!this.Resumo.trim()) p.push({ campo: '#dec-conf-resumo', texto: 'Escreva o resumo.' });
      if (this.indicios.length && !this.conferiIndicios) {
        p.push({ campo: '#dec-conf-conferi', texto: 'Confira o indício de sigilo apontado pela IA e marque "Conferi o indício".' });
      }
    } else if (this.modo === 'novo') {
      Object.values(problemasDoProcesso(this.novoProcesso)).forEach(texto => p.push({ campo: '[data-erro="sim"]', texto: `Novo processo: ${texto}` }));
    }
    if (this.Resumo.length > 2000) p.push({ campo: '#dec-conf-resumo', texto: 'O resumo tem até 2.000 caracteres.' });
    if (this.Pontos.some(x => x.length > 500)) p.push({ campo: '#dec-conf-pontos', texto: 'Cada ponto tem até 500 caracteres.' });
    for (const c of CAMPOS_DETALHE) {
      const valor = this.detalheTexto[c.chave];
      const campo = '#dec-conf-det-' + c.chave;
      if (c.itens) {
        const itens = linhas(valor);
        if (itens.length > c.itens) p.push({ campo, texto: `${c.rotulo}: use até ${c.itens} itens.` });
        if (itens.some(x => x.length > 1000)) p.push({ campo, texto: `${c.rotulo}: cada item tem até 1.000 caracteres.` });
      } else if (valor.trim().length > 4000) {
        p.push({ campo, texto: `${c.rotulo}: até 4.000 caracteres.` });
      }
    }
    return p;
  }

  erroDe(campo: string): boolean {
    return this.tentou && this.problemas(this.intencaoPublicar).some(p => p.campo === campo);
  }

  intencaoPublicar = false;

  // ── Formulário ────────────────────────────────────────────────────────────

  escolherModo(modo: ModoProcesso): void {
    this.modo = modo;
    if (modo === 'existente' && this.processoId) this.aoEscolherProcesso(this.processoId);
  }

  aoEscolherProcesso(id: number | null): void {
    this.processoId = id;
    const p = this.processoEscolhido;
    this.ajuste = { Situacao: p?.Situacao ?? '', TecnologiaIds: [...(p?.TecnologiaIds ?? [])], TemaIds: [...(p?.TemaIds ?? [])] };
  }

  usarSituacaoSugerida(): void {
    this.ajuste.Situacao = this.doc()?.Sugestao?.SituacaoSugerida ?? this.ajuste.Situacao;
  }

  acrescentarSugeridas(): void {
    this.ajuste.TecnologiaIds = [...this.ajuste.TecnologiaIds, ...this.tecnologiasAcrescentar.map(t => t.Id)];
    this.ajuste.TemaIds = [...this.ajuste.TemaIds, ...this.temasAcrescentar.map(t => t.Id)];
  }

  /** Troca todos os campos pela sugestão da IA (depois de "Ler de novo", por exemplo). */
  usarSugestaoEmTudo(): void {
    if (!confirm('Trocar todos os campos do documento (e do processo novo) pela sugestão da IA? O que está na tela e não foi salvo se perde.')) return;
    const d = this.doc();
    if (d) this.montarFormulario(d, true);
  }

  acrescentarPonto(): void {
    if (this.Pontos.length >= MAX_PONTOS) return;
    this.Pontos = [...this.Pontos, ''];
    this.focoPendente = `#dec-conf-ponto-${this.Pontos.length - 1}`;
  }

  tirarPonto(i: number): void {
    this.Pontos = this.Pontos.filter((_, j) => j !== i);
    this.focoPendente = this.Pontos.length ? `#dec-conf-ponto-${Math.min(i, this.Pontos.length - 1)}` : '#dec-conf-acrescentar-ponto';
  }

  porChave(_: number, c: CampoDetalhe): string {
    return c.chave;
  }

  porIndice(i: number): number {
    return i;
  }

  // ── Ações ─────────────────────────────────────────────────────────────────

  /** Publicado continua publicado ao salvar: valem as mesmas regras de publicar (o servidor confere igual). */
  salvar(): void {
    this.intencaoPublicar = this.publicado;
    if (!this.conferirAntes(this.publicado)) return;
    const mensagem = !this.publicado ? 'Rascunho salvo.'
      : this.tipoForaDaPagina ? `Alterações salvas. O tipo ${this.tipoDoDocumento} não aparece na página pública.`
        : 'Alterações salvas. A página pública já mostra o que mudou.';
    this.executar(this.documentos.salvar(this.id, this.montarEnvio()), mensagem, true);
  }

  publicar(): void {
    this.intencaoPublicar = true;
    if (!this.conferirAntes(true)) return;
    const mensagem = this.tipoForaDaPagina
      ? `Documento publicado, mas o tipo ${this.tipoDoDocumento} não aparece na página pública.`
      : 'Documento publicado. Já aparece na página pública.';
    this.executar(this.documentos.publicar(this.id, this.montarEnvio()), mensagem, true);
  }

  despublicar(): void {
    if (!confirm('Despublicar este documento? Ele e o PDF saem da página pública na hora.')) return;
    this.executar(this.documentos.despublicar(this.id), 'Documento despublicado. Saiu da página pública.');
  }

  lerDeNovo(): void {
    const texto = this.situacao === SituacoesDocumento.Falhou
      ? 'Tentar a leitura pela IA de novo?'
      : 'A IA vai ler o PDF de novo e trocar a sugestão. O que você já salvou fica; o que está na tela e não foi salvo se perde. Continuar?';
    if (!confirm(texto)) return;
    this.executar(this.documentos.lerDeNovo(this.id), 'O documento voltou para a fila de leitura.', false, true);
  }

  liberarSigilo(): void {
    if (!confirm('Você conferiu o trecho e o documento é público? A liberação fica registrada com o seu nome, e a IA passa a ler o documento.')) return;
    this.executar(this.documentos.liberarSigilo(this.id), 'Liberado. O documento voltou para a fila de leitura.', false, true);
  }

  excluir(): void {
    if (!confirm('Excluir este documento e o PDF? Não dá para desfazer.')) return;
    this.trabalhando = true;
    this.documentos.excluir(this.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.trabalhando = false;
        this.notificacoes.success('Documento excluído.');
        this.router.navigate(['/decisoes/documentos']);
      },
      error: erro => {
        this.trabalhando = false;
        this.notificacoes.error(mensagemDoErro(erro, 'Não foi possível excluir o documento.'));
      }
    });
  }

  baixarPdf(): void {
    if (this.pdfBlob) baixarBlob(this.pdfBlob, this.pdfNome || `documento-${this.id}.pdf`);
  }

  // ── Interno ───────────────────────────────────────────────────────────────

  private conferirAntes(paraPublicar: boolean): boolean {
    this.tentou = true;
    const problemas = this.problemas(paraPublicar);
    if (!problemas.length) return true;
    this.focoPendente = '#dec-conf-resumo-erros';
    return false;
  }

  /**
   * Roda a ação e, dando certo, leva o foco ao título do documento (os botões mudam com a situação
   * e o que tinha o foco pode sumir) e escreve o resultado na região de status ao lado dele.
   */
  private executar(acao: Observable<DecDocumento>, sucesso: string, recarregarProcessos = false, refazerFormulario = false): void {
    if (this.trabalhando) return;
    this.trabalhando = true;
    this.resultado = '';
    acao.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: doc => {
        this.trabalhando = false;
        this.tentou = false;
        this.notificacoes.success(sucesso);
        this.resultado = sucesso;
        this.focoPendente = TITULO;
        if (recarregarProcessos && this.modo === 'novo') {
          // O processo novo foi criado: a tela passa a mostrá-lo como existente
          this.cadastros.processos().pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({ next: lista => { this.processos = lista; this.aplicarDocumento(doc, true); } });
          this.doc.set(doc);
          return;
        }
        this.aplicarDocumento(doc, refazerFormulario);
        if (recarregarProcessos && this.modo === 'existente') {
          this.cadastros.processos().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({ next: lista => { this.processos = lista; } });
        }
      },
      error: erro => {
        this.trabalhando = false;
        if (erro?.status === 404) {
          this.pararFila();
          this.doc.set(null);
          this.erroCarga.set(DOCUMENTO_SUMIU);
          return;
        }
        this.notificacoes.error(mensagemDoErro(erro, erro?.status === 409
          ? 'A situação do documento mudou. Atualize a página.'
          : 'Não foi possível concluir. Tente de novo.'));
      }
    });
  }

  private aplicarDocumento(doc: DecDocumento, refazerFormulario: boolean): void {
    const anterior = this.doc();
    this.doc.set(doc);
    const saiuDaFila = !!anterior && SITUACOES_NA_FILA.includes(anterior.Situacao) && !SITUACOES_NA_FILA.includes(doc.Situacao);
    if (refazerFormulario || saiuDaFila) this.montarFormulario(doc, false);
    if (saiuDaFila) {
      this.cadastros.processos().pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({ next: lista => { this.processos = lista; this.montarFormulario(doc, false); } });
    }
    if (SITUACOES_NA_FILA.includes(doc.Situacao)) this.agendarFila();
  }

  /** O que foi salvo; no que ainda não foi (ou com `soSugestao`), a sugestão da IA. */
  private montarFormulario(doc: DecDocumento, soSugestao: boolean): void {
    const s = doc.Sugestao;
    const salvo = <T>(valor: T | null | undefined): T | null => (soSugestao ? null : valor ?? null);
    const lista = <T>(valor: T[] | null | undefined, sugestao: T[] | null | undefined): T[] =>
      !soSugestao && valor && valor.length ? [...valor] : [...(sugestao ?? [])];

    this.TipoId = salvo(doc.TipoId) ?? s?.TipoId ?? null;
    this.Numero = salvo(doc.Numero) ?? s?.Numero ?? '';
    this.Data = salvo(doc.Data) ?? s?.Data ?? '';
    this.Sessao = salvo(doc.Sessao) ?? s?.Sessao ?? '';
    this.Unidade = salvo(doc.Unidade) ?? s?.Unidade ?? '';
    this.DesfechoIds = lista(doc.DesfechoIds, s?.DesfechoIds);
    this.Resumo = salvo(doc.Resumo) ?? s?.Resumo ?? '';
    this.Pontos = lista(doc.Pontos, s?.Pontos).slice(0, MAX_PONTOS);
    this.detalheTexto = detalheParaTexto(soSugestao ? doc.Sugestao?.Detalhe : doc.Detalhe);
    this.conferiIndicios = false;

    this.novoProcesso = {
      ...processoVazio(),
      Numero: s?.Processo ?? '',
      EmissorId: s?.EmissorId ?? null,
      OrgaoSigla: s?.OrgaoSigla ?? '',
      OrgaoNome: s?.OrgaoNome ?? null,
      Licitacao: s?.Licitacao ?? null,
      Modalidade: s?.Modalidade ?? null,
      Objeto: s?.Objeto ?? '',
      ValorEstimado: s?.ValorEstimado ?? null,
      Relator: s?.Relator ?? null,
      Situacao: s?.SituacaoSugerida ?? null,
      TecnologiaIds: [...(s?.TecnologiaIds ?? [])],
      TemaIds: [...(s?.TemaIds ?? [])]
    };

    const ligado = soSugestao ? null : doc.ProcessoId;
    const sugerido = doc.ProcessoSugeridoId && this.processos.some(p => p.Id === doc.ProcessoSugeridoId) ? doc.ProcessoSugeridoId : null;
    if (ligado) {
      this.modo = 'existente';
      this.aoEscolherProcesso(ligado);
    } else if (sugerido) {
      this.modo = 'existente';
      this.aoEscolherProcesso(sugerido);
    } else if (s && (s.Processo || s.Objeto)) {
      this.modo = 'novo';
      this.processoId = null;
    } else {
      this.modo = doc.ProcessoId ? 'existente' : 'nenhum';
      this.aoEscolherProcesso(doc.ProcessoId);
    }
  }

  private montarEnvio(): DecDocumentoForm {
    const opcional = (v: string) => v.trim() || null;
    let ajuste: DecDocumentoForm['Processo'] = null;
    const p = this.processoEscolhido;
    if (p) {
      const mesmo = (a: number[], b: number[]) => a.length === b.length && a.every(x => b.includes(x));
      const mudou = (this.ajuste.Situacao.trim() || null) !== (p.Situacao?.trim() || null)
        || !mesmo(this.ajuste.TecnologiaIds, p.TecnologiaIds) || !mesmo(this.ajuste.TemaIds, p.TemaIds);
      if (mudou) ajuste = { Situacao: this.ajuste.Situacao.trim() || null, TecnologiaIds: this.ajuste.TecnologiaIds, TemaIds: this.ajuste.TemaIds };
    }
    return {
      ProcessoId: this.modo === 'existente' ? this.processoId : null,
      NovoProcesso: this.modo === 'novo' ? processoLimpo(this.novoProcesso) : null,
      TipoId: this.TipoId,
      Numero: opcional(this.Numero),
      Data: this.Data || null,
      Sessao: opcional(this.Sessao),
      Unidade: opcional(this.Unidade),
      DesfechoIds: this.DesfechoIds,
      Resumo: opcional(this.Resumo),
      Pontos: this.Pontos.map(x => x.trim()).filter(Boolean),
      Detalhe: detalheDoTexto(this.detalheTexto),
      Processo: ajuste,
      ConferiIndiciosSigilo: this.conferiIndicios
    };
  }

  private carregarPdf(): void {
    if (this.pdfUrl || this.situacao === SituacoesDocumento.AguardandoPdf) return;
    this.documentos.pdf(this.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: resposta => {
        const blob = resposta.body;
        if (!blob) {
          this.erroPdf = true;
          return;
        }
        this.pdfBlob = new Blob([blob], { type: 'application/pdf' });
        this.pdfNome = nomeDoContentDisposition(resposta.headers.get('Content-Disposition')) ?? this.doc()?.NomeArquivo ?? '';
        this.pdfUrl = URL.createObjectURL(this.pdfBlob);
        this.pdfSeguro = this.pdfUrl;
      },
      error: () => this.erroPdf = true
    });
  }

  /**
   * Consulta silenciosa enquanto o documento está na fila. Para quando a tela fecha, e também no
   * 404 (o documento foi excluído: a tela diz isso) e no 401/403 (sem sessão ou sem acesso, o
   * interceptor já cuida; repetir só geraria mais recusas).
   */
  private agendarFila(): void {
    this.pararFila();
    if (!this.noNavegador || this.destruido) return;
    const id = this.id;
    this.temporizador = setTimeout(() => {
      this.temporizador = null;
      this.documentos.obter(id, semCarregamento()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: doc => {
          if (id === this.id) this.aplicarDocumento(doc, false);
        },
        error: erro => {
          if (id !== this.id) return;
          if (erro?.status === 404) {
            this.doc.set(null);
            this.erroCarga.set(DOCUMENTO_SUMIU);
          } else if (erro?.status !== 401 && erro?.status !== 403) {
            this.agendarFila();
          }
        }
      });
    }, INTERVALO_FILA_MS);
  }

  private pararFila(): void {
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = null;
  }

  private soltarPdf(): void {
    if (this.pdfUrl) URL.revokeObjectURL(this.pdfUrl);
    this.pdfUrl = null;
    this.pdfSeguro = null;
    this.pdfBlob = null;
    this.pdfNome = '';
    this.erroPdf = false;
  }
}
