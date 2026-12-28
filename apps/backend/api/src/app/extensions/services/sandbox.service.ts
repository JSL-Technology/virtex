import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import { PLUGIN_POLICY } from '../config/plugin-policy.config';
import { SigningKeyProvider } from './signing-key.provider';
import { requestPublicAddress } from '../../common/net/public-request';

/** The `isolated-vm` module, typed by its own declarations. */
type IsolatedVm = typeof import('isolated-vm');
type Isolate = InstanceType<IsolatedVm['Isolate']>;
// `Context` has a private constructor, so its instance type is read off the prototype.
type IsolateContext = IsolatedVm['Context']['prototype'];

/** The message of whatever was thrown, which in an isolate is not always an `Error`. */
const messageOf = (thrown: unknown): string => (thrown instanceof Error ? thrown.message : String(thrown));

/** A plugin's log is bounded: so many lines, each so long. Beyond that it is a flood, not a trail. */
const MAX_LOG_LINES = 100;
const MAX_LOG_LINE_LENGTH = 2_000;
/** What an extension may bring in with one request. */
const LARGEST_ANSWER_BYTES = 2 * 1024 * 1024;

/**
 * Record one line of a plugin's log, as it is written.
 *
 * The one appender both runners use. JavaScript plugins logged through an asynchronous syscall
 * nobody awaited: a line written just before the plugin returned was still in flight when `run`
 * handed back the log and disposed of the isolate, so the END of a plugin's log — usually the line
 * that says what it did — was kept or lost depending on load. The Wasm runner logged synchronously
 * but without any limit. Both call this synchronously now, so the log is complete, in order, and
 * bounded the same way.
 */
function appendLog(logs: string[], value: unknown): void {
  if (logs.length >= MAX_LOG_LINES) return;
  const line = String(value);
  logs.push(line.length > MAX_LOG_LINE_LENGTH ? `${line.slice(0, MAX_LOG_LINE_LENGTH)}…` : line);
}

export interface SandboxResult {
  success: boolean;
  logs: string[];
  error?: string;
  executionTimeMs?: number;
  forensicData?: {
    code: string;
    stack?: string;
    memoryUsage?: number;
  };
  metrics?: {
    memoryBytes: number;
    egressCount: number;
  };
}

/** What a syscall answers the isolate: serialised to JSON on its way back across the boundary. */
interface SyscallResult {
  ok: boolean;
  /** The fetched body: the only syscall that returns data is `fetch`, and it returns text. */
  result?: string;
  error?: string;
}

interface SyscallEnvelope {
  op: string;
  /** Untrusted until the syscall's own handler has validated it. */
  payload: unknown;
}

/**
 * Runs untrusted extension code inside a hardened V8 isolate.
 *
 * Ported from the standalone `plugin-host` service. The `isolated-vm` native addon is loaded
 * lazily so the API still boots on a host that cannot compile it — execution then fails with a
 * clear error instead of the whole process refusing to start.
 *
 * Defences layered here, in order of the guarantees they give:
 *  - a real V8 isolate with a hard memory limit and an execution timeout (not a `vm` context,
 *    which shares the host heap and can be escaped);
 *  - a signature check before any code runs, so only artefacts the admission pipeline signed
 *    execute at all;
 *  - a narrow syscall bridge — the isolate has no ambient `require`, `fetch`, or globals; it can
 *    only `log` and, if the tenant granted `egress:http`, `fetch` a host on the egress allowlist;
 *  - SSRF protection on that fetch, in three parts: https only, an EXACT host match against the
 *    allow-list (a suffix match opened every subdomain, including ones somebody else controls),
 *    and `requestPublicAddress`, which every request to an address somebody else chose goes
 *    through: it looks the name up as it connects and refuses what leads inside.
 */
