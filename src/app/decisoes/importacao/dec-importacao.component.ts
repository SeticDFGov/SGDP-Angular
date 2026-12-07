import { Component, ElementRef, OnInit, PLATFORM_ID, ViewChild, inject, signal } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { AuthService } from '../../auth/services/auth';
import { NotificationService } from '../../core/services/notification.service';
import { DecImportacaoAcervo, DecImportacaoPdf } from '../../../api/decisoes/interface';
import { DecCadastrosService } from '../services/dec-cadastros.service';
import { TAMANHO_MAXIMO_PDF } from '../services/dec-documentos.service';
import { mensagemDoErro, tamanhoLegivel } from '../shared/dec-rotulos';

interface ResultadoPdf {
  nome: string;
  resultado: DecImportacaoPdf['Resultado'] | 'erro';
  mensagem: string | null;
}

const ROTULO_RESULTADO: Record<ResultadoPdf['resultado'], string> = {
  publicado: 'Publicado',
  ja_tinha: 'Já estava publicado',
  nao_esperado: 'Não esperado',
  erro: 'Não subiu'
};

const COR_RESULTADO: Record<ResultadoPdf['resultado'], string> = {
  publicado: 'bg-green-50 text-green-800 border-green-200',
  ja_tinha: 'bg-gray-50 text-gray-700 border-gray-300',
  nao_esperado: 'bg-amber-50 text-amber-800 border-amber-200',
  erro: 'bg-red-50 text-red-800 border-red-200'
};

/**
 * Importação do índice antigo (só o admin do SGDP, uma vez; o servidor não duplica). Primeiro o
 * acervo.js (e o fora-do-indice.json, opcional), que cria processos e documentos aguardando o
 * PDF; depois os PDFs, um por requisição, que casam pelo nome e já saem publicados.
 */
@Component({
  selector: 'app-dec-importacao',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './dec-importacao.component.html'
})
export class DecImportacaoComponent implements OnInit {
  private readonly servico = inject(DecCadastrosService);
  private readonly auth = inject(AuthService);
  private readonly notificacoes = inject(NotificationService);
  private readonly noNavegador = isPlatformBrowser(inject(PLATFORM_ID));

  @ViewChild('tituloResultado') private tituloResultado?: ElementRef<HTMLElement>;
  @ViewChild('tituloPdfs') private tituloPdfs?: ElementRef<HTMLElement>;

  readonly tamanhoLegivel = tamanhoLegivel;
  readonly ehAdmin = signal<boolean | null>(null);

  acervo: File | null = null;
  foraDoIndice: File | null = null;
  atualizarExistentes = false;
  erroAcervo: string | null = null;
  enviandoAcervo = false;
  resultadoAcervo: DecImportacaoAcervo | null = null;

  readonly pendentes = signal<string[] | null>(null);
  readonly erroPendentes = signal<string | null>(null);

  pdfs: File[] = [];
  enviandoPdfs = false;
  feitos = 0;
  resultados: ResultadoPdf[] = [];

  ngOnInit(): void {
    if (!this.noNavegador) return;
    this.auth.getUser().subscribe(u => {
      const admin = u?.Perfil === 'admin';
      this.ehAdmin.set(admin);
      if (admin) this.carregarPendentes();
    });
  }

  carregarPendentes(): void {
    this.erroPendentes.set(null);
    this.servico.pendentes().subscribe({
      next: lista => this.pendentes.set([...lista].sort((a, b) => a.localeCompare(b, 'pt-BR'))),
      error: erro => this.erroPendentes.set(mensagemDoErro(erro, 'Não foi possível consultar.'))
    });
  }

  rotuloResultado(r: ResultadoPdf['resultado']): string {
    return ROTULO_RESULTADO[r];
  }

  corResultado(r: ResultadoPdf['resultado']): string {
    return COR_RESULTADO[r];
  }

