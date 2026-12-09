import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, IsNull, QueryFailedError, Repository } from 'typeorm';
import {
  earlyPaymentDiscountOffer,
  finalDueDate,
  paymentSchedule,
  paymentTermProblem,
  singleDueSchedule,
  type PaymentTermDefinition,
  SUPPORTED_LANGUAGES,
  type LanguageCode,
} from '@virtex/shared/types';
import { BadRequestError, ConflictError, NotFoundError } from '../i18n/localized.exception';
import { translationsAfterEdit } from '../organizations/contracts/books-language.contract';
import { DueSchedule, DueScheduleRequest, PaymentTerms } from '../contracts/payment-terms/payment-terms.contract';
import { PaymentTerm, PaymentTermInstallmentRow, PaymentTermMigrationException } from './entities/payment-term.entity';
import { PaymentTermDto, UpdatePaymentTermDto } from './dto/payment-term.dto';

/**
 * The payment terms a company starts with: due on receipt — the default — and net 15, 30 and 60
 * days. The same codes `PaymentTerms1789980000000` gives the terms it creates from the day counts
 * companies had, so a company created before and one created after that migration hold the same
 * master.
 */
export const STANDARD_PAYMENT_TERMS: ReadonlyArray<{ code: string; days: number; nameKey: string }> = [
  { code: 'NET00', days: 0, nameKey: 'payment_terms.standard.net00' },
  { code: 'NET15', days: 15, nameKey: 'payment_terms.standard.net15' },
  { code: 'NET30', days: 30, nameKey: 'payment_terms.standard.net30' },
  { code: 'NET60', days: 60, nameKey: 'payment_terms.standard.net60' },
];

/** A term as the API returns it: the row, its installments in order. */
export type PaymentTermView = PaymentTerm;

/** What a document form needs to offer a term and show its schedule — nothing else. */
export interface PaymentTermOption {
  id: string;
  code: string;
  name: string;
  nameTranslations: PaymentTerm['nameTranslations'];
  isDefault: boolean;
  installments: { percentage: number; dueDays: number }[];
  earlyPaymentDiscount: { percentage: number; withinDays: number } | null;
}

/** The term's arithmetic definition, from the row. */
export function definitionOf(term: Pick<PaymentTerm, 'installments' | 'earlyDiscountPercentage' | 'earlyDiscountDays'>): PaymentTermDefinition {
  return {
    installments: [...(term.installments ?? [])]
      .sort((a, b) => a.sequence - b.sequence)
      .map((row) => ({ percentage: Number(row.percentage), dueDays: row.dueDays })),
    earlyPaymentDiscount:
      term.earlyDiscountPercentage != null && term.earlyDiscountDays != null
        ? { percentage: Number(term.earlyDiscountPercentage), withinDays: term.earlyDiscountDays }
        : null,
  };
}

/**
 * The company's payment terms (ARQ-11): the master, and the contract every document asks for its
 * due dates.
 */
