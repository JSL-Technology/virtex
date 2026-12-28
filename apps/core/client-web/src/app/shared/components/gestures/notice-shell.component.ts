import { ChangeDetectionStrategy, Component, ElementRef, inject, input } from '@angular/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { type LucideIconData, LucideAngularModule } from 'lucide-angular';
import { injectMissingReads } from '../../../core/http/reads/window-surface';

let nextId = 0;

/**
 * La pantalla que solo dice una cosa y ofrece qué hacer con ella: no tienes acceso, la empresa no se
 * puede atender, el agente pide permiso, la caja está en otra aplicación.
 *
 * Había cuatro, cada una con su tarjeta, su título —de 18, 24 y 30 px— y sus botones; dos dibujaban
 * otra vez los botones de la casa (auditoría V-16).
 *
 * ```html
 * <vx-notice-shell [icon]="ShieldIcon" tone="danger" titleKey="unauthorized.access_denied">
 *   <p>…</p>
 *   <ng-container noticeActions>…</ng-container>
 * </vx-notice-shell>
 * ```
 */
@Component({
  selector: 'vx-notice-shell',
  imports: [TranslateModule, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './notice-shell.component.html',
  styleUrl: './notice-shell.component.scss',
})
export class NoticeShellComponent {
  readonly titleKey = input('');
  /** Sustituye a `titleKey` cuando ya viene compuesto: «QA-Agente quiere trabajar por ti». */
  readonly title = input<string | null>(null);
  readonly icon = input.required<LucideIconData>();
  readonly tone = input<'info' | 'warning' | 'danger'>('info');

  protected readonly headingId = `vx-notice-${nextId++}`;

  constructor() {
    // The whole screen is the explanation: a second notice above it said the same with other words.
    injectMissingReads().explainWhileDrawn(inject<ElementRef<HTMLElement>>(ElementRef).nativeElement);
  }
}
