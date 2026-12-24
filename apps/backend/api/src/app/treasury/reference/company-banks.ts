import type { EntityManager } from 'typeorm';
import { type CompanyDataConsumer, type CompanyToUpdate, type CompanyUpdate, type GivenToCompany, oneAtATimeForCompany } from '../../contracts/published-data/company-data.contract';
import type { PublishedCell } from '../../markets';
import { Bank } from '../entities/bank.entity';
import { BankAccount } from '../entities/bank-account.entity';
import type { ListedBank } from './banks.dataset';

/** What the official list says of an institution and a company's catalogue keeps. */
const FACTS = ['name', 'legalName', 'taxId', 'kind', 'swiftBic', 'localCode'] as const;

/**
 * The company's catalogue of banks, kept up with the official list of its country.
 *
 * An institution the company already had, whatever it called it, is recognised and left as it is.
 * One the list gave it follows the list —a new name, a new BIC— except in what the company changed
 * itself, and one it deleted is not put back. An institution that leaves the list leaves the pickers
 * unless the company still has an account there.
 */
export const companyBanks: CompanyDataConsumer = {
  subject: 'banks',
  bringUpToDate: async (manager: EntityManager, company: CompanyToUpdate): Promise<CompanyUpdate> => {
    await oneAtATimeForCompany(manager, company.organizationId, 'banks');
    const listed = (company.content['banks'] ?? []) as unknown as ListedBank[];
    const { organizationId } = company;
    const catalogue = new CatalogueIndex(await manager.find(Bank, { where: { organizationId }, order: { createdAt: 'ASC' } }));
    const toSave = new Set<Bank>();
    const renamed: Bank[] = [];

    for (const entry of listed) {
      const before = company.given?.[entry.code];
      const known = catalogue.byCode(entry.code);
      if (known) {
        const changes = FACTS.filter((fact) => before !== undefined && known[fact] === before[fact] && known[fact] !== entry[fact]).filter(
          (fact) => fact !== 'name' || !catalogue.nameTaken(entry.name, known),
        );
        if (changes.length === 0) continue;
        for (const fact of changes) Object.assign(known, { [fact]: entry[fact] });
        toSave.add(known);
        if (changes.includes('name') || changes.includes('swiftBic')) renamed.push(known);
        continue;
      }
      if (before !== undefined) continue;
      const own = catalogue.match(entry);
      if (own) toSave.add(Object.assign(own, { referenceCode: entry.code }));
      else toSave.add(catalogue.add(manager.create(Bank, { ...pick(entry), organizationId, countryCode: company.country, referenceCode: entry.code, isActive: true })));
    }

    const codes = new Set(listed.map((entry) => entry.code));
    for (const code of Object.keys(company.given ?? {})) {
      const gone = codes.has(code) ? undefined : catalogue.byCode(code);
      if (!gone?.isActive) continue;
      // tenant-scoped by the company's own context as well as by its id
      if (await manager.existsBy(BankAccount, { organizationId, bankId: gone.id })) continue;
      gone.isActive = false;
      toSave.add(gone);
    }

    if (toSave.size > 0) await manager.save([...toSave]);
    // The copies the accounts keep are what a statement is matched by: they follow the bank.
    for (const bank of renamed) await manager.update(BankAccount, { organizationId, bankId: bank.id }, { bankName: bank.name, swiftBic: bank.swiftBic });
    const given: GivenToCompany = { ...company.given, ...Object.fromEntries(listed.map((entry) => [entry.code, pick(entry)])) };
    return { given, changed: toSave.size };
  },
};

function pick(entry: ListedBank): Record<(typeof FACTS)[number], PublishedCell> & Pick<ListedBank, (typeof FACTS)[number]> {
  const { name, legalName, taxId, kind, swiftBic, localCode } = entry;
  return { name, legalName, taxId, kind, swiftBic, localCode };
}

/**
 * The ways a catalogue may already know an institution. A company that typed «Popular» by hand,
 * or the legal name, or only the BIC, already has it: nothing is added beside it.
 */
export class CatalogueIndex {
  private readonly names = new Map<string, Bank>();
  private readonly bics = new Map<string, Bank>();
  private readonly taxIds = new Map<string, Bank>();
  private readonly codes = new Map<string, Bank>();

  constructor(banks: readonly Bank[]) {
    banks.forEach((bank) => this.add(bank));
  }

  add(bank: Bank): Bank {
    const taxId = digits(bank.taxId);
    const keys: Array<[Map<string, Bank>, string | null]> = [
      [this.names, nameKey(bank.name)],
      [this.names, bank.legalName ? nameKey(bank.legalName) : null],
      [this.bics, bank.swiftBic?.slice(0, 8).toUpperCase() ?? null],
      [this.taxIds, taxId],
      [this.codes, bank.referenceCode],
    ];
    for (const [index, key] of keys) if (key && !index.has(key)) index.set(key, bank);
    return bank;
  }

  byCode(code: string): Bank | undefined {
    return this.codes.get(code);
  }

  match(entry: ListedBank): Bank | undefined {
    const taxId = digits(entry.taxId);
    return (
      this.names.get(nameKey(entry.name)) ??
      this.names.get(nameKey(entry.legalName)) ??
      (entry.swiftBic ? this.bics.get(entry.swiftBic.slice(0, 8)) : undefined) ??
      (taxId ? this.taxIds.get(taxId) : undefined)
    );
  }

  nameTaken(name: string, by: Bank): boolean {
    const holder = this.names.get(nameKey(name));
    return holder !== undefined && holder !== by;
  }

  has(entry: ListedBank): boolean {
    return this.byCode(entry.code) !== undefined || this.match(entry) !== undefined;
  }
}

/** Case, accents, punctuation and spacing aside: «Banco Múltiple BHD, S. A.» = «BANCO MULTIPLE BHD SA». */
function nameKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function digits(value: string | null | undefined): string | null {
  const only = value?.replace(/\D/g, '');
  return only ? only : null;
}
