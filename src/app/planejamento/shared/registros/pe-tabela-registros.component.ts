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
import { OpcoesDaColuna, PeCelulaRegistroComponent, normalizarBusca, opcaoLigacao } from './pe-celula-registro.component';
import { PeRegistroEdicaoComponent } from './pe-registro-edicao.component';
import {
  EstadoRegistro, campoDoQualDepende, campoInativo, dicaDoCampo, ehLigacao, erroDoCampo, errosDoServidor, estadoInicial, montarForm,
  resumoDoRegistro, textoDoValor
} from './pe-valores';

/** Tipos que a célula não edita: o texto rico e o arquivo abrem o painel do registro. */
const NO_PAINEL: ReadonlySet<string> = new Set(['texto_rico', 'arquivo']);

/** Com até tantas colunas, a tabela mostra tudo na linha; acima disso, os principais na linha e o resto em "Mais campos". */
const MAX_COLUNAS_NA_LINHA = 5;

/** Quantos campos ficam na linha quando a tabela é larga (o principal e os curtos, de preferência os obrigatórios). */
const CAMPOS_NA_LINHA = 4;

/** Tipos que não cabem bem numa coluna estreita: vão para "Mais campos" (e ocupam duas colunas da grade). */
const TIPOS_LARGOS: ReadonlySet<string> = new Set(['texto_longo', 'texto_rico', 'arquivo', 'lista_multipla']);

/** Linhas novas que uma colagem pode abrir de uma vez. */
const MAX_LINHAS_COLADAS = 200;

/** Quanto tempo a marca "salva" fica no cabeçalho da linha depois de gravar. */
const MARCA_SALVA_MS = 2500;

/**
 * O texto copiado de uma planilha (Excel, LibreOffice, Google Planilhas): linhas
 * separadas por quebra, colunas por tabulação; a célula com quebra ou aspas vem
 * entre aspas, com as aspas internas dobradas.
 */
export function lerGrade(texto: string): string[][] {
  const linhas: string[][] = [];
  let linha: string[] = [];
  let celula = '';
  let aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (aspas) {
      if (ch !== '"') celula += ch;
      else if (texto[i + 1] === '"') {
        celula += '"';
        i++;
      } else aspas = false;
      continue;
    }
    if (ch === '"' && celula === '') aspas = true;
    else if (ch === '\t') {
      linha.push(celula);
      celula = '';
    } else if (ch === '\n') {
      linha.push(celula);
      linhas.push(linha);
      linha = [];
      celula = '';
    } else if (ch !== '\r') celula += ch;
  }
  if (celula !== '' || linha.length) {
    linha.push(celula);
    linhas.push(linha);
  }
  return linhas;
}

/** "31/12/2026", "31/12/26" ou "2026-12-31" no formato da API; vazio é vazio; o resto, nulo. */
function dataColada(texto: string): string | null {
  if (!texto) return '';
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(texto);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(texto);
  if (!br) return null;
  const ano = br[3].length === 2 ? `20${br[3]}` : br[3];
  return `${ano}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`;
}

