import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

/** Rename one of the caller's passkeys. The label is the owner's, with a sane length bound. */
export class RenamePasskeyDto {
  @ApiProperty({ description: 'A human label for the passkey', maxLength: 100 })
  @IsString()
  @Length(1, 100, { message: 'validation.constraints.length|{"min":1,"max":100}' })
  name!: string;
}
