/**
 * The sign-up body the Account API receives: `plan_intent` beside the consent record, and the
 * add-on slugs the console accepts are exactly the ones the service accepts
 * (`account_api/signup_intent.ADDONS`), so a Buy link the console carries is never refused by
 * the service and one the service would refuse is never sent.
 */
import { AzureAuthClient } from "@/lib/azure-auth-client";
import { PLAN_INTENT_ADDONS, parsePlanIntent, planIntentBody } from "@/lib/auth/plan-intent";

/** The service's own list, in its own order (signup_intent.py, backend release 2). */
const SERVICE_ADDONS = [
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
];

describe("the sign-up's plan intent", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("accepts exactly the add-on slugs the service accepts, in its order", () => {
    expect([...PLAN_INTENT_ADDONS]).toEqual(SERVICE_ADDONS);
  });

  it("keeps the catalogue slugs a Buy link carries", () => {
    const intent = parsePlanIntent(
      new URLSearchParams(
        "plan=terminal-pro&interval=month&currency=INR&addons=ai-plus,trading-pack,global-intel-pack",
      ),
    );
    expect(intent?.addons).toEqual(["ai-plus", "trading-pack", "global-intel-pack"]);
  });

  it("leaves out an interval or currency that was not chosen", () => {
    const intent = parsePlanIntent(new URLSearchParams("plan=terminal&addons=api-access"));
    expect(planIntentBody(intent!)).toEqual({ plan: "terminal", addons: ["api-access"] });
  });

  it("is posted as plan_intent with the rest of the sign-up", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ user: { id: "u" }, session: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await new AzureAuthClient("http://127.0.0.1:1/api/v1").signUp(
      "a@example.test",
      "long-enough-password",
      "Ada",
      "Lovelace",
      undefined,
      { plan: "terminal-pro", interval: "month", currency: "INR", addons: ["ai-plus"] },
    );

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toMatchObject({
      email: "a@example.test",
      first_name: "Ada",
      plan_intent: {
        plan: "terminal-pro",
        interval: "month",
        currency: "INR",
        addons: ["ai-plus"],
      },
    });
  });

  it("is not sent when there is none", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ user: { id: "u" }, session: null }), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);

    await new AzureAuthClient("http://127.0.0.1:1/api/v1").signUp("a@example.test", "pw-long-1");

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body))).not.toHaveProperty("plan_intent");
  });
});
