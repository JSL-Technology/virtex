import { Transform } from 'class-transformer';

/** The industry by its code whatever its case: the previous version of the client sends `RETAIL`. */
export const AsIndustry = (): PropertyDecorator =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value));
