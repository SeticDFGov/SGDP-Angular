import { Component, ElementRef, OnInit, PLATFORM_ID, ViewChild, inject, signal } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { semCarregamento } from '../../core/carregamento/sem-carregamento';
import { NotificationService } from '../../core/services/notification.service';
import { DecEnvioResultado, DecSituacaoModulo } from '../../../api/decisoes/interface';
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
 * Limite diário: cada pessoa envia até `LimiteDiario` PDFs por dia (o `GET situacao` diz quantos
 * restam). Os arquivos válidos além do que resta ficam marcados e não vão; o servidor confere
 * de novo e devolve `recusado` com a mensagem do limite, que aparece no resultado.
 */
@Component({
  selector: 'app-dec-envio',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './dec-envio.component.html'
})
export class DecEnvioComponent implements OnInit {
  private readonly servico = inject(DecDocumentosService);
  private readonly notificacoes = inject(NotificationService);
  private readonly noNavegador = isPlatformBrowser(inject(PLATFORM_ID));

  @ViewChild('campo') private campo?: ElementRef<HTMLInputElement>;
  @ViewChild('tituloResultado') private tituloResultado?: ElementRef<HTMLElement>;

  readonly tamanhoLegivel = tamanhoLegivel;
  /** Limite do dia; nulo enquanto carrega ou se a consulta falhou (aí só o servidor confere). */
  readonly limite = signal<DecSituacaoModulo | null>(null);

  escolhidos: ArquivoEscolhido[] = [];
  semChancela = false;
  naoReservada = false;
  semValorSigiloso = false;
  tentou = false;
  enviando = false;
  resultados: DecEnvioResultado[] | null = null;

  ngOnInit(): void {
    if (this.noNavegador) this.atualizarLimite(false);
  }

  /** Quantos ainda cabem hoje; sem a consulta, sem limite na tela. */
  get restantes(): number {
    const l = this.limite();
    return l ? Math.max(0, l.EnviosRestantesHoje) : Number.POSITIVE_INFINITY;
  }

  get semVaga(): boolean {
    return this.restantes === 0;
  }

  /** Os arquivos sem problema, na ordem de escolha. */
  private get semProblema(): ArquivoEscolhido[] {
    return this.escolhidos.filter(e => !e.problema);
  }

  /** Quantos deste lote podem ir: o que resta hoje, até 10 por envio. */
  private get cabeNoLote(): number {
    return Math.min(this.restantes, MAXIMO_POR_ENVIO);
  }

  /** O que segura o lote: o limite do dia ou o máximo por envio. */
  get barradoPeloLote(): boolean {
    return this.restantes > MAXIMO_POR_ENVIO;
  }

  get validos(): File[] {
    return this.semProblema.slice(0, this.cabeNoLote).map(e => e.arquivo);
  }

  /** Arquivo sem problema que passou do que cabe (o limite de hoje ou 10 por envio): não vai. */
  passouDoLimite(e: ArquivoEscolhido): boolean {
    return !e.problema && this.semProblema.indexOf(e) >= this.cabeNoLote;
  }

  /** Uma interpolação só: texto com várias faria o Angular trazer instrução nova para o pacote inicial. */
  get avisoDoLote(): string {
    const n = this.quantosPassaram;
    return `${n} ${this.plural(n, 'arquivo passou', 'arquivos passaram')} ${this.barradoPeloLote ? 'dos 10 por envio' : 'do limite de hoje'}`
      + ` e não ${this.plural(n, 'vai', 'vão')}. `
      + (this.barradoPeloLote ? 'Envie os demais em outro lote.' : 'Tire do lote os que podem esperar ou envie os demais amanhã.');
  }

  get quantosPassaram(): number {
    return Math.max(0, this.semProblema.length - this.cabeNoLote);
  }

  get confirmou(): boolean {
    return this.semChancela && this.naoReservada && this.semValorSigiloso;
  }

  get faltas(): string[] {
    const faltas: string[] = [];
    if (this.semVaga) faltas.push('Você já usou o limite de hoje.');
    else if (!this.validos.length) faltas.push('Escolha ao menos um PDF.');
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
      .filter(e => e.problema || this.passouDoLimite(e))
      .map(e => ({
        NomeArquivo: e.arquivo.name, Resultado: 'recusado',
        Mensagem: e.problema ?? (this.barradoPeloLote ? 'Cada envio leva até 10 PDFs. Envie este em outro lote.' : this.mensagemDoLimite()),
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
        // O número de hoje cai na hora; a consulta confirma com o servidor
        const l = this.limite();
        if (l) this.limite.set({ ...l, EnviosHoje: l.EnviosHoje + aceitos, EnviosRestantesHoje: Math.max(0, l.EnviosRestantesHoje - aceitos) });
        this.atualizarLimite(true);
        // Novo lote: arquivos e confirmações recomeçam
        this.escolhidos = [];
        this.semChancela = this.naoReservada = this.semValorSigiloso = false;
        this.tentou = false;
        setTimeout(() => this.tituloResultado?.nativeElement.focus());
      },
      error: erro => {
        this.enviando = false;
        this.atualizarLimite(true);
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

  private mensagemDoLimite(): string {
    const l = this.limite();
    return `Limite de ${l?.LimiteDiario ?? ''} PDFs por dia atingido. Envie os demais amanhã.`.replace('de  PDFs', 'de PDFs');
  }

  private atualizarLimite(silencioso: boolean): void {
    this.servico.situacao(silencioso ? semCarregamento() : undefined).subscribe({
      next: s => this.limite.set(typeof s.EnviosRestantesHoje === 'number' ? s : null),
      error: () => { if (!silencioso) this.limite.set(null); }
    });
  }
}
