import { postSignInPath, sanitizeNextPath } from "@/lib/auth/login";
import {
  PLAN_INTENT_ADDONS,
  PLAN_INTENT_COOKIE,
  parsePlanIntent,
  planIntentCookie,
  planIntentFromSearchParams,
  planIntentOfPath,
  planIntentPath,
  planIntentQuery,
  planIntentSummary,
  readPlanIntentCookie,
  withPlanIntent,
} from "@/lib/auth/plan-intent";

const q = (query: string) => new URLSearchParams(query);

describe("the plan chosen on the website", () => {
  it("accepts exactly what the pricing page's Buy buttons send", () => {
    expect(
      parsePlanIntent(q("plan=terminal-pro&interval=year&currency=USD&addons=api-access,more-ai")),
    ).toEqual({
      plan: "terminal-pro",
      interval: "year",
      currency: "USD",
      // The allow-list's own order, whatever order they came in.
      addons: ["more-ai", "api-access"],
    });
    expect(parsePlanIntent(q("plan=terminal&interval=month&currency=INR"))).toEqual({
      plan: "terminal",
      interval: "month",
      currency: "INR",
      addons: [],
    });
  });

  it.each([
    "",
    "plan=",
    "plan=enterprise",
    "plan=desk",
    "plan=Terminal",
    "plan=terminal&plan=terminal-pro",
    "plan=%3Cscript%3Ealert(1)%3C%2Fscript%3E",
    "plan=https%3A%2F%2Fevil.example",
  ])("is no intent at all without exactly one known plan (%s)", (query) => {
    expect(parsePlanIntent(q(query))).toBeNull();
  });

  it("drops an unknown interval, currency or add-on on its own, never echoing it", () => {
    const intent = parsePlanIntent(
      q(
        "plan=terminal&interval=weekly&currency=EUR&addons=more-ai,<img src=x>,more-ai,https://evil.example,API-ACCESS",
      ),
    );
    expect(intent).toEqual({
      plan: "terminal",
      interval: undefined,
      currency: undefined,
      addons: ["more-ai"],
    });
    expect(planIntentQuery(intent)).toBe("plan=terminal&addons=more-ai");
  });

  it("ignores an add-on list too long to be one the website sent", () => {
    const addons = Array.from({ length: 40 }, () => "more-ai").join(",");
    expect(parsePlanIntent(q(`plan=terminal&addons=${addons}`))?.addons).toEqual([]);
  });

  it("reads a page's searchParams record the same way", () => {
    expect(
      planIntentFromSearchParams({
        plan: "terminal-pro",
        interval: ["month"],
        currency: "INR",
        addons: "premium-data",
        next: "/admin",
      }),
    ).toEqual({
      plan: "terminal-pro",
      interval: "month",
      currency: "INR",
      addons: ["premium-data"],
    });
    expect(planIntentFromSearchParams({ plan: ["terminal", "terminal-pro"] })).toBeNull();
  });

  it("leads to one fixed first-run path, rebuilt from the allow-lists", () => {
    const intent = parsePlanIntent(q("plan=terminal-pro&interval=month&currency=INR"));
    expect(intent && planIntentPath(intent)).toBe(
      "/account/welcome?plan=terminal-pro&interval=month&currency=INR",
    );
    expect(planIntentOfPath("/account/welcome?plan=terminal&currency=USD")).toEqual({
      plan: "terminal",
      interval: undefined,
      currency: "USD",
      addons: [],
    });
    expect(planIntentOfPath("/account/profile?plan=terminal")).toBeNull();
  });

  it("carries itself, with an already-sanitised next, onto the other auth pages", () => {
    const intent = parsePlanIntent(q("plan=terminal&interval=year"));
    expect(withPlanIntent("/login", intent)).toBe("/login?plan=terminal&interval=year");
    expect(withPlanIntent("/login", null)).toBe("/login");
    expect(withPlanIntent("/signup", intent, [["next", "/connect/desktop?handoff=abc"]])).toBe(
      "/signup?next=%2Fconnect%2Fdesktop%3Fhandoff%3Dabc&plan=terminal&interval=year",
    );
  });

  it("is said in one line built only from fixed labels", () => {
    expect(
      planIntentSummary({ plan: "terminal-pro", interval: "month", currency: "INR", addons: [] }),
    ).toBe("Terminal Pro · monthly");
    // A trial is named only when one starts on sign-up, and only for its own plan.
    const trial = { days: 7, plan: "terminal-pro" };
    expect(planIntentSummary({ plan: "terminal-pro", interval: "month", addons: [] }, trial)).toBe(
      "Terminal Pro · monthly · 7-day free trial",
    );
    expect(planIntentSummary({ plan: "terminal", interval: "month", addons: [] }, trial)).toBe(
      "Terminal · monthly",
    );
    expect(
      planIntentSummary({
        plan: "terminal",
        interval: "year",
        currency: "USD",
        addons: ["more-ai", "api-access"],
      }),
    ).toBe("Terminal · yearly · 2 add-ons");
    expect(planIntentSummary({ plan: "terminal", addons: ["api-access"] })).toBe(
      "Terminal · 1 add-on",
    );
  });

  it("survives email confirmation in a cookie that is read back as strictly as the URL", () => {
    const intent = parsePlanIntent(q("plan=terminal-pro&interval=year&addons=more-ai"));
    const setCookie = planIntentCookie(intent, { secure: true });
    expect(setCookie).toContain(`${PLAN_INTENT_COOKIE}=`);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Secure");
    const value = setCookie.split(";")[0] ?? "";
    expect(readPlanIntentCookie(`other=1; ${value}`)).toEqual(intent);

    // A forged cookie is checked, not trusted.
    expect(
      readPlanIntentCookie(`${PLAN_INTENT_COOKIE}=${encodeURIComponent("plan=evil&next=//x")}`),
    ).toBeNull();
    expect(readPlanIntentCookie(`${PLAN_INTENT_COOKIE}=%E0%A4%A`)).toBeNull();
    expect(readPlanIntentCookie(null)).toBeNull();
    expect(planIntentCookie(null, { secure: false })).toContain("Max-Age=0");
  });

  it("names every add-on the pricing page offers, then the catalogue's slugs", () => {
    expect(PLAN_INTENT_ADDONS).toEqual([
      "more-ai",
      "premium-data",
      "realtime-data",
      "extra-portfolios",
      "extra-research",
      "api-access",
      "extra-modules",
      "ai-plus",
      "trading-pack",
      "derivatives-pack",
      "global-intel-pack",
    ]);
  });
});

