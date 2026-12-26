import { Module } from '@nestjs/common';
import { WithholdingResolution } from '../../contracts/withholding/withholding.contract';
import { WithholdingResolverService } from './withholding-resolver.service';

/**
 * The withholding resolver, on its own, because both sides of the ledger need it.
 *
 * Declared here, with the withholding regimes it reads: it is fiscal localization. It lived in
 * `invoices/`, so this module — Configuration — imported Sales to provide it (ARQ-01).
 *
 * It was a private provider of `InvoicesModule`, which is why the purchase side could not use it
 * and took its withholding amounts straight off the request instead. The service injects nothing —
 * it works on the `EntityManager` its caller hands it — so a module that provides and exports it
 * costs nothing and removes the question of whether invoices and payables may import each other.
 *
 * Other modules reach it through its contract (`WithholdingResolution`), never by its class: the
 * service is this module's to change.
 */
@Module({
  providers: [WithholdingResolverService, { provide: WithholdingResolution, useExisting: WithholdingResolverService }],
  exports: [WithholdingResolution],
})
export class WithholdingModule {}
