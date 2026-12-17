import { Component, DestroyRef, EventEmitter, Input, OnChanges, OnDestroy, OnInit, Output, PLATFORM_ID, inject } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription } from 'rxjs';
import { PeFluxoDefinicao, PeFluxoResumo, PePdtic } from '../../../api/planejamento/interface';
import { AcessibilidadeService } from '../../core/acessibilidade/acessibilidade.service';
import { PeFluxoDescricaoComponent } from '../fluxos/pe-fluxo-descricao.component';
import { PeFluxoDesenhoComponent } from '../fluxos/pe-fluxo-desenho.component';
import { PeFluxosService } from '../services/pe-fluxos.service';
import { PeConfirmacaoService } from '../shared/pe-confirmacao.service';
import { mensagemErroPe } from '../shared/pe-erros';
import { DicionarioFluxo, dicionarioPadrao, normalizarDefinicao, numerosDoServidor } from '../shared/pe-fluxo-rotulos';
import { MAX_MB_IMAGEM, nomeDeQuem, tamanhoLegivel, textoDataHora } from '../shared/registros/pe-valores';

/** As extensões e os tipos que a figura do órgão aceita (o servidor confere de novo, inclusive o conteúdo). */
const EXTENSOES = ['png', 'jpg', 'jpeg', 'svg'];
const TIPOS = ['image/png', 'image/jpeg', 'image/svg+xml'];

/**
 * Figuras dos fluxos do PDTIC (segunda rodada da SBGP, 2026-12-17, item 7), no passo 1.2. O sistema não modela mais
 * processos: cada fluxo vem com a figura do sistema (o desenho do modelo do guia, com os nomes do dicionário do
 * órgão). A equipe pode baixá-la, ajustar fora do sistema e enviar a figura do órgão no lugar (PNG, JPEG ou SVG, até
 * 5 MB), trocar enviando de novo e voltar à figura do sistema. O documento do PDTIC usa a figura do órgão quando há.
 *
 * As duas figuras aparecem como imagem a partir de um blob (nunca como SVG no HTML da página): dentro de uma imagem,
 * o SVG não roda script nem busca nada de fora. A descrição em texto (lista numerada) é a do fluxo do sistema.
 */
@Component({
  selector: 'app-pe-fluxos-figuras',
  standalone: true,
  imports: [CommonModule, PeFluxoDesenhoComponent, PeFluxoDescricaoComponent],
  templateUrl: './pe-fluxos-figuras.component.html',
  host: { class: 'block' }
})
export class PeFluxosFigurasComponent implements OnInit, OnChanges, OnDestroy {
  private readonly fluxosService = inject(PeFluxosService);
  private readonly confirmacao = inject(PeConfirmacaoService);
  private readonly acessibilidade = inject(AcessibilidadeService);
  private readonly rota = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly noNavegador = isPlatformBrowser(inject(PLATFORM_ID));

  @Input({ required: true }) pdtic!: Pick<PePdtic, 'Id' | 'PodeEditar'>;
  /** A equipe edita o passo agora (sem isso, só se lê). */
  @Input() podeEditarPasso = false;
  /** Mudou a figura (o passo confere a situação de novo). */
  @Output() readonly mudou = new EventEmitter<void>();

  readonly maxMb = MAX_MB_IMAGEM;
  readonly aceita = '.png,.jpg,.jpeg,.svg,' + TIPOS.join(',');

  lista: PeFluxoResumo[] = [];
  carregandoLista = false;
  erroLista: string | null = null;
  chaveAtual: string | null = null;

  /** A figura à vista: o SVG do sistema ou o blob da figura do órgão. */
  svg: string | null = null;
  imagem: Blob | null = null;
  carregandoFigura = false;
  erroFigura: string | null = null;

  /** A descrição em texto do fluxo do sistema (buscada quando o bloco abre). */
  defFluxo: PeFluxoDefinicao | null = null;
  numerosFluxo: ReadonlyMap<string, string> | null = null;
  dicionario: DicionarioFluxo = dicionarioPadrao();
  carregandoDescricao = false;
  erroDescricao: string | null = null;

  enviando = false;
  removendo = false;
  baixando = false;
  erroArquivo: string | null = null;
  aviso: string | null = null;

  private pdticCarregado: number | null = null;
  private fluxoDaUrl: string | null = null;
  private cargaLista?: Subscription;
  private cargaFigura?: Subscription;
  private cargaDescricao?: Subscription;

