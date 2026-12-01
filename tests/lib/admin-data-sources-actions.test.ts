/**
 * Changing the market data settings from /admin/data-sources: same origin first, only the Owner
 * with a fresh passkey proof, each form read strictly with a refusal marked on its own field,
 * whole sections built from the stored document rather than the form, "bought from Twelve
 * Data" written to the pack's add-on in the catalogue (the one record of it), and the service's
 * answers put in the console's own words.
 */
import type { AccountApiAdminPlans, AccountApiMe } from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";
import { INITIAL_DATA_SOURCES_EDIT_STATE } from "@/lib/admin/data-sources";

import { adminCatalogue } from "../fixtures/catalogue";
import { dataSourcesDocument } from "../fixtures/data-sources";

const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  fetchAccountApiMe: vi.fn(),
  fetchAccountApiAdminDataSources: vi.fn(),
  fetchAccountApiAdminPlans: vi.fn(),
  updateAccountApiAdminDataSourcesSettings: vi.fn(),
  updateAccountApiAdminDataSourcesPack: vi.fn(),
  updateAccountApiAddon: vi.fn(),
  getCurrentAssurance: vi.fn(),
  requireSameOriginServerAction: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerAzureClient: mocks.createServerAzureClient,
}));
vi.mock("@/lib/dal/assurance-guard", () => ({ getCurrentAssurance: mocks.getCurrentAssurance }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/security/action-origin", async () => {
  const actual = await vi.importActual<typeof import("@/lib/security/action-origin")>(
    "@/lib/security/action-origin",
  );
  return { ...actual, requireSameOriginServerAction: mocks.requireSameOriginServerAction };
});
vi.mock("@/lib/admin/account-api", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api");
  return {
    ...actual,
    fetchAccountApiMe: mocks.fetchAccountApiMe,
    fetchAccountApiAdminDataSources: mocks.fetchAccountApiAdminDataSources,
    fetchAccountApiAdminPlans: mocks.fetchAccountApiAdminPlans,
    updateAccountApiAdminDataSourcesSettings: mocks.updateAccountApiAdminDataSourcesSettings,
    updateAccountApiAdminDataSourcesPack: mocks.updateAccountApiAdminDataSourcesPack,
    updateAccountApiAddon: mocks.updateAccountApiAddon,
  };
});

import {
  setDataSourcesPackBought,
  updateDataSourcesPack,
  updateDataSourcesSettings,
} from "@/app/admin/data-sources/actions";
import { AccountApiRequestError } from "@/lib/admin/account-api";
import { SameOriginActionError } from "@/lib/security/action-origin";

function person(capabilities: string[], role: "owner" | "admin" = "owner"): AccountApiMe {
  return {
    ok: true,
    correlation_id: "qt-me",
    user: {
      user_id: "4c7715ea-9ae3-4abd-b2f7-2d2c9a037d9b",
      email: `${role}@example.test`,
      is_active: true,
    },
    role: {
      effective: role,
      database: role,
      legacy: null,
      mismatch: "missing-in-legacy",
      break_glass: false,
    },
    capabilities,
    environment: "production",
  };
}

const owner = person(["account:read-any", "secrets:read", "plans:write"]);
const admin = person(["account:read-any", "secrets:read"], "admin");

const fresh: AssuranceState = {
  verifiedTotpFactors: [],
  unverifiedTotpFactorIds: [],
  currentLevel: "aal2",
  requiredLevel: "aal2",
  mfaEnrolled: true,
  challengeRequired: false,
  levelReadable: true,
  factorsReadable: true,
};

function limitsForm(overrides: Record<string, string> = {}): FormData {
  const data = new FormData();
  data.set("form", "limits");
  data.set("expectedRevision", "3");
  const limits = dataSourcesDocument().limits;
  for (const [key, value] of Object.entries(limits)) data.set(`limit:${key}`, String(value));
  for (const [key, value] of Object.entries(overrides)) data.set(key, value);
  return data;
}

function refused(status: number, details: Record<string, unknown> = {}) {
  return new AccountApiRequestError({
    status,
    code: "refused",
    message: "the service's own words, which must not reach the page",
    correlationId: null,
    details,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireSameOriginServerAction.mockResolvedValue(undefined);
  mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "token" });
  mocks.fetchAccountApiMe.mockResolvedValue(owner);
  mocks.getCurrentAssurance.mockResolvedValue(fresh);
  mocks.fetchAccountApiAdminDataSources.mockResolvedValue(dataSourcesDocument());
  mocks.updateAccountApiAdminDataSourcesSettings.mockResolvedValue(dataSourcesDocument());
  mocks.updateAccountApiAdminDataSourcesPack.mockResolvedValue(dataSourcesDocument());
});

