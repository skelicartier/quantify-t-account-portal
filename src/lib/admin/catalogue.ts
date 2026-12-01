/**
 * The catalogue on /admin/plans: the module matrix (which plan opens which desktop tab), the
 * add-ons and each plan's listing, and the strict reading of the Owner's forms for them.
 *
 * Every value is the Account API's (`GET admin/plans`); the service checks each edit again.
 * Nothing here decides what an account gets: it names things and reads forms.
 */
import type {
  AccountApiAdminPlan,
  AccountApiAdminPlans,
  AccountApiAdminPlanSetting,
  AccountApiCatalogueAddon,
  AccountApiPlanValue,
  AddonKind,
} from "@/lib/admin/account-api";
import { featureLabel, isFeatureKey, modelLabel } from "@/lib/admin/plan-catalogue";

export const TAB_PREFIX = "tab.";
export const DATA_PACK_PREFIX = "data.pack.";
export const ADDON_KEY = /^[a-z][a-z0-9_]{2,19}$/u;
export const PACK_ID = /^[a-z][a-z0-9_]{1,29}$/u;
const RAZORPAY_PLAN_ID = /^plan_[A-Za-z0-9]{6,40}$/u;
export const CATALOGUE_PLANS = ["pro", "desk", "teams"] as const;
export const SOLD_PLANS = ["pro", "desk"] as const;
export const CURRENCIES = ["INR", "USD"] as const;
export const INTERVALS = ["monthly", "yearly"] as const;
export const NAME_MAX = 60;
export const LINE_MAX = 200;
export const NOTE_MAX = 300;
export const FEATURE_MAX = 160;
export const FEATURES_MAX = 14;

/** The add-on kinds as the editor names them. */
export const KIND_LABELS: Record<AddonKind, string> = {
  feature: "Allowance or switch",
  module: "Module (desktop tabs)",
  data_pack: "Market data pack",
};

/** What an add-on of kind `feature` may add, in the order the editor lists them. */
export const ADDON_QUANTITIES = [
  "ai_chat",
  "deep_research",
  "portfolios",
  "watchlists",
  "tracked_symbols",
  "saved_screens",
  "pulse_universe",
  "history_years",
] as const;
export const ADDON_SWITCHES = ["api_access", "export", "point_in_time", "intelligence"] as const;
export const ADDON_MODELS = ["chat_model", "research_model"] as const;
export const ADDON_BUDGET = "ai_daily_budget_usd";

export function isTabSetting(setting: Pick<AccountApiAdminPlanSetting, "key" | "group">): boolean {
  return setting.group === "tab" || setting.key.startsWith(TAB_PREFIX);
}

/** The settings that are not the module matrix: they keep the plan table and editor. */
export function valueSettings(document: Pick<AccountApiAdminPlans, "settings">) {
  return document.settings.filter((setting) => !isTabSetting(setting));
}

export type MatrixTab = { id: string; name: string; feature: string; always: boolean };

/** The matrix's rows: every desktop tab, in the order the service lists them. */
export function matrixTabs(document: AccountApiAdminPlans): MatrixTab[] {
  if (document.tabs && document.tabs.length > 0) return document.tabs;
  return document.settings.filter(isTabSetting).map((setting) => {
    const id = setting.tab_id ?? setting.key.slice(TAB_PREFIX.length);
    return { id, name: setting.label ?? id, feature: setting.key, always: id === "account" };
  });
}

/** The add-ons that open a tab, by name, for the matrix's last column. */
export function addonsOpening(document: AccountApiAdminPlans, feature: string): string[] {
  return (document.addons ?? [])
    .filter((entry) => entry.definition.grants[feature] === true)
    .map((entry) => entry.definition.name);
}

export function tabOpen(plan: AccountApiAdminPlan, feature: string): boolean {
  return plan.effective[feature] === true;
}

function changed(plan: AccountApiAdminPlan, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(plan.overrides, key);
}

