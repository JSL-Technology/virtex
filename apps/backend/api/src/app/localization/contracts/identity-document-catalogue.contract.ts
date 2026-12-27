import { IdentityDocumentType } from '../entities/identity-document-type.entity';
import type { PartyDocumentInput, ResolvedPartyDocument } from '../services/identity-document.service';

/**
 * The identity-document catalogue, as the parties that hold a document point at it.
 *
 * A customer's, supplier's or employee's identifier names its document by the catalogue's natural
 * key, `(country_code, code)`, and a foreign key to that key keeps a stored document one the
 * catalogue declares (L-8a). The entity is the relation's target: the parties declare the key with
 * TypeORM's `@ManyToOne`, so the schema the entities describe is the one the migrations build.
 *
 * The catalogue is global reference data, seeded by this module at boot and never written by
 * another: what a document accepts is read through `PartyDocumentResolver` and the market registry
 * (`markets`), not by querying this table.
 */
export { IdentityDocumentType };
export type { PartyDocumentInput, ResolvedPartyDocument };

/**
 * Which document a party's identifier is, by the catalogue: the one way a module turns what was
 * typed into the number, the document and the country it stores (L-8a, L-8b).
 *
 * A number and its document, or neither. A value two documents accept is `type_ambiguous`, never
 * the first in the catalogue's order; a value none accepts is refused by the document expected.
 */
export abstract class PartyDocumentResolver {
  abstract resolveParty(input: PartyDocumentInput): Promise<ResolvedPartyDocument>;
}
