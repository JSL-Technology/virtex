import { isIdentifier, isPlainName } from '@virtex/shared/formats';
import { isOneOf } from '../enums/is-one-of';

/** What a process, its steps and the tasks it leaves can be. */

/**
 * The shape of a business workflow — SAP Business Workflow / Camunda-style process, modelled as a
 * directed graph the designer draws and the engine executes.
 *
 * A definition's `graph` is one of these, stored as JSON. It is deliberately data, not code: the
 * engine interprets it, the designer edits it, and a condition is a {@link WorkflowPredicate} tree
 * rather than a string of code — safe to store, safe to evaluate, and buildable in a form. That is
 * the choice that lets a non-developer author a process without opening a door to arbitrary
 * execution on the server.
 *
 * Everything the designer needs to round-trip the author's drawing (positions, waypoints, lanes,
 * the chosen connection style) lives here too, so a process reopens exactly as it was left. The
 * engine ignores those presentation fields.
 */
export enum WorkflowNodeType {
  /** The single entry point. Exactly one per graph. */
  START = 'start',
  /** Human work: a task assigned to a role or user, waiting on an outcome. */
  TASK = 'task',
  /** A human decision, modelled as a task whose outcomes approve or reject. */
  APPROVAL = 'approval',
  /** An exclusive gateway: the first outgoing edge whose predicate holds is taken. */
  CONDITION = 'condition',
  /** Automatic work: a registered action runs, then the flow continues. */
  ACTION = 'action',
  /** A wait: the token parks until a duration elapses or a dated variable is reached. */
  TIMER = 'timer',
  /** A terminal. A token that reaches one is consumed; when the last is, the instance completes. */
  END = 'end',
}
export type WorkflowNodeTypeValue = `${WorkflowNodeType}`;

/** Whether a process is being drawn, can be started, or was put away. */
export enum WorkflowDefinitionStatus {
  /** Editable. Cannot start instances. */
  DRAFT = 'DRAFT',
  /** The live version. At most one PUBLISHED per `key` per tenant. */
  PUBLISHED = 'PUBLISHED',
  /** A former PUBLISHED, kept so its running instances still resolve their definition. */
  ARCHIVED = 'ARCHIVED',
}
export type WorkflowDefinitionStatusValue = `${WorkflowDefinitionStatus}`;

/** The name of a variable of a process: an identifier, or up to five joined by dots (`webhook.status`). */
export function isWorkflowVariableName(value: unknown): value is string {
  const steps = typeof value === 'string' ? value.split('.') : [];
  return steps.length > 0 && steps.length <= 5 && steps.every(isIdentifier);
}

/** The name of a step of a process, or of one of the outcomes a person can give it. */
export const isWorkflowStepName = (value: unknown): value is string => isPlainName(value, 64);

/** What a company calls an event of its own that starts a process: `pedido.urgente`. */
export function isWorkflowEventName(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9_.-]*$/.test(value);
}

/** How a process that was started is going. */
export enum WorkflowInstanceStatus {
  RUNNING = 'RUNNING',
  COMPLETED = 'COMPLETED',
  /** A node failed irrecoverably (a missing action, a dead-end). Carries the reason in `error`. */
  FAILED = 'FAILED',
  CANCELLED = 'CANCELLED',
}
export type WorkflowInstanceStatusValue = `${WorkflowInstanceStatus}`;

/** Whether the step a process left to a person is still waiting for them. */
export enum WorkflowTaskStatus {
  OPEN = 'OPEN',
  COMPLETED = 'COMPLETED',
  /** Closed without a decision because its instance was cancelled. */
  CANCELLED = 'CANCELLED',
}
export type WorkflowTaskStatusValue = `${WorkflowTaskStatus}`;

/** Comparison operators a condition leaf may use. */
export const WORKFLOW_PREDICATE_OPS = [
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'nin',
  'contains',
  'not_contains',
  'starts_with',
  'ends_with',
  'exists',
  'not_exists',
  'truthy',
  'falsy',
] as const;
export type WorkflowPredicateOp = (typeof WORKFLOW_PREDICATE_OPS)[number];

/** The operators that take no right-hand operand. */
export const WORKFLOW_UNARY_OPS = ['exists', 'not_exists', 'truthy', 'falsy'] as const;
export type WorkflowUnaryOp = (typeof WORKFLOW_UNARY_OPS)[number];
export const isUnaryOp = (op: unknown): op is WorkflowUnaryOp => isOneOf(WORKFLOW_UNARY_OPS, op);

/**
 * The data types a process variable (or a task form field) can hold.
 *
 * `amount` is a number that is money, and says in which currency: a process that carried «12 days» and
 * «185,000 pesos» as two numbers left whoever approved it to be shown one of them (SD-06). `currency`
 * is the code of one.
 */
export const WORKFLOW_VARIABLE_TYPES = ['string', 'text', 'number', 'amount', 'currency', 'boolean', 'date', 'select', 'user'] as const;
export type WorkflowVariableType = (typeof WORKFLOW_VARIABLE_TYPES)[number];

