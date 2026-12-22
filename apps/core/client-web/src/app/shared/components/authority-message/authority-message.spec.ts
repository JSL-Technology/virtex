import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { AuthorityMessageView, LocaleStore } from '@virtex/shared/ui-i18n';
import en from '../../../../assets/i18n/en.json';
import es from '../../../../assets/i18n/es.json';
import pt from '../../../../assets/i18n/pt.json';
import { VxAuthorityMessageComponent } from './index';

/**
 * What the DGII said, on the screen, with the catalogues the application ships: in the reader's
 * language, with the DGII's Spanish beside it and marked as Spanish (WCAG 2.1, 3.1.2).
 */
describe('VxAuthorityMessageComponent', () => {
  const SIGNATURE: AuthorityMessageView = {
    text: 'Certificado y/o firma inválida.',
    code: '1',
    language: 'es',
    messageKey: 'einvoicing.do.authority_message.signature_invalid',
    params: {},
  };
  const UNKNOWN: AuthorityMessageView = { text: 'Algo que la DGII no publicó', code: null, language: 'es', messageKey: null, params: {} };

  function build(message: AuthorityMessageView, language: 'es' | 'en' | 'pt') {
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', en);
    translate.setTranslation('es', es);
    translate.setTranslation('pt', pt);
    TestBed.inject(LocaleStore).setLanguage(language);
    translate.use(language);
    const fixture = TestBed.createComponent(VxAuthorityMessageComponent);
    fixture.componentRef.setInput('message', message);
    fixture.componentRef.setInput('authority', 'DGII');
    fixture.detectChanges();
    return fixture;
  }
  const part = (fixture: ReturnType<typeof build>, name: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(`.vx-authority-message__${name}`);

  beforeEach(() => TestBed.configureTestingModule({ imports: [VxAuthorityMessageComponent] }));

  it('reads in English for an English reader, with the DGII’s words beside it, marked as Spanish', () => {
    const fixture = build(SIGNATURE, 'en');
    expect(part(fixture, 'text')?.textContent).toBe('Invalid certificate and/or signature.');
    expect(part(fixture, 'text')?.getAttribute('lang')).toBe('en');
    expect(part(fixture, 'original')?.textContent).toContain('Original text from DGII (Spanish)');
    const original = part(fixture, 'original')?.querySelector('q');
    expect(original?.textContent).toBe('Certificado y/o firma inválida.');
    expect(original?.getAttribute('lang')).toBe('es');
    expect(part(fixture, 'code')?.textContent?.trim()).toBe('Code 1');
    expect(part(fixture, 'note')).toBeNull();
  });

  it('reads in Portuguese for a Portuguese reader', () => {
    expect(part(build(SIGNATURE, 'pt'), 'text')?.textContent).toBe('Certificado e/ou assinatura inválidos.');
  });

  it('shows a Spanish reader the DGII’s words once, with nothing added', () => {
    const fixture = build(SIGNATURE, 'es');
    expect(part(fixture, 'text')?.textContent).toBe('Certificado y/o firma inválida.');
    expect(part(fixture, 'original')).toBeNull();
    expect(part(fixture, 'note')).toBeNull();
  });

  it('shows a message nobody translated as it was written, and says so', () => {
    const fixture = build(UNKNOWN, 'en');
    expect(part(fixture, 'text')?.textContent).toBe('Algo que la DGII no publicó');
    expect(part(fixture, 'text')?.getAttribute('lang')).toBe('es');
    expect(part(fixture, 'note')?.textContent).toBe('No translation available: the original text is shown, in Spanish.');
  });

  it('follows the reader when they change language with the message on the screen', () => {
    const fixture = build(SIGNATURE, 'es');
    TestBed.inject(LocaleStore).setLanguage('en');
    TestBed.inject(TranslateService).use('en');
    fixture.detectChanges();
    expect(part(fixture, 'text')?.textContent).toBe('Invalid certificate and/or signature.');
  });
});
