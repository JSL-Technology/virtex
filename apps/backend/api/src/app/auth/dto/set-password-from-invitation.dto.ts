

import { IsNotEmpty, IsString } from 'class-validator';
import { IsNewPassword } from '../../common/validators/passwords.validator';
import { IsRecaptchaToken } from './recaptcha-token.decorator';

export class SetPasswordFromInvitationDto {
    @IsString()
    @IsNotEmpty()
    token: string;

    @IsNewPassword()
    password: string;

    /**
     * The bot check for this endpoint.
     *
     * It is public, unauthenticated, and it SETS AUTH COOKIES — the shape of endpoint that most
     * needs one. The client computed a token for it and threw it away: `recaptchaToken$(...)`
     * resolved, and the request was sent without it, so the control the page went to the trouble
     * of obtaining was never applied.
     */
    @IsRecaptchaToken()
    recaptchaToken: string;
}