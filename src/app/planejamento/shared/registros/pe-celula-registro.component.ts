import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PeCampoRegistro, PeOpcaoRegistro, PeVinculo } from '../../../../api/planejamento/interface';
import {
  TAMANHO_SEI, cortar, dataNaoFutura, digitarSei, ehLigacao, ehNumerico, erroDoCampo, formatoDoCampo, hojeIso, lerNumero,
  numeroParaEdicao, textoVinculo
} from './pe-valores';

/** Um item que pode ser ligado numa célula: registro de outra seção ou item de um catálogo. */
export interface OpcaoLigacao {
  Id: number;
  Codigo: string | null;
  Rotulo: string;
  /** Código e texto sem acento e em minúsculas, para a busca. */
  busca: string;
}

/** As opções de uma coluna de ligação, carregadas uma vez para a tabela inteira. */
export interface OpcoesDaColuna {
  estado: 'carregando' | 'ok' | 'erro' | 'indisponivel';
  opcoes: OpcaoLigacao[];
  /** Por que não há o que escolher (lista vazia ou catálogo indisponível). */
  aviso: string | null;
}

/** Com até tantos itens, a lista de escolha múltipla aparece inteira, sem a caixa de busca. */
const LIMITE_SEM_BUSCA = 8;

/** Itens mostrados de uma vez na escolha múltipla (o resto aparece refinando a busca). */
const LIMITE_LISTA = 50;

/** Texto de uma opção no seletor da célula. */
const MAX_OPCAO = 90;

