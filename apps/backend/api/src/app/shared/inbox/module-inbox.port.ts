import type { InboxItem, ModuleInbox } from '@virtex/shared/types';

import type { Permission } from '../permissions';
import type { Viewer } from '../viewer';

export type { InboxItem, ModuleInbox };

/**
 * Lo que un módulo tiene BLOQUEADO, contado por él mismo.
 *
 * ## Por qué un puerto y no una consulta central
 *
 * «Qué está pendiente en Contabilidad» solo lo sabe Contabilidad: un asiento en borrador, un
 * periodo que debió cerrarse, una conciliación a medias. Una consulta central tendría que conocer
 * las tablas de los diez módulos —justo lo que `verify:boundaries` existe para impedir— y se
 * quedaría atrás en cuanto uno cambiara su modelo.
 *
 * Con un puerto, la bandeja se DERIVA: el módulo que lo implementa aparece, el que no, no aparece.
 * Es la misma disciplina que el manifiesto de módulos en el cliente, donde la lista de páginas no
 * se mantiene a mano porque son las páginas.
 *
 * ## Por qué vive en plataforma
 *
 * `ALLOWED_DEPENDENCIES` dice que Reportes —dueño de la bandeja— solo puede depender de
 * plataforma, identidad y configuración. Si el puerto viviera en `my-work`, Contabilidad tendría
 * que importar Reportes para implementarlo y la flecha apuntaría al revés de como se extrae un
 * módulo. Con el puerto aquí, cada módulo se registra solo y la bandeja no conoce a ninguno.
 *
 * ## Por qué una cola declara su permiso y no lo comprueba
 *
 * La bandeja la pide cualquiera que haya entrado, y contestaba lo mismo a todos: quien solo podía
 * ver productos leía los números de las facturas vencidas y de los asientos en borrador. El permiso
 * es ahora parte del tipo, así que una cola sin él no compila, y lo aplica un solo sitio
 * (`ModuleInboxService`). La sucursal llega en `viewer`, por la misma razón que en las listas.
 */

/** Lo que una cola contesta: cuántas cosas esperan y las primeras, en orden. */
export interface InboxAnswer {
  count: number;
  items: InboxItem[];
}

/**
 * Una cola de trabajo: una sola clase de cosa que espera, y quién puede resolverla.
 *
 * Cuenta y además enumera porque el contador va al riel y las entradas a la bandeja. Dos consultas
 * distintas darían dos respuestas distintas en el momento en que una se cacheara y la otra no.
 */
export interface InboxQueue {
  /** Para el registro de errores: `ventas.overdue`. */
  readonly id: string;
  /**
   * TODOS los que hacen falta para resolver esta cola, no solo para verla. Un borrador que no puedes
   * terminar no es trabajo tuyo, y su enlace acabaría en un rechazo.
   */
  readonly permissions: readonly [Permission, ...Permission[]];
  pending(viewer: Viewer): Promise<InboxAnswer>;
}

export abstract class ModuleInboxPort {
  /** El módulo del que habla este proveedor: el mismo id que su manifiesto en el cliente. */
  abstract readonly moduleId: string;
  abstract readonly queues: readonly InboxQueue[];
}

/**
 * Cuántas entradas trae cada módulo como mucho: las que más llevan esperando. `count` dice cuántas
 * hay en total, y la bandeja lo dice cuando no caben. Eran cinco, y con treinta y siete pendientes la
 * insignia del riel decía 37 y la bandeja titulaba «5».
 */
export const INBOX_ITEM_LIMIT = 25;

/**
 * The title of a document that may not have its number yet. Beside it go the counterparty, the amount
 * and the date, so a draft needs no made-up name: it read «Factura de proveedor 2026-12-26 · DOP
 * 2300.00 en borrador», a machine's date and amount in the first line of the first page (V-14).
 */
export function inboxTitle(number: string | null | undefined, titleKey: string, unnumberedKey: string): Pick<InboxItem, 'titleKey' | 'titleParams'> {
  return number ? { titleKey, titleParams: { number } } : { titleKey: unnumberedKey, titleParams: {} };
}
