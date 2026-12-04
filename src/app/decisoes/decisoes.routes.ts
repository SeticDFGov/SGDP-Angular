import { Routes } from '@angular/router';
import { DecModuloComponent } from './dec-modulo.component';
import { DecDocumentosComponent } from './documentos/dec-documentos.component';
import { DecConferenciaComponent } from './documentos/dec-conferencia.component';
import { DecEnvioComponent } from './envio/dec-envio.component';
import { DecProcessosComponent } from './processos/dec-processos.component';
import { DecProcessoComponent } from './processos/dec-processo.component';
import { DecVocabularioComponent } from './vocabulario/dec-vocabulario.component';
import { DecImportacaoComponent } from './importacao/dec-importacao.component';

/**
 * Rotas do módulo Decisões e orientações de TIC (lazy, filhas do MainLayout em app.routes.ts,
 * atrás do `moduloGuard('decisoes')`). A moldura `DecModuloComponent` mostra no topo o aviso da
 * página pública (link, "Copiar link" e "Código para incorporar") e a situação da leitura pela
 * IA. As abas vêm do catálogo `core/modulos/modulos.ts`; a importação do índice antigo é só do
 * administrador do SGDP (aba escondida dos demais, e a API recusa).
 */
export const decisoes_routes: Routes = [
  {
    path: '',
    component: DecModuloComponent,
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'documentos' },
      { path: 'documentos', component: DecDocumentosComponent, title: 'Documentos' },
      { path: 'documentos/:id', component: DecConferenciaComponent, title: 'Conferência do documento', data: { prerender: false } },
      { path: 'enviar', component: DecEnvioComponent, title: 'Enviar PDFs' },
      { path: 'processos', component: DecProcessosComponent, title: 'Processos' },
      { path: 'processos/novo', component: DecProcessoComponent, title: 'Novo processo' },
      { path: 'processos/:id', component: DecProcessoComponent, title: 'Processo', data: { prerender: false } },
      { path: 'vocabulario', component: DecVocabularioComponent, title: 'Vocabulário' },
      { path: 'importacao', component: DecImportacaoComponent, title: 'Importar o índice antigo' },
      { path: '**', redirectTo: 'documentos' }
    ]
  }
];
