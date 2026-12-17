import { AfterViewChecked, Component, EventEmitter, Input, OnChanges, OnDestroy, Output, PLATFORM_ID, SimpleChanges, inject } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { Subscription } from 'rxjs';
import { PeCampoRegistro, PeRegistro, PeRegistrosDaSecao } from '../../../api/planejamento/interface';
import { AcessibilidadeService } from '../../core/acessibilidade/acessibilidade.service';
import { PeFonteRegistros } from '../services/pe-registros.service';
import { mensagemErroPe } from '../shared/pe-erros';
import { PeSecaoRegistrosComponent } from '../shared/registros/pe-secao-registros.component';
import {
  EstadoRegistro, erroDoCampo, errosDoServidor, estadoInicial, formatarNumero, lerNumero, montarForm, textoDoValor
} from '../shared/registros/pe-valores';

/** As seções do quadro de pessoal (2.3). */
export const SECAO_QUADRO_PESSOAL = 'quadro_pessoal_tic';
export const SECAO_QUADRO_UNIDADES = 'quadro_pessoal_unidades';

interface ParteDaFrase {
  campo: PeCampoRegistro;
  depois: string;
  ultimo: boolean;
  penultimo: boolean;
}

/** Os campos na ordem da frase, com o texto que vem depois do número. */
const PARTES: readonly { chave: string; depois: string }[] = [
  { chave: 'efetivos', depois: 'servidores efetivos' },
  { chave: 'comissionados', depois: 'comissionados' },
  { chave: 'terceirizados', depois: 'terceirizados' },
  { chave: 'temporarios', depois: 'temporários' }
];

/**
 * Quadro de pessoal de TIC (segunda rodada da SBGP, 2026-12-17, item 13): na tela, uma frase com os números no meio
 * ("A organização compreende, no momento deste planejamento, N servidores efetivos, N comissionados, N terceirizados e
 * N temporários."), gravada no formulário `quadro_pessoal_tic` pelas rotas de sempre. "Assim distribuídos" abre a
 * tabela opcional por unidade (`quadro_pessoal_unidades`, a tabela editável de sempre); ela já vem aberta quando tem
 * linhas. Campo que o modelo não traz fica fora da frase.
 */
@Component({
  selector: 'app-pe-quadro-pessoal',
  standalone: true,
  imports: [CommonModule, PeSecaoRegistrosComponent],
  templateUrl: './pe-quadro-pessoal.component.html',
  host: { class: 'block' }
})
export class PeQuadroPessoalComponent implements OnChanges, OnDestroy, AfterViewChecked {
  private readonly acessibilidade = inject(AcessibilidadeService);
  private readonly noNavegador = isPlatformBrowser(inject(PLATFORM_ID));

  @Input({ required: true }) fonte!: PeFonteRegistros;
  /** A seção da tabela por unidade está no passo (no nível do órgão). */
  @Input() comUnidades = false;
  @Input() situacaoUnidades: 'obrigatorio' | 'opcional' | null = null;
  @Input() avisoLeitura: string | null = null;
  @Input() semAvisoLeitura = false;
  @Input() recargaLigacoes = 0;
  @Input() avisarSalvo: ((texto: string) => void) | null = null;
  /** Gravou (a frase ou a tabela): o passo confere a situação de novo. */
  @Output() readonly mudou = new EventEmitter<string>();
  /** Há mudança não salva (pela chave da seção). */
  @Output() readonly alterado = new EventEmitter<{ secao: string; sujo: boolean }>();

  readonly secaoUnidades = SECAO_QUADRO_UNIDADES;

  dados: PeRegistrosDaSecao | null = null;
  estado: EstadoRegistro = { valores: {}, vinculos: {} };
  erros: Record<string, string> = {};
  erroGeral: string | null = null;
  carregando = false;
  erroCarga: string | null = null;
  salvando = false;
  sujo = false;
  unidadesAbertas = false;
  private unidadesConferidas = false;
  private retrato = '';
  private carga?: Subscription;
  private focoPendente: string | null = null;

