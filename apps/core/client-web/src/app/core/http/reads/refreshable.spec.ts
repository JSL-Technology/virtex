import { EnvironmentInjector, createEnvironmentInjector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { Refreshable, refreshable } from './refreshable';

describe('refreshable', () => {
  let answers: Subject<string>[];
  let injector: EnvironmentInjector;
  let read: Refreshable<string>;

  beforeEach(() => {
    answers = [];
    injector = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
    read = runInInjectionContext(injector, () =>
      refreshable(() => {
        const answer = new Subject<string>();
        answers.push(answer);
        return answer;
      }),
    );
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
});