/** The plan's stored changes to the module matrix, kept when its other values are saved. */
export function tabOverrides(plan: AccountApiAdminPlan): Record<string, AccountApiPlanValue> {
  return Object.fromEntries(
    Object.entries(plan.overrides).filter(([key]) => key.startsWith(TAB_PREFIX)),
  );
}

/** The plan's stored changes to everything but the matrix, kept when the matrix is saved. */
export function valueOverrides(plan: AccountApiAdminPlan): Record<string, AccountApiPlanValue> {
  return Object.fromEntries(
    Object.entries(plan.overrides).filter(([key]) => !key.startsWith(TAB_PREFIX)),
  );
}

export type ParsedModules =
  { ok: true; overrides: Record<string, AccountApiPlanValue> } | { ok: false; message: string };

/**
 * The overrides a modules form asks for: the plan's other stored changes as they are, and a
 * tab switch wherever the box differs from the code's default. A box left at its default is no
 * change, so a tab put back the way the code has it is reset rather than pinned.
 */
export function parseModulesForm(
  formData: FormData,
  document: AccountApiAdminPlans,
  plan: AccountApiAdminPlan,
): ParsedModules {
  const overrides: Record<string, AccountApiPlanValue> = { ...valueOverrides(plan) };
  for (const tab of matrixTabs(document)) {
    const values = formData.getAll(`tab:${tab.id}`);
    if (values.length > 1 || (values.length === 1 && values[0] !== "on")) {
      return { ok: false, message: `Choose on or off for ${tab.name}.` };
    }
    const open = values.length === 1;
    if (tab.always && !open) {
      return {
        ok: false,
        message: `${tab.name} stays open on every plan: it is where a plan is bought.`,
      };
    }
    if (open !== (plan.defaults[tab.feature] === true)) overrides[tab.feature] = open;
  }
  return { ok: true, overrides };
}

/** How many tabs a plan opens now, and how many differ from the code. */
export function matrixCounts(document: AccountApiAdminPlans, plan: AccountApiAdminPlan) {
  const tabs = matrixTabs(document);
  return {
    open: tabs.filter((tab) => tabOpen(plan, tab.feature)).length,
    changed: tabs.filter((tab) => changed(plan, tab.feature)).length,
  };
}

// --------------------------------------------------------------- money

/** Whole units with up to two decimals ("4999", "4,999.50"), as the smallest unit; null for empty. */
export function minorUnits(raw: string): number | null | "invalid" {
  const text = raw.trim().replaceAll(",", "");
  if (!text) return null;
  if (!/^\d{1,9}(\.\d{1,2})?$/u.test(text)) return "invalid";
  const [whole, fraction = ""] = text.split(".");
  const value = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return value > 0 ? value : "invalid";
}

/** The smallest unit as the form shows it: "4999", or "4999.5" with paise. */
export function majorUnits(amount: number | null | undefined): string {
  if (amount === null || amount === undefined) return "";
  const whole = Math.trunc(amount / 100);
  const rest = amount % 100;
  return rest === 0 ? String(whole) : `${whole}.${String(rest).padStart(2, "0")}`;
}

type PriceTable = Record<"INR" | "USD", Record<"monthly" | "yearly", number | null>>;

function readPrices(formData: FormData): { ok: true; prices: PriceTable } | FormRefusal {
  const prices: PriceTable = {
    INR: { monthly: null, yearly: null },
    USD: { monthly: null, yearly: null },
  };
  for (const currency of CURRENCIES) {
    for (const interval of INTERVALS) {
      const field = `price:${currency}:${interval}`;
      const value = minorUnits(String(formData.get(field) ?? ""));
      if (value === "invalid") {
        return refusal(
          field,
          `Enter the ${interval} ${currency} price in ${currency === "INR" ? "rupees" : "dollars"} before GST, or leave it empty.`,
        );
      }
      prices[currency][interval] = value;
    }
  }
  return { ok: true, prices };
}

// --------------------------------------------------------------- the forms

export type FormRefusal = { ok: false; field: string; message: string };

function refusal(field: string, message: string): FormRefusal {
  return { ok: false, field, message };
}

