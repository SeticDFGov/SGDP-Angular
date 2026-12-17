import { AfterViewChecked, Component, EventEmitter, Input, OnChanges, OnDestroy, Output, PLATFORM_ID, inject } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { Subscription } from 'rxjs';
import {
  PeCampoRegistro, PePriorizacao, PePriorizacaoItem, PeRegistro, PeSecaoDoDono
} from '../../../api/planejamento/interface';
import { AcessibilidadeService } from '../../core/acessibilidade/acessibilidade.service';
import { PePdticService } from '../services/pe-pdtic.service';
import { mensagemErroPe } from '../shared/pe-erros';
import { PeCelulaRegistroComponent } from '../shared/registros/pe-celula-registro.component';
import {
  EstadoRegistro, dicaDoCampo, erroDoCampo, errosDoServidor, estadoInicial, montarForm, textoDoValor
} from '../shared/registros/pe-valores';

/** Uma necessidade na tela da priorização. */
interface LinhaPriorizacao {
  item: PePriorizacaoItem;
  estado: EstadoRegistro;
  /** O corpo do último envio gravado (para saber se a linha mudou). */
  retrato: string;
  sujo: boolean;
  erros: Record<string, string>;
  erroGeral: string | null;
  salvando: boolean;
}

/**
 * Priorização das necessidades no 3.2 (segunda rodada da SBGP, 2026-12-17, D2 "Priorizar na tabela"). As necessidades
 * são as do 2.6 (o mesmo registro da seção `necessidades`); aqui só se preenchem os campos da priorização (no Básico,
 * a prioridade simples; nos outros níveis, as notas GUT e o "Priorizada?", com a prioridade calculada pelo servidor).
 * A descrição é só leitura. A tabela vem na ordem da prioridade e se reordena depois de cada gravação (GET de novo),
 * guardando o que ainda não foi salvo nas outras linhas. Cada linha se salva no botão dela (ou no Enter).
 */
@Component({
  selector: 'app-pe-priorizacao',
  standalone: true,
  imports: [CommonModule, PeCelulaRegistroComponent],
  templateUrl: './pe-priorizacao.component.html',
  styles: [`
.pe-col-estreita { min-width: 8rem; }
.pe-col-larga { min-width: 16rem; }
.pe-col-acoes { width: 1%; }
.pe-celula-leitura { white-space: pre-line; }
`],
  host: { class: 'block' }
})
export class PePriorizacaoComponent implements OnChanges, OnDestroy, AfterViewChecked {
  private readonly pdticService = inject(PePdticService);
  private readonly acessibilidade = inject(AcessibilidadeService);
  private readonly noNavegador = isPlatformBrowser(inject(PLATFORM_ID));

  @Input({ required: true }) pdticId!: number;
  /** A equipe edita o passo agora (o servidor também diz, em `PodeEditar`). */
  @Input() podeEditarPasso = false;
  /** Gravou uma linha (o passo confere a situação de novo). */
  @Output() readonly mudou = new EventEmitter<void>();
  /** Há linha alterada e não salva (a guarda de saída pergunta). */
  @Output() readonly alterado = new EventEmitter<boolean>();

  dados: PePriorizacao | null = null;
  linhas: LinhaPriorizacao[] = [];
  carregando = false;
  erro: string | null = null;
  ajudaAberta: Record<string, boolean> = {};

  private secao: PeSecaoDoDono | null = null;
  private carregado: number | null = null;
  private carga?: Subscription;
  private avisouSujo = false;
  private focoPendente: string | null = null;

  ngOnChanges(): void {
    if (this.pdticId && this.pdticId !== this.carregado) this.carregar();
  }

  ngOnDestroy(): void {
    this.carga?.unsubscribe();
  }

  ngAfterViewChecked(): void {
    if (!this.focoPendente || !this.noNavegador) return;
    const el = document.getElementById(this.focoPendente);
    this.focoPendente = null;
    el?.focus();
  }

  get podeEditar(): boolean {
    return !!this.dados?.PodeEditar && this.podeEditarPasso;
  }

  get campos(): PeCampoRegistro[] {
    return this.dados?.Campos ?? [];
  }

  get contagem(): string {
    const n = this.linhas.length;
    return n === 1 ? '1 necessidade' : `${n} necessidades`;
  }

