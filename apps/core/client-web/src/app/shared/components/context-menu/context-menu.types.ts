import type { RequiredPermission } from '@virtex/shared/types';
import type { LucideIconData } from 'lucide-angular';
import type { KeyChord } from '../../../core/keyboard/keyboard-shortcuts';

/**
 * Qué se hizo clic. El motor es genérico: una fila de tabla, el cromo/vacío de la tabla, una celda
 * o —a futuro— la barra lateral o un texto seleccionado. El contenido del menú se resuelve a partir
 * de este contexto, que es lo que hace que «qué puedo hacer con esto» dependa de dónde se hizo clic.
 */
export type MenuContextKind = 'row' | 'table' | 'cell' | 'document' | 'empty';

export interface MenuContext<E = unknown> {
  readonly kind: MenuContextKind;
  /** La entidad bajo el cursor, si la hay (la fila). */
  readonly entity?: E;
  /** Nunca vacío cuando hay fila: por defecto `[entity]`. Varias → acciones en lote. */
  readonly selection: readonly E[];
  /** El evento que abrió el menú: da la posición y los modificadores. */
  readonly event: MouseEvent | KeyboardEvent;
}

/** Una etiqueta traducible con parámetros, p.ej. «Eliminar {{n}}». */
export interface MenuLabel {
  key: string;
  params?: Record<string, unknown>;
}

/**
 * Por qué el ESTADO del registro impide una acción ahora (auditoría V-06).
 *
 * Con `statuses` basta casi siempre: los estados en los que sí se puede, por su clave. El motor los
 * nombra en el idioma de quien lee —«Se puede en estado Enviada o Recibida en parte»— y la página no
 * redacta un motivo por acción. `key` es para lo que no es un estado: «No queda nada por facturar».
 */
export type MenuBlock = MenuLabel | { statuses: readonly string[] };

/**
 * El motivo de una acción que solo se puede en algunos estados, o `null` si el actual es uno de ellos.
 *
 *     blocked: () => onlyInStatus(this.status(), ['DRAFT'], 'purchasing.orders.status_label.')
 */
export function onlyInStatus<S extends string>(current: S | null | undefined, allowed: readonly S[], labelPrefix: string): MenuBlock | null {
  if (current && allowed.includes(current)) return null;
  return { statuses: allowed.map((status) => labelPrefix + status) };
}

/**
 * Una acción declarativa. El motor la pinta y la filtra; nunca sabe qué hace: eso lo decide `run`,
 * que es dueño de su confirmación (modal) y su feedback (toast). Así una tabla nueva declara sus
 * operaciones como DATOS y no reimplementa el menú.
 */
export interface MenuItem<C extends MenuContext = MenuContext> {
  id: string;
  /** Clave i18n, o función para un label dinámico dependiente del contexto. */
  label: string | ((ctx: C) => MenuLabel | string);
  /**
   * Text already in the reader's language, shown as it is instead of `label`: the name of a control
   * the screen rendered (a row's own «Eliminar»), which is not a catalogue key.
   */
  text?: string;
  icon?: LucideIconData;
  chord?: KeyChord;
  /** Se oculta si el usuario no tiene el/los permiso(s) (mismo criterio que `*appHasPermission`). */
  permission?: RequiredPermission | readonly RequiredPermission[];
  /** Pinta la acción como destructiva (eliminar). */
  danger?: boolean;
  /** Clave i18n de una aclaración que la etiqueta no alcanza a decir; la barra la muestra al pasar por encima. */
  hint?: string;
  /** El siguiente paso natural del documento: el botón destacado de su barra de acciones. */
  primary?: boolean;
  /**
   * No es de todos los días: en la barra de un documento vive dentro de «Más acciones» aunque se pueda
   * hacer ya. Lo diario lleva botón propio; ocho botones seguidos no los lee nadie.
   */
  occasional?: boolean;
  /** Un ítem con marca de verificación (p.ej. una vista o un filtro activo). */
  checked?: (ctx: C) => boolean;
  visible?: (ctx: C) => boolean;
  disabled?: (ctx: C) => boolean;
  /**
   * El estado del registro no la deja ahora: se queda a la vista, desactivada y con el motivo.
   *
   * No es lo mismo que no tener permiso, que la oculta (`permission`). Quien no puede aprobar nunca
   * no gana nada viendo «Aprobar»; quien puede, pero todavía no, necesita saber qué falta.
   */
  blocked?: (ctx: C) => MenuBlock | null;
  submenu?: MenuItem<C>[];
  run?: (ctx: C) => void | Promise<void>;
}

/** Un grupo de ítems. El motor dibuja un separador entre secciones. */
export interface MenuSection<C extends MenuContext = MenuContext> {
  id: string;
  items: MenuItem<C>[];
}

/**
 * Lo que una página pasa a `[appTableMenu]`. Las acciones de tabla son estáticas; las de fila se
 * construyen al abrir, porque dependen de la entidad y de la selección vigente.
 */
export interface ListMenuConfig<E = unknown> {
  resource: string;
  /**
   * The relationship map's type for these items (`SALES_INVOICE`): each row then offers «Mapa de
   * relaciones», what the document's own screen offers, without leaving the list.
   */
  relationshipMapType?: string;
  table?: MenuSection<MenuContext<E>>[];
  row?: (ctx: MenuContext<E>) => MenuSection<MenuContext<E>>[];
}
