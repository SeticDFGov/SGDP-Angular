import { Component, Input, OnChanges, SimpleChanges } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DecProcessoForm, DecVocabulario, DecVocabularioItem } from '../../../api/decisoes/interface';
import { DecNovoTermoComponent } from './dec-novo-termo.component';
import { DecTermosComponent } from './dec-termos.component';
import { formatarReais, lerReais, problemaDoValor } from './dec-rotulos';

/** Processo vazio, para a criação. */
export function processoVazio(): DecProcessoForm {
  return {
    Numero: '', EmissorId: null, OrgaoSigla: '', OrgaoNome: null, Licitacao: null, Modalidade: null, Objeto: '',
    ValorEstimado: null, Relator: null, Situacao: null, TecnologiaIds: [], TemaIds: []
  };
}

/** O que falta ou passa do limite (as mesmas regras do servidor), em linguagem simples. */
export function problemasDoProcesso(f: DecProcessoForm): Record<string, string> {
  const p: Record<string, string> = {};
  if (!f.Numero.trim()) p['Numero'] = 'Informe o número do processo.';
  else if (f.Numero.trim().length > 40) p['Numero'] = 'O número do processo tem até 40 caracteres.';
  if (!f.EmissorId) p['EmissorId'] = 'Escolha o emissor.';
  if (!f.OrgaoSigla.trim()) p['OrgaoSigla'] = 'Informe a sigla do órgão.';
  else if (f.OrgaoSigla.trim().length > 40) p['OrgaoSigla'] = 'A sigla tem até 40 caracteres.';
  if (!f.Objeto.trim()) p['Objeto'] = 'Informe o objeto.';
  const valor = problemaDoValor(f.ValorEstimado);
  if (valor) p['ValorEstimado'] = valor;
  return p;
}

/** Textos aparados, vazio vira nulo nos opcionais. */
export function processoLimpo(f: DecProcessoForm): DecProcessoForm {
  const opcional = (v: string | null) => (v ?? '').trim() || null;
  return {
    ...f,
    Numero: f.Numero.trim(),
    OrgaoSigla: f.OrgaoSigla.trim(),
    OrgaoNome: opcional(f.OrgaoNome),
    Licitacao: opcional(f.Licitacao),
    Modalidade: opcional(f.Modalidade),
    Objeto: f.Objeto.trim(),
    Relator: opcional(f.Relator),
    Situacao: opcional(f.Situacao)
  };
}

/**
 * Campos do processo (criar, editar ou criar na conferência). Edita o objeto recebido em
 * `form`; quem usa confere `problemasDoProcesso` antes de salvar e liga `tentou` para mostrar
 * os erros nos campos.
 */
@Component({
  selector: 'app-dec-processo-form',
  standalone: true,
  imports: [CommonModule, FormsModule, DecTermosComponent, DecNovoTermoComponent],
  templateUrl: './dec-processo-form.component.html'
})
export class DecProcessoFormComponent implements OnChanges {
  @Input({ required: true }) form!: DecProcessoForm;
  @Input({ required: true }) vocabulario!: DecVocabulario;
  @Input() idBase = 'dec-proc';
  @Input() tentou = false;
  /** Ids sugeridos pela IA (marcados nas listas). */
  @Input() tecnologiasSugeridas: number[] = [];
  @Input() temasSugeridos: number[] = [];
  /** Emissor que a IA achou e não está na lista: vai pronto para o "Novo emissor". */
  @Input() emissorSugerido: string | null = null;

  valorTexto = '';
  /** A pessoa já saiu do campo do valor: o erro dele aparece sem esperar a tentativa de salvar. */
  private saiuDoValor = false;

  /** Só um `form` novo refaz o texto do valor (ligar `tentou` não pode apagar o que foi digitado). */
  ngOnChanges(mudancas: SimpleChanges): void {
    if (!mudancas['form']) return;
    this.valorTexto = formatarReais(this.form?.ValorEstimado);
    this.saiuDoValor = false;
  }

  emissorCriado(item: DecVocabularioItem): void {
    if (!this.vocabulario.Emissores.some(e => e.Id === item.Id)) this.vocabulario.Emissores = [...this.vocabulario.Emissores, item];
    this.form.EmissorId = item.Id;
  }

  get problemas(): Record<string, string> {
    if (this.tentou) return problemasDoProcesso(this.form);
    const valor = this.saiuDoValor ? problemaDoValor(this.form.ValorEstimado) : null;
    return valor ? { ValorEstimado: valor } : {};
  }

  get emissores() {
    return this.vocabulario.Emissores.filter(e => e.Ativo || e.Id === this.form.EmissorId);
  }

  aoMudarValor(texto: string): void {
    this.valorTexto = texto;
    this.form.ValorEstimado = lerReais(texto);
  }

  /** Formata o valor que deu para ler; o que não deu fica como foi digitado, com o erro no campo. */
  aoSairDoValor(): void {
    this.saiuDoValor = true;
    if (!problemaDoValor(this.form.ValorEstimado)) this.valorTexto = formatarReais(this.form.ValorEstimado);
  }

  id(campo: string): string {
    return `${this.idBase}-${campo}`;
  }
}
