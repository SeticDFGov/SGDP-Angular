import { Component, DestroyRef, HostListener, OnInit, PLATFORM_ID, inject } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NavigationEnd, Router, RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs/operators';
import { PeOrgaoNivel, PePdtic } from '../../../api/planejamento/interface';
import { CitaPlanejamentoDirective } from '../shared/cita-planejamento.directive';
import { PeConfirmacaoComponent } from '../shared/pe-confirmacao.component';
import { PeConfirmacaoService } from '../shared/pe-confirmacao.service';
import {
  ValidacaoDoPasso, classeEstadoPasso, corIconeEstadoPasso, corValidacaoDoPasso, iconeEstadoPasso, iconeValidacaoDoPasso,
  minusculaInicial, rotuloSituacaoPdtic, textoDoStatus, textoValidacaoDoPasso
} from '../shared/pe-pdtic-rotulos';
import { nomeDoNivelAlcancado } from '../shared/pe-niveis-rotulos';
import { AvisoVersaoPe, EstadoTrilhaPe, PeTrilhaEstadoService, valorVisaoOrgao } from './pe-trilha-estado.service';
import { EstadoPassoPe, StatusPassoPe } from './pe-trilha-status.service';
import {
  BASE_PE, BlocoTrilhaPe, PERFIS_CENTRAIS_PE, PREFIXO_PASSO_ORGAO, PassoNumeradoPe, ROTULOS_PERFIL_TRILHA_PE,
  blocosDaTrilha, passoDaUrl, rotaPaginaOrgao, rotuloGuia
} from './pe-trilhas';

interface OpcaoVisao {
  valor: string;
  rotulo: string;
}

/**
 * A tela aberta no outlet. As que guardam mudanças antes de gravar têm a guarda de
 * saída (`ComMudancasPendentes`, nas rotas) e dizem se recarregar a página perderia
 * alguma coisa (F1, D07).
 */
interface TelaComMudancas {
  podeSair?(): boolean;
  perdeAoRecarregar?(): boolean;
}

/**
 * Moldura de todas as telas da Governança Estratégica. Desde 2026-12-03 (Anexo I
 * das considerações da SBGP), a trilha numerada do papel é uma árvore vertical à
 * esquerda, como o painel de navegação do Word: no passo a passo do órgão, os dois
 * blocos ("Preparação, diagnóstico e planejamento", etapas 1 a 3, e
 * "Acompanhamento", 4 a 7); nas trilhas centrais, só as etapas. Blocos e etapas
 * abrem e fecham (`aria-expanded`), os passos vêm numerados ("1.1 Definir o escopo
 * e as nomenclaturas"), o passo atual com `aria-current` e a situação de cada passo
 * em ícone, com o texto para o leitor de tela e na dica. A etapa do passo atual
 * fica aberta. Em tela estreita (abaixo de `lg`), a árvore vira um menu que abre e
 * fecha por um botão e fecha sozinho ao escolher. A tela fica à direita, com a
 * caixa do passo (as telas, a base legal, o guia e a orientação, que abre e fecha)
 * e, no fim, "Passo anterior"/"Próximo passo".
 *
 * É a rota-mãe do módulo: trocar de passo não recria a trilha. O `citaPlanejamento`
 * fica só na seção da trilha, nunca no elemento que contém o `router-outlet`
 * (cada tela tem o seu no raiz; dois no mesmo texto duplicariam os chips).
 * Sem papel ou sem conseguir consultar o papel, a moldura mostra o aviso no lugar
 * da trilha e não abre tela nenhuma.
 *
 * "Ver a trilha de" (admin do SGDP e papéis globais): escolher e confirmar no
 * botão "Ver" (mudar a lista não troca a trilha sozinha, o que numa lista com os
 * órgãos faria uma consulta a cada seta do teclado). A trilha de um órgão fica
 * só para ler, com a faixa que diz de quem é e o botão para voltar.
 *
 * E7: a situação de cada passo inclui aguardando, atrasado e feito fora do
 * sistema, sempre com o motivo em texto (no nome do link do passo e ao lado do
 * selo do passo aberto), e, com uma revisão em andamento, a escolha entre a
 * versão em revisão e a vigente (dois botões com `aria-pressed`).
 */
