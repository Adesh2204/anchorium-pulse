import { defineCloudflareConfig } from "@opennextjs/cloudflare";

const config = defineCloudflareConfig();

export default {
  ...config,
  // Webpack instead of Turbopack for the production build: Turbopack links external packages (mongodb) into the
  // standalone output with symlinks, which Windows can't create without Developer Mode. OpenNext still sets the
  // standalone flag itself when it runs this command.
  buildCommand: "npm run sync-abi && npx next build --webpack",
};
