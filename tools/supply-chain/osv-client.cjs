'use strict';
/**
 * A client for OSV (https://osv.dev), the open vulnerability database the dependency-advisory gate
 * asks about PyPI packages. It needs no credentials and makes two calls: /v1/querybatch matches
 * pinned versions against the affected ranges of every advisory (OSV evaluates PEP 440 ranges),
 * and /v1/vulns/{id} returns each advisory.
 *
 * Every failure is thrown. The gate fails rather than passing without an answer. Network errors,
 * rate limiting (429) and server errors (5xx) are retried twice, with backoff, so that a passing
 * hiccup does not fail CI; anything else fails at once.
 *
 * Node's fetch goes through the HTTPS_PROXY of the environment only when Node runs with
 * --use-env-proxy, which the npm script passes; where no proxy is set, the flag changes nothing.
 */
const API = 'https://api.osv.dev/v1';
const ATTEMPTS = 3;
const TIMEOUT_MS = 30_000;
const BATCH = 1000; // OSV's limit of queries per /querybatch
const CONCURRENCY = 8;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function requestJson(url, init, { fetchImpl, sleep }) {
  const what = `${init?.method ?? 'GET'} ${url}`;
  for (let attempt = 1; ; attempt++) {
    let response;
    try {
      response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      if (attempt >= ATTEMPTS) throw new Error(`${what} failed: ${error.cause?.code ?? error.message}`);
      await sleep(1000 * 2 ** (attempt - 1));
      continue;
    }
    if (response.ok) return response.json();
    const retryable = response.status === 429 || response.status >= 500;
    if (!retryable || attempt >= ATTEMPTS) throw new Error(`${what} answered HTTP ${response.status}`);
    await sleep(1000 * 2 ** (attempt - 1));
  }
}

/**
 * The OSV records covering each pinned PyPI package.
 *
 * @param {{ name: string, version: string }[]} packages
 * @param {object} [options]  { fetchImpl, sleep } for tests
 * @returns {Promise<string[][]>} for each package, in order, the ids of the records covering its version
 */
async function queryPyPI(packages, { fetchImpl = fetch, sleep = pause } = {}) {
  const ids = packages.map(() => new Set());
  let pending = packages.map((pkg, index) => ({ index, pkg, pageToken: undefined }));
  while (pending.length > 0) {
    const next = [];
    for (let start = 0; start < pending.length; start += BATCH) {
      const chunk = pending.slice(start, start + BATCH);
      const queries = chunk.map(({ pkg, pageToken }) => ({
        package: { name: pkg.name, ecosystem: 'PyPI' },
        version: pkg.version,
        ...(pageToken ? { page_token: pageToken } : {}),
      }));
      const answer = await requestJson(
        `${API}/querybatch`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queries }) },
        { fetchImpl, sleep },
      );
      const results = Array.isArray(answer?.results) ? answer.results : [];
      if (results.length !== chunk.length) throw new Error(`OSV answered ${results.length} results for ${chunk.length} queries`);
      results.forEach((result, at) => {
        const { index, pkg } = chunk[at];
        for (const vuln of result?.vulns ?? []) ids[index].add(vuln.id);
        if (result?.next_page_token) next.push({ index, pkg, pageToken: result.next_page_token });
      });
    }
    pending = next;
  }
  return ids.map((set) => [...set]);
}

/**
 * @param {string[]} ids
 * @param {object} [options]  { fetchImpl, sleep } for tests
 * @returns {Promise<Map<string, object>>} id → OSV record
 */
async function fetchRecords(ids, { fetchImpl = fetch, sleep = pause } = {}) {
  const records = new Map();
  const queue = [...new Set(ids)];
  const worker = async () => {
    while (queue.length > 0) {
      const id = queue.shift();
      records.set(id, await requestJson(`${API}/vulns/${encodeURIComponent(id)}`, { method: 'GET' }, { fetchImpl, sleep }));
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
  return records;
}

module.exports = { fetchRecords, queryPyPI };