function text(formData: FormData, name: string, maximum: number): string | FormRefusal {
  const values = formData.getAll(name);
  if (values.length > 1) return refusal(name, "Send one value.");
  const value = values[0];
  if (value !== undefined && typeof value !== "string") return refusal(name, "Send text.");
  const cleaned = String(value ?? "")
    .replace(/\s+/gu, " ")
    .trim();
  if (cleaned.length > maximum) return refusal(name, `Keep it to ${maximum} characters or fewer.`);
  return cleaned;
}

function isRefusal(value: unknown): value is FormRefusal {
  return typeof value === "object" && value !== null && (value as FormRefusal).ok === false;
}

function revision(formData: FormData): number | null {
  const raw = String(formData.get("expectedRevision") ?? "").trim();
  return /^\d{1,9}$/u.test(raw) ? Number(raw) : null;
}

export type ParsedAddon =
  | {
      ok: true;
      key: string;
      expectedRevision: number;
      definition: Record<string, unknown>;
      reason: string;
    }
  | FormRefusal;

/**
 * An add-on form, read strictly: the add-on is named by its key, which for an existing one must
 * be one the service listed and for a new one must not be; its kind decides what it adds. A
 * market data pack adds only `data.pack.<pack_id>` and cannot be offered before it is marked
 * bought from the vendor; the service checks both again.
 */
