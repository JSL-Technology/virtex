import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { DATE_PRESET_NAMES, isDatePreset } from '@virtex/shared/ui-i18n';

/**
 * Every date a template prints asks for a preset the format service knows.
 *
 * ## Why the source is read
 *
 * The client compiles without strict templates, so `{{ value | vxDate: 'medium' }}` type-checks
 * whatever the name. Sixteen of them did — `'medium'`, `'long'` and `'short'`, Angular's `DatePipe`
 * names — and each one rendered through `Intl` with no options at all: «1/1/2026», in every locale
 * and whatever order and separator the person had chosen in Settings. The income statement titled
 * its period «1/1/2026 — 6/12/2026» right under a period field reading «01/01/2026 – 06/12/2026».
 *
 * `FormatService` now shows an unknown name as the numeric date in force; this keeps a template
 * from asking for one in the first place, naming the file and the line.
 */
describe('date presets in templates', () => {
  const SOURCE = join(__dirname, '..', '..');

  const walk = (dir: string, out: string[] = []): string[] => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full, out);
      else if ((full.endsWith('.html') || full.endsWith('.ts')) && !full.endsWith('.spec.ts')) out.push(full);
    }
    return out;
  };

  const uses = walk(SOURCE).flatMap((file) => {
    const source = readFileSync(file, 'utf8');
    return [...source.matchAll(/vxDate\s*:\s*(['"])([^'"]*)\1/g)].map((match) => ({
      at: `${relative(SOURCE, file)}:${source.slice(0, match.index).split('\n').length}`,
      preset: match[2],
    }));
  });

  it('reads the templates it is meant to judge', () => {
    // A walk that found nothing would pass every check below.
    expect(uses.length).toBeGreaterThan(100);
  });

  it('names only presets the format service knows', () => {
    const unknown = uses.filter((use) => !isDatePreset(use.preset)).map((use) => `${use.at} → '${use.preset}'`);
    expect({ unknown, known: DATE_PRESET_NAMES }).toEqual({ unknown: [], known: DATE_PRESET_NAMES });
  });
});
