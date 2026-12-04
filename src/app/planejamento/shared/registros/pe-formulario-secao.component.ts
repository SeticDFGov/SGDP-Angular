import { Component, EventEmitter, Input, OnChanges, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { PeRegistro, PeRegistrosDaSecao } from '../../../../api/planejamento/interface';
import { NotificationService } from '../../../core/services/notification.service';
import { PeFonteRegistros } from '../../services/pe-registros.service';
import { PeRegistroEdicaoComponent } from './pe-registro-edicao.component';
import { PeRegistroLeituraComponent } from './pe-registro-leitura.component';
import { nomeDeQuem, textoDataHora } from './pe-valores';

/**
 * Seção do tipo formulário: um registro só. Quem pode editar preenche e salva ali
 * mesmo (o primeiro salvar cria o registro; os seguintes alteram); quem não pode
 * lê. Recebe a seção e os registros do contrato (GET .../registros) e a fonte do
 * dono, sem saber quem ele é.
 */
@Component({
  selector: 'app-pe-formulario-secao',
  standalone: true,
  imports: [CommonModule, PeRegistroEdicaoComponent, PeRegistroLeituraComponent],
  templateUrl: './pe-formulario-secao.component.html',
  // Elemento de bloco: o espaço vertical da pilha em volta vale para ele (em linha, o padrão, não vale)
  host: { class: 'block' }
})
export class PeFormularioSecaoComponent implements OnChanges {
  private readonly notificacoes = inject(NotificationService);

  @Input({ required: true }) dados!: PeRegistrosDaSecao;
  @Input({ required: true }) fonte!: PeFonteRegistros;
  @Input() prefixoId = 'pe-form';
  /** Quem dá o aviso de "preenchido" ou "salvo" (sem ele, um toast daqui; F2, C-O3). */
  @Input() avisarSalvo: ((texto: string) => void) | null = null;
  /** Campo a campo (2026-12-03): os campos marcados "não se aplica", quem marca e a marca sendo gravada. */
  @Input() camposNsa: ReadonlySet<string> = new Set();
  @Input() podeMarcarNsa = false;
  @Input() marcandoNsa: string | null = null;
  /** Marcar ou desfazer o "não se aplica" de um campo (quem grava é a seção). */
  @Output() readonly marcarNsa = new EventEmitter<{ campo: string; marcar: boolean }>();
  @Output() readonly salvou = new EventEmitter<PeRegistro>();
  @Output() readonly alterado = new EventEmitter<boolean>();
  /** A tela deve buscar a seção de novo (alguém criou o formulário antes). */
  @Output() readonly recarregar = new EventEmitter<void>();

  registro: PeRegistro | null = null;

  /** Os rótulos dos campos marcados "não se aplica" (o formulário sem registro, para quem só lê). */
  get rotulosNsa(): string {
    return this.dados.Secao.Campos.filter(c => this.camposNsa.has(c.Chave)).map(c => c.Rotulo).join('; ');
  }

  ngOnChanges(): void {
    this.registro = this.dados.Registros[0] ?? null;
  }

  get auditoria(): string | null {
    const r = this.registro;
    if (!r) return null;
    const quando = r.AlteradoEm ?? r.CriadoEm;
    // O nome de quem salvou; sem ele, o e-mail (F1, C19)
    const quem = r.AlteradoEm ? nomeDeQuem(r.AlteradoPorNome, r.AlteradoPor) : nomeDeQuem(r.CriadoPorNome, r.CriadoPor);
    return `Salvo em ${textoDataHora(quando)}${quem ? ' por ' + quem : ''}.`;
  }

  aoSalvar(registro: PeRegistro): void {
    const primeiro = !this.registro;
    this.registro = registro;
    const texto = primeiro ? `"${this.dados.Secao.Titulo}" preenchido.` : `"${this.dados.Secao.Titulo}" salvo.`;
    if (this.avisarSalvo) this.avisarSalvo(texto);
    else this.notificacoes.success(texto);
    this.salvou.emit(registro);
  }

  aoConflito(mensagem: string): void {
    this.notificacoes.warning(`${mensagem} Os dados foram carregados de novo: confira e salve outra vez.`);
    this.recarregar.emit();
  }
}
