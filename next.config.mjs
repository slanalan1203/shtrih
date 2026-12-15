/** @type {import('next').NextConfig} */
const config = {
  poweredByHeader: false,
  devIndicators: false,
  reactStrictMode: true,
  logging: { incomingRequests: { ignore: [/^\/invite\//] } },
};
export default config;
