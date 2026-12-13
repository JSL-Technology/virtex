import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../apps/backend/api/src/app/app.module';
import { SigningKeyRotationService } from '../../apps/backend/api/src/app/einvoicing/services/signing-key-rotation.service';

/**
 * Re-seals now, under the active key of the signing keyring, everything a retired key sealed (audit
 * 2026-12-13, A-06) — the nightly pass, run on demand when a compromised key cannot wait.
 *
 * Runs with the deployment's own configuration and through the same single-replica lock as the
 * nightly job: if a replica is running it already, this says so and changes nothing.
 * Exit code 1 when a row could not be opened: its key is missing from the ring.
 *
 * Guide: docs/operacion/rotacion-clave-certificados-firma.md.
 */
async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn', 'log'] });
  try {
    const outcome = await app.get(SigningKeyRotationService).rotateAll();
    if (outcome === undefined) {
      console.log('La rotación ya está corriendo en otra réplica: no se hizo nada.');
    } else if (outcome === null) {
      console.log('No hay ninguna clave de firma configurada: no hay nada que rotar.');
    } else {
      console.log(`Cifrados de nuevo: ${outcome.resealed}. Sin poder abrir: ${outcome.failed}.`);
      if (outcome.failed) process.exitCode = 1;
    }
  } finally {
    await app.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
