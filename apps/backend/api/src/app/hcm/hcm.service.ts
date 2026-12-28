import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Not, Repository } from 'typeorm';
import { EmploymentStatus } from '@virtex/shared/types';
import { Employee } from './entities/employee.entity';
import { Department } from './entities/department.entity';
import { EmployeeCompensation } from './entities/employee-compensation.entity';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import { CreateDepartmentDto } from './dto/create-department.dto';
import { UpdateDepartmentDto } from './dto/update-department.dto';
import { CreateCompensationDto } from './dto/create-compensation.dto';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from '../i18n/localized.exception';
import { Page, resolvePaging, toPage } from '../common/pagination';
import { IdentityDocumentService } from '../localization/services/identity-document.service';
import { IdentityDocumentType } from '../localization/entities/identity-document-type.entity';
import { TenantCountryResolver } from '../shared/tenancy/tenant-country.resolver';
import { marketFor, payrollEngineFor } from '../markets';
import { StatutoryIdentifierSpec } from '../markets/contracts';

/**
 * The employee and department registers.
 *
 * HCM shipped with two entities, a module that only declared them, and no way to read or write
 * either — plus a global-unique constraint on `employees.email` that would have stopped two tenants
 * ever hiring the same person. Every query here is tenant-scoped; the composite unique per tenant
 * lives on the entity and its migration. This is the register only — payroll calculation remains
 * out of scope and is called out as such in the audit report.
 */
import { assertNoDependents } from '../common/database/dependents';
import { SealedValues } from '../common/security/sealed-values';

@Injectable()
export class HcmService {
  constructor(
    @InjectRepository(Employee)
    private readonly employeeRepository: Repository<Employee>,
    @InjectRepository(Department)
    private readonly departmentRepository: Repository<Department>,
    @InjectRepository(EmployeeCompensation)
    private readonly compensationRepository: Repository<EmployeeCompensation>,
    private readonly identityDocuments: IdentityDocumentService,
    private readonly tenantCountry: TenantCountryResolver,
    private readonly sealed: SealedValues,
  ) {}

  // ── Employees ────────────────────────────────────────────────────────────────

  async findAllEmployees(
    organizationId: string,
    query: { page?: number; pageSize?: number } = {},
  ): Promise<Page<Employee>> {
    const paging = resolvePaging(query.page, query.pageSize);
    const [rows, total] = await this.employeeRepository.findAndCount({
      where: { organizationId },
      order: { lastName: 'ASC', firstName: 'ASC' },
      skip: paging.skip,
      take: paging.take,
    });
    return toPage(rows, total, paging);
  }

  async findOneEmployee(id: string, organizationId: string): Promise<Employee> {
    const employee = await this.employeeRepository.findOne({
      where: { id, organizationId },
    });
    if (!employee) {
      throw new NotFoundError('hcm.employee_not_found', { id });
    }
    return employee;
  }

  async createEmployee(dto: CreateEmployeeDto, organizationId: string): Promise<Employee> {
    const identity = await this.resolveIdentityDocument(dto, organizationId);
    await this.assertStatutoryIdentifiers(dto, organizationId);

    // The blind index is what enforces one employee per document per tenant without the database
    // ever holding the document in the clear: the transformer encrypts the value, and this HMAC of
    // it backs the unique index. It hashes the CANONICAL form, so `001-1234567-8` and `00112345678`
    // are recognised as the same person rather than saved twice.
    const { initialCompensation, ...fields } = dto;
    const employee = this.employeeRepository.create({
      ...fields,
      ...identity,
      organizationId,
      identityDocumentHash: this.sealed.fingerprint(identity.identityDocument),
    });
    if (!initialCompensation) return this.saveEmployee(employee);
    await this.assertDocumentIsFree(employee);

    // The person and their starting pay, together: a hire saved without the salary it was agreed
    // at is a payroll run that skips them.
    const effectiveFrom = initialCompensation.effectiveFrom ?? dto.hireDate;
    if (!effectiveFrom) throw new BadRequestError('hcm.initial_compensation_needs_date');
    const currencyCode = await this.compensationCurrency(organizationId, initialCompensation.currencyCode);
    return this.employeeRepository.manager.transaction(async (manager) => {
      let saved: Employee;
      try {
        saved = await manager.save(employee);
      } catch (error) {
        if ((error as { code?: string }).code === '23505') {
          throw new ConflictError('hcm.employee_with_national_id_email_already');
        }
        throw error;
      }
      await manager.save(
        manager.create(EmployeeCompensation, {
          ...initialCompensation,
          currencyCode,
          effectiveFrom,
          employeeId: saved.id,
          organizationId,
        }),
      );
      return saved;
    });
  }

