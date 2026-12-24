import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AuthService } from '../../core/services/auth';
import { authServiceMock } from '../../../testing/service-mocks';
import { ExtensionsPage } from './extensions.page';
import { ExtensionsService } from './extensions.service';

/** Three permissions —consent, run, publish— and the page offers each to whoever holds it (V-06). */
describe('ExtensionsPage — what each person may do', () => {
  const setup = (held: string[]) => {
    const service = {
      list: jest.fn(() => of([{ name: 'qa-ext', version: '1.0.0', description: null, capabilities: [], requestedEgress: [], status: 'published' }])),
      consents: jest.fn(() => of([])),
      setConsent: jest.fn(() => of({})),
    };
    TestBed.configureTestingModule({
      imports: [ExtensionsPage],
      providers: [
        provideRouter([]),
        { provide: ExtensionsService, useValue: service },
        { provide: AuthService, useValue: authServiceMock({ user: { id: 'u1', permissions: held }, permissions: held }) },
      ],
    });
    const fixture = TestBed.createComponent(ExtensionsPage);
    fixture.detectChanges();
    return { page: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  };
  const text = (el: HTMLElement) => el.textContent ?? '';

  it('whoever may only look reads the list: nothing to run, to switch or to publish', () => {
    const { page, el } = setup(['extensions:view']);
    expect(text(el)).toContain('qa-ext');
    expect(page.canInstall()).toBe(false);
    expect([...el.querySelectorAll<HTMLInputElement>('table input[type="checkbox"]')].every((box) => box.disabled)).toBe(true);
    expect(el.querySelectorAll('form')).toHaveLength(0);
  });

  it.each<[string[], boolean]>([
    [['extensions:manage'], false],
    [['platform:extensions:publish'], false],
    [['extensions:manage', 'platform:extensions:publish'], true],
  ])('publishing takes the company’s permission and the platform’s: %j → %s', (held, may) => {
    expect(setup(held).page.canPublish()).toBe(may);
  });
});
