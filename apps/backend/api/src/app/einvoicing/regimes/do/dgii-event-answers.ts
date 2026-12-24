import { dgiiMessages } from './dgii-error-message';
import { dgiiVerdict } from './dgii-estado';

/**
 * What the DGII answered to a declaration ABOUT documents, in the `estado` words of the rest of its
 * services (`dgiiVerdict` reads them).
 *
 * These two services answer in their own shape, and neither shape carries one of those words
 * (*Descripción Técnica Servicios DGII*):
 *
 * - «Recepción de aprobación comercial» (pág. 33–34): `{ mensaje: [], estado, codigo }`, where the
 *   states are «Aprobación comercial aprobada (1)» and «Aprobación comercial rechazada (2)»;
 * - «Anulación de e-NCF» (pág. 36–37): `{ rnc, codigo, nombre, mensajes: [] }`, with no state at all
 *   and no published meaning for `codigo`: what happened is in its messages.
 *
 * Read as if they answered like a document's reception, a refusal was recorded as sent, and the
 * person was told that the DGII had what it had turned away (QA-16).
 */

/** The answer to a commercial approval; its own words where the documented ones are not in it. */
export function commercialApprovalEstado(answer: unknown): string | undefined {
  const estado = field(answer, 'estado');
  if (estado && dgiiVerdict(estado) !== 'PENDING') return estado;
  if (/rechazad/i.test(estado ?? '')) return 'Rechazado';
  if (/aprobad|aceptad/i.test(estado ?? '')) return 'Aceptado';
  switch (field(answer, 'codigo')) {
    case '1':
      return 'Aceptado';
    case '2':
      return 'Rechazado';
    default:
      return estado ?? undefined;
  }
}

/** Whether the DGII could not process the approval and asks for it again: neither taken nor refused. */
export function asksToSendAgain(messages: readonly string[]): boolean {
  return messages.some((message) => /favor\s+intentar\s+nuevamente/i.test(message));
}

/** The answer to an annulment of a range; undefined where its messages are none of the published ones. */
export function rangeVoidEstado(answer: unknown): string | undefined {
  const said = [field(answer, 'nombre') ?? '', ...dgiiMessages(answer)];
  const says = (pattern: RegExp) => said.some((text) => pattern.test(text));
  if (says(/anuladas?\s+correctamente/i)) {
    // «Con excepción de las secuencias del detalle»: part of the stretch was not annulled.
    return says(/con\s+excepci[oó]n/i) ? 'Aceptado Condicional' : 'Aceptado';
  }
  if (
    says(/no\s+fue\s+posible\s+anular|han\s+sido\s+utilizadas/i) ||
    says(/no\s+(?:es\s+)?v[aá]lid[oa]/i) ||
    says(/es\s+mayor\s+al/i) ||
    says(/no\s+est[aá]\s+delegado/i) ||
    says(/rechazad/i)
  ) {
    return 'Rechazado';
  }
  if (says(/aceptad|\banulad[oa]s?\b/i)) return 'Aceptado';
  const estado = field(answer, 'estado');
  return estado ?? undefined;
}

/** One field of a JSON answer, whatever the case of its name, as text; null where it is not there. */
function field(answer: unknown, name: string): string | null {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return null;
  const record = answer as Record<string, unknown>;
  const key = Object.keys(record).find((candidate) => candidate.toLowerCase() === name);
  const value = key === undefined ? null : record[key];
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
