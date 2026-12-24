import { HttpModule } from '@nestjs/axios';
import { Global, Module } from '@nestjs/common';
import { OfficialSourceClient } from './official-source.client';

/** How the platform reads what authorities publish: official rates, registries and legal publications. */
@Global()
@Module({ imports: [HttpModule], providers: [OfficialSourceClient], exports: [OfficialSourceClient] })
export class OfficialSourcesModule {}
