import { Transform } from 'class-transformer';

/** A query parameter that states several values: `ids=a,b` as well as `ids=a&ids=b`. */
export const CommaSeparated = (): PropertyDecorator =>
  Transform(({ value }) =>
    value === undefined || value === null
      ? value
      : (Array.isArray(value) ? value : [value])
          .flatMap((part) => String(part).split(','))
          .map((part) => part.trim())
          .filter(Boolean),
  );