describe("where sign-in lands with a chosen plan", () => {
  it("keeps only the allow-listed plan on the first-run page", () => {
    expect(sanitizeNextPath("/account/welcome?plan=terminal&interval=month&evil=1")).toBe(
      "/account/welcome?plan=terminal&interval=month",
    );
    expect(sanitizeNextPath("/account/welcome?plan=desk&next=https://evil.example")).toBe(
      "/account/welcome",
    );
    expect(sanitizeNextPath("/account/welcome")).toBe("/account/welcome");
  });

  it.each([
    "//evil.example/account/welcome?plan=terminal",
    "https://evil.example/account/welcome?plan=terminal",
    "/\\evil.example/account/welcome",
    "/account/welcome/..%2f..%2fadmin?plan=terminal",
  ])("is never an open redirect (%s)", (next) => {
    const landed = postSignInPath(next, parsePlanIntent(q("plan=terminal")));
    expect(landed.startsWith("/")).toBe(true);
    expect(landed.startsWith("//")).toBe(false);
    expect(landed).not.toContain("evil");
  });

  it("goes to the first-run page when nothing else was asked for", () => {
    const intent = parsePlanIntent(q("plan=terminal-pro&interval=year&currency=USD"));
    expect(postSignInPath(undefined, intent)).toBe(
      "/account/welcome?plan=terminal-pro&interval=year&currency=USD",
    );
    expect(postSignInPath("/account", intent)).toBe(
      "/account/welcome?plan=terminal-pro&interval=year&currency=USD",
    );
  });

  it("keeps a page the visitor was already headed for, and the desktop handoff", () => {
    const intent = parsePlanIntent(q("plan=terminal"));
    expect(postSignInPath("/account/security", intent)).toBe("/account/security");
    const handoff = "/connect/desktop?handoff=c2VjcmV0LWhhbmRvZmYtaWQtZnJvbS10aGUtYXBw";
    expect(postSignInPath(handoff, intent)).toBe(handoff);
  });

  it("goes where sign-in always went when no plan was chosen", () => {
    expect(postSignInPath(undefined, null)).toBe("/account");
    expect(postSignInPath("/account/profile", null)).toBe("/account/profile");
  });
});
