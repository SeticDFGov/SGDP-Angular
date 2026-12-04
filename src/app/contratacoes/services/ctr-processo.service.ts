import { Injectable } from '@angular/core';
import { HttpClient, HttpContext, HttpHeaders, HttpParams, HttpResponse } from '@angular/common/http';
import { Params } from '@angular/router';
import { Observable } from 'rxjs';
import { SERVICE_API_URL } from '../../../api/consts';
import { AuthService } from '../../auth/services/auth';
import {
  CtrAnteriorRegimeForm,
  CtrCheckpointForm,
  CtrManifestacao,
  CtrPagedResponse,
  CtrPainel,
  CtrProcesso,
  CtrProcessoFiltro,
  CtrProcessoForm,
  CtrRelatorioTempos
} from '../../../api/contratacoes/interface';

/**
 * Processos de análise de contratações (`api/contratacoes/processo`) e o painel
 * agregado da área. Padrão do `EtapaService`: header Authorization montado do
 * `AuthService.getToken()` e métodos devolvendo Observable.
 */
@Injectable({
  providedIn: 'root'
})
export class CtrProcessoService {
  private apiUrl = `${SERVICE_API_URL}/api/contratacoes`;

  /**
   * A última lista de processos aberta (a seção: supervisão contínua ou comunicações do
   * TCDF) e os parâmetros de URL dos filtros aplicados nela (a lista grava ao aplicar). O
   * "Voltar para a lista" da página do processo usa, para não perder a busca, quando o
   * processo é dessa lista. Só na memória: recarregar a página começa do zero.
   */
  ultimaLista: { secao: string; params: Params } | null = null;

  constructor(private http: HttpClient, private authService: AuthService) {}

  private getHeaders(): HttpHeaders {
    const token = this.authService.getToken();
    return new HttpHeaders().set('Authorization', `Bearer ${token}`);
  }

  /** Só os filtros preenchidos entram na query (o backend saneia o resto). */
  private montarParams(filtro: CtrProcessoFiltro): HttpParams {
    let params = new HttpParams();
    const acrescentar = (chave: string, valor: unknown) => {
      if (valor === null || valor === undefined || valor === '') return;
      params = params.set(chave, String(valor));
    };
    acrescentar('Page', filtro.Page);
    acrescentar('PageSize', filtro.PageSize);
    acrescentar('Filtro', filtro.Filtro);
    acrescentar('Categoria', filtro.Categoria);
    acrescentar('Situacao', filtro.Situacao);
    acrescentar('Sigla', filtro.Sigla);
    acrescentar('Restituidos', filtro.Restituidos);
    acrescentar('De', filtro.De);
    acrescentar('Ate', filtro.Ate);
    // Concluídos (contrato assinado) só quando pedidos: a lista e o CSV os escondem por padrão
    acrescentar('IncluirConcluidos', filtro.IncluirConcluidos ? true : null);
    acrescentar('EtapaPlanejamento', filtro.EtapaPlanejamento);
    acrescentar('Criticidade', filtro.Criticidade);
    acrescentar('Origem', filtro.Origem);
    acrescentar('TipoContratacao', filtro.TipoContratacao);
    // Maior nível dos riscos da contratação: valor fora do domínio devolve lista vazia.
    acrescentar('NivelRiscoDeclarado', filtro.NivelRiscoDeclarado);
    acrescentar('OrderBy', filtro.OrderBy);
    return params;
  }

  /** `contexto`: a conferência do número enquanto a pessoa digita vai em segundo plano (sem o indicador de carregamento). */
  listar(filtro: CtrProcessoFiltro = {}, contexto?: HttpContext): Observable<CtrPagedResponse<CtrProcesso>> {
    return this.http.get<CtrPagedResponse<CtrProcesso>>(`${this.apiUrl}/processo`, {
      headers: this.getHeaders(),
      params: this.montarParams(filtro),
      context: contexto
    });
  }

  /** Siglas já usadas nos processos ativos; alimenta o autocompletar. */
  listarSiglas(): Observable<string[]> {
    return this.http.get<string[]>(`${this.apiUrl}/processo/siglas`, { headers: this.getHeaders() });
  }

