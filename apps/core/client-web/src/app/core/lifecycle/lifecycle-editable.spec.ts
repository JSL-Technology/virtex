import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { DocumentLifecycle } from '@virtex/shared/types';
import { DocumentLifecycleService } from './document-lifecycle.service';
import { lifecycleEditable } from './lifecycle-editable';

describe('lifecycleEditable (QA-003)', () => {
  const ORDER: DocumentLifecycle = {
    documentType: 'purchase-order',
    labelKey: 'x',
    stages: [
      { status: 'DRAFT', labelKey: 'x', next: ['PENDING_APPROVAL'], editable: true },
      { status: 'PENDING_APPROVAL', labelKey: 'x', next: ['APPROVED', 'DRAFT'] },
      { status: 'APPROVED', labelKey: 'x', next: [] },
    ],
  };

  const declared = signal<Map<string, DocumentLifecycle>>(new Map());
  const service = { load: jest.fn(async () => undefined), get: (type: string) => declared().get(type) ?? null };

  const editableFor = (status: () => string | null) => {
    TestBed.configureTestingModule({ providers: [{ provide: DocumentLifecycleService, useValue: service }] });
    return TestBed.runInInjectionContext(() => lifecycleEditable('purchase-order', status));
  };

  afterEach(() => declared.set(new Map()));

  it('reads the stage the server declares editable, and nothing else', () => {
    declared.set(new Map([['purchase-order', ORDER]]));
    const status = signal<string | null>('DRAFT');
    const editable = editableFor(status);
    expect(editable()).toBe(true);
    status.set('PENDING_APPROVAL');
    expect(editable()).toBe(false);
    status.set('APPROVED');
    expect(editable()).toBe(false);
    expect(service.load).toHaveBeenCalled();
  });

  it('fails closed until the lifecycle is known, then follows it', () => {
    const editable = editableFor(() => 'DRAFT');
    expect(editable()).toBe(false);
    declared.set(new Map([['purchase-order', ORDER]]));
    expect(editable()).toBe(true);
  });

  it('lets a document not yet saved be filled in', () => {
    expect(editableFor(() => null)()).toBe(true);
  });
});
