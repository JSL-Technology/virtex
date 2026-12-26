import { DataSource, EntityManager } from 'typeorm';
import type { CompanyUnavailableReason } from '@virtex/shared/types';
import { TenantStore, currentTenantStore, runInTenantContext } from './tenant-context';
import { openPersonConnection, openTenantConnection, returnTenantConnection } from './tenant-connection';
import type { ConnectionKind } from '../observability/data-access-metrics';
import { availabilityOf, readPlacements } from './placement';

/**
 * Runs background work as one tenant.
 *
 * ## Why a queue job needs this and an HTTP request does not
 *
 * `TenantConnectionInterceptor` binds the tenant from the signed-in user. A queue job has no
 * request and no user: it wakes up on a schedule or on an event, so nothing tells the connection
 * which company it is acting for. Under the row-level policies that is not a subtle failure — the
 * job simply sees nothing — but "sees nothing" in a recurring-entry poster means entries silently
 * stop being posted, which is the kind of quiet wrong answer this whole change exists to remove.
 *
 * So a job that touches tenant data has to say whose data it is, and the tenant has to travel in
 * the job's payload rather than being looked up: looking it up requires reading a row, and reading
 * that row is precisely what has no context yet.
 */
export async function runAsTenantJob<T>(
  dataSource: DataSource,
  organizationId: string,
  work: () => Promise<T>,
): Promise<T> {
  if (!organizationId) {
    throw new Error(
      'A background job that reads tenant data must carry its organizationId. Without it the ' +
        'row-level policies deny every row and the job appears to succeed having done nothing.',
    );
  }

  const { runner, store } = await openTenantConnection(dataSource, organizationId, { kind: 'job' });
  try {
    return await runInTenantContext(store, work);
  } finally {
    // Work the job set off without awaiting is refused from here on (`TenantStore.ended`).
    store.ended = true;
    // The same cleanup a request ends with: RESET verified, a leaked transaction rolled back, the
    // connection destroyed rather than pooled if its state is unknown (AUDIT-007). The work was
    // awaited, so a transaction still open here gets no grace.
    await returnTenantConnection(runner, { organizationId, graceMs: 0 });
  }
}

/**
 * Runs `work` as ONE PERSON and no company: a connection stamped with `app.current_user_id` and an
 * empty `app.current_organization` (`openPersonConnection`).
 *
 * For what a signed-in person reads of their own before a company is in play — the principal the
 * authentication guard builds after the token's signature was verified, the companies they may act
 * in — under the person-scoped policies (AUDIT-008). The person's id must come from something
 * already proven (a verified token, a verified credential), never from the request body: the claim
 * IS the authorization the policies apply.
 */
export async function runAsPerson<T>(
  dataSource: DataSource,
  userId: string,
  work: () => Promise<T>,
  options: { kind?: ConnectionKind; ipAddress?: string | null; impersonatorId?: string | null; origin?: string } = {},
): Promise<T> {
  const kind = options.kind ?? 'request';
  const { runner, store } = await openPersonConnection(dataSource, userId, {
    kind,
    ipAddress: options.ipAddress,
    impersonatorId: options.impersonatorId,
    origin: options.origin ?? `${kind} person`,
  });
  try {
    return await runInTenantContext(store, work);
  } finally {
    store.ended = true;
    await returnTenantConnection(runner, { organizationId: null, graceMs: 0 });
  }
}

/**
 * `work` on the current unit of work when it already acts for `userId` on `dataSource` — a request
 * of that person, with or without a company — and otherwise in a person's unit of work of its own
 * (`runAsPerson`).
 */
export function withPerson<T>(dataSource: DataSource, userId: string, work: () => Promise<T>): Promise<T> {
  const store = currentTenantStore();
  const reusable = store && !store.ended && store.actor?.userId === userId && store.manager.connection === dataSource;
  return reusable ? work() : runAsPerson(dataSource, userId, work);
}

/**
 * Database work as one tenant, on the connection the current unit of work already holds — or, when
 * it holds none (a route under `ShortLivedConnections` while it waits on a model), on one opened
 * for just this work and given back straight after.
 *
 * The current one is reused only if it is THIS company's, on THIS data source. It used to be reused
 * whatever company it carried: `withTenant(ds, B, work)` inside a request of company A ran `work`
 * as A. Row-level security kept B's rows out of reach, but `work` read A's rows believing them
 * B's — the members to notify, the settings to apply. Any other unit of work gets one of its own,
 * and so does work that outlived its request (`TenantStore.ended`).
 */
