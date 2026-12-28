import { isCurrencyCode } from '@virtex/shared/formats';
import type { WorkflowAmounts, WorkflowDecisionAmount, WorkflowFact, WorkflowVariable } from '@virtex/shared/types';
import type { WorkflowGraph, WorkflowTrigger } from './contracts/workflow-graph';
import { getPath } from './contracts/workflow-predicate';
import { eventDefinition } from './events/workflow-event.catalogue';

/**
 * What a run says of the data it carries: which of it is money and in which currency, and which figure
 * a decision is about.
 *
 * The approvals centre guessed it from the names —the first number called something like «total»— so
 * twelve days were shown as the amount of a trip of 185,000, and no document of an event had one at all
 * (audit of 28-dic-2026, SD-06). The author of the process states it; for a document, the event that
 * started the process does.
 */
interface Process {
  graph: Pick<WorkflowGraph, 'variables' | 'nodes'>;
  trigger: WorkflowTrigger;
}
type Context = Record<string, unknown>;

const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === '';

/** What the event that starts the process says of its own data. */
const eventData = ({ trigger }: Process): readonly WorkflowVariable[] =>
  (trigger.mode === 'event' && trigger.event ? eventDefinition(trigger.event)?.fields : undefined) ?? [];

/** The data the author declared. For what comes from the event, the event knows the currency better. */
function declaredData(process: Process): WorkflowVariable[] {
  const known = new Map(eventData(process).map((field) => [field.name, field]));
  return (process.graph.variables ?? []).map((variable) => ({
    ...variable,
    currencyVariable: known.get(variable.name)?.currencyVariable ?? variable.currencyVariable,
  }));
}

/** The currency an amount is stated in. None: the company's. */
function currencyOf(amount: WorkflowVariable, context: Context): string | null {
  const code = amount.currencyVariable ? getPath(context, amount.currencyVariable) : null;
  return isCurrencyCode(code) ? code : null;
}

/** The variable a decision of the process is about: the one its author marked, or else the document's. */
function decided(process: Process): WorkflowVariable | undefined {
  const declared = declaredData(process);
  const marked = declared.find((variable) => variable.decisionAmount);
  if (marked) return marked;
  const document = eventData(process).find((field) => field.decisionAmount);
  return document && { ...document, label: declared.find((variable) => variable.name === document.name)?.label };
}

/** The figure whoever decides sees beside the request, or null when nobody said there is one. */
export function decisionAmount(process: Process, context: Context): WorkflowDecisionAmount | null {
  const variable = decided(process);
  const value = variable && getPath(context, variable.name);
  if (!variable || isEmpty(value) || !Number.isFinite(Number(value))) return null;
  return { label: variable.label ?? null, amount: Number(value), currencyCode: currencyOf(variable, context) };
}

/** The rest of what the process says of itself, in the order its author declared it. */
export function runFacts(process: Process, context: Context, limit: number): WorkflowFact[] {
  const shownApart = decided(process)?.name;
  return declaredData(process)
    .filter((variable) => variable.name !== shownApart && !isEmpty(getPath(context, variable.name)))
    .slice(0, limit)
    .map((variable) => ({
      name: variable.name,
      label: variable.label ?? null,
      type: variable.type,
      value: getPath(context, variable.name),
    }));
}

/** Which data of a run is money, and in which currency: for whoever shows it, or asks for more of it. */
export function runAmounts(process: Process, context: Context): WorkflowAmounts {
  const asked = process.graph.nodes.flatMap((node) => node.config?.form ?? []);
  return Object.fromEntries(
    [...eventData(process), ...asked, ...declaredData(process)]
      .filter((variable) => variable.type === 'amount')
      .map((variable) => [variable.name, currencyOf(variable, context)]),
  );
}
