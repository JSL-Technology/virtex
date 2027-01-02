import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The SII's schemas a document is validated against: a DTE alone, and the envío that carries DTE. */
export type SiiSchemaName = 'DTE_v10.xsd' | 'EnvioDTE_v10.xsd';

/**
 * The file of one of the SII's official schemas, in the copy the repository keeps of the SII's
 * publication (`docs/fiscal/cl-chile/02-xsd/schema_dte_extraido`), unchanged.
 *
 * A path and not a text: `EnvioDTE_v10.xsd` includes `DTE_v10.xsd`, which includes
 * `SiiTypes_v10.xsd` and imports `xmldsignature_v10.xsd`, each by its file name, so the engine
 * reads them beside it (`XsdEngine`, `{ path }`). Beside the bundle, webpack copies the folder to
 * `sii-xsd`; in the repository, it is found from this file's own location, walking up, so that a
 * runner started from any folder finds it.
 */
export function siiSchemaPath(name: SiiSchemaName): string {
  const file = schemaDirectories()
    .map((dir) => join(dir, name))
    .find((candidate) => existsSync(candidate));
  if (!file)
    throw new Error(
      `SII schema "${name}" not found; looked in ${schemaDirectories().join(', ')}`,
    );
  return file;
}

function schemaDirectories(): string[] {
  const inDocs = (root: string) =>
    join(root, 'docs', 'fiscal', 'cl-chile', '02-xsd', 'schema_dte_extraido');
  const ancestors: string[] = [];
  for (let dir = __dirname; ; dir = dirname(dir)) {
    ancestors.push(inDocs(dir));
    if (dirname(dir) === dir) break;
  }
  return [
    ...new Set([
      join(__dirname, 'sii-xsd'),
      join(__dirname, '..', 'sii-xsd'),
      inDocs(process.cwd()),
      ...ancestors,
    ]),
  ];
}
