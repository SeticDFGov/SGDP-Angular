import { Component, EventEmitter, Input, OnChanges, Output, SimpleChanges } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PgiaNecessidadePdtic, PgiaNecessidadesPdtic } from '../../../api/pgia/interface';
import { PgiaOrgaoService } from '../services/pgia-orgao.service';
import { mensagemDoErro } from './mensagem-erro';

/** A ligação já gravada no cadastro (o retrato), para mostrar mesmo fora da lista de hoje. */
export interface PgiaNecessidadePdticGravada {
  Id: number;
  Codigo: string | null;
  Descricao: string;
  Versao: string | null;
}

/** Acima disto, a lista ganha a busca. */
const LIMITE_SEM_BUSCA = 8;
/** Tamanho do texto da necessidade dentro da opção da lista. */
const TAMANHO_OPCAO = 110;

/**
 * Campo opcional "Necessidade do PDTIC" dos cadastros de sistemas de IA e de contratos de IA:
 * a lista das necessidades do PDTIC do órgão (Governança Estratégica), com a busca quando a
 * lista é longa e a opção "Sem ligação". Sem PDTIC (ou com as necessidades indisponíveis), o
 * campo diz por quê e o cadastro segue sem a ligação.
 */
@Component({
  selector: 'app-pgia-necessidade-pdtic',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './pgia-necessidade-pdtic.component.html'
})
export class PgiaNecessidadePdticComponent implements OnChanges {
  /** Órgão do cadastro: a lista é a do PDTIC dele. */
  @Input({ required: true }) orgaoId!: number;
  /** Id do campo (o rótulo e as dicas se ligam a ele). */
  @Input() campoId = 'necessidade-pdtic';
  /** Id do registro da necessidade escolhida; nulo = sem ligação. */
  @Input() valor: number | null = null;
  @Output() valorChange = new EventEmitter<number | null>();
  /** A ligação gravada (na edição), que pode não estar mais na lista do PDTIC atual. */
  @Input() gravada: PgiaNecessidadePdticGravada | null = null;

  lista: PgiaNecessidadesPdtic | null = null;
  carregando = false;
  erro: string | null = null;
  busca = '';

  constructor(private orgaoService: PgiaOrgaoService) {}

  ngOnChanges(mudancas: SimpleChanges): void {
    if (mudancas['orgaoId'] && this.orgaoId) this.carregar();
  }

  private carregar(): void {
    const orgaoId = this.orgaoId;
    this.carregando = true;
    this.erro = null;
    this.orgaoService.listarNecessidadesPdtic(orgaoId).subscribe({
      next: (lista) => {
        if (orgaoId !== this.orgaoId) return;
        this.lista = lista;
        this.carregando = false;
      },
      error: (erro) => {
        if (orgaoId !== this.orgaoId) return;
        this.lista = null;
        this.carregando = false;
        this.erro = mensagemDoErro(erro, 'Não foi possível carregar as necessidades do PDTIC.');
      }
    });
  }

  get necessidades(): PgiaNecessidadePdtic[] {
    return this.lista?.Necessidades ?? [];
  }

  /** A gravada que não está na lista de hoje (necessidade apagada ou de outra versão do PDTIC). */
  get gravadaForaDaLista(): PgiaNecessidadePdticGravada | null {
    const gravada = this.gravada;
    if (!gravada || this.necessidades.some(n => n.Id === gravada.Id)) return null;
    return gravada;
  }

  /** Mostra a escolha: há necessidades no PDTIC ou uma ligação gravada a manter ou tirar. */
  get mostraEscolha(): boolean {
    return !this.carregando && (this.necessidades.length > 0 || this.gravadaForaDaLista !== null);
  }

  get mostraBusca(): boolean {
    return this.necessidades.length > LIMITE_SEM_BUSCA;
  }

  /** As opções que a busca deixa ver; a escolhida fica sempre na lista. */
  get opcoes(): PgiaNecessidadePdtic[] {
    const termo = this.normalizar(this.busca);
    if (!termo) return this.necessidades;
    return this.necessidades.filter(n =>
      n.Id === this.valor || this.normalizar(`${n.Codigo ?? ''} ${n.Descricao}`).includes(termo));
  }

  /**
   * Por que não há necessidade a escolher (sem PDTIC, PDTIC sem necessidades, indisponível ou
   * erro). Aparece também na edição com a ligação gravada, que continua podendo ser tirada.
   */
  get motivoSemLista(): string | null {
    if (this.carregando || this.necessidades.length > 0) return null;
    return this.erro ?? this.lista?.Motivo ?? null;
  }

  get descricaoDaLista(): string | null {
    const lista = this.lista;
    if (!lista || lista.Situacao !== 'com_pdtic' || this.necessidades.length === 0) return null;
    return `Necessidades do PDTIC ${lista.PdticVersao} (${(lista.PdticSituacao ?? '').toLowerCase()}).`;
  }

  get idsDescritos(): string {
    const ids = [`${this.campoId}-ajuda`];
    if (this.descricaoDaLista) ids.push(`${this.campoId}-lista`);
    return ids.join(' ');
  }

  rotulo(n: { Codigo: string | null; Descricao: string }): string {
    const texto = n.Descricao.length > TAMANHO_OPCAO ? `${n.Descricao.slice(0, TAMANHO_OPCAO).trimEnd()}...` : n.Descricao;
    return n.Codigo ? `${n.Codigo} · ${texto}` : texto;
  }

  rotuloOpcao(n: PgiaNecessidadePdtic): string {
    return n.Priorizada === true ? `${this.rotulo(n)} (priorizada)` : this.rotulo(n);
  }

  rotuloGravada(g: PgiaNecessidadePdticGravada): string {
    return `${this.rotulo(g)} (PDTIC ${g.Versao ?? '-'}, ligação gravada)`;
  }

  escolher(valor: number | null): void {
    this.valor = valor;
    this.valorChange.emit(valor);
  }

  private normalizar(texto: string): string {
    return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  }
}
