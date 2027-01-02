import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The SEFAZ's schemas a document is validated against: the NF-e alone. */
export type NfeSchemaName = 'nfe_v4.00.xsd';

/**
 * A file of the official NF-e schemas, in the repository's unchanged copy of the Portal Nacional
 * da NF-e's publication: Pacote de Liberação 010i v1.03
 * (`docs/fiscal/br-brasil/02-xsd/PL_010i_v1.03/NFe`, F-53a).
 *
 * It is a path and not a text, because `nfe_v4.00.xsd` includes `leiauteNFe_v4.00.xsd`. That file
 * includes `tiposBasico_v4.00.xsd` and `DFeTiposBasicos_v1.00.xsd` and imports
 * `xmldsig-core-schema_v1.01.xsd`, each by its file name, so the engine reads them beside it
 * (`XsdEngine`, `{ path }`).
 *
 * Next to the bundle, webpack copies the folder to `nfe-xsd`. In the repository, the folder is
 * found by walking up from this file, so a runner started from any folder finds it.
 */
export function nfeSchemaPath(name: NfeSchemaName): string {
  const file = schemaDirectories()
    .map((dir) => join(dir, name))
    .find((candidate) => existsSync(candidate));
  if (!file)
    throw new Error(
      `NF-e schema "${name}" not found; looked in ${schemaDirectories().join(', ')}`,
    );
  return file;
}

function schemaDirectories(): string[] {
  const inDocs = (root: string) =>
    join(root, 'docs', 'fiscal', 'br-brasil', '02-xsd', 'PL_010i_v1.03', 'NFe');
  const ancestors: string[] = [];
  for (let dir = __dirname; ; dir = dirname(dir)) {
    ancestors.push(inDocs(dir));
    if (dirname(dir) === dir) break;
  }
  return [
    ...new Set([
      join(__dirname, 'nfe-xsd'),
      join(__dirname, '..', 'nfe-xsd'),
      inDocs(process.cwd()),
      ...ancestors,
    ]),
  ];
}