  async updateEmployee(
    id: string,
    dto: UpdateEmployeeDto,
    organizationId: string,
  ): Promise<Employee> {
    const employee = await this.findOneEmployee(id, organizationId);
    await this.assertStatutoryIdentifiers(dto, organizationId);

    // Re-validate whenever either half of the pair moves. Changing only the TYPE — correcting a
    // cédula wrongly filed as a passport — has to re-check the value against the new rule, which a
    // guard on `identityDocument` alone would miss.
    const identityTouched =
      dto.identityDocument !== undefined ||
      dto.identityDocumentType !== undefined ||
      dto.identityDocumentCountry !== undefined;

    const merged = this.employeeRepository.merge(employee, dto);
    if (identityTouched) {
      const identity = await this.resolveIdentityDocument(
        {
          identityDocument: dto.identityDocument ?? employee.identityDocument ?? undefined,
          identityDocumentType:
            dto.identityDocumentType ?? employee.identityDocumentTypeCode ?? undefined,
          identityDocumentCountry:
            dto.identityDocumentCountry ?? employee.identityDocumentCountry ?? undefined,
        },
        organizationId,
      );
      Object.assign(merged, identity);
      merged.identityDocumentHash = this.sealed.fingerprint(identity.identityDocument);
    }
    return this.saveEmployee(merged);
  }

  /**
   * Validate an employee's identity document against the rule that belongs to it.
   *
   * ## What this replaces
   *
   * `@IsIdentityDocumentForType()`, a synchronous class-validator decorator that ran before
   * anything knew which tenant the request belonged to. Having no country, it applied the Dominican
   * JCE modulus-10 rule to `CEDULA` and the DGII modulus-11 rule to `RNC` — for every market. A US
   * tenant, whose interface asked for an "SSN" because the `en-US` translation patch relabelled the
   * same enum value, had every nine-digit SSN rejected for not being an eleven-digit Dominican
   * cédula. Seven markets could not store an employee's document at all.
   *
   * Three things had to move for that to be fixable: the country has to be resolved (from the
   * organization, not assumed), the rule has to be looked up (from the catalogue, not switched on),
   * and the value has to be stored canonically (by the catalogue's rule, not by deleting every
   * non-digit).
   *
   * A document that is present and wrong is refused, as is one whose TYPE the country does not
   * issue. And a country whose catalogue marks the payroll document `required` no longer accepts an
   * employee with none: payroll cannot file for someone it cannot name to the social-security
   * authority, so the gap is caught at the register rather than when the TSS or IMSS return is
   * assembled (A-06). Editing a field other than the document leaves a stored one untouched.
   */
  private async resolveIdentityDocument(
    dto: Pick<
      CreateEmployeeDto,
      'identityDocument' | 'identityDocumentType' | 'identityDocumentCountry'
    >,
    organizationId: string,
  ): Promise<{
    identityDocument: string | null;
    identityDocumentTypeCode: string | null;
    identityDocumentCountry: string | null;
  }> {
    const raw = dto.identityDocument?.trim() ?? '';

    // The tenant country decides which documents exist and which are required. It is resolved
    // strictly when there is a value to validate; when there is not, a tenant whose country was
    // never set is allowed to clear the field rather than fail on an unrelated defect — but a
    // tenant that DOES have a country still has its `required` payroll document enforced below.
    const country = raw
      ? await this.tenantCountry.resolve(organizationId)
      : await this.tenantCountry.resolveOrNull(organizationId);
    if (!raw && !country) {
      return { identityDocument: null, identityDocumentTypeCode: null, identityDocumentCountry: null };
    }

    const resolved = await this.identityDocuments.resolveParty({
      value: dto.identityDocument,
      typeCode: dto.identityDocumentType,
      documentCountry: dto.identityDocumentCountry,
      fallbackCountry: country as string,
      appliesTo: 'individual',
      usedFor: 'payroll',
      enforceRequirement: true,
    });

    if (!resolved.ok) {
      switch (resolved.reason) {
        case 'value_required':
          throw new UnprocessableEntityError('hcm.identity_document_required', {
            country: resolved.country,
          });
        case 'type_required':
          throw new UnprocessableEntityError('hcm.identity_document_type_required', {
            country: resolved.country,
          });
        case 'type_not_issued':
          throw new UnprocessableEntityError('hcm.identity_document_type_not_issued', {
            code: resolved.code,
            country: resolved.country,
          });
        default:
          throw new UnprocessableEntityError('hcm.identity_document_invalid', {
            document: resolved.documentLabel,
          });
      }
    }

    return {
      identityDocument: resolved.value,
      identityDocumentTypeCode: resolved.typeCode,
      identityDocumentCountry: resolved.countryCode,
    };
  }

