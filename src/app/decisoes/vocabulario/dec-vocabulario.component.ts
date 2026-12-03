import { AfterViewChecked, Component, ElementRef, OnInit, PLATFORM_ID, ViewChild, inject, signal } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Observable } from 'rxjs';
import { NotificationService } from '../../core/services/notification.service';
import {
  CATEGORIAS_DESFECHO,
  DecVocabulario,
  DecVocabularioForm,
  DecVocabularioItem,
  ListaVocabulario
} from '../../../api/decisoes/interface';
import { DecCadastrosService } from '../services/dec-cadastros.service';
import { mensagemDoErro } from '../shared/dec-rotulos';

interface InfoLista {
  lista: ListaVocabulario;
  chave: keyof DecVocabulario;
  titulo: string;
  singular: string;
  ajuda: string;
  comDescricao?: boolean;
  desfecho?: boolean;
}

const LISTAS: InfoLista[] = [
  { lista: 'tecnologias', chave: 'Tecnologias', titulo: 'Tecnologias', singular: 'tecnologia', comDescricao: true,
    ajuda: 'Classificam o processo. A descrição aparece nos cartões de "Navegar por tecnologias" da página pública.' },
  { lista: 'temas', chave: 'Temas', titulo: 'Temas', singular: 'tema', comDescricao: true,
    ajuda: 'Classificam o processo. A descrição aparece nos cartões de "Navegar por temas" da página pública.' },
  { lista: 'tipos', chave: 'Tipos', titulo: 'Tipos de documento', singular: 'tipo', ajuda: 'O tipo de cada documento (decisão, voto, despacho...).' },
  { lista: 'desfechos', chave: 'Desfechos', titulo: 'Desfechos', singular: 'desfecho', desfecho: true,
    ajuda: 'O que o documento decidiu. A categoria dá a cor na página pública; "conta como suspensão" entra no número "com suspensão de certame".' },
  { lista: 'emissores', chave: 'Emissores', titulo: 'Emissores', singular: 'emissor', ajuda: 'Quem emitiu os documentos do processo (TCDF, PGDF...).' }
];

const COR_CATEGORIA: Record<string, string> = {
  suspensao: 'bg-red-50 text-red-800 border-red-200',
  favoravel: 'bg-green-50 text-green-800 border-green-200',
  providencia: 'bg-amber-50 text-amber-800 border-amber-200',
  neutro: 'bg-gray-50 text-gray-700 border-gray-300'
};

/**
 * As cinco listas do vocabulário controlado (tecnologias, temas, tipos de documento, desfechos
 * e emissores): acrescentar, renomear, mudar a descrição e a ordem, desativar e reativar.
 * Termo em uso não se apaga: desativa (some das sugestões e dos filtros novos e continua nos
 * documentos que o usam). Desfechos têm a categoria (a cor) e o "conta como suspensão".
 */
@Component({
  selector: 'app-dec-vocabulario',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './dec-vocabulario.component.html'
})
export class DecVocabularioComponent implements OnInit, AfterViewChecked {
  private readonly servico = inject(DecCadastrosService);
  private readonly notificacoes = inject(NotificationService);
  private readonly noNavegador = isPlatformBrowser(inject(PLATFORM_ID));

  @ViewChild('raiz') private raiz?: ElementRef<HTMLElement>;

  readonly listas = LISTAS;
  readonly categorias = CATEGORIAS_DESFECHO;
  readonly vocabulario = signal<DecVocabulario | null>(null);
  readonly erro = signal<string | null>(null);

  atual: InfoLista = LISTAS[0];
  /** Termo em edição (id) ou o novo (null); undefined sem edição. */
  editando: number | null | undefined = undefined;
  form: DecVocabularioForm = this.formVazio();
  tentou = false;
  salvando = false;
  /** Seletores do foco depois da próxima renderização; vale o primeiro que existe e está habilitado. */
  private focoPendente: string[] | null = null;

