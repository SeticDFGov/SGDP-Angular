import { Component, OnInit, PLATFORM_ID, inject, signal } from '@angular/core';
import { CommonModule, DOCUMENT, isPlatformBrowser } from '@angular/common';
import { RouterOutlet } from '@angular/router';
import { NotificationService } from '../core/services/notification.service';
import { DecSituacaoModulo } from '../../api/decisoes/interface';
import { DecDocumentosService } from './services/dec-documentos.service';
import { DecIncorporarComponent } from './publico/dec-incorporar.component';
import { CAMINHO_PAGINA_PUBLICA, copiarTexto } from './publico/pagina-publica';

/**
 * Moldura do módulo (rota-mãe de /decisoes): no topo, o aviso da página pública, como no painel
 * interno da Supervisão (link, "Copiar link" e "Código para incorporar"), e o aviso de quando a
 * leitura pela IA está desligada. As telas vêm no outlet.
 */
@Component({
  selector: 'app-dec-modulo',
  standalone: true,
  imports: [CommonModule, RouterOutlet, DecIncorporarComponent],
  template: `
<div class="tela-pgia max-w-screen-2xl mx-auto">
  <div class="border-l-4 border-green-600 bg-green-50 p-4 text-sm leading-relaxed rounded-r-md mb-4 flex items-start gap-3">
    <span class="material-icons text-green-700" aria-hidden="true">public</span>
    <div class="min-w-0">
      <p><strong class="text-green-800">Página pública no ar.</strong> Qualquer pessoa vê, sem senha, os documentos
      publicados: o resumo, a classificação e o PDF. Outros sites podem incorporar a página.</p>
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2 mt-2">
        <a [href]="caminhoPublico" target="_blank" rel="noopener" aria-label="Abrir a página pública numa aba nova"
           class="inline-flex items-center gap-1 font-semibold text-blue-700 underline break-all">
          {{ enderecoPublico }}<span class="material-icons text-base leading-none" aria-hidden="true">open_in_new</span>
        </a>
        <button type="button" (click)="copiarLink()"
                class="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 border border-blue-200 rounded-md px-2 py-1 bg-white hover:bg-blue-50">
          <span class="material-icons text-sm leading-none" aria-hidden="true">content_copy</span>Copiar link
        </button>
        <button type="button" (click)="incorporarAberto.set(true)"
                class="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 border border-blue-200 rounded-md px-2 py-1 bg-white hover:bg-blue-50">
          <span class="material-icons text-sm leading-none" aria-hidden="true">code</span>Código para incorporar
        </button>
      </div>
    </div>
  </div>

  <div *ngIf="situacao() && !situacao()!.IaConfigurada"
       class="border-l-4 border-yellow-500 bg-yellow-50 p-4 text-sm leading-relaxed rounded-r-md mb-4">
    <strong>A leitura pela IA está desligada.</strong> Os PDFs enviados vão direto para a conferência com o formulário vazio,
    para preencher à mão. Quem cuida do servidor liga a IA na configuração.
  </div>

  <app-dec-incorporar *ngIf="incorporarAberto()" (fechar)="incorporarAberto.set(false)"></app-dec-incorporar>

  <router-outlet></router-outlet>
</div>`
})
export class DecModuloComponent implements OnInit {
  private readonly documento = inject(DOCUMENT);
  private readonly notificacoes = inject(NotificationService);
  private readonly documentos = inject(DecDocumentosService);

  readonly caminhoPublico = CAMINHO_PAGINA_PUBLICA;
  /** O endereço como aparece no aviso: o host deste site (produção ou homologação). */
  readonly enderecoPublico = (this.documento.location?.host ?? '') + CAMINHO_PAGINA_PUBLICA;
  readonly incorporarAberto = signal(false);
  readonly situacao = signal<DecSituacaoModulo | null>(null);

  private readonly noNavegador = isPlatformBrowser(inject(PLATFORM_ID));

  ngOnInit(): void {
    if (!this.noNavegador) return;
    // Sem a situação (falha ou tabelas ainda não criadas) só não aparece o aviso da IA
    this.documentos.situacao().subscribe({ next: s => this.situacao.set(s), error: () => this.situacao.set(null) });
  }

  async copiarLink(): Promise<void> {
    const endereco = (this.documento.location?.origin ?? '') + CAMINHO_PAGINA_PUBLICA;
    if (await copiarTexto(endereco)) this.notificacoes.success('Link copiado.', 3000);
    else this.notificacoes.warning('Não foi possível copiar. Selecione o endereço e copie com Ctrl+C.');
  }
}
