import {
  AfterViewChecked, Component, EventEmitter, Input, OnChanges, OnDestroy, Output, PLATFORM_ID, SimpleChanges, inject
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { Observable, Subscription } from 'rxjs';
import { PeCampoRegistro, PeRegistro, PeRegistrosDaSecao, PeVinculo } from '../../../../api/planejamento/interface';
import { AcessibilidadeService } from '../../../core/acessibilidade/acessibilidade.service';
import { DialogoDirective } from '../../../core/acessibilidade/dialogo.directive';
import { NotificationService } from '../../../core/services/notification.service';
import { CATALOGO_PGIA, PeFonteRegistros } from '../../services/pe-registros.service';
import { mensagemErroPe } from '../pe-erros';
import { PeConfirmacaoService } from '../pe-confirmacao.service';
import { rotuloCatalogo } from '../pe-modelo-rotulos';
import { OpcoesDaColuna, PeCelulaRegistroComponent, opcaoLigacao } from './pe-celula-registro.component';
import { PeRegistroEdicaoComponent } from './pe-registro-edicao.component';
import {
  EstadoRegistro, campoDoQualDepende, campoInativo, dicaDoCampo, ehLigacao, erroDoCampo, errosDoServidor, estadoInicial, montarForm,
  resumoDoRegistro, textoDoValor
} from './pe-valores';

/** Tipos que a célula não edita: o texto rico e o arquivo abrem o painel do registro. */
const NO_PAINEL: ReadonlySet<string> = new Set(['texto_rico', 'arquivo']);

/** Uma linha da tabela: o registro gravado (ou nenhum, na linha nova) e o que está sendo digitado nela. */
interface Linha {
  /** Chave estável da linha na tela (não muda quando a linha nova é gravada: o foco fica onde estava). */
  chave: string;
  registro: PeRegistro | null;
  estado: EstadoRegistro;
  /** O corpo do registro como está gravado (para saber se a linha mudou). */
  retrato: string;
  sujo: boolean;
  erros: Record<string, string>;
  /** Erro do servidor sem campo. */
  erroGeral: string | null;
  tentou: boolean;
  salvando: boolean;
}

interface Painel {
  linha: Linha;
}

const SEM_VINCULOS: PeVinculo[] = [];

/**
 * Seção do tipo tabela, editável na própria linha (segunda rodada da SBGP,
 * 2026-12-17): "Incluir linha" acrescenta uma linha em branco; as células são os
 * campos (`pe-celula-registro`); cada linha tem "Salvar" e "Apagar" (e subir e
 * descer, para a ordem). Cada linha grava sozinha pela API de registros que já
 * existia (POST na linha nova, PUT na gravada): uma linha com erro não segura as
 * outras, e nada do que foi digitado nas demais se perde. Com mais de uma linha
 * alterada, "Salvar as linhas alteradas" grava uma de cada vez. Enter num campo
 * de uma linha salva a linha.
 *
 * - A conferência roda ao salvar (e, depois da primeira tentativa, a cada
 *   mudança), por célula, com `aria-invalid` e a mensagem embaixo do controle; o
 *   foco vai ao primeiro campo com problema. O 400 do servidor vai para as mesmas
 *   células; a mensagem sem campo aparece numa linha logo abaixo.
 * - O código (OE01, OE02...) vem do servidor ao gravar; o calculado (o nível do
 *   risco) é só leitura e se atualiza ao salvar. Registro do sistema (os princípios
 *   do decreto) só se lê.
 * - As opções das ligações são buscadas uma vez por coluna (e de novo quando a
 *   tela avisa, por `recargaLigacoes`, que outra seção mudou).
 * - Texto rico e arquivo (nenhuma tabela do modelo inicial tem) não cabem numa
 *   célula: o valor aparece e "Editar" abre o painel do registro, como antes.
 * - Campo a campo (só no PDTIC): a marca "não se aplica" vale para a coluna, que
 *   sai da tabela; a lista "Campos que não se aplicam" marca e desfaz.
 *
 * Quem não pode editar (`PodeEditar` falso) vê a tabela com todos os campos, sem
 * controles.
 */
@Component({
  selector: 'app-pe-tabela-registros',
  standalone: true,
  imports: [CommonModule, DialogoDirective, PeCelulaRegistroComponent, PeRegistroEdicaoComponent],
  templateUrl: './pe-tabela-registros.component.html',
  styles: [`
    .pe-col-estreita { min-width: 8rem; }
    .pe-col-media { min-width: 11rem; }
    .pe-col-larga { min-width: 16rem; }
    .pe-compacta .pe-col-larga { min-width: 10rem; }
    .pe-col-acoes { width: 1%; }
    .pe-celula-leitura { white-space: pre-line; }
  `],
  // Elemento de bloco: o espaço vertical da pilha em volta vale para ele (em linha, o padrão, não vale)
  host: { class: 'block' }
})
export class PeTabelaRegistrosComponent implements OnChanges, AfterViewChecked, OnDestroy {
  private readonly notificacoes = inject(NotificationService);
  private readonly acessibilidade = inject(AcessibilidadeService);
  private readonly confirmacao = inject(PeConfirmacaoService);
  private readonly noNavegador = isPlatformBrowser(inject(PLATFORM_ID));

  @Input({ required: true }) dados!: PeRegistrosDaSecao;
  @Input({ required: true }) fonte!: PeFonteRegistros;
  @Input() prefixoId = 'pe-tab';
  /** Quem dá o aviso de "incluído" ou "salvo" (sem ele, um toast daqui; F2, C-O3). */
  @Input() avisarSalvo: ((texto: string) => void) | null = null;
  /** Nome de um item ("princípio", "objetivo"): usado nas mensagens. */
  @Input() rotuloItem = 'registro';
  /** Mudou: as opções das ligações são buscadas de novo (outra seção do passo mudou). */
  @Input() recargaLigacoes = 0;
  /** Tabela estreita (os quadrantes da SWOT): colunas menores e o "Salvar" só com o ícone. */
  @Input() compacto = false;
  /** A lista gravada depois de cada inclusão, alteração, exclusão ou mudança de ordem. */
  @Output() readonly mudou = new EventEmitter<PeRegistro[]>();
  /** Há linha alterada e não salva. */
  @Output() readonly alterado = new EventEmitter<boolean>();
  /**
   * Campo a campo (2026-12-03, só no PDTIC): os campos marcados "não se aplica", que
   * valem para a coluna inteira; quem marca e a marca sendo gravada. A lista "Campos
   * que não se aplicam" marca e desfaz; quem grava é a seção.
   */
  @Input() camposNsa: ReadonlySet<string> = new Set();
  @Input() podeMarcarNsa = false;
  @Input() marcandoNsa: string | null = null;
  @Output() readonly marcarNsa = new EventEmitter<{ campo: string; marcar: boolean }>();

  /** A lista dos campos opcionais que aceitam "não se aplica" está aberta. */
  listaNsaAberta = false;

  linhas: Linha[] = [];
  colunas: PeCampoRegistro[] = [];
  /** As opções de cada coluna de ligação, pela chave do campo. */
  opcoes: Record<string, OpcoesDaColuna> = {};
  /** A ajuda de cada coluna à vista (pela chave do campo). */
  ajudaAberta: Record<string, boolean> = {};
  painel: Painel | null = null;
  private painelSujo = false;
  movendo = false;
  apagando: string | null = null;
  salvandoTodas = false;
  /** Por que não deu para apagar (o 409 diz quem liga ao registro). */
  avisoApagar: string | null = null;
  private focoPendente: string | null = null;
  private sequencia = 0;
  private sujoAvisado = false;
  private cargasOpcoes: Subscription[] = [];

  ngOnChanges(mudancas: SimpleChanges): void {
    if (mudancas['dados']) {
      this.montarLinhas();
      this.carregarOpcoes();
    } else if (mudancas['recargaLigacoes'] && !mudancas['recargaLigacoes'].firstChange) {
      this.carregarOpcoes();
    }
    if (mudancas['dados'] || mudancas['camposNsa']) {
      this.colunas = this.dados.Secao.Campos.filter(c => !this.camposNsa.has(c.Chave));
    }
  }

  ngOnDestroy(): void {
    this.cargasOpcoes.forEach(c => c.unsubscribe());
  }

  ngAfterViewChecked(): void {
    if (!this.focoPendente || !this.noNavegador) return;
    const alvo = document.getElementById(this.focoPendente);
    if (!alvo) return;
    this.focoPendente = null;
    alvo.focus();
  }

  /** As linhas do que veio do servidor; a linha alterada e a linha nova ainda não salva continuam como estão. */
  private montarLinhas(): void {
    const anteriores = new Map(this.linhas.filter(l => l.registro).map(l => [l.registro!.Id, l]));
    const gravados = [...this.dados.Registros].sort((a, b) => a.Ordem - b.Ordem || a.Id - b.Id);
    const novas = this.linhas.filter(l => !l.registro);
    this.linhas = [
      ...gravados.map(r => {
        const antes = anteriores.get(r.Id);
        if (antes?.sujo) return { ...antes, registro: r };
        return this.linhaDe(r, antes?.chave);
      }),
      ...novas
    ];
    this.avisarSujo();
  }

  private linhaDe(registro: PeRegistro | null, chave?: string): Linha {
    const secao = this.dados.Secao;
    const estado = estadoInicial(secao, registro);
    return {
      chave: chave ?? (registro ? `r${registro.Id}` : `n${++this.sequencia}`),
      registro,
      estado,
      retrato: JSON.stringify(montarForm(secao, estado, registro)),
      // A linha nova é uma mudança não salva desde que aparece
      sujo: !registro,
      erros: {},
      erroGeral: null,
      tentou: false,
      salvando: false
    };
  }

  // ── Colunas ───────────────────────────────────────────────────────────────

  /** Os campos que aceitam "não se aplica" (a lista de quem marca). */
  get camposComNsa(): PeCampoRegistro[] {
    return this.dados.Secao.Campos.filter(c => c.AceitaNaoSeAplica || this.camposNsa.has(c.Chave));
  }

  /** "Responsável; Prazo": os campos marcados, para todos verem. */
  get rotulosNsa(): string {
    return this.dados.Secao.Campos.filter(c => this.camposNsa.has(c.Chave)).map(c => c.Rotulo).join('; ');
  }

  marcadoNsa(campo: PeCampoRegistro): boolean {
    return this.camposNsa.has(campo.Chave);
  }

  pedirNsa(campo: PeCampoRegistro, marcar: boolean): void {
    if (this.marcandoNsa !== null) return;
    this.marcarNsa.emit({ campo: campo.Chave, marcar });
  }

  /** A seção dá código aos registros (OE01...): a primeira coluna é "Código"; senão, o número da linha. */
  get comCodigo(): boolean {
    return !!this.dados.Secao.PrefixoCodigo || this.linhas.some(l => !!l.registro?.Codigo);
  }

  idColuna(campo: PeCampoRegistro): string {
    return `${this.prefixoId}-col-${campo.Chave}`;
  }

  /** A ajuda da coluna: a do modelo e o jeito de responder (lida como descrição de cada célula). */
  ajudaDe(campo: PeCampoRegistro): string {
    const partes = [campo.Ajuda?.trim(), dicaDoCampo(campo)].filter(t => !!t);
    return partes.join(' ');
  }

  idAjuda(campo: PeCampoRegistro): string | null {
    return this.ajudaDe(campo) ? `${this.prefixoId}-col-${campo.Chave}-ajuda` : null;
  }

  alternarAjuda(campo: PeCampoRegistro): void {
    this.ajudaAberta = { ...this.ajudaAberta, [campo.Chave]: !this.ajudaAberta[campo.Chave] };
  }

  larguraDe(campo: PeCampoRegistro): string {
    if (campo.Largura === 'estreita') return 'pe-col-estreita';
    if (campo.Largura === 'larga') return 'pe-col-larga';
    switch (campo.Tipo) {
      case 'texto_longo':
      case 'texto_rico':
      case 'ligacao_secao':
      case 'ligacao_catalogo':
      case 'lista_multipla':
        return 'pe-col-larga';
      case 'data':
      case 'numero':
      case 'moeda':
      case 'percentual':
      case 'sim_nao':
      case 'calculado':
        return 'pe-col-estreita';
      default:
        return 'pe-col-media';
    }
  }

  porChaveCampo(_: number, c: PeCampoRegistro): string {
    return c.Chave;
  }

  porChaveLinha(_: number, l: Linha): string {
    return l.chave;
  }

  // ── Linhas ────────────────────────────────────────────────────────────────

  get contagem(): string {
    const n = this.linhas.filter(l => l.registro).length;
    return n === 0 ? 'Nenhum registro.' : n === 1 ? '1 registro.' : `${n} registros.`;
  }

  get alteradas(): number {
    return this.linhas.filter(l => l.sujo).length;
  }

  editavel(l: Linha): boolean {
    return this.dados.PodeEditar && !l.registro?.Sistema;
  }

  /** A célula não tem controle: calculado, texto rico, arquivo, ou a linha não se edita. */
  celulaSoLeitura(l: Linha, campo: PeCampoRegistro): boolean {
    return !this.editavel(l) || campo.Tipo === 'calculado' || NO_PAINEL.has(campo.Tipo) || this.inativo(l, campo);
  }

  /** Segunda rodada da SBGP: o campo que só vale com outro "Sim" (a classificação de IA da contratação). */
  inativo(l: Linha, campo: PeCampoRegistro): boolean {
    return campoInativo(this.dados.Secao, campo, l.estado.valores);
  }

  /** O porquê da célula vazia do campo inativo ("Só com Envolve IA? = Sim"). */
  textoInativo(campo: PeCampoRegistro): string {
    const outro = campoDoQualDepende(this.dados.Secao, campo);
    return outro ? `Só quando "${outro.Rotulo}" for Sim.` : '';
  }

  ehDoPainel(campo: PeCampoRegistro): boolean {
    return NO_PAINEL.has(campo.Tipo);
  }

  /** "OE01", "linha 3" ou "linha nova" (para os nomes dos controles e as mensagens). */
  nome(l: Linha): string {
    if (l.registro?.Codigo) return l.registro.Codigo;
    if (!l.registro) return 'linha nova';
    return `linha ${this.linhas.indexOf(l) + 1}`;
  }

  idLinha(l: Linha): string {
    return `${this.prefixoId}-l${l.chave}`;
  }

  idCelula(l: Linha, campo: PeCampoRegistro): string {
    return `${this.prefixoId}-l${l.chave}-${campo.Chave}`;
  }

  rotuloCelula(l: Linha, campo: PeCampoRegistro): string {
    return `${this.idColuna(campo)} ${this.idLinha(l)}`;
  }

  textoLeitura(l: Linha, campo: PeCampoRegistro): string {
    if (this.inativo(l, campo)) return '-';
    return textoDoValor(campo, l.registro, true);
  }

  opcoesDe(campo: PeCampoRegistro): OpcoesDaColuna | null {
    return this.opcoes[campo.Chave] ?? null;
  }

  erroDe(l: Linha, campo: PeCampoRegistro): string | null {
    return l.erros[campo.Chave] ?? null;
  }

  valorDe(l: Linha, campo: PeCampoRegistro): unknown {
    return l.estado.valores[campo.Chave];
  }

  escolhidosDe(l: Linha, campo: PeCampoRegistro): PeVinculo[] {
    return l.estado.vinculos[campo.Chave] ?? SEM_VINCULOS;
  }

  mudarValor(l: Linha, campo: PeCampoRegistro, valor: unknown): void {
    l.estado.valores[campo.Chave] = valor;
    this.depoisDeMudar(l, campo);
  }

  mudarEscolhidos(l: Linha, campo: PeCampoRegistro, escolhidos: PeVinculo[]): void {
    l.estado.vinculos[campo.Chave] = escolhidos;
    this.depoisDeMudar(l, campo);
  }

  private depoisDeMudar(l: Linha, campo: PeCampoRegistro): void {
    if (l.tentou) {
      const erro = erroDoCampo(campo, l.estado.valores[campo.Chave], l.estado.vinculos[campo.Chave]);
      const erros = { ...l.erros };
      if (erro) erros[campo.Chave] = erro;
      else delete erros[campo.Chave];
      l.erros = erros;
    }
    l.sujo = !l.registro || JSON.stringify(montarForm(this.dados.Secao, l.estado, l.registro)) !== l.retrato;
    this.avisarSujo();
  }

  private avisarSujo(): void {
    const sujo = this.linhas.some(l => l.sujo) || this.painelSujo;
    if (sujo === this.sujoAvisado) return;
    this.sujoAvisado = sujo;
    // Pode vir da detecção de mudanças (entrada nova): o aviso sai depois dela
    Promise.resolve().then(() => this.alterado.emit(sujo));
  }

  incluir(): void {
    if (!this.dados.PodeEditar) return;
    const linha = this.linhaDe(null);
    this.linhas = [...this.linhas, linha];
    const primeiro = this.colunas.find(c => !this.celulaSoLeitura(linha, c));
    this.focoPendente = primeiro ? this.idCelula(linha, primeiro) : null;
    this.acessibilidade.anunciar('Linha nova no fim da tabela.');
    this.avisarSujo();
  }

  // ── Salvar ────────────────────────────────────────────────────────────────

  private conferir(l: Linha): Record<string, string> {
    const erros: Record<string, string> = {};
    for (const campo of this.dados.Secao.Campos) {
      // O campo marcado "não se aplica" não é pedido nem conferido
      if (this.camposNsa.has(campo.Chave) || this.inativo(l, campo)) continue;
      const erro = erroDoCampo(campo, l.estado.valores[campo.Chave], l.estado.vinculos[campo.Chave]);
      if (erro) erros[campo.Chave] = erro;
    }
    return erros;
  }

  /** Grava uma linha. Resolve com verdadeiro quando gravou (ou não havia o que gravar). */
  salvarLinha(l: Linha, comAviso = true): Promise<boolean> {
    if (l.salvando || !this.editavel(l)) return Promise.resolve(false);
    l.tentou = true;
    l.erroGeral = null;
    l.erros = this.conferir(l);
    const comErro = this.colunas.find(c => l.erros[c.Chave]);
    if (comErro) {
      this.focoPendente = this.idCelula(l, comErro);
      const n = Object.keys(l.erros).length;
      this.acessibilidade.anunciar(`${this.nome(l)}: ${n === 1 ? 'um campo para corrigir' : n + ' campos para corrigir'}.`);
      return Promise.resolve(false);
    }
    if (l.registro && !l.sujo) return Promise.resolve(true);
    const secao = this.dados.Secao;
    const form = montarForm(secao, l.estado, l.registro);
    const pedido: Observable<PeRegistro> = l.registro
      ? this.fonte.atualizar(secao.Chave, l.registro.Id, form)
      : this.fonte.criar(secao.Chave, form);
    const nova = !l.registro;
    l.salvando = true;
    return new Promise(resolver => {
      pedido.subscribe({
        next: salvo => {
          l.salvando = false;
          this.aplicarSalvo(l, salvo);
          if (comAviso) this.avisar(this.textoSalvo(salvo, nova));
          this.mudou.emit(this.gravados);
          resolver(true);
        },
        error: erro => {
          l.salvando = false;
          // 403: o interceptor já avisou e tirou a pessoa da tela
          const mensagem = mensagemErroPe(erro, 'Não foi possível salvar. Confira os dados e tente de novo.');
          if (mensagem === null) {
            resolver(false);
            return;
          }
          const doServidor = errosDoServidor(secao, erro);
          l.erros = { ...l.erros, ...doServidor };
          const repetida = Object.values(doServidor).includes(mensagem);
          l.erroGeral = Object.keys(doServidor).length && repetida ? null : mensagem;
          const celula = this.colunas.find(c => l.erros[c.Chave]);
          this.focoPendente = celula ? this.idCelula(l, celula) : `${this.idLinha(l)}-erro`;
          resolver(false);
        }
      });
    });
  }

  private aplicarSalvo(l: Linha, salvo: PeRegistro): void {
    const secao = this.dados.Secao;
    l.registro = salvo;
    l.estado = estadoInicial(secao, salvo);
    l.retrato = JSON.stringify(montarForm(secao, l.estado, salvo));
    l.sujo = false;
    l.erros = {};
    l.erroGeral = null;
    l.tentou = false;
    this.linhas = [...this.linhas];
    this.avisarSujo();
  }

  /** "Registro A03 incluído": neutro no gênero, que muda de item para item (F1, C16). */
  private textoSalvo(salvo: PeRegistro, nova: boolean): string {
    const nome = salvo.Codigo ? `Registro ${salvo.Codigo}` : 'Registro';
    return nova ? `${nome} incluído.` : `${nome} salvo.`;
  }

  /**
   * Grava as linhas alteradas, uma de cada vez (a que falha fica marcada; as outras
   * seguem). Encadeado em promessas, sem async/await: no build com o zone.js, o
   * async/await traz um ajudante para o pacote inicial.
   */
  salvarTodas(): void {
    if (this.salvandoTodas) return;
    this.salvandoTodas = true;
    const fila = this.linhas.filter(x => x.sujo && this.editavel(x));
    let gravadas = 0;
    let falhas = 0;
    const proxima = (i: number): Promise<void> => {
      if (i >= fila.length) return Promise.resolve();
      // A primeira que falha fica com o foco; as demais só ficam marcadas
      const foco = this.focoPendente;
      return this.salvarLinha(fila[i], false).then(ok => {
        if (ok) gravadas++;
        else if (++falhas > 1) this.focoPendente = foco;
        return proxima(i + 1);
      });
    };
    proxima(0).then(() => {
      this.salvandoTodas = false;
      const texto = gravadas === 1 ? '1 linha salva.' : `${gravadas} linhas salvas.`;
      if (gravadas) this.avisar(falhas ? `${texto} ${falhas === 1 ? 'Uma linha precisa' : falhas + ' linhas precisam'} de correção.` : texto);
    });
  }

  private avisar(texto: string): void {
    if (this.avisarSalvo) this.avisarSalvo(texto);
    else this.notificacoes.success(texto);
  }

  private get gravados(): PeRegistro[] {
    return this.linhas.map(l => l.registro).filter((r): r is PeRegistro => !!r);
  }

  // ── Apagar ────────────────────────────────────────────────────────────────

  apagar(l: Linha): void {
    if (!this.editavel(l) || this.apagando !== null) return;
    if (!l.registro) {
      // A linha nova ainda não foi gravada: só sai da tela
      this.tirarLinha(l);
      this.acessibilidade.anunciar('Linha nova descartada.');
      return;
    }
    const nome = this.nome(l);
    const codigo = l.registro.Codigo ? ` O código ${l.registro.Codigo} não volta a ser usado.` : '';
    this.confirmacao.perguntar({ titulo: `Apagar ${nome}?`, texto: `Não dá para desfazer.${codigo}`, sim: 'Apagar', perigo: true }).then(sim => {
      if (sim && this.apagando === null && this.linhas.includes(l)) this.apagarSim(l, nome);
    });
  }

  private apagarSim(l: Linha, nome: string): void {
    const registro = l.registro!;
    this.apagando = l.chave;
    this.avisoApagar = null;
    this.fonte.apagar(this.dados.Secao.Chave, registro.Id).subscribe({
      next: () => {
        this.apagando = null;
        this.tirarLinha(l);
        // Um aviso só: o toast já é lido pelo leitor de tela (F1, B05); neutro no gênero (F1, C16)
        this.notificacoes.success(registro.Codigo ? `Registro ${registro.Codigo} apagado.` : 'Registro apagado.');
        this.mudou.emit(this.gravados);
      },
      error: erro => {
        this.apagando = null;
        const mensagem = mensagemErroPe(erro, 'Não foi possível apagar. Tente de novo.');
        if (mensagem === null) return;
        this.avisoApagar = `Não foi possível apagar ${nome}. ${mensagem}`;
        this.focoPendente = `${this.prefixoId}-aviso-apagar`;
      }
    });
  }

  /** Tira a linha e leva o foco ao "Apagar" da que ficou no lugar (ou ao "Incluir linha"). */
  private tirarLinha(l: Linha): void {
    const indice = this.linhas.indexOf(l);
    this.linhas = this.linhas.filter(x => x !== l);
    const vizinha = this.linhas[Math.min(indice, this.linhas.length - 1)];
    this.focoPendente = vizinha && this.editavel(vizinha) ? `${this.idLinha(vizinha)}-apagar` : `${this.prefixoId}-incluir`;
    this.avisarSujo();
  }

  // ── Ordem (só as linhas gravadas) ─────────────────────────────────────────

  get podeMover(): boolean {
    return this.dados.PodeEditar && this.gravados.length > 1;
  }

  /** A linha gravada vizinha (acima ou abaixo), pulando as linhas novas. */
  vizinhaGravada(l: Linha, delta: -1 | 1): Linha | null {
    const gravadas = this.linhas.filter(x => x.registro);
    const i = gravadas.indexOf(l);
    return gravadas[i + delta] ?? null;
  }

  mover(l: Linha, delta: -1 | 1): void {
    const outra = this.vizinhaGravada(l, delta);
    if (!this.podeMover || this.movendo || !l.registro || !outra) return;
    const nova = [...this.linhas];
    const a = nova.indexOf(l);
    const b = nova.indexOf(outra);
    [nova[a], nova[b]] = [nova[b], nova[a]];
    const ids = nova.filter(x => x.registro).map(x => x.registro!.Id);
    this.movendo = true;
    this.fonte.ordenar(this.dados.Secao.Chave, ids).subscribe({
      next: () => {
        this.movendo = false;
        this.linhas = nova;
        const posicao = ids.indexOf(l.registro!.Id);
        // O foco fica no botão usado; na ponta da lista ele desliga, e o foco vai ao outro
        const naPonta = posicao === 0 || posicao === ids.length - 1;
        const botao = naPonta ? (delta < 0 ? 'descer' : 'subir') : (delta < 0 ? 'subir' : 'descer');
        this.focoPendente = `${this.idLinha(l)}-${botao}`;
        // Sem código, o nome da linha é a posição: a frase não o repete
        const quem = l.registro?.Codigo ? `${l.registro.Codigo} agora` : 'Linha agora';
        this.acessibilidade.anunciar(`${quem} na posição ${posicao + 1} de ${ids.length}.`);
        this.mudou.emit(this.gravados);
      },
      error: erro => {
        this.movendo = false;
        const mensagem = mensagemErroPe(erro, 'Não foi possível mudar a ordem. Tente de novo.');
        if (mensagem) this.notificacoes.error(mensagem);
      }
    });
  }

  // ── Opções das ligações (uma busca por coluna) ────────────────────────────

  private carregarOpcoes(): void {
    this.cargasOpcoes.forEach(c => c.unsubscribe());
    this.cargasOpcoes = [];
    if (!this.dados.PodeEditar) {
      this.opcoes = {};
      return;
    }
    const opcoes: Record<string, OpcoesDaColuna> = {};
    for (const campo of this.dados.Secao.Campos.filter(c => ehLigacao(c.Tipo))) {
      // Enquanto recarrega, a coluna fica com as opções de antes
      opcoes[campo.Chave] = this.opcoes[campo.Chave] ?? { estado: 'carregando', opcoes: [], aviso: null };
      this.carregarColuna(campo, opcoes);
    }
    this.opcoes = opcoes;
  }

  private carregarColuna(campo: PeCampoRegistro, opcoes: Record<string, OpcoesDaColuna>): void {
    // A resposta pode chegar antes ou depois de a tabela trocar o objeto das opções: vale nos dois
    const definir = (valor: OpcoesDaColuna) => {
      opcoes[campo.Chave] = valor;
      this.opcoes = { ...this.opcoes, [campo.Chave]: valor };
    };
    const config = campo.Config;
    if (campo.Tipo === 'ligacao_secao') {
      const secao = config?.secao ?? '';
      if (!secao) {
        opcoes[campo.Chave] = { estado: 'indisponivel', opcoes: [], aviso: 'A seção ligada ainda não foi escolhida no modelo.' };
        return;
      }
      this.cargasOpcoes.push(this.fonte.listar(secao).subscribe({
        next: r => definir({
          estado: 'ok',
          opcoes: r.Registros.map(x => opcaoLigacao(x.Id, x.Codigo, resumoDoRegistro(r.Secao, x))),
          aviso: r.Registros.length ? null : `"${r.Secao.Titulo}" ainda não tem registros. Inclua lá primeiro.`
        }),
        error: erro => {
          if (mensagemErroPe(erro, '') !== null) definir({ estado: 'erro', opcoes: [], aviso: null });
        }
      }));
      return;
    }
    const catalogo = config?.catalogo ?? '';
    if (!this.fonte.aceitaCatalogo(catalogo)) {
      opcoes[campo.Chave] = {
        estado: 'indisponivel', opcoes: [],
        aviso: catalogo === CATALOGO_PGIA ? 'Os sistemas de IA vêm do inventário do órgão no PGIA.' : 'Este catálogo não está disponível.'
      };
      return;
    }
    this.cargasOpcoes.push(this.fonte.catalogo(catalogo).subscribe({
      next: itens => definir({
        estado: 'ok',
        opcoes: itens.map(i => opcaoLigacao(i.Id, i.Codigo, i.Rotulo)),
        aviso: itens.length ? null : catalogo.startsWith('petic_')
          ? 'O PETIC-DF vigente ainda não tem itens nesta lista.'
          : `Ainda não há itens em "${rotuloCatalogo(catalogo)}".`
      }),
      error: erro => {
        if (mensagemErroPe(erro, '') !== null) definir({ estado: 'erro', opcoes: [], aviso: null });
      }
    }));
  }

  // ── Painel (texto rico e arquivo) ─────────────────────────────────────────

  abrirPainel(l: Linha): void {
    if (!l.registro || l.sujo) return;
    this.painel = { linha: l };
  }

  /** Fecha o painel; com mudança não salva, pergunta antes (na janela do módulo, F1, A04). */
  fecharPainel(): void {
    if (!this.painelSujo) {
      this.fecharPainelSim();
      return;
    }
    const painel = this.painel;
    this.confirmacao.perguntarDescarte('Há mudanças não salvas neste registro. Se fechar, elas se perdem.', 'Fechar sem salvar', 'Fechar sem salvar?')
      .then(sim => {
        if (sim && this.painel === painel) this.fecharPainelSim();
      });
  }

  private fecharPainelSim(): void {
    const linha = this.painel?.linha;
    this.painel = null;
    this.painelSujo = false;
    this.avisarSujo();
    if (linha) this.focoPendente = `${this.idLinha(linha)}-painel`;
  }

  aoAlterarPainel(sujo: boolean): void {
    this.painelSujo = sujo;
    this.avisarSujo();
  }

  aoSalvarPainel(salvo: PeRegistro): void {
    const linha = this.painel?.linha;
    if (linha) this.aplicarSalvo(linha, salvo);
    this.painelSujo = false;
    this.painel = null;
    this.avisarSujo();
    this.avisar(this.textoSalvo(salvo, false));
    if (linha) this.focoPendente = `${this.idLinha(linha)}-painel`;
    this.mudou.emit(this.gravados);
  }
}
