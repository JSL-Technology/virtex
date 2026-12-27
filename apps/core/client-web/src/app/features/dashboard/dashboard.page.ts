import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, OnInit, afterNextRender, computed, effect, inject, signal, untracked,
} from '@angular/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { CompactType, DisplayGrid, GridType, GridsterModule, type GridsterConfig, type GridsterItem } from 'angular-gridster2';
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, GripVertical, LucideAngularModule, Plus, RefreshCw, RotateCcw, Settings2, SlidersHorizontal, X,
} from 'lucide-angular';

import { NotificationService } from '../../core/services/notification';
import { TabAware } from '../../core/tabs/tab.model';
import { ContextMenuService, type MenuItem, type MenuSection } from '../../shared/components/context-menu';
import { VxDialogComponent } from '../../shared/components/dialog';
import { KeyboardScrollDirective } from '../../shared/directives/keyboard-scroll.directive';
import { PinnedChartsComponent } from '../ai/copilot/pinned-charts.component';
import { BoardService } from './board/board.service';
import { addCard, changeCard, type BoardDirection, moveCard, removeCard, tidy } from './board/board-layout';
import { BOARD_COLUMNS, INDICATORS, INDICATOR_IDS, type ChartType, type IndicatorId, type PlacedIndicator } from './board/indicator-catalogue';
import { IndicatorsStore } from './data/indicators.store';
import { IndicatorCardComponent } from './widgets/indicator-card.component';
import { PageShellComponent } from '../../shared/components/gestures';

const CHART_TYPE_KEYS: Record<ChartType, string> = {
  column: 'indicators.chart.type.column',
  bar: 'indicators.chart.type.bar',
  line: 'indicators.chart.type.line',
  area: 'indicators.chart.type.area',
  waterfall: 'indicators.chart.type.waterfall',
};

/** What the grid library moves about: a card and its place, which it writes on. */
type Tile = GridsterItem & { card: PlacedIndicator };

/**
 * The business indicators: a board of the company's own figures that each person arranges.
 *
 * It was a second home page, then a section of the only one, where whoever could not read it began
 * the day with a dozen rejections. It is a screen of Análisis with a permission of its own.
 */
