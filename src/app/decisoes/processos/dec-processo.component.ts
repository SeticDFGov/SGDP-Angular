import { AfterViewChecked, Component, ElementRef, OnInit, PLATFORM_ID, ViewChild, inject, signal } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { forkJoin, of } from 'rxjs';
import { NotificationService } from '../../core/services/notification.service';
import { DecDocumentoResumo, DecProcesso, DecProcessoForm, DecVocabulario } from '../../../api/decisoes/interface';
import { DecCadastrosService } from '../services/dec-cadastros.service';
import { DecProcessoFormComponent, problemasDoProcesso, processoLimpo, processoVazio } from '../shared/dec-processo-form.component';
import { dataBr, mensagemDoErro, rotuloSituacao, seloSituacao } from '../shared/dec-rotulos';

/**
 * Criar ou editar um processo e ver os documentos dele com a situação. Salvar um processo com
 * documento publicado muda a página pública na hora. Processo com documento ligado não se exclui.
 */
@Component({
  selector: 'app-dec-processo',
  standalone: true,
  imports: [CommonModule, RouterModule, DecProcessoFormComponent],
  template: `
<div #raiz>
  <a routerLink="/decisoes/processos" class="inline-flex items-center gap-1 text-sm font-semibold text-blue-700 underline mb-3">
    <span class="material-icons text-base leading-none" aria-hidden="true">arrow_back</span>Voltar para os processos
  </a>

  <p *ngIf="erroCarga()" class="bg-white rounded-lg shadow p-6 text-sm text-red-700">{{ erroCarga() }}</p>
  <p *ngIf="!vocabulario && !erroCarga()" class="bg-white rounded-lg shadow p-6 text-sm text-gray-600">Carregando...</p>

  <div *ngIf="vocabulario as v" class="bg-white rounded-lg shadow p-6 mb-4 max-w-5xl">
    <h1 class="text-lg font-semibold text-gray-900 mb-1">{{ processo ? 'Processo ' + processo.Numero : 'Novo processo' }}</h1>
    <p *ngIf="processo" class="text-sm text-gray-600 mb-4">{{ processo.DocumentosPublicados }} de {{ processo.TotalDocumentos }} documentos
      publicados<ng-container *ngIf="processo.DocumentosPublicados">: o que você salvar aqui muda a página pública na hora</ng-container>.</p>
    <p *ngIf="!processo" class="text-sm text-gray-600 mb-4">Os campos com asterisco são obrigatórios.</p>

    <div *ngIf="tentou && listaProblemas.length" id="dec-proc-erros" tabindex="-1"
         class="border-l-4 border-red-600 bg-red-50 rounded-r-md p-3 text-sm mb-4">
      <p class="font-semibold text-red-800">Antes de salvar, corrija:</p>
      <ul class="list-disc pl-5 text-red-800"><li *ngFor="let p of listaProblemas">{{ p }}</li></ul>
    </div>

    <app-dec-processo-form [form]="form" [vocabulario]="v" idBase="dec-proc" [tentou]="tentou"></app-dec-processo-form>

    <div class="flex flex-wrap items-center gap-2 mt-5 pt-4 border-t border-gray-200">
      <button type="button" (click)="salvar()" [disabled]="salvando"
              class="inline-flex items-center gap-1 px-5 py-2 rounded-md bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-50">
        <span class="material-icons text-lg leading-none" aria-hidden="true">save</span>{{ salvando ? 'Salvando...' : 'Salvar processo' }}
      </button>
      <button *ngIf="processo" type="button" (click)="excluir()" [disabled]="salvando || documentos.length > 0"
              class="inline-flex items-center gap-1 px-4 py-2 rounded-md border border-red-600 text-sm font-semibold text-red-700 bg-white hover:bg-red-50 disabled:opacity-50">
        <span class="material-icons text-lg leading-none" aria-hidden="true">delete</span>Excluir processo
      </button>
      <span *ngIf="processo && documentos.length" class="text-xs text-gray-500 italic">Só dá para excluir o processo sem documentos.</span>
    </div>
  </div>

  <section *ngIf="processo" class="bg-white rounded-lg shadow p-6 max-w-5xl" aria-labelledby="dec-proc-docs">
    <h2 id="dec-proc-docs" class="text-base font-semibold text-gray-900 mb-3">Documentos do processo</h2>
    <p *ngIf="!documentos.length" class="text-sm text-gray-600">Nenhum documento ligado a este processo.</p>
    <ul *ngIf="documentos.length" class="divide-y divide-gray-200 text-sm">
      <li *ngFor="let d of documentos" class="flex flex-wrap items-start gap-2 py-2">
        <span class="inline-block px-2 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap" [ngClass]="seloSituacao(d.Situacao)">{{ rotuloSituacao(d.Situacao) }}</span>
        <span class="flex-1 min-w-0">
          <span class="block font-semibold text-gray-900">{{ d.Numero || d.Tipo || d.NomeArquivo }}</span>
          <span class="block text-xs text-gray-600 break-all">{{ dataBr(d.Data) }} · {{ d.NomeArquivo }}</span>
        </span>
        <a [routerLink]="['/decisoes/documentos', d.Id]" class="text-sm font-semibold text-blue-700 underline">Abrir</a>
      </li>
    </ul>
  </section>
</div>`
})
export class DecProcessoComponent implements OnInit, AfterViewChecked {
  private readonly servico = inject(DecCadastrosService);
  private readonly notificacoes = inject(NotificationService);
  private readonly rota = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly noNavegador = isPlatformBrowser(inject(PLATFORM_ID));

