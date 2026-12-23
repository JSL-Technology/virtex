import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { DialogService } from '../services/dialog.service';
import { NotificationService } from '../services/notification';
import { ConsequencesService } from './consequences.service';

/**
 * Auditoría V-31: el nivel de aviso de una acción se declara una vez, y la pantalla no puede ejecutarla sin
 * que la persona sepa qué va a pasar.
 */
describe('ConsequencesService', () => {
  let dialog: { confirm: jest.Mock; prompt: jest.Mock };
  let notifications: { showSuccess: jest.Mock; showHttpError: jest.Mock };
  let service: ConsequencesService;

  beforeEach(() => {
    dialog = { confirm: jest.fn().mockResolvedValue(true), prompt: jest.fn().mockResolvedValue('  Pedido por error  ') };
    notifications = { showSuccess: jest.fn(), showHttpError: jest.fn() };
    TestBed.configureTestingModule({
      providers: [
        { provide: DialogService, useValue: dialog },
        { provide: NotificationService, useValue: notifications },
      ],
    });
    service = TestBed.inject(ConsequencesService);
  });

  it('pregunta con el texto, los datos y el tono que declara el catálogo', async () => {
    const consent = await service.ask('delete_tax', { name: 'ITBIS 18%' });
    expect(consent?.action).toBe('delete_tax');
    expect(dialog.confirm).toHaveBeenCalledWith({
      title: 'consequences.delete_tax.title',
      message: 'consequences.delete_tax.message',
      messageParams: { name: 'ITBIS 18%' },
      confirmText: 'consequences.delete_tax.confirm',
      cancelText: 'common.go_back',
      variant: 'danger',
    });
  });

  it('si la persona dice que no, no hay consentimiento', async () => {
    dialog.confirm.mockResolvedValue(false);
    expect(await service.ask('delete_tax', { name: 'ITBIS 18%' })).toBeNull();
    dialog.prompt.mockResolvedValue(null);
    expect(await service.ask('cancel_order', { number: 'OC-7' })).toBeNull();
  });

  it('pide el motivo con su mínimo y lo entrega sin espacios sobrantes', async () => {
    const consent = await service.ask('void_supplier_bill', { number: 'F-12' });
    expect(consent?.reason).toBe('Pedido por error');
    expect(dialog.prompt).toHaveBeenCalledWith(
      expect.objectContaining({ minLength: 10, placeholder: 'consequences.void_supplier_bill.reason', tooShortParams: { count: 10 } }),
    );
  });

  it('usa otra frase cuando la situación cambia lo que va a pasar', async () => {
    await service.ask('run_replenishment', {}, 'submits');
    expect(dialog.confirm.mock.calls[0][0].message).toBe('consequences.run_replenishment.message_submits');
  });

  it('lo que tiene vuelta se ejecuta al momento, y el aviso ofrece deshacerlo', async () => {
    const run = jest.fn(() => of({ number: 'REQ-3' }));
    const undo = jest.fn(() => of({ number: 'REQ-3' }));
    const changed = jest.fn();

    const done = await service.undoable('submit_requisition', { run, undo, says: ({ number }) => ({ number }), changed, failed: 'x' });

    expect(done).toBe(true);
    expect(dialog.confirm).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ action: 'submit_requisition' }));
    const [key, shown, action] = notifications.showSuccess.mock.calls[0];
    expect([key, shown, action.labelKey]).toEqual(['consequences.submit_requisition.done', { number: 'REQ-3' }, 'common.undo']);
    expect(undo).not.toHaveBeenCalled();

    action.handler();
    await new Promise(process.nextTick);
    expect(undo).toHaveBeenCalledWith({ number: 'REQ-3' }, expect.anything());
    expect(notifications.showSuccess).toHaveBeenLastCalledWith('consequences.submit_requisition.undone', { number: 'REQ-3' });
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('si no se pudo hacer, dice por qué y no ofrece deshacer nada', async () => {
    const error = new Error('409');
    const steps = { run: () => throwError(() => error), undo: jest.fn(), says: () => ({ number: 'REQ-3' }), changed: jest.fn(), failed: 'x' };

    expect(await service.undoable('submit_requisition', steps)).toBe(false);
    expect(notifications.showHttpError).toHaveBeenCalledWith(error, 'x');
    expect(notifications.showSuccess).not.toHaveBeenCalled();
    expect(steps.changed).not.toHaveBeenCalled();
  });

  it('si el servidor ya no deja deshacer, lo dice y no finge que volvió', async () => {
    const error = new Error('Ya la aprobaron');
    const changed = jest.fn();
    await service.undoable('submit_requisition', { run: () => of(1), undo: () => throwError(() => error), says: () => ({ number: 'REQ-3' }), changed, failed: 'x' });
    notifications.showSuccess.mock.calls[0][2].handler();
    await new Promise(process.nextTick);
    expect(notifications.showHttpError).toHaveBeenCalledWith(error, 'common.undo_failed');
    expect(notifications.showSuccess).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledTimes(1);
  });
});
