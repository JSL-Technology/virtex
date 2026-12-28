import { Injectable, Signal, computed, inject, signal } from '@angular/core';
import { TabStateService } from '../../tabs/tab-state.service';
import type { ReadFailure } from './read-failure';

const NONE: readonly ReadFailure[] = [];

/**
 * What each window tried to read and could not.
 *
 * ## Why a window has to know
 *
 * «No hay facturas» and «no pude leer las facturas» lead to opposite decisions, and the product
 * said the first for both: 231 places turned a failed read into an empty list or an empty value
 * (auditoría 2026-12-21, V-22). Correcting them one by one leaves the next one to chance. Every
 * read passes through one interceptor, so the failure is noted there, against the window that
 * asked, and the frame around the window says it — whatever the screen inside did with the error.
 *
 * ## How a read finds its window
 *
 * A page is mounted the first time its tab is seen, and only the visible page works, so the window
 * reading is the one in front. Two cases are not that one and announce themselves with
 * {@link enter}: a page being created while another tab holds the focus (a split workspace), and
 * the settings window, which opens over the tabs.
 */
@Injectable({ providedIn: 'root' })
export class WindowReadsService {
  private readonly tabs = inject(TabStateService);
  private readonly failures = signal<ReadonlyMap<string, readonly ReadFailure[]>>(new Map());
  private readonly explained = signal<ReadonlyMap<string, number>>(new Map());
  private readonly entered: string[] = [];

  /** The surface a read made at this instant belongs to. */
  current(): string | null {
    return this.entered.at(-1) ?? this.tabs.activeTabId() ?? null;
  }

  /** Reads made from here until the returned function runs belong to `surface`. */
  enter(surface: string): () => void {
    this.entered.push(surface);
    return () => {
      const at = this.entered.lastIndexOf(surface);
      if (at >= 0) this.entered.splice(at, 1);
    };
  }

  of(surface: () => string | null | undefined): Signal<readonly ReadFailure[]> {
    return computed(() => {
      const id = surface();
      return (id && this.failures().get(id)) || NONE;
    });
  }

  failed(surface: string, failure: ReadFailure): void {
    this.update(surface, (list) => [...list.filter((one) => one.resource !== failure.resource), failure]);
  }

  /** The same read answered: whatever was missing is on the screen now. */
  answered(surface: string, resource: string): void {
    if (this.failures().get(surface)?.some((one) => one.resource === resource)) {
      this.update(surface, (list) => list.filter((one) => one.resource !== resource));
    }
  }

  /**
   * Something inside the window — its list, its empty state — is explaining the problem from here
   * until the returned function runs, so the window does not say the same thing twice.
   */
  explain(surface: string): () => void {
    this.count(surface, 1);
    return () => this.count(surface, -1);
  }

  isExplained(surface: () => string): Signal<boolean> {
    return computed(() => (this.explained().get(surface()) ?? 0) > 0);
  }

  clear(surface: string): void {
    if (this.failures().has(surface)) this.update(surface, () => []);
  }

  private count(surface: string, by: 1 | -1): void {
    this.explained.update((map) => new Map(map).set(surface, (map.get(surface) ?? 0) + by));
  }

  private update(surface: string, change: (list: readonly ReadFailure[]) => readonly ReadFailure[]): void {
    this.failures.update((map) => {
      const next = new Map(map);
      const list = change(map.get(surface) ?? NONE);
      if (list.length) next.set(surface, list);
      else next.delete(surface);
      return next;
    });
  }
}
