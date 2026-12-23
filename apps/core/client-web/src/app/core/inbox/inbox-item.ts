import type { Destination } from '@virtex/shared/types';

/** Algo que espera a esta persona, ya compuesto en su idioma. */
export interface InboxItem {
  id: string;
  /** El nombre del documento o de la tarea. */
  title: string;
  /** Por qué está aquí, en una línea. */
  detail?: string;
  /** Desde cuándo espera, o para cuándo vence. Ya formateado. */
  when?: string;
  /** Vencido. Se lee como tal y no solo por el color. */
  overdue?: boolean;
  /** La cifra que decide —un importe—, ya formateada. */
  amount?: string;
  /** A dónde lleva el título. Ausente cuando el elemento se resuelve aquí mismo. */
  link?: unknown[] | string | Destination | null;
  /** Lo que lo resuelve en otra pantalla: cobrar una factura vencida. Solo se ofrece a quien puede abrirla. */
  action?: InboxAction;
}

export interface InboxAction {
  labelKey: string;
  destination: Destination;
}

/** Un tramo de la bandeja: aprobaciones, tareas, avisos. */
export interface InboxSection {
  /** Clave i18n del encabezado. */
  labelKey: string;
  items: InboxItem[];
  /** Cuántos hay en total, cuando `items` trae solo los primeros. */
  total?: number;
  /** No se pudo leer todo lo de este tramo: puede haber más, y no se dice que esté al día. */
  incomplete?: boolean;
}
