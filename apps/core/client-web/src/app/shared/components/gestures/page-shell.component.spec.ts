import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FileText } from 'lucide-angular';
import { provideTranslateService } from '@ngx-translate/core';
import { NoticeShellComponent } from './notice-shell.component';
import { PageShellComponent } from './page-shell.component';

@Component({
  imports: [PageShellComponent],
  template: `
    <vx-page-shell titleKey="report.title" [title]="title()" [loading]="loading()" [error]="error()" [backLabelKey]="back()" (reload)="reloads = reloads + 1" (back)="returns = returns + 1">
      <select pageControls aria-label="period"></select>
      <button pageActions type="button">export</button>
      <p class="body">figures</p>
    </vx-page-shell>
  `,
})
class ReportPage {
  readonly title = signal<string | null>(null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly back = signal<string | null>(null);
  reloads = 0;
  returns = 0;
}

@Component({
  imports: [NoticeShellComponent],
  template: `
    <vx-notice-shell [icon]="icon" titleKey="notice.title" tone="danger">
      <p>why</p>
      <a noticeActions href="/">home</a>
    </vx-notice-shell>
  `,
})
class NoticePage {
  readonly icon = FileText;
}

function render<T>(page: new () => T) {
  const fixture = TestBed.createComponent(page);
  fixture.detectChanges();
  return { fixture, page: fixture.componentInstance, element: fixture.nativeElement as HTMLElement };
}

describe('PageShellComponent', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideTranslateService()] }));

  it('shows one title, what the figures are about, the actions and the figures', () => {
    const { element } = render(ReportPage);
    expect(element.querySelectorAll('h1')).toHaveLength(1);
    expect(element.querySelector('h1')?.textContent).toBe('report.title');
    expect(element.querySelector('select')).not.toBeNull();
    expect(element.querySelector('.body')).not.toBeNull();
  });

  it('a title already put together takes the place of the key', () => {
    const { fixture, page, element } = render(ReportPage);
    page.title.set('Buenos días, Ana');
    fixture.detectChanges();
    expect(element.querySelector('h1')?.textContent).toBe('Buenos días, Ana');
  });

  it('while it loads it says so, keeps the period in reach and shows no figure', () => {
    const { fixture, page, element } = render(ReportPage);
    page.loading.set(true);
    fixture.detectChanges();
    expect(element.querySelector('[role="status"]')?.textContent).toContain('common.loading');
    expect(element.querySelector('select')).not.toBeNull();
    expect(element.querySelector('.body')).toBeNull();
  });

  it('a report that could not be read is not an empty one: it says so, offers a retry and keeps the period', () => {
    const { fixture, page, element } = render(ReportPage);
    page.error.set('report.failed');
    fixture.detectChanges();
    const alert = element.querySelector('[role="alert"]') as HTMLElement;
    expect(alert.textContent).toContain('report.failed');
    expect(element.querySelector('.body')).toBeNull();
    expect(element.querySelector('select')).not.toBeNull();
    alert.querySelector('button')?.click();
    expect(page.reloads).toBe(1);
  });

  it('the way back has a name and is drawn only when there is one', () => {
    const { fixture, page, element } = render(ReportPage);
    expect(element.querySelector('button[aria-label]')).toBeNull();
    page.back.set('report.back');
    fixture.detectChanges();
    const back = element.querySelector<HTMLButtonElement>('button[aria-label="report.back"]');
    back?.click();
    expect(page.returns).toBe(1);
  });
});

describe('NoticeShellComponent', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideTranslateService()] }));

  it('is one region named by its title, with the message and what to do about it', () => {
    const { element } = render(NoticePage);
    const region = element.querySelector('section') as HTMLElement;
    const title = element.querySelector('h1') as HTMLElement;
    expect(title.textContent).toBe('notice.title');
    expect(region.getAttribute('aria-labelledby')).toBe(title.id);
    expect(region.textContent).toContain('why');
    expect(region.querySelector('a')).not.toBeNull();
  });
});