@Component({
  selector: 'app-pe-shell',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, CitaPlanejamentoDirective, PeConfirmacaoComponent],
  templateUrl: './pe-shell.component.html',
  // Elemento de bloco: o espaço vertical da pilha em volta vale para ele (em linha, o padrão, não vale)
  host: { class: 'block' }
})
export class PeShellComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly estadoService = inject(PeTrilhaEstadoService);
  private readonly confirmacao = inject(PeConfirmacaoService);
  private readonly noNavegador = isPlatformBrowser(inject(PLATFORM_ID));

  readonly base = BASE_PE;

  estado: EstadoTrilhaPe | null = null;
  rotaAtual = '';
  passoAtual: PassoNumeradoPe | null = null;
  /** Etapas abertas na árvore (a do passo atual abre sozinha; as demais, pelo clique). */
  private etapasAbertas = new Set<number>();
  /** Blocos fechados na árvore (pelo índice). */
  private blocosFechados = new Set<number>();
  /** A árvore aberta como menu (tela estreita). */
  menuAberto = false;
  /** A orientação do passo ("o que fazer") à vista. */
  orientacaoAberta = false;
  /** Os blocos da trilha à vista (o mesmo objeto enquanto a trilha não muda). */
  blocos: BlocoTrilhaPe[] = [];

  /** Opções do "Ver a trilha de" (papéis globais e admin do SGDP), refeitas quando o estado ou os órgãos mudam. */
  opcoesCentrais: OpcaoVisao[] = [];
  opcoesOrgaos: OpcaoVisao[] = [];
  /** O órgão à vista ainda não está na lista (lista carregando ou sem ele): a opção dele entra assim mesmo. */
  opcaoOrgaoAvulsa: OpcaoVisao | null = null;
  /** Aviso no lugar dos órgãos quando a lista ainda não chegou ou veio vazia. */
  avisoOrgaos: string | null = null;
  /** Escolha no "Ver a trilha de", ainda não confirmada no botão "Ver". */
  visaoEscolhida = '';
  private visaoMostrada = '';
  private orgaos: PeOrgaoNivel[] | null = null;
  private telaAtiva: TelaComMudancas | null = null;

  aoAtivarTela(tela: unknown): void {
    this.telaAtiva = tela && typeof tela === 'object' ? tela as TelaComMudancas : null;
  }

  aoDesativarTela(): void {
    this.telaAtiva = null;
  }

  /**
   * Recarregar ou fechar a aba com mudança não salva (F1, D07): o navegador pergunta
   * antes (a guarda de rota só vê a navegação dentro do SGDP). Vale para as telas com
   * a guarda de saída, pelo que ela já sabe; o texto do documento, que se salva
   * sozinho, não conta.
   */
  @HostListener('window:beforeunload', ['$event'])
  aoSairDaPagina(evento: BeforeUnloadEvent): void {
    const tela = this.telaAtiva;
    if (!tela) return;
    const perde = tela.perdeAoRecarregar ? tela.perdeAoRecarregar() : !!tela.podeSair && !tela.podeSair();
    if (!perde) return;
    evento.preventDefault();
    // Navegadores mais antigos só perguntam com o returnValue preenchido
    evento.returnValue = 'Há mudanças que ainda não foram salvas.';
  }

  ngOnInit(): void {
    this.estadoService.estado$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(estado => {
        const trocouTrilha = estado?.trilha !== this.estado?.trilha;
        this.estado = estado;
        if (trocouTrilha) this.montarArvore();
        if (trocouTrilha) this.lerUrl(this.router.url);
        // A lista acompanha a trilha à vista só quando ela muda: a situação dos passos
        // chegando não desfaz a escolha que a pessoa ainda não confirmou no "Ver"
        const visao = this.estadoService.visaoAtual;
        if (visao !== this.visaoMostrada) {
          this.visaoMostrada = visao;
          this.visaoEscolhida = visao;
        }
        this.montarOpcoes();
        if (estado?.carga === 'pronta' && this.conferirVisaoNaCarga) {
          this.conferirVisaoNaCarga = false;
          this.conferirVisaoDoOrgao(this.rotaAtual);
        }
        this.sincronizarVersaoNoEndereco();
      });
    this.estadoService.orgaos$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(orgaos => {
        this.orgaos = orgaos;
        this.montarOpcoes();
      });
    this.estadoService.iniciar();
    // F1 (C04): a versão à vista vem do endereço na entrada direta e no F5 (`?versao=`; sem ela, o `?ciclo=` pede a
    // versão que tem os ciclos, a vigente)
    const query = this.router.parseUrl(this.router.url).queryParams;
    const versao = Number(query['versao']);
    this.estadoService.pedirVersaoDoEndereco(Number.isInteger(versao) && versao > 0 ? versao : null, !!query['ciclo']);

    this.router.events
      .pipe(filter(e => e instanceof NavigationEnd), takeUntilDestroyed(this.destroyRef))
      .subscribe(e => {
        const anterior = this.passoAtual?.numero;
        const caminhoAntes = this.rotaAtual;
        const url = (e as NavigationEnd).urlAfterRedirects;
        this.lerUrl(url);
        if (this.passoAtual?.numero !== anterior) this.estadoService.atualizarStatus();
        // Outra tela do módulo (não só outra query nem um trecho da página): começa do alto, onde está o título
        // que recebe o foco (F1, C29; antes, a página nova abria rolada e o foco ficava fora da área visível)
        if (this.noNavegador && caminhoAntes && this.rotaAtual !== caminhoAntes && !url.includes('#')) window.scrollTo(0, 0);
        // O aviso da versão pedida pelo endereço vale para a tela em que a pessoa chegou (F2, C-O1)
        if (caminhoAntes && this.rotaAtual !== caminhoAntes) this.estadoService.limparAvisoVersao();
        if (this.estado?.carga === 'pronta') this.conferirVisaoDoOrgao(this.rotaAtual);
        this.sincronizarVersaoNoEndereco();
      });
  }

  /** Na primeira carga da trilha, a tela central aberta pelo endereço também confere a visão de órgão (A09). */
  private conferirVisaoNaCarga = true;

  /**
   * F1 (A09): a trilha de um órgão, escolhida em "Ver a trilha de", vale na visão
   * geral e nos passos do órgão; numa tela central (configuração, painéis, fila),
   * a moldura volta à trilha da pessoa (a faixa "é só para ler" contradizia a tela,
   * que continua editável).
   */
  private conferirVisaoDoOrgao(caminho: string): void {
    const e = this.estado;
    if (!e || e.orgaoVisto === null || !this.podeTrocarVisao) return;
    if (caminho === BASE_PE || caminho.startsWith(PREFIXO_PASSO_ORGAO)) return;
    this.estadoService.verMinhaTrilha();
  }

  /**
   * F1 (C04): com uma revisão aberta, a versão vigente à vista fica no endereço
   * (`?versao=`), para o F5, o link copiado e a outra aba mostrarem a mesma versão;
   * a em revisão (a padrão) sai do endereço. Troca a entrada do histórico.
   */
  private sincronizarVersaoNoEndereco(): void {
    const e = this.estado;
    if (!this.noNavegador || !e || e.carga !== 'pronta' || e.perfil !== 'orgao' || e.cargaPdtic !== 'ok' || !e.pdtic) return;
    // As versões ainda vão chegar (revisão aberta): o endereço fica como está até elas
    if ((e.pdtic.Revisao || e.pdtic.AnteriorId) && e.versoes === null) return;
    const v = this.versoes;
    const deveSer = v && e.pdtic.Id === v.vigente.Id ? String(v.vigente.Id) : null;
    const arvore = this.router.parseUrl(this.router.url);
    const noEndereco = arvore.queryParams['versao'] ?? null;
    if (noEndereco === deveSer) return;
    const query: Record<string, string> = { ...arvore.queryParams };
    if (deveSer === null) delete query['versao'];
    else query['versao'] = deveSer;
    arvore.queryParams = query;
    this.router.navigateByUrl(arvore, { replaceUrl: true });
  }

  // ── Leitura da posição ────────────────────────────────────────────────────

  get naVisaoGeral(): boolean {
    return this.rotaAtual === BASE_PE;
  }

  passosDaEtapa(indice: number): PassoNumeradoPe[] {
    return this.estado?.passos.filter(p => p.etapa === indice) ?? [];
  }

  get anterior(): PassoNumeradoPe | null {
    if (!this.estado || !this.passoAtual) return null;
    return this.estado.passos[this.passoAtual.indice - 1] ?? null;
  }

  get proximo(): PassoNumeradoPe | null {
    if (!this.estado || !this.passoAtual) return null;
    return this.estado.passos[this.passoAtual.indice + 1] ?? null;
  }

  /** Sigla do órgão ao lado do nome da trilha (a do órgão da pessoa ou a do órgão à vista). */
  get siglaOrgao(): string | null {
    if (this.estado?.perfil !== 'orgao') return null;
    return this.estado.trilhaOrgao?.OrgaoSigla ?? this.estado.meuPapel?.OrgaoSigla ?? null;
  }

  /**
   * "Nível Avançado" (ou "Nível Básico, o padrão") na trilha do órgão. F3: no modo
   * livre, "Nível alcançado: Básico" (o que o PDTIC tem), no lugar do nível do órgão.
   */
  get rotuloNivel(): string | null {
    const t = this.estado?.trilhaOrgao;
    if (!t) return null;
    if (this.estadoService.modoLivre) {
      const e = this.estado;
      if (e?.cargaPdtic === 'sem-pdtic') return 'Nível alcançado: nenhum ainda';
      const andamento = e?.situacao?.andamento;
      if (!andamento) return e?.situacao?.erroAndamento || e?.cargaPdtic === 'erro' ? 'Nível alcançado: -' : 'Nível alcançado: conferindo...';
      const nome = nomeDoNivelAlcancado(andamento.Nivel);
      return `Nível alcançado: ${nome ?? '-'}`;
    }
    return t.NivelPadrao ? `Nível ${t.NivelNome} (o padrão: o nível do órgão ainda não foi definido)` : `Nível ${t.NivelNome}`;
  }

  /** F3: o passo a passo do órgão à vista está no modo livre. */
  get modoLivre(): boolean {
    return this.estadoService.modoLivre;
  }

  /**
   * "PDTIC 1.0 · Em elaboração" na trilha do órgão; sem PDTIC atual, "PDTIC ainda
   * não começado" ou, com uma versão anterior encerrada, "PDTIC 3.0 encerrado ·
   * a versão 4.0 ainda não começou" (F2, C08).
   */
  get rotuloPdtic(): string | null {
    const e = this.estado;
    if (e?.perfil !== 'orgao') return null;
    if (e.pdtic) return `PDTIC ${e.pdtic.Versao} · ${rotuloSituacaoPdtic(e.pdtic.Situacao)}`;
    if (e.cargaPdtic !== 'sem-pdtic') return null;
    const u = this.estadoService.ultimaEncerrada;
    if (!u) return 'PDTIC ainda não começado';
    return `PDTIC ${u.Versao} ${u.Situacao === 'substituido' ? 'substituído' : 'encerrado'} · a versão ${this.estadoService.versaoNova} ainda não começou`;
  }

  /**
   * F2 (C-O1): o endereço pedia uma versão que a trilha não mostra (um link guardado
   * de uma versão substituída, por exemplo): o que aconteceu e o caminho da página
   * do órgão, onde as versões anteriores ficam para consulta. O mesmo objeto para o
   * mesmo aviso (o template usa com *ngIf).
   */
  get avisoVersao(): { texto: string; pagina: string | null; anterior: boolean } | null {
    const a = this.estadoService.avisoVersao;
    if (a !== this.cacheAvisoVersao.de) this.cacheAvisoVersao = { de: a, valor: a ? this.montarAvisoVersao(a) : null };
    return this.cacheAvisoVersao.valor;
  }

  private cacheAvisoVersao: { de: AvisoVersaoPe | null; valor: { texto: string; pagina: string | null; anterior: boolean } | null } =
    { de: null, valor: null };

  private montarAvisoVersao(a: AvisoVersaoPe): { texto: string; pagina: string | null; anterior: boolean } {
    const { pedida, sucessora, atual } = a;
    const vendo = `Versão à vista: ${atual.Versao}.`;
    let texto: string;
    if (!pedida) texto = `O endereço pedia outra versão do PDTIC, que o passo a passo não mostra. ${vendo}`;
    else if (pedida.Situacao === 'substituido') {
      texto = `A versão ${pedida.Versao} foi substituída${sucessora ? ' pela ' + sucessora.Versao : ''}.`
        + (sucessora?.Id === atual.Id ? '' : ` ${vendo}`);
    } else if (pedida.Situacao === 'encerrado') texto = `A versão ${pedida.Versao} foi encerrada. ${vendo}`;
    else texto = `A versão ${pedida.Versao} não está entre as que o passo a passo mostra. ${vendo}`;
    const orgaoId = this.estado?.orgaoVisto ?? this.estadoService.orgaoDoPapel;
    return { texto, pagina: orgaoId ? rotaPaginaOrgao(orgaoId) : null, anterior: !!pedida };
  }

  /** E7: a versão em revisão e a vigente, para a escolha no alto da trilha (null sem revisão em andamento). */
  get versoes(): { emRevisao: PePdtic; vigente: PePdtic } | null {
    return this.estadoService.versoesParaEscolher;
  }

  versaoAberta(p: PePdtic): boolean {
    return this.estado?.pdtic?.Id === p.Id;
  }

  /** "vigente" ou "vigente, em acompanhamento": só publicada, ainda não está em acompanhamento (F1, C24). */
  rotuloVigente(p: PePdtic): string {
    return p.Situacao === 'em_acompanhamento' ? 'vigente, em acompanhamento' : 'vigente';
  }

  /**
   * Troca a versão à vista. Fora da visão geral, vai para ela antes (como o "Ver a
   * trilha de"): outra versão, outros dados, e a guarda de saída do passo pergunta
   * antes de perder uma mudança não salva.
   */
  escolherVersao(p: PePdtic): void {
    if (this.versaoAberta(p)) return;
    if (this.naVisaoGeral) {
      this.estadoService.escolherVersao(p.Id);
      return;
    }
    // Com mudança não salva, a guarda cancela, pergunta e refaz a navegação: a troca espera a resposta (F1, A04)
    this.router.navigate([BASE_PE])
      .then(saiu => saiu || this.confirmacao.saidaPerguntada())
      .then(saiu => {
        if (saiu) this.estadoService.escolherVersao(p.Id);
      });
  }

  guia(passo: PassoNumeradoPe): string {
    return rotuloGuia(passo.guia);
  }

  /**
   * A caixa do passo tem o que mostrar: a orientação, as telas, a base legal, o guia
   * ou, nos passos centrais, a situação (a tela do passo do órgão já mostra a dela).
   */
  temCaixaDoPasso(passo: PassoNumeradoPe): boolean {
    return !!passo.oQueFazer || !!passo.telas?.length || !!passo.baseLegal || !!passo.guia || (!passo.doOrgao && !!this.status(passo));
  }

  private lerUrl(url: string): void {
    this.rotaAtual = url.split('#')[0].split('?')[0];
    const antes = this.passoAtual?.numero;
    this.passoAtual = passoDaUrl(this.estado?.passos ?? [], url);
    // A etapa do passo atual fica aberta (e o bloco dela também)
    if (this.passoAtual && this.passoAtual.numero !== antes) {
      this.etapasAbertas.add(this.passoAtual.etapa);
      const bloco = this.blocos.findIndex(b => b.etapas.includes(this.passoAtual!.etapa));
      if (bloco >= 0) this.blocosFechados.delete(bloco);
    }
  }

  // ── Árvore ────────────────────────────────────────────────────────────────

  /**
   * Os blocos da trilha à vista: no passo a passo do órgão, as etapas da
   * preparação, do diagnóstico e do planejamento num bloco e as do acompanhamento
   * no outro (pela chave da etapa; sem ela, pela posição); nas centrais, um bloco
   * sem título. Outra trilha: só a etapa do passo atual (ou, nas centrais, todas) abre.
   */
  private montarArvore(): void {
    const trilha = this.estado?.trilha;
    this.etapasAbertas = new Set();
    this.blocosFechados = new Set();
    if (!trilha) {
      this.blocos = [];
      return;
    }
    this.blocos = blocosDaTrilha(trilha, this.estado?.trilhaOrgao);
    if (trilha.perfil !== 'orgao') trilha.etapas.forEach((_, i) => this.etapasAbertas.add(i));
    else if (trilha.etapas.length) this.etapasAbertas.add(0);
  }

  etapaAberta(indice: number): boolean {
    return this.etapasAbertas.has(indice);
  }

  alternarEtapa(indice: number): void {
    if (this.etapasAbertas.has(indice)) this.etapasAbertas.delete(indice);
    else this.etapasAbertas.add(indice);
  }

  blocoFechado(indice: number): boolean {
    return this.blocosFechados.has(indice);
  }

  alternarBloco(indice: number): void {
    if (this.blocosFechados.has(indice)) this.blocosFechados.delete(indice);
    else this.blocosFechados.add(indice);
  }

  /** O menu da árvore (tela estreita). */
  alternarMenu(): void {
    this.menuAberto = !this.menuAberto;
  }

  /** Escolheu um passo (ou a visão geral) na árvore: o menu da tela estreita fecha. */
  aoEscolherNaArvore(): void {
    this.menuAberto = false;
  }

  porIndice(_: number, i: number | BlocoTrilhaPe): number | string {
    return typeof i === 'number' ? i : i.titulo ?? '';
  }

  porNumero(_: number, p: PassoNumeradoPe): string {
    return p.numero;
  }

  // ── "Ver a trilha de" ─────────────────────────────────────────────────────

  get podeTrocarVisao(): boolean {
    return this.estadoService.podeVerOutrosOrgaos;
  }

  /**
   * Trilhas centrais (todas para o admin do SGDP; a própria para os papéis
   * globais) e os órgãos. O órgão à vista que ainda não está na lista entra à parte.
   */
  private montarOpcoes(): void {
    const e = this.estado;
    const perfis = !e ? [] : e.adminGeral ? PERFIS_CENTRAIS_PE : e.perfilProprio ? [e.perfilProprio] : [];
    this.opcoesCentrais = perfis.map(p => ({
      valor: p,
      rotulo: ROTULOS_PERFIL_TRILHA_PE[p]
    }));
    this.opcoesOrgaos = (this.orgaos ?? []).map(o => ({ valor: valorVisaoOrgao(o.OrgaoId), rotulo: `${o.Sigla} · ${o.Nome}` }));
    this.avisoOrgaos = this.orgaos === null ? 'Carregando os órgãos...' : this.orgaos.length === 0 ? 'Nenhum órgão encontrado' : null;

    this.opcaoOrgaoAvulsa = null;
    if (e && e.orgaoVisto !== null) {
      const valor = valorVisaoOrgao(e.orgaoVisto);
      if (!this.opcoesOrgaos.some(o => o.valor === valor)) {
        const t = e.trilhaOrgao;
        this.opcaoOrgaoAvulsa = { valor, rotulo: t ? `${t.OrgaoSigla} · ${t.OrgaoNome}` : 'Órgão escolhido' };
      }
    }
  }

  porValor(_: number, opcao: OpcaoVisao): string {
    return opcao.valor;
  }

  get escolhaPendente(): boolean {
    return !!this.visaoEscolhida && this.visaoEscolhida !== this.estadoService.visaoAtual;
  }

  verTrilha(): void {
    if (!this.visaoEscolhida || !this.escolhaPendente) return;
    this.estadoService.trocarVisao(this.visaoEscolhida);
    // Outra trilha, outras telas: recomeça pela visão geral
    this.router.navigate([BASE_PE]);
  }

  voltarParaMinhaTrilha(): void {
    this.estadoService.verMinhaTrilha();
    this.router.navigate([BASE_PE]);
  }

  // ── Status ────────────────────────────────────────────────────────────────

  status(passo: PassoNumeradoPe): StatusPassoPe | null {
    return this.estadoService.statusDoPasso(passo);
  }

  /** O selo com o motivo, numa frase (nome do link do passo para o leitor de tela). */
  textoStatus(s: StatusPassoPe): string {
    return textoDoStatus(s);
  }

  /**
   * O que o leitor de tela ouve no link do passo, entre parênteses: a situação com o
   * motivo e, no passo opcional que já tem outra situação, que ele é opcional (F3).
   */
  textoLinkStatus(passo: PassoNumeradoPe, s: StatusPassoPe): string {
    const texto = textoDoStatus(s);
    return s.estado !== 'opcional' && !this.ehObrigatorio(passo, s) && !!passo.doOrgao ? `${texto}, passo opcional` : texto;
  }

  /** F3: o passo é obrigatório para o órgão (o que a situação diz; sem ela, a trilha). */
  private ehObrigatorio(passo: PassoNumeradoPe, s: StatusPassoPe | null): boolean {
    if (typeof s?.obrigatorio === 'boolean') return s.obrigatorio;
    return !passo.doOrgao || passo.doOrgao.Situacao === 'obrigatorio';
  }

  /** B: a marca "validado pela equipe" do passo. */
  validacao(passo: PassoNumeradoPe): ValidacaoDoPasso {
    return this.status(passo)?.validacao ?? null;
  }

  textoValidacao(v: ValidacaoDoPasso): string {
    return textoValidacaoDoPasso(v);
  }

  iconeValidacao(v: ValidacaoDoPasso): string {
    return iconeValidacaoDoPasso(v);
  }

  corValidacao(v: ValidacaoDoPasso): string {
    return corValidacaoDoPasso(v);
  }

  /**
   * Pior situação entre os passos da etapa (vale para a bolinha da barra):
   * atrasado, atenção, pendente e, depois, aguardando. Passo feito fora do
   * sistema conta como feito; "não se aplica", como resolvido. F3: só os passos
   * obrigatórios contam (mais os que pedem atenção, de qualquer tipo); a etapa só
   * com passos opcionais fica "opcional".
   */
  private estadoEtapa(indice: number): EstadoPassoPe | null {
    const comStatus = this.passosDaEtapa(indice).map(p => ({ p, s: this.status(p) })).filter(x => !!x.s);
    const contam = comStatus.filter(x => this.ehObrigatorio(x.p, x.s) || x.s!.estado === 'atencao');
    const estados = contam.map(x => x.s!.estado);
    for (const e of ['atrasado', 'atencao', 'pendente', 'aguardando'] as EstadoPassoPe[]) {
      if (estados.includes(e)) return e;
    }
    if (estados.includes('feito') || estados.includes('externo')) return 'feito';
    if (estados.length > 0) return 'nao_se_aplica';
    return comStatus.length > 0 ? 'opcional' : null;
  }

  classeEstado(estado: EstadoPassoPe | undefined): string {
    return classeEstadoPasso(estado);
  }

  iconeEstado(estado: EstadoPassoPe | undefined): string {
    return iconeEstadoPasso(estado);
  }

  corIconeEstado(estado: EstadoPassoPe): string {
    return corIconeEstadoPasso(estado);
  }

  /** A situação da etapa em palavras (a bolinha é só cor: o botão da etapa, para o leitor de tela, e a dica dizem o mesmo em texto). */
  textoEtapa(indice: number): string {
    switch (this.estadoEtapa(indice)) {
      case 'atrasado': return 'tem passo atrasado';
      case 'atencao': return 'tem passo pedindo atenção';
      case 'pendente': return 'tem passo pendente';
      case 'aguardando': return this.textoAguardando(indice);
      case 'feito': return this.estado?.perfil === 'orgao' ? 'passos resolvidos' : 'nada esperando';
      case 'nao_se_aplica': return 'não se aplica';
      case 'opcional': return 'só passos opcionais';
      default: return '';
    }
  }

  /**
   * F1 (I01): a etapa que aguarda diz o que aguarda, pelo motivo dos passos dela
   * ("aguardando a deliberação do CGTIC desde 24/09/2026"); com motivos diferentes
   * (ou sem motivo), um texto neutro. Antes dizia sempre "uma etapa anterior",
   * mesmo quando quem era aguardado era a deliberação do CGTIC ou o primeiro ciclo.
   */
  private textoAguardando(indice: number): string {
    const motivos = new Set(this.passosDaEtapa(indice)
      .map(p => this.status(p))
      .filter((s): s is StatusPassoPe => s?.estado === 'aguardando')
      .map(s => (s.motivo ?? '').trim().replace(/\.$/, '')));
    const [motivo] = [...motivos];
    if (motivos.size !== 1 || !motivo) return 'aguardando';
    return /^aguardando\b/i.test(motivo) ? minusculaInicial(motivo) : `aguardando: ${minusculaInicial(motivo)}`;
  }

  corBolinha(indice: number): string {
    switch (this.estadoEtapa(indice)) {
      case 'feito': return 'bg-green-500';
      case 'atrasado': return 'bg-red-500';
      case 'atencao': return 'bg-amber-500';
      case 'pendente': return 'bg-blue-500';
      case 'aguardando': return 'bg-gray-400';
      default: return 'bg-gray-300';
    }
  }

  // ── Navegação ─────────────────────────────────────────────────────────────

  irPara(passo: PassoNumeradoPe): void {
    this.router.navigate([passo.rota], { queryParams: { passo: passo.numero } });
  }

  tentarDeNovo(): void {
    this.estadoService.iniciar();
  }
}