/** The ones a number is written in: compared, and kept within a range, as one. */
const WORKFLOW_NUMERIC_TYPES = ['number', 'amount'] as const satisfies readonly WorkflowVariableType[];
export const isWorkflowNumeric = (type: unknown): type is (typeof WORKFLOW_NUMERIC_TYPES)[number] => isOneOf(WORKFLOW_NUMERIC_TYPES, type);

/**
 * A named piece of process data — SAP's «workflow container» element.
 *
 * Declared on the definition, variables drive the start form, the condition editor's variable
 * picker and validation; declared on a task (`config.form`), they are what the actor fills in when
 * deciding, merged into the instance context.
 */
export interface WorkflowVariable {
  /** Identifier used in conditions and the context (`total`, `invoice.total`). It means nothing by itself. */
  name: string;
  /** Human label shown in forms. */
  label?: string;
  type: WorkflowVariableType;
  required?: boolean;
  /** For `select`. */
  options?: string[];
  /** Shown in forms as a hint. */
  description?: string;
  /** For a number or an amount: the accepted range (one that cannot be negative, a percentage ≤ 100). */
  min?: number;
  max?: number;
  /** For `amount`: the variable that holds its currency. Without one, or while it is empty, the company's. */
  currencyVariable?: string;
  /**
   * For `amount`, in the process's own data: what a decision of the process is about, and so the
   * figure whoever decides sees beside the request. One at most.
   */
  decisionAmount?: boolean;
}

/** What a decision is about, in money. Without a currency of its own, it is in the company's. */
export interface WorkflowDecisionAmount {
  /** As the author of the process called it; none when the event that started it says it. */
  label: string | null;
  amount: number;
  currencyCode: string | null;
}

/** One piece of a run's data, as whoever decides a step reads it. */
export interface WorkflowFact {
  name: string;
  label: string | null;
  type: WorkflowVariableType;
  value: unknown;
}

/** Which data of a run is money, and in which currency. Null: the company's. */
export type WorkflowAmounts = Record<string, string | null>;

/** What an action asks of whoever sets it up, and so which field its form draws. */
export const WORKFLOW_PARAM_TYPES = [
  'string',
  'text',
  'number',
  'boolean',
  'url',
  'user',
  'select',
  'json',
  'process',
  'variable',
] as const;
export type WorkflowParamType = (typeof WORKFLOW_PARAM_TYPES)[number];

/** Whether a branch of a process is running, waiting, or over. */
export const WORKFLOW_TOKEN_STATES = ['active', 'waiting', 'done'] as const;
export type WorkflowTokenState = (typeof WORKFLOW_TOKEN_STATES)[number];

/** How the canvas draws the line between two steps. */
export const WORKFLOW_CONNECTION_STYLES = ['bezier', 'segment', 'adaptive-curve', 'straight'] as const;
export type WorkflowConnectionStyle = (typeof WORKFLOW_CONNECTION_STYLES)[number];

/** Which way the process reads: left to right, or top to bottom. */
export const WORKFLOW_LAYOUT_DIRECTIONS = ['LR', 'TB'] as const;
export type WorkflowLayoutDirection = (typeof WORKFLOW_LAYOUT_DIRECTIONS)[number];

/** Who starts it: a person, or something that happens. */
export const WORKFLOW_START_MODES = ['manual', 'event'] as const;
export type WorkflowStartMode = (typeof WORKFLOW_START_MODES)[number];

/** What a step waits for. */
export const WORKFLOW_WAIT_KINDS = ['task', 'timer'] as const;
export type WorkflowWaitKind = (typeof WORKFLOW_WAIT_KINDS)[number];

/** Whether an issue keeps a process from being published. */
export const WORKFLOW_ISSUE_SEVERITIES = ['error', 'warning'] as const;
export type WorkflowIssueSeverity = (typeof WORKFLOW_ISSUE_SEVERITIES)[number];

/**
 * What an approval is answered with unless its author gives it answers of its own, and the only two the
 * approvals centre has a button for.
 */
export enum WorkflowApprovalOutcome {
  APPROVE = 'approve',
  REJECT = 'reject',
}

/** What a step is answered with when its author wrote no answers. */
export const defaultWorkflowOutcomes = (type: WorkflowTaskNodeType): string[] =>
  type === 'approval' ? Object.values(WorkflowApprovalOutcome) : ['done'];

/** Whose processes a list shows. */
export const WORKFLOW_INSTANCE_SCOPES = ['all', 'mine'] as const;
export type WorkflowInstanceScope = (typeof WORKFLOW_INSTANCE_SCOPES)[number];

/** Which of a person's tasks a list shows. */
export const WORKFLOW_TASK_VIEWS = ['open', 'done'] as const;
export type WorkflowTaskView = (typeof WORKFLOW_TASK_VIEWS)[number];

/** The steps that wait for a person, and so leave them a task. */
export type WorkflowTaskNodeType = Extract<WorkflowNodeTypeValue, 'task' | 'approval'>;

/** Variables the engine itself writes into every instance context. */
export const WORKFLOW_ENGINE_VARIABLES = [
  'lastOutcome',
  'lastComment',
  'lastActorUserId',
  'event',
  'webhook',
  'subprocess',
  'document',
  'parentInstanceId',
] as const;
