import { Environment, replaceProcessEnvironment } from '../environment';
import { environmentWith, type Variables } from './environment';

/**
 * `environmentWith` for the code that asks for the environment of the process (`processEnvironment`,
 * `isDevLikeEnvironment`, the external effects). Set before each test and undone after it; what it
 * returns changes it in the middle of one, on top of what was set for all of them.
 */
export function useEnvironment(variables: Variables = {}): (changes?: Variables) => Environment {
  const set = (changes: Variables = {}): Environment => {
    const environment = environmentWith({ ...variables, ...changes });
    replaceProcessEnvironment(environment);
    return environment;
  };
  beforeEach(() => void set());
  afterEach(() => replaceProcessEnvironment(undefined));
  return set;
}