export function normalizarBusca(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Um item vindo de outra lista, no formato das opções da célula. */
export function opcaoLigacao(id: number, codigo: string | null, rotulo: string): OpcaoLigacao {
  return { Id: id, Codigo: codigo, Rotulo: rotulo, busca: normalizarBusca(`${codigo ?? ''} ${rotulo}`) };
}

/**
 * Uma célula editável da tabela (segunda rodada da SBGP, 2026-12-17): o controle
 * de um campo, compacto, sem rótulo visível (o nome vem do cabeçalho da coluna e
 * da linha, por `aria-labelledby`). Texto curto, texto longo (abre maior com o
 * foco), número, valor em reais, percentual, data, lista, sim ou não (seletor),
 * lista múltipla e ligação com várias escolhas (lista de caixas de marcar que abre
 * e fecha na própria célula) e ligação com uma escolha (seletor). As opções das
 * ligações vêm da tabela, carregadas uma vez por coluna.
 *
 * O erro da célula fica embaixo do controle, ligado por `aria-describedby`, com
 * `aria-invalid`. As teclas de planilha (Enter, setas, Esc, colar várias linhas)
 * são da tabela, que as recebe por propagação.
 */
@Component({
  selector: 'app-pe-celula-registro',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './pe-celula-registro.component.html',
  // O texto longo cresce com o que foi escrito (sem barra de rolagem dentro da célula), até um teto
  styles: [`textarea { field-sizing: content; min-height: 2.75rem; max-height: 20rem; }`],
  host: { class: 'block' }
})
export class PeCelulaRegistroComponent {
  @Input({ required: true }) campo!: PeCampoRegistro;
  @Input() valor: unknown = null;
  @Input() escolhidos: PeVinculo[] = [];
  /** As opções da coluna, nas ligações. */
  @Input() opcoesLigacao: OpcoesDaColuna | null = null;
  /** O registro da linha (não se liga a si mesmo). */
  @Input() registroId: number | null = null;
  /** Id do controle (o foco do erro vai para ele). */
  @Input({ required: true }) idBase!: string;
  /** Ids que dão o nome ao controle: o cabeçalho da coluna e o da linha. */
  @Input() rotuladoPor = '';
  /** Id do texto de ajuda da coluna (lido como descrição). */
  @Input() idAjuda: string | null = null;
  /** Nome curto para as mensagens faladas ("Responsável, linha 2"). */
  @Input() nome = '';
  @Input() erro: string | null = null;
  @Output() readonly valorChange = new EventEmitter<unknown>();
  @Output() readonly escolhidosChange = new EventEmitter<PeVinculo[]>();
  /** Enter num campo de uma linha (a priorização salva a linha; a tabela de registros usa as próprias teclas). */
  @Output() readonly salvar = new EventEmitter<void>();

  readonly tamanhoSei = TAMANHO_SEI;
  /**
   * O texto longo com o foco abre maior. Direto no elemento, sem ligação no molde: o foco pode vir de quem põe o
   * foco depois da detecção de mudanças (o primeiro campo com problema), e a ligação daria NG0100.
   */
  crescer(evento: Event, aberto: boolean): void {
    const area = evento.target as HTMLTextAreaElement | null;
    if (area) area.rows = aberto ? 6 : 2;
  }
  /** A lista de escolha múltipla está aberta. */
  aberta = false;
  busca = '';

  get tipo(): string {
    return this.campo.Tipo;
  }

  get ligacao(): boolean {
    return ehLigacao(this.campo.Tipo);
  }

  get multipla(): boolean {
    return this.campo.Tipo === 'lista_multipla' || (this.ligacao && !!this.campo.Config?.multipla);
  }

  get numerico(): boolean {
    return ehNumerico(this.campo.Tipo);
  }

  get inteiro(): boolean {
    return this.campo.Tipo === 'numero' && this.campo.Config?.casas === 0;
  }

  get unidade(): string | null {
    return this.campo.Tipo === 'numero' ? (this.campo.Config?.unidade?.trim() || null) : null;
  }

  get formato(): 'sei' | 'url' | null {
    return formatoDoCampo(this.campo);
  }

  get maximoData(): string | null {
    return dataNaoFutura(this.campo) ? hojeIso() : null;
  }

  get descritores(): string | null {
    const ids: string[] = [];
    if (this.idAjuda) ids.push(this.idAjuda);
    if (this.erro) ids.push(`${this.idBase}-erro`);
    return ids.length ? ids.join(' ') : null;
  }

  // ── Listas ────────────────────────────────────────────────────────────────

  get opcoes(): PeOpcaoRegistro[] {
    return this.campo.Opcoes;
  }

  porValor(_: number, o: PeOpcaoRegistro): string {
    return o.Valor;
  }

  /** Valor gravado que não está mais entre as opções ativas (a opção foi desativada). */
  get valorInativo(): string | null {
    if (this.campo.Tipo !== 'lista' || typeof this.valor !== 'string' || !this.valor) return null;
    return this.opcoes.some(o => o.Valor === this.valor) ? null : this.valor;
  }

  /** Sim ou não no seletor: "sim", "nao" ou vazio. */
  get simNao(): string {
    return this.valor === true ? 'sim' : this.valor === false ? 'nao' : '';
  }

  mudarSimNao(v: string): void {
    this.valorChange.emit(v === 'sim' ? true : v === 'nao' ? false : null);
  }

  // ── Escolha múltipla (lista múltipla e ligação com várias escolhas) ───────

  /** Os itens da lista aberta, no formato comum. */
  get itens(): { chave: string; rotulo: string }[] {
    if (this.campo.Tipo === 'lista_multipla') {
      const ativos = this.opcoes.map(o => ({ chave: o.Valor, rotulo: o.Rotulo }));
      const inativos = this.marcados.filter(v => !this.opcoes.some(o => o.Valor === v))
        .map(v => ({ chave: v, rotulo: `${v} (opção desativada: desmarque para tirar)` }));
      return [...ativos, ...inativos];
    }
    return this.opcoesDaLigacao.map(o => ({ chave: String(o.Id), rotulo: this.textoOpcao(o) }));
  }

  get comBusca(): boolean {
    return this.itens.length > LIMITE_SEM_BUSCA;
  }

  get itensFiltrados(): { chave: string; rotulo: string }[] {
    const termo = normalizarBusca(this.busca.trim());
    const lista = termo ? this.itens.filter(i => normalizarBusca(i.rotulo).includes(termo)) : this.itens;
    return lista.slice(0, LIMITE_LISTA);
  }

  get contagemBusca(): string {
    const termo = normalizarBusca(this.busca.trim());
    const total = termo ? this.itens.filter(i => normalizarBusca(i.rotulo).includes(termo)).length : this.itens.length;
    if (termo && total === 0) return 'Nada encontrado com essa busca.';
    if (total > LIMITE_LISTA) return `Mostrando ${LIMITE_LISTA} de ${total}. Refine a busca.`;
    return total === 1 ? '1 item.' : `${total} itens.`;
  }

  get marcados(): string[] {
    if (this.campo.Tipo === 'lista_multipla') return Array.isArray(this.valor) ? this.valor.map(String) : [];
    return this.escolhidos.map(e => String(e.RegistroId));
  }

  marcado(chave: string): boolean {
    return this.marcados.includes(chave);
  }

  /** "2 escolhidos: OE01, OE03" (o texto do botão que abre a lista). */
  get resumoEscolhidos(): string {
    if (this.campo.Tipo === 'lista_multipla') {
      const rotulos = this.marcados.map(v => this.opcoes.find(o => o.Valor === v)?.Rotulo ?? v);
      return rotulos.length ? rotulos.join('; ') : 'Nenhum';
    }
    const textos = this.escolhidos.map(e => textoVinculo(e, false));
    return textos.length ? textos.join(', ') : 'Nenhum';
  }

  alternar(chave: string, marcar: boolean): void {
    if (this.campo.Tipo === 'lista_multipla') {
      const sem = this.marcados.filter(v => v !== chave);
      const ordem = (v: string) => {
        const i = this.opcoes.findIndex(o => o.Valor === v);
        return i < 0 ? Number.MAX_SAFE_INTEGER : i;
      };
      this.valorChange.emit(marcar ? [...sem, chave].sort((a, b) => ordem(a) - ordem(b)) : sem);
      return;
    }
    const id = Number(chave);
    const sem = this.escolhidos.filter(e => e.RegistroId !== id);
    const opcao = this.opcoesDaLigacao.find(o => o.Id === id);
    this.escolhidosChange.emit(marcar && opcao ? [...sem, { RegistroId: id, Codigo: opcao.Codigo, Resumo: opcao.Rotulo }] : sem);
  }

  alternarLista(): void {
    this.aberta = !this.aberta;
    if (!this.aberta) this.busca = '';
  }

  // ── Ligação com uma escolha ───────────────────────────────────────────────

  get opcoesDaLigacao(): OpcaoLigacao[] {
    const lista = this.opcoesLigacao?.opcoes ?? [];
    return this.registroId === null ? lista : lista.filter(o => o.Id !== this.registroId);
  }

  get estadoLigacao(): OpcoesDaColuna['estado'] {
    return this.opcoesLigacao?.estado ?? 'carregando';
  }

  /** O que a célula diz enquanto as opções não estão prontas (sem o ngSwitch, que levaria uma diretiva ao pacote inicial). */
  get textoEstadoLigacao(): string {
    switch (this.estadoLigacao) {
      case 'carregando': return 'Carregando as opções...';
      case 'erro': return 'Não foi possível carregar as opções.';
      default: return this.opcoesLigacao?.aviso ?? '';
    }
  }

  get escolhidoUnico(): string {
    return this.escolhidos[0] ? String(this.escolhidos[0].RegistroId) : '';
  }

  /** O escolhido que não está mais na lista (apagado ou fora do catálogo): aparece para poder trocar. */
  get escolhidoFora(): PeVinculo | null {
    const e = this.escolhidos[0];
    return e && !this.opcoesDaLigacao.some(o => o.Id === e.RegistroId) ? e : null;
  }

  textoOpcao(o: OpcaoLigacao): string {
    return cortar(o.Codigo ? `${o.Codigo} · ${o.Rotulo}` : o.Rotulo, MAX_OPCAO);
  }

  textoVinculo(v: PeVinculo): string {
    return cortar(textoVinculo(v), MAX_OPCAO);
  }

  escolherUnico(id: string): void {
    if (!id) {
      this.escolhidosChange.emit([]);
      return;
    }
    const opcao = this.opcoesDaLigacao.find(o => o.Id === Number(id));
    if (opcao) this.escolhidosChange.emit([{ RegistroId: opcao.Id, Codigo: opcao.Codigo, Resumo: opcao.Rotulo }]);
  }

  porId(_: number, o: OpcaoLigacao): number {
    return o.Id;
  }

  porChave(_: number, i: { chave: string }): string {
    return i.chave;
  }

  // ── Mudança ───────────────────────────────────────────────────────────────

  mudar(valor: unknown): void {
    this.valorChange.emit(valor);
  }

  mudarTexto(valor: unknown, input: HTMLInputElement): void {
    this.mudar(this.formato === 'sei' ? digitarSei(input) : valor);
  }

  /** Ao sair de um campo de número: escreve no jeito brasileiro ("1250" vira "1.250,00" na moeda). */
  arrumarNumero(): void {
    if (!this.numerico || typeof this.valor !== 'string') return;
    const lido = lerNumero(this.valor);
    if (lido.valor === null || lido.invalido || erroDoCampo(this.campo, this.valor) !== null) return;
    const arrumado = numeroParaEdicao(this.campo, lido.valor);
    if (arrumado !== this.valor) this.mudar(arrumado);
  }

  /** Enter num número: escreve no jeito brasileiro antes de a tabela salvar a linha e descer. */
  aoEnter(): void {
    if (this.numerico) this.arrumarNumero();
    this.salvar.emit();
  }

  /** Esc na lista aberta: fecha e devolve o foco ao botão (a tabela não desfaz nada). */
  fecharLista(evento: Event): void {
    evento.stopPropagation();
    this.aberta = false;
    this.busca = '';
    const botao = typeof document !== 'undefined' ? document.getElementById(this.idBase) : null;
    botao?.focus();
  }
}