  /**
   * Check the social-security identifiers against the country's payroll strategy.
   *
   * The Dominican NSS format used to be a `@Matches(/^\d{7,11}$/)` on the shared DTO, applied to
   * every country's employees. The rule now comes from the jurisdiction that imposes it; a country
   * whose strategy declares none imposes none, which is correct for a market this product has not
   * modelled yet and is strictly better than borrowing another country's rule.
   */
  private async assertStatutoryIdentifiers(
    dto: Partial<CreateEmployeeDto>,
    organizationId: string,
  ): Promise<void> {
    const country = await this.tenantCountry.resolveOrNull(organizationId);
    const specs = payrollEngineFor(country)?.statutoryIdentifiers ?? [];
    if (!specs.length) return;
    for (const spec of specs) {
      const value = this.statutoryValue(dto, spec);
      if (value === undefined || value === null || value === '') {
        if (spec.required) {
          throw new UnprocessableEntityError(spec.messageKey, { field: spec.field });
        }
        continue;
      }
      if (spec.pattern && !new RegExp(spec.pattern).test(value)) {
        throw new UnprocessableEntityError(spec.messageKey, { field: spec.field });
      }
    }
  }

  /** A statutory field is either one of the three columns or a key inside `statutoryEnrolment`. */
  private statutoryValue(
    dto: Partial<CreateEmployeeDto>,
    spec: StatutoryIdentifierSpec,
  ): string | undefined {
    const direct = (dto as Record<string, unknown>)[spec.field];
    if (typeof direct === 'string') return direct;
    const extra = dto.statutoryEnrolment?.[spec.field];
    return typeof extra === 'string' ? extra : undefined;
  }

  /**
   * The document types this tenant's employee form may offer.
   *
   * The form used to carry three `<option>` elements written into the template. This is what it
   * reads instead, and it is the same catalogue the validator above consults — which is the
   * arrangement that stops the two from disagreeing, as they did for seven markets.
   */
  async identityDocumentTypesFor(organizationId: string): Promise<IdentityDocumentType[]> {
    const country = await this.tenantCountry.resolve(organizationId);
    return this.identityDocuments.listForCountry(country, {
      appliesTo: 'individual',
      usedFor: 'payroll',
    });
  }

