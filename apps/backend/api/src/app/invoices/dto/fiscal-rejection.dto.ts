import { IsEnum, IsObject, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { TaxpayerKind } from '../../markets';

/**
 * What may be corrected when a document the authority rejected is sent again (audit 2026-12-12,
 * N-02): the buyer it names and the type it is issued as. The amounts are the sale's and are not
 * corrected here: a document whose amounts were wrong is annulled (`AnnulRejectedDto`) and issued
 * again as the sale it was.
 */
export class ReissueRejectedDto {
  /** Why it is reissued, in words: the record of what was corrected. */
  @IsString()
  @MinLength(3, { message: 'validation.constraints.min_length|{"min":3}' })
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  reason: string;

  @IsOptional()
  @IsString()
  @MaxLength(40, { message: 'validation.constraints.max_length|{"max":40}' })
  customerTaxId?: string | null;

  /**
   * Which document the corrected identifier is, by the identity-document catalogue's key (QA-04):
   * a passport is sent as a foreign identifier, an RNC as an RNC. Omitted, a buyer named by another
   * state's document keeps it, and any other is recognised among the documents the company's
   * country issues, by each one's pattern and check digit; a value two of them accept is refused
   * until this names one (L-8b).
   */
  @IsOptional()
  @IsString()
  @MaxLength(32, { message: 'validation.constraints.max_length|{"max":32}' })
  customerTaxIdType?: string | null;

  /** The country that issued it (`XX` for a passport), when it is not the company's. */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{2}$/, { message: 'validation.constraints.country_code' })
  customerTaxIdCountry?: string | null;

  /**
   * Whether the buyer is a company or a natural person, for a corrected document issued to both
   * kinds (L-8b2). Omitted, the kind the document already froze for its buyer answers; a document
   * issued to one kind answers by itself.
   */
  @IsOptional()
  @IsEnum(TaxpayerKind)
  customerTaxpayerKind?: TaxpayerKind | null;

  /**
   * The buyer's answers to what its market's authority asks of a buyer, corrected (L-8b3b): AFIP's
   * receiver VAT condition, which AFIP checks against its own register. The whole answer, judged as
   * a customer's is; where the document's type follows from it (factura A or B) the market decides
   * the type again, and a number drawn for the other type is not reused.
   */
  @IsOptional()
  @IsObject()
  customerFiscalProfile?: Record<string, string>;

  @IsOptional()
  @IsString()
  @MinLength(1, { message: 'validation.constraints.min_length|{"min":1}' })
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  customerName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  customerAddress?: string | null;

  /** The market's code for the type to issue it as, where the rejection was about the type. */
  @IsOptional()
  @IsString()
  @MaxLength(8, { message: 'validation.constraints.max_length|{"max":8}' })
  documentType?: string;
}

/** Annul a document the authority rejected: its entries reversed, its goods returned, its number given back if unspent. */
export class AnnulRejectedDto {
  @IsString()
  @MinLength(3, { message: 'validation.constraints.min_length|{"min":3}' })
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  reason: string;
}
