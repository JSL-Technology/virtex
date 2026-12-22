import { applyDecorators, UseGuards } from '@nestjs/common';
import { PeriodLockGuard } from '../accounting/guards/period-lock.guard';
import { CheckPlanLimit } from '../saas/decorators/plan-limit.decorator';
import { SaasResource } from '../saas/enums/saas-resource.enum';
import { PlanLimitCheckGuard } from '../saas/guards/plan-limit-check.guard';

/** The route posts to the books: refused when the period its document falls in is closed. */
export const InOpenPeriod = () => applyDecorators(UseGuards(PeriodLockGuard));

/**
 * The route makes one more invoice: in an open period, and within those the company's plan includes.
 * One decorator for the screens' route and the public API's, so that neither can be the way around
 * a limit the other has.
 */
export const MakesInvoice = () => applyDecorators(UseGuards(PeriodLockGuard, PlanLimitCheckGuard), CheckPlanLimit(SaasResource.INVOICES, 1));