  /**
   * CSV da listagem filtrada (UTF-8 com BOM, `;`), sem paginação. O download é
   * disparado no componente, em handler de clique.
   */
  exportarCsv(filtro: CtrProcessoFiltro = {}): Observable<Blob> {
    const { Page, PageSize, ...semPaginacao } = filtro;
    return this.http.get(`${this.apiUrl}/processo/exportar`, {
      headers: this.getHeaders(),
      params: this.montarParams(semPaginacao),
      responseType: 'blob'
    });
  }

  getProcesso(id: number): Observable<CtrProcesso> {
    return this.http.get<CtrProcesso>(`${this.apiUrl}/processo/${id}`, { headers: this.getHeaders() });
  }

  criar(form: CtrProcessoForm): Observable<CtrProcesso> {
    return this.http.post<CtrProcesso>(`${this.apiUrl}/processo`, form, { headers: this.getHeaders() });
  }

  atualizar(id: number, form: CtrProcessoForm): Observable<CtrProcesso> {
    return this.http.put<CtrProcesso>(`${this.apiUrl}/processo/${id}`, form, { headers: this.getHeaders() });
  }

  /** Exclusão lógica: some das listas, a linha continua auditável. */
  excluir(id: number): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/processo/${id}`, { headers: this.getHeaders() });
  }

  /** Registro rápido de chegada/retorno numa etapa (ou limpeza da data). */
  registrarCheckpoint(id: number, form: CtrCheckpointForm): Observable<CtrProcesso> {
    return this.http.put<CtrProcesso>(`${this.apiUrl}/processo/${id}/checkpoint`, form,
      { headers: this.getHeaders() });
  }

  /**
   * Marca o processo como registro histórico (contratação anterior ao regime) ou o
   * devolve à supervisão contínua. Devolve o processo atualizado.
   */
  definirAnteriorAoRegime(id: number, form: CtrAnteriorRegimeForm): Observable<CtrProcesso> {
    return this.http.put<CtrProcesso>(`${this.apiUrl}/processo/${id}/anterior-ao-regime`, form,
      { headers: this.getHeaders() });
  }

  /** Manifestações ao TCDF do processo, mais recente primeiro. */
  listarManifestacoes(id: number): Observable<CtrManifestacao[]> {
    return this.http.get<CtrManifestacao[]>(`${this.apiUrl}/processo/${id}/manifestacoes`,
      { headers: this.getHeaders() });
  }

  // ── Painel ────────────────────────────────────────────────────────────────

  getPainel(diasSemMovimento: number = 15): Observable<CtrPainel> {
    return this.http.get<CtrPainel>(`${this.apiUrl}/painel`, {
      headers: this.getHeaders(),
      params: new HttpParams().set('diasSemMovimento', String(diasSemMovimento))
    });
  }

  /**
   * Relatório de tempos de tramitação dentro da SGDI, com os filtros da lista (sem paginação:
   * o servidor traz os de contrato assinado e, sem origem, deixa os históricos de fora).
   */
  getRelatorioTempos(filtro: CtrProcessoFiltro = {}): Observable<CtrRelatorioTempos> {
    return this.http.get<CtrRelatorioTempos>(`${this.apiUrl}/painel/tempos`, {
      headers: this.getHeaders(),
      params: this.montarParams(filtro)
    });
  }

  /**
   * O mesmo relatório em arquivo (`pdf`, `planilha` ou `csv`), com a resposta inteira: o nome
   * sai do `Content-Disposition`. O download é disparado no componente, em handler de clique.
   */
  baixarRelatorioTempos(formato: 'pdf' | 'planilha' | 'csv', filtro: CtrProcessoFiltro = {}): Observable<HttpResponse<Blob>> {
    return this.http.get(`${this.apiUrl}/painel/tempos/${formato}`, {
      headers: this.getHeaders(),
      params: this.montarParams(filtro),
      responseType: 'blob',
      observe: 'response'
    });
  }
}
