import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { provideRouterMock } from '../../../../../testing/service-mocks';
import { ViewportService } from '../../../../core/services/viewport.service';
import { ToastService } from '../../../services/toast.service';
import { ModalStackService } from '../../dialog/modal-stack.service';
import { ToastContainerComponent } from './toast-container.component';

/**
 * A notice covers whatever is under it. At the head of the page that was the title of the document and
 * its actions; at the foot of a dialog, the dialog's own buttons (V-16, QA B-02).
 */
describe('where the notices are read', () => {
  const compact = signal(false);

  beforeEach(() => {
    compact.set(false);
    TestBed.configureTestingModule({
      imports: [ToastContainerComponent],
      providers: [
        provideZonelessChangeDetection(), provideNoopAnimations(), provideTranslateService(), provideRouterMock().provider,
        { provide: ViewportService, useValue: { compact } },
      ],
    });
  });

  afterEach(() => TestBed.inject(ToastService).toasts.set([]));

  it('moves to the head only while a dialog is open', async () => {
    const fixture = TestBed.createComponent(ToastContainerComponent);
    const overDialog = async () => {
      await fixture.whenStable();
      return (fixture.nativeElement as HTMLElement).querySelector('.toast-container')?.classList.contains('toast-container--over-dialog');
    };
    expect(await overDialog()).toBe(false);

    const modals = TestBed.inject(ModalStackService);
    const [first, second] = [modals.enter(document.createElement('div')), modals.enter(document.createElement('div'))];
    expect(await overDialog()).toBe(true);
    first();
    expect(await overDialog()).toBe(true);
    second();
    expect(await overDialog()).toBe(false);
  });

  it.each([[false, 4], [true, 2]])('on a phone (%s) keeps the last %s and lets the oldest go', (phone, visible) => {
    compact.set(phone);
    const toasts = TestBed.inject(ToastService);
    for (let n = 1; n <= 6; n++) toasts.show(`aviso ${n}`, 'error', 0);
    expect(toasts.toasts().map((toast) => toast.message)).toEqual([1, 2, 3, 4, 5, 6].slice(-visible).map((n) => `aviso ${n}`));
  });
});