  @ViewChild('raiz') private raiz?: ElementRef<HTMLElement>;

  readonly dataBr = dataBr;
  readonly rotuloSituacao = rotuloSituacao;
  readonly seloSituacao = seloSituacao;
  readonly erroCarga = signal<string | null>(null);

  vocabulario: DecVocabulario | null = null;
  processo: DecProcesso | null = null;
  documentos: DecDocumentoResumo[] = [];
  form: DecProcessoForm = processoVazio();
  tentou = false;
  salvando = false;
  private focoPendente: string | null = null;

  ngOnInit(): void {
    this.rota.paramMap.subscribe(p => {
      const id = p.get('id');
      if (this.noNavegador) this.carregar(id && id !== 'novo' ? Number(id) : null);
    });
  }

  ngAfterViewChecked(): void {
    if (!this.focoPendente || !this.raiz) return;
    const alvo = this.raiz.nativeElement.querySelector<HTMLElement>(this.focoPendente);
    this.focoPendente = null;
    alvo?.focus();
  }

  get listaProblemas(): string[] {
    return Object.values(problemasDoProcesso(this.form));
  }

  carregar(id: number | null): void {
    this.erroCarga.set(null);
    forkJoin({ vocabulario: this.servico.vocabulario(), detalhe: id ? this.servico.processo(id) : of(null) }).subscribe({
      next: ({ vocabulario, detalhe }) => {
        this.vocabulario = vocabulario;
        this.aplicar(detalhe?.Processo ?? null, detalhe?.Documentos ?? []);
      },
      error: erro => this.erroCarga.set(erro?.status === 404 ? 'Este processo não existe mais.' : mensagemDoErro(erro, 'Não foi possível carregar o processo.'))
    });
  }

  salvar(): void {
    this.tentou = true;
    if (this.listaProblemas.length) {
      this.focoPendente = '#dec-proc-erros';
      return;
    }
    this.salvando = true;
    const dados = processoLimpo(this.form);
    const acao = this.processo ? this.servico.alterarProcesso(this.processo.Id, dados) : this.servico.criarProcesso(dados);
    acao.subscribe({
      next: salvo => {
        this.salvando = false;
        this.tentou = false;
        this.notificacoes.success(this.processo ? 'Processo salvo.' : 'Processo cadastrado.');
        if (!this.processo) {
          this.router.navigate(['/decisoes/processos', salvo.Id], { replaceUrl: true });
          return;
        }
        this.aplicar(salvo, this.documentos);
      },
      error: erro => {
        this.salvando = false;
        this.notificacoes.error(mensagemDoErro(erro, 'Não foi possível salvar o processo.'));
      }
    });
  }

  excluir(): void {
    if (!this.processo || !confirm(`Excluir o processo ${this.processo.Numero}? Não dá para desfazer.`)) return;
    this.salvando = true;
    this.servico.excluirProcesso(this.processo.Id).subscribe({
      next: () => {
        this.salvando = false;
        this.notificacoes.success('Processo excluído.');
        this.router.navigate(['/decisoes/processos']);
      },
      error: erro => {
        this.salvando = false;
        this.notificacoes.error(mensagemDoErro(erro, 'Não foi possível excluir o processo.'));
      }
    });
  }

  private aplicar(processo: DecProcesso | null, documentos: DecDocumentoResumo[]): void {
    this.processo = processo;
    this.documentos = documentos;
    this.form = processo ? {
      Numero: processo.Numero, EmissorId: processo.EmissorId, OrgaoSigla: processo.OrgaoSigla, OrgaoNome: processo.OrgaoNome,
      Licitacao: processo.Licitacao, Modalidade: processo.Modalidade, Objeto: processo.Objeto, ValorEstimado: processo.ValorEstimado,
      Relator: processo.Relator, Situacao: processo.Situacao, TecnologiaIds: [...processo.TecnologiaIds], TemaIds: [...processo.TemaIds]
    } : processoVazio();
  }
}
