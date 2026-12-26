import type { NextConfig } from 'next';
const nextConfig: NextConfig = { transpilePackages: ['@mkconnect/auth', '@mkconnect/schemas', '@mkconnect/ui'] };
export default nextConfig;
