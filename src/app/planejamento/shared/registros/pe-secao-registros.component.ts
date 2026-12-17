import { AfterViewChecked, Component, EventEmitter, Input, OnChanges, OnDestroy, Output, PLATFORM_ID, inject } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { Subscription } from 'rxjs';
import { PeFormatoPlanilha, PeRegistro, PeRegistrosDaSecao } from '../../../../api/planejamento/interface';
import { NotificationService } from '../../../core/services/notification.service';
import { PeFonteRegistros } from '../../services/pe-registros.service';
import { mensagemErroPe } from '../pe-erros';
import { mensagemErroDownload, salvarResposta } from '../pe-download';
import { PeConfirmacaoService } from '../pe-confirmacao.service';
import { PeFormularioSecaoComponent } from './pe-formulario-secao.component';
import { PeTabelaRegistrosComponent } from './pe-tabela-registros.component';

/** Nenhum campo marcado "não se aplica" (o mesmo objeto, para as entradas dos filhos não mudarem à toa). */
const SEM_MARCAS: ReadonlySet<string> = new Set();

/**
 * Uma seção de dados de um dono, pronta para usar numa tela: busca a seção e os
 * registros (GET {dono}/secoes/{secaoChave}/registros), mostra o título, a ajuda
 * e os botões de planilha (CSV e XLSX, por blob, com o nome do servidor) e usa o
 * formulário ou a tabela, conforme o tipo da seção. Quem não pode editar lê.
 *
 * É o ponto de entrada dos componentes genéricos: a tela só diz a fonte (o dono)
 * e a chave da seção. Serve ao catálogo do DF, ao PETIC-DF e às seções do PDTIC
 * (a tela do passo do órgão).
 *
 * Campo a campo (2026-12-03), só no PDTIC (a fonte tem `naoSeAplica`): a seção
 * opcional e o campo opcional que aceitam (`AceitaNaoSeAplica`) ganham "Não se
 * aplica" para quem edita. A marca grava na hora (PUT ou DELETE, sem o "Salvar" do
 * formulário, e sem perder o que está sendo digitado): a seção marcada recolhe e
 * fica cinza, com "Desfazer"; o campo marcado sai do formulário (fica só o rótulo,
 * cinza, com "Desfazer") e, na tabela, sai das colunas e do painel, com a lista dos
 * campos da tabela acima dela. Quem só lê vê as marcas. Um aviso por ação (o da
 * tela, por `avisarSalvo`, que o junta ao "Passo N.M feito"), o foco no botão que
 * desfaz (ou, depois de desfazer, no que marca de novo) e a situação do passo vem
 * de novo pela tela (`mudou`).
 */
@Component({
  selector: 'app-pe-secao-registros',
  standalone: true,
  imports: [CommonModule, PeFormularioSecaoComponent, PeTabelaRegistrosComponent],
  templateUrl: './pe-secao-registros.component.html',
  // Elemento de bloco: o espaço vertical da pilha em volta vale para ele (em linha, o padrão, não vale)
  host: { class: 'block' }
})
export class PeSecaoRegistrosComponent implements OnChanges, AfterViewChecked, OnDestroy {
  private readonly notificacoes = inject(NotificationService);
  private readonly noNavegador = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly confirmacao = inject(PeConfirmacaoService);

  @Input({ required: true }) fonte!: PeFonteRegistros;
  @Input({ required: true }) secaoChave!: string;
  /** Mostra os botões de planilha da seção. */
  @Input() planilha = true;
  /** Nome da planilha quando o servidor não manda o nome ("PETIC-DF_1.0_objetivos"). */
  @Input() nomePlanilha: string | null = null;
  /** Nome de um item da tabela ("princípio"): o botão diz "Incluir princípio". */
  @Input() rotuloItem = 'registro';
  /** Explica por que a pessoa só lê (ex.: "Só o rascunho muda."). Sem ele, um texto padrão. */
  @Input() avisoLeitura: string | null = null;
  /** A tela já explica, no alto, por que só se lê (F1, C30): a seção não repete o aviso. */
  @Input() semAvisoLeitura = false;
  /**
   * Esconde o título (a tela já mostra o nome da seção, ou a seção é a única do passo
   * e o título do passo já diz). A ajuda da seção continua; o quadro fica com o nome
   * de `rotuladoPor` (ou o da seção) e recebe o foco que iria ao título.
   */
  @Input() semTitulo = false;
  /** Com `semTitulo`: id do elemento que dá nome à região (o título do passo, por exemplo). */
  @Input() rotuladoPor: string | null = null;
  /** Situação da seção para o dono (PDTIC: pelo nível do órgão): selo ao lado do título (ou o asterisco, no rótulo discreto). */
  @Input() situacao: 'obrigatorio' | 'opcional' | null = null;
  /**
   * Segunda rodada da SBGP (2026-12-17): o título vira um rótulo discreto, sem o selo
   * grande da situação (a seção obrigatória leva o asterisco). Usado no passo do PDTIC.
   */
  @Input() rotuloDiscreto = false;
  /** Texto curto ao lado do rótulo (o quadrante da SWOT: "interna, positiva"). */
  @Input() complementoRotulo: string | null = null;
  /** Classes do quadro no lugar do cartão branco (os quadrantes da SWOT). */
  @Input() classeQuadro: string | null = null;
  /**
   * Mostra "Os campos com * são obrigatórios" no alto da seção. A tela do passo, que
   * tem várias seções, mostra a frase uma vez só e desliga aqui.
   */
  @Input() notaObrigatorios = true;
  /** Mudou: as tabelas buscam de novo as opções das ligações (outra seção do passo mudou). */
  @Input() recargaLigacoes = 0;
  /** A tabela num espaço estreito (os quadrantes da SWOT). */
  @Input() compacto = false;
  /** Mudou: a seção é buscada de novo (a tela criou registros por fora). */
  @Input() recarga = 0;
  /**
   * Quem dá o aviso de "salvo" ou "incluído" (F2, C-O3): sem ele, o próprio
   * componente (um toast). A tela do passo o recebe para juntar o aviso ao "Passo
   * N.M feito", quando a gravação completa o passo (um aviso só).
   */
  @Input() avisarSalvo: ((texto: string) => void) | null = null;
  /** A lista mudou (inclusão, alteração, exclusão, ordem), o formulário foi salvo ou uma marca de "não se aplica" mudou. */
  @Output() readonly mudou = new EventEmitter<void>();
  /** Há mudança não salva na seção. */
  @Output() readonly alterado = new EventEmitter<boolean>();
  /**
   * Os registros da seção depois de cada carga (terminada: o título da seção já
   * está na tela) e de cada mudança salva. A tela do passo lê a decisão das
   * aprovações (E7) e espera esta saída para levar o foco ao título depois de uma
   * recarga (o título é recriado quando a seção vem de novo).
   */
  @Output() readonly registros = new EventEmitter<PeRegistro[]>();

