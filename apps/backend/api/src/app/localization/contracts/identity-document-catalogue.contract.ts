import { IdentityDocumentType } from '../entities/identity-document-type.entity';

/**
 * The identity-document catalogue, as the parties that hold a document point at it.
 *
 * A customer's, supplier's or employee's identifier names its document by the catalogue's natural
 * key, `(country_code, code)`, and a foreign key to that key keeps a stored document one the
 * catalogue declares (L-8a). The entity is the relation's target: the parties declare the key with
 * TypeORM's `@ManyToOne`, so the schema the entities describe is the one the migrations build.
 *
 * The catalogue is global reference data, seeded by this module at boot and never written by
 * another: what a document accepts is read through `IdentityDocumentService` and the market
 * registry (`markets`), not by querying this table.
 */
export { IdentityDocumentType };
