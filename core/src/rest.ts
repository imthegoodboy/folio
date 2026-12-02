/** Small HTTP helpers with timeouts and retries (browser and Node). */
import { FolioError } from "./errors.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface GetJsonOptions {
  retries?: number;
  timeoutMs?: number;
}

function host(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * GET JSON. 404 (and the LCD's gRPC "not found", code 5) return null; 5xx and
 * network errors are retried, then thrown as `NETWORK`.
 */
export async function getJson<T = unknown>(url: string, opts: GetJsonOptions = {}): Promise<T | null> {
  const retries = opts.retries ?? 2;
  let last: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000), headers: { accept: "application/json" } });
      if (r.status === 404) return null;
      const text = await r.text();
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = null;
      }
      if (r.ok) return body as T;
      if (body && typeof body === "object" && (body as { code?: unknown }).code === 5) return null;
      if (r.status < 500 && r.status !== 429) {
        const msg = (body as { message?: string } | null)?.message;
        throw new FolioError("NETWORK", `${host(url)} answered HTTP ${r.status}${msg ? `: ${msg}` : ""}.`, { status: r.status, url });
      }
      last = new FolioError("NETWORK", `${host(url)} answered HTTP ${r.status}; try again in a moment.`, { status: r.status, url });
    } catch (e) {
      if (e instanceof FolioError && (e.details?.status as number) < 500 && e.details?.status !== 429) throw e;
      last = e;
    }
    if (attempt < retries) await sleep(500 * 2 ** attempt);
  }
  if (last instanceof FolioError) throw last;
  throw new FolioError("NETWORK", `Cannot reach ${host(url)}; check the connection and try again.`, { url }, { cause: last });
}
