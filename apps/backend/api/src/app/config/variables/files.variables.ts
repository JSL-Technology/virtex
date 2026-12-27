import * as Joi from 'joi';
import { MALWARE_SCANNER_ENGINES } from '../../common/uploads/scanning/malware-scanner';
import { byEnvironment, given, oneOf, perhaps, whole } from '../variable';

/** Mandatory when the files live in S3, whatever the environment. */
const neededForS3 = () => Joi.when('STORAGE_DRIVER', { is: 's3', then: Joi.string().required(), otherwise: Joi.string() }) as Joi.AnySchema<string>;

/** Where the files people send are kept, and who checks them first. */
export const FILE_VARIABLES = {
  // `local` used to be the default everywhere, production included (PLT-STO-01).
  STORAGE_DRIVER: given(
    'Where the files people send are kept: `s3`, or `local` on the disk of this process, which only development and ' +
      'test may use: another replica could not read them and a redeploy would delete them.',
    byEnvironment(
      oneOf('local', 's3').default('local'),
      oneOf('local', 's3')
        .invalid('local')
        .default('s3')
        .messages({
          'any.invalid':
            'STORAGE_DRIVER must be "s3" outside development and test (got "{{#value}}"). The local driver keeps ' +
            "uploaded files on one container's disk: another replica cannot read them and a redeploy deletes them.",
        }),
    ),
  ),
  STORAGE_LOCAL_DIR: given('The folder of the `local` driver. Nothing serves it.', Joi.string().default('tmp/storage')),
  STORAGE_LINK_TTL_SECONDS: given(
    'How long the link to a stored file works at least, in seconds, and twice as long at most: the same file keeps the ' +
      'same link for a while, so that the browser can keep its copy.',
    whole(21_600, { min: 300, max: 43_200 }),
  ),
  AWS_S3_BUCKET_NAME: perhaps('The private bucket the files are kept in. Required with `s3`.', neededForS3(), 'virtex-files'),
  AWS_REGION: perhaps('The region of the bucket. Required with `s3`.', neededForS3(), 'us-east-1'),
  AWS_ACCESS_KEY_ID: perhaps('A fixed key of AWS, with its secret or not at all. On AWS leave both unset: the role of the task gives the access.', Joi.string()),
  AWS_SECRET_ACCESS_KEY: perhaps(
    'The secret of AWS_ACCESS_KEY_ID.',
    Joi.when('AWS_ACCESS_KEY_ID', {
      is: Joi.exist(),
      then: Joi.string().required(),
      otherwise: Joi.string()
        .forbidden()
        .messages({ 'any.unknown': 'AWS_SECRET_ACCESS_KEY is set without AWS_ACCESS_KEY_ID: set both, or neither to use the role of the task.' }),
    }) as Joi.AnySchema<string>,
  ),
  MALWARE_SCANNER: given(
    'Who checks every file before it is kept: `clamav`, or `none`, which only development and test may use. A file it ' +
      'recognises is refused, and one it gives no verdict on is not kept.',
    byEnvironment(
      oneOf(...MALWARE_SCANNER_ENGINES).default('none'),
      oneOf(...MALWARE_SCANNER_ENGINES)
        .invalid('none')
        .default('clamav')
        .messages({
          'any.invalid':
            'MALWARE_SCANNER must be "clamav" outside development and test (got "{{#value}}"): every file people ' +
            'send is scanned before it is kept, and a file nobody judged is not a clean file.',
        }),
    ),
  ),
  CLAMD_SOCKET: perhaps('The Unix socket of clamd. It wins over CLAMD_HOST.', Joi.string(), '/run/clamav/clamd.ctl'),
  CLAMD_HOST: perhaps(
    'Where clamd answers. Required with `clamav` unless the socket is set.',
    Joi.string()
      .hostname()
      .when('MALWARE_SCANNER', {
        is: 'clamav',
        then: Joi.when('CLAMD_SOCKET', { is: Joi.exist(), then: Joi.optional(), otherwise: Joi.required() }),
        otherwise: Joi.optional(),
      })
      .messages({ 'any.required': 'CLAMD_HOST is required with MALWARE_SCANNER=clamav (or CLAMD_SOCKET): it is where clamd answers.' }),
    'clamd.internal',
  ),
  CLAMD_PORT: given('The port clamd answers on.', Joi.number().port().default(3310)),
  CLAMD_TIMEOUT_MS: given('How long one file may take to be checked, in milliseconds. Beyond it the file is refused.', whole(30_000, { min: 1_000, max: 300_000 })),
};