@Injectable()
export class PaymentTermsService extends PaymentTerms {
  constructor(
    @InjectRepository(PaymentTerm) private readonly terms: Repository<PaymentTerm>,
    @InjectRepository(PaymentTermMigrationException) private readonly exceptions: Repository<PaymentTermMigrationException>,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {
    super();
  }

  // ── The master ──────────────────────────────────────────────────────────────────────────────

  async findAll(organizationId: string, options: { includeInactive?: boolean } = {}): Promise<PaymentTermView[]> {
    const rows = await this.terms.find({
      where: { organizationId, ...(options.includeInactive ? {} : { isActive: true }) },
      relations: { installments: true },
      order: { code: 'ASC' },
    });
    rows.forEach(sortInstallments);
    return rows;
  }

  /** Active terms, shaped for a document form's selector. */
  async options(organizationId: string): Promise<PaymentTermOption[]> {
    return (await this.findAll(organizationId)).map((term) => {
      const definition = definitionOf(term);
      return {
        id: term.id,
        code: term.code,
        name: term.name,
        nameTranslations: term.nameTranslations,
        isDefault: term.isDefault,
        installments: [...definition.installments],
        earlyPaymentDiscount: definition.earlyPaymentDiscount ?? null,
      };
    });
  }

  async findOne(id: string, organizationId: string, manager?: EntityManager): Promise<PaymentTermView> {
    const term = await (manager ?? this.terms.manager).findOne(PaymentTerm, {
      where: { id, organizationId },
      relations: { installments: true },
    });
    if (!term) throw new NotFoundError('payment_terms.not_found', { id });
    return sortInstallments(term);
  }

  async create(dto: PaymentTermDto, organizationId: string): Promise<PaymentTermView> {
    assertWellFormed(dto);
    const id = await this.dataSource.transaction(async (manager) => {
      const nameTranslations = await translationsAfterEdit(manager, organizationId, {}, dto.nameTranslations);
      if (dto.isDefault) await this.clearDefault(manager, organizationId);
      const term = manager.create(PaymentTerm, {
        organizationId,
        code: codeOf(dto.code),
        name: dto.name.trim(),
        nameTranslations,
        isDefault: dto.isDefault ?? false,
        isActive: true,
        earlyDiscountPercentage: dto.earlyPaymentDiscount?.percentage ?? null,
        earlyDiscountDays: dto.earlyPaymentDiscount?.withinDays ?? null,
        installments: installmentRows(dto, organizationId),
      });
      return (await this.saveTranslatingConflicts(manager, term)).id;
    });
    return this.findOne(id, organizationId);
  }

  /**
   * Replace a term's definition. Documents already issued keep the schedule they were given (it is
   * stored on them); customers and suppliers that reference the term take the new one from their
   * next document.
   */
  async update(id: string, dto: UpdatePaymentTermDto, organizationId: string): Promise<PaymentTermView> {
    assertWellFormed(dto);
    await this.dataSource.transaction(async (manager) => {
      const term = await manager.findOne(PaymentTerm, {
        where: { id, organizationId },
        relations: { installments: true },
        lock: { mode: 'pessimistic_write', tables: ['payment_terms'] },
      });
      if (!term) throw new NotFoundError('payment_terms.not_found', { id });
      if (dto.version !== undefined && dto.version !== term.version) {
        throw new ConflictError('payment_terms.changed_by_someone_else', { code: term.code });
      }
      if (dto.isDefault && !term.isDefault) await this.clearDefault(manager, organizationId);
      if (dto.isDefault === false && term.isDefault) throw new BadRequestError('payment_terms.default_cannot_be_unset');

      term.code = codeOf(dto.code);
      term.name = dto.name.trim();
      term.nameTranslations = await translationsAfterEdit(manager, organizationId, term.nameTranslations, dto.nameTranslations);
      term.isDefault = dto.isDefault ?? term.isDefault;
      term.earlyDiscountPercentage = dto.earlyPaymentDiscount?.percentage ?? null;
      term.earlyDiscountDays = dto.earlyPaymentDiscount?.withinDays ?? null;
      // The old installments go and the new ones arrive in the same transaction; the trigger checks
      // the total at commit, when both are in place.
      await manager.delete(PaymentTermInstallmentRow, { paymentTermId: term.id });
      term.installments = installmentRows(dto, organizationId, term.id);
      await this.saveTranslatingConflicts(manager, term);
    });
    return this.findOne(id, organizationId);
  }

  /** Activate or deactivate. The default term cannot be deactivated: choose another default first. */
  async setActive(id: string, active: boolean, organizationId: string): Promise<PaymentTermView> {
    const term = await this.findOne(id, organizationId);
    if (!active && term.isDefault) throw new BadRequestError('payment_terms.default_cannot_be_deactivated');
    await this.terms.update({ id, organizationId }, { isActive: active });
    return this.findOne(id, organizationId);
  }

  /** Delete a term nothing references; one in use is deactivated instead (the database refuses). */
  async remove(id: string, organizationId: string): Promise<void> {
    const term = await this.findOne(id, organizationId);
    if (term.isDefault) throw new BadRequestError('payment_terms.default_cannot_be_deleted');
    try {
      await this.dataSource.transaction((manager) => manager.delete(PaymentTerm, { id, organizationId }));
    } catch (error) {
      if (isForeignKeyViolation(error)) throw new ConflictError('payment_terms.in_use', { code: term.code });
      throw error;
    }
  }

  /**
   * Give a company {@link STANDARD_PAYMENT_TERMS}, each named in its books' language with the other
   * two as translations. Idempotent: a code the company already has is left as the company made
   * it, and the receipt term becomes the default only when the company has none.
   */
  async seedStandardTerms(
    organizationId: string,
    booksLanguage: LanguageCode,
    translate: (key: string, language: LanguageCode) => string,
    manager: EntityManager,
  ): Promise<number> {
    const existing = new Set(
      (await manager.find(PaymentTerm, { where: { organizationId }, select: ['id', 'code'] })).map((term) => term.code),
    );
    let hasDefault = await manager.exists(PaymentTerm, { where: { organizationId, isDefault: true } });
    let created = 0;
    for (const standard of STANDARD_PAYMENT_TERMS) {
      if (existing.has(standard.code)) continue;
      const isDefault = standard.days === 0 && !hasDefault;
      await manager.save(
        manager.create(PaymentTerm, {
          organizationId,
          code: standard.code,
          name: translate(standard.nameKey, booksLanguage),
          nameTranslations: Object.fromEntries(
            SUPPORTED_LANGUAGES.filter((language) => language !== booksLanguage).map((language) => [language, translate(standard.nameKey, language)]),
          ),
          isDefault,
          isActive: true,
          earlyDiscountPercentage: null,
          earlyDiscountDays: null,
          installments: [
            Object.assign(new PaymentTermInstallmentRow(), { organizationId, sequence: 1, percentage: 100, dueDays: standard.days }),
          ],
        }),
      );
      hasDefault ||= isDefault;
      created += 1;
    }
    return created;
  }

  // ── The normalisation report ────────────────────────────────────────────────────────────────

  openExceptions(organizationId: string): Promise<PaymentTermMigrationException[]> {
    return this.exceptions.find({
      where: { organizationId, resolvedAt: IsNull() },
      relations: { assignedTerm: true },
      order: { partyName: 'ASC' },
    });
  }

  async resolveException(id: string, organizationId: string): Promise<void> {
    const result = await this.exceptions.update({ id, organizationId, resolvedAt: IsNull() }, { resolvedAt: new Date() });
    if (!result.affected) throw new NotFoundError('payment_terms.exception_not_found', { id });
  }

  // ── The contract ────────────────────────────────────────────────────────────────────────────

  async dueScheduleFor(request: DueScheduleRequest, manager?: EntityManager): Promise<DueSchedule> {
    const reader = manager ?? this.terms.manager;
    const { organizationId, issueDate, total, currencyCode } = request;
    const issue = issueDate.slice(0, 10);

    if (request.paymentTermId) {
      const term = await this.activeTerm(reader, organizationId, request.paymentTermId);
      const result = this.scheduleOf(term, issue, total, currencyCode);
      if (request.dueDate && request.dueDate.slice(0, 10) !== result.dueDate) {
        throw new BadRequestError('payment_terms.due_date_differs_from_term', {
          dueDate: request.dueDate.slice(0, 10),
          termDueDate: result.dueDate,
        });
      }
      return result;
    }

    if (request.dueDate) {
      const dueDate = request.dueDate.slice(0, 10);
      if (dueDate < issue) throw new BadRequestError('payment_terms.due_date_before_issue');
      return { paymentTermId: null, schedule: singleDueSchedule(dueDate, total, currencyCode), dueDate, earlyPaymentDiscount: null };
    }

    // The party's term, if it is still usable; then the company's default.
    const partyTerm = request.partyPaymentTermId
      ? await reader.findOne(PaymentTerm, {
          where: { id: request.partyPaymentTermId, organizationId, isActive: true },
          relations: { installments: true },
        })
      : null;
    const term =
      partyTerm ??
      (await reader.findOne(PaymentTerm, { where: { organizationId, isDefault: true }, relations: { installments: true } }));
    if (term) return this.scheduleOf(term, issue, total, currencyCode);
    return { paymentTermId: null, schedule: singleDueSchedule(issue, total, currencyCode), dueDate: issue, earlyPaymentDiscount: null };
  }

  async assertAssignable(organizationId: string, paymentTermId: string, manager?: EntityManager): Promise<void> {
    await this.activeTerm(manager ?? this.terms.manager, organizationId, paymentTermId);
  }

  async singleInstallmentTermOf(organizationId: string, days: number, manager?: EntityManager): Promise<string | null> {
    const rows: { id: string }[] = await (manager ?? this.terms.manager).query(
      `SELECT p."id" FROM "payment_terms" p
        WHERE p."organization_id" = $1 AND p."is_active"
          AND (SELECT count(*) FROM "payment_term_installments" i WHERE i."payment_term_id" = p."id") = 1
          AND EXISTS (SELECT 1 FROM "payment_term_installments" i WHERE i."payment_term_id" = p."id" AND i."due_days" = $2)
        ORDER BY p."is_default" DESC, p."code" LIMIT 1`,
      [organizationId, days],
    );
    return rows[0]?.id ?? null;
  }

  async activeTermIdByCode(organizationId: string, code: string, manager?: EntityManager): Promise<string | null> {
    const term = await (manager ?? this.terms.manager).findOne(PaymentTerm, {
      where: { organizationId, code: code.trim().toUpperCase(), isActive: true },
      select: ['id'],
    });
    return term?.id ?? null;
  }

  async describe(organizationId: string, ids: readonly string[]): Promise<Map<string, { code: string; creditDays: number | null }>> {
    const wanted = [...new Set(ids.filter(Boolean))];
    if (wanted.length === 0) return new Map();
    const terms = await this.terms.find({ where: { organizationId, id: In(wanted) }, relations: { installments: true } });
    return new Map(
      terms.map((term) => [
        term.id,
        { code: term.code, creditDays: term.installments.length === 1 ? term.installments[0].dueDays : null },
      ]),
    );
  }

  // ── Internals ───────────────────────────────────────────────────────────────────────────────

  private scheduleOf(term: PaymentTerm, issueDate: string, total: number, currencyCode: string): DueSchedule {
    const definition = definitionOf(term);
    const schedule = paymentSchedule(definition, issueDate, total, currencyCode);
    return {
      paymentTermId: term.id,
      schedule,
      dueDate: finalDueDate(schedule),
      earlyPaymentDiscount: earlyPaymentDiscountOffer(definition, issueDate),
    };
  }

  private async activeTerm(reader: EntityManager, organizationId: string, id: string): Promise<PaymentTerm> {
    const term = await reader.findOne(PaymentTerm, { where: { id, organizationId }, relations: { installments: true } });
    if (!term) throw new NotFoundError('payment_terms.not_found', { id });
    if (!term.isActive) throw new BadRequestError('payment_terms.inactive', { code: term.code });
    return term;
  }

  private async clearDefault(manager: EntityManager, organizationId: string): Promise<void> {
    await manager.update(PaymentTerm, { organizationId, isDefault: true }, { isDefault: false });
  }

  private async saveTranslatingConflicts(manager: EntityManager, term: PaymentTerm): Promise<PaymentTerm> {
    try {
      return await manager.save(term);
    } catch (error) {
      if (error instanceof QueryFailedError && (error as { driverError?: { constraint?: string } }).driverError?.constraint === 'UQ_payment_terms_code') {
        throw new ConflictError('payment_terms.code_taken', { code: term.code });
      }
      throw error;
    }
  }
}

/**
 * `net30` and `NET30` are the same code. The DTO upper-cases it on the way in over HTTP; the service
 * does it too, for every caller that does not come through the validation pipe.
 */
function codeOf(code: string): string {
  return code.trim().toUpperCase();
}

function sortInstallments<T extends PaymentTerm>(term: T): T {
  term.installments?.sort((a, b) => a.sequence - b.sequence);
  return term;
}

/** The DTO's validators check each field; this checks the term as a whole, with the shared rules. */
function assertWellFormed(dto: PaymentTermDto): void {
  const problem = paymentTermProblem({
    installments: dto.installments.map((part) => ({ percentage: Number(part.percentage), dueDays: part.dueDays })),
    earlyPaymentDiscount: dto.earlyPaymentDiscount ?? null,
  });
  if (problem) throw new BadRequestError(problem);
}

function installmentRows(dto: PaymentTermDto, organizationId: string, paymentTermId?: string): PaymentTermInstallmentRow[] {
  return dto.installments.map((part, index) =>
    Object.assign(new PaymentTermInstallmentRow(), {
      organizationId,
      ...(paymentTermId ? { paymentTermId } : {}),
      sequence: index + 1,
      percentage: Number(part.percentage),
      dueDays: part.dueDays,
    }),
  );
}

function isForeignKeyViolation(error: unknown): boolean {
  return error instanceof QueryFailedError && (error as { driverError?: { code?: string } }).driverError?.code === '23503';
}