describe("the market data settings", () => {
  it("sends the limits with the revision the form was drawn from", async () => {
    const result = await updateDataSourcesSettings(
      INITIAL_DATA_SOURCES_EDIT_STATE,
      limitsForm({ "limit:account_credits_per_minute": "800", reason: " more  for desks " }),
    );
    expect(result).toMatchObject({ status: "success", form: "limits" });
    const [, body, options] = mocks.updateAccountApiAdminDataSourcesSettings.mock.calls[0]!;
    expect(body).toMatchObject({
      expected_revision: 3,
      reason: "more for desks",
      settings: { limits: { account_credits_per_minute: 800, nearly_full_percent: 85 } },
    });
    expect(Object.keys(body.settings)).toEqual(["limits"]);
    expect(options.idempotencyKey).toMatch(/^portal-/u);
  });

  it("refuses a limit out of the service's range on that field alone, before sending", async () => {
    const result = await updateDataSourcesSettings(
      INITIAL_DATA_SOURCES_EDIT_STATE,
      limitsForm({ "limit:account_credits_per_minute": "50" }),
    );
    expect(result).toEqual({
      status: "error",
      message: "Enter one account's share from 100 to 100,000.",
      field: "limit:account_credits_per_minute",
      form: "limits",
    });
    expect(mocks.updateAccountApiAdminDataSourcesSettings).not.toHaveBeenCalled();
  });

  it("builds the plan from the stored markets, never from markets the form invents", async () => {
    const document = dataSourcesDocument();
    const data = new FormData();
    data.set("form", "plan");
    data.set("expectedRevision", "3");
    data.set("planName", "Enterprise");
    data.set("apiCreditsPerMinute", "10946");
    data.set("streamSymbols", "10000");
    data.set("dailyCreditLimit", "");
    data.set("distribution", "on");
    document.plan.markets.forEach((market, index) => {
      data.set(`market:${index}:mics`, market.mics.join(", "));
      data.set(`market:${index}:state`, market.freshness.state);
      data.set(`market:${index}:delay`, String(market.freshness.delay_minutes ?? ""));
    });
    data.set("market:9:mics", "XXXX");
    data.set("other:state", "eod");
    for (const asset of Object.keys(document.plan.assets)) {
      data.set(`asset:${asset}:state`, asset === "commodities" ? "realtime" : "eod");
    }
    const result = await updateDataSourcesSettings(INITIAL_DATA_SOURCES_EDIT_STATE, data);
    expect(result.status).toBe("success");
    const plan = mocks.updateAccountApiAdminDataSourcesSettings.mock.calls[0]![1].settings.plan;
    expect(plan).toMatchObject({
      name: "Enterprise",
      api_credits_per_minute: 10946,
      stream_symbols: 10000,
      daily_credit_limit: null,
      distribution: true,
    });
    expect(plan.markets.map((market: { market: string }) => market.market)).toEqual([
      "US",
      "EU",
      "AU",
    ]);
    expect(plan.assets.commodities).toEqual({ state: "realtime" });
  });

  it("confirms one index and sends the rest of the table as stored", async () => {
    const data = new FormData();
    data.set("form", "index");
    data.set("expectedRevision", "3");
    data.set("symbol", "^GSPC");
    data.set("vendorSymbol", "SPX");
    data.set("confirmed", "yes");
    await updateDataSourcesSettings(INITIAL_DATA_SOURCES_EDIT_STATE, data);
    const indices =
      mocks.updateAccountApiAdminDataSourcesSettings.mock.calls[0]![1].settings.symbology.indices;
    expect(indices["^GSPC"].confirmed).toBe(true);
    expect(indices["^VIX"].confirmed).toBe(false);
    expect(Object.keys(indices)).toHaveLength(6);
  });

  it("is the Owner's alone, and needs a fresh passkey", async () => {
    mocks.fetchAccountApiMe.mockResolvedValue(admin);
    expect(
      await updateDataSourcesSettings(INITIAL_DATA_SOURCES_EDIT_STATE, limitsForm()),
    ).toMatchObject({
      status: "error",
      message: "Only the Owner can change the market data settings.",
    });
    mocks.fetchAccountApiMe.mockResolvedValue(owner);
    mocks.getCurrentAssurance.mockResolvedValue({
      ...fresh,
      passkey: { required: true, fresh: false },
    });
    expect(
      await updateDataSourcesSettings(INITIAL_DATA_SOURCES_EDIT_STATE, limitsForm()),
    ).toMatchObject({
      status: "error",
      message: "Confirm with your passkey before changing the market data settings.",
    });
    expect(mocks.updateAccountApiAdminDataSourcesSettings).not.toHaveBeenCalled();
  });

  it("checks the origin before it reads anything", async () => {
    mocks.requireSameOriginServerAction.mockRejectedValue(new SameOriginActionError());
    const result = await updateDataSourcesSettings(INITIAL_DATA_SOURCES_EDIT_STATE, limitsForm());
    expect(result.status).toBe("error");
    expect(mocks.createServerAzureClient).not.toHaveBeenCalled();
    expect(mocks.fetchAccountApiMe).not.toHaveBeenCalled();
  });

  it("puts the service's refusals in the console's words", async () => {
    mocks.updateAccountApiAdminDataSourcesSettings.mockRejectedValueOnce(refused(409));
    expect(
      await updateDataSourcesSettings(INITIAL_DATA_SOURCES_EDIT_STATE, limitsForm()),
    ).toMatchObject({
      status: "conflict",
    });
    mocks.updateAccountApiAdminDataSourcesSettings.mockRejectedValueOnce(
      refused(400, { "limits.background_percent": "expected 0 to 100" }),
    );
    const refusal = await updateDataSourcesSettings(INITIAL_DATA_SOURCES_EDIT_STATE, limitsForm());
    expect(refusal).toMatchObject({
      field: "limit:background_percent",
      message: "Enter background refreshes from 0 to 100.",
    });
    expect(JSON.stringify(refusal)).not.toContain("service's own words");
  });
});

