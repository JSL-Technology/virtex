import { applyDecorators, UseGuards } from '@nestjs/common';
import { STEP_UP_SCOPE_KEY, StepUp, StepUpCondition } from '../decorators/step-up.decorator';
import { StepUpScope } from '../enums/step-up-scope.enum';
import { StepUpGuard } from '../guards/step-up.guard';

export { StepUpScope };

/**
 * Require a fresh step-up proof of identity, for `scope`, before the handler runs.
 *
 * This is how a module outside Identity protects an action. The guard and the scope metadata are
 * applied together on purpose: `@StepUp(scope)` alone only records metadata and protects nothing,
 * so a route that carried it without `@UseGuards(StepUpGuard)` would look guarded and be open.
 * One decorator cannot be half-applied.
 */
export type { StepUpCondition };

export const RequireStepUp = (scope: StepUpScope, options: { when?: StepUpCondition } = {}) =>
  applyDecorators(UseGuards(StepUpGuard), StepUp(scope, options));

/** The proof a handler asks for, or undefined: what the module that protects it checks in its tests. */
export const stepUpScopeOf = (handler: object): StepUpScope | undefined => Reflect.getMetadata(STEP_UP_SCOPE_KEY, handler);