@Injectable()
export class SandboxService {
  private readonly MEMORY_LIMIT_MB = PLUGIN_POLICY.limits.memoryMb;
  private readonly DEFAULT_TIMEOUT_MS = PLUGIN_POLICY.limits.timeoutMs;
  private readonly logger = new Logger(SandboxService.name);

  /**
   * The native addon, once loaded. It is optional at build and boot time — a host without it runs
   * everything but extensions — so it is loaded on first use with `import()`, never at the top of
   * the module, where a missing addon would stop the whole API from starting.
   *
   * Typed with the addon's own declarations. It was `any`, loaded with `require`, which meant every
   * call into the isolate — the memory limit, the timeout, the copies across the boundary — was
   * unchecked by the compiler in the one place where a mistake runs untrusted code.
   */
  private ivm: IsolatedVm | null = null;

  constructor(private readonly signingKeys: SigningKeyProvider) {}

  /** `{ url: string }`, or null: a syscall payload is untrusted until it has the shape it claims. */
  private static urlOf(payload: unknown): string | null {
    if (typeof payload !== 'object' || payload === null) return null;
    const url = (payload as { url?: unknown }).url;
    return typeof url === 'string' && url.length > 0 ? url : null;
  }

  private async loadIvm(): Promise<IsolatedVm> {
    if (this.ivm) return this.ivm;
    try {
      // A CommonJS addon (`export =`): `import()` hands it back as the namespace's `default`.
      const loaded: { default?: IsolatedVm } & Partial<IsolatedVm> = await import('isolated-vm');
      this.ivm = loaded.default ?? (loaded as IsolatedVm);
      return this.ivm;
    } catch (err: unknown) {
      this.logger.error(
        `isolated-vm is not available (${(err as Error)?.message}). Extension execution is disabled on this host.`,
      );
      throw new Error(
        'Extension sandbox unavailable: the isolated-vm native addon failed to load.',
      );
    }
  }

  /**
   * Execute a WebAssembly module inside the isolate. Extensions compiled to WASM run under the same
   * memory limit and timeout as JS, with a minimal `env` (log/abort) and nothing else — no
   * filesystem, no network, no host functions.
   */
  async runWasm(wasmBuffer: Buffer, timeout = this.DEFAULT_TIMEOUT_MS): Promise<SandboxResult> {
    const start = Date.now();
    let ivm: IsolatedVm;
    try {
      ivm = await this.loadIvm();
    } catch (err: unknown) {
      return { success: false, logs: [], error: messageOf(err), executionTimeMs: 0 };
    }

    let isolate: Isolate | null = null;
    let context: IsolateContext | null = null;
    const logs: string[] = [];

    try {
      isolate = new ivm.Isolate({ memoryLimit: this.MEMORY_LIMIT_MB });
      context = isolate.createContextSync();
      const jail = context.global;
      jail.setSync('global', jail.derefInto());

      const logRef = new ivm.Reference((val: unknown) => appendLog(logs, val));
      jail.setSync('__logRaw', logRef);

      const wasmUint8 = new Uint8Array(wasmBuffer);
      const wasmCopy = new ivm.ExternalCopy(
        wasmUint8.buffer.slice(wasmUint8.byteOffset, wasmUint8.byteOffset + wasmUint8.byteLength),
      );

      await context.evalClosure(
        `
        const logRef = __logRaw;
        const log = (val) => logRef.applySync(undefined, [val]);
        const wasm = $0;
        const module = new WebAssembly.Module(wasm);
        const instance = new WebAssembly.Instance(module, {
          env: {
            log: (val) => { log(val); },
            abort: () => { throw new Error('Wasm aborted'); }
          }
        });
        if (instance.exports.main) {
          const res = instance.exports.main();
          log('Wasm result: ' + res);
          return res;
        }
        throw new Error('No main function');
        `,
        [wasmCopy.copyInto()],
        { timeout, promise: true },
      );

      return { success: true, logs, executionTimeMs: Date.now() - start };
    } catch (err: unknown) {
      return {
        success: false,
        logs,
        error: `Hardened Wasm Error: ${messageOf(err)}`,
        executionTimeMs: Date.now() - start,
      };
    } finally {
      if (context) context.release();
      if (isolate && !isolate.isDisposed) isolate.dispose();
    }
  }

