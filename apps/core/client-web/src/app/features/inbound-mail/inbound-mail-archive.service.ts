import { Injectable, inject } from '@angular/core';
import type { InboundMailPurpose } from '@virtex/shared/types';
import { ConsequencesService } from '../../core/consequences/consequences.service';
import { InboundMailService } from './inbound-mail.service';

/**
 * Takes a message out of the inbox, with the way back in the notice.
 *
 * A form that recorded the bill or the quote a message brought archives it too, and used to do so in
 * silence: if the document was not the one the message was about, the message was simply gone.
 */
@Injectable({ providedIn: 'root' })
export class InboundMailArchive {
  private readonly api = inject(InboundMailService);
  private readonly consequences = inject(ConsequencesService);

  archive(purpose: InboundMailPurpose, id: string, changed: () => void = () => undefined): Promise<boolean> {
    return this.consequences.undoable('dismiss_inbound_message', {
      run: (consent) => this.api.dismiss(purpose, id, consent),
      undo: () => this.api.restore(purpose, id),
      says: () => ({}),
      changed,
      failed: 'inbound_mail.archive_failed',
    });
  }
}