export function withTenant<T>(dataSource: DataSource, organizationId: string, work: () => Promise<T>): Promise<T> {
  const store = currentTenantStore();
  const reusable = store && !store.ended && store.organizationId === organizationId && store.manager.connection === dataSource;
  return reusable ? work() : runAsTenantJob(dataSource, organizationId, work);
}

/**
 * Runs `work` once per company the control plane lets this cell serve, each inside that company's
 * own tenant context.
 *
 * The shape every scheduled job that acts for all tenants needs. A cron has no request, so a query
 * it runs directly sees no tenant and — under the row-level policies, with the application
 * connected as the unprivileged role — no rows: the job runs on schedule and silently does
 * nothing. `organizations` is the directory of tenants and has no policy, so it can be listed
 * without a context; everything else happens inside `runAsTenantJob`.
 *
 * Only a company that may be served is visited (`availabilityOf`, the rule requests are held to).
 * A suspended or closed tenant or customer gets no dunning e-mail, no AI run and no recurring entry.
 * A tenant frozen to move to another cell gets no write the copy would never see. Each job sees only
 * the companies whose data is in this database, so the state is what decides, not the cell's code.
 * The companies left out are reported once per run, never as a failure.
 *
 * One tenant failing never stops the others; the failure is handed to `onError`. The application
 * shutting down does: once the data source is closed, the loop ends.
 *
 * @param only restricts the run to these tenants (tests, or a job retried for one company). They
 * are held to the same rule: a job retried for a suspended company does not run.
 * @param options.concurrency how many companies are worked on at once (default 1, in order). Each
 * runs on its own connection and tenant context, so a slow company — an authority taking seconds
 * to answer — no longer holds every other company back. Keep it well under the connection pool.
 */
export async function forEachTenant(
  dataSource: DataSource,
  work: (organizationId: string) => Promise<void>,
  only?: readonly string[],
  onError: (organizationId: string, error: unknown) => void = (organizationId, error) =>
    console.error(`Tenant job failed for ${organizationId}: ${(error as Error)?.message ?? error}`),
  onSkip: (skipped: ReadonlyArray<{ organizationId: string; reason: CompanyUnavailableReason }>) => void = (skipped) =>
    console.warn(
      `Tenant job left out ${skipped.length} company(ies) the control plane does not let this cell serve: ` +
        skipped.map(({ organizationId, reason }) => `${organizationId} (${reason})`).join(', '),
    ),
  options: { concurrency?: number } = {},
): Promise<void> {
  const placements = await readPlacements(dataSource, only?.length ? only : undefined);
  const servable: string[] = [];
  const skipped: Array<{ organizationId: string; reason: CompanyUnavailableReason }> = [];
  for (const placement of placements) {
    const availability = availabilityOf(placement, placement.cellCode);
    if (availability.available) servable.push(placement.legalEntityId);
    else skipped.push({ organizationId: placement.legalEntityId, reason: availability.reason ?? 'unknown_company' });
  }
  // A company named in `only` that the control plane does not know is left out too, and said so.
  if (only?.length) {
    const known = new Set(placements.map((placement) => placement.legalEntityId));
    for (const organizationId of new Set(only)) {
      if (!known.has(organizationId)) skipped.push({ organizationId, reason: 'unknown_company' });
    }
    // Keep the order the caller asked for.
    servable.sort((a, b) => only.indexOf(a) - only.indexOf(b));
  }
  if (skipped.length) onSkip(skipped);

  const concurrency = Math.max(1, Math.floor(options.concurrency ?? 1));
  let next = 0;
  const lane = async (): Promise<void> => {
    while (next < servable.length) {
      // The application is shutting down and its connections are gone: every company left would
      // fail the same way, one line each — thousands, on a database with thousands of companies —
      // and keep the shutdown waiting. Stop; the next run starts from the first company again.
      if (!dataSource.isInitialized) return;
      const organizationId = servable[next++];
      try {
        await runAsTenantJob(dataSource, organizationId, () => work(organizationId));
      } catch (error) {
        onError(organizationId, error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, servable.length)) }, lane));
}

