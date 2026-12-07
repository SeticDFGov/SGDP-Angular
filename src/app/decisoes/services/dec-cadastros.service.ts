import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { SERVICE_API_URL } from '../../../api/consts';
import { AuthService } from '../../auth/services/auth';
import {
  DecImportacaoAcervo,
  DecImportacaoPdf,
  DecProcesso,
  DecProcessoDetalhe,
  DecProcessoForm,
  DecVocabulario,
  DecVocabularioForm,
  DecVocabularioItem,
  ListaVocabulario
} from '../../../api/decisoes/interface';

/**
 * Processos, vocabulário e a importação do índice antigo (api/decisoes). Multipart com o
 * header levando só o Authorization.
 */
@Injectable({
  providedIn: 'root'
})
export class DecCadastrosService {
  private apiUrl = `${SERVICE_API_URL}/api/decisoes`;

  constructor(private http: HttpClient, private authService: AuthService) {}

  private headers(): HttpHeaders {
    return new HttpHeaders().set('Authorization', `Bearer ${this.authService.getToken()}`);
  }

  // ── Vocabulário ───────────────────────────────────────────────────────────

  vocabulario(): Observable<DecVocabulario> {
    return this.http.get<DecVocabulario>(`${this.apiUrl}/vocabulario`, { headers: this.headers() });
  }

  criarTermo(lista: ListaVocabulario, form: DecVocabularioForm): Observable<DecVocabularioItem> {
    return this.http.post<DecVocabularioItem>(`${this.apiUrl}/vocabulario/${lista}`, form, { headers: this.headers() });
  }

  alterarTermo(lista: ListaVocabulario, id: number, form: DecVocabularioForm): Observable<DecVocabularioItem> {
    return this.http.put<DecVocabularioItem>(`${this.apiUrl}/vocabulario/${lista}/${id}`, form, { headers: this.headers() });
  }

  excluirTermo(lista: ListaVocabulario, id: number): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/vocabulario/${lista}/${id}`, { headers: this.headers() });
  }

  // ── Processos ─────────────────────────────────────────────────────────────

  processos(busca = ''): Observable<DecProcesso[]> {
    const params = busca.trim() ? new HttpParams().set('busca', busca.trim()) : undefined;
    return this.http.get<DecProcesso[]>(`${this.apiUrl}/processos`, { headers: this.headers(), params });
  }

  processo(id: number): Observable<DecProcessoDetalhe> {
    return this.http.get<DecProcessoDetalhe>(`${this.apiUrl}/processos/${id}`, { headers: this.headers() });
  }

  criarProcesso(form: DecProcessoForm): Observable<DecProcesso> {
    return this.http.post<DecProcesso>(`${this.apiUrl}/processos`, form, { headers: this.headers() });
  }

  alterarProcesso(id: number, form: DecProcessoForm): Observable<DecProcesso> {
    return this.http.put<DecProcesso>(`${this.apiUrl}/processos/${id}`, form, { headers: this.headers() });
  }

  excluirProcesso(id: number): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/processos/${id}`, { headers: this.headers() });
  }

  // ── Importação do índice antigo (só admin do SGDP) ────────────────────────

  importarAcervo(acervo: File, foraDoIndice: File | null, atualizarExistentes = false): Observable<DecImportacaoAcervo> {
    const corpo = new FormData();
    corpo.append('acervo', acervo, acervo.name);
    if (foraDoIndice) corpo.append('foraDoIndice', foraDoIndice, foraDoIndice.name);
    if (atualizarExistentes) corpo.append('atualizarExistentes', 'true');
    return this.http.post<DecImportacaoAcervo>(`${this.apiUrl}/importacao/acervo`, corpo, { headers: this.headers() });
  }

  importarPdf(arquivo: File): Observable<DecImportacaoPdf> {
    const corpo = new FormData();
    corpo.append('arquivo', arquivo, arquivo.name);
    return this.http.post<DecImportacaoPdf>(`${this.apiUrl}/importacao/pdf`, corpo, { headers: this.headers() });
  }

  pendentes(): Observable<string[]> {
    return this.http.get<string[]>(`${this.apiUrl}/importacao/pendentes`, { headers: this.headers() });
  }
}
