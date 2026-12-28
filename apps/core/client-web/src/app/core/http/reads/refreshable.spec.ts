import { EnvironmentInjector, createEnvironmentInjector, effect, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject, defer, of } from 'rxjs';
import { NotificationService } from '../../services/notification';
import { Refreshable, refreshable } from './refreshable';

describe('refreshable', () => {
  let answers: Subject<string>[];
  let injector: EnvironmentInjector;
  let read: Refreshable<string>;
  const source = () => {
    const answer = new Subject<string>();
    answers.push(answer);
    return answer;
  };

  beforeEach(() => {
    answers = [];
    injector = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
    read = runInInjectionContext(injector, () => refreshable(source));
  });

  it('is loading until it is answered', () => {
    expect(read.state()).toBe('loading');
    read.load();
    expect(read.state()).toBe('loading');
    answers[0].next('a');
    expect([read.state(), read.value()]).toEqual(['ready', 'a']);
  });

  it('asks once however many panels need it, and again when told to', () => {
    read.ensure();
    read.ensure();
    expect(answers).toHaveLength(1);
    answers[0].next('a');
    read.ensure();
    expect(answers).toHaveLength(1);
    read.load();
    expect(answers).toHaveLength(2);
  });

  it('keeps the last answer while asking again, and when that fails', () => {
    read.load();
    answers[0].next('a');
    read.load();
    expect([read.state(), read.value(), read.refreshing()]).toEqual(['ready', 'a', true]);
    answers[1].error(new Error('503'));
    expect([read.state(), read.value(), read.refreshing()]).toEqual(['ready', 'a', false]);
  });

  it('says it failed when there never was an answer', () => {
    read.load();
    answers[0].error(new Error('503'));
    expect([read.state(), read.value()]).toEqual(['failed', undefined]);
  });

  it('only the last question counts, and none after the screen closes', () => {
    read.load();
    read.load();
    answers[0].next('old');
    expect(read.value()).toBeUndefined();
    answers[1].next('new');
    expect(read.value()).toBe('new');
    read.load();
    injector.destroy();
    expect(answers[2].observed).toBe(false);
  });

  describe('a screen with filters, whose question is what its source reads', () => {
    const status = signal('paid');
    let typed: string;
    let asked: string[];
    let sessions: string[][];

    beforeEach(() => {
      status.set('paid');
      typed = '';
      asked = [];
      sessions = [];
      read = runInInjectionContext(injector, () =>
        refreshable(
          () => {
            asked.push(status() + typed);
            const answer = new Subject<string>();
            answers.push(answer);
            return answer;
          },
          { failed: 'invoices.list.load_failed', answered: (value) => sessions.push([value]) },
        ),
      );
    });

    it('never leaves the rows of one filter under the name of another, whichever answer is the last to come', () => {
      read.load();
      status.set('all');
      read.load();
      answers[1].next('all of them');
      answers[0].next('the paid ones');
      expect(read.value()).toBe('all of them');
      expect(sessions).toEqual([['all of them']]);
      expect(asked).toEqual(['paid', 'all']);
    });

    it('is another question when what it is about moves, though the source sends nothing of it', () => {
      const company = signal('one');
      const theirs: Subject<string>[] = [];
      read = runInInjectionContext(injector, () =>
        refreshable(
          () => {
            const answer = new Subject<string>();
            theirs.push(answer);
            return answer;
          },
          { about: company },
        ),
      );
      read.load();
      theirs[0].next('of the first');
      read.load();
      expect(read.value()).toBe('of the first');
      company.set('two');
      read.load();
      expect(read.value()).toBeUndefined();
      theirs[2].next('of the second');
      expect(read.value()).toBe('of the second');
    });

    it('waits when the question is another, and not when it is the same one', () => {
      read.load();
      answers[0].next('the paid ones');
      read.load();
      expect([read.loading(), read.refreshing()]).toEqual([false, true]);
      answers[1].next('the paid ones');
      status.set('all');
      read.load();
      expect([read.loading(), read.refreshing(), read.value(), read.latest()]).toEqual([true, true, undefined, 'the paid ones']);
      answers[2].next('all of them');
      expect([read.loading(), read.refreshing(), read.value()]).toEqual([false, false, 'all of them']);
    });

    it('has nothing to show when another question fails, and says why', () => {
      const words = jest.fn(() => 'No se pudo leer');
      injector = createEnvironmentInjector(
        [{ provide: NotificationService, useValue: { httpErrorMessage: words } }],
        TestBed.inject(EnvironmentInjector),
      );
      read = runInInjectionContext(injector, () =>
        refreshable(
          () => {
            status();
            const answer = new Subject<string>();
            answers.push(answer);
            return answer;
          },
          { failed: 'invoices.list.load_failed' },
        ),
      );
      const down = new Error('503');
      read.load();
      answers[0].next('the paid ones');
      read.load();
      answers[1].error(down);
      expect([read.value(), read.error()]).toEqual(['the paid ones', null]);
      status.set('all');
      read.load();
      answers[2].error(down);
      expect([read.state(), read.value(), read.error()]).toEqual(['failed', undefined, 'No se pudo leer']);
      expect(words).toHaveBeenCalledWith(down, 'invoices.list.load_failed');
      read.load();
      answers[3].next('all of them');
      expect([read.state(), read.error()]).toEqual(['ready', null]);
    });

    it('takes what an action answered as the answer to what is asked now', () => {
      read.load();
      answers[0].next('the paid ones');
      status.set('all');
      read.set('all of them');
      expect([read.state(), read.value()]).toEqual(['ready', 'all of them']);
      read.load();
      expect([read.loading(), read.value()]).toEqual([false, 'all of them']);
    });

    it('sends what is typed in a control that is not a signal too', () => {
      read.load();
      typed = ' · café';
      read.load();
      expect(asked).toEqual(['paid', 'paid · café']);
    });
  });

  it('asks once for what is being typed, when it stops, and drops at once what was on its way', () => {
    jest.useFakeTimers();
    read.load();
    answers[0].next('rows of «c»');
    read.load();
    for (let key = 0; key < 3; key += 1) {
      read.loadSoon();
      jest.advanceTimersByTime(100);
    }
    answers[1].next('late');
    expect([answers.length, read.value(), read.refreshing()]).toEqual([2, 'rows of «c»', true]);
    jest.advanceTimersByTime(250);
    answers[2].next('rows of «café»');
    expect([answers.length, read.value(), read.refreshing()]).toEqual([3, 'rows of «café»', false]);
    read.loadSoon();
    read.clear();
    jest.advanceTimersByTime(1000);
    expect(answers).toHaveLength(3);
    jest.useRealTimers();
  });

  it('takes what an action answered over anything asked before it', () => {
    read.load();
    answers[0].next('draft');
    read.load();
    read.set('posted');
    answers[1].next('draft');
    expect([read.value(), read.refreshing()]).toEqual(['posted', false]);
    read.update((value) => `${value}, printed`);
    expect(read.value()).toBe('posted, printed');
  });

  it('asks again what was on its way when an action changes the list', () => {
    read.load();
    answers[0].next('a, b');
    read.load();
    read.update((list) => list.replace(', b', ''));
    expect([read.value(), read.refreshing()]).toEqual(['a', true]);
    answers[1].next('a, b');
    expect(read.value()).toBe('a');
    answers[2].next('a, c');
    expect(read.value()).toBe('a, c');
  });

  it('forgets what it had when what it was about is cleared', () => {
    read.load();
    answers[0].next('a');
    read.clear();
    expect([read.state(), read.loading(), read.value(), read.refreshing()]).toEqual(['loading', false, undefined, false]);
    read.reload();
    expect(answers).toHaveLength(1);
  });

  it('looks again by itself while there is something to wait for, also when a look fails', () => {
    jest.useFakeTimers();
    read = runInInjectionContext(injector, () =>
      refreshable(source, { again: (value, times) => value === 'being written' && times < 3 && 1000 }),
    );
    read.load();
    answers[0].next('being written');
    jest.advanceTimersByTime(999);
    expect(answers).toHaveLength(1);
    jest.advanceTimersByTime(1);
    answers[1].error(new Error('503'));
    expect(read.value()).toBe('being written');
    jest.advanceTimersByTime(1000);
    answers[2].next('written');
    jest.advanceTimersByTime(5000);
    expect([answers.length, read.value()]).toEqual([3, 'written']);

    // What an action answered is looked at again too, until there is nothing to be about.
    const waiting = () => answers.filter((answer) => answer.observed).length;
    read.set('being written');
    expect(waiting()).toBe(0);
    jest.advanceTimersByTime(1000);
    expect(waiting()).toBe(1);
    read.clear();
    const asked = answers.length;
    jest.advanceTimersByTime(5000);
    expect([waiting(), answers.length]).toEqual([0, asked]);
    jest.useRealTimers();
  });

  it('does not make an effect that asks follow what the request looks at', () => {
    const session = signal(1);
    let asks = 0;
    read = runInInjectionContext(injector, () =>
      refreshable(() => {
        asks += 1;
        return defer(() => of(`session ${session()}`));
      }),
    );
    const watching = runInInjectionContext(injector, () => effect(() => read.load()));
    TestBed.tick();
    session.set(2);
    TestBed.tick();
    expect(asks).toBe(1);
    watching.destroy();
  });
});