  dados: PeRegistrosDaSecao | null = null;
  carregando = false;
  erro: string | null = null;
  baixando: PeFormatoPlanilha | null = null;
  /** Quantos registros a seção tem agora (a tabela avisa a cada mudança). */
  quantidade = 0;
  /** A seção está marcada "não se aplica" no PDTIC. */
  secaoNsa = false;
  /** Os campos marcados "não se aplica" (pela chave). */
  camposNsa: ReadonlySet<string> = SEM_MARCAS;
  /** A marca sendo gravada: a chave do campo, ou '' para a seção (os botões ficam ocupados). */
  marcandoNsa: string | null = null;
  private carga?: Subscription;
  private carregado = '';
  private focoPendente: string | null = null;
  /** Há mudança não salva no formulário ou no painel da seção. */
  private sujo = false;

  ngOnChanges(): void {
    const chave = `${this.fonte?.chave}|${this.secaoChave}|${this.recarga}`;
    if (chave === this.carregado) return;
    this.carregado = chave;
    // Outra seção (ou outro dono): a anterior sai da tela enquanto a nova carrega
    this.dados = null;
    this.carregar();
  }

  ngOnDestroy(): void {
    this.carga?.unsubscribe();
  }

  ngAfterViewChecked(): void {
    if (!this.focoPendente || !this.noNavegador) return;
    const alvo = document.getElementById(this.focoPendente);
    if (!alvo) return;
    this.focoPendente = null;
    alvo.focus();
  }

  /** A frase dos obrigatórios: quem edita, com algum campo obrigatório que vale (fora dos "não se aplica"). */
  get mostraNotaObrigatorios(): boolean {
    const d = this.dados;
    return this.notaObrigatorios && !!d?.PodeEditar && !this.secaoNsa
      && d.Secao.Campos.some(c => c.Obrigatorio && c.Tipo !== 'calculado' && !this.camposNsa.has(c.Chave));
  }

  /** O quadro da seção: o cartão branco, o cinza da marca "não se aplica" ou o da tela. */
  get classeDoQuadro(): string {
    if (this.secaoNsa) return 'bg-gray-50 border border-gray-200';
    return this.classeQuadro ?? 'bg-white shadow';
  }

  get idTitulo(): string {
    return `pe-secao-${this.secaoChave}-titulo`;
  }

  get prefixoId(): string {
    return `pe-${this.secaoChave}`;
  }

  carregar(): void {
    this.carga?.unsubscribe();
    this.carregando = true;
    this.erro = null;
    this.carga = this.fonte.listar(this.secaoChave).subscribe({
      next: dados => {
        this.carregando = false;
        this.dados = dados;
        this.lerMarcas(dados);
        this.quantidade = dados.Registros?.length ?? 0;
        this.registros.emit(dados.Registros ?? []);
      },
      error: erro => {
        this.carregando = false;
        this.dados = null;
        const status = (erro as { status?: number } | null)?.status;
        const padrao = status === 404
          ? 'Seção não encontrada: ela pode ter sido desligada ou apagada no modelo.'
          : 'Não foi possível carregar esta seção.';
        // 403: o interceptor já tirou a pessoa da tela
        this.erro = mensagemErroPe(erro, padrao);
      }
    });
  }