  get contagem(): Record<ResultadoPdf['resultado'], number> {
    const c = { publicado: 0, ja_tinha: 0, nao_esperado: 0, erro: 0 };
    for (const r of this.resultados) c[r.resultado]++;
    return c;
  }

  get resumoDosPdfs(): string {
    const c = this.contagem;
    return `${c.publicado} publicados · ${c.ja_tinha} já estavam · ${c.nao_esperado} não esperados · ${c.erro} com falha`;
  }

  // ── Acervo ────────────────────────────────────────────────────────────────

  escolherAcervo(evento: Event): void {
    const input = evento.target as HTMLInputElement;
    this.acervo = input.files?.[0] ?? null;
    this.erroAcervo = null;
    if (this.acervo && !/\.js$/i.test(this.acervo.name)) {
      this.erroAcervo = 'Escolha o arquivo acervo.js da pasta dados do índice antigo.';
    }
  }

  escolherForaDoIndice(evento: Event): void {
    const input = evento.target as HTMLInputElement;
    this.foraDoIndice = input.files?.[0] ?? null;
  }

  enviarAcervo(): void {
    if (!this.acervo) {
      this.erroAcervo = 'Escolha o arquivo acervo.js.';
      return;
    }
    if (this.erroAcervo || this.enviandoAcervo) return;
    this.enviandoAcervo = true;
    this.servico.importarAcervo(this.acervo, this.foraDoIndice, this.atualizarExistentes).subscribe({
      next: r => {
        this.enviandoAcervo = false;
        this.resultadoAcervo = r;
        this.notificacoes.success('Índice importado. Agora envie os PDFs.');
        this.carregarPendentes();
        setTimeout(() => this.tituloResultado?.nativeElement.focus());
      },
      error: erro => {
        this.enviandoAcervo = false;
        this.notificacoes.error(mensagemDoErro(erro, 'Não foi possível importar o índice. Confira o arquivo e tente de novo.'));
      }
    });
  }

  // ── PDFs ──────────────────────────────────────────────────────────────────

  escolherPdfs(evento: Event): void {
    const input = evento.target as HTMLInputElement;
    this.pdfs = Array.from(input.files ?? []);
  }

  async enviarPdfs(): Promise<void> {
    if (!this.pdfs.length || this.enviandoPdfs) return;
    this.enviandoPdfs = true;
    this.feitos = 0;
    this.resultados = [];
    for (const arquivo of this.pdfs) {
      this.resultados = [...this.resultados, await this.enviarUm(arquivo)];
      this.feitos++;
    }
    this.enviandoPdfs = false;
    const c = this.contagem;
    this.notificacoes.success(`PDFs enviados: ${c.publicado} publicados, ${c.ja_tinha} já estavam, ${c.nao_esperado} não esperados, ${c.erro} com falha.`, 8000);
    this.carregarPendentes();
    setTimeout(() => this.tituloPdfs?.nativeElement.focus());
  }

  private async enviarUm(arquivo: File): Promise<ResultadoPdf> {
    if (!/\.pdf$/i.test(arquivo.name)) {
      return { nome: arquivo.name, resultado: 'erro', mensagem: 'Não é PDF.' };
    }
    if (arquivo.size > TAMANHO_MAXIMO_PDF) {
      return { nome: arquivo.name, resultado: 'erro', mensagem: `Passa de ${tamanhoLegivel(TAMANHO_MAXIMO_PDF)}.` };
    }
    try {
      const r = await new Promise<DecImportacaoPdf>((ok, falha) =>
        this.servico.importarPdf(arquivo).subscribe({ next: ok, error: falha }));
      return { nome: r.NomeArquivo || arquivo.name, resultado: r.Resultado, mensagem: r.Mensagem };
    } catch (erro) {
      return { nome: arquivo.name, resultado: 'erro', mensagem: mensagemDoErro(erro, 'O servidor não aceitou o arquivo.') };
    }
  }
}
