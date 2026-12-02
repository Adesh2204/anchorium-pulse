import { MongoClient, type Db } from "mongodb";

/**
 * MongoDB Atlas connection for Guest Checkout orders.
 *
 * One MongoClient per server instance, cached on globalThis so `next dev` hot reloads and requests on a warm
 * Cloudflare Worker isolate reuse the same pool instead of opening new connections (Atlas M0 allows only a few hundred).
 * The connection string is read at request time and is never logged or returned by any route.
 */
const DEFAULT_DB_NAME = "anchorium_pulse";

type Cache = { uri: string; promise: Promise<MongoClient> };
const g = globalThis as typeof globalThis & { _mongoClientPromise?: Cache };

/** Runtime env read. Dynamic key access keeps Next.js from inlining build-time values. */
function env(name: string): string | undefined {
  const value = process.env[name];
  return value !== undefined && value.trim() !== "" ? value.trim() : undefined;
}

/** True when MONGODB_URI is set: orders then live in Atlas instead of the local JSON file. */
export function isMongoConfigured(): boolean {
  return env("MONGODB_URI") !== undefined;
}

export function mongoDbName(): string {
  return env("MONGODB_DB_NAME") ?? DEFAULT_DB_NAME;
}

/**
 * Cloudflare Workers can't reuse a socket opened by another request, so a global pool breaks there. On Workers we
 * open one client per request (keyed on the request's ExecutionContext) which the runtime cleans up when the request ends.
 */
const isWorkers = typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
type RequestCtx = object;
const perRequest = new WeakMap<object, Promise<MongoClient>>();

async function workersClient(uri: string): Promise<MongoClient> {
  const { getCloudflareContext } = await import("@opennextjs/cloudflare");
  const ctx = getCloudflareContext().ctx as unknown as RequestCtx;
  const existing = perRequest.get(ctx);
  if (existing) return existing;
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 5_000,
    connectTimeoutMS: 10_000,
    maxPoolSize: 1,
    minPoolSize: 0,
    ignoreUndefined: true,
    appName: "anchorium-pulse-web",
  });
  const promise = client.connect().catch((error: unknown) => {
    perRequest.delete(ctx);
    throw new Error(`MongoDB connection failed: ${error instanceof Error ? error.message : "unknown error"}`);
  });
  perRequest.set(ctx, promise);
  // No explicit close: the Workers runtime tears down a request's sockets when it ends. (Chaining close() onto the
  // connect promise would close the client right after it opens, before any query runs.)
  return promise;
}

function clientPromise(): Promise<MongoClient> {
  const uri = env("MONGODB_URI");
  if (!uri) throw new Error("MONGODB_URI is not set");
  if (isWorkers) return workersClient(uri);
  if (g._mongoClientPromise?.uri === uri) return g._mongoClientPromise.promise;
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 5_000,
    connectTimeoutMS: 10_000,
    maxPoolSize: 10,
    // Serverless instances freeze between requests; let idle sockets go instead of holding Atlas slots.
    maxIdleTimeMS: 60_000,
    // Optional order fields left undefined are omitted instead of being stored as null.
    ignoreUndefined: true,
    appName: "anchorium-pulse-web",
  });
  const promise = client.connect().catch((error: unknown) => {
    // Don't cache a failed connect: the next request retries. Only the driver's message is kept, never the URI.
    if (g._mongoClientPromise?.promise === promise) g._mongoClientPromise = undefined;
    throw new Error(`MongoDB connection failed: ${error instanceof Error ? error.message : "unknown error"}`);
  });
  g._mongoClientPromise = { uri, promise };
  return promise;
}

/** The configured database (MONGODB_DB_NAME, default "anchorium_pulse"). Throws if MONGODB_URI is unset. */
export async function getDb(): Promise<Db> {
  const client = await clientPromise();
  return client.db(mongoDbName());
}
