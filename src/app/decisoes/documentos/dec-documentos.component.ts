import { Component, DestroyRef, OnInit, PLATFORM_ID, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule, Location, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { DecDocumentoResumo, DecPaginaDocumentos, SituacoesDocumento } from '../../../api/decisoes/interface';
import { DecDocumentosService } from '../services/dec-documentos.service';
import { semCarregamento } from '../../core/carregamento/sem-carregamento';
import { SITUACOES_NA_FILA, SITUACOES_PEDEM_ACAO, dataBr, mensagemDoErro, rotuloSituacao, seloSituacao } from '../shared/dec-rotulos';

interface Grupo {
  id: string;
  rotulo: string;
  situacoes: string[];
  /** Só aparece quando há documento nele. */
  soComDocumento?: boolean;
}

const GRUPOS: Grupo[] = [
  { id: 'acao', rotulo: 'Pedem ação', situacoes: SITUACOES_PEDEM_ACAO },
  { id: 'fila', rotulo: 'Na fila de leitura', situacoes: SITUACOES_NA_FILA },
  { id: 'publicados', rotulo: 'Publicados', situacoes: [SituacoesDocumento.Publicado] },
  { id: 'despublicados', rotulo: 'Despublicados', situacoes: [SituacoesDocumento.Despublicado], soComDocumento: true },
  { id: 'aguardando-pdf', rotulo: 'Aguardando o PDF da importação', situacoes: [SituacoesDocumento.AguardandoPdf], soComDocumento: true },
  { id: 'todos', rotulo: 'Todos', situacoes: [] }
];

const TAMANHO = 20;
/** Intervalo da atualização automática enquanto há documento na fila de leitura. */
const INTERVALO_FILA_MS = 5000;

/**
 * Lista dos documentos com a situação. O filtro padrão é o que pede ação (aguardando
 * conferência, retidos, sem texto e falhou). Enquanto há documento na fila de leitura
 * (`recebido` ou `lendo`), a lista se atualiza sozinha a cada 5 s, em requisição silenciosa
 * (`semCarregamento()`), sem acender o indicador de carregamento.
 */
@Component({
  selector: 'app-dec-documentos',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './dec-documentos.component.html'
})
export class DecDocumentosComponent implements OnInit {
  private readonly servico = inject(DecDocumentosService);
  private readonly rota = inject(ActivatedRoute);
  private readonly local = inject(Location);
  private readonly destroyRef = inject(DestroyRef);
  private readonly noNavegador = isPlatformBrowser(inject(PLATFORM_ID));

  readonly rotuloSituacao = rotuloSituacao;
  readonly seloSituacao = seloSituacao;
  readonly dataBr = dataBr;

  readonly carregando = signal(true);
  /** Mensagem da falha ao carregar (a do servidor, quando ele manda). */
  readonly erro = signal<string | null>(null);
  readonly pagina = signal<DecPaginaDocumentos | null>(null);

  grupo = 'acao';
  busca = '';
  private buscaAplicada = '';
  numeroPagina = 1;
  private temporizador: ReturnType<typeof setTimeout> | null = null;
  /** Descarta a resposta atrasada de uma busca anterior. */
  private pedido = 0;
  /** A tela saiu: nenhuma atualização automática pode ser agendada depois disso. */
  private destruido = false;

  ngOnInit(): void {
    const q = this.rota.snapshot.queryParamMap;
    const grupo = q.get('grupo');
    if (grupo && GRUPOS.some(g => g.id === grupo)) this.grupo = grupo;
    this.busca = this.buscaAplicada = q.get('busca') ?? '';
    this.destroyRef.onDestroy(() => {
      this.destruido = true;
      this.pararFila();
    });
    if (this.noNavegador) this.carregar();
  }

  get grupos(): Grupo[] {
    return GRUPOS.filter(g => !g.soComDocumento || this.contagem(g) > 0 || g.id === this.grupo);
  }

  contagem(g: Grupo): number {
    const c = this.pagina()?.Contagens ?? {};
    const situacoes = g.situacoes.length ? g.situacoes : Object.keys(c);
    return situacoes.reduce((s, x) => s + (c[x] ?? 0), 0);
  }

  get naFila(): number {
    const c = this.pagina()?.Contagens ?? {};
    return SITUACOES_NA_FILA.reduce((s, x) => s + (c[x] ?? 0), 0);
  }

  escolherGrupo(id: string): void {
    this.grupo = id;
    this.numeroPagina = 1;
    this.gravarNoEndereco();
    this.carregar();
  }

  buscar(): void {
    this.buscaAplicada = this.busca;
    this.numeroPagina = 1;
    this.gravarNoEndereco();
    this.carregar();
  }

  irPara(pagina: number): void {
    this.numeroPagina = pagina;
    this.carregar();
  }

  get totalPaginas(): number {
    return Math.max(1, Math.ceil((this.pagina()?.Total ?? 0) / TAMANHO));
  }

  get inicio(): number {
    return (this.numeroPagina - 1) * TAMANHO + 1;
  }

  /** Carrega a lista; `silenciosa` na atualização automática (sem o indicador e sem trocar a tela por "Carregando"). */
  carregar(silenciosa = false): void {
    this.pararFila();
    const pedido = ++this.pedido;
    if (!silenciosa) {
      this.carregando.set(true);
      this.erro.set(null);
    }
    const situacoes = GRUPOS.find(g => g.id === this.grupo)?.situacoes ?? [];
    this.servico.listar({ situacoes, busca: this.buscaAplicada, pagina: this.numeroPagina, tamanho: TAMANHO },
      silenciosa ? semCarregamento() : undefined).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: pagina => {
        if (pedido !== this.pedido) return;
        this.pagina.set(pagina);
        this.carregando.set(false);
        this.erro.set(null);
        this.agendarFila();
      },
      error: erro => {
        if (pedido !== this.pedido) return;
        this.carregando.set(false);
        // Falha na atualização automática não apaga a lista que está na tela (sem sessão ou
        // sem acesso, para de tentar)
        if (!silenciosa || !this.pagina()) this.erro.set(mensagemDoErro(erro, 'Não foi possível carregar os documentos.'));
        else if (erro?.status !== 401 && erro?.status !== 403) this.agendarFila();
      }
    });
  }

  porId(_: number, d: DecDocumentoResumo): number {
    return d.Id;
  }

  acao(d: DecDocumentoResumo): string {
    return d.Situacao === SituacoesDocumento.Publicado || d.Situacao === SituacoesDocumento.AguardandoPdf ? 'Abrir' : 'Conferir';
  }

  private agendarFila(): void {
    if (!this.noNavegador || this.destruido || this.naFila === 0) return;
    this.temporizador = setTimeout(() => this.carregar(true), INTERVALO_FILA_MS);
  }

  private pararFila(): void {
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = null;
  }

  private gravarNoEndereco(): void {
    const q = new URLSearchParams();
    if (this.grupo !== 'acao') q.set('grupo', this.grupo);
    if (this.buscaAplicada.trim()) q.set('busca', this.buscaAplicada.trim());
    this.local.replaceState(this.local.path().split('?')[0], q.toString());
  }
}
