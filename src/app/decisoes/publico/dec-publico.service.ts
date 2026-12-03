import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { SERVICE_API_URL } from '../../../api/consts';
import { DecAcervoPublico } from '../../../api/decisoes/interface';

/**
 * Página pública das decisões e orientações de TIC. Como o painel público da Supervisão,
 * NÃO envia o header Authorization: o visitante é anônimo (se houver sessão aberta, o
 * authInterceptor acrescenta o token por conta própria, e o servidor ignora).
 */
@Injectable({
  providedIn: 'root'
})
export class DecPublicoService {
  private apiUrl = `${SERVICE_API_URL}/api/decisoes/publico`;

  constructor(private http: HttpClient) {}

  acervo(): Observable<DecAcervoPublico> {
    return this.http.get<DecAcervoPublico>(`${this.apiUrl}/acervo`);
  }

  /** Endereço do PDF público (só de documento publicado; despublicado responde 404). */
  enderecoPdf(id: number): string {
    return `${this.apiUrl}/documento/${id}/pdf`;
  }
}
