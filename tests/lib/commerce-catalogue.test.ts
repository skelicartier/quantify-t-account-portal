import { adminCatalogue, publicPricing } from "../fixtures/catalogue";

import {
  addonKeyOf,
  addonsForPlan,
  dataPacksOnRequest,
  parsePurchaseIntent,
  purchaseIntentQuery,
  purchaseSummary,
} from "@/lib/account/commerce";
import {
  accountApiAdminPlansSchema,
  accountApiEntitlementsSchema,
  accountApiPublicPricingSchema,
} from "@/lib/admin/account-api";
import {
  addonGives,
  majorUnits,
  matrixTabs,
  minorUnits,
  parseAddonForm,
  parseListingForm,
  parseModulesForm,
  valueSettings,
} from "@/lib/admin/catalogue";

/**
 * The purchase journey and the Owner's catalogue, read by the console (30 Nov and 1 Dec 2026).
 * The website's Buy links carry a plan into the console; the Owner edits what is sold from
 * /admin/plans. Every value either is one the console knows or is dropped, and every form is
 * read strictly before anything is sent.
 */

function form(fields: Record<string, string | string[]>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    for (const item of Array.isArray(value) ? value : [value]) data.append(key, item);
  }
  return data;
}

describe("a Buy link's choice", () => {
  it("reads the plan, interval, currency and add-ons the sign-up pages hand on", () => {
    expect(
      parsePurchaseIntent({
        plan: "terminal",
        interval: "year",
        currency: "usd",
        addons: "extra-portfolios,api-access",
      }),
    ).toEqual({
      plan: "pro",
      interval: "yearly",
      currency: "USD",
      addons: ["extra_portfolios", "api_access"],
    });
  });

  it("drops anything it does not know, never echoing it", () => {
    expect(
      parsePurchaseIntent({
        plan: "enterprise",
        interval: "week",
        currency: "EUR",
        addons: "../../admin,<script>,x",
      }),
    ).toEqual({ plan: null, interval: null, currency: null, addons: [] });
    expect(parsePurchaseIntent({ plan: ["terminal", "terminal-pro"] }).plan).toBeNull();
  });

  it("maps the sign-up pages' names onto the catalogue's keys", () => {
    // The sign-up pages' list called AI Plus "more-ai"; the catalogue's slugs read either way.
    expect(addonKeyOf("more-ai")).toBe("ai_plus");
    expect(addonKeyOf("ai-plus")).toBe("ai_plus");
    expect(addonKeyOf("trading-pack")).toBe("trading_pack");
    expect(addonKeyOf("Bad Key")).toBeNull();
  });

  it("writes the choice back as the sign-up pages write it", () => {
    expect(
      purchaseIntentQuery({
        plan: "desk",
        interval: "monthly",
        currency: "INR",
        addons: ["extra_portfolios"],
      }),
    ).toBe("?plan=terminal-pro&interval=month&currency=INR&addons=extra-portfolios");
  });
});

describe("the price list", () => {
  it("parses as the service sends it and keeps unknown fields out", () => {
    const parsed = accountApiPublicPricingSchema.parse({ ...publicPricing(), later: "field" });
    expect(parsed.plans.map((plan) => plan.name)).toEqual(["Terminal", "Terminal Pro"]);
    expect(parsed.plans[1]?.portfolios).toBe(10);
    expect(parsed.data_packs?.status).toBe("Available on request");
  });

  it("offers each plan only its own add-ons", () => {
    const pricing = publicPricing();
    expect(addonsForPlan(pricing, "pro").map((addon) => addon.key)).toEqual([
      "ai_plus",
      "extra_portfolios",
    ]);
    expect(addonsForPlan(pricing, "desk").map((addon) => addon.key)).toContain("trading_pack");
  });

  it("shows market data packs as available on request until one is on sale", () => {
    expect(dataPacksOnRequest(publicPricing())).toEqual({
      label: "Real-time exchange data",
      status: "Available on request",
      contactEmail: "founders@quantifyterminal.com",
    });
    const onSale = publicPricing({
      data_packs: {
        label: "Real-time exchange data",
        available: true,
        status: null,
        contact_email: "founders@quantifyterminal.com",
        keys: ["lse_pack"],
      },
    });
    expect(dataPacksOnRequest(onSale)).toBeNull();
    expect(dataPacksOnRequest(null)).toBeNull();
  });

  it("adds up a summary of price, GST and total from the service's numbers", () => {
    expect(
      purchaseSummary([
        { key: "desk", name: "Terminal Pro", price: 2_499_900, gst: 449_982, total: 2_949_882 },
        { key: "ai_plus", name: "AI Plus", price: 499_900, gst: 89_982, total: 589_882 },
      ]),
    ).toEqual({ price: 2_999_800, gst: 539_964, total: 3_539_764 });
  });
});

