/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@paysplit/shared', '@paysplit/api-client'],
};

export default nextConfig;
