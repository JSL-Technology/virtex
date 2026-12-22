/**
 * SQLSTATE classes and codes that time alone can cure (PostgreSQL, appendix A): the connection (08), a
 * deadlock or a serialization failure (40), no room for one more connection or no memory (53), an
 * operator or a timeout that stopped the statement (57), an I/O error (58).
 */
const TRANSIENT_CLASSES = new Set(['08', '40', '53', '57', '58']);
/** `idle_in_transaction_session_timeout` and `lock_timeout`, of classes that are otherwise final. */
const TRANSIENT_CODES = new Set(['25P03', '55P03']);
/** What Node says when the server cannot be reached. */
const UNREACHABLE = new Set(['ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED', 'ETIMEDOUT', 'EPIPE', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN']);
/** `pg` and its pool lose a connection without giving a code. */
const CONNECTION_LOST = /connection terminated|timeout exceeded when trying to connect|not queryable/i;

/**
 * Whether the same work, tried again, may succeed: the connection, the server or a lock failed it, and
 * not the data. A constraint, a refusal of ours or a defect fails the same way every time.
 *
 * For a caller about to do something it cannot take back because the work failed, such as undoing a
 * charge.
 */
export function isTransientDatabaseError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  // TypeORM's `QueryFailedError` keeps the driver's error, and copies its code.
  const cause = (error as { driverError?: unknown }).driverError ?? error;
  const code = (cause as { code?: unknown }).code ?? (error as { code?: unknown }).code;
  if (typeof code === 'string') {
    if (UNREACHABLE.has(code)) return true;
    if (/^[0-9A-Z]{5}$/.test(code)) return TRANSIENT_CLASSES.has(code.slice(0, 2)) || TRANSIENT_CODES.has(code);
  }
  return CONNECTION_LOST.test(error.message);
}