  async run(
    code: string,
    signature?: string,
    timeout = this.DEFAULT_TIMEOUT_MS,
    capabilities: string[] = [],
  ): Promise<SandboxResult> {
    const start = Date.now();
    if (!this.verifyCodeSignature(code, signature)) {
      return {
        success: false,
        logs: [],
        error: 'Security Error: Invalid or missing digital signature.',
        executionTimeMs: 0,
      };
    }

    let ivm: IsolatedVm;
    try {
      ivm = await this.loadIvm();
    } catch (err: unknown) {
      return { success: false, logs: [], error: messageOf(err), executionTimeMs: 0 };
    }

    let isolate: Isolate | null = null;
    let context: IsolateContext | null = null;
    const logs: string[] = [];
    let egressCount = 0;

    try {
      isolate = new ivm.Isolate({ memoryLimit: this.MEMORY_LIMIT_MB, inspector: false });
      context = isolate.createContextSync();
      const jail = context.global;
      jail.setSync('global', jail.derefInto());

      const syscallRef = new ivm.Reference(async (op: string, payloadJson: string) => {
        try {
          if (op === 'fetch') egressCount++;
          const res = await this.handleSyscall({ op, payload: JSON.parse(payloadJson) }, capabilities);
          return JSON.stringify(res);
        } catch (e: unknown) {
          return JSON.stringify({ ok: false, error: messageOf(e) });
        }
      });
      jail.setSync('__syscallRaw', syscallRef);
      // Synchronous: the line is recorded before `log` returns (see `appendLog`).
      const logRef = new ivm.Reference((message: string) => appendLog(logs, message));
      jail.setSync('__logRaw', logRef);

      context.evalSync(`
        const syscallRef = __syscallRaw;
        const logRef = __logRaw;
        global.__syscall = (op, payload) => {
          return syscallRef.apply(undefined, [op, JSON.stringify(payload)], { result: { promise: true, copy: true } });
        };
        global.log = (...args) => {
          logRef.applySync(undefined, [args.map(String).join(' ')]);
        };
        global._fetch = async (url) => {
          const resJson = await __syscall('fetch', { url });
          const res = JSON.parse(resJson);
          if (!res.ok) throw new Error(res.error);
          return res.result;
        };
        global.fetch = global._fetch;
      `);

      const wrappedCode = `(async () => {
        try {
          ${code}
        } catch (e) {
          log('Uncaught Plugin Error: ' + e.message);
          throw e;
        }
      })()`;

      const script = isolate.compileScriptSync(wrappedCode);
      await script.run(context, { timeout, promise: true });

      const memoryUsage = isolate ? isolate.getHeapStatisticsSync().total_heap_size : 0;
      return {
        success: true,
        logs,
        executionTimeMs: Date.now() - start,
        metrics: { memoryBytes: memoryUsage, egressCount },
      };
    } catch (err: unknown) {
      const memoryUsage = isolate ? isolate.getHeapStatisticsSync().total_heap_size : 0;
      return {
        success: false,
        logs,
        error: String(err),
        executionTimeMs: Date.now() - start,
        forensicData: { code, stack: err instanceof Error && err.stack ? err.stack : String(err), memoryUsage },
        metrics: { memoryBytes: memoryUsage, egressCount },
      };
    } finally {
      if (context) context.release();
      if (isolate && !isolate.isDisposed) isolate.dispose();
    }
  }

