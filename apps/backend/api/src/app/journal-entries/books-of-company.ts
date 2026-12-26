import type { EntityManager } from 'typeorm';
import { Ledger } from '../accounting/entities/ledger.entity';
import { LedgerMappingRule } from '../accounting/entities/ledger-mapping-rule.entity';
import { onceInTransaction } from '../shared/database/once-in-transaction';
import { Journal } from './entities/journal.entity';

/**
 * What every entry of a company starts from: its journals, its default ledger and the rules that carry
 * an entry to its other ledgers. A document often posts several entries, so each is read once in a
 * transaction ({@link onceInTransaction}): to read, not to change.
 */
export function journalsOf(manager: EntityManager, organizationId: string): Promise<readonly Journal[]> {
  return onceInTransaction(manager, Journal, organizationId, () => manager.find(Journal, { where: { organizationId } }));
}

export function defaultLedgerOf(manager: EntityManager, organizationId: string): Promise<Ledger | null> {
  return onceInTransaction(manager, Ledger, organizationId, () => manager.findOneBy(Ledger, { organizationId, isDefault: true }));
}

export function mappingRulesOf(manager: EntityManager, organizationId: string): Promise<readonly LedgerMappingRule[]> {
  return onceInTransaction(manager, LedgerMappingRule, organizationId, () => manager.find(LedgerMappingRule, { where: { organizationId } }));
}
