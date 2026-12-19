import { hasPermission } from '@virtex/shared/util-auth';
import { ForbiddenError } from '../i18n/localized.exception';
import { RequireStepUp, StepUpScope } from '../auth/contracts/step-up.contract';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { HcmService } from './hcm.service';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../security/principal';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { AuditAccess } from '../audit/audit-access.decorator';
import { AuditAccessInterceptor } from '../audit/audit-access.interceptor';
import { ActionType } from '../audit/entities/audit-log.entity';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import { CreateDepartmentDto } from './dto/create-department.dto';
import { UpdateDepartmentDto } from './dto/update-department.dto';
import { CreateCompensationDto } from './dto/create-compensation.dto';
import { Employee } from './entities/employee.entity';
import { Page } from '../common/pagination';
import { InModule } from '../shared/product-scope/product-scope';

/**
 * Whether a request touches where an employee's wages are paid: the bank, the account number or
 * its type. Those fields re-authenticate; the rest of the employee record does not.
 */
function changesPayoutDestination(request: { body?: unknown }): boolean {
  const body = (request.body ?? {}) as Record<string, unknown>;
  return ['bankName', 'bankAccountNumber', 'bankAccountType'].some((field) => field in body);
}

/** A hire that also sets pay — where it is paid, or how much — re-authenticates once for both. */
function touchesPay(request: { body?: unknown }): boolean {
  const body = (request.body ?? {}) as Record<string, unknown>;
  return changesPayoutDestination(request) || 'initialCompensation' in body;
}

@InModule('rrhh')
@Controller('hcm')
@UseInterceptors(AuditAccessInterceptor)
export class HcmController {
  constructor(private readonly hcmService: HcmService) {}

  // ── Employees ────────────────────────────────────────────────────────────────

  /**
   * The identity documents this tenant's country issues to a natural person, for the employee form.
   *
   * The form used to carry three `<option>` elements — `CEDULA`, `PASSPORT`, `RNC` — written into
   * the template, relabelled per locale by the translation catalogue, and validated on the server
   * with the Dominican algorithms whatever the label said. This endpoint and
   * `HcmService.resolveIdentityDocument` read the same catalogue rows, which is what makes the
   * options offered and the values accepted the same set by construction.
   */
  @Get('identity-document-types')
  @HasPermission(PERMISSIONS.HCM_VIEW)
  async getIdentityDocumentTypes(@CurrentUser() user: AuthenticatedUser) {
    const rows = await this.hcmService.identityDocumentTypesFor(user.organizationId);
    return rows.map((row) => ({
      code: row.code,
      countryCode: row.countryCode,
      labelKey: row.labelKey,
      labelVerbatim: row.labelVerbatim,
      example: row.example,
      pattern: row.pattern,
      requirement: row.requirement,
      isDefault: row.isDefault,
    }));
  }

  /**
   * The statutory identifiers this tenant's country asks of an employee — the worker's social-
   * security number, pension and health carrier, and any further one the country's filings need.
   *
   * Parallel to `identity-document-types`: the form renders the fields the country's payroll
   * strategy declares (label, shape, whether required) instead of the three fixed inputs it used to
   * hardcode, and those are the same specs the server validates against. Empty for a market whose
   * payroll rules are not modelled yet — the form then shows the three neutral fields unconstrained.
   */
  @Get('statutory-identifier-types')
  @HasPermission(PERMISSIONS.HCM_VIEW)
  async getStatutoryIdentifierTypes(@CurrentUser() user: AuthenticatedUser) {
    const specs = await this.hcmService.statutoryIdentifierTypesFor(user.organizationId);
    return specs.map((spec) => ({
      field: spec.field,
      labelKey: spec.labelKey,
      pattern: spec.pattern,
      required: spec.required,
    }));
  }

  @Get('employees')
  @HasPermission(PERMISSIONS.HCM_VIEW)
  async findAllEmployees(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: number,
    @Query('pageSize') pageSize?: number,
  ) {
    const result = await this.hcmService.findAllEmployees(user.organizationId, { page, pageSize });
    return { ...result, rows: result.rows.map((e) => this.redact(e, user)) } as Page<Employee>;
  }

  @Get('employees/:id')
  @HasPermission(PERMISSIONS.HCM_VIEW)
  async findOneEmployee(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.redact(await this.hcmService.findOneEmployee(id, user.organizationId), user);
  }

  /**
   * An employee's decrypted cédula and bank account.
   *
   * Separate route, separate permission, and audited — reading someone's national id and the
   * account their wages go to is an event a compliance officer must be able to reconstruct, not a
   * field that rides along on every list.
   */
  @Get('employees/:id/sensitive')
  @RequireStepUp(StepUpScope.VIEW_PAYROLL_DATA)
  @HasPermission(PERMISSIONS.HCM_VIEW_SENSITIVE)
  @AuditAccess({ entity: 'employee_pii', action: ActionType.READ, identifiers: ['id'] })
  async sensitive(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    const e = await this.hcmService.findOneEmployee(id, user.organizationId);
    return {
      id: e.id,
      identityDocument: e.identityDocument,
      identityDocumentTypeCode: e.identityDocumentTypeCode,
      identityDocumentCountry: e.identityDocumentCountry,
      bankName: e.bankName,
      bankAccountNumber: e.bankAccountNumber,
      bankAccountType: e.bankAccountType,
    };
  }

