import { text } from 'node:stream/consumers';
import { fingerprint, fingerprintUnder, phoneFingerprint } from '../../apps/backend/api/src/app/common/security/personal-traces';
import { processEnvironment } from '../../apps/backend/api/src/app/config/environment';

/**
 * Dice con qué huella aparece en los registros un correo, un teléfono o una dirección IP, para seguir un
 * incidente. El valor se lee de la entrada, no de los argumentos: esos quedan en el historial de la
 * terminal y en la lista de procesos.
 *
 *     read -r QUIEN && printf %s "$QUIEN" | npm run -s ops:fingerprint
 *
 * Necesita el ENCRYPTION_SECRET del despliegue: sin él, nadie puede ir de una huella a una persona
 * probando valores. Mientras se cambia, dice también la huella con el anterior, que es la de lo que se
 * registró hasta entonces.
 */
async function main(): Promise<void> {
  const value = (await text(process.stdin)).trim();
  if (!value) {
    console.error('Escribe el valor en la entrada: un correo, un teléfono o una dirección IP.');
    process.exit(1);
  }
  console.log(`Correo o dirección IP: ${fingerprint(value)}`);
  const phone = phoneFingerprint(value);
  if (phone && !value.includes('@')) console.log(`Teléfono: ${phone}`);
  const previous = processEnvironment().get('ENCRYPTION_SECRET_PREVIOUS');
  if (previous) console.log(`Con el secreto anterior: ${fingerprintUnder(previous, value)}${phone ? ` (teléfono: ${fingerprintUnder(previous, value.replace(/\D/g, ''))})` : ''}`);
}

void main();
