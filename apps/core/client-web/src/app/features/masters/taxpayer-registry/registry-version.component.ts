import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { TAXPAYER_STATE } from '../../../shared/components/taxpayer-state';
import type { RegistryChangeKind, RegistryVersion, RegistryWarningCode } from '../data/taxpayer-registries.service';

const WARNING_KEYS: Record<RegistryWarningCode, string> = {
  first_version: 'taxpayer_registry.operator.warning.first_version',
  removed: 'taxpayer_registry.operator.warning.removed',
  status_changed: 'taxpayer_registry.operator.warning.status_changed',
  name_changed: 'taxpayer_registry.operator.warning.name_changed',
  added: 'taxpayer_registry.operator.warning.added',
  overtaken: 'taxpayer_registry.operator.warning.overtaken',
};

const CHANGE_KEYS: Record<RegistryChangeKind, string> = {
  removed: 'taxpayer_registry.operator.change.removed',
  status_changed: 'taxpayer_registry.operator.change.status_changed',
  name_changed: 'taxpayer_registry.operator.change.name_changed',
  added: 'taxpayer_registry.operator.change.added',
};

/** What a file of the registry brought: how many of each, what changed, some of them, and why it waits. */
@Component({
  selector: 'app-registry-version',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES],
  templateUrl: './registry-version.component.html',
  styleUrls: ['./registry-version.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RegistryVersionComponent {
  readonly version = input.required<RegistryVersion>();

  protected readonly states = TAXPAYER_STATE;
  protected readonly warningKeys = WARNING_KEYS;

  protected readonly figures = computed(() => {
    const version = this.version();
    return [
      { labelKey: 'taxpayer_registry.operator.figure.taxpayers', value: version.rowCount },
      { labelKey: 'taxpayer_registry.operator.figure.companies', value: version.companyCount },
      { labelKey: 'taxpayer_registry.operator.figure.active', value: version.activeCount },
      { labelKey: 'taxpayer_registry.operator.figure.exceptions', value: version.exceptionCount },
      { labelKey: 'taxpayer_registry.operator.figure.corrected', value: version.correctedCount },
      { labelKey: 'taxpayer_registry.operator.figure.doubtful', value: version.doubtfulCount },
    ].filter((figure) => figure.value !== null);
  });

  /** Each kind of change with how many there were and the examples kept of it. */
  protected readonly changes = computed(() => {
    const { report, removed, statusChanged, nameChanged, added } = this.version();
    const counts: Array<[RegistryChangeKind, number | null]> = [
      ['removed', removed],
      ['status_changed', statusChanged],
      ['name_changed', nameChanged],
      ['added', added],
    ];
    return counts
      .filter(([, count]) => count)
      .map(([kind, count]) => ({ kind, labelKey: CHANGE_KEYS[kind], count: count as number, examples: report?.examples?.[kind] ?? [] }));
  });

  /** A state in the reader's words, a name as it is. */
  protected isState(value: string | null): value is keyof typeof TAXPAYER_STATE {
    return !!value && value in TAXPAYER_STATE;
  }
}
