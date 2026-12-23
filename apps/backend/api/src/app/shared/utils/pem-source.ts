import { readFileSync } from 'node:fs';

/** Whether a setting that names a PEM holds the PEM itself. */
export function isPem(value: string): boolean {
  return value.includes('-----BEGIN CERTIFICATE-----');
}

/**
 * The certificates a setting names (`DB_SSL_CA`, `SIGNING_TRUSTED_CA_BUNDLE_<CC>`): the path of their
 * PEM file, or the PEM itself, for where a container has no file to point at.
 */
export function pemOf(value: string, readFile: (path: string) => string = (path) => readFileSync(path, 'utf8')): string {
  return isPem(value) ? value : readFile(value);
}
