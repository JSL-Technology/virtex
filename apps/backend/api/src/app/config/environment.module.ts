import { Global, Logger, Module } from '@nestjs/common';
import { Environment, processEnvironment } from './environment';

/** Hands the environment of the process to whoever asks for it, and does not let it start with a wrong one. */
@Global()
@Module({
  providers: [{ provide: Environment, useFactory: () => processEnvironment().assertComplete() }],
  exports: [Environment],
})
export class EnvironmentModule {
  constructor(environment: Environment) {
    for (const warning of environment.unread()) new Logger(EnvironmentModule.name).warn(warning);
  }
}
