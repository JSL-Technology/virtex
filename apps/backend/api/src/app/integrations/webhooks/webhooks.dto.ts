import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsIn, IsInt, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { CursorQueryDto } from '../../common/public-api/cursor-page';
import { INTEGRATION_EVENT_TYPES, IntegrationEventType } from '../../contracts/integration-events/integration-events.contract';
import { API_KEY_OVERLAP_HOURS } from '../api-keys/api-keys.dto';
import { WebhookDeliveryStatus } from './webhook-delivery.entity';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** The whole of it, on creation and on every edit: the form sends what it shows. */
export class SaveWebhookEndpointDto {
  @Transform(trimmed)
  @IsString({ message: 'validation.constraints.is_string' })
  @MinLength(3, { message: 'validation.constraints.min_length|{"min":3}' })
  @MaxLength(80, { message: 'validation.constraints.max_length|{"max":80}' })
  name: string;

  /** Checked by the service, which says what is wrong with it. */
  @Transform(trimmed)
  @IsString({ message: 'validation.constraints.is_string' })
  @MaxLength(512, { message: 'validation.constraints.max_length|{"max":512}' })
  url: string;

  @IsArray({ message: 'validation.constraints.is_array' })
  @ArrayMinSize(1, { message: 'validation.constraints.array_min_size|{"min":1}' })
  @ArrayMaxSize(INTEGRATION_EVENT_TYPES.length, { message: 'validation.constraints.array_max_size' })
  @ArrayUnique()
  @IsIn(INTEGRATION_EVENT_TYPES, { each: true, message: 'validation.constraints.is_in' })
  events: IntegrationEventType[];
}

export class RotateWebhookSecretDto {
  /** The same choices as a key's: how long messages go on carrying the old signature too. */
  @IsInt()
  @IsIn(API_KEY_OVERLAP_HOURS, { message: 'validation.constraints.is_in' })
  overlapHours: number;
}

export class ListWebhookDeliveriesQuery extends CursorQueryDto {
  @IsOptional()
  @IsIn(Object.values(WebhookDeliveryStatus), { message: 'validation.constraints.is_in' })
  status?: WebhookDeliveryStatus;
}
