import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length, Matches } from 'class-validator';

/** Open a desktop sign-in handoff. `codeChallenge` is the base64url SHA-256 of the PKCE verifier. */
export class DesktopAuthStartDto {
  @ApiProperty({ description: 'PKCE S256 code challenge (43 base64url chars)' })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/, { message: 'auth.desktop.invalid_challenge' })
  codeChallenge!: string;
}

/** Authorise a desktop handoff from the signed-in browser. */
export class DesktopAuthApproveDto {
  @ApiProperty({ description: 'The handoff id shown to the desktop' })
  @IsString()
  @Length(16, 128)
  handoffId!: string;
}

/** Redeem an approved handoff for a session. Requires the PKCE verifier the desktop holds. */
export class DesktopAuthExchangeDto {
  @ApiProperty()
  @IsString()
  @Length(16, 128)
  handoffId!: string;

  @ApiProperty({ description: 'The PKCE code verifier (43-128 base64url chars)' })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43,128}$/, { message: 'auth.desktop.invalid_verifier' })
  codeVerifier!: string;
}