  get alteradas(): number {
    return this.linhas.filter(l => l.sujo).length;
  }

  /** Carrega (ou recarrega, depois de gravar) mantendo o que ainda não foi salvo nas outras linhas. */
  carregar(): void {
    const id = this.pdticId;
    this.carregado = id;
    this.carga?.unsubscribe();
    this.carregando = true;
    this.erro = null;
    this.carga = this.pdticService.priorizacao(id).subscribe({
      next: dados => {
        this.carregando = false;
        this.aplicar(dados);
      },
      error: erro => {
        this.carregando = false;
        const mensagem = mensagemErroPe(erro, 'Não foi possível carregar as necessidades para priorizar.');
        if (mensagem !== null) this.erro = mensagem;
      }
    });
  }

  private aplicar(dados: PePriorizacao): void {
    this.dados = { ...dados, Campos: dados.Campos ?? [], Itens: dados.Itens ?? [] };
    this.secao = {
      Id: 0, Chave: dados.SecaoChave, Titulo: dados.SecaoTitulo, Ajuda: null, Tipo: 'tabela', PrefixoCodigo: null,
      Campos: this.dados.Campos
    } as PeSecaoDoDono;
    const antes = new Map(this.linhas.map(l => [l.item.RegistroId, l]));
    this.linhas = this.dados.Itens.map(item => {
      const velha = antes.get(item.RegistroId);
      if (velha?.sujo && !velha.salvando) return { ...velha, item };
      return this.novaLinha(item);
    });
    this.avisarSujo();
  }

  private registroDe(item: PePriorizacaoItem): PeRegistro {
    return {
      Id: item.RegistroId, Codigo: item.Codigo, Ordem: 0, Sistema: false, Dados: item.Dados ?? {}, Rotulos: item.Rotulos ?? {},
      Vinculos: {}, CriadoEm: '', CriadoPor: null, AlteradoEm: null, AlteradoPor: null
    };
  }

  private novaLinha(item: PePriorizacaoItem): LinhaPriorizacao {
    const secao = this.secao!;
    const registro = this.registroDe(item);
    const estado = estadoInicial(secao, registro);
    return {
      item, estado, retrato: JSON.stringify(montarForm(secao, estado, registro).Dados), sujo: false, erros: {}, erroGeral: null,
      salvando: false
    };
  }

  // ── Células ───────────────────────────────────────────────────────────────

  soLeitura(campo: PeCampoRegistro): boolean {
    return !this.podeEditar || campo.Tipo === 'calculado';
  }

  textoLeitura(l: LinhaPriorizacao, campo: PeCampoRegistro): string {
    return textoDoValor(campo, this.registroDe(l.item), true);
  }

  valorDe(l: LinhaPriorizacao, campo: PeCampoRegistro): unknown {
    return l.estado.valores[campo.Chave];
  }

  erroDe(l: LinhaPriorizacao, campo: PeCampoRegistro): string | null {
    return l.erros[campo.Chave] ?? null;
  }

  nome(l: LinhaPriorizacao): string {
    return l.item.Codigo ?? 'necessidade';
  }

  /** O que ainda falta na necessidade, pelos rótulos ("Gravidade e Urgência"). */
  faltam(l: LinhaPriorizacao): string {
    const rotulos = (l.item.Faltam ?? []).map(c => this.campos.find(x => x.Chave === c)?.Rotulo ?? c);
    if (rotulos.length <= 1) return rotulos[0] ?? '';
    return `${rotulos.slice(0, -1).join(', ')} e ${rotulos[rotulos.length - 1]}`;
  }

  idLinha(l: LinhaPriorizacao): string {
    return `pe-pri-l${l.item.RegistroId}`;
  }

  idCelula(l: LinhaPriorizacao, campo: PeCampoRegistro): string {
    return `${this.idLinha(l)}-${campo.Chave}`;
  }

  idColuna(campo: PeCampoRegistro): string {
    return `pe-pri-c-${campo.Chave}`;
  }

  rotuloCelula(l: LinhaPriorizacao, campo: PeCampoRegistro): string {
    return `${this.idColuna(campo)} ${this.idLinha(l)}`;
  }

