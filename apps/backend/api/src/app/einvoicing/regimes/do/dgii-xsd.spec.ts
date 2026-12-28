import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DgiiSchemaName,
  ECF_TYPES,
  ecfSchemaName,
  loadDgiiSchema,
  locateDgiiSchema,
} from './dgii-xsd';

/** This file sits eight directories below the repository root. */
const REPOSITORY_ROOT = join(__dirname, '..', '..', '..', '..', '..', '..', '..', '..');
const REPOSITORY_SCHEMAS = join(
  REPOSITORY_ROOT,
  'docs',
  'fiscal',
  'do-republica-dominicana',
  '05-xsd',
);

const EVERY_SCHEMA: DgiiSchemaName[] = [
  ...ECF_TYPES.map(ecfSchemaName),
  'ACECF v.1.0.xsd',
  'ANECF v.1.0.xsd',
  'ARECF v1.0.xsd',
  'RFCE 32 v.1.0.xsd',
  'Semilla v.1.0.xsd',
];

describe('where the DGII schemas are read from', () => {
  const startedIn = process.cwd();
  const scratch: string[] = [];

  const scratchDirectory = (): string => {
    const directory = mkdtempSync(join(tmpdir(), 'vx-dgii-xsd-'));
    scratch.push(directory);
    return directory;
  };

  afterEach(() => {
    process.chdir(startedIn);
    for (const directory of scratch.splice(0)) rmSync(directory, { recursive: true, force: true });
  });

  it('is the repository this suite runs from', () => {
    expect(existsSync(join(REPOSITORY_ROOT, 'nx.json'))).toBe(true);
    expect(existsSync(REPOSITORY_SCHEMAS)).toBe(true);
  });

  // Nx starts the API suite in `apps/backend/api`; a lookup under the working directory found
  // nothing there and eight suites failed on main (2026-12-12) while passing from the root.
  it.each([
    ['the repository root', () => REPOSITORY_ROOT],
    ['the API project, where Nx starts it', () => join(REPOSITORY_ROOT, 'apps', 'backend', 'api')],
    ['a directory outside the repository', scratchDirectory],
  ])('finds every schema when the process was started in %s', (_where, directory) => {
    process.chdir(directory());

    for (const name of EVERY_SCHEMA) {
      expect(locateDgiiSchema(name)).toBe(join(REPOSITORY_SCHEMAS, name));
    }
  });

  it('never reads a schema planted in the working directory', () => {
    const elsewhere = scratchDirectory();
    const planted = join(elsewhere, 'docs', 'fiscal', 'do-republica-dominicana', '05-xsd');
    mkdirSync(planted, { recursive: true });
    writeFileSync(join(planted, 'ACECF v.1.0.xsd'), '<planted/>');
    process.chdir(elsewhere);

    expect(locateDgiiSchema('ACECF v.1.0.xsd')).toBe(join(REPOSITORY_SCHEMAS, 'ACECF v.1.0.xsd'));
    expect(loadDgiiSchema('ACECF v.1.0.xsd')).not.toContain('<planted/>');
    expect(loadDgiiSchema('ACECF v.1.0.xsd')).toContain('xs:schema');
  });

  it('reads the copy bundled next to main.js first', () => {
    const bundle = scratchDirectory();
    mkdirSync(join(bundle, 'dgii-xsd'));
    writeFileSync(join(bundle, 'dgii-xsd', 'ARECF v1.0.xsd'), '<bundled/>');

    expect(locateDgiiSchema('ARECF v1.0.xsd', bundle)).toBe(
      join(bundle, 'dgii-xsd', 'ARECF v1.0.xsd'),
    );
  });

  it('finds nothing where neither copy exists', () => {
    expect(locateDgiiSchema('Semilla v.1.0.xsd', scratchDirectory())).toBeUndefined();
  });
});
