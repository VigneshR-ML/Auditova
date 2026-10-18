import type { NextConfig } from "next";

const scriptSource =
  process.env.NODE_ENV === "development"
    ? "'self' 'unsafe-inline' 'unsafe-eval'"
    : "'self' 'unsafe-inline'";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  {
    key: "Content-Security-Policy",
    value:
      "default-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'; " +
      `img-src 'self' data: https:; object-src 'none'; script-src ${scriptSource}; ` +
      "style-src 'self' 'unsafe-inline'; connect-src 'self' https://*.supabase.co " +
      "https://*.posthog.com https://*.sentry.io;",
  },
  ...(process.env.ENVIRONMENT === "production"
    ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" }]
    : []),
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: "standalone",
  poweredByHeader: false,
  async headers() {
    const sharedHeaders = securityHeaders.filter(
      (header) =>
        header.key !== "X-Frame-Options" &&
        header.key !== "Content-Security-Policy",
    );
    return [
      { source: "/((?!landing-template/).*)", headers: securityHeaders },
      {
        source: "/landing-template/:path*",
        headers: [
          ...sharedHeaders,
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          {
            key: "Content-Security-Policy",
            value:
              "default-src 'self'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'; " +
              `img-src 'self' data: https:; object-src 'none'; script-src ${scriptSource}; ` +
              "style-src 'self' 'unsafe-inline'; connect-src 'self' https://*.supabase.co " +
              "https://*.posthog.com https://*.sentry.io;",
          },
        ],
      },
    ];
  },
  turbopack: {
    root: process.cwd(),
  },
};

export default nextConfig;