  idAjuda(campo: PeCampoRegistro): string | null {
    return this.ajudaDe(campo) ? `${this.idColuna(campo)}-ajuda` : null;
  }

  ajudaDe(campo: PeCampoRegistro): string {
    return [campo.Ajuda?.trim(), dicaDoCampo(campo)].filter(Boolean).join(' ');
  }

  alternarAjuda(campo: PeCampoRegistro): void {
    this.ajudaAberta = { ...this.ajudaAberta, [campo.Chave]: !this.ajudaAberta[campo.Chave] };
  }

  mudarValor(l: LinhaPriorizacao, campo: PeCampoRegistro, valor: unknown): void {
    l.estado.valores[campo.Chave] = valor;
    if (l.erros[campo.Chave]) {
      const erro = erroDoCampo({ ...campo, Obrigatorio: false }, valor);
      const erros = { ...l.erros };
      if (erro) erros[campo.Chave] = erro;
      else delete erros[campo.Chave];
      l.erros = erros;
    }
    l.sujo = JSON.stringify(montarForm(this.secao!, l.estado, null).Dados) !== l.retrato;
    this.avisarSujo();
  }

  // ── Salvar ────────────────────────────────────────────────────────────────

  /** Grava a linha: nada é exigido (dá para gravar uma nota de cada vez), só o formato de cada valor. */
  salvarLinha(l: LinhaPriorizacao): void {
    if (l.salvando || !this.podeEditar || !l.sujo || !this.secao) return;
    const erros: Record<string, string> = {};
    for (const campo of this.campos) {
      const erro = erroDoCampo({ ...campo, Obrigatorio: false }, l.estado.valores[campo.Chave]);
      if (erro) erros[campo.Chave] = erro;
    }
    l.erros = erros;
    l.erroGeral = null;
    const primeiro = this.campos.find(c => erros[c.Chave]);
    if (primeiro) {
      this.focoPendente = this.idCelula(l, primeiro);
      return;
    }
    const secao = this.secao;
    const Dados = montarForm(secao, l.estado, null).Dados;
    const codigo = this.nome(l);
    l.salvando = true;
    this.pdticService.priorizar(this.pdticId, l.item.RegistroId, { Dados }).subscribe({
      next: salvo => {
        l.salvando = false;
        const linha = this.novaLinha(salvo ?? l.item);
        Object.assign(l, linha);
        this.avisarSujo();
        this.mudou.emit();
        // A ordem pode mudar: busca de novo e diz onde a necessidade ficou, com o foco no botão dela
        this.reordenarDepoisDe(l.item.RegistroId, codigo);
      },
      error: erro => {
        l.salvando = false;
        const doServidor = errosDoServidor(secao, erro);
        if (Object.keys(doServidor).length) {
          l.erros = doServidor;
          const campo = this.campos.find(c => doServidor[c.Chave]);
          if (campo) this.focoPendente = this.idCelula(l, campo);
          return;
        }
        const mensagem = mensagemErroPe(erro, 'Não foi possível salvar a priorização. Tente de novo.');
        if (mensagem !== null) {
          l.erroGeral = mensagem;
          this.focoPendente = `${this.idLinha(l)}-erro`;
        }
      }
    });
  }

  private reordenarDepoisDe(registroId: number, codigo: string): void {
    this.carga?.unsubscribe();
    this.carga = this.pdticService.priorizacao(this.pdticId).subscribe({
      next: dados => {
        this.aplicar(dados);
        const i = this.linhas.findIndex(x => x.item.RegistroId === registroId);
        if (i < 0) return;
        this.acessibilidade.anunciar(`${codigo} salva, agora na posição ${i + 1} de ${this.linhas.length}.`);
        this.focoPendente = `${this.idLinha(this.linhas[i])}-salvar`;
      },
      error: () => this.acessibilidade.anunciar(`${codigo} salva.`)
    });
  }

  private avisarSujo(): void {
    const sujo = this.linhas.some(l => l.sujo);
    if (sujo === this.avisouSujo) return;
    this.avisouSujo = sujo;
    this.alterado.emit(sujo);
  }

  porId(_: number, l: LinhaPriorizacao): number {
    return l.item.RegistroId;
  }

  porChave(_: number, c: PeCampoRegistro): string {
    return c.Chave;
  }
}
