import { applyDecorators } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { PublicApiRoute } from '../../security/decorators/public-api.decorator';
import { Idempotent } from '../../shared/idempotency/idempotent.decorator';

/** The name the contract gives to the API key's security scheme. */
export const API_KEY_SCHEME = 'apiKey';

/** A controller of the public API: reached with an API key only, and part of the published contract. */
export const PublicApi = (tag: string) => applyDecorators(PublicApiRoute(), ApiTags(tag), ApiBearerAuth(API_KEY_SCHEME));

/** `@Idempotent()`, said in the contract too. */
export const PublicIdempotent = () =>
  applyDecorators(
    Idempotent(),
    ApiHeader({
      name: 'Idempotency-Key',
      required: true,
      description:
        'A value of your own that identifies this operation (a UUID, for example). Repeat the request with the same value and the same body after a failure or a timeout: it is carried out once, and the answer is the first one.',
      schema: { type: 'string', maxLength: 255 },
    }),
  );
