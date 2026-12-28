/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Phase 7: safe response headers for every page. A Content-Security-Policy is NOT set here on purpose:
  // Next.js needs a policy with per-request nonces to keep working, which cannot be written or tested
  // without running the app (brief open item). Do not add a CSP by guessing.
  // Phase 21: the website chat window (/widget/<slug>) MUST be allowed inside other sites' pages (the merchant's website), so the
  // clickjacking protection (X-Frame-Options DENY) now applies to every path EXCEPT /widget/. The chat window carries a
  // frame-ancestors policy of its own. It holds no account data, only the visitor's own chat with one shop.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          { key: "Strict-Transport-Security", value: "max-age=15552000; includeSubDomains" },
        ],
      },
      // Phase 236: only the payment page lets Paddle's payment window use the browser's payment functions.
      { source: "/pay", headers: [{ key: "Permissions-Policy", value: 'camera=(), microphone=(), geolocation=(), payment=(self "https://buy.paddle.com" "https://sandbox-buy.paddle.com")' }] },
      { source: "/((?!widget/).*)", headers: [{ key: "X-Frame-Options", value: "DENY" }] },
      { source: "/widget/:path*", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors *" }] },
      // The script merchants put on their website: cached for an hour so a fix reaches sites within the hour.
      { source: "/widget.js", headers: [{ key: "Cache-Control", value: "public, max-age=3600" }, { key: "Cross-Origin-Resource-Policy", value: "cross-origin" }] },
    ];
  },
};

export default nextConfig;
