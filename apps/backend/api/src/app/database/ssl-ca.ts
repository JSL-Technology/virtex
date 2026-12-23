import { readFileSync } from 'node:fs';

/**
 * The certificate authority `DB_SSL_CA` names: the path of its PEM file, or the PEM itself, for where
 * a container has no file to point at.
 */
export function sslCa(value: string): string {
  return value.includes('-----BEGIN CERTIFICATE-----') ? value : readFileSync(value, 'utf8');
}
