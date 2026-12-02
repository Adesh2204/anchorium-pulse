# Mainnet stubs

A **mainnet** build (`NEXT_PUBLIC_CHAIN_MODE=mainnet`) swaps these modules in for the local/staging-only originals
(see `webpack` in `next.config.ts`), so Guest Checkout's demo shop, sample catalog, sponsor desk and order tracker never
reach the production bundle. Their routes are also blocked on mainnet by `src/proxy.ts`. Local and staging builds use
the real modules.
