import { NavigationActionsService } from '../../../core/navigation/navigation-actions.service';
import { DocumentIntentService } from '../../../core/navigation/document-intent.service';
import { ListMenuConfig, VX_CONTEXT_MENU } from '../../../shared/components/context-menu';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { Calculator, LucideAngularModule, RotateCw, UserPlus } from 'lucide-angular';
import { forkJoin, catchError, of } from 'rxjs';
import { ListShellComponent } from '../../../shared/components/gestures';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import type { EmploymentStatusValue } from '@virtex/shared/types';
import {
  Department,
  Employee,
  HcmService,
} from '../../../core/api/hcm.service';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { CanOpenDirective } from '../../../core/modules/can-open.directive';
import { VX_SORT, sortable } from '../../../shared/components/sort';
import { RowLinkDirective } from '../../../shared/directives/row-link.directive';
import { refreshable } from '../../../core/http/reads/refreshable';

/** Qué significa la situación de un empleado. El color lo pone `vx-badge`, una vez. */
const STATUS_TONE: Record<EmploymentStatusValue, VxTone> = {
  ACTIVE: 'ok',
  SUSPENDED: 'warning',
  TERMINATED: 'danger',
};

/**
 * The employee register.
 *
 * ## What existed
 *
 * Nothing reachable. Fourteen HCM endpoints — the register, the encrypted fiscal identity, the
 * versioned pay history, the departments — had been live since the payroll module shipped, and the
 * only HR screen in the product was a placeholder reading "Employee records, payroll, and
 * performance management" over an empty page, in English, whatever language the reader had chosen.
 * A tenant could run payroll through a REST client and nowhere else.
 */
@Component({
  selector: 'app-employees-page',
  standalone: true,
  imports: [...VX_CONTEXT_MENU, RowLinkDirective, ...VX_SORT, CanOpenDirective, CommonModule, RouterLink, LucideAngularModule, TranslateModule, ...FORMAT_PIPES, ListShellComponent, VxBadgeComponent],
  templateUrl: './employees.page.html',
  styleUrls: ['./employees.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EmployeesPage {
  private readonly menuIntents = inject(DocumentIntentService);
  private readonly menuNavigation = inject(NavigationActionsService);

  readonly employeesMenu: ListMenuConfig<Employee> = {
    resource: 'employees',
    row: (ctx) => {
      const employee = ctx.entity as Employee;
      const path = `/hcm/employees/${employee.id}/edit`;
      const ask = (action: string) => this.menuIntents.request(path, action);
      return [
        {
          id: 'document',
          items: [
            { id: 'severance', label: 'hcm.employees.form.severance_calculation', icon: Calculator, permission: 'payroll:process', run: () => ask('severance') },
          ],
        },
        { id: 'list', items: [{ id: 'refresh', label: 'actions.refresh', icon: RotateCw, run: () => this.registerRead.load() }] },
      ];
    },
  };

  private readonly translate = inject(TranslateService);
  /** Sortable by its headers (QA B-01). */
  readonly table = sortable(() => this.visible(), { name: (employee) => `${employee.lastName}, ${employee.firstName}`, department: (employee) => this.departmentOf(employee), status: (employee) => this.translate.instant('hcm.employees.status_label.' + employee.employmentStatus) });
  private readonly hcm = inject(HcmService);

  protected readonly AddIcon = UserPlus;

  /** The list and the departments its rows name. */
  protected readonly registerRead = refreshable(() =>
    forkJoin({
      employees: this.hcm.listEmployees({ pageSize: 200 }),
      departments: this.hcm.listDepartments().pipe(catchError(() => of([] as Department[]))),
    }),
  );
  readonly employees = computed<Employee[]>(() => this.registerRead.value()?.employees.rows ?? []);
  readonly departments = computed<Department[]>(() => this.registerRead.value()?.departments ?? []);
  readonly search = signal('');
  /** Terminated people stay in the register for history; showing them by default buries the team. */
  readonly includeInactive = signal(false);

  readonly visible = computed(() => {
    const term = this.search().trim().toLowerCase();
    return this.employees()
      .filter((employee) => this.includeInactive() || employee.employmentStatus !== 'TERMINATED')
      .filter(
        (employee) =>
          !term ||
          `${employee.firstName} ${employee.lastName}`.toLowerCase().includes(term) ||
          (employee.email ?? '').toLowerCase().includes(term) ||
          (employee.jobTitle ?? '').toLowerCase().includes(term),
      );
  });

  private readonly departmentNames = computed(
    () => new Map(this.departments().map((department) => [department.id, department.name])),
  );

  constructor() {
    this.registerRead.load();
  }

  departmentOf(employee: Employee): string {
    return employee.departmentId ? this.departmentNames().get(employee.departmentId) ?? '—' : '—';
  }

  statusTone(status: EmploymentStatusValue): VxTone {
    return STATUS_TONE[status] ?? 'neutral';
  }
}
