import { SetMetadata, applyDecorators } from '@nestjs/common';
import { ApiConsumes } from '@nestjs/swagger';
import { MAX_FILES_PER_REQUEST, UPLOAD_PURPOSES, UploadPurpose } from './upload-policy';

export const UPLOAD_SPEC = 'uploads:spec';

/** What a route takes in its multipart body: which field carries the file, what for, and how many. */
export interface UploadSpec {
  readonly field: string;
  readonly purpose: UploadPurpose;
  /** 1 for `@ReceivesFile`: the handler gets `@UploadedFile()`. More, and it gets `@UploadedFiles()`. */
  readonly maxFiles: number;
}

/**
 * The route takes one file in `field`, for `purpose`; the handler reads it with `@UploadedFile()`
 * and the rest of the form with `@Body()`.
 *
 * Declaring it is what makes the body readable at all. A multipart body is read by
 * `UploadInterceptor` only for a route that says it takes one, only after every guard has let the
 * request through, and only within the purpose's limits (`UPLOAD_POLICIES`). Any other route
 * answers 415 to a multipart body without reading it.
 */
export function ReceivesFile(field: string, purpose: UploadPurpose): MethodDecorator {
  return declare({ field, purpose, maxFiles: 1 });
}

/** As `ReceivesFile`, for up to `maxFiles` files in the same field; read with `@UploadedFiles()`. */
export function ReceivesFiles(field: string, purpose: UploadPurpose, maxFiles: number): MethodDecorator {
  return declare({ field, purpose, maxFiles });
}

function declare(spec: UploadSpec): MethodDecorator {
  // A mistake here is a mistake in the code, so it stops the application from starting rather
  // than surfacing as a confusing refusal on the first upload.
  if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(spec.field)) {
    throw new Error(`Upload field name ${JSON.stringify(spec.field)} is not a plain identifier.`);
  }
  if (!(UPLOAD_PURPOSES as readonly string[]).includes(spec.purpose)) {
    throw new Error(`Unknown upload purpose ${JSON.stringify(spec.purpose)}.`);
  }
  if (!Number.isInteger(spec.maxFiles) || spec.maxFiles < 1 || spec.maxFiles > MAX_FILES_PER_REQUEST) {
    throw new Error(`An upload takes between 1 and ${MAX_FILES_PER_REQUEST} files, not ${spec.maxFiles}.`);
  }
  return applyDecorators(SetMetadata(UPLOAD_SPEC, Object.freeze({ ...spec })), ApiConsumes('multipart/form-data'));
}
