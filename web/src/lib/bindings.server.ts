/**
 * Cloudflare bindings for code shared between the API Worker (web/worker) and lib/*.server.ts.
 * The Worker calls setBindings(env) at the start of every request and cron run; env is the same object for the
 * whole isolate, so a module-level reference is safe.
 */

export type D1Result<T> = { results: T[]; success: boolean; meta: { changes?: number; last_row_id?: number; duration?: number } };
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result<unknown>>;
}
export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1Result<unknown>[]>;
}
/** Workers Rate Limiting binding (free on every plan): a fixed limit per key per 10 or 60 s, counted at the edge. */
export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}
export interface AssetsBinding {
  fetch(input: Request | URL | string, init?: RequestInit): Promise<Response>;
}

export type Bindings = {
  DB: D1Database;
  ASSETS: AssetsBinding;
  RL_READ: RateLimitBinding;
  RL_WRITE: RateLimitBinding;
  RL_STRICT: RateLimitBinding;
};

let current: Bindings | null = null;

export function setBindings(env: Bindings): void {
  current = env;
}

export function bindings(): Bindings {
  if (!current) throw new Error("Cloudflare bindings are not set (setBindings was not called)");
  return current;
}

/** The app database (D1 `anchorium-pulse`). */
export function db(): D1Database {
  return bindings().DB;
}
