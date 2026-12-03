import { HttpResponse } from '@angular/common/http';

/**
 * Downloads por blob do módulo com o nome que o servidor manda (relatório de tempos em PDF,
 * planilha e CSV). O mesmo desenho do `pe-download.ts` da Governança Estratégica, copiado
 * para o módulo não depender de outro módulo.
 */

/**
 * Nome do arquivo tirado do `Content-Disposition` (o CORS da API já o expõe).
 * Prefere o `filename*` (UTF-8, com acentos) e cai no `filename` simples.
 */
export function nomeDoContentDisposition(cabecalho: string | null): string | null {
  if (!cabecalho) return null;
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(cabecalho);
  if (utf8) {
    try { return decodeURIComponent(utf8[1].trim().replace(/^"|"$/g, '')); } catch { /* cabeçalho malformado */ }
  }
  const simples = /filename="?([^";]+)"?/i.exec(cabecalho);
  return simples ? simples[1].trim() : null;
}

/**
 * Salva a resposta como arquivo, com o nome do servidor (ou a reserva, se o cabeçalho não
 * veio). Só no navegador: chamar de um handler de clique.
 */
export function salvarResposta(resposta: HttpResponse<Blob>, reserva: string): string {
  const nome = nomeDoContentDisposition(resposta.headers.get('Content-Disposition')) ?? reserva;
  const url = URL.createObjectURL(resposta.body ?? new Blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = nome;
  link.click();
  // Revogar na hora corre com o início do download em alguns navegadores
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return nome;
}
