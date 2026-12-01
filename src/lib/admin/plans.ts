import type { AccountApiAdminPlanSetting, AccountApiPlanValue } from "@/lib/admin/account-api";
import { featureLabel, isFeatureKey, modelLabel } from "@/lib/admin/plan-catalogue";

/**
 * The plan editor's vocabulary and its form parsing.
 *
 * What a plan grants is the Account API's (`GET admin/plans`): its values, the code's
 * defaults and the kind, unit and range of every value all come from there, so this file
 * holds no number of its own. It names things and reads a submitted form strictly.
 */

export const TRIAL_KEY = "trial";

const VALUE_LABELS: Record<string, string> = {
  chat_model: "Chat model",
  research_model: "Research model",
  ai_daily_budget_usd: "AI spend a day",
};

const VALUE_NOTES: Record<string, string> = {
  chat_model: "The model every chat turn on this plan is served by.",
  research_model: "The model a Deep Research report runs on.",
  ai_daily_budget_usd:
    "The most one account's AI may cost in a day. The gateway stops calls past it until midnight UTC.",
};

const TRIAL_LABELS: Record<string, string> = {
  plan: "Trial plan",
  days: "Trial length",
  deep_research_cap: "Deep Research during a trial",
};

const TRIAL_NOTES: Record<string, string> = {
  plan: "The plan a trial grants. The account returns to its own plan when the trial ends.",
  days: "The length the console offers when a trial is granted from a user's page.",
  deep_research_cap:
    "Reports a month while on trial, held below the trial plan's own allowance. Unlimited leaves the plan's.",
};

/** A setting's name as a person reads it. */
export function settingLabel(key: string): string {
  if (VALUE_LABELS[key]) return VALUE_LABELS[key];
  if (isFeatureKey(key)) return featureLabel(key);
  return key;
}

export function settingNote(key: string): string {
  return VALUE_NOTES[key] ?? "";
}

export function trialLabel(key: string): string {
  return TRIAL_LABELS[key] ?? key;
}

export function trialNote(key: string): string {
  return TRIAL_NOTES[key] ?? "";
}

/** Dollars and cents, for a day's AI budget or a month's spend. */
export function formatUsd(value: number | null | undefined, places = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "Not recorded";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: places,
    maximumFractionDigits: Math.max(places, 2),
  }).format(value);
}

/** One plan value in words: "300 messages a month", "Unlimited", "On", "Claude Sonnet", "$5.00 a day". */
export function formatPlanValue(
  setting: Pick<AccountApiAdminPlanSetting, "kind" | "unit">,
  value: AccountApiPlanValue | undefined,
): string {
  if (value === undefined) return "Not published";
  switch (setting.kind) {
    case "switch":
      return value === true ? "On" : "Off";
    case "model":
      return modelLabel(typeof value === "string" ? value : "");
    case "budget":
      return typeof value === "number" ? `${formatUsd(value)} a day` : "Not published";
    default:
      if (value === null) return "Unlimited";
      if (typeof value !== "number") return "Not published";
      return `${new Intl.NumberFormat("en").format(value)}${setting.unit ? ` ${setting.unit}` : ""}`;
  }
}

/** The trial's three values in words. */
export function formatTrialValue(key: string, value: AccountApiPlanValue | undefined): string {
  if (value === undefined) return "Not published";
  if (key === "plan") return typeof value === "string" ? formatPlanName(value) : "Not published";
  if (key === "days") return typeof value === "number" ? `${value} days` : "Not published";
  if (value === null) return "Unlimited";
  return typeof value === "number" ? `${value} reports a month` : "Not published";
}

export function formatPlanName(plan: string): string {
  // The plans as they are sold; the keys stay as they were (30 Nov 2026).
  const names: Record<string, string> = {
    free: "No plan",
    pro: "Terminal",
    desk: "Terminal Pro",
    teams: "Enterprise",
    trial: "Trial",
  };
  return names[plan] ?? plan;
}

export type ParsedPlanForm =
  | { ok: true; overrides: Record<string, number | boolean | string | null> }
  | { ok: false; key: string; message: string };

const WHOLE = /^\d{1,7}$/u;
const DOLLARS = /^\d{1,3}(\.\d{1,2})?$/u;

/**
 * The overrides a submitted plan form asks for, read strictly against the settings the
 * service published.
 *
 * Each setting sends `mode:<key>`: `default` (leave it to the code, which is how "reset to
 * default" is said), `unlimited` (where the setting has one) or `set`, with its value in
 * `value:<key>`. Nothing else is read, and a value that is not of the setting's kind or is
 * out of its range is refused with the setting named; the service checks again.
 */
