import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Shared workspace package, shipped as TypeScript source rather than built output so
  // the web app and the Expo engineer app compile it with their own toolchains.
  transpilePackages: ['@cafm/domain'],
  typedRoutes: true,
  // `generated/` holds the Prisma client; it must not be traced into the client bundle.
  serverExternalPackages: ['@prisma/adapter-pg', 'pg'],
};

export default nextConfig;