describe("the entitlements answer", () => {
  it("reads access, the tabs and the market data packs, and tolerates a service without them", () => {
    const base = {
      ok: true,
      correlation_id: "qt-ent",
      plan: "desk",
      entitlement_version: 3,
      features: {},
      generated_at: "2026-12-01T10:00:00Z",
      ttl_seconds: 300,
    };
    const parsed = accountApiEntitlementsSchema.safeParse({
      ...base,
      access: "trial",
      tabs: { theses: true, trade_desk: false },
      data_packs: { lse_realtime: false },
      addons: [],
    });
    expect(parsed.success).toBe(true);
    expect(accountApiEntitlementsSchema.safeParse(base).success).toBe(true);
    expect(accountApiEntitlementsSchema.safeParse({ ...base, access: "free" }).success).toBe(false);
  });
});

describe("the module matrix", () => {
  const document = adminCatalogue();
  const pro = document.plans.find((plan) => plan.plan === "pro")!;

  it("keeps the tabs out of the plan's value table", () => {
    expect(valueSettings(document).map((setting) => setting.key)).toEqual(["ai_chat"]);
    expect(matrixTabs(document).map((tab) => tab.id)).toEqual([
      "account",
      "dashboard",
      "theses",
      "trade_desk",
      "options_chain",
    ]);
  });

  it("sends a tab only where the box differs from the code, and keeps the plan's other values", () => {
    const parsed = parseModulesForm(
      form({ "tab:account": "on", "tab:dashboard": "on", "tab:theses": "on" }),
      document,
      pro,
    );
    expect(parsed).toEqual({ ok: true, overrides: { ai_chat: 500, "tab.theses": true } });
  });

  it("never lets Account be shut: it is where a plan is bought", () => {
    const parsed = parseModulesForm(form({ "tab:dashboard": "on" }), document, pro);
    expect(parsed.ok).toBe(false);
  });
});

