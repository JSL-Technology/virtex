/** A fresh idempotency key: random, one per sale attempt (kept across retries of the same cart). */
export function newIdempotencyKey(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
}

/** An id for a sale the till rings by itself: the server keeps it, so it is a UUID (v4) or nothing. */
export function newSaleId(): string {
  if (globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID();
  // Not offered over plain HTTP, where the random numbers it is made from still are.
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