const RESPOSTAS_SIM = new Set(['sim', 's', 'x', 'yes', 'true', '1']);
const RESPOSTAS_NAO = new Set(['nao', 'n', 'no', 'false', '0']);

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
  /** Acabou de gravar: o cabeçalho da linha mostra "salva" por alguns segundos. */
  salva: boolean;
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
 * alterada, "Salvar as linhas alteradas" grava uma de cada vez.
 *
 * Linha que abre (pedido de 2026-12-17, depois de a tabela larga com rolagem
 * lateral não agradar): com mais de 5 colunas, a linha mostra só o campo
 * principal e os curtos (até 4, os obrigatórios primeiro); "Mais campos" abre os
 * demais logo abaixo, numa grade que quebra linha, sem rolagem lateral. A linha
 * nova já vem aberta; quem tenta salvar com problema num campo escondido vê a
 * linha abrir e o foco ir até ele.
 *
 * Jeito de planilha (pedido de 2026-12-17):
 * - Enter salva a linha e vai para a mesma coluna da linha de baixo; na última,
 *   abre uma linha nova. Shift+Enter sobe. No texto longo o Enter quebra a linha
 *   e quem salva e desce é o Ctrl+Enter.
 * - Setas para cima e para baixo trocam de linha nos campos de uma linha só
 *   (fora a data e os seletores, que usam as setas).
 * - Esc desfaz a mudança da célula (volta ao gravado).
 * - Colar várias linhas ou colunas copiadas de uma planilha preenche a partir da
 *   célula do cursor e abre as linhas que faltarem; quem salva é a pessoa.
 * - A linha completa e alterada se salva sozinha quando o foco sai dela (a
 *   incompleta só fica marcada, sem mensagem: a conferência aparece ao salvar).
 * - Na tabela editável vazia já há uma linha em branco; a linha nova só conta
 *   como alteração depois de receber algum valor.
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
    .pe-col-estreita { min-width: 9rem; }
    .pe-col-media { min-width: 11rem; }
    .pe-col-larga { min-width: 16rem; }
    .pe-compacta .pe-col-larga { min-width: 10rem; }
    /* Com "Mais campos", a linha precisa caber ao lado da trilha (cerca de 900 px): colunas mais justas */
    .pe-com-extras .pe-col-estreita { min-width: 6.5rem; }
    .pe-com-extras .pe-col-media { min-width: 8rem; }
    .pe-com-extras .pe-col-larga { min-width: 12rem; }
    .pe-col-acoes { width: 1%; }
    .pe-celula-leitura { white-space: pre-line; }
    /* A linha com o cursor: uma barra na cor do foco do tema, à esquerda */
    tr.pe-linha:focus-within > th { box-shadow: inset 3px 0 0 var(--foco, #2b7fff); }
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
  /** Os campos que aparecem na própria linha. */
  principais: PeCampoRegistro[] = [];
  /** Os campos que ficam em "Mais campos" (vazio quando a tabela cabe inteira). */
  extras: PeCampoRegistro[] = [];
  /** As linhas com "Mais campos" aberto (pela chave da linha). */
  private abertas = new Set<string>();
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
      this.dividirColunas();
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
    this.garantirLinhaVazia();
    this.avisarSujo();
  }

  /** A tabela editável nunca fica sem linha: sem nenhuma, aparece uma em branco. */
  private garantirLinhaVazia(): void {
    if (this.dados.PodeEditar && this.linhas.length === 0) {
      const linha = this.linhaDe(null);
      this.linhas = [linha];
      this.abrir(linha);
    }
  }

  private linhaDe(registro: PeRegistro | null, chave?: string): Linha {
    const secao = this.dados.Secao;
    const estado = estadoInicial(secao, registro);
    return {
      chave: chave ?? (registro ? `r${registro.Id}` : `n${++this.sequencia}`),
      registro,
      estado,
      retrato: JSON.stringify(montarForm(secao, estado, registro)),
      // A linha nova só conta como alteração depois de receber algum valor
      sujo: false,
      erros: {},
      erroGeral: null,
      tentou: false,
      salvando: false,
      salva: false
    };
  }

  // ── Colunas ───────────────────────────────────────────────────────────────

  /** Na linha: o campo principal e os curtos (obrigatórios primeiro), até 4; o resto vai para "Mais campos". */
  private dividirColunas(): void {
    if (this.compacto || this.colunas.length <= MAX_COLUNAS_NA_LINHA) {
      this.principais = this.colunas;
      this.extras = [];
      return;
    }
    const curto = (c: PeCampoRegistro) => !TIPOS_LARGOS.has(c.Tipo) && !(ehLigacao(c.Tipo) && !!c.Config?.multipla);
    const escolhidos = new Set<string>([(this.colunas.find(c => c.Principal) ?? this.colunas[0]).Chave]);
    for (const c of [...this.colunas.filter(x => x.Obrigatorio && curto(x)), ...this.colunas.filter(curto)]) {
      if (escolhidos.size >= CAMPOS_NA_LINHA) break;
      escolhidos.add(c.Chave);
    }
    this.principais = this.colunas.filter(c => escolhidos.has(c.Chave));
    this.extras = this.colunas.filter(c => !escolhidos.has(c.Chave));
  }

  private ehExtra(campo: PeCampoRegistro): boolean {
    return this.extras.includes(campo);
  }

  /** Na grade de "Mais campos", os campos largos ocupam duas colunas. */
  larguraLarga(campo: PeCampoRegistro): boolean {
    return TIPOS_LARGOS.has(campo.Tipo) || ehLigacao(campo.Tipo);
  }

  aberta(l: Linha): boolean {
    return this.abertas.has(l.chave);
  }

  alternar(l: Linha): void {
    if (this.abertas.has(l.chave)) this.abertas.delete(l.chave);
    else this.abertas.add(l.chave);
  }

  /** Marca a linha como aberta (sem "Mais campos" na tabela, a marca não aparece). */
  private abrir(l: Linha): void {
    this.abertas.add(l.chave);
  }

  get todasAbertas(): boolean {
    return this.linhas.length > 0 && this.linhas.every(l => this.abertas.has(l.chave));
  }

  alternarTodas(): void {
    if (this.todasAbertas) this.abertas.clear();
    else this.linhas.forEach(l => this.abertas.add(l.chave));
  }

  /** Quantos problemas estão nos campos escondidos da linha fechada (o botão avisa). */
  errosEscondidos(l: Linha): number {
    return this.extras.filter(c => !!l.erros[c.Chave]).length;
  }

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

  /** As teclas de planilha, em uma frase (na legenda da tabela e embaixo dela). */
  readonly dicaTeclado = 'Enter salva a linha e desce (na última, abre uma nova); no texto longo, Ctrl+Enter. Esc desfaz a célula. '
    + 'Dá para colar linhas copiadas de uma planilha, na ordem das colunas da planilha XLSX do passo. A linha completa se salva sozinha quando você sai dela.';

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
    this.atualizarSujo(l);
  }

  private atualizarSujo(l: Linha): void {
    l.sujo = JSON.stringify(montarForm(this.dados.Secao, l.estado, l.registro)) !== l.retrato;
    this.avisarSujo();
  }

  private avisarSujo(): void {
    const sujo = this.linhas.some(l => l.sujo) || this.painelSujo;
    if (sujo === this.sujoAvisado) return;
    this.sujoAvisado = sujo;
    // Pode vir da detecção de mudanças (entrada nova): o aviso sai depois dela
    Promise.resolve().then(() => this.alterado.emit(sujo));
  }

  /** Linha nova no fim; se já há uma em branco, o foco vai para ela (não empilha linhas vazias). */
  incluir(): void {
    if (!this.dados.PodeEditar) return;
    const vazia = this.linhas.find(l => !l.registro && !l.sujo);
    const linha = vazia ?? this.novaLinha();
    this.focoPendente = this.idPrimeiraCelula(linha);
    this.acessibilidade.anunciar(vazia ? 'Linha em branco no fim da tabela.' : 'Linha nova no fim da tabela.');
  }

  private novaLinha(): Linha {
    const linha = this.linhaDe(null);
    this.linhas = [...this.linhas, linha];
    this.abrir(linha);
    return linha;
  }

  private idPrimeiraCelula(l: Linha): string | null {
    const primeiro = this.colunas.find(c => !this.celulaSoLeitura(l, c));
    return primeiro ? this.idCelula(l, primeiro) : null;
  }

  // ── Teclado e colagem (jeito de planilha) ─────────────────────────────────

  /** A linha e a coluna do controle (pelos atributos da célula). */
  private posicao(alvo: EventTarget | null): { linha: Linha; coluna: number } | null {
    const el = alvo as HTMLElement | null;
    const td = el?.closest?.('[data-coluna]') as HTMLElement | null;
    const tr = td?.closest('tr[data-linha]') as HTMLElement | null;
    if (!td || !tr) return null;
    const linha = this.linhas.find(l => l.chave === tr.dataset['linha']);
    const coluna = this.colunas.findIndex(c => c.Chave === td.dataset['coluna']);
    return linha && coluna >= 0 ? { linha, coluna } : null;
  }

  teclado(evento: KeyboardEvent): void {
    if (!this.dados.PodeEditar || evento.defaultPrevented || evento.isComposing) return;
    const alvo = evento.target as HTMLElement;
    // A lista de escolha múltipla aberta cuida das próprias teclas
    if (alvo.closest('fieldset')) return;
    const pos = this.posicao(alvo);
    if (!pos) return;
    const { linha, coluna } = pos;
    const tag = alvo.tagName;
    if (evento.key === 'Enter') {
      if (tag === 'BUTTON' || evento.altKey) return;
      if (tag === 'TEXTAREA' && !(evento.ctrlKey || evento.metaKey)) return;
      evento.preventDefault();
      this.confirmarEMover(linha, coluna, evento.shiftKey ? -1 : 1);
    } else if (evento.key === 'Escape') {
      if (this.desfazerCelula(linha, this.colunas[coluna])) {
        evento.preventDefault();
        evento.stopPropagation();
      }
    } else if ((evento.key === 'ArrowDown' || evento.key === 'ArrowUp') && !evento.altKey && !evento.shiftKey && !evento.ctrlKey
      && !evento.metaKey && tag === 'INPUT' && (alvo as HTMLInputElement).type !== 'date') {
      evento.preventDefault();
      this.irPara(linha, coluna, evento.key === 'ArrowDown' ? 1 : -1, false);
    }
  }

  /** Enter: salva a linha alterada e muda de linha (na última, para baixo, abre uma nova). */
  private confirmarEMover(l: Linha, coluna: number, delta: 1 | -1): void {
    if (l.salvando) return;
    if (l.sujo) {
      this.salvarLinha(l, false).then(ok => {
        if (!ok) return;
        this.marcarSalva(l);
        // A linha salva se fecha; a de destino abre se o cursor for para um campo de "Mais campos"
        this.abertas.delete(l.chave);
        this.irPara(l, coluna, delta, true);
      });
      return;
    }
    if (!l.registro && delta === 1 && this.linhas[this.linhas.length - 1] === l) {
      this.acessibilidade.anunciar('Preencha esta linha antes de abrir outra.');
      return;
    }
    this.irPara(l, coluna, delta, true);
  }

  private irPara(l: Linha, coluna: number, delta: 1 | -1, criar: boolean): void {
    let destino: Linha | undefined = this.linhas[this.linhas.indexOf(l) + delta];
    if (!destino) {
      if (delta < 0 || !criar || !this.dados.PodeEditar) return;
      destino = this.novaLinha();
      this.acessibilidade.anunciar('Linha nova no fim da tabela.');
      // Na linha nova, começa pelo primeiro campo (como quem preenche um registro do zero)
      this.focoPendente = this.idPrimeiraCelula(destino);
      return;
    }
    const campo = this.colunas[coluna];
    if (campo && this.ehExtra(campo)) this.abrir(destino);
    this.focoPendente = campo && !this.celulaSoLeitura(destino, campo)
      ? this.idCelula(destino, campo)
      : (this.idPrimeiraCelula(destino) ?? (campo ? this.idCelula(destino, campo) : null));
  }

  /** Esc: a célula volta ao valor gravado. Falso quando não havia o que desfazer. */
  private desfazerCelula(l: Linha, campo: PeCampoRegistro | undefined): boolean {
    if (!campo || this.celulaSoLeitura(l, campo)) return false;
    const original = estadoInicial(this.dados.Secao, l.registro);
    const agora = JSON.stringify([l.estado.valores[campo.Chave], l.estado.vinculos[campo.Chave] ?? []]);
    const antes = JSON.stringify([original.valores[campo.Chave], original.vinculos[campo.Chave] ?? []]);
    if (agora === antes) return false;
    l.estado.valores[campo.Chave] = original.valores[campo.Chave];
    if (ehLigacao(campo.Tipo)) l.estado.vinculos[campo.Chave] = original.vinculos[campo.Chave] ?? [];
    this.depoisDeMudar(l, campo);
    this.acessibilidade.anunciar(l.registro ? 'Célula de volta ao valor salvo.' : 'Célula limpa.');
    return true;
  }

  /** O foco saiu da linha: a linha alterada e completa se salva sozinha. */
  aoSairDaLinha(l: Linha, evento: FocusEvent): void {
    if (!this.noNavegador || !this.dados.PodeEditar) return;
    // A linha são duas linhas da tabela (a dos principais e a de "Mais campos"): vale a chave
    const naLinha = (alvo: Element | null) => alvo?.closest?.('tr[data-linha]')?.getAttribute('data-linha') === l.chave;
    if (naLinha(evento.relatedTarget as Element | null)) return;
    // Sem destino (a lista da célula fechou, clique fora): confere depois de o foco assentar
    setTimeout(() => {
      if (naLinha(document.activeElement)) return;
      this.salvarSozinha(l);
    });
  }

  private salvarSozinha(l: Linha): void {
    if (!this.linhas.includes(l) || !l.sujo || l.salvando || this.salvandoTodas || !this.editavel(l) || this.painel) return;
    // Incompleta: fica marcada, sem mensagem (a conferência aparece quando a pessoa salvar)
    if (Object.keys(this.conferir(l)).length) return;
    this.salvarLinha(l, false, false).then(ok => {
      if (ok) this.marcarSalva(l);
    });
  }

  private marcarSalva(l: Linha): void {
    l.salva = true;
    this.acessibilidade.anunciar(`${this.nome(l)} salva.`);
    setTimeout(() => {
      l.salva = false;
    }, MARCA_SALVA_MS);
  }

  /** Colar várias células copiadas de uma planilha: preenche a partir do cursor e abre as linhas que faltarem. */
  colar(evento: ClipboardEvent): void {
    if (!this.dados.PodeEditar) return;
    const alvo = evento.target as HTMLElement;
    if (alvo.closest('fieldset') || (alvo.tagName !== 'INPUT' && alvo.tagName !== 'TEXTAREA')) return;
    const original = evento.clipboardData?.getData('text/plain') ?? '';
    const texto = original.replace(/\r?\n$/, '');
    if (!texto.includes('\t') && !texto.includes('\n')) return;
    // No texto longo, quebras sem tabulação são parágrafos; a coluna copiada de uma planilha termina com uma quebra
    if (!texto.includes('\t') && alvo.tagName === 'TEXTAREA' && !/\r?\n$/.test(original)) return;
    const pos = this.posicao(alvo);
    if (!pos) return;
    const grade = lerGrade(texto);
    if (grade.length === 0) return;
    evento.preventDefault();
    let i = this.linhas.indexOf(pos.linha);
    let linhasPreenchidas = 0;
    let recusadas = 0;
    let abertas = 0;
    for (const valores of grade) {
      let l: Linha | undefined = this.linhas[i];
      while (l && !this.editavel(l)) l = this.linhas[++i];
      if (!l) {
        if (abertas >= MAX_LINHAS_COLADAS) break;
        l = this.novaLinha();
        abertas++;
      }
      i++;
      valores.forEach((valor, j) => {
        const campo = this.colunas[pos.coluna + j];
        if (!campo || this.celulaSoLeitura(l!, campo)) return;
        if (!this.aplicarColado(l!, campo, valor)) recusadas++;
      });
      if (l.tentou) l.erros = this.conferir(l);
      this.atualizarSujo(l);
      linhasPreenchidas++;
    }
    const frase = linhasPreenchidas === 1 ? '1 linha preenchida' : `${linhasPreenchidas} linhas preenchidas`;
    const resto = recusadas === 0 ? '' : recusadas === 1
      ? ' Uma célula não bateu com as opções da coluna e ficou como estava.'
      : ` ${recusadas} células não bateram com as opções da coluna e ficaram como estavam.`;
    const texto2 = `${frase} pela colagem. Confira e salve.${resto}`;
    this.acessibilidade.anunciar(texto2);
    if (recusadas) this.notificacoes.warning(texto2);
  }

  /** Põe o texto colado na célula, no formato do campo. Falso quando o texto não serve (opção que não existe, data inválida). */
  private aplicarColado(l: Linha, campo: PeCampoRegistro, bruto: string): boolean {
    const texto = campo.Tipo === 'texto_longo' ? bruto.trim() : bruto.replace(/\s+/g, ' ').trim();
    const chave = campo.Chave;
    const busca = normalizarBusca(texto);
    if (ehLigacao(campo.Tipo)) {
      const opcoes = this.opcoes[chave]?.opcoes ?? [];
      const partes = campo.Config?.multipla ? texto.split(/[;,]/).map(t => t.trim()).filter(t => !!t) : (texto ? [texto] : []);
      const achados: PeVinculo[] = [];
      for (const parte of partes) {
        const p = normalizarBusca(parte);
        const o = opcoes.find(x => normalizarBusca(x.Codigo ?? '') === p || normalizarBusca(x.Rotulo) === p)
          ?? opcoes.find(x => !!x.Codigo && p.startsWith(normalizarBusca(x.Codigo) + ' '));
        if (!o || (l.registro && o.Id === l.registro.Id)) return false;
        achados.push({ RegistroId: o.Id, Codigo: o.Codigo, Resumo: o.Rotulo });
      }
      l.estado.vinculos[chave] = achados;
      return true;
    }
    switch (campo.Tipo) {
      case 'sim_nao': {
        const v = !texto ? null : RESPOSTAS_SIM.has(busca) ? true : RESPOSTAS_NAO.has(busca) ? false : undefined;
        if (v === undefined) return false;
        l.estado.valores[chave] = v;
        return true;
      }
      case 'lista': {
        const o = campo.Opcoes.find(x => normalizarBusca(x.Rotulo) === busca || normalizarBusca(x.Valor) === busca);
        if (texto && !o) return false;
        l.estado.valores[chave] = o ? o.Valor : '';
        return true;
      }
      case 'lista_multipla': {
        const valores: string[] = [];
        for (const parte of texto.split(/[;,]/).map(t => normalizarBusca(t.trim())).filter(t => !!t)) {
          const o = campo.Opcoes.find(x => normalizarBusca(x.Rotulo) === parte || normalizarBusca(x.Valor) === parte);
          if (!o) return false;
          if (!valores.includes(o.Valor)) valores.push(o.Valor);
        }
        l.estado.valores[chave] = valores;
        return true;
      }
      case 'data': {
        const data = dataColada(texto);
        if (data === null) return false;
        l.estado.valores[chave] = data;
        return true;
      }
      default:
        l.estado.valores[chave] = texto;
        return true;
    }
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
  salvarLinha(l: Linha, comAviso = true, levarFoco = true): Promise<boolean> {
    if (l.salvando || !this.editavel(l)) return Promise.resolve(false);
    l.tentou = true;
    l.erroGeral = null;
    l.erros = this.conferir(l);
    const comErro = this.colunas.find(c => l.erros[c.Chave]);
    if (comErro) {
      if (this.ehExtra(comErro)) this.abrir(l);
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
          if (celula && this.ehExtra(celula)) this.abrir(l);
          if (levarFoco) this.focoPendente = celula ? this.idCelula(l, celula) : `${this.idLinha(l)}-erro`;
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
    // A linha que já está gravando sozinha (o foco saiu dela para este botão) segue o caminho dela
    const fila = this.linhas.filter(x => x.sujo && this.editavel(x) && !x.salvando);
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
    this.garantirLinhaVazia();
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
