/**
 * A file as it arrived in a multipart upload (`readMultipartUpload`): what the sender called it,
 * what they said it was, and its bytes — before `UploadInspector` has judged it. Handlers never see
 * one: they receive the `InspectedFile` it became.
 *
 * Nothing here is a decision. `originalname` is for showing and storing as a label; `mimetype` is
 * the sender's claim. Only the bytes are evidence of what the file is.
 *
 * There is no path. Uploads used to be spooled to `os.tmpdir()` under a name partly taken from the
 * client, handed around as `file.path`, and read, copied and deleted by eight call sites, each of
 * which had to re-check that the path was really the interceptor's own. The bytes are now always in
 * memory, bounded by the purpose's limit, so no filesystem path ever travels from a request to
 * storage — nothing to validate, and nothing left behind on a crash.
 */
export interface FastifyFile {
  /** The form field it arrived in. */
  fieldname: string;
  /** The name the sender gave it: last path segment only, no control or bidi characters (`safeFileName`). */
  originalname: string;
  /** The type the sender declared. */
  mimetype: string;
  encoding: string;
  size: number;
  buffer: Buffer;
}
