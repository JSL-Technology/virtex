import 'reflect-metadata';
import { Type, plainToInstance } from 'class-transformer';
import { IsObject, IsOptional, IsString, ValidateNested, ValidationError, validateSync } from 'class-validator';
import { JsonFormField } from './json-form-field.transformer';

class Address {
  @IsString()
  street!: string;
}

/** A multipart form beside a file: text fields, two of them declared as JSON. */
class Form {
  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @JsonFormField()
  @IsObject()
  mapping?: Record<string, unknown>;

  @IsOptional()
  @JsonFormField(() => Address)
  @IsObject()
  @ValidateNested()
  address?: Address;
}

/** What the validation pipe does with a body: the DTO, then its validation errors. */
function read(body: Record<string, unknown>): { form: Form; errors: string[] } {
  const form = plainToInstance(Form, body);
  const flatten = (errors: ValidationError[], prefix = ''): string[] =>
    errors.flatMap((error) => [
      ...Object.keys(error.constraints ?? {}).map((constraint) => `${prefix}${error.property}:${constraint}`),
      ...flatten(error.children ?? [], `${prefix}${error.property}.`),
    ]);
  return { form, errors: flatten(validateSync(form, { whitelist: true, forbidNonWhitelisted: true })) };
}

describe('JsonFormField', () => {
  it('parses the field declared as JSON', () => {
    const { form, errors } = read({ mapping: '{"Fecha":"date","Notas":null}' });
    expect(form.mapping).toEqual({ Fecha: 'date', Notas: null });
    expect(errors).toEqual([]);
  });

  it('leaves every other field the text it was, even text that happens to be JSON', () => {
    for (const description of ['[Borrador] contrato', '["Borrador"]', '{"a":1}', '42', 'true']) {
      const { form, errors } = read({ description });
      expect(form.description).toBe(description);
      expect(errors).toEqual([]);
    }
  });

  it('leaves text that is not JSON as text, for the field’s own validation to refuse', () => {
    const { form, errors } = read({ mapping: '[Borrador] contrato' });
    expect(form.mapping).toBe('[Borrador] contrato');
    expect(errors).toEqual(['mapping:isObject']);
  });

  it('parses JSON that is not an object, and the field’s own validation refuses it', () => {
    expect(read({ mapping: '[1,2]' }).errors).toEqual(['mapping:isObject']);
    expect(read({ mapping: '42' }).errors).toEqual(['mapping:isObject']);
    expect(read({ address: '"Calle 1"' }).errors).toContain('address:isObject');
  });

  it('refuses `__proto__` and `constructor` at any depth: the text stays text, and nothing is polluted', () => {
    for (const text of ['{"__proto__":{"polluted":true}}', '{"a":{"constructor":{"prototype":{"polluted":true}}}}', '{"constructor":1}', '[{"__proto__":{}}]']) {
      const { form, errors } = read({ mapping: text });
      expect(form.mapping).toBe(text);
      expect(errors).toEqual(['mapping:isObject']);
    }
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('makes a declared type an instance, so nested validation reads what is inside', () => {
    const wrong = read({ address: '{"street":5}' });
    expect(wrong.form.address).toBeInstanceOf(Address);
    expect(wrong.errors).toEqual(['address.street:isString']);

    const right = read({ address: '{"street":"Calle 1"}' });
    expect(right.form.address).toBeInstanceOf(Address);
    expect(right.errors).toEqual([]);
  });

  it('takes the same field from a JSON body: an object passes through, made an instance of its type', () => {
    expect(read({ mapping: { Fecha: 'date' } }).form.mapping).toEqual({ Fecha: 'date' });

    const { form, errors } = read({ address: { street: 5 } });
    expect(form.address).toBeInstanceOf(Address);
    expect(errors).toEqual(['address.street:isString']);
  });

  it('works beside `@Type`, as the journal import declares its mapping, from either body', () => {
    class TypedForm {
      @JsonFormField(() => Address)
      @IsObject()
      @ValidateNested()
      @Type(() => Address)
      address!: Address;
    }
    for (const address of ['{"street":5}', { street: 5 }]) {
      const form = plainToInstance(TypedForm, { address });
      expect(form.address).toBeInstanceOf(Address);
      expect(validateSync(form).flatMap((error) => error.children ?? []).map((child) => child.property)).toEqual(['street']);
    }
  });
});
