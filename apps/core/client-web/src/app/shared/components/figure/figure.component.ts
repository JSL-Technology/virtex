import { ChangeDetectionStrategy, Component, booleanAttribute, computed, input } from '@angular/core';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { LucideAngularModule, TrendingDown, TrendingUp, TriangleAlert } from 'lucide-angular';
import type { ReadState } from '../../../core/http/reads/refreshable';
import { RecordLinkDirective } from '../record-link/record-link.directive';

/**
 * One figure: what it is, how much, and what it is measured against.
 *
 * There were three cards for this — a statistic, an indicator and a ratio — written months apart,
 * and nine indicators each with its own copy of the third. They disagreed about what a missing
 * figure looks like: a skeleton for ever, an empty card, or `0.00`, which is a number nobody had
 * worked out. Here a figure is on its way, could not be read, does not exist («—»: there is nothing
 * to divide by), or is a value.
 */
@Component({
  selector: 'vx-figure',
  standalone: true,
  imports: [TranslateModule, LucideAngularModule, RecordLinkDirective, ...FORMAT_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './figure.component.html',
  styleUrls: ['./figure.component.scss'],
})
export class FigureComponent {
  readonly labelKey = input.required<string>();
  /** Ya formateada. `null`: no hay cifra que dar, y se dice con una raya. */
  readonly value = input.required<string | null | undefined>();
  readonly state = input<ReadState>('ready');
  /** Lo que acota la cifra, ya compuesto: el periodo, cuántas facturas la forman. */
  readonly note = input<string | null | undefined>(null);
  /** Qué mide, para quien no conoce la sigla. */
  readonly descriptionKey = input<string | null>(null);
  /** Variación como fracción. Sube es bueno en todas las cifras que hoy la traen. */
  readonly change = input<number | null>(null);
  /** Contra qué se mide la variación: «frente a ayer». Sin esto, un porcentaje no dice nada. */
  readonly changeKey = input<string | null>(null);
  /** Un hecho que merece atención —se debe a corto plazo más de lo que se tiene—, dicho con palabras. */
  readonly warningKey = input<string | null>(null);
  /** Sin tarjeta propia: dentro de otra, junto a otras cifras. */
  readonly bare = input(false, { transform: booleanAttribute });
  /** Sin nombre ni explicación: quien la rodea ya dice cuál es, y no hay sitio para las dos cosas. */
  readonly valueOnly = input(false, { transform: booleanAttribute });
  /** La lista de donde sale. Solo enlaza para quien puede abrirla. */
  readonly link = input<string | null>(null);

  protected readonly rises = computed(() => (this.change() ?? 0) >= 0);
  protected readonly UpIcon = TrendingUp;
  protected readonly DownIcon = TrendingDown;
  protected readonly WarningIcon = TriangleAlert;
}
