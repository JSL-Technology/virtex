import { ChangeDetectionStrategy, Component, TemplateRef, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { LucideAngularModule, AlertTriangle } from 'lucide-angular';
import type { InboxItem } from '../../../core/inbox/inbox-item';
import { CanOpenDirective } from '../../../core/modules/can-open.directive';
import { RecordLinkDirective } from '../record-link/record-link.directive';

/**
 * Las filas de una bandeja: qué es, por qué está aquí, desde cuándo, cuánto y qué se hace con ello.
 *
 * Las pinta la bandeja entera (`vx-inbox-shell`) y las primeras de ellas la página de inicio. El
 * título es un enlace para quien puede abrir el documento y texto para quien no; la acción que lo
 * resuelve en otra pantalla —«Cobrar»— solo se ofrece a quien puede abrir esa pantalla.
 */
@Component({
  selector: 'vx-inbox-list',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink, TranslateModule, LucideAngularModule, CanOpenDirective, RecordLinkDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './inbox-list.component.html',
  styleUrls: ['./inbox-list.component.scss'],
})
export class InboxListComponent {
  readonly items = input.required<readonly InboxItem[]>();
  /** Las acciones que se resuelven aquí mismo, con el elemento como contexto. */
  readonly itemActions = input<TemplateRef<{ $implicit: InboxItem }> | null>(null);

  protected readonly OverdueIcon = AlertTriangle;
}
