import { Injectable } from '@angular/core';
import { HttpClient, HttpContext, HttpHeaders, HttpParams, HttpResponse } from '@angular/common/http';
import { Observable } from 'rxjs';
import { SERVICE_API_URL } from '../../../api/consts';
import { AuthService } from '../../auth/services/auth';
import {
  DecDocumento,
  DecDocumentoForm,
  DecEnvioResultado,
  DecPaginaDocumentos,
  DecSituacaoModulo
} from '../../../api/decisoes/interface';

/** Limite de cada PDF (como os anexos do PGIA). */
export const TAMANHO_MAXIMO_PDF = 25 * 1024 * 1024;

/** As três confirmações do envio (uma vez por lote; sem as três o servidor recusa tudo). */
export interface DecConfirmacoesEnvio {
  ConfirmaSemChancelaSigilo: boolean;
  ConfirmaNaoSessaoReservada: boolean;
  ConfirmaSemValorSigiloso: boolean;
}

export interface DecFiltroDocumentos {
  situacoes: string[];
  busca: string;
  pagina: number;
  tamanho: number;
}

/**
 * Documentos do módulo (api/decisoes/documentos). O token vai no header, como nos outros
 * serviços; no multipart o header leva só o Authorization (definir Content-Type à mão
 * impede o navegador de montar o boundary).
 */
@Injectable({
  providedIn: 'root'
})
export class DecDocumentosService {
  private apiUrl = `${SERVICE_API_URL}/api/decisoes`;

  constructor(private http: HttpClient, private authService: AuthService) {}

  private headers(): HttpHeaders {
    return new HttpHeaders().set('Authorization', `Bearer ${this.authService.getToken()}`);
  }

  /** `contexto` com `semCarregamento()` na atualização do limite diário depois de um envio. */
  situacao(contexto?: HttpContext): Observable<DecSituacaoModulo> {
    return this.http.get<DecSituacaoModulo>(`${this.apiUrl}/situacao`, { headers: this.headers(), context: contexto });
  }

  /** `contexto` com `semCarregamento()` na atualização automática da lista. */
  listar(filtro: DecFiltroDocumentos, contexto?: HttpContext): Observable<DecPaginaDocumentos> {
    let params = new HttpParams().set('pagina', filtro.pagina).set('tamanho', filtro.tamanho);
    filtro.situacoes.forEach(s => params = params.append('situacao', s));
    if (filtro.busca.trim()) params = params.set('busca', filtro.busca.trim());
    return this.http.get<DecPaginaDocumentos>(`${this.apiUrl}/documentos`, { headers: this.headers(), params, context: contexto });
  }

  obter(id: number, contexto?: HttpContext): Observable<DecDocumento> {
    return this.http.get<DecDocumento>(`${this.apiUrl}/documentos/${id}`, { headers: this.headers(), context: contexto });
  }

  enviar(arquivos: File[], confirmacoes: DecConfirmacoesEnvio): Observable<DecEnvioResultado[]> {
    const corpo = new FormData();
    arquivos.forEach(a => corpo.append('arquivos', a, a.name));
    corpo.append('ConfirmaSemChancelaSigilo', String(confirmacoes.ConfirmaSemChancelaSigilo));
    corpo.append('ConfirmaNaoSessaoReservada', String(confirmacoes.ConfirmaNaoSessaoReservada));
    corpo.append('ConfirmaSemValorSigiloso', String(confirmacoes.ConfirmaSemValorSigiloso));
    return this.http.post<DecEnvioResultado[]>(`${this.apiUrl}/documentos`, corpo, { headers: this.headers() });
  }

  /** O PDF como blob autorizado (para o visualizador da conferência e o download). */
  pdf(id: number): Observable<HttpResponse<Blob>> {
    return this.http.get(`${this.apiUrl}/documentos/${id}/pdf`, {
      headers: this.headers(), responseType: 'blob', observe: 'response'
    });
  }

  salvar(id: number, form: DecDocumentoForm): Observable<DecDocumento> {
    return this.http.put<DecDocumento>(`${this.apiUrl}/documentos/${id}`, form, { headers: this.headers() });
  }

  publicar(id: number, form: DecDocumentoForm): Observable<DecDocumento> {
    return this.http.post<DecDocumento>(`${this.apiUrl}/documentos/${id}/publicar`, form, { headers: this.headers() });
  }

  despublicar(id: number): Observable<DecDocumento> {
    return this.http.post<DecDocumento>(`${this.apiUrl}/documentos/${id}/despublicar`, {}, { headers: this.headers() });
  }

  lerDeNovo(id: number): Observable<DecDocumento> {
    return this.http.post<DecDocumento>(`${this.apiUrl}/documentos/${id}/ler-de-novo`, {}, { headers: this.headers() });
  }

  liberarSigilo(id: number): Observable<DecDocumento> {
    return this.http.post<DecDocumento>(`${this.apiUrl}/documentos/${id}/liberar-sigilo`, {}, { headers: this.headers() });
  }

  excluir(id: number): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/documentos/${id}`, { headers: this.headers() });
  }
}

/** Confere extensão e tamanho antes do envio; devolve a mensagem do problema ou null. */
export function problemaDoPdf(arquivo: File): string | null {
  if (!arquivo.name.toLowerCase().endsWith('.pdf')) return 'Não é PDF. Envie só arquivos .pdf.';
  if (arquivo.size > TAMANHO_MAXIMO_PDF) return 'Passa de 25 MB, que é o limite de cada arquivo.';
  if (arquivo.size === 0) return 'O arquivo está vazio.';
  return null;
}
