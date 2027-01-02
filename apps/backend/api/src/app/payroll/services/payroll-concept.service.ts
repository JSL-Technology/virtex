import { Injectable } from '@nestjs/common';
import { Repository } from 'typeorm';
import { ConflictError, ForbiddenError, NotFoundError } from '../../i18n/localized.exception';
import { PayrollConcept } from '../entities/payroll-concept.entity';
import { CreateConceptDto } from '../dto/create-concept.dto';
import { UpdateConceptDto } from '../dto/update-concept.dto';
import { InjectTenantRepository } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * The tenant's catalogue of payroll concepts — the configurable earnings, deductions and employer
 * costs the calculation consumes.
 *
 * Concepts are configuration, not code: "add a transport allowance", "start deducting a cooperative
 * saving", "this bonus is taxable but that one is not" are rows managed here, and the engine reads
 * them. System concepts (seeded, `isSystem`) cannot be deleted by a tenant because a run or an input
 * may reference them; they can be deactivated instead.
 */
@Injectable()
export class PayrollConceptService {
  constructor(
    @InjectTenantRepository(PayrollConcept)
    private readonly concepts: Repository<PayrollConcept>,
  ) {}

  list(organizationId: string, includeInactive = false): Promise<PayrollConcept[]> {
    return this.concepts.find({
      where: includeInactive ? { organizationId } : { organizationId, active: true },
      order: { sortOrder: 'ASC', code: 'ASC' },
    });
  }

  async findOne(id: string, organizationId: string): Promise<PayrollConcept> {
    const concept = await this.concepts.findOne({ where: { id, organizationId } });
    if (!concept) throw new NotFoundError('payroll.concept_id_not_found', { id });
    return concept;
  }

  async create(dto: CreateConceptDto, organizationId: string): Promise<PayrollConcept> {
    const concept = this.concepts.create({ ...dto, organizationId, isSystem: false });
    try {
      return await this.concepts.save(concept);
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new ConflictError('payroll.concept_with_code_p1_already_exists', { p1: dto.code });
      }
      throw error;
    }
  }

  async update(id: string, dto: UpdateConceptDto, organizationId: string): Promise<PayrollConcept> {
    const concept = await this.findOne(id, organizationId);
    return this.concepts.save(this.concepts.merge(concept, dto));
  }

  /** Delete a tenant-defined concept. A seeded system concept is deactivated, never removed. */
  async remove(id: string, organizationId: string): Promise<void> {
    const concept = await this.findOne(id, organizationId);
    if (concept.isSystem) {
      throw new ForbiddenError('payroll.system_concept_cannot_deleted_deactivate_instead');
    }
    // A concept that has been paid, or is entered on a run, is part of the payroll's history:
    // payslips and the year-end totals by concept name it by code. Deactivated, it stops being
    // offered; deleted, a pending run would lose an input and a report would lose a column.
    const [{ used }] = await this.concepts.manager.query(
      `SELECT (EXISTS (SELECT 1 FROM payslip_lines WHERE organization_id = $1 AND concept_code = $2)
            OR EXISTS (SELECT 1 FROM payroll_inputs WHERE organization_id = $1 AND concept_code = $2)) AS used`,
      [organizationId, concept.code],
    );
    if (used) throw new ConflictError('payroll.concept_in_use_deactivate_instead');
    await this.concepts.delete({ id, organizationId });
  }
}
