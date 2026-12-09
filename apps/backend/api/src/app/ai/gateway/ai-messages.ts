import type Anthropic from '@anthropic-ai/sdk';

/**
 * The vocabulary of a conversation with the model, as the rest of the AI module speaks it.
 *
 * The copilot and product vision imported the provider's SDK for these types, so the provider was
 * named in three places outside the gateway (`vendor-sdk-outside-adapter`, ARQ-18). They now name
 * these aliases, and the gateway — the one adapter that talks to the provider — is the only place
 * that knows what they are made of. A second provider changes this file and the gateway, nothing
 * else.
 */

/** One turn of a conversation: the user's, the model's, or a tool result. */
export type ConversationMessage = Anthropic.Beta.Messages.BetaMessageParam;

/** An image sent to the model alongside text. */
export type ImageInput = Anthropic.ImageBlockParam;