  ngOnChanges(mudancas: SimpleChanges): void {
    if (mudancas['fonte']) this.carregar();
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

  get registro(): PeRegistro | null {
    return this.dados?.Registros?.[0] ?? null;
  }

  get podeEditar(): boolean {
    return !!this.dados?.PodeEditar;
  }

  /** Os campos da frase, na ordem dela (só os que o modelo traz); montados quando a seção chega. */
  partes: ParteDaFrase[] = [];

  private montarPartes(): void {
    const campos = this.dados?.Secao.Campos ?? [];
    const lista = PARTES.map(p => ({ campo: campos.find(c => c.Chave === p.chave) ?? null, depois: p.depois }))
      .filter((p): p is { campo: PeCampoRegistro; depois: string } => !!p.campo);
    this.partes = lista.map((p, i) => ({ ...p, ultimo: i === lista.length - 1, penultimo: i === lista.length - 2 }));
  }

  porChave(_: number, p: ParteDaFrase): string {
    return p.campo.Chave;
  }

  /** A frase em texto, para quem só lê ("A organização compreende ... 3 servidores efetivos, 2 comissionados ..."). */
  get fraseLeitura(): string {
    const r = this.registro;
    const partes = this.partes.map(p => {
      const texto = r ? textoDoValor(p.campo, r) : '';
      return `${texto || '-'} ${p.depois}`;
    });
    if (!partes.length) return '';
    const juntas = partes.length > 1 ? `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}` : partes[0];
    return `A organização compreende, no momento deste planejamento, ${juntas}.`;
  }

  get obrigatorio(): boolean {
    return this.partes.some(p => p.campo.Obrigatorio);
  }

  get listaErros(): { chave: string; texto: string }[] {
    return this.partes.filter(p => this.erros[p.campo.Chave]).map(p => ({ chave: p.campo.Chave, texto: `${p.campo.Rotulo}: ${this.erros[p.campo.Chave]}` }));
  }

  focar(chave: string): void {
    if (this.noNavegador) document.getElementById(`pe-quadro-${chave}`)?.focus();
  }

  idCampo(campo: PeCampoRegistro): string {
    return `pe-quadro-${campo.Chave}`;
  }

  valorDe(campo: PeCampoRegistro): string {
    const v = this.estado.valores[campo.Chave];
    return v === null || v === undefined ? '' : String(v);
  }

  carregar(): void {
    if (!this.fonte) return;
    this.carga?.unsubscribe();
    this.carregando = true;
    this.erroCarga = null;
    this.carga = this.fonte.listar(SECAO_QUADRO_PESSOAL).subscribe({
      next: dados => {
        this.carregando = false;
        this.dados = dados;
        this.recomecar();
      },
      error: erro => {
        this.carregando = false;
        const mensagem = mensagemErroPe(erro, 'Não foi possível carregar o quadro de pessoal.');
        if (mensagem !== null) this.erroCarga = mensagem;
      }
    });
  }

  private recomecar(): void {
    if (!this.dados) return;
    this.montarPartes();
    this.estado = estadoInicial(this.dados.Secao, this.registro);
    this.retrato = JSON.stringify(montarForm(this.dados.Secao, this.estado, this.registro));
    this.erros = {};
    this.erroGeral = null;
    this.marcarSujo(false);
  }

  mudar(campo: PeCampoRegistro, valor: string): void {
    this.estado.valores[campo.Chave] = valor;
    if (this.erros[campo.Chave]) {
      const erros = { ...this.erros };
      const erro = erroDoCampo(campo, valor);
      if (erro) erros[campo.Chave] = erro;
      else delete erros[campo.Chave];
      this.erros = erros;
    }
    if (this.dados) this.marcarSujo(JSON.stringify(montarForm(this.dados.Secao, this.estado, this.registro)) !== this.retrato);
  }

  /** Ao sair do campo, o número fica no formato de sempre ("1.200"). */
  arrumar(campo: PeCampoRegistro): void {
    const lido = lerNumero(this.estado.valores[campo.Chave]);
    if (!lido.invalido && lido.valor !== null) this.mudar(campo, formatarNumero(lido.valor));
  }

  salvar(): void {
    const dados = this.dados;
    if (!dados || this.salvando || !this.podeEditar) return;
    const erros: Record<string, string> = {};
    for (const p of this.partes) {
      const erro = erroDoCampo(p.campo, this.estado.valores[p.campo.Chave]);
      if (erro) erros[p.campo.Chave] = erro;
    }
    this.erros = erros;
    this.erroGeral = null;
    const primeiro = this.partes.find(p => erros[p.campo.Chave]);
    if (primeiro) {
      this.focoPendente = this.idCampo(primeiro.campo);
      return;
    }
    const form = montarForm(dados.Secao, this.estado, this.registro);
    const registro = this.registro;
    this.salvando = true;
    const pedido = registro ? this.fonte.atualizar(SECAO_QUADRO_PESSOAL, registro.Id, form) : this.fonte.criar(SECAO_QUADRO_PESSOAL, form);
    pedido.subscribe({
      next: salvo => {
        this.salvando = false;
        this.dados = { ...dados, Registros: [salvo] };
        this.recomecar();
        const texto = 'Quadro de pessoal salvo.';
        if (this.avisarSalvo) this.avisarSalvo(texto);
        else this.acessibilidade.anunciar(texto);
        this.mudou.emit(SECAO_QUADRO_PESSOAL);
      },
      error: erro => {
        this.salvando = false;
        const doServidor = errosDoServidor(dados.Secao, erro);
        if (Object.keys(doServidor).length) {
          this.erros = doServidor;
          const p = this.partes.find(x => doServidor[x.campo.Chave]);
          if (p) this.focoPendente = this.idCampo(p.campo);
          return;
        }
        const mensagem = mensagemErroPe(erro, 'Não foi possível salvar o quadro de pessoal. Tente de novo.');
        if (mensagem !== null) {
          this.erroGeral = mensagem;
          this.focoPendente = 'pe-quadro-erro';
        }
      }
    });
  }

  /** A tabela por unidade carregou: com linhas, já vem aberta (uma vez). */
  aoCarregarUnidades(registros: PeRegistro[]): void {
    if (this.unidadesConferidas) return;
    this.unidadesConferidas = true;
    if (registros.length > 0) this.unidadesAbertas = true;
  }

  private marcarSujo(sujo: boolean): void {
    if (sujo === this.sujo) return;
    this.sujo = sujo;
    this.alterado.emit({ secao: SECAO_QUADRO_PESSOAL, sujo });
  }
}