  ngOnInit(): void {
    if (this.noNavegador) this.carregar();
  }

  ngAfterViewChecked(): void {
    if (!this.focoPendente || !this.raiz) return;
    const raiz = this.raiz.nativeElement;
    const alvo = this.focoPendente
      .map(seletor => raiz.querySelector<HTMLElement>(seletor))
      .find(el => !!el && !(el as HTMLButtonElement).disabled);
    this.focoPendente = null;
    alvo?.focus();
  }

  /**
   * Recarrega as listas. O foco de depois de uma ação vai aqui, no fim da recarga: marcado antes,
   * ele cairia no botão da lista velha, que a lista nova substitui.
   */
  carregar(foco?: string[]): void {
    this.erro.set(null);
    this.servico.vocabulario().subscribe({
      next: v => {
        this.vocabulario.set(v);
        if (foco) this.focoPendente = foco;
      },
      error: erro => this.erro.set(mensagemDoErro(erro, 'Não foi possível carregar o vocabulário.'))
    });
  }

  porId(_: number, item: DecVocabularioItem): number {
    return item.Id;
  }

  get itens(): DecVocabularioItem[] {
    const v = this.vocabulario();
    return v ? [...v[this.atual.chave]].sort((a, b) => a.Ordem - b.Ordem) : [];
  }

  quantos(info: InfoLista): number {
    return this.vocabulario()?.[info.chave].filter(i => i.Ativo).length ?? 0;
  }

  escolherLista(info: InfoLista): void {
    this.atual = info;
    this.cancelar();
  }

  corCategoria(c: string | null): string {
    return COR_CATEGORIA[c ?? 'neutro'] ?? COR_CATEGORIA['neutro'];
  }

  rotuloCategoria(c: string | null): string {
    return CATEGORIAS_DESFECHO.find(x => x.valor === c)?.rotulo ?? 'Neutro (cinza)';
  }

  // ── Edição ────────────────────────────────────────────────────────────────

  novo(): void {
    this.editando = null;
    this.form = this.formVazio();
    this.tentou = false;
    this.focoPendente = ['#dec-voc-nome'];
  }

  editar(item: DecVocabularioItem): void {
    this.editando = item.Id;
    this.form = this.formDoItem(item);
    this.tentou = false;
    this.focoPendente = ['#dec-voc-nome'];
  }

  cancelar(): void {
    const id = this.editando;
    this.editando = undefined;
    this.tentou = false;
    if (id) this.focoPendente = [`#dec-voc-editar-${id}`];
    else if (id === null) this.focoPendente = ['#dec-voc-novo'];
  }

  get erroNome(): string | null {
    if (!this.tentou) return null;
    const nome = this.form.Nome.trim();
    if (!nome) return 'Informe o nome.';
    if (nome.length > 120) return 'O nome tem até 120 caracteres.';
    return null;
  }

  get erroCategoria(): string | null {
    return this.tentou && this.atual.desfecho && !this.form.Categoria ? 'Escolha a categoria do desfecho.' : null;
  }

  salvar(): void {
    this.tentou = true;
    if (this.erroNome || this.erroCategoria) {
      this.focoPendente = [this.erroNome ? '#dec-voc-nome' : '#dec-voc-categoria'];
      return;
    }
    const dados: DecVocabularioForm = {
      ...this.form,
      Nome: this.form.Nome.trim(),
      Descricao: this.atual.comDescricao ? (this.form.Descricao ?? '').trim() || null : null,
      Categoria: this.atual.desfecho ? this.form.Categoria : null,
      ContaComoSuspensao: this.atual.desfecho ? !!this.form.ContaComoSuspensao : null
    };
    const lista = this.atual.lista;
    const id = this.editando;
    const acao = id ? this.servico.alterarTermo(lista, id, dados) : this.servico.criarTermo(lista, dados);
    this.gravar(acao, id ? 'Termo salvo.' : 'Termo acrescentado.', salvo => {
      this.editando = undefined;
      return [`#dec-voc-editar-${salvo.Id}`];
    });
  }

