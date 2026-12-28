import type { ChoicePage } from '@virtex/shared/types';
import { Observable } from 'rxjs';

/**
 * The contract `vx-select` is built on.
 *
 * Every function here takes an option of the caller's own type and returns something primitive.
 * That is the whole reason the component can be pointed at a customer, a product, a warehouse or a
 * chart-of-accounts node without knowing what any of them are: it never touches a field, only ever
 * a function the caller supplied.
 */

/** The text that identifies an option — in the closed field, in the list, and to a screen reader. */
export type VxSelectDisplayFn<TOption> = (option: TOption) => string;

/** A second, quieter line under the display text: a tax id, a SKU, an account code. */
export type VxSelectDescribeFn<TOption> = (option: TOption) => string | null | undefined;

/** What the form control holds once an option is chosen. Defaults to the option itself. */
export type VxSelectValueFn<TOption, TValue> = (option: TOption) => TValue;

/** Whether this particular option can be chosen. An inactive customer is listed, not selectable. */
export type VxSelectDisabledFn<TOption> = (option: TOption) => boolean;

/**
 * The text a client-side filter matches against.
 *
 * Defaults to the display text, which is right for most lists and wrong for the ones whose useful
 * search terms are not on screen — a customer found by tax id, a product found by barcode.
 */
export type VxSelectSearchTextFn<TOption> = (option: TOption) => string;

/**
 * Where the options of a field come from when they are too many to hand over: the server.
 *
 * It is one object, and not a function to search and three more to read what comes back, because
 * the four always go together: thirty-three fields wrote them again, and the ones for accounts
 * threw rows away after the server had cut the page (audit 2026-12-27, FU-47). The one
 * implementation is `RecordChoices`; the lists of the company are in `shared/choices`.
 */
export interface VxSelectSource<TOption, TValue> {
  /**
   * The first options that match `query`, and whether others match too.
   *
   * An empty query is a real one — «show me the first page» — so it is asked rather than treated
   * as «search nothing».
   */
  page(query: string, limit: number): Observable<ChoicePage<TOption>>;
  /**
   * The option a value names: how a field patched with an id learns what it is holding. `null`
   * when there is none; an error when it could not be read.
   */
  one(value: TValue): Observable<TOption | null>;
  label(option: TOption): string;
  detail(option: TOption): string | null;
  value(option: TOption): TValue;
}

/**
 * Create a new option from what the user typed, without leaving the form.
 *
 * The caller decides what "create" means — a modal, a slide-over, a one-field prompt — and returns
 * a stream that emits the created option, or emits `null` if the user backed out. The component
 * does the rest: it selects what comes back and returns focus to the field, so the user never
 * loses the place they were at.
 */
export type VxSelectCreateFn<TOption> = (
  query: string,
) => Observable<TOption | null | undefined>;

/** Where a `vx-select` is in its life. Drives which of the four panel states is on screen. */
export type VxSelectStatus = 'idle' | 'loading' | 'ready' | 'error';
