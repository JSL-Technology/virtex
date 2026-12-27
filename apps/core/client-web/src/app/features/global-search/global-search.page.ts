import { Component, ChangeDetectionStrategy, inject, signal, OnInit, effect, computed, untracked } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { LucideAngularModule, Search, FileText, Package, User } from 'lucide-angular';
import {
  SearchService,
  SearchResult,
  SearchResultGroup as BaseSearchResultGroup,
} from '../../core/services/search.service';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SearchResultTextService } from '../../core/services/search-result-text.service';
import { ListShellComponent } from '../../shared/components/gestures';
import { RecordLinkDirective } from '../../shared/components/record-link';
import { VxEmptyStateComponent } from '../../shared/components/feedback';
import { refreshable } from '../../core/http/reads/refreshable';

interface SearchResultGroup extends BaseSearchResultGroup {
  icon: any;
}

@Component({
  selector: 'app-global-search-page',
  standalone: true,
  imports: [VxEmptyStateComponent, RecordLinkDirective, LucideAngularModule, TranslatePipe, ListShellComponent],
  templateUrl: './global-search.page.html',
  styleUrls: ['./global-search.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GlobalSearchPage implements OnInit {
  private route = inject(ActivatedRoute);
  private searchService = inject(SearchService);
  private readonly translate = inject(TranslateService);


  // Íconos
  protected readonly InvoiceIcon = FileText;
  protected readonly ProductIcon = Package;
  protected readonly CustomerIcon = User;
  protected readonly DefaultIcon = Search;
  private iconMap: Record<string, any> = {
    Invoices: this.InvoiceIcon,
    Products: this.ProductIcon,
    Customers: this.CustomerIcon,
  };

  // Estado
  searchQuery = signal('');
  protected readonly groupsRead = refreshable(() => this.searchService.search(this.searchQuery()), {
    failed: 'main.search_failed',
    answered: () => this.text.prepare(),
  });
  readonly resultGroups = computed<SearchResultGroup[]>(() =>
    (this.groupsRead.value() ?? []).map((group) => ({ ...group, icon: this.iconMap[group.type] ?? this.DefaultIcon })),
  );
  readonly totalResults = computed(() => this.resultGroups().reduce((sum, group) => sum + group.results.length, 0));

  constructor() {
    //  El armazón escribe en `searchQuery` letra a letra. Buscar en cada pulsación sería una
    //  consulta por tecla contra siete tablas; esperar a Enter, como hacía antes, obliga a saber
    //  que hay que pulsarlo. Un retardo corto es lo que hace que buscar se sienta como buscar.
    effect(() => {
      const asked = this.searchQuery().trim() !== '';
      untracked(() => (asked ? this.groupsRead.loadSoon() : this.groupsRead.clear()));
    });
  }

  /** Titles, descriptions, totals and states, shared with the top bar's dropdown (QA A-19). */
  protected readonly text = inject(SearchResultTextService);

  protected describe(item: SearchResult): string {
    return this.text.describe(item);
  }

  protected titleOf(item: SearchResult): string {
    return this.text.title(item);
  }

  ngOnInit(): void {
    this.route.queryParamMap.subscribe((params) => {
      const query = params.get('q');
      if (query) this.searchQuery.set(query);
    });
  }


  performSearch(): void {
    if (this.searchQuery().trim()) this.groupsRead.load();
    else this.groupsRead.clear();
  }
}