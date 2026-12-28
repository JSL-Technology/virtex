import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COMPACT } from './viewport.service';

/** One line between a phone's shell and a computer's: styles and behaviour change at the same pixel. */
describe('ViewportService', () => {
  it("is compact exactly where the styles' `down('md')` applies", () => {
    const styles = readFileSync(join(__dirname, '../../../assets/styles/design-system/_breakpoints.scss'), 'utf8');
    const md = Number(/'md':\s*(\d+)px/.exec(styles)?.[1]);
    expect(COMPACT).toBe(`(max-width: ${md - 0.02}px)`);
  });
});
