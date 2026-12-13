import { Module } from '@nestjs/common';
import { MalwareScanningModule } from './scanning/malware-scanning.module';
import { UploadInspector } from './upload-inspector';

/**
 * The upload inspector, for the modules that judge a file themselves.
 *
 * Imported by `TenancyModule`, which registers `UploadInterceptor` beside the connection
 * interceptor it must precede (global interceptors run in registration order, and only one
 * providers array makes that order certain), and by the modules that receive files other than
 * through a multipart route: inbound mail, and the supplier-bill reader of mailed documents.
 *
 * The inspector hands every file its purpose accepts to the process's malware scanner
 * (`MalwareScanningModule`) before anything keeps it: outside development no module can hold an
 * `InspectedFile` that ClamAV did not judge.
 */
@Module({
  imports: [MalwareScanningModule],
  providers: [UploadInspector],
  exports: [UploadInspector],
})
export class UploadsModule {}
