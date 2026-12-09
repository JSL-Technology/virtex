import { Module } from '@nestjs/common';
import { UploadInspector } from './upload-inspector';

/**
 * The upload inspector, for the modules that judge a file themselves.
 *
 * Imported by `TenancyModule`, which registers `UploadInterceptor` beside the connection
 * interceptor it must precede (global interceptors run in registration order, and only one
 * providers array makes that order certain), and by the modules that receive files other than
 * through a multipart route: inbound mail, and the supplier-bill reader of mailed documents.
 */
@Module({
  providers: [UploadInspector],
  exports: [UploadInspector],
})
export class UploadsModule {}
