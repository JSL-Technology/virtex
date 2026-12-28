import { Logger } from '@nestjs/common';
import type { InboxItem } from '@virtex/shared/types';

import { INBOX_ITEM_LIMIT, InboxQueue, ModuleInboxPort } from '../shared/inbox/module-inbox.port';
import { ModuleInboxRegistry } from '../shared/inbox/module-inbox.registry';
import type { Permission } from '../shared/permissions';
import type { Viewer } from '../shared/viewer';
import { ModuleInboxService } from './module-inbox.service';

/**
 * De la bandeja depende que alguien sepa qué tiene que hacer hoy. Cuatro propiedades: pregunta por
 * cada cola solo a quien puede resolverla, ordena por lo que lleva más tiempo parado, una cola caída
 * no vacía las demás, y tampoco se hace pasar por una cola vacía.
 */
describe('ModuleInboxService', () => {
  const viewer = (permissions: string[]): Viewer => ({ organizationId: 'org-1', userId: 'user-1', permissions, branches: null });
  const EVERYTHING = viewer(['*']);

  const item = (blockedSince: string): InboxItem => ({ id: blockedSince, titleKey: 'inbox.test', destination: { type: 'approval_request' }, blockedSince });

  const queue = (permissions: [Permission, ...Permission[]], count: number, items: InboxItem[] = []): InboxQueue & { pending: jest.Mock } => ({
    id: 'test',
    permissions,
    pending: jest.fn().mockResolvedValue({ count, items }),
  });
  const broken = (): InboxQueue => ({
    id: 'broken',
    permissions: ['invoices:view'],
    pending: jest.fn().mockRejectedValue(new Error('la consulta se rompió')),
  });

  const inboxOf = (modules: Record<string, InboxQueue[]>) => {
    const registry = new ModuleInboxRegistry();
    for (const [moduleId, queues] of Object.entries(modules)) registry.register({ moduleId, queues } as ModuleInboxPort);
    return new ModuleInboxService(registry);
  };

  beforeEach(() => jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it('no pregunta por una cola a quien no puede resolverla', async () => {
    const overdue = queue(['invoices:view'], 3, [item('2026-05-01')]);
    const drafts = queue(['invoices:view', 'invoices:edit'], 2, [item('2026-04-01')]);
    const service = inboxOf({ ventas: [overdue, drafts] });

    expect(await service.forViewer(viewer(['products:view']))).toEqual([]);
    expect(overdue.pending).not.toHaveBeenCalled();

    // Quien puede ver y no editar: las vencidas sí son asunto suyo, los borradores no.
    const [ventas] = await service.forViewer(viewer(['invoices:view']));
    expect(ventas.count).toBe(3);
    expect(drafts.pending).not.toHaveBeenCalled();

    const [todo] = await service.forViewer(viewer(['invoices:*']));
    expect(todo.count).toBe(5);
  });

  it('le dice a cada cola quién mira y con qué sucursales', async () => {
    const overdue = queue(['invoices:view'], 0);
    const seller: Viewer = { ...viewer(['invoices:view']), branches: ['branch-1'] };
    await inboxOf({ ventas: [overdue] }).forViewer(seller);
    expect(overdue.pending).toHaveBeenCalledWith(seller);
  });

  it('mezcla las colas de un módulo por lo que lleva más tiempo esperando, y trae las primeras hasta el tope', async () => {
    const days = Array.from({ length: INBOX_ITEM_LIMIT + 4 }, (_, at) => new Date(Date.UTC(2026, 0, 1 + at)).toISOString().slice(0, 10));
    const service = inboxOf({
      ventas: [
        queue(['invoices:view'], 40, days.filter((_, at) => at % 2 === 0).map(item)),
        queue(['invoices:view'], 50, days.filter((_, at) => at % 2 === 1).map(item)),
      ],
    });
    const [ventas] = await service.forViewer(EVERYTHING);
    expect(ventas.count).toBe(90);
    expect(ventas.items.map((i) => i.id)).toEqual(days.slice(0, INBOX_ITEM_LIMIT));
  });

  it('pone primero el módulo con la cosa más antigua esperando, no el que más tiene', async () => {
    const service = inboxOf({
      ventas: [queue(['invoices:view'], 50, [item('2026-09-01')])],
      contabilidad: [queue(['accounting:view'], 2, [item('2026-01-15')])],
    });
    // Ordenar por cuenta pondría arriba al que más ruido hace; el coste de una cosa parada crece
    // con lo que lleva parada.
    expect((await service.forViewer(EVERYTHING)).map((inbox) => inbox.moduleId)).toEqual(['contabilidad', 'ventas']);
  });

  it('no muestra los módulos sin nada pendiente', async () => {
    const service = inboxOf({ ventas: [queue(['invoices:view'], 0)], compras: [queue(['accounts_payable:view'], 3, [item('2026-05-01')])] });
    expect((await service.forViewer(EVERYTHING)).map((inbox) => inbox.moduleId)).toEqual(['compras']);
  });

  it('una cola que falla no vacía las demás, y su módulo dice que falta algo', async () => {
    const service = inboxOf({
      ventas: [broken(), queue(['invoices:view'], 4, [item('2026-03-01')])],
      compras: [queue(['accounts_payable:view'], 1, [item('2026-04-01')])],
    });
    // Un 500 aquí dejaría a la persona sin saber qué tiene que hacer hoy, por una consulta.
    const inboxes = await service.forViewer(EVERYTHING);
    expect(inboxes.map(({ moduleId, count, complete }) => ({ moduleId, count, complete }))).toEqual([
      { moduleId: 'ventas', count: 4, complete: false },
      { moduleId: 'compras', count: 1, complete: true },
    ]);
  });

  it('un módulo al que no se pudo preguntar viaja, en vez de desaparecer como si no tuviera nada', async () => {
    expect(await inboxOf({ ventas: [broken()] }).forViewer(EVERYTHING)).toEqual([
      { moduleId: 'ventas', count: 0, items: [], complete: false },
    ]);
  });

  it('dos proveedores del mismo módulo serían dos números para la misma insignia', () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const registry = new ModuleInboxRegistry();
    registry.register({ moduleId: 'ventas', queues: [] } as ModuleInboxPort);
    registry.register({ moduleId: 'ventas', queues: [] } as ModuleInboxPort);
    expect(registry.all()).toHaveLength(1);
  });

  it('sin ningún módulo registrado devuelve una bandeja vacía, no un error', async () => {
    expect(await inboxOf({}).forViewer(EVERYTHING)).toEqual([]);
  });
});
