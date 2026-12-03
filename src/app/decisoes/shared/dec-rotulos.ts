import { HttpErrorResponse } from '@angular/common/http';
import { SituacoesDocumento } from '../../../api/decisoes/interface';

/** Rótulo e cor (classes literais, para o Tailwind encontrar) de cada situação do documento. */
const SITUACOES: Record<string, { rotulo: string; selo: string }> = {
  [SituacoesDocumento.Recebido]: { rotulo: 'Na fila de leitura', selo: 'bg-gray-100 text-gray-700 border-gray-300' },
  [SituacoesDocumento.Lendo]: { rotulo: 'Lendo', selo: 'bg-blue-50 text-blue-800 border-blue-200' },
  [SituacoesDocumento.AguardandoConferencia]: { rotulo: 'Aguardando conferência', selo: 'bg-amber-50 text-amber-800 border-amber-200' },
  [SituacoesDocumento.RetidoSigilo]: { rotulo: 'Retido: possível sigilo', selo: 'bg-red-50 text-red-800 border-red-200' },
  [SituacoesDocumento.SemTexto]: { rotulo: 'Sem texto', selo: 'bg-amber-50 text-amber-800 border-amber-200' },
  [SituacoesDocumento.Falhou]: { rotulo: 'A leitura falhou', selo: 'bg-red-50 text-red-800 border-red-200' },
  [SituacoesDocumento.Publicado]: { rotulo: 'Publicado', selo: 'bg-green-50 text-green-800 border-green-200' },
  [SituacoesDocumento.Despublicado]: { rotulo: 'Despublicado', selo: 'bg-gray-100 text-gray-700 border-gray-300' },
  [SituacoesDocumento.AguardandoPdf]: { rotulo: 'Aguardando o PDF', selo: 'bg-purple-50 text-purple-800 border-purple-200' }
};

export function rotuloSituacao(situacao: string): string {
  return SITUACOES[situacao]?.rotulo ?? situacao;
}

export function seloSituacao(situacao: string): string {
  return SITUACOES[situacao]?.selo ?? 'bg-gray-100 text-gray-700 border-gray-300';
}

/** Situações em que o servidor ainda trabalha no documento (a tela se atualiza sozinha). */
export const SITUACOES_NA_FILA: string[] = [SituacoesDocumento.Recebido, SituacoesDocumento.Lendo];

/** O que pede ação de alguém da SGDI (filtro padrão da lista). */
export const SITUACOES_PEDEM_ACAO: string[] = [
  SituacoesDocumento.AguardandoConferencia,
  SituacoesDocumento.RetidoSigilo,
  SituacoesDocumento.SemTexto,
  SituacoesDocumento.Falhou
];

/** Situações em que o formulário da conferência pode ser salvo (as demais respondem 409). */
export const SITUACOES_EDITAVEIS: string[] = [
  SituacoesDocumento.AguardandoConferencia,
  SituacoesDocumento.SemTexto,
  SituacoesDocumento.Falhou,
  SituacoesDocumento.Publicado,
  SituacoesDocumento.Despublicado
];

/** A mensagem do servidor (400 `{ Code, Message }`) ou o texto padrão da tela. */
export function mensagemDoErro(erro: unknown, padrao: string): string {
  const corpo = (erro as HttpErrorResponse | null)?.error;
  if (corpo && typeof corpo === 'object' && typeof corpo.Message === 'string' && corpo.Message.trim()) return corpo.Message;
  return padrao;
}

/** "dd/mm/aaaa" de uma data pura (sem passar pelo fuso). */
export function dataBr(iso: string | null | undefined): string {
  return iso ? iso.slice(0, 10).split('-').reverse().join('/') : '-';
}

/** Teto do valor estimado: a coluna do servidor é numeric(18,2), até 9.999.999.999.999.999,99. */
export const VALOR_MAXIMO_TEXTO = '9.999.999.999.999.999,99';
const VALOR_MAXIMO = 1e16;

/**
 * Valor em reais do jeito que se escreve no Brasil: o ponto separa o milhar e a vírgula, os centavos
 * ("150.000" = 150000; "R$ 1.250.000,50" = 1250000,5; "1250000" = 1250000). Ponto seguido de um ou dois
 * algarismos no fim, fora do desenho do milhar ("1250.5"), vale como decimal. Vazio vira nulo; o que
 * não dá para ler (negativo, letras, vírgula fora do lugar) vira NaN, que `problemaDoValor` aponta.
 */
export function lerReais(texto: string | null | undefined): number | null {
  const limpo = (texto ?? '').replace(/R\$/gi, '').replace(/\s/g, '');
  if (!limpo) return null;
  let inteiro: string;
  let centavos = '0';
  const brasil = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/.exec(limpo);
  const pontoDecimal = brasil ? null : /^(\d+)\.(\d{1,2})$/.exec(limpo);
  if (brasil) {
    inteiro = brasil[1].replace(/\./g, '');
    centavos = brasil[2] ?? '0';
  } else if (pontoDecimal) {
    inteiro = pontoDecimal[1];
    centavos = pontoDecimal[2];
  } else {
    return NaN;
  }
  return Math.round(Number(`${inteiro}.${centavos}`) * 100) / 100;
}

/** O problema do valor estimado lido por `lerReais` (nulo quando está certo ou vazio). */
export function problemaDoValor(valor: number | null | undefined): string | null {
  if (valor == null) return null;
  if (!Number.isFinite(valor) || valor < 0) return 'Valor inválido. Escreva só o número, como 1.250.000,50.';
  if (valor >= VALOR_MAXIMO) return `O valor estimado vai até R$ ${VALOR_MAXIMO_TEXTO}.`;
  return null;
}

export function formatarReais(valor: number | null | undefined): string {
  return valor == null || !Number.isFinite(valor) ? '' : valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function tamanhoLegivel(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

/** Nome do arquivo no `Content-Disposition` (prefere o `filename*` em UTF-8). */
export function nomeDoContentDisposition(cabecalho: string | null): string | null {
  if (!cabecalho) return null;
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(cabecalho);
  if (utf8) {
    try { return decodeURIComponent(utf8[1].trim()); } catch { /* cabeçalho malformado */ }
  }
  const simples = /filename="?([^";]+)"?/i.exec(cabecalho);
  return simples ? simples[1].trim() : null;
}

/** Baixa um blob com o nome dado (só no navegador, dentro de um handler de clique). */
export function baixarBlob(blob: Blob, nome: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = nome;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
