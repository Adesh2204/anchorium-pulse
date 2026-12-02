import type { Bindings } from "@/lib/bindings.server";

/** Hono environment for the API Worker. Vars and secrets are read through process.env (nodejs_compat). */
export type Env = { Bindings: Bindings };
