import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { IsNewPassword } from '../../common/validators/passwords.validator';

export class ResetPasswordDto {
    @IsString()
    @IsNotEmpty()
    token: string;

    @IsNewPassword()
    password: string;

    /**
     * The account's second factor, when it has one: a TOTP code or a backup code.
     *
     * Recovery is the one flow that can replace a credential with nothing but access to an
     * inbox. Without this, an attacker holding the mailbox defeats MFA for the purpose of taking
     * over the password — and NIST SP 800-63B §6.1.2.3 asks the verifier to reconfirm the binding
     * to the authenticator during recovery, not only at sign-in.
     *
     * Optional in the DTO and enforced in the service, because whether it is required depends on
     * the account and the DTO is validated before the account is known. A backup code is accepted
     * so that losing the phone does not mean losing the account.
     */
    @IsOptional()
    @IsString()
    @MaxLength(64)
    twoFactorCode?: string;
}