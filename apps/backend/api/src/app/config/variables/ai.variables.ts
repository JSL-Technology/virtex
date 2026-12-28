import * as Joi from 'joi';
import { flag, given, perhaps, whole } from '../variable';

/** The assistant and the forecasts. All of it is optional: without keys, every form works by hand. */
export const AI_VARIABLES = {
  AI_ENABLED: given('Offer what needs a language model.', flag(true)),
  ANTHROPIC_API_KEY: perhaps('The key of the Claude API. Unset: what needs it answers that it is not available.', Joi.string()),
  AI_MODEL_VISION: given('The Claude model that reads photographs and documents.', Joi.string().default('claude-opus-5-5')),
  AI_MODEL_NARRATIVE: given('The Claude model that writes explanations and messages.', Joi.string().default('claude-opus-5-5')),
  AI_MODEL_DEEP_ANALYSIS: given('The Claude model that writes the long analyses.', Joi.string().default('claude-fable-5-1')),
  AI_MODEL_COPILOT: given('The Claude model of the assistant. Unset: AI_MODEL_VISION.', Joi.string().default(Joi.ref('AI_MODEL_VISION'))),
  AI_MODEL_LIGHT: given('The Claude model of the short classifications. Unset: AI_MODEL_NARRATIVE.', Joi.string().default(Joi.ref('AI_MODEL_NARRATIVE'))),
  AI_DEFAULT_MONTHLY_BUDGET_USD: given('What a company may spend on AI a month when it has not said, in US dollars.', Joi.number().min(0).default(200)),
  AI_MAX_MONTHLY_BUDGET_USD: given('The most a company may set as its monthly AI budget, in dollars.', Joi.number().min(0).default(10_000)),
  AI_REQUEST_TIMEOUT_MS: given('How long one question to a model may take, in milliseconds.', whole(90_000, { min: 5_000, max: 600_000 })),
  VOYAGE_API_KEY: perhaps('The key of Voyage AI, to find repeated products by their photograph. Unset: they are found by code and name.', Joi.string()),
  VOYAGE_MULTIMODAL_MODEL: given('The Voyage model that indexes pictures and text together.', Joi.string().default('voyage-multimodal-3')),
  AI_OPEN_FOOD_FACTS_ENABLED: given(
    'Look an unknown barcode up in Open Food Facts, which is public and free. The barcode, and nothing else, leaves the server.',
    flag(false),
  ),
  AI_OPEN_FOOD_FACTS_URL: given('Where Open Food Facts answers.', Joi.string().uri().default('https://world.openfoodfacts.org')),
};
