import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { ArrowLeft, LucideAngularModule } from 'lucide-angular';
import { VxErrorStateComponent } from '../feedback/error-state.component';

/**
 * El marco de la pantalla que no es una lista, una ficha, un borrador ni una bandeja: un informe, un
 * tablero, un asistente por pasos.
 *
 * Lo de dentro es de cada una —un balance es una jerarquía y un flujo de caja, una serie—, y por eso
 * no tenían armazón. Pero sin él también inventaban lo de fuera: siete salían sin margen, el título
 * medía 20, 24 o 30 px, y cada una escribía su «cargando» y su error (auditoría V-16). Este se queda
 * con eso: el margen, el título, de qué se habla (`[pageControls]`: período, sucursal, libro), las
 * acciones (`[pageActions]`, siempre arriba a la derecha) y los estados de carga y de error.
 *
 * ```html
 * <vx-page-shell titleKey="reports.trial_balance.title" [loading]="loading()" [error]="error()" (reload)="load()">
 *   <ng-container pageControls>…</ng-container>
 *   <ng-container pageActions>…</ng-container>
 *   …
 * </vx-page-shell>
 * ```
 */
@Component({
  selector: 'vx-page-shell',
  imports: [TranslateModule, LucideAngularModule, VxErrorStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './page-shell.component.html',
  styleUrl: './page-shell.component.scss',
})
export class PageShellComponent {
  /** Clave i18n del título. `title` lo sustituye cuando ya viene compuesto: «Buenos días, Ana». */
  readonly titleKey = input('');
  readonly title = input<string | null>(null);
  readonly subtitleKey = input('');
  readonly subtitle = input<string | null>(null);

  readonly loading = input(false);
  /** Clave i18n o mensaje ya localizado; ver `ListShellComponent.error`. */
  readonly error = input<string | null>(null);

  /** `reading`: un asistente o un formulario, que no gana nada con el ancho de un monitor. */
  readonly width = input<'full' | 'reading'>('full');

  /** Muestra la flecha de volver, con este nombre. */
  readonly backLabelKey = input<string | null>(null);

  readonly back = output<void>();
  readonly reload = output<void>();

  protected readonly state = computed(() => (this.loading() ? 'loading' : this.error() ? 'error' : 'content'));
  protected readonly SKELETON = [1, 2, 3] as const;
  protected readonly BackIcon = ArrowLeft;
}
