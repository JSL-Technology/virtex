import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import type * as Highcharts from 'highcharts';
// Only its types: what a chart can print and export. `app.config.ts` loads the module itself.
import type {} from 'highcharts/modules/exporting';
import { HighchartsChartComponent } from 'highcharts-angular';
import { FORMAT_PIPES, LocaleStore, TranslateModule } from '@virtex/shared/ui-i18n';
import { ChartNoAxesColumn, Download, EllipsisVertical, FileSpreadsheet, LucideAngularModule, Maximize, Printer, Table } from 'lucide-angular';
import { downloadCsv, reportFilename, toCsv } from '../../../core/export/csv-export';
import type { ReadState } from '../../../core/http/reads/refreshable';
import { NonePipe } from '../../../core/http/reads/none.pipe';
import { token } from '../../../core/utils/chart-theme';
import { ContextMenuService, type MenuSection } from '../context-menu';
import type { ChartContent } from './chart.types';

/**
 * A chart in its card: the heading, the plot, the same figures as a table, and taking them away.
 *
 * Seven widgets had this around their plot, two hundred lines each, and each had a part that did
 * not work: the export menu of one was empty, others offered CSV and Excel through a module nobody
 * had loaded, and the PDF was drawn by sending the company's figures to a server on the internet.
 *
 * The CSV is written here from the table, by the same writer as every other list. The images are
 * drawn in the browser; `app.config.ts` closes the way to the export server for every chart.
 */
@Component({
  selector: 'vx-chart-card',
  standalone: true,
  imports: [HighchartsChartComponent, LucideAngularModule, TranslateModule, NonePipe, ...FORMAT_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './chart-card.component.html',
  styleUrls: ['./chart-card.component.scss'],
})
export class ChartCardComponent {
  private readonly menu = inject(ContextMenuService);
  private readonly locale = inject(LocaleStore);

  readonly heading = input.required<string>();
  /** What the plot covers: the last twelve months, the open invoices. */
  readonly caption = input<string | null>(null);
  readonly state = input.required<ReadState>();
  /** `null` once read: there is nothing to draw, and `emptyKey` says so. */
  readonly content = input.required<ChartContent | null>();
  readonly emptyKey = input('charts.no_data');

  protected readonly asTable = signal(false);
  protected readonly MenuIcon = EllipsisVertical;
  protected readonly TableIcon = Table;
  protected readonly PlotIcon = ChartNoAxesColumn;

  /** The card has its own menu; the library's would be a second one on top of the plot. */
  protected readonly options = computed<Highcharts.Options>(() => {
    const options = this.content()?.options;
    return { ...options, exporting: { ...options?.exporting, enabled: false } };
  });

  private chart: Highcharts.Chart | null = null;

  protected keep(chart: Highcharts.Chart): void {
    this.chart = chart;
  }

  protected openMenu(event: MouseEvent): void {
    const plot = !this.asTable();
    const sections: MenuSection[] = [
      {
        id: 'see',
        items: [
          { id: 'fullscreen', label: 'charts.fullscreen', icon: Maximize, visible: () => plot, run: () => this.chart?.fullscreen?.open() },
          { id: 'print', label: 'charts.print', icon: Printer, visible: () => plot, run: () => this.chart?.exporting?.print() },
        ],
      },
      {
        id: 'download',
        items: [
          { id: 'csv', label: 'charts.menu.csv', icon: FileSpreadsheet, run: () => this.downloadCsv() },
          { id: 'png', label: 'charts.download_png', icon: Download, visible: () => plot, run: () => this.downloadImage('image/png') },
          { id: 'svg', label: 'charts.download_svg', icon: Download, visible: () => plot, run: () => this.downloadImage('image/svg+xml') },
        ],
      },
    ];
    this.menu.open(event, sections, { kind: 'document', selection: [], event });
  }

  private downloadCsv(): void {
    const table = this.content()?.table;
    if (!table) return;
    const rows = [[table.categoryLabel, ...table.columns], ...table.rows.map((row) => [row.label, ...row.values])];
    const preamble = [[this.heading()], ...(this.caption() ? [[this.caption()]] : []), []];
    downloadCsv(reportFilename(this.heading()), toCsv(rows, { locale: this.locale.locale(), preamble }));
  }

  /** On screen the card is the background and the heading; the image has to carry both. */
  private downloadImage(type: 'image/png' | 'image/svg+xml'): void {
    void this.chart?.exporting?.exportChart(
      { type, filename: reportFilename(this.heading()).replace(/\.csv$/, '') },
      {
        chart: { backgroundColor: token('--surface-raised', '#ffffff') },
        title: { text: this.heading(), style: { color: token('--content-primary') } },
        subtitle: { text: this.caption() ?? undefined, style: { color: token('--content-secondary') } },
      },
    );
  }
}
