import { ApiProperty } from '@nestjs/swagger';
import { IsEmailAddress } from '../../common/validators/formats';

/**
 * Body for the Home Realm Discovery endpoint: the user types their work email, and the
 * server replies whether an enterprise SSO connection exists for that domain.
 */
export class SsoDiscoverDto {
  @ApiProperty({ example: 'jane@acme.com' })
  @IsEmailAddress()
  email: string;
}
