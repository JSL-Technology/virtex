import { Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { runAsTenantJob } from '../shared/tenancy/tenant-job';
import { currentTenantStore, runInTenantContext } from '../shared/tenancy/tenant-context';

/** How long a till document waits for its electronic receipt to be sealed before it is returned. */
export const SEAL_WAIT_MS = 5_000;

/**
 * Seal a till document's e-CF after its transaction committed, wait for that, and leave the
 * exchange with the authority to a background job.
 *
 * The ticket prints the e-CF's security code, signing time and QR (*Informe Técnico e-CF* §18.2.3),
 * which exist once the document is sealed, a local step of milliseconds; the exchange with the DGII
 * that follows is not waited for. The wait is bounded: a till never stalls on its signer, and a
 * ticket printed without the stamp is reprinted with it. A failure is logged, never thrown: the
 * sale or the return has already happened, and the outbox retries it.
 *
 * ## Why the seal runs on the request's own connection (audit 2026-12-14, P-04)
 *
 * It used to run in a background job of its own while the request waited for it. The request kept
 * its pinned connection, idle, and the job needed a second one: with as many electronic sales at
 * once as the pool has connections, every job queued behind the requests that were waiting for it,
 * every sale ran out its five seconds (≈5.9 s at 20 at once) and every ticket printed unstamped. Now
 * the seal uses the connection the request already holds, and all its access goes there — the
 * `job` flag routes `dataSource.query` and its siblings to it as well (P-03). Only the exchange,
 * which nobody waits for, takes a connection of its own, and only once the seal is stored.
 *
 * `process(sealOnly, onSealed)` runs one claimed attempt: with `true` it stops once the document is
 * sealed and hands the claim back; with `false` it claims again, finds the stored seal and
 * transmits. A regime that cannot restore a stored seal does not stop: its first run goes on to the
 * exchange, in a job of its own as before, and the till stops waiting at `onSealed`
 * (`sealsAhead = false`, from `FiscalSubmissionService.sealsAhead`).
 */
export async function sealThenTransmit(
  dataSource: DataSource,
  organizationId: string,
  process: (sealOnly: boolean, onSealed: () => void) => Promise<unknown>,
  logger: Logger,
  label: string,
  sealsAhead = true,
): Promise<void> {
  let sealed: () => void = () => undefined;
  const sealedNow = new Promise<void>((resolve) => (sealed = resolve));
  const store = currentTenantStore();
  const sealing = (
    sealsAhead && store && store.organizationId === organizationId
      ? runInTenantContext({ ...store, job: true }, () => process(true, sealed))
      : runAsTenantJob(dataSource, organizationId, () => process(true, sealed))
  )
    .catch((error) => logger.error(`Fiscal sealing for ${label} failed: ${(error as Error).message}`))
    .finally(sealed);

  // The exchange, once the seal is stored (or has failed, and is scheduled again): never awaited.
  // A regime that cannot restore its seal already went on to the exchange, in its own job.
  if (sealsAhead) void sealing
    .then(() => runAsTenantJob(dataSource, organizationId, () => process(false, () => undefined)))
    .catch((error) => logger.error(`Fiscal transmission for ${label} failed: ${(error as Error).message}`));

  let timer: NodeJS.Timeout | undefined;
  await Promise.race([sealedNow, new Promise<void>((resolve) => (timer = setTimeout(resolve, SEAL_WAIT_MS)))]);
  clearTimeout(timer);
}

/**
 * Send a document its till already sealed (R-05), once its sale is committed: nobody waits, since
 * the customer has it. A failure is logged, never thrown: the outbox retries it.
 */
export function transmitInBackground(
  dataSource: DataSource,
  organizationId: string,
  process: () => Promise<unknown>,
  logger: Logger,
  label: string,
): void {
  void runAsTenantJob(dataSource, organizationId, process).catch((error) =>
    logger.error(`Fiscal transmission for ${label} failed: ${(error as Error).message}`),
  );
}
