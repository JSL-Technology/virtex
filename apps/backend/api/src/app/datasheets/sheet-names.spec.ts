import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatasheetImportService } from './services/datasheet-import.service';
import { VARIABLE_REGISTRY } from './services/variable-registry';

/**
 * Everything a sheet offers has a name a person reads, in the three languages.
 *
 * The figures were described in the code, in two of them, and the datasets not at all: the panel read
 * `mod.nameEn` of an answer that has no such field.
 */
const catalogue = JSON.parse(
  readFileSync(join(__dirname, '../../../../../../libs/shared/locales/src/base/datasheets.json'), 'utf8'),
) as Record<string, Record<string, string>>;
const unnamed = (keys: string[]) => keys.filter((key) => !['es', 'en', 'pt'].every((language) => catalogue[key]?.[language]));

describe('what a sheet offers', () => {
  it('every figure and its module', () => {
    expect(unnamed(VARIABLE_REGISTRY.flatMap(({ nameEn, module }) => [`datasheets.variable.${nameEn.toLowerCase()}`, `datasheets.variable_module.${module.toLowerCase()}`]))).toEqual([]);
  });

  it('every dataset and its columns', () => {
    const nothing = undefined as never;
    const datasets = new DatasheetImportService(nothing, nothing, nothing, nothing).getAvailableModules({ permissions: ['*'] } as never);
    expect(datasets.length).toBeGreaterThan(0);
    expect(unnamed(datasets.flatMap(({ id, set, columns }) => [`datasheets.dataset.${id}.${set}`, ...columns.map((column) => `datasheets.column.${column}`)]))).toEqual([]);
  });

  it('no two figures answer to the same name', () => {
    const names = VARIABLE_REGISTRY.flatMap(({ nameEn, nameEs }) => [...new Set([nameEn, nameEs])]);
    expect(new Set(names).size).toBe(names.length);
  });
});