  ngOnInit(): void {
    // O link do documento ("Ver o fluxo no passo 1.2") traz o fluxo no endereço
    this.rota.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      this.fluxoDaUrl = params.get('fluxo');
      const pedido = this.lista.find(f => f.Chave === this.fluxoDaUrl);
      if (pedido && pedido.Chave !== this.chaveAtual) this.escolher(pedido);
    });
  }

  ngOnChanges(): void {
    if (this.pdtic && this.pdtic.Id !== this.pdticCarregado) this.carregarLista();
  }

  ngOnDestroy(): void {
    this.cargaLista?.unsubscribe();
    this.cargaFigura?.unsubscribe();
    this.cargaDescricao?.unsubscribe();
  }

  get atual(): PeFluxoResumo | null {
    return this.lista.find(f => f.Chave === this.chaveAtual) ?? null;
  }

  /** Quem está logado envia e tira a figura (o do fluxo, quando vem; senão, o do PDTIC e do passo). */
  get podeEditar(): boolean {
    const f = this.atual;
    if (!f) return false;
    return typeof f.PodeEditar === 'boolean' ? f.PodeEditar && this.podeEditarPasso : this.pdtic.PodeEditar && this.podeEditarPasso;
  }

  get ocupado(): boolean {
    return this.enviando || this.removendo;
  }

  titulo(f: PeFluxoResumo): string {
    return (f.FiguraGuia ? `${f.FiguraGuia}: ` : '') + f.Nome;
  }

  get textoAlt(): string {
    const f = this.atual;
    if (!f) return '';
    return f.Imagem
      ? `Figura do fluxo ${f.Nome} enviada pelo órgão.`
      : `Figura do fluxo ${f.Nome} (a do sistema). A descrição em texto, em lista numerada, está logo abaixo.`;
  }

  /** "Enviada em 17/12/2026 às 10:00 por Sérgio (figura.png, 120 kB)". */
  get textoEnvio(): string {
    const i = this.atual?.Imagem;
    if (!i) return '';
    const quem = nomeDeQuem(i.EnviadaPorNome, i.EnviadaPor);
    const quando = textoDataHora(i.EnviadaEm);
    return `Enviada${quando ? ' em ' + quando : ''}${quem ? ' por ' + quem : ''} (${i.Nome}, ${tamanhoLegivel(i.Tamanho)}).`;
  }

  carregarLista(): void {
    const id = this.pdtic.Id;
    this.pdticCarregado = id;
    this.cargaLista?.unsubscribe();
    this.carregandoLista = true;
    this.erroLista = null;
    this.cargaLista = this.fluxosService.doPdtic(id).subscribe({
      next: lista => {
        this.carregandoLista = false;
        this.lista = lista ?? [];
        const escolhido = this.lista.find(f => f.Chave === this.fluxoDaUrl)
          ?? this.lista.find(f => f.Chave === this.chaveAtual)
          ?? this.lista[0] ?? null;
        if (escolhido) this.escolher(escolhido, true);
      },
      error: erro => {
        this.carregandoLista = false;
        const mensagem = mensagemErroPe(erro, 'Não foi possível carregar os fluxos.');
        if (mensagem !== null) this.erroLista = mensagem;
      }
    });
    if (this.noNavegador) {
      this.fluxosService.dicionarioDoPdtic(id).subscribe(d => this.dicionario = d);
    }
  }

  escolher(f: PeFluxoResumo, recarregar = false): void {
    if (f.Chave === this.chaveAtual && !recarregar) return;
    if (f.Chave !== this.chaveAtual) {
      this.defFluxo = null;
      this.numerosFluxo = null;
      this.erroDescricao = null;
      this.erroArquivo = null;
      this.aviso = null;
    }
    this.chaveAtual = f.Chave;
    this.carregarFigura();
  }

  carregarFigura(): void {
    const f = this.atual;
    if (!f || !this.noNavegador) return;
    const id = this.pdtic.Id;
    const chave = f.Chave;
    this.cargaFigura?.unsubscribe();
    this.carregandoFigura = true;
    this.erroFigura = null;
    const pronto = () => this.carregandoFigura = false;
    const falhou = (erro: unknown) => {
      pronto();
      const mensagem = mensagemErroPe(erro, 'Não foi possível carregar a figura do fluxo.');
      if (mensagem !== null) this.erroFigura = mensagem;
    };
    if (f.Imagem) {
      this.cargaFigura = this.fluxosService.imagem(id, chave).subscribe({
        next: blob => { pronto(); if (this.chaveAtual === chave) { this.imagem = blob; this.svg = null; } },
        error: falhou
      });
    } else {
      this.cargaFigura = this.fluxosService.svg(id, chave).subscribe({
        next: svg => { pronto(); if (this.chaveAtual === chave) { this.svg = svg; this.imagem = null; } },
        error: falhou
      });
    }
  }

  carregarDescricao(): void {
    const f = this.atual;
    if (!f || this.carregandoDescricao || this.defFluxo) return;
    const chave = f.Chave;
    this.carregandoDescricao = true;
    this.erroDescricao = null;
    this.cargaDescricao?.unsubscribe();
    this.cargaDescricao = this.fluxosService.fluxo(this.pdtic.Id, chave).subscribe({
      next: resposta => {
        this.carregandoDescricao = false;
        if (this.chaveAtual !== chave) return;
        const def = normalizarDefinicao(resposta.Definicao);
        const numeros = numerosDoServidor(def);
        this.defFluxo = def;
        this.numerosFluxo = numeros.size ? numeros : null;
      },
      error: erro => {
        this.carregandoDescricao = false;
        const mensagem = mensagemErroPe(erro, 'Não foi possível carregar a descrição do fluxo.');
        if (mensagem !== null) this.erroDescricao = mensagem;
      }
    });
  }

  /** Salva a figura do sistema (SVG) como arquivo, para ajustar fora do sistema. */
  baixarFiguraDoSistema(): void {
    const f = this.atual;
    if (!f || this.baixando || !this.noNavegador) return;
    this.baixando = true;
    this.erroArquivo = null;
    this.fluxosService.svg(this.pdtic.Id, f.Chave).subscribe({
      next: svg => {
        this.baixando = false;
        const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `fluxo-${f.Chave}.svg`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        this.acessibilidade.anunciar('Figura do sistema baixada.');
      },
      error: erro => {
        this.baixando = false;
        const mensagem = mensagemErroPe(erro, 'Não foi possível baixar a figura do sistema.');
        if (mensagem !== null) this.erroArquivo = mensagem;
      }
    });
  }

  /** O problema do arquivo escolhido, em linguagem simples (o servidor confere de novo), ou null. */
  private problemaDoArquivo(arquivo: File): string | null {
    const extensao = (arquivo.name.split('.').pop() ?? '').toLowerCase();
    const tipoOk = !arquivo.type || TIPOS.includes(arquivo.type);
    if (!EXTENSOES.includes(extensao) || !tipoOk) return 'Envie a figura em PNG, JPEG ou SVG.';
    if (arquivo.size === 0) return 'O arquivo está vazio.';
    if (arquivo.size > MAX_MB_IMAGEM * 1024 * 1024) {
      return `O arquivo tem ${tamanhoLegivel(arquivo.size)}. Envie uma figura de até ${MAX_MB_IMAGEM} MB.`;
    }
    return null;
  }

  escolherArquivo(evento: Event): void {
    const input = evento.target as HTMLInputElement;
    const arquivo = input.files?.[0] ?? null;
    const f = this.atual;
    if (!arquivo || !f || this.ocupado) return;
    this.aviso = null;
    const problema = this.problemaDoArquivo(arquivo);
    if (problema) {
      this.erroArquivo = problema;
      input.value = '';
      return;
    }
    this.erroArquivo = null;
    this.enviando = true;
    this.fluxosService.enviarImagem(this.pdtic.Id, f.Chave, arquivo).subscribe({
      next: resumo => {
        this.enviando = false;
        input.value = '';
        this.trocar(resumo);
        this.aviso = 'Figura do órgão enviada. O documento do PDTIC passa a usar esta figura.';
        this.mudou.emit();
      },
      error: erro => {
        this.enviando = false;
        input.value = '';
        const mensagem = mensagemErroPe(erro, 'Não foi possível enviar a figura. Tente de novo.');
        if (mensagem !== null) this.erroArquivo = mensagem;
      }
    });
  }

  voltarAFiguraDoSistema(): void {
    const f = this.atual;
    if (!f || !f.Imagem || this.ocupado) return;
    this.confirmacao.perguntar({
      titulo: `Voltar à figura do sistema em "${f.Nome}"?`,
      texto: 'A figura que o órgão enviou sai, e o documento do PDTIC volta a usar a figura do sistema. Para usar outra figura do órgão, envie de novo.',
      sim: 'Voltar à figura do sistema',
      perigo: true
    }).then(sim => {
      if (!sim) return;
      this.removendo = true;
      this.erroArquivo = null;
      this.aviso = null;
      this.fluxosService.removerImagem(this.pdtic.Id, f.Chave).subscribe({
        next: resumo => {
          this.removendo = false;
          this.trocar(resumo);
          this.aviso = 'O fluxo voltou à figura do sistema.';
          this.mudou.emit();
        },
        error: erro => {
          this.removendo = false;
          const mensagem = mensagemErroPe(erro, 'Não foi possível voltar à figura do sistema. Tente de novo.');
          if (mensagem !== null) this.erroArquivo = mensagem;
        }
      });
    });
  }

  /** O item novo no lugar do antigo e a figura de novo. */
  private trocar(resumo: PeFluxoResumo | null): void {
    const chave = this.chaveAtual;
    if (!chave) return;
    if (resumo && resumo.Chave === chave) {
      this.lista = this.lista.map(f => f.Chave === chave ? { ...f, ...resumo, Imagem: resumo.Imagem ?? null } : f);
      this.carregarFigura();
    } else {
      this.carregarLista();
    }
  }

  porChave(_: number, f: PeFluxoResumo): string {
    return f.Chave;
  }
}
