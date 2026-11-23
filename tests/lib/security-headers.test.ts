import nextConfig from "../../next.config";

describe("credential-surface security headers", () => {
  it("enforces a Cloudflare-compatible CSP rather than report-only policy", async () => {
    const rules = await nextConfig.headers?.();
    const globalRule = rules?.find(({ source }) => source === "/:path*");
    const csp = globalRule?.headers.find(({ key }) => key === "Content-Security-Policy")?.value;

    expect(csp).toContain("script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("frame-src https://challenges.cloudflare.com");
    // The challenge and nothing else. Razorpay's checkout is added on the subscription page
    // alone (tests/lib/razorpay-csp.test.ts).
    expect(csp).toContain("connect-src 'self' https://challenges.cloudflare.com;");
    expect(csp).not.toContain("razorpay");
    // Nothing the page's scripts could send data to except this origin and the challenge.
    expect(csp).not.toContain("*");
    expect(csp).not.toContain("azurewebsites");
    expect(csp).not.toContain("supabase.co");
    expect(
      globalRule?.headers.some(({ key }) => key === "Content-Security-Policy-Report-Only"),
    ).toBe(false);
  });

  it("lets a form sent before the page's scripts load still name this origin", async () => {
    // Under `no-referrer` a browser sends `Origin: null` with a plain form post (one sent
    // before the page's scripts have loaded) and no Referer, so the same-origin check on
    // every action refused it. `same-origin` sends the real origin to this site only, and
    // still nothing to any other site.
    const rules = await nextConfig.headers?.();
    const globalRule = rules?.find(({ source }) => source === "/:path*");
    const policy = globalRule?.headers.find(({ key }) => key === "Referrer-Policy")?.value;

    expect(policy).toBe("same-origin");
  });

  it("marks every credential and callback route private and no-store", async () => {
    const rules = await nextConfig.headers?.();
    const noStoreSources = new Set(
      rules
        ?.filter(({ headers }) =>
          headers.some(({ key, value }) => key === "Cache-Control" && value.includes("no-store")),
        )
        .map(({ source }) => source),
    );

    expect(noStoreSources).toEqual(
      new Set([
        "/login",
        "/signup",
        "/forgot-password",
        "/reset-password",
        "/account/:path*",
        "/admin/:path*",
        "/auth/:path*",
        "/connect/:path*",
      ]),
    );
  });
});
