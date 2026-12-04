/**
 * F3 · Níveis no modo livre (funções puras): o modo dos níveis, a situação sem
 * ajuste de um item no modo livre (a tela dos ajustes do órgão) e o nível
 * alcançado em palavras. Sem
 * Angular e sem classe nova do Tailwind.
 *
 * No modo livre, o nível base é o nível padrão (o primeiro ativo, pela ordem; o
 * Básico no modelo inicial): todo órgão começa por ele, os outros passos do Guia
 * aparecem como opcionais e o nível sai do que o PDTIC tem. No modo definido (e
 * sem o campo, na resposta anterior da API), vale o nível de cada órgão, como antes.
 */
import { PeModoNiveis, PeNivel, PeNivelAlcancado, PeSituacao } from '../../../api/planejamento/interface';

/** O modo de uma resposta que o traz (modelo, passo a passo, resumo); sem ele, o definido. */
export function modoDosNiveis(fonte: { ModoNiveis?: PeModoNiveis | null } | null | undefined): PeModoNiveis {
  return fonte?.ModoNiveis === 'livre' ? 'livre' : 'definido';
}

/** Um valor de modo (do servidor ou da tela) válido; qualquer outro vale o definido. */
export function modoValido(valor: string | null | undefined): PeModoNiveis {
  return valor === 'livre' ? 'livre' : 'definido';
}

const porOrdem = (a: PeNivel, b: PeNivel) => a.Ordem - b.Ordem || a.Id - b.Id;

/** Os níveis ativos, na ordem (o primeiro é o nível base). */
export function niveisAtivos(niveis: readonly PeNivel[] | null | undefined): PeNivel[] {
  return [...(niveis ?? [])].filter(n => n.Ativo).sort(porOrdem);
}

/** O nível base (o padrão): o primeiro ativo, pela ordem. */
export function nivelBase(niveis: readonly PeNivel[] | null | undefined): PeNivel | null {
  return niveisAtivos(niveis)[0] ?? null;
}

type ComNiveis = { Niveis: Record<string, PeSituacao> | null };

function naSituacao(item: ComNiveis, nivelId: number): PeSituacao {
  return item.Niveis?.[String(nivelId)] ?? 'desligado';
}

/**
 * C2: a situação de um passo no modo livre, sem ajuste do órgão: a do nível base,
 * quando o passo está ligado nele; senão opcional, quando está ligado em algum
 * nível ativo; senão desligado.
 */
export function situacaoLivreDoPasso(passo: ComNiveis, niveis: readonly PeNivel[]): PeSituacao {
  const ativos = niveisAtivos(niveis);
  const base = ativos[0];
  if (!base) return 'desligado';
  const noBase = naSituacao(passo, base.Id);
  if (noBase !== 'desligado') return noBase;
  return ativos.some(n => naSituacao(passo, n.Id) !== 'desligado') ? 'opcional' : 'desligado';
}

/**
 * Campo a campo (2026-12-03): a situação de uma seção ou de um campo no modo livre,
 * sem ajuste do órgão (a regra do servidor). O passo mostra as seções e os campos de
 * todos os níveis ativos em que está ligado: desligado quando o item está desligado em
 * todos eles; obrigatório quando o é no nível mínimo do passo (o base, quando o passo
 * está nele; senão o primeiro em que está); opcional no resto.
 */
export function situacaoLivreDoItem(passo: ComNiveis, item: ComNiveis, niveis: readonly PeNivel[]): PeSituacao {
  const ativos = niveisAtivos(niveis);
  const base = ativos[0];
  if (!base) return 'desligado';
  const ligadoEm = ativos.filter(n => naSituacao(passo, n.Id) !== 'desligado');
  const lista = ligadoEm.length ? ligadoEm : [base];
  const minimo = lista.some(n => n.Id === base.Id) ? base : lista[0];
  if (lista.every(n => naSituacao(item, n.Id) === 'desligado')) return 'desligado';
  return naSituacao(item, minimo.Id) === 'obrigatorio' ? 'obrigatorio' : 'opcional';
}

// ── O nível alcançado (C5 e C6) ──────────────────────────────────────────────

/**
 * Por que o nível não é calculado, no PDTIC registrado fora do sistema: o mesmo texto do
 * servidor. A situação dos passos o manda no `Nivel`; o resumo do órgão não, e a página do
 * órgão usa este quando o PDTIC dela foi registrado fora do sistema.
 */
export const MOTIVO_NIVEL_NAO_CALCULADO = 'O PDTIC foi aprovado fora do sistema: o nível não é calculado.';

/**
 * O nível alcançado numa linha curta, para o alto do passo a passo e o bloco "Seu
 * acesso": "Básico", "nenhum ainda" ou "não calculado" (PDTIC aprovado fora do
 * sistema). Null sem a informação (a API anterior, ou o PDTIC sem situação ainda).
 */
export function nomeDoNivelAlcancado(n: PeNivelAlcancado | null | undefined): string | null {
  if (!n) return null;
  if (n.AlcancadoNome?.trim()) return n.AlcancadoNome.trim();
  if (n.Motivo?.trim()) return 'não calculado';
  return 'nenhum ainda';
}

/**
 * A frase do quadro "Nível do PDTIC": "Nível alcançado: Intermediário" ou, sem nível
 * alcançado, "O PDTIC ainda não completa o nível Básico" (o próximo, que é o primeiro).
 */
export function fraseDoNivelAlcancado(n: PeNivelAlcancado, nomeBase: string | null): string {
  if (n.AlcancadoNome?.trim()) return `Nível alcançado: ${n.AlcancadoNome.trim()}`;
  const primeiro = n.ProximoNome?.trim() || nomeBase?.trim();
  return primeiro ? `O PDTIC ainda não completa o nível ${primeiro}` : 'O PDTIC ainda não alcançou nenhum nível';
}

/** "Para chegar ao nível Intermediário, faltam 17 passos" (ou "falta 1 passo"); vazio sem próximo nível. */
export function fraseDoQueFalta(n: PeNivelAlcancado): string {
  const proximo = n.ProximoNome?.trim();
  const faltam = n.Faltam?.length ?? 0;
  if (!proximo || !faltam) return '';
  return `Para chegar ao nível ${proximo}, ${faltam === 1 ? 'falta 1 passo' : `faltam ${faltam} passos`}`;
}