  /**
   * The statutory (social-security) identifiers this tenant's country asks of an employee.
   *
   * The form used to render one fixed "NSS" input — the Dominican shape — for every market. This is
   * what it reads instead: the specs the country's payroll jurisdiction declares, the same ones
   * {@link assertStatutoryIdentifiers} validates against, so the fields offered and the values
   * accepted are the same set by construction. A country whose jurisdiction is not modelled yet
   * returns an empty list, and the form falls back to the three neutral fields with no per-country
   * rule — the same graceful degradation the validator applies.
   */
  async statutoryIdentifierTypesFor(
    organizationId: string,
  ): Promise<readonly StatutoryIdentifierSpec[]> {
    const country = await this.tenantCountry.resolveOrNull(organizationId);
    return payrollEngineFor(country)?.statutoryIdentifiers ?? [];
  }

  /**
   * Soft delete — and, for anyone who has been paid, only after they have LEFT.
   *
   * A person with payroll history is never physically removed (their payslips, entries and TSS
   * filings name them). But removing an ACTIVE employee who has been paid skipped the termination
   * itself: no exit date, no reason, and the social-security filing of the month never learned
   * they had gone. HR systems keep the two apart — an erroneous hire with no history can simply be
   * removed; anyone else is terminated first, and only then archived from the register.
   */
  async removeEmployee(id: string, organizationId: string): Promise<void> {
    const employee = await this.findOneEmployee(id, organizationId);
    if (employee.employmentStatus !== EmploymentStatus.TERMINATED) {
      const [{ paid }] = await this.employeeRepository.manager.query(
        `SELECT (EXISTS (SELECT 1 FROM payslips WHERE organization_id = $1 AND employee_id = $2)
              OR EXISTS (SELECT 1 FROM payroll_inputs WHERE organization_id = $1 AND employee_id = $2)) AS paid`,
        [organizationId, employee.id],
      );
      if (paid) throw new ConflictError('hcm.employee_with_payroll_terminate_first');
    }
    await this.employeeRepository.softDelete({ id, organizationId });
  }

  /**
   * The unique index compares fingerprints made with one key. While the key is being changed, the
   * people nobody has written since still have the one of before, which the index does not find.
   */
  private async assertDocumentIsFree(employee: Employee): Promise<void> {
    const [, ...earlier] = this.sealed.fingerprints(employee.identityDocument);
    if (!earlier.length) return;
    const same = await this.employeeRepository.findOne({
      where: { organizationId: employee.organizationId, identityDocumentHash: In(earlier), ...(employee.id ? { id: Not(employee.id) } : {}) },
      select: { id: true },
    });
    if (same) throw new ConflictError('hcm.employee_with_national_id_email_already');
  }

