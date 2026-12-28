import { IsString, MaxLength, MinLength } from 'class-validator';

/** Why a supervisor opens the drawer with no sale (V6). */
export class DrawerOpeningDto {
  @IsString()
  @MinLength(3, { message: 'pos.drawer.reason_required' })
  @MaxLength(200, { message: 'validation.constraints.max_length|{"max":200}' })
  reason: string;
}
