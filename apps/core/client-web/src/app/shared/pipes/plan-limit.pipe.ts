import { Pipe, PipeTransform, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { composeKey } from '@virtex/shared/types';
import { FormatService } from '@virtex/shared/ui-i18n';
import type { PlanLimit } from '../../core/models/plan.model';

/**
 * What a plan lets a company have, in one sentence: «Hasta 10 usuarios», «100 facturas al mes».
 *
 * The page where the plan is bought and the one where it is changed each worded it, and not alike:
 * the same company read «Sin subsidiarias» in the first and «Hasta 0 subsidiarias» in the second.
 * Zero is an absence, not an amount.
 */
@Pipe({ name: 'vxPlanLimit', standalone: true, pure: false })
export class PlanLimitPipe implements PipeTransform {
  private readonly translate = inject(TranslateService);
  private readonly format = inject(FormatService);

  transform({ resource, limit, period }: PlanLimit): string {
    const key =
      limit === -1 ? 'saas.limits.unlimited' : limit === 0 ? 'saas.limits.none' : period === 'monthly' ? 'saas.limits.monthly' : 'saas.limits.total';
    return this.translate.instant(key, {
      count: this.format.number(limit),
      // Zero and «no limit» take the plural: only an amount agrees with its noun.
      resource: this.translate.instant(composeKey('saas.resources', resource), limit > 0 ? { count: limit } : {}),
    });
  }
}
