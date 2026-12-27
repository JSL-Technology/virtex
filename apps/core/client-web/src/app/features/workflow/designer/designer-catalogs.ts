import { Injectable, computed, inject, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { roleLabel } from '../../../shared/pipes/role-name.pipe';
import { eventFieldLabel } from '../data/workflow-labels';
import {
  WorkflowActionCatalogueItem,
  WorkflowEventCatalogue,
  WorkflowService,
  WorkflowVariable,
} from '../data/workflow.service';
import { ConditionVariable } from './condition-editor.component';
import { DesignerStore } from './designer-store';
import { leaveToWindow } from '../../../core/http/reads/leave-to-window';
import { Choices } from '../../../shared/choices';

export interface RoleOption {
  id: string;
  name: string;
  label: string;
  canAct?: boolean;
  members?: number;
}

/**
 * What the designer offers in its pickers, loaded once per designer: the actions with their
 * parameter forms, the business events with their fields, and the company's people and roles.
 *
 * It also answers «which variables can this condition read», merging the process container with
 * the trigger event's fields and every task form, so the condition editor offers names that will
 * actually exist at runtime.
 */
@Injectable()
export class DesignerCatalogs {
  private readonly service = inject(WorkflowService);
  private readonly translate = inject(TranslateService);
  private readonly store = inject(DesignerStore);

  readonly actions = signal<WorkflowActionCatalogueItem[]>([]);
  readonly events = signal<WorkflowEventCatalogue>({ customPrefix: 'custom.', events: [] });
  /** The company's people. A viewer without the grant to design sees their names too; the fields are read-only. */
  readonly people = inject(Choices).people();
  readonly roles = signal<RoleOption[]>([]);
  readonly loaded = signal(false);
  /** Other processes of the company, for «start a sub-process». */
  readonly processes = signal<Array<{ key: string; name: string }>>([]);

  readonly rolesById = computed(() => new Map(this.roles().map((r) => [r.id, r])));

  /** Variables a condition (or a timer, or a template) may reference. */
  readonly availableVariables = computed<ConditionVariable[]>(() => {
    const out = new Map<string, ConditionVariable>();
    const add = (variable: WorkflowVariable, fallbackLabel?: string) => {
      if (!out.has(variable.name)) {
        out.set(variable.name, { name: variable.name, label: variable.label || fallbackLabel || variable.name, type: variable.type });
      }
    };
    for (const variable of this.store.variables()) add(variable);
    const trigger = this.store.trigger();
    if (trigger.mode === 'event' && trigger.event) {
      const event = this.events().events.find((e) => e.key === trigger.event);
      for (const field of event?.fields ?? []) add({ ...field, label: eventFieldLabel(this.translate, field.name, field.label) });
    }
    for (const node of this.store.nodes()) {
      for (const field of node.config?.form ?? []) add(field);
      // What automatic steps write: the same list the server's validation counts as declared.
      const action = node.type === 'action' ? node.config?.action : undefined;
      if (action === 'set_variable') {
        const name = String(node.config?.actionParams?.['name'] ?? '').trim();
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) add({ name, type: 'string', label: name });
      } else if (action === 'webhook') {
        add({ name: 'webhook.ok', type: 'boolean', label: this.translate.instant('workflow_engine.variable.webhook_ok') });
        add({ name: 'webhook.status', type: 'number', label: this.translate.instant('workflow_engine.variable.webhook_status') });
      } else if (action === 'document_decision') {
        add({ name: 'document.ok', type: 'boolean', label: this.translate.instant('workflow_engine.variable.document_ok') });
      }
    }
    add({ name: 'lastOutcome', type: 'string', label: this.translate.instant('workflow_engine.variable.last_outcome') });
    add({ name: 'lastComment', type: 'string', label: this.translate.instant('workflow_engine.variable.last_comment') });
    return [...out.values()];
  });

  load(): void {
    this.service.actions().pipe(leaveToWindow()).subscribe({ next: (actions) => this.actions.set(actions) });
    this.service.events().pipe(leaveToWindow()).subscribe({ next: (events) => this.events.set(events) });
    this.service.catalogue().subscribe({
      next: (list) => this.processes.set(list.map((item) => ({ key: item.key, name: item.name }))),
      error: () => undefined,
    });
    this.service.assignableRoles().subscribe({
      next: (roles) => {
        this.roles.set(roles.map((role) => ({ ...role, label: roleLabel(this.translate, role.name) })));
        this.loaded.set(true);
      },
      // Only whoever may design lists the roles; for the others the designer is read-only and shows
      // the ids it cannot name as «—».
      error: () => this.loaded.set(true),
    });
  }

  personName(id: string | undefined | null): string {
    if (!id) return '';
    return this.people.get(id)?.name ?? '—';
  }

  roleName(id: string | undefined | null): string {
    if (!id) return '';
    return this.rolesById().get(id)?.label ?? '—';
  }

  action(key: string | undefined): WorkflowActionCatalogueItem | undefined {
    return key ? this.actions().find((a) => a.key === key) : undefined;
  }
}