@Component({
  selector: 'app-dashboard-page',
  standalone: true,
  imports: [PageShellComponent, GridsterModule, LucideAngularModule, TranslateModule, VxDialogComponent, PinnedChartsComponent, IndicatorCardComponent, KeyboardScrollDirective],
  providers: [BoardService, IndicatorsStore],
  templateUrl: './dashboard.page.html',
  styleUrls: ['./dashboard.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardPage implements OnInit, TabAware {
  protected readonly board = inject(BoardService);
  private readonly store = inject(IndicatorsStore);
  private readonly menu = inject(ContextMenuService);
  private readonly notifications = inject(NotificationService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected readonly icons = { add: Plus, adjust: SlidersHorizontal, arrange: Settings2, done: Check, drag: GripVertical, refresh: RefreshCw, restore: RotateCcw } as const;
  protected readonly indicators = INDICATORS;

  readonly arranging = signal(false);
  readonly adding = signal(false);

  /** Copies: the library writes the new place on what it is given, and only `settled` takes it from there. */
  protected readonly tiles = computed<Tile[]>(() => this.board.board().map((card) => ({ x: card.x, y: card.y, cols: card.cols, rows: card.rows, card })));

  readonly toAdd = computed(() => {
    const present = new Set(this.board.board().map((card) => card.id));
    return INDICATOR_IDS.filter((id) => !present.has(id));
  });

  protected gridOptions: GridsterConfig = this.options(false);

  constructor() {
    effect(() => {
      const arranging = this.arranging();
      untracked(() => (this.gridOptions = this.options(arranging)));
    });
    this.followOwnWidth();
  }

  ngOnInit(): void {
    this.board.load();
  }

  /** The tab stays alive behind the others; coming back brings the figures, and the board, up to date. */
  onTabActivated(): void {
    this.store.reload();
    if (!this.arranging()) this.board.load();
  }

  onTabDeactivated(): void {
    this.board.flush();
  }

  refresh(): void {
    this.store.reload();
  }

  arrange(): void {
    this.arranging.set(true);
  }

  done(): void {
    this.arranging.set(false);
    this.adding.set(false);
    this.board.flush();
  }

  add(id: IndicatorId): void {
    this.board.change(addCard(this.board.board(), id));
  }

  remove(id: IndicatorId): void {
    this.board.change(removeCard(this.board.board(), id));
    this.focusAfter('.db__add');
  }

  /** What took minutes to arrange goes in one press, so the same press brings it back. */
  restore(): void {
    const before = this.board.board();
    this.board.restore();
    this.notifications.showInfo('indicators.board.restored', undefined, { labelKey: 'common.undo', handler: () => this.board.replace(before) });
  }

  /** Everything the mouse does by dragging, and how the chart is drawn, from a menu. */
  protected adjust(event: MouseEvent, id: IndicatorId): void {
    const card = this.board.board().find((one) => one.id === id);
    if (!card) return;
    const indicator = INDICATORS[id];
    const apply = (next: PlacedIndicator[]) => {
      this.board.change(next);
      this.focusAfter(`[data-adjust="${id}"]`);
    };
    const move = (direction: BoardDirection) => () => apply(moveCard(this.board.board(), id, direction));
    const resize = (change: Partial<PlacedIndicator>) => () => apply(changeCard(this.board.board(), id, change));
    const sections: MenuSection[] = [];
    if (indicator.kind === 'chart' && indicator.types.length > 1) {
      const current = card.chartType ?? indicator.types[0];
      sections.push({
        id: 'type',
        items: indicator.types.map(
          (type): MenuItem => ({ id: type, label: CHART_TYPE_KEYS[type], checked: () => type === current, run: resize({ chartType: type }) }),
        ),
      });
    }
    sections.push(
      {
        id: 'move',
        items: [
          { id: 'up', label: 'indicators.board.move_up', icon: ArrowUp, disabled: () => card.y === 0, run: move('up') },
          { id: 'down', label: 'indicators.board.move_down', icon: ArrowDown, run: move('down') },
          { id: 'left', label: 'indicators.board.move_left', icon: ArrowLeft, disabled: () => card.x === 0, run: move('left') },
          { id: 'right', label: 'indicators.board.move_right', icon: ArrowRight, disabled: () => card.x + card.cols === BOARD_COLUMNS, run: move('right') },
        ],
      },
      {
        id: 'size',
        items: [
          { id: 'wider', label: 'indicators.board.wider', disabled: () => card.cols === BOARD_COLUMNS, run: resize({ cols: card.cols + 1 }) },
          { id: 'narrower', label: 'indicators.board.narrower', disabled: () => card.cols === 1, run: resize({ cols: card.cols - 1 }) },
          { id: 'taller', label: 'indicators.board.taller', run: resize({ rows: card.rows + 1 }) },
          { id: 'shorter', label: 'indicators.board.shorter', disabled: () => card.rows <= 3, run: resize({ rows: card.rows - 1 }) },
        ],
      },
      { id: 'remove', items: [{ id: 'remove', label: 'indicators.board.remove', icon: X, danger: true, run: () => this.remove(id) }] },
    );
    this.menu.open(event, sections, { kind: 'document', selection: [], event });
  }

  /** A card that changes place takes its button with it, and the keyboard would be left nowhere. */
  private focusAfter(selector: string): void {
    afterNextRender(() => this.host.querySelector<HTMLElement>(selector)?.focus(), { injector: this.injector });
  }

  /** The library has finished moving: one drag tells each card it pushed, and the board is read once. */
  private readonly settled = (): void => {
    if (this.reading) return;
    this.reading = true;
    queueMicrotask(() => {
      this.reading = false;
      if (this.arranging()) this.board.change(tidy(this.tiles().map(({ card, x, y, cols, rows }) => ({ ...card, x, y, cols, rows }))));
    });
  };
  private reading = false;

  /**
   * The grid measures its width once, when it is created, and again only on a window resize. A
   * window built behind another has no width yet, so the grid concluded it was on a phone, stacked
   * every card at no height, and stayed that way. It measures again whenever its box changes.
   */
  private followOwnWidth(): void {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      if (typeof ResizeObserver !== 'function') return;
      let lastWidth = -1;
      const observer = new ResizeObserver(([entry]) => {
        const width = Math.round(entry.contentRect.width);
        if (width === lastWidth || width === 0) return;
        lastWidth = width;
        this.gridOptions.api?.resize?.();
      });
      observer.observe(this.host);
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }

  private options(arranging: boolean): GridsterConfig {
    return {
      gridType: GridType.VerticalFixed,
      // No holes, which is also how `tidy` keeps the board.
      compactType: CompactType.CompactUp,
      margin: 14,
      outerMargin: true,
      outerMarginTop: 0,
      outerMarginRight: 0,
      outerMarginBottom: 24,
      outerMarginLeft: 0,
      mobileBreakpoint: 768,
      // Stacked on a narrow screen, each card keeps its height: their content fills the item, so an
      // item sized by its content has no height at all.
      keepFixedHeightInMobile: true,
      fixedRowHeight: 50,
      // As tall as its rows: the grid sits in the page's own scroll, not in one of its own.
      setGridSize: true,
      minCols: BOARD_COLUMNS,
      maxCols: BOARD_COLUMNS,
      minRows: 1,
      draggable: { enabled: arranging, ignoreContent: true, dragHandleClass: 'db-card__handle' },
      resizable: { enabled: arranging },
      pushItems: arranging,
      displayGrid: arranging ? DisplayGrid.Always : DisplayGrid.None,
      itemChangeCallback: arranging ? this.settled : undefined,
      itemResizeCallback: arranging ? this.settled : undefined,
    };
  }
}
