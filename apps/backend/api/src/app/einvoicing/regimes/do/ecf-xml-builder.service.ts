import { Injectable } from '@nestjs/common';
import { EcfBuilder, declaresIncomeType, isConsumoSummary } from '@virtex/shared/ecf';
import { schemaLayout } from './dgii-xsd';

export {
  EcfBuildError,
  RFCE_THRESHOLD_DOP,
  isInItbisBase,
  type EcfBuildContext,
  type EcfComprador,
  type EcfDeclaredAmounts,
  type EcfEmisor,
  type EcfFormaPago,
  type EcfImpuestoAdicional,
  type EcfItemInput,
  type EcfItemReferencia,
  type EcfModifica,
} from '@virtex/shared/ecf';

/**
 * The server's e-CF builder: the one in `@virtex/shared/ecf`, which a till without a connection also
 * uses, taking the order of the elements from the DGII's XSDs on disk.
 */
@Injectable()
export class EcfXmlBuilderService extends EcfBuilder {
  constructor() {
    super(schemaLayout);
  }

  /** Whether a document of this type states its `TipoIngresos`: whether its schema has the element. */
  static declaresIncomeType(tipoECF: string): boolean {
    return declaresIncomeType(tipoECF, schemaLayout);
  }

  /** True when an E32 of this total is declared through the summary service rather than reception. */
  static isConsumoSummary(tipoECF: string, montoTotalDop: number): boolean {
    return isConsumoSummary(tipoECF, montoTotalDop);
  }
}
