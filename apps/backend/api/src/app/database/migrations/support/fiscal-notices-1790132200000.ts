/**
 * How migration 1790132200000 (FiscalNoticesApartFromAuthorityWords, QA-25) tells the authority's
 * words from this application's own among the `messages` it found.
 *
 * Frozen with that migration: the texts below are the ones this application wrote into `messages`
 * until QA-25, as they were then — the catalogue's wording of the notices it appended, in each
 * language, and the prose its regimes wrote by hand. Never updated to the catalogue as it reads
 * later: a migration describes the data it found. Apart from the migration only so a test can drive
 * it (TypeORM instantiates every function a migration file exports).
 */

/** A submission as the migration reads it. */
export interface LegacySubmission {
  id: string;
  status: string;
  messages: unknown;
  trackingId: string | null;
  sentAt: Date | string | null;
  updatedAt: Date | string;
}

export interface LegacyNotice {
  messageKey: string;
  params: Record<string, unknown>;
  since: string;
  at: string;
  occurrences: number;
}

/**
 * The texts this application wrote into `messages`, as they were when it stopped doing so: the
 * catalogue's wording in each language of the notices it appended, and the prose its regimes wrote
 * by hand. `{{name}}` stands for the data the text carried.
 */
const OWN_TEXTS: ReadonlyArray<{ key: string; texts: string[] }> = [
  { key: "einvoicing.authority_exchange_suspended", texts: ["El intercambio con la autoridad está suspendido en el ambiente {{environment}}: rechazó las credenciales de la empresa. Corrige la delegación o el certificado y reanúdalo desde Configuración fiscal; el documento se enviará entonces.", "The exchange with the authority is suspended in the {{environment}} environment: it refused the company's credentials. Fix the delegation or the certificate and resume it from Fiscal settings; the document will be sent then.", "O intercâmbio com a autoridade está suspenso no ambiente {{environment}}: ela recusou as credenciais da empresa. Corrija a delegação ou o certificado e retome-o nas Configurações fiscais; o documento será enviado então."] },
  { key: "einvoicing.note_awaits_modified_document", texts: ["La nota espera a que la autoridad fiscal acepte el comprobante que modifica ({{document}}): se envía en cuanto lo acepte. Si ese comprobante quedó con error o sin transmitir, resuélvelo primero.", "The note waits for the tax authority to accept the document it modifies ({{document}}): it is sent as soon as that one is accepted. If that document was left in error or untransmitted, resolve it first.", "A nota aguarda que a autoridade fiscal aceite o comprovante que ela modifica ({{document}}): é enviada assim que ele for aceito. Se esse comprovante ficou com erro ou sem transmissão, resolva-o primeiro."] },
  { key: "einvoicing.submission_environment_changed", texts: ["Este documento se envió al ambiente {{sentTo}} y la empresa está ahora en {{current}}: no se reenvía a otro ambiente. Revísalo; si debía tener efecto fiscal, emite un documento nuevo en el ambiente actual.", "This document was sent to the {{sentTo}} environment and the company is now in {{current}}: it is not sent to another environment. Review it; if it was meant to have fiscal effect, issue a new document in the current environment.", "Este documento foi enviado ao ambiente {{sentTo}} e a empresa está agora em {{current}}: ele não é reenviado a outro ambiente. Revise-o; se devia ter efeito fiscal, emita um novo documento no ambiente atual."] },
  { key: "einvoicing.sealed_payload_tampered", texts: ["El documento sellado guardado no coincide con su huella digital: no se transmite. Requiere revisión inmediata.", "The stored sealed document does not match its digest: it is not transmitted. It requires immediate review.", "O documento selado armazenado não corresponde à sua impressão digital: não é transmitido. Requer revisão imediata."] },
  { key: "einvoicing.note_modifies_rejected_document", texts: ["La nota no se envía: el comprobante que modifica ({{document}}) fue rechazado por la autoridad fiscal y no es válido. Corrige y reemite ese comprobante, o anúlalo; la nota debe modificar un comprobante válido.", "The note is not sent: the document it modifies ({{document}}) was rejected by the tax authority and is not valid. Correct and reissue that document, or annul it; the note must modify a valid document.", "A nota não é enviada: o comprovante que ela modifica ({{document}}) foi rejeitado pela autoridade fiscal e não é válido. Corrija e reemita esse comprovante, ou anule-o; a nota deve modificar um comprovante válido."] },
  { key: "einvoicing.submission_has_no_handle_to_query", texts: ["El documento figura como enviado pero no tiene identificador con el que consultar su estado ante la autoridad. Requiere revisión manual.", "The document is marked as sent but has no identifier to query its status with the authority. It needs manual review.", "O documento consta como enviado, mas não tem identificador para consultar seu status junto à autoridade. Requer revisão manual."] },
  { key: "einvoicing.submission_retransmission_authorized", texts: ["Reenvío autorizado expresamente por una persona: {{reason}}", "Resending explicitly authorized by a person: {{reason}}", "Reenvio autorizado expressamente por uma pessoa: {{reason}}"] },
  { key: "einvoicing.submission_tracking_id_recorded", texts: ["Identificador {{trackingId}} de la autoridad registrado a mano: {{reason}}. Se confirmará con la autoridad antes de darlo por bueno.", "Authority handle {{trackingId}} recorded by hand: {{reason}}. It will be confirmed with the authority before it is relied on.", "Identificador {{trackingId}} da autoridade registrado manualmente: {{reason}}. Será confirmado com a autoridade antes de ser considerado válido."] },
  { key: "einvoicing.submission_verdict_overdue", texts: ["La autoridad no ha dado un veredicto tras {{polls}} consultas. Ya no se consulta automáticamente: revísalo en el portal de la autoridad o pide otra consulta.", "The authority has given no verdict after {{polls}} queries. It is no longer queried automatically: check it on the authority's portal or ask for another query.", "A autoridade não deu um veredito após {{polls}} consultas. Ele não é mais consultado automaticamente: verifique-o no portal da autoridade ou peça outra consulta."] },
  { key: "einvoicing.submission_outcome_unknown_overdue", texts: ["El resultado de este documento ante la autoridad sigue sin conocerse después de {{hours}} horas. Requiere revisión.", "This document's outcome with the authority is still unknown after {{hours}} hours. It requires review.", "O resultado deste documento perante a autoridade continua desconhecido após {{hours}} horas. Requer revisão."] },
  { key: "einvoicing.transport.authority_not_contacted", texts: ["No se intentó contactar a la autoridad fiscal: la comunicación con autoridades está desactivada en este entorno. El documento queda pendiente de transmisión.", "The tax authority was not contacted: communication with authorities is switched off in this environment. The document is left pending transmission.", "A autoridade fiscal não foi contactada: a comunicação com autoridades está desativada neste ambiente. O documento fica pendente de transmissão."] },
  { key: "einvoicing.transport.authority_token_rejected", texts: ["La autoridad fiscal rechazó la sesión de autenticación. Se renueva y el documento se reintenta automáticamente.", "The tax authority refused the authentication session. It is renewed and the document is retried automatically.", "A autoridade fiscal recusou a sessão de autenticação. Ela é renovada e o documento é reenviado automaticamente."] },
  { key: "einvoicing.transport.authority_session_refused", texts: ["La autoridad fiscal rechazó dos veces la sesión de autenticación, también la que acababa de emitir. No es una caída: revisa que el ambiente de autenticación y el de envío sean el mismo (pruebas, certificación o producción). El documento no se envió y se reintenta cada hora.", "The tax authority refused the authentication session twice, including the one it had just issued. This is not an outage: check that authentication and submission use the same environment (test, certification or production). The document was not sent and is retried every hour.", "A autoridade fiscal recusou a sessão de autenticação duas vezes, inclusive a que acabara de emitir. Não é uma indisponibilidade: verifique se a autenticação e o envio usam o mesmo ambiente (testes, certificação ou produção). O documento não foi enviado e é reenviado a cada hora."] },
  { key: "einvoicing.transport.authority_unreachable", texts: ["No se pudo contactar a la autoridad fiscal. El documento queda pendiente y se reintenta automáticamente.", "The tax authority could not be reached. The document is left pending and is retried automatically.", "Não foi possível contactar a autoridade fiscal. O documento fica pendente e é reenviado automaticamente."] },
  { key: "einvoicing.do.cannot_reconcile_in_environment", texts: ["Un envío anterior de este documento pudo haber llegado a la DGII y este ambiente no ofrece ninguna consulta para comprobarlo. No se reenvía sin una decisión: verifica en el portal de la DGII si lo recibió y registra su Track ID, o autoriza expresamente el reenvío.", "An earlier send of this document may have reached the DGII and this environment offers no lookup to check it. It is not resent without a decision: check the DGII's portal for whether it was received and record its Track ID, or explicitly authorize resending it.", "Um envio anterior deste documento pode ter chegado à DGII e este ambiente não oferece consulta para verificar. Ele não é reenviado sem uma decisão: verifique no portal da DGII se foi recebido e registre seu Track ID, ou autorize expressamente o reenvio."] },
  { key: "einvoicing.do.duplicate_without_original", texts: ["La DGII respondió que ya tiene un documento con este e-NCF, pero no se pudo establecer cuál ni su estado. No es un rechazo de este documento y no se reenvía: verifica en el portal de la DGII y registra el Track ID que corresponda.", "The DGII answered that it already holds a document with this e-NCF, but which one, and its state, could not be established. It is not a rejection of this document and it is not resent: check the DGII's portal and record the matching Track ID.", "A DGII respondeu que já tem um documento com este e-NCF, mas não foi possível estabelecer qual nem seu estado. Não é uma rejeição deste documento e ele não é reenviado: verifique no portal da DGII e registre o Track ID correspondente."] },
  { key: "einvoicing.do.lookup_failed", texts: ["No se pudo consultar a la DGII si ya tiene este e-NCF. Como un envío anterior pudo haberle llegado, no se reenvía a ciegas: se volverá a consultar.", "The DGII could not be asked whether it already holds this e-NCF. Since an earlier send may have reached it, it is not resent blind: it will be asked again.", "Não foi possível consultar a DGII se ela já tem este e-NCF. Como um envio anterior pode tê-la alcançado, ele não é reenviado às cegas: será consultado novamente."] },
  { key: "einvoicing.do.lookup_inconclusive", texts: ["La DGII respondió la consulta sin decir si tiene este documento. No se reenvía: se volverá a consultar.", "The DGII answered the lookup without saying whether it holds this document. It is not resent: it will be asked again.", "A DGII respondeu à consulta sem dizer se tem este documento. Ele não é reenviado: será consultado novamente."] },
  { key: "einvoicing.do.send_outcome_unknown", texts: ["El envío a la DGII no terminó con una respuesta (tiempo agotado, conexión interrumpida o error del servidor) y pudo haberle llegado. No se reenvía a ciegas: primero se consultará qué tiene la DGII.", "The send to the DGII did not end with an answer (timeout, dropped connection or server error) and may have reached it. It is not resent blind: the DGII will first be asked what it holds.", "O envio à DGII não terminou com uma resposta (tempo esgotado, conexão interrompida ou erro do servidor) e pode tê-la alcançado. Ele não é reenviado às cegas: primeiro será consultado o que a DGII tem."] },
  { key: "einvoicing.transport.transmission_not_configured", texts: ["La transmisión de {{regime}} no está configurada para la empresa (Ajustes › Facturación electrónica); el documento queda construido y firmado, sin transmitir."] },
  { key: "einvoicing.transport.authority_not_contacted", texts: ["La comunicación con la autoridad fiscal está desactivada en este entorno (EXTERNAL_EFFECTS); el documento queda construido y firmado, sin transmitir.", "La comunicación con el PAC está desactivada en este entorno (EXTERNAL_EFFECTS); el documento queda construido y firmado, sin transmitir."] },
  { key: "einvoicing.mx.pac_not_configured", texts: ["El PAC de la empresa no está configurado (Ajustes › Facturación electrónica); el CFDI queda sellado, sin timbrar."] },
  { key: "einvoicing.mx.stamping_is_synchronous", texts: ["El timbrado es síncrono: consulta el UUID con tu PAC si la respuesta anterior se perdió."] },
  { key: "einvoicing.ec.received_awaiting_authorization", texts: ["Recibido por el SRI. La autorización se consulta por separado y es la que da efecto fiscal."] },
  { key: "einvoicing.do.adopted_existing_summary", texts: ["La DGII ya había recibido el resumen de este e-NCF ({{state}}); se adoptó en lugar de retransmitir."] },
  { key: "einvoicing.do.adopted_existing_submission", texts: ["La DGII ya había recibido este e-NCF (trackId {{trackingId}}); se adoptó en lugar de retransmitir."] },
  { key: "einvoicing.regime_not_configured", texts: ["{{regime}}: falta configurar {{missing}}"] },
];

