import { InspectedFile, UploadInspector } from '../upload-inspector';
import type { UploadPurpose } from '../upload-policy';
import { notScanning } from './scanners';

/**
 * The inspector as development runs it: every rule, no scanner. What a handler's test needs is the
 * file as inspection shapes it; scanning is tested where it is decided (`upload-inspector.spec.ts`,
 * `uploads.http.spec.ts`, `clamd-scanner.spec.ts`).
 */
const inspector = new UploadInspector(notScanning());

/**
 * A file as a handler receives it: these bytes, judged by the real `UploadInspector` for
 * `purpose`. A test never builds an `InspectedFile` by hand — it could only claim to be one — so a
 * service is tested with exactly what the upload path gives it, images already rewritten.
 */
export function inspectedFile<P extends UploadPurpose>(purpose: P, fileName: string, bytes: Buffer | string): Promise<InspectedFile<P>> {
  return inspector.inspect({ originalname: fileName, buffer: typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : bytes }, purpose);
}
