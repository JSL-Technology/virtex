import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { TranslateService, TranslateStore, provideMissingTranslationHandler } from '@ngx-translate/core';
import { LocaleStore, VirtexMissingTranslationHandler, VirtexTranslateStore } from '@virtex/shared/ui-i18n';
import { SafeDeleteService, SafeDeleteOptions } from './safe-delete.service';
import { DialogService } from './dialog.service';
import { NotificationService } from './notification';
import { AuthService } from './auth';
import { ConsequencesService } from '../consequences/consequences.service';

/** A delete is offered only when it can succeed; otherwise the reader learns why (QA A-08). */
describe('SafeDeleteService', () => {
  let dialog: { confirm: jest.Mock; alert: jest.Mock };
  let notifications: { showSuccess: jest.Mock; showHttpError: jest.Mock };
  let service: SafeDeleteService;
  let held: string[];

  const words: Record<string, string> = {
    'common.dependents.invoices': 'facturas',
    'common.dependents.invoices_one': 'factura',
    'common.dependents.quotes': 'cotizaciones',
    'common.dependents.quotes_one': 'cotización',
    // One without a singular of its own: its label is all there is to say.
    'common.dependents.payments': 'pagos',
  };

  beforeEach(() => {
    held = ['customers:delete', 'customers:edit'];
    dialog = { confirm: jest.fn().mockResolvedValue(true), alert: jest.fn().mockResolvedValue(undefined) };
    notifications = { showSuccess: jest.fn(), showHttpError: jest.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideMissingTranslationHandler(VirtexMissingTranslationHandler),
        VirtexTranslateStore,
        { provide: TranslateStore, useExisting: VirtexTranslateStore },
        SafeDeleteService,
        { provide: AuthService, useValue: { hasPermissions: (asked: string[]) => asked.every((one) => held.includes(one)) } },
        { provide: DialogService, useValue: dialog },
        { provide: NotificationService, useValue: notifications },
      ],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', words);
    translate.setFallbackLang('es');
    translate.use('es');
    TestBed.inject(LocaleStore).setLanguage('es');
    service = TestBed.inject(SafeDeleteService);
  });

  const options = (over: Partial<SafeDeleteOptions<'delete_customer'>> = {}): SafeDeleteOptions<'delete_customer'> => ({
    ask: () => TestBed.inject(ConsequencesService).ask('delete_customer', { name: 'Ferretería Central' }),
    name: 'Ferretería Central',
    check: () => of({ dependents: [] }),
    remove: jest.fn(() => of(undefined)),
    keys: {
      deleted: 'd', deleteFailed: 'f',
      blockedTitle: 'bt', blockedMessage: 'bm', deactivated: 'da',
    },
    ...over,
  });

  it('borra lo que nada usa, tras la confirmación normal', async () => {
    const opts = options();
    expect(await service.run(opts)).toBe('deleted');
    expect(opts.remove).toHaveBeenCalledWith(expect.objectContaining({ action: 'delete_customer' }));
    expect(dialog.confirm.mock.calls[0][0]).toMatchObject({ title: 'consequences.delete_customer.title', variant: 'danger' });
  });

  it('nombra uno solo con su etiqueta cuando el catálogo no tiene su singular', async () => {
    await service.run(options({ check: () => of({ dependents: [{ label: 'common.dependents.payments', count: 1 }] }), deactivate: { permission: 'customers:edit', run: jest.fn(() => of(undefined)) } }));
    expect(dialog.confirm.mock.calls[0][0].messageParams.summary).toBe('1 pagos');
  });

  it('no ofrece borrar lo que usan documentos: nombra cuáles y ofrece desactivar', async () => {
    const deactivate = jest.fn(() => of(undefined));
    const opts = options({
      check: () => of({ dependents: [{ label: 'common.dependents.invoices', count: 2 }, { label: 'common.dependents.quotes', count: 1 }] }),
      deactivate: { permission: 'customers:edit', run: deactivate },
    });

    expect(await service.run(opts)).toBe('deactivated');
    expect(opts.remove).not.toHaveBeenCalled();
    expect(dialog.confirm.mock.calls[0][0].messageParams.summary).toBe('2 facturas y 1 cotización');
    expect(deactivate).toHaveBeenCalled();
  });

  /** Deactivating is an edit: whoever may delete but not edit was offered a step the API refuses (V-06). */
  it('a quien puede borrar pero no editar le explica qué lo usa y no le ofrece desactivarlo', async () => {
    held = ['customers:delete'];
    const deactivate = jest.fn(() => of(undefined));
    const opts = options({
      check: () => of({ dependents: [{ label: 'common.dependents.invoices', count: 1 }] }),
      deactivate: { permission: 'customers:edit', run: deactivate },
    });

    expect(await service.run(opts)).toBe('cancelled');
    expect(dialog.confirm).not.toHaveBeenCalled();
    expect(dialog.alert.mock.calls[0][0].message).toBe('[[common.record_in_use]]');
    expect(deactivate).not.toHaveBeenCalled();
    expect(opts.remove).not.toHaveBeenCalled();
  });

  it('sin estado inactivo, solo explica (sin un «Cancelar» que no cancela nada)', async () => {
    const opts = options({ check: () => of({ dependents: [{ label: 'common.dependents.invoices', count: 1 }] }) });

    expect(await service.run(opts)).toBe('cancelled');
    expect(dialog.alert).toHaveBeenCalled();
    expect(opts.remove).not.toHaveBeenCalled();
  });

  it('si el borrado falla, enseña el motivo del servidor', async () => {
    const error = new Error('409');
    const opts = options({ remove: () => throwError(() => error) });

    expect(await service.run(opts)).toBe('cancelled');
    expect(notifications.showHttpError).toHaveBeenCalledWith(error, 'f', { name: 'Ferretería Central' });
  });
});
