import { ComponentFixture, TestBed } from '@angular/core/testing';
import * as csv from '../../../core/export/csv-export';
import { ContextMenuService, type MenuItem, type MenuSection } from '../context-menu';
import { ChartCardComponent } from './chart-card.component';
import type { ChartContent } from './chart.types';

const content: ChartContent = {
  options: { chart: { type: 'column' }, series: [{ type: 'column', data: [1234.5, 0] }] },
  table: { categoryLabel: 'Mes', columns: ['Ventas'], rows: [{ label: 'septiembre de 2026', values: [1234.5] }, { label: 'octubre de 2026', values: [null] }] },
};

describe('ChartCardComponent', () => {
  let fixture: ComponentFixture<ChartCardComponent>;
  let sections: MenuSection[];

  function show(inputs: Partial<{ state: string; content: ChartContent | null }>) {
    sections = [];
    TestBed.configureTestingModule({
      imports: [ChartCardComponent],
      providers: [{ provide: ContextMenuService, useValue: { open: (_event: unknown, given: MenuSection[]) => (sections = given) } }],
    });
    fixture = TestBed.createComponent(ChartCardComponent);
    fixture.componentRef.setInput('heading', 'Ventas por mes');
    fixture.componentRef.setInput('caption', 'Últimos 12 meses');
    fixture.componentRef.setInput('state', inputs.state ?? 'ready');
    fixture.componentRef.setInput('content', inputs.content === undefined ? content : inputs.content);
    fixture.componentRef.setInput('emptyKey', 'there_are_none');
    fixture.detectChanges();
  }

  const element = () => fixture.nativeElement as HTMLElement;
  const buttons = () => [...element().querySelectorAll('button')];
  const offered = () => sections.flatMap((section) => section.items as MenuItem[]).filter((item) => item.visible?.({} as never) ?? true);

  it('says it is not known when it could not be read, and nothing about there being none', () => {
    show({ state: 'failed', content: null });
    expect(element().textContent).toContain('window_reads.unknown_short');
    expect(element().textContent).not.toContain('there_are_none');
    expect(buttons()).toHaveLength(0);
  });

  it('says there is nothing to draw only once it was read', () => {
    show({ state: 'loading', content: null });
    expect(element().textContent).not.toContain('there_are_none');
    fixture.componentRef.setInput('state', 'ready');
    fixture.detectChanges();
    expect(element().textContent).toContain('there_are_none');
  });

  it('gives the same figures as a table, for whoever does not see the plot', () => {
    show({});
    buttons()[0].click();
    fixture.detectChanges();
    const table = element().querySelector('table');
    expect(table?.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(table?.querySelector('tbody th')?.textContent).toContain('septiembre de 2026');
    expect(element().querySelector('highcharts-chart')).toBeNull();
  });

  it('writes the file from the unrounded figures, with the title and what it covers', () => {
    const written = jest.spyOn(csv, 'downloadCsv').mockImplementation(() => undefined);
    show({});
    buttons()[1].click();
    offered().find((item) => item.id === 'csv')?.run?.({} as never);
    const [name, text] = written.mock.calls[0];
    expect(name).toMatch(/\.csv$/);
    expect(text).toContain('Ventas por mes');
    expect(text).toContain('Últimos 12 meses');
    expect(text).toMatch(/1234[.,]5/);
  });

  it('offers the images and the print of the plot only while it is what is on screen', () => {
    show({});
    buttons()[1].click();
    expect(offered().map((item) => item.id)).toEqual(['fullscreen', 'print', 'csv', 'png', 'svg']);
    buttons()[0].click();
    fixture.detectChanges();
    buttons()[1].click();
    expect(offered().map((item) => item.id)).toEqual(['csv']);
  });
});
