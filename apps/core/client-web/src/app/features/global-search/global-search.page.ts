import { Component, ChangeDetectionStrategy, inject, signal, OnInit, effect } from '@angular/core';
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
  totalResults = signal(0);
  resultGroups = signal<SearchResultGroup[]>([]);
  isLoading = signal(false);
  readonly error = signal<string | null>(null);

  constructor() {
    //  El armazón escribe en `searchQuery` letra a letra. Buscar en cada pulsación sería una
    //  consulta por tecla contra siete tablas; esperar a Enter, como hacía antes, obliga a saber
    //  que hay que pulsarlo. Un retardo corto es lo que hace que buscar se sienta como buscar.
    let handle: ReturnType<typeof setTimeout> | undefined;
    effect((onCleanup) => {
      const query = this.searchQuery();
      handle = setTimeout(() => this.performSearch(query), 300);
      onCleanup(() => clearTimeout(handle));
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


  performSearch(query: string): void {
    if (!query || query.trim().length === 0) {
      this.resultGroups.set([]);
      this.totalResults.set(0);
      return;
    }
    
    this.isLoading.set(true);
    this.error.set(null);
    this.searchService.search(query).subscribe({
      next: (groups) => {
        const enhancedGroups = groups.map(group => ({
          ...group,
          // Un tipo de grupo fuera del mapa dejaba `icon` en undefined y `lucide-icon`
          // lanzaba «No icon name or image has been provided». Con fallback nunca revienta.
          icon: this.iconMap[group.type] ?? this.DefaultIcon
        }));
        this.resultGroups.set(enhancedGroups);
        const total = groups.reduce((sum, group) => sum + group.results.length, 0);
        this.totalResults.set(total);
        this.isLoading.set(false);
      },
      error: () => {
        this.isLoading.set(false);
        this.resultGroups.set([]);
        this.totalResults.set(0);
        this.error.set('main.search_failed');
      }
    });
  }
}