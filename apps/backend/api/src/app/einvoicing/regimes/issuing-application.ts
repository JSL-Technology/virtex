import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * The application that issues a fiscal document, as the document names it: the SEFAZ's `verProc`,
 * «versão do aplicativo emissor de NF-e» (MOC 7.0, Anexo I, B27).
 *
 * The NF-e said `virtex-1.0` whatever build issued it, a version this product never had. The
 * version is what the release bakes into the image (`APP_VERSION`, `apps/backend/api/Dockerfile`,
 * `.github/workflows/release.yml`). A process built without one does not know what it is, and says
 * so: null, never a version made up for it.
 */
@Injectable()
export class IssuingApplication {
  constructor(private readonly config: ConfigService) {}

  /** The release this process was built from, or null when it was built without one. */
  version(): string | null {
    const version = this.config.get<string>('APP_VERSION')?.trim();
    return version ? version : null;
  }
}
