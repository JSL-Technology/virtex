import { Injectable, Logger } from '@nestjs/common';
import type { ModuleInbox } from '@virtex/shared/types';
import { hasPermission } from '@virtex/shared/util-auth';

import {
  INBOX_ITEM_LIMIT,
  InboxAnswer,
  InboxQueue,
  ModuleInboxPort,
} from '../shared/inbox/module-inbox.port';
import { ModuleInboxRegistry } from '../shared/inbox/module-inbox.registry';
import type { Viewer } from '../shared/viewer';

/**
 * La bandeja, por módulo, de quien pregunta.
 *
 * Pregunta a cada módulo por lo suyo y devuelve la lista. No sabe qué es un asiento en borrador ni
 * una factura vencida, y no debe saberlo: eso es de quien lo modela. Lo que decide aquí es lo que
 * cruza módulos: a quién se le pregunta por cada cola —a quien tiene los permisos que declara— y el
 * ORDEN, lo que lleva más tiempo bloqueado primero.
 *
 * ## Una cola caída no vacía la bandeja, ni se calla
 *
 * Si una cola falla, las demás siguen, y su módulo viaja con `complete: false`. Antes viajaba con
 * cuenta cero y se quitaba de la lista: la pantalla decía «no tienes nada pendiente» de un módulo al
 * que nadie había podido preguntar.
 */
@Injectable()
export class ModuleInboxService {
  private readonly logger = new Logger(ModuleInboxService.name);

  constructor(private readonly registry: ModuleInboxRegistry) {}

  async forViewer(viewer: Viewer): Promise<ModuleInbox[]> {
    const inboxes = await Promise.all(this.registry.all().map((module) => this.askModule(module, viewer)));

    return inboxes
      .filter((inbox) => inbox.count > 0 || !inbox.complete)
      .sort((a, b) => {
        // Entre dos módulos, va primero el que tiene la cosa más antigua esperando. Ordenar por
        // cuenta pondría arriba al que más ruido hace, no al que más tiempo lleva parado.
        const oldest = (inbox: ModuleInbox) => inbox.items[0]?.blockedSince ?? '9999';
        return oldest(a).localeCompare(oldest(b));
      });
  }

  private async askModule(module: ModuleInboxPort, viewer: Viewer): Promise<ModuleInbox> {
    const theirs = module.queues.filter((queue) => hasPermission([...viewer.permissions], [...queue.permissions]));
    const answers = await Promise.all(theirs.map((queue) => this.askQueue(queue, viewer)));
    const answered = answers.filter((answer): answer is InboxAnswer => answer !== null);

    return {
      moduleId: module.moduleId,
      count: answered.reduce((sum, answer) => sum + answer.count, 0),
      items: answered
        .flatMap((answer) => answer.items)
        .sort((a, b) => a.blockedSince.localeCompare(b.blockedSince))
        .slice(0, INBOX_ITEM_LIMIT),
      complete: answered.length === answers.length,
    };
  }

  private async askQueue(queue: InboxQueue, viewer: Viewer): Promise<InboxAnswer | null> {
    try {
      return await queue.pending(viewer);
    } catch (error) {
      this.logger.error(
        { event: 'module_inbox_failed', queue: queue.id, organizationId: viewer.organizationId },
        `La cola «${queue.id}» no pudo calcularse: ${(error as Error).message}`,
      );
      return null;
    }
  }
}
