import 'reflect-metadata';

/**
 * Whether changes to an entity leave a row in the audit trail — declared ON the entity (AUDIT-009).
 *
 * Two things follow from it: `FinancialAuditSubscriber` writes `audit_logs` for the entity's own
 * events, and the table carries the triggers that record every row changed, whatever wrote it, in
 * `audit.row_changes` (AUDIT-010, ADR-0044). The triggers are installed by a migration: declaring an
 * entity `@Audited()`, or taking it away, needs one, and `row-change-audit.integration.spec.ts` fails
 * until it exists.
 *
 * ## Why a declaration and not a list
 *
 * The subscriber kept a hand-written set of table names. ARQ-03 moved the company's configuration
 * out of `organization_settings` into eight tables of their own, and none of them was on the list:
 * turning MFA off, re-pointing a default account or widening the exchange-rate tolerance stopped
 * leaving any trace, and nothing failed. A list in one file is forgotten by whoever creates or
 * moves a table in another.
 *
 * Now the entity says it: `@Audited()`, or `@NotAudited('why')` when an entity that the gate
 * would expect to be audited is deliberately not. The decorator is inherited, so a base class can
 * make a whole family audited by construction — every `DomainSettingsEntity` is. The gate
 * (`audit-declarations.spec.ts`) fails when a configuration entity, a former member of the list or
 * an entity holding money is neither.
 */
const AUDIT_DECLARATION = Symbol.for('virtex.audit.declaration');

export interface AuditDeclaration {
  audited: boolean;
  /** Why an entity the gate would expect to be audited is not. */
  reason?: string;
}

/** Changes to this entity are recorded in the transaction that made them: in `audit_logs`, and by its table's trigger in `audit.row_changes`. */
export function Audited(): ClassDecorator {
  return (target) => Reflect.defineMetadata(AUDIT_DECLARATION, { audited: true } satisfies AuditDeclaration, target);
}

/** This entity is deliberately not audited row by row, and `reason` says why (its own trail, a line of an audited document…). */
export function NotAudited(reason: string): ClassDecorator {
  if (!reason.trim()) throw new Error('@NotAudited needs a reason');
  return (target) => Reflect.defineMetadata(AUDIT_DECLARATION, { audited: false, reason } satisfies AuditDeclaration, target);
}

/** What `target` declares, inherited from its base classes; undefined when it declares nothing. */
export function auditDeclarationOf(target: unknown): AuditDeclaration | undefined {
  if (typeof target !== 'function') return undefined;
  return Reflect.getMetadata(AUDIT_DECLARATION, target) as AuditDeclaration | undefined;
}

export function isAudited(target: unknown): boolean {
  return auditDeclarationOf(target)?.audited === true;
}
