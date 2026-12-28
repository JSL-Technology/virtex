import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ToastService } from '../../../services/toast.service';
import { ModalStackService } from '../../dialog/modal-stack.service';
import { ToastComponent } from './toast.component';

/** Where the notices are read: at the foot of the page, and at the head of an open dialog. */
@Component({
  selector: 'app-toast-container',
  standalone: true,
  imports: [ToastComponent],
  templateUrl: './toast-container.component.html',
  styleUrl: './toast-container.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ToastContainerComponent {
  protected readonly toastService = inject(ToastService);
  protected readonly modals = inject(ModalStackService);
}
