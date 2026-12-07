import { Component, EventEmitter, Input, OnInit, Output, inject } from '@angular/core';
import { CommonModule, DOCUMENT } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DialogoDirective } from '../../core/acessibilidade/dialogo.directive';
import { NotificationService } from '../../core/services/notification.service';
import {
  FiltrosPagina,
  TemaIncorporado,
  codigoParaIncorporar,
  copiarTexto,
  enderecoDaPagina,
  temFiltro
} from './pagina-publica';

/**
 * Janela "Incorporar em outro site" da página pública das decisões de TIC: o código do iframe
 * (com o script opcional da altura) e o link, na origem do próprio site. Com filtros aplicados,
 * oferece levá-los no endereço; o tema também pode ir. Mesmo desenho da janela do painel
 * público da Supervisão.
 */
@Component({
  selector: 'app-dec-incorporar',
  standalone: true,
  imports: [CommonModule, FormsModule, DialogoDirective],
  template: `
<div class="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" (click)="fechar.emit()">
  <div appDialogo aria-labelledby="dec-inc-titulo" aria-describedby="dec-inc-texto" (fechar)="fechar.emit()" (click)="$event.stopPropagation()"
       class="bg-white rounded-lg shadow-xl w-full max-w-2xl max-h-full overflow-y-auto p-6">
    <div class="flex items-start justify-between gap-4 mb-2">
      <h2 id="dec-inc-titulo" class="text-base font-semibold text-blue-900">Incorporar as decisões e orientações em outro site</h2>
      <button type="button" (click)="fechar.emit()" aria-label="Fechar" title="Fechar"
              class="p-1 rounded-md text-gray-500 hover:text-gray-700 hover:bg-gray-100">
        <span class="material-icons text-xl leading-none" aria-hidden="true">close</span>
      </button>
    </div>
    <p id="dec-inc-texto" class="text-sm text-gray-600 leading-relaxed mb-4">
      Cole o código no HTML da página do seu site. O índice aparece sem o cabeçalho do SGDP, com a busca, os
      filtros e o resumo detalhado de cada decisão. O script é opcional: ele ajusta a altura do quadro ao conteúdo; sem ele, o
      quadro fica com 1.200 px de altura e rola por dentro.
    </p>

    <label *ngIf="temFiltros" class="flex items-start gap-2 text-sm text-gray-700 mb-4">
      <input type="checkbox" class="mt-1" [(ngModel)]="levarFiltros" (ngModelChange)="montar()" name="dec-inc-filtros">
      <span>Abrir já com a busca e os filtros de agora <span class="text-xs text-gray-500 italic">({{ resumoFiltros }})</span></span>
    </label>

    <div class="mb-4">
      <label for="dec-inc-tema" class="block text-xs font-semibold text-gray-600 mb-1">Tema da página</label>
      <select id="dec-inc-tema" name="dec-inc-tema" [(ngModel)]="tema" (ngModelChange)="montar()"
              class="px-3 py-2 border border-gray-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500">
        <option *ngFor="let t of temas" [ngValue]="t.valor">{{ t.rotulo }}</option>
      </select>
    </div>

    <label for="dec-inc-codigo" class="block text-xs font-semibold text-gray-600 mb-1">Código para colar no site</label>
    <textarea id="dec-inc-codigo" readonly rows="11" spellcheck="false" [value]="codigo"
              class="w-full px-3 py-2 border border-gray-300 rounded-md text-xs font-mono bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500"></textarea>

    <div class="flex flex-wrap justify-end gap-2 mt-4">
      <button type="button" (click)="copiarLink()"
              class="inline-flex items-center gap-2 text-sm font-semibold text-blue-700 border border-blue-600 rounded-md px-4 py-2 hover:bg-blue-50">
        <span class="material-icons text-lg leading-none" aria-hidden="true">link</span>Copiar só o link
      </button>
      <button type="button" (click)="copiarCodigo()"
              class="inline-flex items-center gap-2 bg-blue-600 text-white text-sm font-semibold py-2 px-4 rounded-md hover:bg-blue-700">
        <span class="material-icons text-lg leading-none" aria-hidden="true">content_copy</span>Copiar código
      </button>
    </div>
  </div>
</div>`
})
export class DecIncorporarComponent implements OnInit {
  /** Filtros da página pública no momento (nulo no aviso do módulo interno). */
  @Input() filtros: FiltrosPagina | null = null;
  @Input() resumoFiltros = '';
  @Output() readonly fechar = new EventEmitter<void>();

  private readonly documento = inject(DOCUMENT);
  private readonly notificacoes = inject(NotificationService);

  temFiltros = false;
  levarFiltros = false;
  tema: TemaIncorporado = '';
  codigo = '';

  readonly temas: { valor: TemaIncorporado; rotulo: string }[] = [
    { valor: '', rotulo: 'Igual ao do visitante (padrão)' },
    { valor: 'claro', rotulo: 'Claro' },
    { valor: 'escuro', rotulo: 'Escuro' },
    { valor: 'alto-contraste', rotulo: 'Alto contraste' }
  ];

  ngOnInit(): void {
    this.temFiltros = temFiltro(this.filtros);
    this.levarFiltros = this.temFiltros;
    this.montar();
  }

  montar(): void {
    const origem = this.origem();
    this.codigo = codigoParaIncorporar(origem, enderecoDaPagina(origem, {
      incorporado: true,
      filtros: this.levarFiltros ? this.filtros : null,
      tema: this.tema
    }));
  }

  async copiarCodigo(): Promise<void> {
    await this.copiar(this.codigo, 'Código copiado.');
  }

  async copiarLink(): Promise<void> {
    await this.copiar(enderecoDaPagina(this.origem(), { filtros: this.levarFiltros ? this.filtros : null }), 'Link copiado.');
  }

  private async copiar(texto: string, mensagem: string): Promise<void> {
    if (await copiarTexto(texto)) this.notificacoes.success(mensagem, 3000);
    else this.notificacoes.warning('Não foi possível copiar. Selecione o texto e copie com Ctrl+C.');
  }

  private origem(): string {
    return this.documento.location?.origin ?? '';
  }
}
