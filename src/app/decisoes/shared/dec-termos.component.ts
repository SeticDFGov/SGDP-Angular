import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { DecVocabularioItem } from '../../../api/decisoes/interface';

/**
 * Escolha de vários termos do vocabulário (tecnologias, temas, desfechos) num `fieldset` com
 * caixas de marcar. Mostra os ativos e, dos inativos, só os já escolhidos (continuam valendo
 * onde estão, mas não se escolhem de novo). `sugeridos` marca os que a IA sugeriu.
 */
@Component({
  selector: 'app-dec-termos',
  standalone: true,
  imports: [CommonModule],
  template: `
<fieldset class="border border-gray-200 rounded-md p-3" [attr.aria-describedby]="ajuda ? idBase + '-ajuda' : null">
  <legend class="px-1 text-sm font-semibold text-gray-900">{{ rotulo }}</legend>
  <p *ngIf="ajuda" [id]="idBase + '-ajuda'" class="text-xs text-gray-500 italic mb-2">{{ ajuda }}</p>
  <div class="grid grid-cols-1 sm:grid-cols-2 gap-1">
    <label *ngFor="let t of visiveis" class="flex items-start gap-2 text-sm text-gray-800 px-1 py-0.5 rounded-md"
           [ngClass]="escolhidos.includes(t.Id) ? 'bg-blue-50' : ''">
      <input type="checkbox" class="mt-1 w-4 h-4" [checked]="escolhidos.includes(t.Id)" [disabled]="desabilitado"
             (change)="alternar(t.Id, $any($event.target).checked)">
      <span>{{ t.Nome }}<span *ngIf="!t.Ativo" class="text-xs text-gray-600"> (desativado)</span><span
            *ngIf="sugeridos.includes(t.Id)" class="ml-1 px-1.5 rounded text-xs font-semibold bg-purple-50 text-purple-800">sugerido pela IA</span></span>
    </label>
  </div>
  <p *ngIf="!visiveis.length" class="text-sm text-gray-600">Nenhum termo ativo nesta lista.</p>
</fieldset>`
})
export class DecTermosComponent {
  @Input({ required: true }) idBase!: string;
  @Input({ required: true }) rotulo!: string;
  @Input() ajuda = '';
  @Input() termos: DecVocabularioItem[] = [];
  @Input() escolhidos: number[] = [];
  @Input() sugeridos: number[] = [];
  @Input() desabilitado = false;
  @Output() readonly mudou = new EventEmitter<number[]>();

  get visiveis(): DecVocabularioItem[] {
    return this.termos.filter(t => t.Ativo || this.escolhidos.includes(t.Id));
  }

  alternar(id: number, marcado: boolean): void {
    const sem = this.escolhidos.filter(x => x !== id);
    this.mudou.emit(marcado ? [...sem, id] : sem);
  }
}