/**
 * Da contexto de inquilino a una transacción que acaba de CREAR ese inquilino.
 *
 * ## El problema del huevo y la gallina
 *
 * Provisionar una empresa nueva —su catálogo de cuentas, sus segmentos, sus impuestos— escribe
 * filas de un inquilino que todavía no existía cuando la petición empezó. No hay contexto que
 * heredar: el alta ocurre precisamente ANTES de que haya empresa a la que pertenecer. Con las
 * políticas en vigor, `WITH CHECK` rechaza esas escrituras —«new row violates row-level security
 * policy»—, y el alta falla entera.
 *
 * Que falle es correcto: la alternativa sería que las políticas no gobernasen la escritura, y
 * entonces un inquilino podría crear filas estampadas con el id de otro. Lo que hace falta es
 * decirle a la transacción, en cuanto la empresa tiene id, que a partir de ahí actúa como ella.
 *
 * ## Por qué `local = true`
 *
 * El ajuste se limita a ESTA transacción y se deshace al terminar, con commit o con rollback. Un
 * `set_config(..., false)` dentro de una transacción dejaría el valor pegado a la conexión, que
 * vuelve a un pool compartido: quien la cogiera después heredaría el contexto de una empresa que
 * no es la suya, y eso es exactamente la fuga que las políticas existen para impedir.
 */
export async function stampTenantOnTransaction(
  manager: EntityManager,
  organizationId: string,
): Promise<void> {
  await manager.query(`SELECT set_config('app.current_organization', $1, true)`, [organizationId]);
}

/**
 * Makes the caller's transaction, which acts for no company, act as the company it has just
 * created, from here to its end.
 *
 * For an onboarding: a signup's transaction belongs to no company until it creates one, and
 * everything it writes afterwards — the company's roles, its owner's membership, its books, its
 * subscription, the owner's consent — is that company's. The transaction is the onboarding's own,
 * so it is the onboarding that says so, once, right after the company has an id.
 *
 * It refuses a transaction that already acts for a company. There the new company's writes go in
 * `actAsTenantWithin`, which gives the transaction back its company: a subsidiary is created in its
 * parent's request, and what comes after its provisioning — the link between the two — is the
 * parent's to write (`organization_subsidiaries`). `OrganizationsService.create` used to stamp
 * every caller's transaction with the company it created, so the parent's transaction went on as
 * the subsidiary and the link was refused.
 *
 * Only the connection's setting changes. Code that asks the unit of work which company it is in
 * still gets the caller's answer (none, for a signup): an onboarding passes the manager and the
 * company to everything it calls.
 */
export async function actAsCreatedTenant(manager: EntityManager, organizationId: string): Promise<void> {
  if (!manager.queryRunner?.isTransactionActive) {
    throw new Error('actAsCreatedTenant claims the caller\'s transaction: outside one, a transaction-local setting lasts a single statement.');
  }
  const [{ acting }]: Array<{ acting: string | null }> = await manager.query(
    `SELECT current_setting('app.current_organization', true) AS acting`,
  );
  if (acting) {
    throw new Error(
      `This transaction acts for company ${acting}: it cannot become the company it created. ` +
        'Write the new company\'s rows in actAsTenantWithin, which gives the transaction back its company.',
    );
  }
  await stampTenantOnTransaction(manager, organizationId);
}

/**
 * Runs `work` inside the caller's transaction AS the person it has just created, then gives the
 * transaction back the person it had: none.
 *
 * For a signup: the founder of a new company is created in the onboarding's transaction, and the
 * password they chose is theirs — their credentials row is written as them
 * (`UserSecurityRowSecurity1790201800000`), as everything of a person's is. The signup has proven
 * control of the address already (`SignupIdentityService`); the transaction is the onboarding's
 * own, so it is the onboarding that says, once, that it now acts for the person it created.
 *
 * It refuses a transaction that already acts for a person: that one would be somebody else's
 * request creating an identity, and what it writes is not the new person's to claim. The setting is
 * transaction-local, as `actAsTenantWithin`'s, and so is refused outside a transaction. If `work`
 * fails the transaction is rolled back with the setting.
 */
