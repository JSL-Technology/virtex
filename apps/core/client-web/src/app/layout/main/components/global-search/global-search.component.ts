import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  inject,
  input,
  model,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import {
  ArrowLeft,
  ArrowRight,
  Box,
  ChevronRight,
  FileSearch,
  LucideAngularModule,
  Receipt,
  Search,
  User,
  type LucideIconData,
} from 'lucide-angular';
import { EMPTY, Subject, of } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged, map, switchMap } from 'rxjs/operators';
import { ambientRead } from '../../../../core/http/reads/read-failure';
import { SearchResultGroup, SearchService } from '../../../../core/services/search.service';
import { SearchResultTextService } from '../../../../core/services/search-result-text.service';
import { VxSpinnerComponent } from '../../../../shared/components/feedback';
import { RecordLinkDirective } from '../../../../shared/components/record-link';

const GROUP_ICONS: Record<string, LucideIconData> = { customers: User, products: Box, invoices: Receipt };

/**
 * The search of the top bar.
 *
 * Where the bar has no room for it (`compact`) it is a button, and opening it gives it the whole bar.
 * It used to disappear there instead: on a phone nothing could be searched (auditoría V-25).
 */
@Component({
  selector: 'app-global-search',
  imports: [LucideAngularModule, RecordLinkDirective, TranslateModule, VxSpinnerComponent],
  templateUrl: './global-search.component.html',
  styleUrl: './global-search.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'search',
    '[class.compact]': 'compact()',
    '(keydown.escape)': 'escape($event)',
    '(document:click)': 'leave($event)',
  },
})
export class GlobalSearchComponent {
  private readonly search = inject(SearchService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** Result text shared with the search page, so invoices read the same in both (QA A-19). */
  protected readonly text = inject(SearchResultTextService);

  readonly compact = input(false);
  /** Compact only: it has the whole bar. Whoever draws the bar gives it up. */
  readonly expanded = model(false);

  protected readonly results = signal<SearchResultGroup[]>([]);
  protected readonly showsResults = signal(false);
  protected readonly loading = signal(false);
  /** The last search did not come back: «no results» is not known. */
  protected readonly failed = signal(false);

  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');
  private readonly opener = viewChild<ElementRef<HTMLButtonElement>>('opener');
  private readonly typed = new Subject<string>();

  protected readonly SearchIcon = Search;
  protected readonly BackIcon = ArrowLeft;
  protected readonly NothingIcon = FileSearch;
  protected readonly OpenIcon = ChevronRight;
  protected readonly AllIcon = ArrowRight;

  constructor() {
    this.typed
      .pipe(
        debounceTime(300),
        map((query) => query.trim()),
        distinctUntilChanged(),
        switchMap((query) => {
          this.showsResults.set(query !== '');
          this.loading.set(query !== '');
          this.failed.set(false);
          if (!query) {
            this.results.set([]);
            return EMPTY;
          }
          return this.search.search(query, ambientRead()).pipe(
            catchError(() => {
              this.failed.set(true);
              return of<SearchResultGroup[]>([]);
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((results) => {
        this.results.set(results);
        this.loading.set(false);
      });
  }

  /** Puts the cursor in the field, with what it holds selected, ready to type over. */
  focus(): void {
    if (this.compact()) this.expanded.set(true);
    afterNextRender(
      () => {
        this.field()?.nativeElement.focus();
        this.field()?.nativeElement.select();
      },
      { injector: this.injector },
    );
  }

  protected type(query: string): void {
    this.typed.next(query);
  }

  protected resume(): void {
    if (this.results().length > 0) this.showsResults.set(true);
  }

  protected seeAll(query: string): void {
    if (!query.trim()) return;
    void this.router.navigate(['/global-search'], { queryParams: { q: query.trim() } });
    this.close();
  }

  /** Gives the bar back. */
  protected close(): void {
    this.showsResults.set(false);
    this.expanded.set(false);
  }

  /** The back button: the focus returns to what opened the search. */
  protected collapse(): void {
    this.close();
    afterNextRender(() => this.opener()?.nativeElement.focus(), { injector: this.injector });
  }

  /** First the results, then the search itself. */
  protected escape(event: Event): void {
    if (!this.showsResults() && !this.expanded()) return;
    event.preventDefault();
    event.stopPropagation();
    if (!this.showsResults()) return this.collapse();
    this.showsResults.set(false);
    this.field()?.nativeElement.focus();
  }

  protected leave(event: Event): void {
    if (!event.composedPath().includes(this.host.nativeElement)) this.close();
  }

  protected icon(group: SearchResultGroup): LucideIconData {
    return GROUP_ICONS[group.type.toLowerCase()] ?? FileSearch;
  }
}
