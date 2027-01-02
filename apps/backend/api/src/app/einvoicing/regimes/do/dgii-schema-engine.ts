import { XsdEngine } from '../xsd-engine';
import { type DgiiSchemaName, loadDgiiSchema } from './dgii-xsd';

/**
 * The thread that keeps the DGII's schemas compiled (`XsdEngine`). Each is sent as its text, with
 * the documented corrections applied in memory (`loadDgiiSchema`): none includes another.
 */
export class DgiiSchemaEngine extends XsdEngine<DgiiSchemaName> {
  constructor(timeoutMs?: number, file?: string) {
    super((schema) => ({ text: loadDgiiSchema(schema) }), timeoutMs, file);
  }
}
