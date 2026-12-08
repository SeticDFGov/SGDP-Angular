/**
 * Módulo "Decisões, orientações e boas práticas de contratações de TIC" (api/decisoes).
 * Espelho PascalCase dos DTOs do servidor, pelo contrato `decisoes-tic/CONTRATO.md`.
 * Datas puras em "AAAA-MM-DD" (DateOnly); instantes em ISO 8601 com fuso.
 */

// ── Situações do documento ──────────────────────────────────────────────────

export const SituacoesDocumento = {
  Recebido: 'recebido',
  Lendo: 'lendo',
  AguardandoConferencia: 'aguardando_conferencia',
  RetidoSigilo: 'retido_sigilo',
  SemTexto: 'sem_texto',
  Falhou: 'falhou',
  Publicado: 'publicado',
  Despublicado: 'despublicado',
  /** Só da importação do índice antigo, até o PDF chegar. */
  AguardandoPdf: 'aguardando_pdf'
} as const;

export type SituacaoDocumento = typeof SituacoesDocumento[keyof typeof SituacoesDocumento];

// ── Vocabulário ─────────────────────────────────────────────────────────────

export type ListaVocabulario = 'tecnologias' | 'temas' | 'tipos' | 'desfechos' | 'emissores';

/** Categoria do desfecho: dá a cor na página pública (vermelho, verde, âmbar, cinza). */
export type CategoriaDesfecho = 'suspensao' | 'favoravel' | 'providencia' | 'neutro';

export const CATEGORIAS_DESFECHO: { valor: CategoriaDesfecho; rotulo: string }[] = [
  { valor: 'suspensao', rotulo: 'Suspensão (vermelho)' },
  { valor: 'favoravel', rotulo: 'Favorável ao certame (verde)' },
  { valor: 'providencia', rotulo: 'Pede providência (âmbar)' },
  { valor: 'neutro', rotulo: 'Neutro (cinza)' }
];

export interface DecVocabularioItem {
  Id: number;
  Nome: string;
  Descricao: string | null;
  Ordem: number;
  Ativo: boolean;
  EmUso: boolean;
  /** Só desfechos. */
  Categoria: CategoriaDesfecho | null;
  /** Só desfechos. */
  ContaComoSuspensao: boolean | null;
}

export interface DecVocabulario {
  Tecnologias: DecVocabularioItem[];
  Temas: DecVocabularioItem[];
  Tipos: DecVocabularioItem[];
  Desfechos: DecVocabularioItem[];
  Emissores: DecVocabularioItem[];
}

export interface DecVocabularioForm {
  Nome: string;
  Descricao: string | null;
  Ordem: number | null;
  Ativo: boolean | null;
  Categoria: string | null;
  ContaComoSuspensao: boolean | null;
}

export interface DecSituacaoModulo {
  IaConfigurada: boolean;
  Modelo: string | null;
  PaginaPublicaAtualizadaEm: string | null;
  /** Limite diário de PDFs enviados por pessoa (do usuário logado; o dia é o de Brasília). */
  LimiteDiario: number;
  EnviosHoje: number;
  EnviosRestantesHoje: number;
}

// ── Documentos ──────────────────────────────────────────────────────────────

export type ResultadoEnvio = 'aceito' | 'duplicado' | 'recusado';

export interface DecEnvioResultado {
  NomeArquivo: string;
  Resultado: ResultadoEnvio;
  Mensagem: string | null;
  DocumentoId: number | null;
  DocumentoExistenteId: number | null;
}

export interface DecDocumentoResumo {
  Id: number;
  NomeArquivo: string;
  Situacao: SituacaoDocumento;
  Mensagem: string | null;
  ProcessoId: number | null;
  ProcessoNumero: string | null;
  OrgaoSigla: string | null;
  Tipo: string | null;
  Numero: string | null;
  Data: string | null;
  EnviadoPor: string;
  EnviadoEm: string;
  AtualizadoEm: string;
}

export interface DecPaginaDocumentos {
  Itens: DecDocumentoResumo[];
  Total: number;
  Contagens: Record<string, number>;
}

/** O que a IA devolveu, já validado no servidor; tudo opcional. */
export interface DecSugestaoIa {
  Processo: string | null;
  Emissor: string | null;
  OrgaoSigla: string | null;
  OrgaoNome: string | null;
  Licitacao: string | null;
  Modalidade: string | null;
  Objeto: string | null;
  ValorEstimado: number | null;
  Relator: string | null;
  SituacaoSugerida: string | null;
  EmissorId: number | null;
  TecnologiaIds: number[];
  TemaIds: number[];
  TipoId: number | null;
  Numero: string | null;
  Data: string | null;
  Sessao: string | null;
  Unidade: string | null;
  DesfechoIds: number[];
  Resumo: string | null;
  Pontos: string[];
  IndiciosSigilo: string[];
  /** Resumo detalhado (ausente nas leituras antigas). */
  Detalhe?: DecDetalhe | null;
}

export interface DecDocumento extends DecDocumentoResumo {
  TamanhoBytes: number;
  Sha256: string;
  TipoId: number | null;
  Sessao: string | null;
  Unidade: string | null;
  DesfechoIds: number[];
  Resumo: string | null;
  Pontos: string[];
  /** Resumo detalhado da página pública (ausente na resposta antiga). */
  Detalhe?: DecDetalhe | null;
  Sugestao: DecSugestaoIa | null;
  TermosForaDoVocabulario: string[];
  LeituraParcial: boolean;
  ModeloIa: string | null;
  LidoEm: string | null;
  /** O trecho que disparou a barreira de sigilo (retido_sigilo). */
  TrechoSigilo: string | null;
  SigiloLiberadoPor: string | null;
  SigiloLiberadoEm: string | null;
  /** Processo existente cujo número bate com o achado no texto. */
  ProcessoSugeridoId: number | null;
  PublicadoPor: string | null;
  PublicadoEm: string | null;
  /** Veio da importação do índice antigo: publicar não exige tipo nem data (a Resolução 433 não tem data). */
  Importado?: boolean;
}

