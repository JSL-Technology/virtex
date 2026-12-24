import { ValidationOptions, registerDecorator } from 'class-validator';
import { isCalendarDate } from './is-iso-date.validator';

const POSITION =
  /^((\d{4}-\d{2}-\d{2}) (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:[+-](?:0\d|1[0-5])(?::[0-5]\d){0,2})?)\|([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

/**
 * Where a list continues: the instant of the last item, as the database writes it, and its id.
 *
 * It comes back from the client, so it may hold anything. A day the calendar does not have, an hour
 * past 23 or an impossible offset has the right shape and only the database refuses it, as an error
 * of ours (500). They are refused here, as what they are: a position the server never gave.
 */
export function readListPosition(text: unknown): { at: string; id: string } | null {
  if (typeof text !== 'string') return null;
  const [, at, day, id] = POSITION.exec(text) ?? [];
  return at && isCalendarDate(day) ? { at, id } : null;
}

/** A position in a list, as the server gave it. */
export function IsListPosition(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isListPosition',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate: (value: unknown) => readListPosition(value) !== null,
        defaultMessage: () => 'common.invalid_cursor',
      },
    });
}
