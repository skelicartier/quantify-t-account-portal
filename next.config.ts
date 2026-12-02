import type { NextConfig } from "next";

import { releaseUploadOrigin } from "./src/lib/security/release-upload-origin";

const developmentScriptSource = process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";

/**
 * Razorpay Checkout, which the subscription page opens to take a payment: its script, the
 * frame its payment form runs in, the calls that script makes, and the logos it shows. Exact
 * hosts, nothing wider, and in the policy of the subscription and welcome pages alone: on every other page,
 * staff pages included, an injected script would have gained two hosts to send data to. A
 * document keeps the policy it was first loaded with, so every way into that page loads it as
 * a document of its own (the rail's link, and BillingPlans for a redirect that did not).
 */
const RAZORPAY_SCRIPT = "https://checkout.razorpay.com";
const RAZORPAY_FRAMES = "https://api.razorpay.com https://checkout.razorpay.com";
const RAZORPAY_CONNECT = "https://api.razorpay.com https://lumberjack.razorpay.com";
const RAZORPAY_IMAGES = "https://cdn.razorpay.com";
const SUBSCRIPTION_PAGE = "/account/subscription";
/** The first-run page after sign-up, which takes the first payment. */
const WELCOME_PAGE = "/account/welcome";

/** The page whose browser uploads an installer straight to the private bucket. */
const RELEASES_PAGE = "/admin/releases";

function contentSecurityPolicy(razorpay: boolean, uploadOrigin: string | null = null): string {
  const extra = (sources: string) => (razorpay ? ` ${sources}` : "");
  const upload = uploadOrigin ? ` ${uploadOrigin}` : "";
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "font-src 'self' data:",
    "form-action 'self'",
    "frame-ancestors 'none'",
    `img-src 'self' data: blob:${extra(RAZORPAY_IMAGES)}`,
    "object-src 'none'",
    `script-src 'self' 'unsafe-inline'${developmentScriptSource} https://challenges.cloudflare.com${extra(RAZORPAY_SCRIPT)}`,
    "style-src 'self' 'unsafe-inline'",
    `frame-src https://challenges.cloudflare.com${extra(RAZORPAY_FRAMES)}`,
    // The browser talks to this origin and the bot challenge (and, on the subscription page,
    // Razorpay's checkout), and to nothing else: every call to the Account API is made on the
    // server. A wildcard host here is somewhere a script could send data, and anybody can host
    // a site under a cloud provider's shared domain.
    // On Admin > Releases alone, also the bucket's exact origin, where the installer upload
    // PUTs the file (src/lib/security/release-upload-origin.ts).
    `connect-src 'self' https://challenges.cloudflare.com${extra(RAZORPAY_CONNECT)}${upload}`,
    "upgrade-insecure-requests",
  ].join("; ");
}

const securityHeaders = [
  {
    key: "Content-Security-Policy",
    value: contentSecurityPolicy(false),
  },
  {
    // Not `no-referrer`: under it a plain form post (one sent before the page's scripts
    // load) carries `Origin: null`, and every action refuses it as cross-site. This sends
    // the origin and address to this site only, and nothing to any other.
    key: "Referrer-Policy",
    value: "same-origin",
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
  },
  {
    key: "Cross-Origin-Opener-Policy",
    value: "same-origin",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
];

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  poweredByHeader: false,
  reactStrictMode: true,
  // The dev badge sat over the rail's identity in every review screenshot.
  devIndicators: false,
  experimental: {
    // A section opened in the last half minute opens again at once, from what the browser
    // already holds, instead of asking the server for the same page. Anything that changes
    // data refreshes what it changed (every action revalidates its pages), signing out
    // clears all of it, and going back or forward was already served this way.
    staleTimes: { dynamic: 30, static: 180 },
  },
  async headers() {
    const uploadOrigin = releaseUploadOrigin();
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
      // After the rule above, so this page's policy replaces that one. Without the origin set,
      // there is no rule and the page keeps the ordinary policy.
      ...(uploadOrigin
        ? [
            {
              source: RELEASES_PAGE,
              headers: [
                {
                  key: "Content-Security-Policy",
                  value: contentSecurityPolicy(false, uploadOrigin),
                },
              ],
            },
          ]
        : []),
      // After the rule above, so its policy replaces that one on this page and nowhere else:
      // of two rules setting one header, the later wins.
      {
        source: SUBSCRIPTION_PAGE,
        headers: [{ key: "Content-Security-Policy", value: contentSecurityPolicy(true) }],
      },
      {
        source: WELCOME_PAGE,
        headers: [{ key: "Content-Security-Policy", value: contentSecurityPolicy(true) }],
      },
      {
        source: "/login",
        headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }],
      },
      {
        source: "/signup",
        headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }],
      },
      {
        source: "/forgot-password",
        headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }],
      },
      {
        source: "/reset-password",
        headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }],
      },
      {
        source: "/account/:path*",
        headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }],
      },
      {
        source: "/admin/:path*",
        headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }],
      },
      {
        source: "/auth/:path*",
        headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }],
      },
      {
        source: "/connect/:path*",
        headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }],
      },
    ];
  },
};

export default nextConfig;