  alternarAtivo(item: DecVocabularioItem): void {
    const form = { ...this.formDoItem(item), Ativo: !item.Ativo };
    this.gravar(this.servico.alterarTermo(this.atual.lista, item.Id, form),
      item.Ativo ? `"${item.Nome}" desativado: some das sugestões e dos filtros novos.` : `"${item.Nome}" reativado.`,
      () => [`#dec-voc-ativo-${item.Id}`]);
  }

  /** Troca a ordem com o vizinho (dois PUTs). */
  mover(item: DecVocabularioItem, direcao: -1 | 1): void {
    const itens = this.itens;
    const i = itens.findIndex(x => x.Id === item.Id);
    const vizinho = itens[i + direcao];
    if (!vizinho || this.salvando) return;
    const lista = this.atual.lista;
    const ordemItem = vizinho.Ordem === item.Ordem ? item.Ordem + direcao : vizinho.Ordem;
    this.salvando = true;
    this.servico.alterarTermo(lista, item.Id, { ...this.formDoItem(item), Ordem: ordemItem }).subscribe({
      next: () => this.servico.alterarTermo(lista, vizinho.Id, { ...this.formDoItem(vizinho), Ordem: item.Ordem }).subscribe({
        next: () => {
          this.salvando = false;
          // Chegou à ponta, o botão da mesma direção fica desligado: vale o outro
          const mesmo = `#dec-voc-${direcao < 0 ? 'subir' : 'descer'}-${item.Id}`;
          const outro = `#dec-voc-${direcao < 0 ? 'descer' : 'subir'}-${item.Id}`;
          this.carregar([mesmo, outro, `#dec-voc-editar-${item.Id}`]);
        },
        error: erro => this.falhou(erro, [`#dec-voc-editar-${item.Id}`])
      }),
      error: erro => this.falhou(erro, [`#dec-voc-editar-${item.Id}`])
    });
  }

  excluir(item: DecVocabularioItem): void {
    if (!confirm(`Excluir "${item.Nome}"? Não dá para desfazer.`)) return;
    this.salvando = true;
    this.servico.excluirTermo(this.atual.lista, item.Id).subscribe({
      next: () => {
        this.salvando = false;
        this.notificacoes.success('Termo excluído.');
        this.carregar(['#dec-voc-titulo']);
      },
      error: erro => this.falhou(erro, [`#dec-voc-editar-${item.Id}`])
    });
  }

  /** Grava e recarrega; `depois` devolve onde o foco fica quando a lista nova estiver na tela. */
  private gravar(acao: Observable<DecVocabularioItem>, sucesso: string, depois: (salvo: DecVocabularioItem) => string[]): void {
    if (this.salvando) return;
    this.salvando = true;
    acao.subscribe({
      next: salvo => {
        this.salvando = false;
        this.notificacoes.success(sucesso);
        this.carregar(depois(salvo));
      },
      error: erro => this.falhou(erro)
    });
  }

  private falhou(erro: unknown, foco?: string[]): void {
    this.salvando = false;
    this.notificacoes.error(mensagemDoErro(erro, 'Não foi possível salvar. Tente de novo.'));
    this.carregar(foco);
  }

  private formVazio(): DecVocabularioForm {
    const maior = Math.max(0, ...(this.vocabulario()?.[this.atual?.chave ?? 'Tecnologias'] ?? []).map(i => i.Ordem));
    return { Nome: '', Descricao: null, Ordem: maior + 1, Ativo: true, Categoria: null, ContaComoSuspensao: false };
  }

  private formDoItem(item: DecVocabularioItem): DecVocabularioForm {
    return {
      Nome: item.Nome, Descricao: item.Descricao, Ordem: item.Ordem, Ativo: item.Ativo,
      Categoria: item.Categoria, ContaComoSuspensao: item.ContaComoSuspensao
    };
  }
}
