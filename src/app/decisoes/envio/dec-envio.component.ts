import { Component, ElementRef, ViewChild, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { NotificationService } from '../../core/services/notification.service';
import { DecEnvioResultado } from '../../../api/decisoes/interface';
import { DecDocumentosService, problemaDoPdf } from '../services/dec-documentos.service';
import { mensagemDoErro, tamanhoLegivel } from '../shared/dec-rotulos';

/** O servidor recebe no máximo 10 arquivos por requisição (mais que isso recusa o lote inteiro). */
const MAXIMO_POR_ENVIO = 10;

interface ArquivoEscolhido {
  arquivo: File;
  /** Problema achado na tela (não vai ao servidor). */
  problema: string | null;
}

/**
 * Envio de um ou vários PDFs. As três confirmações valem para o lote inteiro (sem as três, o
 * servidor recusa tudo); o resultado aparece por arquivo: aceito, duplicado (com o documento
 * que já existe) ou recusado. Os arquivos que a tela recusa (não PDF, acima de 25 MB) nem vão.
 *
 * Cada envio leva até 10 PDFs; os arquivos válidos além disso ficam marcados e não vão.
 */
@Component({
  selector: 'app-dec-envio',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './dec-envio.component.html'
})
export class DecEnvioComponent {
  private readonly servico = inject(DecDocumentosService);
  private readonly notificacoes = inject(NotificationService);

  @ViewChild('campo') private campo?: ElementRef<HTMLInputElement>;
  @ViewChild('tituloResultado') private tituloResultado?: ElementRef<HTMLElement>;

  readonly tamanhoLegivel = tamanhoLegivel;

  escolhidos: ArquivoEscolhido[] = [];
  semChancela = false;
  naoReservada = false;
  semValorSigiloso = false;
  tentou = false;
  enviando = false;
  resultados: DecEnvioResultado[] | null = null;

  /** Os arquivos sem problema, na ordem de escolha. */
  private get semProblema(): ArquivoEscolhido[] {
    return this.escolhidos.filter(e => !e.problema);
  }

  get validos(): File[] {
    return this.semProblema.slice(0, MAXIMO_POR_ENVIO).map(e => e.arquivo);
  }

  /** Arquivo sem problema que passou dos 10 por envio: não vai. */
  passouDoLote(e: ArquivoEscolhido): boolean {
    return !e.problema && this.semProblema.indexOf(e) >= MAXIMO_POR_ENVIO;
  }

  /** Uma interpolação só: texto com várias faria o Angular trazer instrução nova para o pacote inicial. */
  get avisoDoLote(): string {
    const n = this.quantosPassaram;
    return `${n} ${this.plural(n, 'arquivo passou', 'arquivos passaram')} dos 10 por envio e não ${this.plural(n, 'vai', 'vão')}. Envie os demais em outro lote.`;
  }

  get quantosPassaram(): number {
    return Math.max(0, this.semProblema.length - MAXIMO_POR_ENVIO);
  }

  get confirmou(): boolean {
    return this.semChancela && this.naoReservada && this.semValorSigiloso;
  }

  get faltas(): string[] {
    const faltas: string[] = [];
    if (!this.validos.length) faltas.push('Escolha ao menos um PDF.');
    if (!this.confirmou) faltas.push('Marque as três confirmações.');
    return faltas;
  }

  plural(n: number, um: string, varios: string): string {
    return n === 1 ? um : varios;
  }

  escolher(lista: FileList | null): void {
    const novos = Array.from(lista ?? []).map(arquivo => ({ arquivo, problema: problemaDoPdf(arquivo) }));
    // Escolher de novo acrescenta ao lote (o mesmo nome e tamanho não entra duas vezes)
    const chave = (f: File) => `${f.name}|${f.size}`;
    const existentes = new Set(this.escolhidos.map(e => chave(e.arquivo)));
    this.escolhidos = [...this.escolhidos, ...novos.filter(n => !existentes.has(chave(n.arquivo)))];
    if (this.campo) this.campo.nativeElement.value = '';
  }

  tirar(e: ArquivoEscolhido): void {
    this.escolhidos = this.escolhidos.filter(x => x !== e);
  }

  enviar(): void {
    this.tentou = true;
    if (this.faltas.length || this.enviando) return;
    const recusadosNaTela: DecEnvioResultado[] = this.escolhidos
      .filter(e => e.problema || this.passouDoLote(e))
      .map(e => ({
        NomeArquivo: e.arquivo.name, Resultado: 'recusado',
        Mensagem: e.problema ?? 'Cada envio leva até 10 PDFs. Envie este em outro lote.',
        DocumentoId: null, DocumentoExistenteId: null
      }));
    this.enviando = true;
    this.servico.enviar(this.validos, {
      ConfirmaSemChancelaSigilo: this.semChancela,
      ConfirmaNaoSessaoReservada: this.naoReservada,
      ConfirmaSemValorSigiloso: this.semValorSigiloso
    }).subscribe({
      next: resultados => {
        this.enviando = false;
        this.resultados = [...resultados, ...recusadosNaTela];
        const aceitos = resultados.filter(r => r.Resultado === 'aceito').length;
        if (aceitos) this.notificacoes.success(aceitos === 1 ? '1 PDF recebido. A leitura começa em instantes.' : `${aceitos} PDFs recebidos. A leitura começa em instantes.`);
        else this.notificacoes.warning('Nenhum PDF foi aceito. Veja o resultado de cada arquivo.');
        // Novo lote: arquivos e confirmações recomeçam
        this.escolhidos = [];
        this.semChancela = this.naoReservada = this.semValorSigiloso = false;
        this.tentou = false;
        setTimeout(() => this.tituloResultado?.nativeElement.focus());
      },
      error: erro => {
        this.enviando = false;
        this.notificacoes.error(mensagemDoErro(erro, erro?.status === 413
          ? 'O lote passou do tamanho que o servidor aceita. Envie menos arquivos de cada vez.'
          : 'Não foi possível enviar os PDFs. Tente de novo.'));
      }
    });
  }

  rotuloResultado(r: DecEnvioResultado): string {
    return r.Resultado === 'aceito' ? 'Aceito' : r.Resultado === 'duplicado' ? 'Já existe' : 'Recusado';
  }

  seloResultado(r: DecEnvioResultado): string {
    return r.Resultado === 'aceito' ? 'bg-green-50 text-green-800 border-green-200'
      : r.Resultado === 'duplicado' ? 'bg-amber-50 text-amber-800 border-amber-200'
      : 'bg-red-50 text-red-800 border-red-200';
  }
}
