import { CHOICES_LIMIT, type ChoicePage } from '@virtex/shared/types';
import { Observable, Subject, firstValueFrom, of, throwError } from 'rxjs';

import { type AskedChoices, RecordChoices } from './record-choices';

interface Account {
  id: string;
  code: string;
}

/** What a field chooses from, asked and kept once for every field that chooses from it (FU-47). */
describe('RecordChoices', () => {
  const account = (id: string): Account => ({ id, code: `5${id}` });
  let asked: AskedChoices[];
  let answer: (asked: AskedChoices) => Observable<ChoicePage<Account>>;
  let choices: RecordChoices<Account>;

  beforeEach(() => {
    asked = [];
    answer = (one) => of({ rows: 'ids' in one ? one.ids.map(account) : [account('1')], more: false });
    choices = new RecordChoices<Account>({
      ask: (one) => {
        asked.push(one);
        return answer(one);
      },
      label: ({ code }) => code,
    });
  });

  it('asks for what was typed without the spaces around it, and keeps every record it was answered with', async () => {
    const page = await firstValueFrom(choices.page('  caja ', 20));
    expect(asked).toEqual([{ search: 'caja', limit: 20 }]);
    expect(page.rows).toEqual([account('1')]);
    expect(choices.get('1')).toEqual(account('1'));
  });

  it('the fields of one document name their records in a single question', async () => {
    const lines = ['1', '2', '1', '3'].map((id) => firstValueFrom(choices.one(id)));
    expect(asked).toEqual([]);
    expect(await Promise.all(lines)).toEqual(['1', '2', '1', '3'].map(account));
    expect(asked).toEqual([{ ids: ['1', '2', '3'] }]);

    // And what was read is not read again.
    await firstValueFrom(choices.one('2'));
    expect(asked).toHaveLength(1);
  });

  it('asks for as many as the server takes at a time', async () => {
    const ids = Array.from({ length: CHOICES_LIMIT + 1 }, (_, index) => String(index));
    await Promise.all(ids.map((id) => firstValueFrom(choices.one(id))));
    expect(asked.map((one) => ('ids' in one ? one.ids.length : 0))).toEqual([CHOICES_LIMIT, 1]);
  });

  it('a record asked for while it is on its way travels once', async () => {
    const pending = new Subject<ChoicePage<Account>>();
    answer = () => pending;
    const first = firstValueFrom(choices.one('1'));
    await Promise.resolve();
    const second = firstValueFrom(choices.one('1'));
    await Promise.resolve();
    pending.next({ rows: [account('1')], more: false });
    pending.complete();
    expect(await Promise.all([first, second])).toEqual([account('1'), account('1')]);
    expect(asked).toHaveLength(1);
  });

  it('a record the server does not know is said, and a failed reading can be asked again', async () => {
    answer = () => of({ rows: [], more: false });
    expect(await firstValueFrom(choices.one('9'))).toBeNull();

    answer = () => throwError(() => new Error('502'));
    await expect(firstValueFrom(choices.one('1'))).rejects.toThrow('502');
    answer = (one) => of({ rows: 'ids' in one ? one.ids.map(account) : [], more: false });
    expect(await firstValueFrom(choices.one('1'))).toEqual(account('1'));
  });

  it('knows a record that came another way, by the value the form keeps', () => {
    const sources = new RecordChoices<{ kind: string; ref: string }>({
      ask: () => of({ rows: [], more: false }),
      label: ({ ref }) => ref,
      value: ({ kind, ref }) => `${kind}|${ref}`,
    });
    sources.learn([{ kind: 'BILL', ref: 'F-1' }]);
    expect(sources.get('BILL|F-1')).toEqual({ kind: 'BILL', ref: 'F-1' });
    expect(sources.get(null)).toBeUndefined();
  });

  it('reads again a record that changed', async () => {
    await firstValueFrom(choices.one('1'));
    choices.forget('1');
    expect(choices.get('1')).toBeUndefined();
    await firstValueFrom(choices.one('1'));
    expect(asked).toHaveLength(2);
  });

  it('brings the ones a drawing names, together, and does not ask for the ones it knows', async () => {
    choices.learn([account('1')]);
    choices.bring(['1', null, '2', undefined, '3']);
    await Promise.resolve();
    expect(asked).toEqual([{ ids: ['2', '3'] }]);
    expect(choices.get('3')).toEqual(account('3'));
  });
});
