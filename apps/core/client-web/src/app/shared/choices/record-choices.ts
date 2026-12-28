import { signal } from '@angular/core';
import { CHOICES_LIMIT, type ChoicePage } from '@virtex/shared/types';
import { AsyncSubject, Observable, forkJoin, map, of, tap } from 'rxjs';

import type { VxSelectSource } from '../components/select/select.types';

/** What is asked of the server: the page that matches what was typed, or the records of these ids. */
export type AskedChoices = { readonly search: string; readonly limit: number } | { readonly ids: readonly string[] };

export interface RecordReading<TOption> {
  ask(asked: AskedChoices): Observable<ChoicePage<TOption>>;
  /** The words of the closed field and of each row. */
  label(option: TOption): string;
  /** The quieter second line: a tax id, a code. */
  detail?(option: TOption): string | null;
  /** What the form keeps. The record's id unless the record has none of its own. */
  value?(option: TOption): string;
}

/**
 * The records a field can choose from, and the ones a form already holds.
 *
 * A page builds one per list and hands it to every field that chooses from it, so the twenty lines
 * of a document share what any of them has read. Opening a saved document names all its records in
 * one question: the fields ask in the same turn, and what they ask together is asked together.
 *
 * It never drops a record the server brought. Which ones serve is the server's answer to what the
 * list is for; thrown away here, after the page was cut, a record that serves is never offered
 * (audit 2026-12-27, FU-47).
 */
export class RecordChoices<TOption> implements VxSelectSource<TOption, string> {
  private readonly read = signal<ReadonlyMap<string, TOption>>(new Map());
  /** The ids being read, each with the answer that will bring it. */
  private readonly reading = new Map<string, Observable<unknown>>();
  private gathering: { readonly ids: string[]; readonly answer: AsyncSubject<unknown> } | null = null;

  constructor(private readonly reads: RecordReading<TOption>) {}

  page(query: string, limit: number): Observable<ChoicePage<TOption>> {
    return this.reads.ask({ search: query.trim(), limit }).pipe(tap(({ rows }) => this.learn(rows)));
  }

  one(value: string): Observable<TOption | null> {
    const known = this.get(value);
    if (known) return of(known);
    return this.readTogether(value).pipe(map(() => this.get(value) ?? null));
  }

  label(option: TOption): string {
    return this.reads.label(option);
  }

  detail(option: TOption): string | null {
    return this.reads.detail?.(option) ?? null;
  }

  value(option: TOption): string {
    return this.reads.value?.(option) ?? (option as { id: string }).id;
  }

  /** The record a form names, once it was read or chosen. A signal read: what depends on it follows. */
  get(value: string | null | undefined): TOption | undefined {
    return value ? this.read().get(value) : undefined;
  }

  /** Reads the records a document names before any field shows them: a drawing, a summary. */
  bring(ids: Iterable<string | null | undefined>): void {
    for (const id of ids) if (id && !this.get(id)) this.readTogether(id).subscribe({ error: () => undefined });
  }

  /** Records that arrived by another way: the one just created, the ones a document brought. */
  learn(options: readonly TOption[]): void {
    if (!options.length) return;
    this.read.update((known) => new Map([...known, ...options.map((option) => [this.value(option), option] as const)]));
  }

  /** A record that changed here: the next one to name it reads it again. */
  forget(value: string): void {
    this.read.update((known) => new Map([...known].filter(([id]) => id !== value)));
  }

  private readTogether(id: string): Observable<unknown> {
    const underway = this.reading.get(id);
    if (underway) return underway;
    if (!this.gathering) {
      this.gathering = { ids: [], answer: new AsyncSubject<unknown>() };
      queueMicrotask(() => this.readGathered());
    }
    this.gathering.ids.push(id);
    this.reading.set(id, this.gathering.answer);
    return this.gathering.answer;
  }

  private readGathered(): void {
    const gathered = this.gathering;
    this.gathering = null;
    if (!gathered) return;
    const { ids, answer } = gathered;
    const pages: Observable<ChoicePage<TOption>>[] = [];
    for (let from = 0; from < ids.length; from += CHOICES_LIMIT) pages.push(this.reads.ask({ ids: ids.slice(from, from + CHOICES_LIMIT) }));
    const done = () => ids.forEach((id) => this.reading.delete(id));
    forkJoin(pages)
      .pipe(tap({ next: (read) => read.forEach(({ rows }) => this.learn(rows)), complete: done, error: done }))
      .subscribe(answer);
  }
}
