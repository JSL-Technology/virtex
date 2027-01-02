import { DestroyRef } from '@angular/core';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Observable, Subject, of, throwError } from 'rxjs';
import { LivePreview } from './live-preview';

/**
 * QA-001: after one refused preview the invoice form never priced again — the error reached the
 * subscriber and ended the stream. These pin the contract that replaced it.
 */
describe('LivePreview', () => {
  function create<T>(fetch: (input: number) => Observable<T>): LivePreview<number, T> {
    return TestBed.runInInjectionContext(() => new LivePreview(fetch, TestBed.inject(DestroyRef), 300));
  }

  it('keeps answering after a refused question (QA-001)', fakeAsync(() => {
    const preview = create((input) => (input < 0 ? throwError(() => new Error('400')) : of(input * 2)));

    preview.request(-1);
    tick(300);
    expect(preview.state().status).toBe('failed');
    expect(preview.value()).toBeNull();

    preview.request(21);
    tick(300);
    expect(preview.state()).toEqual({ status: 'ready', value: 42 });
  }));

  it('debounces: only the last question of a burst is asked', fakeAsync(() => {
    const asked: number[] = [];
    const preview = create((input) => {
      asked.push(input);
      return of(input);
    });
    preview.request(1);
    tick(100);
    preview.request(2);
    tick(100);
    preview.request(3);
    tick(300);
    expect(asked).toEqual([3]);
    expect(preview.value()).toBe(3);
  }));

  it('shows the previous figures, marked pending, while a new question is in flight', fakeAsync(() => {
    const answers = new Subject<number>();
    let first = true;
    const preview = create(() => (first ? ((first = false), of(10)) : answers));
    preview.request(1);
    tick(300);
    preview.request(2);
    expect(preview.pending()).toBe(true);
    expect(preview.value()).toBe(10);
    tick(300);
    answers.next(20);
    expect(preview.pending()).toBe(false);
    expect(preview.value()).toBe(20);
  }));

  it('drops an answer that arrives after the form was put on hold', fakeAsync(() => {
    const answers = new Subject<number>();
    const preview = create(() => answers);
    preview.request(1);
    tick(300);
    preview.hold('invalid');
    answers.next(99);
    expect(preview.state()).toEqual({ status: 'invalid' });
    expect(preview.value()).toBeNull();
  }));

  it('drops a question still in its debounce window when put on hold', fakeAsync(() => {
    const asked: number[] = [];
    const preview = create((input) => {
      asked.push(input);
      return of(input);
    });
    preview.request(1);
    tick(100);
    preview.hold('idle');
    tick(300);
    expect(asked).toEqual([]);
    expect(preview.state()).toEqual({ status: 'idle' });
  }));

  it('lets stored figures replace a pending question', fakeAsync(() => {
    const answers = new Subject<number>();
    const preview = create(() => answers);
    preview.request(1);
    tick(300);
    preview.show(7);
    answers.next(99);
    expect(preview.state()).toEqual({ status: 'ready', value: 7 });
  }));
});
