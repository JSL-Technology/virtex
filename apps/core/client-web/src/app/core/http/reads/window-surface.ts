import { InjectionToken, Signal, afterEveryRender, computed, effect, inject, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { resourceNameKey, type ReadFailureKind } from './read-failure';
import { WindowReadsService } from './window-reads.service';

/** A window as the pieces inside it need to know it: who it is, and how to load it again. */
export interface WindowSurface {
  readonly id: string;
  /** The records the window's own address names: `['4a89…']` for `/purchasing/requisitions/4a89…/edit`. */
  subject?(): readonly string[];
  /** Mounts the screen again, asking first when that would lose unsaved work. */
  reload(): void;
}

/** Provided by whatever frames a screen: a tab, or the settings window. */
export const WINDOW_SURFACE = new InjectionToken<WindowSurface>('WINDOW_SURFACE');

export interface MissingReads {
  /** Something this window needed did not come back. */
  readonly some: Signal<boolean>;
  /** Everything missing is missing because of the person's access: asking again changes nothing. */
  readonly denied: Signal<boolean>;
  /** Why the very record this window is about did not come back; `null` while it is not missing. */
  readonly subject: Signal<ReadFailureKind | null>;
  /** A piece inside the window is already explaining it. */
  readonly explained: Signal<boolean>;
  /** «Almacenes, Impuestos»: what is missing, by the name its own screen has. */
  names(): string;
  reload(): void;
  /**
   * While this piece is on screen it explains the problem, and the window's notice keeps quiet.
   *
   * On screen, not merely created: a list keeps the empty state its page gives it ready behind its
   * rows, and that one, which nobody sees, was silencing the notice about what the rows are missing.
   */
  explainWhileDrawn(piece: Element): void;
}

/**
 * What the window around this component could not read. Call from an injection context.
 *
 * Outside a window — a test, the sign-in pages — nothing is ever missing, and nothing is injected.
 */
export function injectMissingReads(): MissingReads {
  const surface = inject(WINDOW_SURFACE, { optional: true });
  if (!surface) return NOTHING_MISSING;

  const reads = inject(WindowReadsService);
  const translate = inject(TranslateService);
  const all = reads.of(() => surface.id);
  const missing = computed(() => all().filter((failure) => failure.kind !== 'absent'));

  return {
    some: computed(() => missing().length > 0),
    // Over ALL of them: beside a record that does not exist, a refused list is not the reason.
    denied: computed(() => all().length > 0 && all().every((failure) => failure.kind === 'denied')),
    subject: computed(() => {
      const ids = surface.subject?.() ?? [];
      // The record itself and not something under it: `/inventory/<id>/lots` is a part of the screen.
      return all().find((failure) => ids.some((id) => id && failure.resource.endsWith(`/${id}`)))?.kind ?? null;
    }),
    explained: reads.isExplained(() => surface.id),
    names: () => {
      const keys = missing().map((failure) => resourceNameKey(failure.resource));
      return [...new Set(keys)].filter((key): key is string => !!key).map((key) => translate.instant(key) as string).join(', ');
    },
    reload: () => surface.reload(),
    explainWhileDrawn: (piece) => {
      const drawn = signal(false);
      afterEveryRender({ read: () => drawn.set(piece.isConnected) });
      effect((onCleanup) => {
        if (drawn()) onCleanup(reads.explain(surface.id));
      });
    },
  };
}

const NEVER = signal(false).asReadonly();

const NOTHING_MISSING: MissingReads = {
  some: NEVER,
  denied: NEVER,
  subject: signal<ReadFailureKind | null>(null).asReadonly(),
  explained: NEVER,
  names: () => '',
  reload: () => undefined,
  explainWhileDrawn: () => undefined,
};
