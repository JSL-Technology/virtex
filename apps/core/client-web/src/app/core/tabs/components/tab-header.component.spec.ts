import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TabStateService } from '../tab-state.service';
import { TabHeaderComponent } from './tab-header.component';

/**
 * The tab is Dockview's `.dv-tab`, which takes the focus and says `role="tab"`. Nothing inside it may
 * be a control of its own: a screen reader does not announce a control nested in another (WCAG 4.1.2).
 */
describe('TabHeaderComponent', () => {
  const closeTab = jest.fn();

  function draw(isCloseable = true) {
    const strip = document.createElement('div');
    strip.className = 'dv-tab';
    strip.tabIndex = 0;
    document.body.append(strip);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: TabStateService,
          useValue: { tabs: signal([{ id: 't1', title: 'Facturas', isCloseable, isDirty: false }]), activeTabId: signal('t1'), closeTab, markPermanent: jest.fn() },
        },
      ],
    });
    const fixture = TestBed.createComponent(TabHeaderComponent);
    fixture.componentInstance.params = { tabId: 't1' };
    strip.append(fixture.nativeElement);
    fixture.detectChanges();
    TestBed.tick();
    return strip;
  }

  beforeEach(() => jest.clearAllMocks());
  afterEach(() => document.querySelectorAll('.dv-tab').forEach((tab) => tab.remove()));

  it('is one control: a selected tab with a name, and nothing focusable inside', () => {
    const tab = draw();
    expect(tab.getAttribute('role')).toBe('tab');
    expect(tab.getAttribute('aria-selected')).toBe('true');
    expect(tab.getAttribute('aria-label')).toBe('Facturas');
    expect(tab.querySelectorAll('button, a, input, [tabindex], [role="button"]')).toHaveLength(0);
  });

  it('closes from the × without telling Dockview, and from the keyboard, which it announces', () => {
    const tab = draw();
    const reached = jest.fn();
    tab.addEventListener('pointerdown', reached);
    tab.addEventListener('click', reached);

    const mark = tab.querySelector('.tab-close lucide-icon') as HTMLElement;
    mark.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    mark.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(closeTab).toHaveBeenCalledWith('t1');
    expect(reached).not.toHaveBeenCalled();

    expect(tab.getAttribute('aria-keyshortcuts')).toBe('Delete');
    tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' }));
    expect(closeTab).toHaveBeenCalledTimes(2);
  });

  it('leaves any other click to Dockview, and offers no way to close a fixed tab', () => {
    const tab = draw(false);
    const reached = jest.fn();
    tab.addEventListener('click', reached);
    (tab.querySelector('.tab-title') as HTMLElement).click();
    expect(reached).toHaveBeenCalled();
    expect(tab.querySelector('.tab-close')).toBeNull();
    expect(tab.hasAttribute('aria-keyshortcuts')).toBe(false);
  });
});
