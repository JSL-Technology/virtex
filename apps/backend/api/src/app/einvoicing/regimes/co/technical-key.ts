import { BadRequestError } from '../../../i18n/localized.exception';
import type { RangeSecretCheck } from '../range-secret';

/**
 * The DIAN's `ClaveTécnica`, which it shows with the numbering resolution (F-47). It publishes no
 * checksum or shape for it beyond being one token: what proves it is the CUFE the DIAN validates
 * with it. So a key with whitespace inside — two pasted, or a line — is refused, and the rest is the
 * DIAN's to judge.
 */
export const checkTechnicalKey: RangeSecretCheck = (secret) => {
  const key = secret.trim();
  if (!/^\S+$/.test(key))
    throw new BadRequestError('einvoicing.co.technical_key_malformed');
  return key;
};
