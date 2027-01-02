import type { Repository } from 'typeorm';
import { IDENTITY_DOCUMENT_TYPES } from '../../markets';
import { IdentityDocumentType } from '../entities/identity-document-type.entity';
import {
  IdentityDocumentService,
  identityDocumentRowOf,
} from '../services/identity-document.service';
import type { PartyDocumentResolver } from './identity-document-catalogue.contract';

/**
 * The catalogue's resolver for a suite without a database: the real one, over the documents the
 * catalogue declares — the rows the boot seed writes. Every recognition, check digit and canonical
 * form is the resolver's own; only where the rows come from is fixed. Not a stub that agrees with
 * anything: a number no declared document accepts is refused here as it is in production.
 */
export function partyDocumentsAsDeclared(): PartyDocumentResolver {
  const rows = IDENTITY_DOCUMENT_TYPES.map((spec) =>
    Object.assign(new IdentityDocumentType(), identityDocumentRowOf(spec)),
  ).sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code));
  const declared = {
    find: async () => rows,
  } as unknown as Repository<IdentityDocumentType>;
  return new IdentityDocumentService(declared);
}