describe("an add-on form", () => {
  const document = adminCatalogue();
  const common = {
    expectedRevision: "0",
    name: "LSE real-time",
    description: "Live London prices.",
    "plan:pro": "on",
    "plan:desk": "on",
    "price:INR:monthly": "1,500",
    sort: "80",
  };

  it("makes a market data pack that opens only its own switch, and not for sale before it is bought upstream", () => {
    const refused = parseAddonForm(
      form({
        ...common,
        new: "on",
        key: "lse_pack",
        kind: "data_pack",
        packId: "lse_realtime",
        offered: "on",
      }),
      document,
    );
    expect(refused).toMatchObject({ ok: false, field: "offered" });

    const made = parseAddonForm(
      form({ ...common, new: "on", key: "lse_pack", kind: "data_pack", packId: "lse_realtime" }),
      document,
    );
    expect(made).toEqual({
      ok: true,
      key: "lse_pack",
      expectedRevision: 0,
      reason: "",
      definition: {
        kind: "data_pack",
        name: "LSE real-time",
        description: "Live London prices.",
        plans: ["pro", "desk"],
        prices: { INR: { monthly: 150_000, yearly: null }, USD: { monthly: null, yearly: null } },
        razorpay_plan_ids: {},
        offered: false,
        owner_note: "",
        sort: 80,
        pack_id: "lse_realtime",
        bought_upstream: false,
        grants: { "data.pack.lse_realtime": true },
      },
    });
    const bought = parseAddonForm(
      form({
        ...common,
        new: "on",
        key: "lse_pack",
        kind: "data_pack",
        packId: "lse_realtime",
        boughtUpstream: "on",
        offered: "on",
        "razorpay:monthly_INR": "plan_LSEPACK00001",
      }),
      document,
    );
    expect(bought).toMatchObject({
      ok: true,
      definition: { offered: true, bought_upstream: true },
    });
  });

  it("refuses a key that exists for a new add-on, a kind changed on an old one, and a bad id", () => {
    expect(
      parseAddonForm(
        form({ ...common, new: "on", key: "ai_plus", kind: "feature", "grant:ai_chat": "5" }),
        document,
      ),
    ).toMatchObject({ ok: false, field: "key" });
    expect(
      parseAddonForm(
        form({ ...common, key: "trading_pack", kind: "feature", "grant:ai_chat": "5" }),
        document,
      ),
    ).toMatchObject({ ok: false, field: "kind" });
    expect(
      parseAddonForm(
        form({
          ...common,
          key: "trading_pack",
          expectedRevision: "1",
          kind: "module",
          "tab:trade_desk": "on",
          "razorpay:monthly_INR": "sub_123",
        }),
        document,
      ),
    ).toMatchObject({ ok: false, field: "razorpay:monthly_INR" });
  });

  it("reads what an allowance add-on adds by kind, and a module's tabs", () => {
    const ai = parseAddonForm(
      form({
        ...common,
        key: "ai_plus",
        kind: "feature",
        "grant:ai_chat": "1000",
        "grant:chat_model": "claude-opus",
        "grant:ai_daily_budget_usd": "10",
        "grant:api_access": "on",
      }),
      document,
    );
    expect(ai).toMatchObject({
      ok: true,
      definition: {
        grants: {
          ai_chat: 1000,
          chat_model: "claude-opus",
          ai_daily_budget_usd: "10",
          api_access: true,
        },
      },
    });
    const pack = parseAddonForm(
      form({
        ...common,
        key: "trading_pack",
        expectedRevision: "1",
        kind: "module",
        "tab:trade_desk": "on",
      }),
      document,
    );
    expect(pack).toMatchObject({ ok: true, definition: { grants: { "tab.trade_desk": true } } });
    expect(
      parseAddonForm(
        form({ ...common, key: "trading_pack", expectedRevision: "1", kind: "module" }),
        document,
      ),
    ).toMatchObject({ ok: false, field: "tabs" });
  });

  it("says what an add-on adds in one line", () => {
    const tabs = matrixTabs(document);
    expect(addonGives(document.addons![0]!.definition, tabs)).toBe(
      "+1,000 AI chat messages · Claude Opus for chat · +$10 of AI a day",
    );
    expect(addonGives(document.addons![1]!.definition, tabs)).toBe("Trade Desk");
  });
});

describe("a listing form and its prices", () => {
  it("reads prices in rupees and dollars before GST, as the smallest unit", () => {
    expect(minorUnits("24,999")).toBe(2_499_900);
    expect(minorUnits("29498.82")).toBe(2_949_882);
    expect(minorUnits("")).toBeNull();
    expect(minorUnits("-5")).toBe("invalid");
    expect(minorUnits("0")).toBe("invalid");
    expect(majorUnits(2_949_882)).toBe("29498.82");
    expect(majorUnits(1_400_000)).toBe("14000");
  });

  it("reads one feature per line and refuses too many", () => {
    const parsed = parseListingForm(
      form({
        plan: "desk",
        expectedRevision: "0",
        name: "Terminal Pro",
        features: "Everything in Terminal\n\n  Deep Research ({deep_research} runs / month)  ",
        "price:INR:monthly": "24999",
        "price:USD:monthly": "299",
      }),
    );
    expect(parsed).toMatchObject({
      ok: true,
      plan: "desk",
      definition: {
        features: ["Everything in Terminal", "Deep Research ({deep_research} runs / month)"],
        prices: {
          INR: { monthly: 2_499_900, yearly: null },
          USD: { monthly: 29_900, yearly: null },
        },
      },
    });
    expect(
      parseListingForm(
        form({
          plan: "desk",
          expectedRevision: "0",
          name: "X",
          features: Array(15).fill("line").join("\n"),
        }),
      ),
    ).toMatchObject({ ok: false, field: "features" });
    expect(
      parseListingForm(form({ plan: "free", expectedRevision: "0", name: "X" })),
    ).toMatchObject({
      ok: false,
      field: "plan",
    });
  });
});

describe("the admin plans document", () => {
  it("parses with the catalogue, and without it from an older service", () => {
    expect(accountApiAdminPlansSchema.safeParse(adminCatalogue()).success).toBe(true);
    const older = adminCatalogue();
    delete older.tabs;
    delete older.addons;
    delete older.listings;
    expect(accountApiAdminPlansSchema.safeParse(older).success).toBe(true);
  });
});
