import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { map, startWith } from 'rxjs';
import { AuthorityMessageView, LocaleStore, languageName, wordAuthorityMessage } from '@virtex/shared/ui-i18n';

/**
 * One message of a tax authority, in the reader's language where it can be, with the authority's
 * own words beside it (see `WordedAuthorityMessage`).
 *
 * The DGII answers in Spanish; a company that works in English reads «Invalid certificate and/or
 * signature.» and, under it, what the DGII wrote — the words its support line and an auditor quote.
 * A message the catalogue does not know is shown as the authority wrote it and said to be so, never
 * translated by guesswork. Each text carries its language (`lang`), so a screen reader reads Spanish
 * as Spanish inside an English page (WCAG 2.1, 3.1.2).
 *
 * The authority's code is shown beside the words where its answer carried one: the DGII publishes
 * no meaning for it, so it is evidence, not an explanation.
 */
@Component({
  selector: 'vx-authority-message',
  standalone: true,
  imports: [TranslatePipe],
  template: `
    @let shown = worded();
    <span class="vx-authority-message__text" [attr.lang]="shown.lang">{{ shown.text }}</span>
    @if (shown.code) {
      <span class="vx-authority-message__code" [attr.title]="'shared.authority_message.code_hint' | translate: { authority: authority() }">
        {{ 'shared.authority_message.code' | translate: { code: shown.code } }}
      </span>
    }
    @if (shown.original) {
      <span class="vx-authority-message__original">
        <span class="vx-authority-message__label">{{ 'shared.authority_message.original' | translate: { authority: authority(), language: originalLanguage() } }}</span>
        <q [attr.lang]="shown.originalLang">{{ shown.original }}</q>
      </span>
    }
    @if (shown.untranslated) {
      <span class="vx-authority-message__note">{{ 'shared.authority_message.untranslated' | translate: { language: originalLanguage() } }}</span>
    }
  `,
  styleUrls: ['./authority-message.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'vx-authority-message' },
})
export class VxAuthorityMessageComponent {
  private readonly translate = inject(TranslateService);
  private readonly locale = inject(LocaleStore);

  /** The message, as the API serves it. */
  readonly message = input.required<AuthorityMessageView>();
  /** The authority, as the market calls it: «DGII». */
  readonly authority = input<string>('—');

  /** Bumped when the catalogue changes language or finishes loading, so the wording follows it. */
  private readonly catalogue = toSignal(
    this.translate.onLangChange.pipe(
      map(() => Symbol()),
      startWith(Symbol()),
    ),
  );

  protected readonly worded = computed(() => {
    this.catalogue();
    return wordAuthorityMessage(this.translate, this.message(), this.locale.language());
  });

  protected readonly originalLanguage = computed(() => languageName(this.message().language, this.locale.language()));
}