/** What a transport library says of a failed request: never the authority's words. */
const TRANSPORT_TEXTS: readonly RegExp[] = [
  /^timeout of \d+ms exceeded$/,
  /^socket hang up$/,
  /^Request failed with status code \d+$/,
  /^(connect|read|write|getaddrinfo) E[A-Z_]+\b.*$/,
  /^E[A-Z_]{4,}$/,
  /^Network Error$/,
  /^aborted$/,
];

/** The statuses the authority never answered with: a document in one of them, never sent, heard nothing from it. */
const UNANSWERED = new Set(['PENDING', 'CONTINGENCY', 'ERROR', 'WITHDRAWN']);
/** The statuses after which nothing is pending: no notice is carried over onto them. */
const FINAL = new Set(['ACCEPTED', 'ACCEPTED_WITH_OBSERVATIONS', 'REJECTED', 'WITHDRAWN']);

interface OwnPattern {
  key: string;
  pattern: RegExp;
  names: string[];
}

const OWN_PATTERNS: readonly OwnPattern[] = OWN_TEXTS.flatMap(({ key, texts }) => texts.map((text) => patternOf(key, text)));

function patternOf(key: string, text: string): OwnPattern {
  const names: string[] = [];
  const source = text
    .split(/(\{\{\s*\w+\s*\}\})/)
    .map((part) => {
      const name = /^\{\{\s*(\w+)\s*\}\}$/.exec(part)?.[1];
      if (name) {
        names.push(name);
        return '(.*?)';
      }
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  return { key, pattern: new RegExp(`^${source}$`, 's'), names };
}

export function asLines(messages: unknown): string[] {
  return Array.isArray(messages) ? messages.filter((line): line is string => typeof line === 'string' && line.trim() !== '') : [];
}

/** Which of our notices a line is, with the data it carried; null for anyone else's words. */
export function ownNoticeOf(line: string): { messageKey: string; params: Record<string, unknown> } | null {
  if (/^einvoicing\.[a-z_.]+$/.test(line)) return { messageKey: line, params: {} };
  for (const own of OWN_PATTERNS) {
    const match = own.pattern.exec(line);
    if (match) return { messageKey: own.key, params: Object.fromEntries(own.names.map((name, index) => [name, match[index + 1]])) };
  }
  if (TRANSPORT_TEXTS.some((pattern) => pattern.test(line))) return { messageKey: 'einvoicing.transport.no_answer', params: { detail: line } };
  return null;
}

/** The authority's words among the lines, once each, in the order they first appeared. */
export function authorityWordsOf(lines: string[]): string[] {
  return [...new Set(lines.filter((line) => !ownNoticeOf(line)))];
}

/** What a stored submission's messages were: the authority's words, and our last notice. */
export function sortLegacyMessages(row: LegacySubmission): { messages: string[]; notice: LegacyNotice | null } {
  const lines = asLines(row.messages);
  const neverAnswered = UNANSWERED.has(row.status) && !row.trackingId && !row.sentAt;
  const messages = neverAnswered ? [] : authorityWordsOf(lines);
  if (FINAL.has(row.status)) return { messages, notice: null };
  const ours = lines.map(ownNoticeOf).filter((notice): notice is NonNullable<typeof notice> => notice !== null);
  const last = ours[ours.length - 1];
  if (!last) return { messages, notice: null };
  const at = new Date(row.updatedAt).toISOString();
  return {
    messages,
    notice: {
      messageKey: last.messageKey,
      params: last.params,
      since: at,
      at,
      occurrences: ours.filter((notice) => notice.messageKey === last.messageKey).length,
    },
  };
}
