import { ClassConstructor, Transform, TransformFnParams, plainToInstance } from 'class-transformer';

/**
 * A form field that carries JSON: parsed here, by the field that expects it.
 *
 * Multipart has no types: every field arrives as text. The upload interceptor used to parse ANY
 * field whose text began with `{` or `[`, so a description written as `[Borrador] contrato` became
 * an array if it happened to be valid JSON, and the field it was meant for refused it. Only a
 * field declared as JSON is parsed now; the transport delivers text.
 *
 * With `type`, the object becomes an instance of it, so `@ValidateNested()` validates it:
 * class-transformer applies `@Transform` AFTER `@Type`, so `@Type` alone would meet the text, not
 * the object, and nested validation would see a plain object it knows nothing about. A JSON request
 * body already delivers an object: one `@Type` already made an instance passes through untouched,
 * and a plain one is made an instance here, so the field validates the same way from either body.
 *
 * Text that is not JSON, or that names `__proto__` or `constructor`, is left as the text it was, so
 * the field's own `@IsObject()` refuses it with the ordinary validation message.
 */
export function JsonFormField(type?: () => ClassConstructor<object>): PropertyDecorator {
  return Transform(({ value, options }: TransformFnParams) => {
    const parsed = typeof value === 'string' ? parseJsonText(value) : value;
    if (parsed === NOT_JSON) return value;
    if (!type || parsed === null || typeof parsed !== 'object') return parsed;
    const target = type();
    return parsed instanceof target ? parsed : plainToInstance(target, parsed, options);
  });
}

const NOT_JSON = Symbol('not JSON');

/** `JSON.parse`, refusing the keys that make a parsed object dangerous to merge. */
function parseJsonText(text: string): unknown {
  try {
    return JSON.parse(text, (key, parsed: unknown) => {
      if (key === '__proto__' || key === 'constructor') throw new Error('forbidden key');
      return parsed;
    });
  } catch {
    return NOT_JSON;
  }
}
