import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../apps/backend/api/src/app/app.module';
import { ResealingService } from '../../apps/backend/api/src/app/shared/security/resealing.service';

/**
 * Cifra de nuevo, con el secreto vigente, lo que cifró otro: la pasada de cada noche, a petición, para
 * un secreto que se filtró y no puede esperar.
 *
 * Usa la configuración del despliegue y el mismo cerrojo que la pasada nocturna: si otra réplica ya la
 * está haciendo, lo dice y no hace nada. Termina con código 1 mientras quede algo con el anterior.
 *
 * Guía: docs/operacion/rotacion-del-secreto-de-cifrado.md.
 */
async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn', 'log'] });
  try {
    const report = await app.get(ResealingService).resealAll();
    if (!report) {
      console.log('Ya se está haciendo en otra réplica: no se hizo nada.');
      return;
    }
    const { resealed, failed, notVisited } = report;
    console.log(`Cifrados de nuevo: ${resealed}. Sin poder cambiarse: ${failed}. Empresas sin visitar: ${notVisited}.`);
    if (failed || notVisited) {
      console.log('ENCRYPTION_SECRET_PREVIOUS todavía hace falta.');
      process.exitCode = 1;
    }
  } finally {
    await app.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