  private async handleSyscall(envelope: SyscallEnvelope, capabilities: string[] = []): Promise<SyscallResult> {
    switch (envelope.op) {
      case 'fetch': {
        if (!capabilities.includes('egress:http')) {
          return { ok: false, error: 'Security Exception: Plugin missing "egress:http" capability.' };
        }
        // The payload comes from the extension's own code — untrusted by definition — and it was
        // typed `any`, so `payload.url` reached the fetch unchecked: an object, a number or a
        // missing field went straight to the network layer. It is checked here, at the boundary.
        const url = SandboxService.urlOf(envelope.payload);
        if (!url) return { ok: false, error: 'Invalid http.fetch payload: expected { url: string }.' };
        try {
          const result = await this.doSecureFetch(url);
          return { ok: true, result };
        } catch (e: unknown) {
          return { ok: false, error: messageOf(e) };
        }
      }
      default:
        return { ok: false, error: 'Unknown op' };
    }
  }

  private async doSecureFetch(url: string): Promise<string> {
    const parsedUrl = new URL(url);

    // Only HTTPS. Without this, `file:`, `http:` and `gopher:` reached the URL parser and the
    // allow-list check passed on hostname alone.
    if (parsedUrl.protocol !== 'https:') {
      throw new Error(`Security Exception: only https is permitted (got ${parsedUrl.protocol}).`);
    }

    // Exact host match, not a suffix match.
    //
    // `hostname.endsWith('.' + allowed)` admitted EVERY subdomain of an allowed host, which is a
    // much larger surface than the list reads as: an allowed `api.taxjar.com` also permitted
    // `anything.api.taxjar.com`, including a name whose DNS somebody else controls. Combined with
    // the DNS re-resolution that used to happen below, that was the whole SSRF path.
    //
    // A wildcard is still expressible, and now it has to be written down: an entry of the form
    // `*.example.com` opts into subdomains explicitly, so the breadth of the policy is visible in
    // the policy.
    const host = parsedUrl.hostname.toLowerCase();
    const isAllowed = PLUGIN_POLICY.egress.allowlist.some((allowed) => {
      const entry = allowed.toLowerCase();
      if (entry.startsWith('*.')) {
        const suffix = entry.slice(1); // '.example.com'
        return host.endsWith(suffix) && host.length > suffix.length;
      }
      return host === entry;
    });
    if (!isAllowed) {
      throw new Error(`Security Exception: Egress to ${parsedUrl.hostname} is not allowed by policy.`);
    }

    // The name is resolved once, by the connection itself, and an address that leads inside is not
    // connected to: checking a resolution that nobody uses afterwards is not a control. Redirects are
    // not followed, and arrive as the refusal below.
    const answer = await requestPublicAddress(parsedUrl, { method: 'GET', headers: {}, timeoutMs: 5000, maxResponseBytes: LARGEST_ANSWER_BYTES + 1 });
    if (answer.status < 200 || answer.status >= 300) throw new Error(`Status ${answer.status}`);
    if (Buffer.byteLength(answer.body) > LARGEST_ANSWER_BYTES) throw new Error('Too large');
    return answer.body;
  }

  /**
   * Verify the admission pipeline's attestation over the exact source about to run.
   *
   * There used to be a first line here reading
   * `if (process.env['NODE_ENV'] === 'test' && signature === 'valid-signature') return true;`
   * — a literal string in the repository standing in for an RSA signature, on the one check that
   * decides whether untrusted code executes. It is gone. Tests inject a `SigningKeyProvider` with
   * an ephemeral key pair and sign for real, so the production path has no branch a test can take.
   */
  private verifyCodeSignature(code: string, signature?: string): boolean {
    if (!signature) return false;
    let publicKey: string;
    try {
      publicKey = this.signingKeys.getPublicKey();
    } catch {
      return false;
    }
    if (!publicKey) return false;
    try {
      const verify = crypto.createVerify('SHA256');
      verify.update(code);
      verify.end();
      return verify.verify(publicKey, signature, 'hex');
    } catch {
      return false;
    }
  }
}
