import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Params, Router, RouterModule } from '@angular/router';
import { CitaInDirective } from '../shared/cita-in.directive';
import { CtrProcessoService } from '../services/ctr-processo.service';
import { filtroDosParametros, parametrosDaLista } from '../shared/ctr-filtro-lista';
import { badgeSituacao } from '../shared/ctr-rotulos';
import { salvarResposta } from '../shared/ctr-download';
import { mensagemDoErro } from '../../pgia/shared/mensagem-erro';
import { NotificationService } from '../../core/services/notification.service';
import {
  CATEGORIAS_OBJETO,
  CRITICIDADES,
  CtrProcessoFiltro,
  CtrRelatorioTempos,
  CtrResumoTempo,
  CtrTempoProcesso,
  ORIGENS,
  SITUACOES
} from '../../../api/contratacoes/interface';

/** Os filtros da tela: os da lista de processos, mais a origem (aqui não há sub-aba que a escolha). */
type FiltroTempos = Pick<CtrProcessoFiltro, 'Filtro' | 'Situacao' | 'Categoria' | 'Criticidade' | 'Sigla' | 'Origem' | 'De' | 'Ate'>;

/** Parâmetro de URL da origem (os demais são os da lista, em `ctr-filtro-lista.ts`). */
const PARAMETRO_ORIGEM = 'origem';

/**
 * Relatório de tempos de tramitação dentro da SGDI (`/analises/painel/tempos`, sub-aba do
 * Painel): quanto tempo cada processo passou em cada trecho, o resumo de cada trecho e o
 * tempo total por categoria, com os filtros da lista no endereço, e os botões para baixar o
 * PDF (para juntar ao SEI) e a planilha. Os números vêm prontos do servidor, da mesma conta
 * dos tempos médios do painel.
 */
@Component({
  selector: 'app-ctr-tempos',
  standalone: true,
  imports: [CitaInDirective, CommonModule, FormsModule, RouterModule],
  templateUrl: './ctr-tempos.component.html'
})
export class CtrTemposComponent implements OnInit {
  relatorio: CtrRelatorioTempos | null = null;
  carregando = true;
  erroCarregar: string | null = null;
  baixando: 'pdf' | 'planilha' | null = null;

  filtro: FiltroTempos = CtrTemposComponent.filtroVazio();
  siglas: string[] = [];

  readonly situacoes = SITUACOES;
  readonly categorias = CATEGORIAS_OBJETO;
  readonly criticidades = CRITICIDADES;
  readonly origens = ORIGENS;
  readonly badgeSituacao = badgeSituacao;

  /** Contador de requisição: a resposta de um filtro já trocado é descartada. */
  private requisicao = 0;

  constructor(
    private processoService: CtrProcessoService,
    private notificationService: NotificationService,
    private route: ActivatedRoute,
    private router: Router
  ) {}

  private static filtroVazio(): FiltroTempos {
    return { Filtro: '', Situacao: '', Categoria: '', Criticidade: '', Sigla: '', Origem: '', De: '', Ate: '' };
  }

  ngOnInit(): void {
    // Os filtros vêm do endereço (voltar, recarregar ou mandar o link mostra o mesmo relatório)
    const params = this.route.snapshot.queryParamMap;
    this.filtro = { ...CtrTemposComponent.filtroVazio(), ...filtroDosParametros(params) } as FiltroTempos;
    this.filtro.Origem = params.get(PARAMETRO_ORIGEM) ?? '';
    this.carregar();
    this.processoService.listarSiglas().subscribe({ next: siglas => this.siglas = siglas, error: () => this.siglas = [] });
  }

  /** O filtro como vai ao servidor (só os preenchidos; a sigla em caixa alta). */
  private consulta(): CtrProcessoFiltro {
    const f = this.filtro;
    return {
      Filtro: f.Filtro?.trim() || null,
      Situacao: f.Situacao || null,
      Categoria: f.Categoria || null,
      Criticidade: f.Criticidade || null,
      Sigla: f.Sigla?.trim().toUpperCase() || null,
      Origem: f.Origem || null,
      De: f.De || null,
      Ate: f.Ate || null
    };
  }

  /** Aplica os filtros: grava no endereço e busca de novo. */
  aplicar(): void {
    const consulta = this.consulta();
    const params: Params = parametrosDaLista(consulta);
    if (consulta.Origem) params[PARAMETRO_ORIGEM] = consulta.Origem;
    this.router.navigate([], { relativeTo: this.route, queryParams: params, replaceUrl: true });
    this.carregar();
  }

  limparFiltros(): void {
    this.filtro = CtrTemposComponent.filtroVazio();
    this.aplicar();
  }

  get temFiltro(): boolean {
    const c = this.consulta();
    return Object.values(c).some(v => v !== null && v !== undefined && v !== '');
  }

  carregar(): void {
    const id = ++this.requisicao;
    this.carregando = true;
    this.erroCarregar = null;
    this.processoService.getRelatorioTempos(this.consulta()).subscribe({
      next: relatorio => {
        if (id !== this.requisicao) return;
        this.relatorio = relatorio;
        this.carregando = false;
      },
      error: erro => {
        if (id !== this.requisicao) return;
        this.carregando = false;
        this.erroCarregar = mensagemDoErro(erro, 'Não foi possível carregar o relatório de tempos. Tente de novo em instantes.');
      }
    });
  }

  /** Baixa o PDF ou a planilha com os filtros da tela (handler de clique: só no navegador). */
  baixar(formato: 'pdf' | 'planilha'): void {
    if (this.baixando) return;
    this.baixando = formato;
    const reserva = formato === 'pdf' ? 'tempos-tramitacao-sgdi.pdf' : 'tempos-tramitacao-sgdi.xlsx';
    this.processoService.baixarRelatorioTempos(formato, this.consulta()).subscribe({
      next: resposta => {
        this.baixando = null;
        const nome = salvarResposta(resposta, reserva);
        this.notificationService.success(`Arquivo ${nome} baixado.`);
      },
      error: erro => {
        this.baixando = null;
        this.notificationService.error(mensagemDoErro(erro, formato === 'pdf'
          ? 'Não foi possível gerar o PDF do relatório.'
          : 'Não foi possível gerar a planilha do relatório.'));
      }
    });
  }

  /** Dias de um trecho para a tabela: "-" sem valor. */
  dias(valor: number | null | undefined): string {
    return valor === null || valor === undefined ? '-' : String(valor);
  }

  /** Média e mediana com uma casa e vírgula ("12,5"); "-" sem amostra. */
  decimal(valor: number | null | undefined): string {
    return valor === null || valor === undefined ? '-' : valor.toFixed(1).replace('.', ',');
  }

  porId(_: number, t: CtrTempoProcesso): number {
    return t.Id;
  }

  porCodigo(_: number, r: CtrResumoTempo): string {
    return r.Codigo;
  }
}
