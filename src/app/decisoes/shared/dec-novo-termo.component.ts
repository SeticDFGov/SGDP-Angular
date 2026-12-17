import { Component, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DecVocabularioItem, ListaVocabulario } from '../../../api/decisoes/interface';
import { DecCadastrosService } from '../services/dec-cadastros.service';
import { mensagemDoErro } from './dec-rotulos';

/** Nome sem acento, sem caixa e sem espaço sobrando (a mesma ideia do servidor). */
function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * "+ Novo tipo" e "+ Novo emissor" ao lado da lista: o tipo de documento e o emissor são
 * abertos (portaria do MGI, nota técnica de outro órgão...). Cria o item no vocabulário e
 * devolve para quem usa escolhê-lo. Nome que já existe na lista só é escolhido.
 */
@Component({
  selector: 'app-dec-novo-termo',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <button *ngIf="!aberto()" type="button" (click)="abrir()"
            class="inline-flex items-center gap-1 mt-1 text-xs font-semibold text-blue-700 hover:underline">
      <span class="material-icons text-base leading-none" aria-hidden="true">add</span>{{ rotuloBotao }}
    </button>
    <div *ngIf="aberto()" class="mt-2 flex flex-wrap items-center gap-2">
      <label [for]="idCampo" class="sr-only">{{ rotuloCampo }}</label>
      <input [id]="idCampo" type="text" maxlength="120" [(ngModel)]="nome" [placeholder]="exemplo" (keydown.enter)="$event.preventDefault(); adicionar()"
             class="flex-1 min-w-0 px-3 py-1.5 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
      <button type="button" (click)="adicionar()" [disabled]="salvando() || !nome.trim()"
              class="px-3 py-1.5 rounded-md text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50">Adicionar</button>
      <button type="button" (click)="fechar()" class="px-3 py-1.5 rounded-md text-sm font-semibold text-gray-700 hover:bg-gray-50">Cancelar</button>
      <p *ngIf="erro()" class="basis-full text-xs text-red-700" role="alert">{{ erro() }}</p>
    </div>
  `
})
export class DecNovoTermoComponent {
  private readonly cadastros = inject(DecCadastrosService);

  @Input({ required: true }) lista!: Extract<ListaVocabulario, 'tipos' | 'emissores'>;
  @Input({ required: true }) existentes: DecVocabularioItem[] = [];
  @Input() idBase = 'dec-novo';
  /** Nome que a IA achou e não está na lista: já vem no campo. */
  @Input() sugestao: string | null = null;
  @Output() criado = new EventEmitter<DecVocabularioItem>();

  readonly aberto = signal(false);
  readonly salvando = signal(false);
  readonly erro = signal('');
  nome = '';

  get idCampo(): string {
    return `${this.idBase}-novo-${this.lista}`;
  }

  get rotuloBotao(): string {
    return this.lista === 'tipos' ? 'Novo tipo' : 'Novo emissor';
  }

  get rotuloCampo(): string {
    return this.lista === 'tipos' ? 'Nome do novo tipo de documento' : 'Nome do novo emissor';
  }

  get exemplo(): string {
    return this.lista === 'tipos' ? 'Ex.: Portaria' : 'Ex.: MGI';
  }

  abrir(): void {
    this.nome = this.sugestao ?? '';
    this.erro.set('');
    this.aberto.set(true);
    setTimeout(() => document.getElementById(this.idCampo)?.focus());
  }

  fechar(): void {
    this.aberto.set(false);
  }

  adicionar(): void {
    const nome = this.nome.trim().replace(/\s+/g, ' ');
    if (!nome || this.salvando()) return;
    const igual = this.existentes.find(t => normalizar(t.Nome) === normalizar(nome));
    if (igual) {
      this.criado.emit(igual);
      this.fechar();
      return;
    }
    this.salvando.set(true);
    this.erro.set('');
    this.cadastros.criarTermo(this.lista, { Nome: nome, Descricao: null, Ordem: null, Ativo: true, Categoria: null, ContaComoSuspensao: null })
      .subscribe({
        next: item => {
          this.salvando.set(false);
          this.criado.emit(item);
          this.fechar();
        },
        error: erro => {
          this.salvando.set(false);
          this.erro.set(mensagemDoErro(erro, 'Não foi possível adicionar. Tente de novo.'));
        }
      });
  }
}
