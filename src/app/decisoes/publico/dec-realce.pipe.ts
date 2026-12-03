import { Pipe, PipeTransform } from '@angular/core';
import { ParteRealce, partesRealce } from './pagina-publica';

/**
 * O texto em partes com os termos da busca marcados, para o molde pôr cada parte realçada num
 * `<mark>` (sem `innerHTML`). Puro: só recalcula quando o texto ou os termos mudam.
 */
@Pipe({ name: 'decRealce', standalone: true })
export class DecRealcePipe implements PipeTransform {
  transform(texto: string | null | undefined, termos: readonly string[]): ParteRealce[] {
    return partesRealce(texto, termos);
  }
}
