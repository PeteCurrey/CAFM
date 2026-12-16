import { config } from 'dotenv';
import type { NextConfig } from 'next';

// One .env at the repo root. Next only looks in the app directory, and this is a
// workspace, so load it here — before the server starts, and without overriding anything
// the hosting platform has already set.
config({ path: new URL('../../.env', import.meta.url).pathname });

const nextConfig: NextConfig = {
  experimental: {
    // Lets a page answer a permission failure with `forbidden()` — a real 403 and the
    // forbidden UI — instead of throwing into the error boundary, which rendered every
    // denial as a 500. Experimental, and confined to `requirePage` in src/server/auth.ts,
    // so replacing it later touches one file.
    authInterrupts: true,
  },

  reactStrictMode: true,
  // Shared workspace package, shipped as TypeScript source rather than built output so
  // the web app and the Expo engineer app compile it with their own toolchains.
  transpilePackages: ['@cafm/domain'],
  typedRoutes: true,
  // `generated/` holds the Prisma client; it must not be traced into the client bundle.
  serverExternalPackages: ['@prisma/adapter-pg', 'pg'],
  // Next writes an AGENTS.md on every dev run. CLAUDE.md is this repo's source of truth
  // for how to work in it, and a regenerated file next to it is churn, not guidance.
  agentRules: false,
};

export default nextConfig;