export function parsePlanForm(
  formData: FormData,
  settings: readonly AccountApiAdminPlanSetting[],
): ParsedPlanForm {
  const overrides: Record<string, number | boolean | string | null> = {};
  for (const setting of settings) {
    const key = setting.key;
    const mode = String(formData.get(`mode:${key}`) ?? "default");
    if (mode === "default") continue;
    if (mode === "unlimited") {
      if (!setting.unlimited_allowed) {
        return { ok: false, key, message: `${settingLabel(key)} has no unlimited setting.` };
      }
      overrides[key] = null;
      continue;
    }
    if (mode !== "set")
      return { ok: false, key, message: `Choose how to set ${settingLabel(key)}.` };
    const raw = String(formData.get(`value:${key}`) ?? "").trim();
    switch (setting.kind) {
      case "switch":
        if (raw !== "on" && raw !== "off") {
          return { ok: false, key, message: `Choose on or off for ${settingLabel(key)}.` };
        }
        overrides[key] = raw === "on";
        break;
      case "model":
        if (!(setting.choices ?? []).includes(raw)) {
          return { ok: false, key, message: `Choose one of the models for ${settingLabel(key)}.` };
        }
        overrides[key] = raw;
        break;
      case "budget": {
        const ceiling = setting.maximum ?? 100;
        if (!DOLLARS.test(raw) || Number(raw) > ceiling) {
          return {
            ok: false,
            key,
            message: `Enter ${settingLabel(key)} in US dollars and cents, from 0 to ${ceiling}.`,
          };
        }
        overrides[key] = Number(raw);
        break;
      }
      default: {
        const maximum = setting.maximum ?? 1_000_000;
        if (!WHOLE.test(raw) || Number(raw) > maximum) {
          return {
            ok: false,
            key,
            message: `Enter a whole number from 0 to ${new Intl.NumberFormat("en").format(maximum)} for ${settingLabel(key)}, or choose unlimited.`,
          };
        }
        overrides[key] = Number(raw);
      }
    }
  }
  return { ok: true, overrides };
}

/** The trial's form: the same modes, for its three values. */
export function parseTrialForm(formData: FormData, plans: readonly string[]): ParsedPlanForm {
  const overrides: Record<string, number | boolean | string | null> = {};
  const mode = (key: string) => String(formData.get(`mode:${key}`) ?? "default");
  const value = (key: string) => String(formData.get(`value:${key}`) ?? "").trim();
  if (mode("plan") === "set") {
    if (!plans.includes(value("plan")) || value("plan") === "free") {
      return {
        ok: false,
        key: "plan",
        message: "Choose Terminal, Terminal Pro or Enterprise for the trial.",
      };
    }
    overrides.plan = value("plan");
  } else if (mode("plan") !== "default") {
    return { ok: false, key: "plan", message: "Choose the trial's plan." };
  }
  if (mode("days") === "set") {
    const days = value("days");
    if (!/^\d{1,2}$/u.test(days) || Number(days) < 1 || Number(days) > 90) {
      return { ok: false, key: "days", message: "A trial lasts from 1 to 90 days." };
    }
    overrides.days = Number(days);
  } else if (mode("days") !== "default") {
    return { ok: false, key: "days", message: "Choose the trial's length." };
  }
  const cap = mode("deep_research_cap");
  if (cap === "unlimited") {
    overrides.deep_research_cap = null;
  } else if (cap === "set") {
    if (!WHOLE.test(value("deep_research_cap"))) {
      return {
        ok: false,
        key: "deep_research_cap",
        message: "Enter a whole number of reports, or choose unlimited.",
      };
    }
    overrides.deep_research_cap = Number(value("deep_research_cap"));
  } else if (cap !== "default") {
    return { ok: false, key: "deep_research_cap", message: "Choose the trial's Deep Research." };
  }
  return { ok: true, overrides };
}

export type AdminPlanEditState = {
  status: "idle" | "success" | "error" | "conflict";
  message: string;
  /** The setting a refusal is about, so the form can mark it. */
  field?: string | undefined;
  /** The plan the answer is about, so it is shown under that plan's form and no other. */
  plan?: string | undefined;
};

export const INITIAL_ADMIN_PLAN_EDIT_STATE: AdminPlanEditState = { status: "idle", message: "" };