export function parseAddonForm(formData: FormData, document: AccountApiAdminPlans): ParsedAddon {
  const key = String(formData.get("key") ?? "")
    .trim()
    .toLowerCase();
  if (!ADDON_KEY.test(key)) {
    return refusal(
      "key",
      "Give the add-on a key of 3 to 20 lower-case letters, digits and underscores, starting with a letter.",
    );
  }
  const expectedRevision = revision(formData);
  if (expectedRevision === null) return refusal("key", "Reload the page and try again.");
  const existing = (document.addons ?? []).find((entry) => entry.key === key);
  const isNew = formData.get("new") === "on";
  if (isNew && existing)
    return refusal("key", "An add-on with that key exists. Choose another key.");
  if (!isNew && !existing) return refusal("key", "Choose one of the add-ons.");
  const kindRaw = String(formData.get("kind") ?? existing?.definition.kind ?? "feature");
  if (kindRaw !== "feature" && kindRaw !== "module" && kindRaw !== "data_pack") {
    return refusal("kind", "Choose what kind of add-on this is.");
  }
  const kind = kindRaw as AddonKind;
  if (existing && existing.definition.kind !== kind) {
    return refusal("kind", "An add-on keeps its kind. Make a new one for another kind.");
  }

  const name = text(formData, "name", NAME_MAX);
  if (isRefusal(name)) return name;
  if (!name) return refusal("name", "Give the add-on a name.");
  const description = text(formData, "description", LINE_MAX);
  if (isRefusal(description)) return description;
  const ownerNote = text(formData, "ownerNote", NOTE_MAX);
  if (isRefusal(ownerNote)) return ownerNote;
  const reason = text(formData, "reason", 200);
  if (isRefusal(reason)) return reason;

  const plans = CATALOGUE_PLANS.filter((plan) => formData.get(`plan:${plan}`) === "on");
  if (plans.length === 0) return refusal("plans", "Offer it on at least one plan.");

  const prices = readPrices(formData);
  if (!prices.ok) return prices;

  const razorpayPlanIds: Record<string, string> = {};
  for (const interval of INTERVALS) {
    for (const currency of CURRENCIES) {
      const slot = `${interval}_${currency}`;
      const value = String(formData.get(`razorpay:${slot}`) ?? "").trim();
      if (!value) continue;
      if (!RAZORPAY_PLAN_ID.test(value)) {
        return refusal(`razorpay:${slot}`, "A Razorpay plan id starts with plan_.");
      }
      if (prices.prices[currency][interval] === null) {
        return refusal(
          `razorpay:${slot}`,
          `Set the ${interval} ${currency} price before its Razorpay plan.`,
        );
      }
      razorpayPlanIds[slot] = value;
    }
  }

  const offered = formData.get("offered") === "on";
  const sortRaw = String(formData.get("sort") ?? "100").trim();
  if (!/^\d{1,3}$/u.test(sortRaw)) return refusal("sort", "Enter a position from 0 to 999.");

  const definition: Record<string, unknown> = {
    kind,
    name,
    description,
    plans,
    prices: prices.prices,
    razorpay_plan_ids: razorpayPlanIds,
    offered,
    owner_note: ownerNote,
    sort: Number(sortRaw),
  };

  if (kind === "data_pack") {
    const packId = String(formData.get("packId") ?? "")
      .trim()
      .toLowerCase();
    if (!PACK_ID.test(packId)) {
      return refusal(
        "packId",
        "Give the pack an id of 2 to 30 lower-case letters, digits and underscores, starting with a letter.",
      );
    }
    const boughtUpstream = formData.get("boughtUpstream") === "on";
    if (offered && !boughtUpstream) {
      return refusal(
        "offered",
        "Mark the pack as bought from the data vendor before offering it for sale.",
      );
    }
    definition.pack_id = packId;
    definition.bought_upstream = boughtUpstream;
    definition.grants = { [`${DATA_PACK_PREFIX}${packId}`]: true };
  } else if (kind === "module") {
    const grants: Record<string, boolean> = {};
    for (const tab of matrixTabs(document)) {
      if (formData.get(`tab:${tab.id}`) === "on") grants[tab.feature] = true;
    }
    if (Object.keys(grants).length === 0) return refusal("tabs", "Choose the tabs it opens.");
    definition.grants = grants;
  } else {
    const grants: Record<string, number | boolean | string> = {};
    for (const feature of ADDON_QUANTITIES) {
      const raw = String(formData.get(`grant:${feature}`) ?? "").trim();
      if (!raw) continue;
      if (!/^\d{1,7}$/u.test(raw) || Number(raw) < 1) {
        return refusal(
          `grant:${feature}`,
          `Enter how many more ${grantLabel(feature)}, or leave it empty.`,
        );
      }
      grants[feature] = Number(raw);
    }
    for (const feature of ADDON_SWITCHES) {
      if (formData.get(`grant:${feature}`) === "on") grants[feature] = true;
    }
    const models = new Set(document.models);
    for (const key of ADDON_MODELS) {
      const raw = String(formData.get(`grant:${key}`) ?? "").trim();
      if (!raw) continue;
      if (!models.has(raw)) return refusal(`grant:${key}`, "Choose one of the models.");
      grants[key] = raw;
    }
    const budget = String(formData.get(`grant:${ADDON_BUDGET}`) ?? "").trim();
    if (budget) {
      if (
        !/^\d{1,3}(\.\d{1,2})?$/u.test(budget) ||
        Number(budget) <= 0 ||
        Number(budget) > document.ai_daily_budget_ceiling_usd
      ) {
        return refusal(
          `grant:${ADDON_BUDGET}`,
          `Enter the extra US dollars a day, more than 0 and at most ${document.ai_daily_budget_ceiling_usd}.`,
        );
      }
      grants[ADDON_BUDGET] = budget;
    }
    if (Object.keys(grants).length === 0) {
      return refusal("grants", "Choose at least one thing the add-on adds.");
    }
    definition.grants = grants;
  }
  return { ok: true, key, expectedRevision, definition, reason };
}

export type ParsedListing =
  | {
      ok: true;
      plan: (typeof CATALOGUE_PLANS)[number];
      expectedRevision: number;
      definition: Record<string, unknown>;
      reason: string;
    }
  | FormRefusal;

