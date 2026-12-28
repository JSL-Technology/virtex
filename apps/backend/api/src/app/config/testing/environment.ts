import { Environment } from '../environment';
import type { NumberFamilyName, TextFamilyName, VariableName } from '../variables';

/** Variables as a process is given them: always text, and only names that exist. */
export type Variables = Readonly<Partial<Record<VariableName | TextFamilyName | NumberFamilyName, string>>>;

/**
 * An environment for a test: a test process with what the test sets.
 *
 * It goes through the same declarations as the real one, so a test cannot run with a value no
 * process could have, nor with a variable that does not exist.
 */
export const environmentWith = (variables: Variables = {}): Environment => new Environment({ NODE_ENV: 'test', ...variables });
