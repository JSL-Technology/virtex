import { CellError, ErrorType, FunctionArgumentType, FunctionPlugin, HyperFormula } from 'hyperformula';
import type { ImplementedFunctions } from 'hyperformula';
import type { ErpAnswer, ErpReference } from './erp-values';
import type { ERPVariable } from './datasheet-variables.service';

/** What a sheet's engine carries so that its formulas reach that sheet's figures. */
export interface ErpContext {
  answerTo(reference: ErpReference): ErpAnswer | null;
}

/** Why a cell has no figure, as the engine carries it: from the function to every formula that uses it. */
export interface MissingFigure {
  key: string;
  params: Record<string, unknown>;
}

const LOADING: MissingFigure = { key: 'datasheets.value_loading', params: {} };
const missing = (reason: MissingFigure) => new CellError(ErrorType.NA, JSON.stringify(reason));

/** The reason inside an error of the engine, or `null` if it is one of its own (`#DIV/0!`). */
export function missingFigure(message: string | undefined): MissingFigure | null {
  if (!message?.startsWith('{"key":')) return null;
  return JSON.parse(message) as MissingFigure;
}

/** An argument as the server takes it: text. A number the engine wrapped (a date, a currency) by its value. */
const asText = (argument: unknown): string => {
  const raw = typeof argument === 'object' && argument !== null && 'val' in argument ? argument.val : argument;
  return typeof raw === 'symbol' || raw === undefined ? '' : String(raw).trim();
};

/** What the engine hands a function. Its own names for these two are not published. */
type Call = Parameters<FunctionPlugin['runFunction']>;

/**
 * The ERP's figures as functions of the sheet, under their English and Spanish names.
 *
 * They were registered through a signature the engine does not have. Every one was refused — the
 * reason went to the console — so `=TOTAL_SALES` was `#NAME?` in every sheet since the first.
 *
 * Returns their names.
 */
export function registerErpFunctions(variables: readonly ERPVariable[]): string[] {
  //  Under both names, and asked for by one: the same figure is one question.
  const nameAsked = new Map(variables.flatMap((variable) => [[variable.nameEn, variable.nameEn], [variable.nameEs, variable.nameEn]] as const));
  const parametersOf = new Map(
    variables.map((variable) => [variable.nameEn, (variable.params ?? []).map(() => ({ argumentType: FunctionArgumentType.NOERROR, optionalArg: true }))]),
  );

  class ErpFunctions extends FunctionPlugin {
    static override implementedFunctions: ImplementedFunctions = Object.fromEntries(
      [...nameAsked].map(([name, asked]) => [name, { method: 'figure', parameters: parametersOf.get(asked) }]),
    );

    figure(ast: { procedureName: string; args: Call[0] }, state: Call[1]): ReturnType<FunctionPlugin['runFunction']> {
      return this.runFunction(ast.args, state, this.metadata(ast.procedureName), (...given: unknown[]) => {
        const params = given.map(asText);
        while (params.length && !params[params.length - 1]) params.pop();
        const answer = (this.config.context as ErpContext).answerTo({ name: nameAsked.get(ast.procedureName) ?? ast.procedureName, params });
        if (!answer) return missing(LOADING);
        return 'value' in answer ? answer.value : missing({ key: answer.error, params: answer.params ?? {} });
      });
    }
  }

  const names = [...nameAsked.keys()];
  HyperFormula.registerFunctionPlugin(ErpFunctions, { enGB: Object.fromEntries(names.map((name) => [name, name])) });
  return names;
}

/**
 * `=TOTAL_SALES / 12` as the engine reads it, `=TOTAL_SALES() / 12`: a figure without parameters is
 * also a figure without parentheses.
 *
 * On the text, and not as names of the engine: it works those out whether a cell uses them or not, so
 * every sheet that opened would have asked the ERP for every figure there is.
 */
export function completeCalls(content: unknown, names: readonly string[]): unknown {
  if (typeof content !== 'string' || !content.startsWith('=')) return content;
  const known = new Set(names);
  // Odd pieces are between quotes: text of the formula, not a name in it.
  return content
    .split('"')
    .map((piece, index) => (index % 2 ? piece : piece.replace(/[A-Za-z_]\w*(?!\w|\s*\()/g, (word) => (known.has(word.toUpperCase()) ? `${word}()` : word))))
    .join('"');
}
