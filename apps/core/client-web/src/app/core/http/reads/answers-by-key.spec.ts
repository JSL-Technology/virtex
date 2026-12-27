import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { AnswersByKey, answersByKey } from './answers-by-key';

describe('answersByKey', () => {
  let asked: Array<{ about: string; answer: Subject<number> }>;
  let held: AnswersByKey<string, number>;

  beforeEach(() => {
    asked = [];
    held = TestBed.runInInjectionContext(() =>
      answersByKey<string, number>(
        (about) => {
          const answer = new Subject<number>();
          asked.push({ about, answer });
          return answer;
        },
        (about) => about,
      ),
    );
  });

  it('files each answer under what it was asked about, whichever comes first', () => {
    held.ask('coffee');
    held.ask('sugar');
    asked[1].answer.next(7);
    asked[0].answer.next(500);
    expect([held.of('coffee'), held.of('sugar'), held.of('salt')]).toEqual([500, 7, undefined]);
  });

  it('keeps what it knew while it asks again, and the last one asked is the one answered', () => {
    held.set('coffee', 500);
    held.ask('coffee');
    expect(held.of('coffee')).toBe(500);
    held.ask('coffee');
    asked[1].answer.next(480);
    asked[0].answer.next(500);
    expect(held.of('coffee')).toBe(480);
  });

  it('tells everybody who was waiting, once', () => {
    const told: string[] = [];
    held.ensure('coffee', (value) => told.push(`first ${value}`));
    held.ensure('coffee', (value) => told.push(`second ${value}`));
    expect(asked).toHaveLength(1);
    asked[0].answer.next(500);
    asked[0].answer.complete();
    held.ensure('coffee', (value) => told.push(`third ${value}`));
    held.ask('coffee');
    asked[1].answer.next(480);
    expect(told).toEqual(['first 500', 'second 500', 'third 500']);
  });

  it('leaves unknown the one that failed, and can be asked for it again', () => {
    const told: number[] = [];
    held.ensure('coffee', (value) => told.push(value));
    asked[0].answer.error(new Error('network'));
    expect(held.of('coffee')).toBeUndefined();
    held.ensure('coffee');
    asked[1].answer.next(500);
    expect([held.of('coffee'), told]).toEqual([500, []]);
  });
});
