import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  typedRoutes: true,
  // `generated/` holds the Prisma client; it must not be traced into the client bundle.
  serverExternalPackages: ['@prisma/adapter-pg', 'pg'],
};

export default nextConfig;
