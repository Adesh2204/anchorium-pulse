import type { NextConfig } from "next";

// Commands always run from web/, so the working directory is the app root.
const appRoot = process.cwd();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  turbopack: { root: appRoot },
  outputFileTracingRoot: appRoot,
  // The receipt image route reads the bundled Inter fonts from disk.
  outputFileTracingIncludes: { "/api/receipt": ["./assets/fonts/**/*"] },
  poweredByHeader: false,
};

export default nextConfig;
