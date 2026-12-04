import { Component, OnInit, PLATFORM_ID, inject, signal } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { DecProcesso } from '../../../api/decisoes/interface';
import { DecCadastrosService } from '../services/dec-cadastros.service';
import { dataBr, mensagemDoErro } from '../shared/dec-rotulos';

/**
 * Lista dos processos (um processo agrupa os documentos, como no índice antigo). O processo
 * aparece na página pública quando tem ao menos um documento publicado.
 */
@Component({
  selector: 'app-dec-processos',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  template: `
<div class="bg-white rounded-lg shadow p-6">
  <div class="flex flex-wrap items-start justify-between gap-3 mb-4">
    <div>
      <h1 class="text-lg font-semibold text-gray-900">Processos</h1>
      <p class="text-sm text-gray-600">Cada processo agrupa os documentos dele. Aparece na página pública quando tem ao menos um
        documento publicado.</p>
    </div>
    <a routerLink="/decisoes/processos/novo"
       class="inline-flex items-center gap-2 bg-green-700 text-white text-sm font-semibold py-2 px-4 rounded-md hover:bg-green-800">
      <span class="material-icons text-lg leading-none" aria-hidden="true">add</span>Novo processo
    </a>
  </div>

  <form class="flex flex-col sm:flex-row gap-2 mb-4" (ngSubmit)="buscar()">
    <label for="dec-proc-busca" class="sr-only">Buscar processos</label>
    <input id="dec-proc-busca" name="busca" type="search" [(ngModel)]="busca" placeholder="Número, órgão ou objeto"
           class="flex-1 min-w-0 px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
    <button type="submit" class="px-4 py-2 rounded-md bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700">Buscar</button>
  </form>

  <p *ngIf="carregando()" class="text-sm text-gray-600 py-6">Carregando...</p>
  <p *ngIf="erro()" class="text-sm text-red-700 py-6">{{ erro() }}
    <button type="button" (click)="buscar()" class="text-blue-700 font-semibold underline">Tentar de novo</button></p>
  <p *ngIf="!carregando() && !erro() && !processos().length" class="text-sm text-gray-600 py-6">Nenhum processo{{ busca.trim() ? ' com essa busca' : ' cadastrado ainda' }}.</p>

  <div *ngIf="processos().length" class="overflow-x-auto relative" tabindex="0" role="region" aria-label="Processos, com rolagem lateral">
    <table class="w-full text-sm">
      <thead>
        <tr class="bg-gray-50 text-left text-xs text-gray-600 uppercase tracking-wide">
          <th scope="col" class="px-3 py-2">Processo</th>
          <th scope="col" class="px-3 py-2">Órgão</th>
          <th scope="col" class="px-3 py-2">Objeto</th>
          <th scope="col" class="px-3 py-2">Documentos</th>
          <th scope="col" class="px-3 py-2">Última data</th>
          <th scope="col" class="px-3 py-2"><span class="sr-only">Ações</span></th>
        </tr>
      </thead>
      <tbody>
        <tr *ngFor="let p of processos()" class="border-t border-gray-100 align-top">
          <td class="px-3 py-2">
            <span class="block font-mono text-xs font-semibold text-gray-900">{{ p.Numero }}</span>
            <span class="block text-xs text-gray-600">{{ p.Emissor }}</span>
          </td>
          <td class="px-3 py-2"><span class="font-semibold text-gray-900">{{ p.OrgaoSigla }}</span><span *ngIf="p.OrgaoNome" class="block text-xs text-gray-600">{{ p.OrgaoNome }}</span></td>
          <td class="px-3 py-2 text-gray-700">{{ p.Objeto }}</td>
          <td class="px-3 py-2 whitespace-nowrap">{{ p.DocumentosPublicados }} de {{ p.TotalDocumentos }} publicados</td>
          <td class="px-3 py-2 whitespace-nowrap">{{ dataBr(p.UltimaData) }}</td>
          <td class="px-3 py-2 text-right">
            <a [routerLink]="['/decisoes/processos', p.Id]" [attr.aria-label]="'Abrir o processo ' + p.Numero"
               class="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-sm font-medium border bg-white border-blue-200 text-blue-700 hover:bg-blue-50">
              <span class="material-icons text-base" aria-hidden="true">edit</span>Abrir
            </a>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</div>`
})
export class DecProcessosComponent implements OnInit {
  private readonly servico = inject(DecCadastrosService);
  private readonly noNavegador = isPlatformBrowser(inject(PLATFORM_ID));

  readonly dataBr = dataBr;
  readonly processos = signal<DecProcesso[]>([]);
  readonly carregando = signal(false);
  readonly erro = signal<string | null>(null);
  busca = '';

  ngOnInit(): void {
    if (this.noNavegador) this.buscar();
  }

  buscar(): void {
    this.carregando.set(true);
    this.erro.set(null);
    this.servico.processos(this.busca).subscribe({
      next: lista => {
        this.processos.set(lista);
        this.carregando.set(false);
      },
      error: erro => {
        this.carregando.set(false);
        this.erro.set(mensagemDoErro(erro, 'Não foi possível carregar os processos.'));
      }
    });
  }
}
