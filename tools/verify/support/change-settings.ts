import { replaceProcessEnvironment } from '../../../apps/backend/api/src/app/config/environment';

/**
 * Changes the settings of a process that is already running.
 *
 * The API reads its environment once, so writing in `process.env` after that changes nothing for
 * it. What is set before the first import of the application needs none of this.
 */
export function changeSettings(settings: Readonly<Record<string, string>>): void {
  Object.assign(process.env, settings);
  replaceProcessEnvironment(undefined);
}