describe("market data packs", () => {
  function packForm(overrides: Record<string, string> = {}): FormData {
    const data = new FormData();
    data.set("new", "on");
    data.set("packId", "lse_level2");
    data.set("name", "London depth");
    data.set("expectedRevision", "3");
    data.set("dataset:quotes", "on");
    data.set("mics", "xlon");
    for (const [key, value] of Object.entries(overrides)) data.set(key, value);
    return data;
  }

  it("makes a pack that says what it opens, and never whether it is bought", async () => {
    const result = await updateDataSourcesPack(INITIAL_DATA_SOURCES_EDIT_STATE, packForm());
    expect(result.status).toBe("success");
    const [, packId, body] = mocks.updateAccountApiAdminDataSourcesPack.mock.calls[0]!;
    expect(packId).toBe("lse_level2");
    expect(body.pack).toEqual({
      name: "London depth",
      description: "",
      unlocks: [{ datasets: ["quotes"], mics: ["XLON"] }],
    });
    expect(body.pack).not.toHaveProperty("bought_upstream");
  });

  it("refuses a pack id that is taken, and venues that are not MICs, on their fields", async () => {
    expect(
      await updateDataSourcesPack(
        INITIAL_DATA_SOURCES_EDIT_STATE,
        packForm({ packId: "nse_realtime" }),
      ),
    ).toMatchObject({ field: "packId" });
    expect(
      await updateDataSourcesPack(INITIAL_DATA_SOURCES_EDIT_STATE, packForm({ mics: "LONDON" })),
    ).toMatchObject({ field: "mics", message: "LONDON is not a four-character MIC." });
    expect(mocks.updateAccountApiAdminDataSourcesPack).not.toHaveBeenCalled();
  });

  function boughtForm(bought: "yes" | "no"): FormData {
    const data = new FormData();
    data.set("packId", "nse_realtime");
    data.set("bought", bought);
    return data;
  }

  function catalogueWithPack(offered: boolean): AccountApiAdminPlans {
    const catalogue = adminCatalogue();
    catalogue.addons = [
      ...(catalogue.addons ?? []),
      {
        key: "nse_realtime",
        product: "addon:nse_realtime",
        revision: 4,
        is_default: false,
        purchasable: offered,
        definition: {
          kind: "data_pack",
          name: "India real-time (NSE)",
          description: "",
          grants: { "data.pack.nse_realtime": true },
          plans: ["pro", "desk"],
          prices: { INR: { monthly: 299_900, yearly: null }, USD: { monthly: null, yearly: null } },
          razorpay_plan_ids: {},
          offered,
          sort: 80,
          pack_id: "nse_realtime",
          bought_upstream: offered,
        },
      },
    ];
    return catalogue;
  }

  it("marks a pack bought on its add-on in the catalogue, at that add-on's revision", async () => {
    mocks.fetchAccountApiAdminPlans.mockResolvedValue(catalogueWithPack(false));
    const result = await setDataSourcesPackBought(
      INITIAL_DATA_SOURCES_EDIT_STATE,
      boughtForm("yes"),
    );
    expect(result).toMatchObject({ status: "success", form: "bought:nse_realtime" });
    const [, key, body] = mocks.updateAccountApiAddon.mock.calls[0]!;
    expect(key).toBe("nse_realtime");
    expect(body.expected_revision).toBe(4);
    expect(body.definition).toMatchObject({
      bought_upstream: true,
      offered: false,
      pack_id: "nse_realtime",
    });
  });

  it("takes a pack off sale when the mark is taken off", async () => {
    mocks.fetchAccountApiAdminPlans.mockResolvedValue(catalogueWithPack(true));
    await setDataSourcesPackBought(INITIAL_DATA_SOURCES_EDIT_STATE, boughtForm("no"));
    expect(mocks.updateAccountApiAddon.mock.calls[0]![2].definition).toMatchObject({
      bought_upstream: false,
      offered: false,
    });
  });

  it("says so when no add-on sells the pack yet", async () => {
    mocks.fetchAccountApiAdminPlans.mockResolvedValue(adminCatalogue());
    const result = await setDataSourcesPackBought(
      INITIAL_DATA_SOURCES_EDIT_STATE,
      boughtForm("yes"),
    );
    expect(result.status).toBe("error");
    expect(result.message).toMatch(/No add-on sells India real-time \(NSE\) yet/u);
    expect(mocks.updateAccountApiAddon).not.toHaveBeenCalled();
  });
});