  /** Save translating the document unique-index violation into a clear, localized conflict. */
  private async saveEmployee(employee: Employee): Promise<Employee> {
    await this.assertDocumentIsFree(employee);
    try {
      return await this.employeeRepository.save(employee);
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new ConflictError('hcm.employee_with_national_id_email_already');
      }
      throw error;
    }
  }

  // ── Compensation (versioned salary) ───────────────────────────────────────────

  /**
   * The currency a salary is agreed in: the one stated, else the one the company's country pays
   * its payroll in. The column used to default to `DOP`, so a salary recorded without one by a
   * Mexican or Guatemalan company was stored in pesos dominicanos.
   */
  private async compensationCurrency(organizationId: string, stated: string | undefined): Promise<string> {
    if (stated?.trim()) return stated.trim().toUpperCase();
    const country = await this.tenantCountry.resolve(organizationId);
    const currency = marketFor(country).profile?.currency;
    if (!currency) throw new BadRequestError('hcm.compensation_currency_unknown', { country });
    return currency;
  }

  /** Record a salary effective from a date — a new row, never an overwrite of the prior one. */
  async addCompensation(
    employeeId: string,
    dto: CreateCompensationDto,
    organizationId: string,
  ): Promise<EmployeeCompensation> {
    await this.findOneEmployee(employeeId, organizationId);
    const compensation = this.compensationRepository.create({
      ...dto,
      currencyCode: await this.compensationCurrency(organizationId, dto.currencyCode),
      employeeId,
      organizationId,
    });
    try {
      return await this.compensationRepository.save(compensation);
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new ConflictError('hcm.compensation_with_effective_date_already_exists');
      }
      throw error;
    }
  }

  /** An employee's salary history, newest first. */
  async listCompensations(
    employeeId: string,
    organizationId: string,
  ): Promise<EmployeeCompensation[]> {
    await this.findOneEmployee(employeeId, organizationId);
    return this.compensationRepository.find({
      where: { employeeId, organizationId },
      order: { effectiveFrom: 'DESC' },
    });
  }

  // ── Departments ──────────────────────────────────────────────────────────────

  findAllDepartments(organizationId: string): Promise<Department[]> {
    return this.departmentRepository.find({
      where: { organizationId },
      order: { name: 'ASC' },
    });
  }

  async findOneDepartment(id: string, organizationId: string): Promise<Department> {
    const department = await this.departmentRepository.findOne({
      where: { id, organizationId },
    });
    if (!department) {
      throw new NotFoundError('hcm.department_not_found', { id });
    }
    return department;
  }

  async createDepartment(dto: CreateDepartmentDto, organizationId: string): Promise<Department> {
    const name = dto.name.trim();
    await this.assertDepartmentNameFree(organizationId, name);
    const department = this.departmentRepository.create({ ...dto, name, organizationId });
    return this.departmentRepository.save(department);
  }

  /**
   * One department per name in a company (QA R3-M12: two «Operaciones» were accepted, and every
   * department picker then offered both with nothing to tell them apart). Compared without case or
   * surrounding spaces, which is how a person reads them.
   */
  private async assertDepartmentNameFree(organizationId: string, name: string, exceptId?: string): Promise<void> {
    const clash = await this.departmentRepository
      .createQueryBuilder('d')
      .where('d.organization_id = :organizationId', { organizationId })
      .andWhere('lower(trim(d.name)) = lower(:name)', { name })
      .andWhere(exceptId ? 'd.id <> :exceptId' : '1 = 1', { exceptId })
      .getExists();
    if (clash) throw new ConflictError('hcm.department_name_taken', { name });
  }

  async updateDepartment(
    id: string,
    dto: UpdateDepartmentDto,
    organizationId: string,
  ): Promise<Department> {
    const department = await this.findOneDepartment(id, organizationId);
    if (dto.name !== undefined) {
      dto = { ...dto, name: dto.name.trim() };
      await this.assertDepartmentNameFree(organizationId, dto.name as string, id);
    }
    return this.departmentRepository.save(
      this.departmentRepository.merge(department, dto),
    );
  }

  /**
   * Delete a department nobody works in.
   *
   * Deleting one with people in it answered 204 and left them assigned to a department that no
   * longer existed ("—" on their record, QA C-03). Active employees block the delete; people who
   * have already left (soft-deleted) are detached in the same transaction, since their payslips
   * keep their own snapshot and nothing else resolves the link.
   */
  async removeDepartment(id: string, organizationId: string): Promise<void> {
    await this.findOneDepartment(id, organizationId);
    await this.departmentRepository.manager.transaction(async (manager) => {
      await assertNoDependents(
        manager,
        id,
        [{ table: 'employees', column: 'department_id', label: 'common.dependents.employees', where: 'deleted_at IS NULL' }],
        'hcm.department_delete_blocked',
      );
      await manager.query(
        'UPDATE employees SET department_id = NULL WHERE department_id = $1 AND deleted_at IS NOT NULL',
        [id],
      );
      await manager.delete(Department, { id, organizationId });
    });
  }
}