  aoMudar(registros: PeRegistro[] | PeRegistro): void {
    if (Array.isArray(registros)) this.quantidade = registros.length;
    this.mudou.emit();
    this.registros.emit(Array.isArray(registros) ? registros : [registros]);
  }

  // ── "Não se aplica" da seção e dos campos (campo a campo, 2026-12-03) ─────

  private lerMarcas(dados: PeRegistrosDaSecao): void {
    this.secaoNsa = !!dados.Secao.NaoSeAplica;
    const marcados = (dados.Secao.Campos ?? []).filter(c => c.NaoSeAplica).map(c => c.Chave);
    this.camposNsa = marcados.length ? new Set(marcados) : SEM_MARCAS;
  }

  /** Quem está logado marca e desfaz: a fonte do PDTIC, com a seção editável agora. */
  get podeMarcarNsa(): boolean {
    return !!this.fonte?.naoSeAplica && !!this.dados?.PodeEditar;
  }

  /** O botão "Não se aplica" da seção: seção opcional que aceita, ainda sem a marca. */
  get mostraNsaSecao(): boolean {
    return this.podeMarcarNsa && !!this.dados?.Secao.AceitaNaoSeAplica && !this.secaoNsa;
  }

  get idNsaSecao(): string {
    return `${this.prefixoId}-nsa`;
  }

  get idNsaDesfazer(): string {
    return `${this.prefixoId}-nsa-desfazer`;
  }

  /**
   * Marca (ou desfaz) o "não se aplica" da seção (`campo` nulo) ou de um campo dela.
   * Um aviso só (pela tela, que o junta ao "Passo N.M feito") e o foco no botão que
   * faz o contrário; a tela busca a situação do passo de novo (`mudou`).
   */
  marcarNsa(campo: string | null, marcar: boolean): void {
    const d = this.dados;
    if (!d || !this.fonte.naoSeAplica || this.marcandoNsa !== null) return;
    // A seção recolhida tira o formulário da tela: com mudança não salva, pergunta antes (na janela do módulo)
    if (!campo && marcar && this.sujo) {
      this.confirmacao.perguntarDescarte('Há mudanças não salvas nesta seção. Se ela ficar como "não se aplica", elas se perdem.',
        'Marcar sem salvar', `"${d.Secao.Titulo}" não se aplica?`).then(sim => {
        if (sim) this.gravarNsa(d, null, true);
      });
      return;
    }
    this.gravarNsa(d, campo, marcar);
  }

  private gravarNsa(d: PeRegistrosDaSecao, campo: string | null, marcar: boolean): void {
    const fonte = this.fonte;
    if (!fonte.naoSeAplica || this.marcandoNsa !== null) return;
    const rotulo = campo ? d.Secao.Campos.find(c => c.Chave === campo)?.Rotulo ?? campo : d.Secao.Titulo;
    this.marcandoNsa = campo ?? '';
    fonte.naoSeAplica(this.secaoChave, campo, marcar).subscribe({
      next: () => {
        this.marcandoNsa = null;
        if (campo) {
          const marcados = new Set(this.camposNsa);
          if (marcar) marcados.add(campo);
          else marcados.delete(campo);
          this.camposNsa = marcados;
          this.focoPendente = `${this.prefixoId}-nsa-${campo}${marcar ? '-desfazer' : ''}`;
        } else {
          this.secaoNsa = marcar;
          if (marcar) this.aoAlterar(false);
          this.focoPendente = marcar ? this.idNsaDesfazer : this.idTitulo;
        }
        this.avisar(marcar ? `"${rotulo}" marcado como não se aplica.` : `"${rotulo}" voltou a valer.`);
        this.mudou.emit();
      },
      error: erro => {
        this.marcandoNsa = null;
        // 403: o interceptor já avisou e tirou a pessoa da tela
        const mensagem = mensagemErroPe(erro, 'Não foi possível gravar o "não se aplica". Tente de novo.');
        if (mensagem) this.notificacoes.error(mensagem);
        // A seção ou o campo não aparece mais para o órgão (o modelo mudou): a seção vem de novo
        if ((erro as { status?: number } | null)?.status === 404) this.carregar();
      }
    });
  }

  /** Mudança não salva no formulário ou no painel (a tela pergunta antes de sair). */
  aoAlterar(sujo: boolean): void {
    this.sujo = sujo;
    this.alterado.emit(sujo);
  }

  private avisar(texto: string): void {
    if (this.avisarSalvo) this.avisarSalvo(texto);
    else this.notificacoes.success(texto);
  }

  /** Planilha da seção por blob, com o nome do `Content-Disposition`. */
  baixarPlanilha(formato: PeFormatoPlanilha): void {
    if (this.baixando) return;
    this.baixando = formato;
    const reserva = `${this.nomePlanilha || this.secaoChave}.${formato}`;
    this.fonte.planilha(this.secaoChave, formato).subscribe({
      next: resposta => {
        this.baixando = null;
        salvarResposta(resposta, reserva);
      },
      error: erro => {
        this.baixando = null;
        mensagemErroDownload(erro, 'Não foi possível gerar a planilha. Tente de novo.').then(m => {
          if (m) this.notificacoes.error(m);
        });
      }
    });
  }
}
