import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { type DgiiSchemaName, loadDgiiSchema } from './dgii-xsd';

const WORKER_FILE = 'schema-engine.worker.mjs';

interface Job {
  xml: string;
  schema: DgiiSchemaName;
  resolve: (violations: string[]) => void;
  reject: (error: Error) => void;
}

/**
 * One thread that keeps the DGII's schemas compiled, and answers in order.
 *
 * It used to be a thread per document, which loaded libxml2 and read 120 KB of schema again each time:
 * 60 ms and two processors for a receipt of 2 KB, and what limited how many sales a till's server could
 * take (audit 2026-12-18, R-15). Kept, it is half a millisecond.
 *
 * What one document costs the others is bounded: the thread takes them one by one, so when it dies or
 * runs out of time the first in line is the one to blame. That one is refused and the rest go to a new
 * thread.
 */
export class DgiiSchemaEngine {
  private worker: Worker | null = null;
  private readonly queue: Job[] = [];
  /** Schemas this thread has compiled. A new thread has none. */
  private known = new Set<DgiiSchemaName>();
  private deadline: NodeJS.Timeout | null = null;

  constructor(
    private readonly timeoutMs = 10_000,
    private readonly file = workerFile(),
  ) {}

  /** What is wrong with `xml` by `schema`, as libxml2 words it; empty when it is valid. */
  validate(xml: string, schema: DgiiSchemaName): Promise<string[]> {
    return new Promise((resolve, reject) => {
      this.queue.push({ xml, schema, resolve, reject });
      if (this.queue.length === 1) this.sendFirst();
    });
  }

  async close(): Promise<void> {
    const worker = this.release();
    for (const job of this.queue.splice(0)) job.reject(new Error('The schema engine was closed'));
    await worker?.terminate();
  }

  private sendFirst(): void {
    const [job] = this.queue;
    if (!job) return;
    try {
      const worker = this.running();
      worker.postMessage({ xml: job.xml, schema: job.schema, text: this.known.has(job.schema) ? undefined : loadDgiiSchema(job.schema) });
      this.known.add(job.schema);
      // Holds the process only while somebody waits for an answer.
      worker.ref();
      this.deadline = setTimeout(() => this.lose(worker, new Error(`Validating against "${job.schema}" took more than ${this.timeoutMs} ms`)), this.timeoutMs);
    } catch (error) {
      this.answerFirst((first) => first.reject(error as Error));
    }
  }

  private running(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(this.file);
    worker.on('message', (violations: string[]) => {
      if (worker === this.worker) this.answerFirst((first) => first.resolve(violations));
    });
    worker.on('error', (error: Error) => this.lose(worker, error));
    worker.on('exit', (code) => this.lose(worker, new Error(`The schema engine stopped with code ${code}`)));
    this.worker = worker;
    return worker;
  }

  /** The thread is no use any more: what it had in hand is refused, and the next one starts another. */
  private lose(worker: Worker, reason: Error): void {
    if (worker !== this.worker) return;
    this.release();
    void worker.terminate();
    this.answerFirst((first) => first.reject(reason));
  }

  private release(): Worker | null {
    const { worker } = this;
    this.worker = null;
    this.known = new Set();
    if (this.deadline) clearTimeout(this.deadline);
    return worker;
  }

  private answerFirst(answer: (job: Job) => void): void {
    if (this.deadline) clearTimeout(this.deadline);
    const job = this.queue.shift();
    if (this.queue.length > 0) this.sendFirst();
    else this.worker?.unref();
    if (job) answer(job);
  }
}

/** Beside this file in the repository; beside `main.js` in the bundle, where webpack copies it. */
function workerFile(): string {
  const file = [join(__dirname, WORKER_FILE), join(__dirname, '..', WORKER_FILE)].find((candidate) => existsSync(candidate));
  if (!file) throw new Error(`${WORKER_FILE} not found from ${__dirname}`);
  return file;
}