export async function actAsCreatedPersonWithin<T>(manager: EntityManager, userId: string, work: () => Promise<T>): Promise<T> {
  if (!manager.queryRunner?.isTransactionActive) {
    throw new Error(
      'actAsCreatedPersonWithin runs in the caller\'s transaction: outside one, a transaction-local setting lasts a single statement.',
    );
  }
  const [{ acting }]: Array<{ acting: string | null }> = await manager.query(
    `SELECT NULLIF(current_setting('app.current_user_id', true), '') AS acting`,
  );
  if (acting) {
    throw new Error(`This transaction acts for person ${acting}: it cannot become the person it created.`);
  }
  const restore = () => manager.query(`SELECT set_config('app.current_user_id', '', true)`);
  await manager.query(`SELECT set_config('app.current_user_id', $1, true)`, [userId]);
  let result: T;
  try {
    result = await work();
  } catch (error) {
    // As `actAsTenantWithin`: an aborted transaction (25P02) discards the setting with its
    // rollback; any other failure to restore means it may still act for the person, and is not
    // swallowed.
    try {
      await restore();
    } catch (restoreError) {
      if ((restoreError as { code?: string })?.code === '25P02') throw error;
      throw new AggregateError(
        [error, restoreError],
        'actAsCreatedPersonWithin could not give the transaction back its person after a failure; the transaction must not be used further.',
      );
    }
    throw error;
  }
  await restore();
  return result;
}

/**
 * Runs `work` inside the caller's transaction AS `organizationId`, then gives the transaction back
 * the context it had.
 *
 * For a write that belongs to one tenant inside a unit of work that is not that tenant's: a payment
 * webhook has no tenant at all, and a billing change reaches every company billed through one
 * subscription, writing a row for each of them in a single transaction. `stampTenantOnTransaction`
 * leaves the transaction acting as the last company it named; this puts back whatever was there,
 * so the caller's next statement runs exactly as it would have.
 *
 * The setting is transaction-local, so this refuses to run outside a transaction: there it would
 * last one statement, and the write after it would run with no tenant — or with the session's.
 * If `work` fails the transaction is rolled back with the setting, so nothing is restored by hand.
 *
 * `work` also runs in a unit of work of `organizationId` on the same manager: what the code asks
 * (`organizationId()`, `currentOrganizationId()`, a `TenantRepository`) is the company the
 * connection acts as, not the caller's. It used to answer the caller's company while the connection
 * acted as another, so an audit row took the wrong company (the policy of `audit_logs` refuses it)
 * and `withTenant(organizationId)` opened a second connection outside this transaction. The person,
 * the impersonator and the origin are the caller's: only the company changes.
 */
export async function actAsTenantWithin<T>(
  manager: EntityManager,
  organizationId: string,
  work: () => Promise<T>,
): Promise<T> {
  if (!manager.queryRunner?.isTransactionActive) {
    throw new Error(
      'actAsTenantWithin runs in the caller\'s transaction: outside one, a transaction-local setting lasts a single statement.',
    );
  }
  const [{ previous }]: Array<{ previous: string | null }> = await manager.query(
    `SELECT current_setting('app.current_organization', true) AS previous`,
  );
  const restore = () =>
    manager.query(`SELECT set_config('app.current_organization', $1, true)`, [previous ?? '']);

  await manager.query(`SELECT set_config('app.current_organization', $1, true)`, [organizationId]);
  const outer = currentTenantStore();
  const acting: TenantStore =
    outer && outer.manager.connection === manager.connection
      ? { ...outer, organizationId, manager }
      : { organizationId, manager };
  let result: T;
  try {
    result = await runInTenantContext(acting, work);
  } catch (error) {
    // A database error has already aborted the transaction and the setting dies with it; a plain
    // one leaves the transaction usable, and the caller must not continue as somebody else.
    try {
      await restore();
    } catch (restoreError) {
      // Aborted (25P02): nothing more can run in it and the rollback discards the setting, so the
      // original failure is the one worth reporting. Any other failure means the transaction may
      // still be usable AS `organizationId`: that is never swallowed (AUDIT-007).
      if ((restoreError as { code?: string })?.code === '25P02') throw error;
      throw new AggregateError(
        [error, restoreError],
        'actAsTenantWithin could not give the transaction back its tenant after a failure; the transaction must not be used further.',
      );
    }
    throw error;
  }
  await restore();
  return result;
}
