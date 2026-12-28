import { PartialType } from '@nestjs/mapped-types';
import { CreateProductionOrderDto } from './create-production-order.dto';

/**
 * What an order lets be edited, by the same rules as at creation: the status and the quantity
 * produced are still refused by name. Which fields the order's state still allows is the service's
 * call — the product, bill and quantity only while it is planned (see `ManufacturingService`).
 */
export class UpdateProductionOrderDto extends PartialType(CreateProductionOrderDto) {}