  @Post('employees')
  // Where wages are paid, and the starting salary, are set here too; that part re-authenticates
  // (once for both), the rest of the record not.
  @RequireStepUp(StepUpScope.MANAGE_COMPENSATION, { when: touchesPay })
  @HasPermission(PERMISSIONS.HCM_MANAGE)
  async createEmployee(@Body() dto: CreateEmployeeDto, @CurrentUser() user: AuthenticatedUser) {
    // Setting a salary is the payroll-compensation right, whichever form it is set from.
    if (dto.initialCompensation && !hasPermission(user.permissions, [PERMISSIONS.PAYROLL_EDIT_COMPENSATION])) {
      throw new ForbiddenError('auth.you_do_not_have_permission_perform');
    }
    return this.redact(await this.hcmService.createEmployee(dto, user.organizationId), user);
  }

  @Patch('employees/:id')
  // Editing a name is routine; redirecting someone's wages to another account is not.
  @RequireStepUp(StepUpScope.MANAGE_COMPENSATION, { when: changesPayoutDestination })
  @HasPermission(PERMISSIONS.HCM_MANAGE)
  async updateEmployee(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: UpdateEmployeeDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.redact(await this.hcmService.updateEmployee(id, dto, user.organizationId), user);
  }

  @Delete('employees/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @HasPermission(PERMISSIONS.HCM_MANAGE)
  removeEmployee(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hcmService.removeEmployee(id, user.organizationId);
  }

  // ── Compensation (versioned salary) ───────────────────────────────────────────

  @Get('employees/:id/compensation')
  @RequireStepUp(StepUpScope.VIEW_PAYROLL_DATA)
  @HasPermission(PERMISSIONS.PAYROLL_VIEW_COMPENSATION)
  @AuditAccess({ entity: 'employee_compensation', action: ActionType.READ, identifiers: ['id'] })
  listCompensation(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hcmService.listCompensations(id, user.organizationId);
  }

  // Writing a salary is recorded by the FinancialAuditSubscriber (employee_compensations is audited),
  // so a pay change always leaves an actor behind it.
  @Post('employees/:id/compensation')
  @RequireStepUp(StepUpScope.MANAGE_COMPENSATION)
  @HasPermission(PERMISSIONS.PAYROLL_EDIT_COMPENSATION)
  addCompensation(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: CreateCompensationDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hcmService.addCompensation(id, dto, user.organizationId);
  }

  // ── Departments ──────────────────────────────────────────────────────────────

  @Get('departments')
  @HasPermission(PERMISSIONS.HCM_VIEW)
  findAllDepartments(@CurrentUser() user: AuthenticatedUser) {
    return this.hcmService.findAllDepartments(user.organizationId);
  }

  @Get('departments/:id')
  @HasPermission(PERMISSIONS.HCM_VIEW)
  findOneDepartment(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hcmService.findOneDepartment(id, user.organizationId);
  }

  @Post('departments')
  @HasPermission(PERMISSIONS.HCM_MANAGE)
  createDepartment(@Body() dto: CreateDepartmentDto, @CurrentUser() user: AuthenticatedUser) {
    return this.hcmService.createDepartment(dto, user.organizationId);
  }

  @Patch('departments/:id')
  @HasPermission(PERMISSIONS.HCM_MANAGE)
  updateDepartment(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: UpdateDepartmentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hcmService.updateDepartment(id, dto, user.organizationId);
  }

  @Delete('departments/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @HasPermission(PERMISSIONS.HCM_MANAGE)
  removeDepartment(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hcmService.removeDepartment(id, user.organizationId);
  }

  /**
   * Strip the encrypted PII from a register response unless the caller may see it.
   *
   * `findOne` decrypts the cédula and bank account through the column transformer, so without this a
   * holder of the ordinary `HCM_VIEW` would receive them in the list payload. Sensitive data leaves
   * only through the dedicated, audited route above.
   */
  private redact(employee: Employee, user: AuthenticatedUser): Employee {
    // The shared matcher, so `'hcm:*'` sees what the dedicated sensitive route would show it.
    const maySeeSensitive = hasPermission(user.permissions ?? [], [PERMISSIONS.HCM_VIEW_SENSITIVE]);
    const { identityDocumentHash, ...rest } = employee;
    void identityDocumentHash;
    if (maySeeSensitive) return rest as Employee;
    return { ...rest, identityDocument: null, bankAccountNumber: null } as Employee;
  }
}
