import { Injectable, inject } from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';
import {
  CONSEQUENCES,
  Consent,
  ConsequenceShown,
  ConsequenceTone,
  ConsequenceVariant,
  UndoOf,
  UndoableId,
  WordedId,
  composeKey,
} from '@virtex/shared/types';
import { consentGiven } from '@virtex/shared/ui-consent';
import { DialogService } from '../services/dialog.service';
import { NotificationService } from '../services/notification';

type Shows<A extends WordedId> = (typeof CONSEQUENCES)[A]['shows'];
type AskArguments<A extends WordedId> = Shows<A> extends readonly []
  ? [shown?: Record<string, never>, variant?: ConsequenceVariant<A>]
  : [shown: ConsequenceShown<A>, variant?: ConsequenceVariant<A>];

interface UndoableSteps<A extends UndoableId, T, U> {
  run: (consent: Consent<A>) => Observable<T>;
  /** Takes back what `run` did; its consent is the press on «Deshacer». */
  undo: (done: T, consent: Consent<UndoOf<A>>) => Observable<U>;
  /** What the notice says, once it is known: how many were matched, which number it got. */
  says: (done: T) => ConsequenceShown<A>;
  /** The screen catches up: after doing it, and after undoing it. */
  changed: (result: T | U) => void;
  /** Said when it could not be done and the server gave no reason. */
  failed: string;
}

/**
 * The only way to run an action with consequences from a button (auditoría V-31).
 *
 * The level of each one is declared once, by route, in `CONSEQUENCES` (`@virtex/shared/types`): a
 * screen names the action and does not choose whether to ask, how to word it or how grave it looks.
 * Before, each screen decided: deleting a currency asked and deleting a tax jurisdiction did not;
 * approving a requisition ran on click and rejecting it asked.
 *
 * What comes back is a `Consent` for that action. The method that calls the route requires it, so a
 * screen that skips the question does not compile.
 */
@Injectable({ providedIn: 'root' })
export class ConsequencesService {
  private readonly dialog = inject(DialogService);
  private readonly notifications = inject(NotificationService);

  /** Says what will happen and waits for the answer: the consent, or `null` when they said no. */
  async ask<A extends WordedId>(action: A, ...[shown, variant]: AskArguments<A>): Promise<Consent<A> | null> {
    const { tone = 'primary', reason } = CONSEQUENCES[action] as { tone?: ConsequenceTone; reason?: number };
    const text = (leaf: string) => composeKey('consequences', action, leaf);
    const window = {
      title: text('title'),
      message: text(variant ? `message_${variant}` : 'message'),
      messageParams: { ...shown },
      confirmText: text('confirm'),
      // Never «Cancelar»: beside «Cancelar pedido» it asked the reader to guess which one cancels.
      cancelText: 'common.go_back',
      variant: tone,
    };
    if (reason === undefined) return (await this.dialog.confirm(window)) ? consentGiven(action) : null;

    const written = await this.dialog.prompt({
      ...window,
      placeholder: text('reason'),
      minLength: reason,
      tooShort: 'dialog.prompt.reason_too_short',
      tooShortParams: { count: reason },
    });
    return written === null ? null : consentGiven(action, written);
  }

  /** Runs at once, and the notice offers the way back. Resolves to whether it was done. */
  async undoable<A extends UndoableId, T, U>(action: A, steps: UndoableSteps<A, T, U>): Promise<boolean> {
    let done: T;
    try {
      done = await firstValueFrom(steps.run(consentGiven(action)), { defaultValue: undefined as T });
    } catch (error) {
      this.notifications.showHttpError(error, steps.failed);
      return false;
    }
    const said = { ...steps.says(done) };
    this.notifications.showSuccess(composeKey('consequences', action, 'done'), said, {
      labelKey: 'common.undo',
      handler: () => void this.takeBack(action, steps, done, said),
    });
    steps.changed(done);
    return true;
  }

  private async takeBack<A extends UndoableId, T, U>(action: A, steps: UndoableSteps<A, T, U>, done: T, said: Record<string, unknown>): Promise<void> {
    try {
      // The press on «Deshacer» is the answer for the route it calls.
      const undone = await firstValueFrom(steps.undo(done, consentGiven(action) as unknown as Consent<UndoOf<A>>), { defaultValue: undefined as U });
      this.notifications.showSuccess(composeKey('consequences', action, 'undone'), said);
      steps.changed(undone);
    } catch (error) {
      this.notifications.showHttpError(error, 'common.undo_failed');
    }
  }
}