/** A plan's listing form: what the plan is sold as. Features are one per line. */
export function parseListingForm(formData: FormData): ParsedListing {
  const plan = String(formData.get("plan") ?? "").trim();
  if (!(CATALOGUE_PLANS as readonly string[]).includes(plan)) {
    return refusal("plan", "Choose one of the plans.");
  }
  const expectedRevision = revision(formData);
  if (expectedRevision === null) return refusal("plan", "Reload the page and try again.");
  const fields: Record<string, string> = {};
  for (const [name, maximum] of [
    ["name", NAME_MAX],
    ["audience", LINE_MAX],
    ["tagline", LINE_MAX],
    ["badge", 30],
    ["cta", 40],
    ["note", LINE_MAX],
    ["reason", 200],
  ] as const) {
    const value = text(formData, name, maximum);
    if (isRefusal(value)) return value;
    fields[name] = value;
  }
  if (!fields.name) return refusal("name", "Give the plan a name.");
  const features = String(formData.get("features") ?? "")
    .split(/\r?\n/u)
    .map((line) => line.replace(/\s+/gu, " ").trim())
    .filter(Boolean);
  if (features.length > FEATURES_MAX) {
    return refusal("features", `List at most ${FEATURES_MAX} lines.`);
  }
  const long = features.find((line) => line.length > FEATURE_MAX);
  if (long) return refusal("features", `Keep each line to ${FEATURE_MAX} characters or fewer.`);
  const prices = readPrices(formData);
  if (!prices.ok) return prices;
  return {
    ok: true,
    plan: plan as (typeof CATALOGUE_PLANS)[number],
    expectedRevision,
    reason: fields.reason ?? "",
    definition: {
      name: fields.name,
      audience: fields.audience,
      tagline: fields.tagline,
      badge: fields.badge,
      features,
      cta: fields.cta,
      note: fields.note,
      prices: prices.prices,
    },
  };
}

// --------------------------------------------------------------- words

/** What an add-on adds, as the editor and the add-on table say it after "More" or "+1,000". */
const GRANT_LABELS: Record<string, string> = {
  ai_chat: "AI chat messages",
  deep_research: "Deep Research runs",
  portfolios: "portfolios",
  watchlists: "watchlists",
  tracked_symbols: "tracked symbols",
  saved_screens: "saved screens",
  pulse_universe: "Pulse symbols",
  history_years: "years of history",
  api_access: "API access",
  export: "export",
  point_in_time: "point-in-time data",
  intelligence: "model-assisted intelligence",
  chat_model: "Chat model",
  research_model: "Research model",
  ai_daily_budget_usd: "AI spend a day",
};

export function grantLabel(key: string): string {
  if (GRANT_LABELS[key]) return GRANT_LABELS[key];
  if (isFeatureKey(key)) return featureLabel(key);
  return key;
}

/** What an add-on adds, in a line: "+1,000 AI chat · Claude Opus for chat · Trade Desk, Algo Trading". */
export function addonGives(
  definition: Pick<AccountApiCatalogueAddon, "grants" | "kind" | "pack_id">,
  tabs: readonly MatrixTab[],
): string {
  const names = new Map(tabs.map((tab) => [tab.feature, tab.name]));
  const parts: string[] = [];
  const opened: string[] = [];
  for (const [key, value] of Object.entries(definition.grants)) {
    if (key.startsWith(TAB_PREFIX)) {
      if (value === true) opened.push(names.get(key) ?? key.slice(TAB_PREFIX.length));
    } else if (key.startsWith(DATA_PACK_PREFIX)) {
      parts.push(`Data pack ${key.slice(DATA_PACK_PREFIX.length)}`);
    } else if (key === "chat_model" || key === "research_model") {
      parts.push(`${modelLabel(String(value))} for ${key === "chat_model" ? "chat" : "research"}`);
    } else if (key === ADDON_BUDGET) {
      parts.push(`+$${String(value)} of AI a day`);
    } else if (value === true) {
      parts.push(isFeatureKey(key) ? featureLabel(key) : grantLabel(key));
    } else if (typeof value === "number") {
      parts.push(`+${new Intl.NumberFormat("en").format(value)} ${grantLabel(key)}`);
    } else if (value === null) {
      parts.push(`Unlimited ${grantLabel(key)}`);
    }
  }
  if (opened.length > 0) parts.push(opened.join(", "));
  return parts.join(" · ") || "Nothing";
}
