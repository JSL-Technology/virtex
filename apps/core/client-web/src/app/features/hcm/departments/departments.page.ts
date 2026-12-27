import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { LucideAngularModule, Plus, Pencil, Trash2 } from 'lucide-angular';
import { ListShellComponent } from '../../../shared/components/gestures';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { NotificationService } from '../../../core/services/notification';
import { Department, HcmService } from '../../../core/api/hcm.service';
import { VX_SORT, sortable } from '../../../shared/components/sort';
import { EditOnlyDirective } from '../../../shared/directives/edit-only.directive';
import { injectScreenAccess } from '../../../core/modules/screen-access';
import { refreshable } from '../../../core/http/reads/refreshable';

/**
 * Departments: the company's own structure, and the cost centre each part posts to.
 *
 * The endpoints existed and nothing called them, so an employee's department could be set only
 * through a REST client — which meant, in practice, that every employee had none, and the payroll
 * entry could not be split by cost centre.
 *
 * Edited inline rather than through a form page: a department is a name and a cost centre, and a
 * whole screen for two fields is a screen nobody opens twice.
 */
@Component({
  selector: 'app-departments-page',
  standalone: true,
  imports: [EditOnlyDirective, ...VX_SORT, CommonModule, LucideAngularModule, TranslateModule, ListShellComponent],
  templateUrl: './departments.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DepartmentsPage {
  protected readonly access = injectScreenAccess();
  /** Sortable by its headers (QA B-01). */
  readonly table = sortable(() => this.departments());
  private readonly hcm = inject(HcmService);
  private readonly notifications = inject(NotificationService);
  private readonly consequences = inject(ConsequencesService);

  protected readonly AddIcon = Plus;
  protected readonly EditIcon = Pencil;
  protected readonly DeleteIcon = Trash2;

  protected readonly departmentsRead = refreshable(() => this.hcm.listDepartments());
  readonly departments = computed<Department[]>(() => this.departmentsRead.value() ?? []);
  readonly busy = signal(false);

  readonly creating = signal(false);
  /** Saving with no name used to do nothing at all (QA A-15). Now it says why. */
  readonly nameError = signal(false);
  readonly editing = signal<string | null>(null);

  readonly isEmpty = computed(() => !this.departmentsRead.loading() && this.departments().length === 0);

  constructor() {
    this.departmentsRead.load();
  }

  create(nameInput: HTMLInputElement, costInput: HTMLInputElement): void {
    const trimmed = nameInput.value.trim();
    if (!trimmed) {
      this.nameError.set(true);
      nameInput.focus();
      return;
    }
    if (this.nameTaken(trimmed)) {
      this.notifications.showError('hcm.department_name_taken', { name: trimmed });
      nameInput.focus();
      return;
    }
    this.busy.set(true);
    this.hcm.createDepartment({ name: trimmed, costCenter: costInput.value.trim() || undefined }).subscribe({
      next: () => {
        // Cleared only once saved: a refused save keeps what was typed so it can be corrected.
        nameInput.value = '';
        costInput.value = '';
        this.busy.set(false);
        this.creating.set(false);
        this.departmentsRead.load();
      },
      error: (error) => this.fail(error),
    });
  }

  update(department: Department, name: string, costCenter: string): void {
    const trimmed = name.trim();
    if (!trimmed) {
      this.nameError.set(true);
      return;
    }
    if (this.nameTaken(trimmed, department.id)) {
      this.notifications.showError('hcm.department_name_taken', { name: trimmed });
      return;
    }
    this.busy.set(true);
    this.hcm
      .updateDepartment(department.id, { name: trimmed, costCenter: costCenter.trim() || undefined })
      .subscribe({
        next: () => { this.busy.set(false); this.editing.set(null); this.departmentsRead.load(); },
        error: (error) => this.fail(error),
      });
  }

  async remove(department: Department): Promise<void> {
    const consent = await this.consequences.ask('delete_department', { name: department.name });
    if (!consent) return;

    this.busy.set(true);
    this.hcm.removeDepartment(department.id, consent).subscribe({
      next: () => { this.busy.set(false); this.departmentsRead.load(); },
      error: (error) => this.fail(error),
    });
  }

  /** Whether another department already has this name, as a person reads it (QA R3-M12). */
  private nameTaken(name: string, exceptId?: string): boolean {
    const wanted = name.trim().toLocaleLowerCase();
    return this.departments().some((d) => d.id !== exceptId && d.name.trim().toLocaleLowerCase() === wanted);
  }

  private fail(error: unknown): void {
    this.busy.set(false);
    this.notifications.showHttpError(error, 'hcm.departments.save_failed');
  }
}
