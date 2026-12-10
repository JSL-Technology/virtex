import { Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { runAsTenantJob } from '../shared/tenancy/tenant-job';

/** How long a till document waits for its electronic receipt to be sealed before it is returned. */
export const SEAL_WAIT_MS = 5_000;

/**
 * Transmit a till document's e-CF after its transaction committed, and wait for it to be SEALED,
 * not sent.
 *
 * The ticket prints the e-CF's security code, signing time and QR (*Informe Técnico e-CF* §18.2.3),
 * which exist once the document is sealed, a local step of milliseconds; the exchange with the DGII
 * that follows is not waited for. The wait is bounded: a till never stalls on its signer, and a
 * ticket printed without the stamp is reprinted with it. A failure is logged, never thrown: the
 * sale or the return has already happened, and the outbox retries it.
 */
export async function transmitAndAwaitSeal(
  dataSource: DataSource,
  organizationId: string,
  transmit: (onSealed: () => void) => Promise<unknown>,
  logger: Logger,
  label: string,
): Promise<void> {
  let sealed: () => void = () => undefined;
  const sealedNow = new Promise<void>((resolve) => (sealed = resolve));
  runAsTenantJob(dataSource, organizationId, () => transmit(sealed))
    .catch((error) => logger.error(`Fiscal transmission for ${label} failed: ${(error as Error).message}`))
    .finally(sealed);
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([sealedNow, new Promise<void>((resolve) => (timer = setTimeout(resolve, SEAL_WAIT_MS)))]);
  clearTimeout(timer);
}