/** Recomendações e lições das decisões publicadas, sem as repetidas (dicionário feito pela IA no servidor). */
export interface DecRecomendacoesPublicas {
  Itens: DecRecomendacaoPublica[];
  /** Textos publicados que a IA ainda não tratou. */
  Pendentes: number;
}

export interface DecRecomendacaoPublica {
  Texto: string;
  Tema: string | null;
  /** Ids das decisões de onde ela vem. */
  Decisoes: number[];
}

/** Resumo detalhado de uma decisão: as seis seções da página pública. */
export interface DecDetalhe {
  Contexto: string | null;
  /** O que a unidade técnica apontou (nulo quando não há). */
  AnaliseTecnica: string | null;
  RelatorioVoto: string | null;
  DecisaoFinal: string | null;
  /** Até 8. */
  Determinacoes: string[];
  /** Até 4. */
  Licoes: string[];
}

export interface DecAjusteProcesso {
  Situacao: string | null;
  TecnologiaIds: number[] | null;
  TemaIds: number[] | null;
}

export interface DecDocumentoForm {
  /** Processo existente, ou `NovoProcesso` (exatamente um dos dois para publicar; rascunho aceita nenhum). */
  ProcessoId: number | null;
  NovoProcesso: DecProcessoForm | null;
  TipoId: number | null;
  Numero: string | null;
  Data: string | null;
  Sessao: string | null;
  Unidade: string | null;
  DesfechoIds: number[];
  Resumo: string | null;
  Pontos: string[];
  /** Resumo detalhado da página pública (nulo = não mexe; tudo vazio tira). */
  Detalhe: DecDetalhe | null;
  /** Ajustes no processo ligado feitos na conferência (nulo = não mexe). */
  Processo: DecAjusteProcesso | null;
  /** Obrigatório true para publicar quando a IA apontou indício de sigilo. */
  ConferiIndiciosSigilo: boolean;
}

// ── Processos ───────────────────────────────────────────────────────────────

export interface DecProcessoForm {
  Numero: string;
  EmissorId: number | null;
  OrgaoSigla: string;
  OrgaoNome: string | null;
  Licitacao: string | null;
  Modalidade: string | null;
  Objeto: string;
  ValorEstimado: number | null;
  Relator: string | null;
  Situacao: string | null;
  TecnologiaIds: number[];
  TemaIds: number[];
}

export interface DecProcesso extends DecProcessoForm {
  Id: number;
  Emissor: string;
  Tecnologias: string[];
  Temas: string[];
  TotalDocumentos: number;
  DocumentosPublicados: number;
  UltimaData: string | null;
  CriadoEm: string;
  AlteradoEm: string;
}

export interface DecProcessoDetalhe {
  Processo: DecProcesso;
  Documentos: DecDocumentoResumo[];
}

// ── Importação do índice antigo (só admin) ─────────────────────────────────

export interface DecImportacaoAcervo {
  ProcessosCriados: number;
  ProcessosExistentes: number;
  DocumentosCriados: number;
  DocumentosExistentes: number;
  /** Documentos existentes que receberam o resumo, o detalhe e a data do arquivo (com "atualizar"). */
  DocumentosAtualizados?: number;
  Avisos: string[];
  ArquivosEsperados: string[];
}

export interface DecImportacaoPdf {
  NomeArquivo: string;
  Resultado: 'publicado' | 'ja_tinha' | 'nao_esperado';
  Mensagem: string | null;
}

// ── Página pública (anônima) ────────────────────────────────────────────────

export interface DecTermoPublico {
  Nome: string;
  Descricao: string | null;
}

export interface DecDesfechoPublico {
  Nome: string;
  Categoria: CategoriaDesfecho;
  ContaComoSuspensao: boolean;
  /**
   * Falso no desfecho desativado que algum documento publicado ainda usa (vem no fim da lista):
   * vale para a cor e para a contagem de suspensão, mas não é oferecido como opção.
   */
  Ativo?: boolean;
}

/**
 * Uma decisão na página pública (pedido de 2026-12-07): só os documentos de decisão, sem o número
 * do processo, sem o valor estimado e sem o PDF. O servidor troca número de processo e valor em
 * reais escritos nos textos.
 */
export interface DecDecisaoPublica {
  Id: number;
  Orgao: string;
  OrgaoNome: string | null;
  Emissor: string;
  Objeto: string;
  Tipo: string | null;
  /** O número da decisão ("Decisão nº 3398/2026"). */
  Decisao: string | null;
  Data: string | null;
  Resumo: string | null;
  Tecnologias: string[];
  Temas: string[];
  Detalhe: DecDetalhe | null;
}

export interface DecAcervoPublico {
  /** Data do documento publicado mais recente. */
  Atualizado: string | null;
  Vocabulario: {
    Tecnologias: DecTermoPublico[];
    Temas: DecTermoPublico[];
    Tipos: string[];
    Emissores: string[];
    Desfechos: DecDesfechoPublico[];
  };
  /** Da mais recente para a mais antiga (sem data no fim). */
  Decisoes: DecDecisaoPublica[];
}
