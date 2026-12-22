import type { PartyTieOut } from '../../contracts/accounting/party-ledger.contract';
import type { ClosingBlocker } from '../../contracts/closing-blockers/closing-blocker.contract';

/** The parties a line names before it says how many more there are. */
const NAMED = 5;

const LINES = {
  customer: {
    id: 'receivables-tie-out',
    tied: 'accounting.checklist.items.receivables_tied',
    notTied: 'accounting.checklist.items.receivables_not_tied',
  },
  supplier: {
    id: 'payables-tie-out',
    tied: 'accounting.checklist.items.payables_tied',
    notTied: 'accounting.checklist.items.payables_not_tied',
  },
} as const;

/**
 * The line a subledger brings to the close (C-08): whether what its documents say is owed is what its
 * control accounts say. Nothing at all for a company with neither.
 */
export function tieOutBlocker(party: 'customer' | 'supplier', tieOut: PartyTieOut): ClosingBlocker[] {
  if (tieOut.totals.length === 0) return [];
  const named = [...new Set(tieOut.gaps.map((gap) => gap.partyName).filter((name): name is string => Boolean(name)))];
  const nobody = tieOut.gaps.some((gap) => gap.partyId === null);
  const line = LINES[party];
  return [
    {
      id: line.id,
      descriptionKey: tieOut.tied ? line.tied : line.notTied,
      params: {
        date: tieOut.asOf,
        amounts: tieOut.totals
          .filter((total) => total.difference !== 0)
          .map((total) => `${total.currencyCode} ${total.difference.toFixed(2)}`)
          .join(', '),
        parties: named.slice(0, NAMED).join(', ') + (named.length > NAMED ? ` +${named.length - NAMED}` : ''),
      },
      isCompleted: tieOut.tied,
      ...(nobody ? { noteKey: 'accounting.checklist.lines_without_party_note' } : {}),
      details: { pendingCount: tieOut.tied ? 0 : tieOut.gaps.length },
      resolutionLink: `/accounting/partner-ledger?type=${party}&asOf=${tieOut.asOf}`,
    },
  ];
}
