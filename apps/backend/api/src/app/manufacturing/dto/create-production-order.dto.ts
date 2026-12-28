import {
  IsEmpty,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import { IsIsoDate } from '../../common/validators/formats';
import { IsQuantity } from '../../common/validators/quantity';

/**
 * A production order the caller may create.
 *
 * The controller used to take `@Body() : any` and the service saved it verbatim, so a client could
 * set `organizationId` to any value or omit fields the column requires. The tenant is now stamped
 * by the service from the authenticated principal and never read from the body, and every field is
 * validated here.
 *
 * ## The status and the quantity produced are not fields
 *
 * They were, and an order could be PATCHed to `COMPLETED` with three units produced while no
 * component left the warehouse and the finished good never entered it (audit 2026-11-07, INV-20 and
 * INV-OP-1). They are the result of the order's transitions — release, report output, complete,
 * cancel — which move the stock and book it; a body that tries to set them is refused by name, so
 * the client learns which route does it instead of being told the property «should not exist».
 */
export class CreateProductionOrderDto {
  @IsString()
  @IsNotEmpty()
  orderNumber: string;

  @IsUUID()
  @IsNotEmpty()
  productId: string;

  @IsUUID()
  @IsOptional()
  billOfMaterialId?: string;

  @IsQuantity()
  quantityPlanned: number;

  @IsIsoDate()
  @IsOptional()
  startDate?: string;

  @IsIsoDate()
  @IsOptional()
  endDate?: string;

  /** Refused: the status moves through `release`, `output`, `complete` and `cancel`. */
  @IsEmpty({ message: 'manufacturing.order_status_through_transitions' })
  status?: never;

  /** Refused: output is reported, which issues the components and receives the finished good. */
  @IsEmpty({ message: 'manufacturing.order_output_through_reports' })
  quantityProduced?: never;
}
