/**
 * Discount codes, as staff create, read and change them.
 *
 * Free of any server import so the forms in the browser can use the same words and limits
 * as the Server Actions that check what they send. The request bodies here are strict: the
 * service refuses a field it does not know, so the console never builds one. Money is held
 * the way Razorpay and the service hold it, in whole paise or cents; the form takes rupees or
 * dollars as a decimal, and `majorToMinor` is the one place that turns one into the other.
 */
import { z } from "zod";

import type { PillTone } from "@/components/ui/status-pill";
import {
  BILLING_CURRENCIES,
  BILLING_INTERVALS,
  COUPON_CODE_PATTERN,
  PAID_PLANS,
  couponOffLabel,
  intervalLabel,
  normaliseCouponCode,
  type BillingCurrency,
  type BillingInterval,
  type PaidPlan,
} from "@/lib/account/billing";
import { planLabel } from "@/lib/admin/plan-catalogue";
import { formatLabel, formatNumber } from "@/lib/format";

export { COUPON_CODE_PATTERN, normaliseCouponCode };

export const COUPON_KINDS = ["percent", "amount"] as const;
export type CouponKind = (typeof COUPON_KINDS)[number];
export const COUPON_DURATIONS = ["cycles", "forever"] as const;
export type CouponDuration = (typeof COUPON_DURATIONS)[number];

export const COUPON_DESCRIPTION_MAX = 200;
export const COUPON_CYCLES_MAX = 120;
/** Typo guards, not policy: a use count or flat discount past these is a slip of the keyboard. */
export const COUPON_REDEMPTIONS_MAX = 1_000_000;
export const COUPON_PER_ACCOUNT_MAX = 1000;
export const COUPON_AMOUNT_MAX_MINOR = 999_999_999;

/** A Razorpay offer id, as the Dashboard shows it under Subscriptions > Offers. */
export const RAZORPAY_OFFER_PATTERN = /^offer_[A-Za-z0-9]{6,40}$/u;

/** Typed into the deactivate confirmation: the code itself, so a stray click cannot stop one. */
export const COUPON_DEACTIVATE_HINT = "Type the code to confirm.";

/**
 * What a checkout fixes. Once a code has been used in one (`terms_locked`), the service
 * refuses a change to any of these: a customer was shown them, and Razorpay's offer carries
 * them. A different discount is a new code.
 */
export const COUPON_LOCKED_TERMS = [
  "kind",
  "percent_off",
  "amount_off",
  "currency",
  "duration",
  "cycles",
  "razorpay_offer_id",
] as const;

/** Every field an edit may send, besides `expected_version`. The code itself never changes. */
export const COUPON_EDITABLE_FIELDS = [
  "description",
  "kind",
  "percent_off",
  "amount_off",
  "currency",
  "plans",
  "intervals",
  "duration",
  "cycles",
  "starts_at",
  "expires_at",
  "max_redemptions",
  "max_per_account",
  "razorpay_offer_id",
] as const;

export type CouponEditableField = (typeof COUPON_EDITABLE_FIELDS)[number];
export type CouponField = CouponEditableField | "code" | "active" | "expected_version";

export function isCouponEditableField(value: unknown): value is CouponEditableField {
  return typeof value === "string" && (COUPON_EDITABLE_FIELDS as readonly string[]).includes(value);
}

export function isCouponLockedTerm(field: string): boolean {
  return (COUPON_LOCKED_TERMS as readonly string[]).includes(field);
}

// ------------------------------------------------------------------ request bodies

/** An instant as the service takes it: UTC, to the second. */
const instantSchema = z.iso.datetime({ offset: true });

function distinct(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

const planListSchema = z
  .array(z.enum(PAID_PLANS))
  .min(1)
  .max(PAID_PLANS.length)
  .refine(distinct, "each plan once");
const intervalListSchema = z
  .array(z.enum(BILLING_INTERVALS))
  .min(1)
  .max(BILLING_INTERVALS.length)
  .refine(distinct, "each billing period once");

const termsShape = {
  description: z.string().max(COUPON_DESCRIPTION_MAX),
  kind: z.enum(COUPON_KINDS),
  percent_off: z.number().int().min(1).max(100).nullable(),
  amount_off: z.number().int().min(1).max(COUPON_AMOUNT_MAX_MINOR).nullable(),
  currency: z.enum(BILLING_CURRENCIES).nullable(),
  plans: planListSchema,
  intervals: intervalListSchema,
  duration: z.enum(COUPON_DURATIONS),
  cycles: z.number().int().min(1).max(COUPON_CYCLES_MAX).nullable(),
  starts_at: instantSchema.nullable(),
  expires_at: instantSchema.nullable(),
  max_redemptions: z.number().int().min(1).max(COUPON_REDEMPTIONS_MAX).nullable(),
  max_per_account: z.number().int().min(1).max(COUPON_PER_ACCOUNT_MAX),
  razorpay_offer_id: z.string().regex(RAZORPAY_OFFER_PATTERN),
};

type Terms = { [K in keyof typeof termsShape]?: z.infer<(typeof termsShape)[K]> | undefined };

/**
 * The rules that join fields together. A field that is not in the body is not judged: an edit
 * sends only what changed, and the service checks the result against what it holds.
 */
function checkTerms(body: Terms, context: z.RefinementCtx): void {
  const issue = (field: string) =>
    context.addIssue({ code: "custom", path: [field], message: "inconsistent" });
  if (body.kind === "percent") {
    if (body.percent_off === undefined || body.percent_off === null) issue("percent_off");
    if (body.amount_off !== undefined && body.amount_off !== null) issue("amount_off");
    if (body.currency !== undefined && body.currency !== null) issue("currency");
  }
  if (body.kind === "amount") {
    if (body.amount_off === undefined || body.amount_off === null) issue("amount_off");
    if (body.currency === undefined || body.currency === null) issue("currency");
    if (body.percent_off !== undefined && body.percent_off !== null) issue("percent_off");
  }
  if (body.duration === "cycles" && (body.cycles === undefined || body.cycles === null)) {
    issue("cycles");
  }
  if (body.duration === "forever" && body.cycles !== undefined && body.cycles !== null) {
    issue("cycles");
  }
  if (
    body.starts_at &&
    body.expires_at &&
    Date.parse(body.expires_at) <= Date.parse(body.starts_at)
  ) {
    issue("expires_at");
  }
}

/** `POST admin/coupons/create`. Strict, as the service is: an unknown field is refused. */
export const adminCouponCreateBodySchema = z
  .object({
    code: z.string().regex(COUPON_CODE_PATTERN),
    description: termsShape.description.optional(),
    kind: termsShape.kind,
    percent_off: termsShape.percent_off.optional(),
    amount_off: termsShape.amount_off.optional(),
    currency: termsShape.currency.optional(),
    plans: termsShape.plans,
    intervals: termsShape.intervals,
    duration: termsShape.duration,
    cycles: termsShape.cycles.optional(),
    starts_at: termsShape.starts_at.optional(),
    expires_at: termsShape.expires_at.optional(),
    max_redemptions: termsShape.max_redemptions.optional(),
    max_per_account: termsShape.max_per_account.optional(),
    active: z.boolean().optional(),
    razorpay_offer_id: termsShape.razorpay_offer_id,
  })
  .strict()
  .superRefine(checkTerms);

export type AdminCouponCreateBody = z.infer<typeof adminCouponCreateBodySchema>;

/**
 * `POST admin/coupons/{code}/update`: the version the change was made against, and only the
 * fields that change. `null` clears a field that may be empty.
 */
export const adminCouponUpdateBodySchema = z
  .object({
    expected_version: z.number().int().nonnegative(),
    description: termsShape.description.optional(),
    kind: termsShape.kind.optional(),
    percent_off: termsShape.percent_off.optional(),
    amount_off: termsShape.amount_off.optional(),
    currency: termsShape.currency.optional(),
    plans: termsShape.plans.optional(),
    intervals: termsShape.intervals.optional(),
    duration: termsShape.duration.optional(),
    cycles: termsShape.cycles.optional(),
    starts_at: termsShape.starts_at.optional(),
    expires_at: termsShape.expires_at.optional(),
    max_redemptions: termsShape.max_redemptions.optional(),
    max_per_account: termsShape.max_per_account.optional(),
    active: z.boolean().optional(),
    razorpay_offer_id: termsShape.razorpay_offer_id.optional(),
  })
  .strict()
  .superRefine(checkTerms);

export type AdminCouponUpdateBody = z.infer<typeof adminCouponUpdateBodySchema>;

// ------------------------------------------------------------------ money

const MAJOR_AMOUNT = /^(\d{1,7})(?:\.(\d{1,2}))?$/u;

/**
 * "500" or "499.50" (rupees or dollars) as whole paise or cents. Done on the digits rather
 * than by multiplying a float, so 0.29 is 29 and not 28.999. A comma is refused rather than
 * guessed at: "499,50" is a decimal in much of the world and a thousands separator in India.
 */
export function majorToMinor(value: string): number | null {
  const match = MAJOR_AMOUNT.exec(value.trim());
  if (!match) return null;
  const minor = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return minor > 0 && minor <= COUPON_AMOUNT_MAX_MINOR ? minor : null;
}

/** Whole paise or cents as the decimal the amount field shows: 50000 is "500", 49950 "499.50". */
export function minorToMajorInput(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return "";
  const whole = Math.floor(value / 100);
  const fraction = value % 100;
  return fraction === 0 ? String(whole) : `${whole}.${String(fraction).padStart(2, "0")}`;
}

// ------------------------------------------------------------------ the forms

/** The console's own sentence for each field, said beside it when it is wrong. */
export const COUPON_FIELD_RULES: Record<CouponField, string> = {
  code: "Use 3 to 32 letters, digits or dashes.",
  description: `Keep the description to ${COUPON_DESCRIPTION_MAX} characters or fewer.`,
  kind: "Choose a percentage or a fixed amount.",
  percent_off: "Enter a whole percentage from 1 to 100.",
  amount_off: "Enter the amount in rupees or dollars, such as 500 or 499.50.",
  currency: "Choose rupees or US dollars for a fixed amount.",
  plans: "Choose at least one plan.",
  intervals: "Choose monthly, yearly or both.",
  duration: "Choose how long the discount lasts.",
  cycles: `Enter a whole number of billing cycles from 1 to ${COUPON_CYCLES_MAX}.`,
  starts_at: "Enter a start date and time, or leave it empty to start at once.",
  expires_at: "Enter an expiry after the start, or leave it empty for none.",
  max_redemptions: "Enter a whole number of uses, or leave it empty for no limit.",
  max_per_account: "Enter a whole number of uses per account, at least 1.",
  active: "Choose whether the code is on.",
  razorpay_offer_id: "Enter the Razorpay offer id. It starts with offer_.",
  expected_version: "Reload the page and try again.",
};

/** Said for a locked term the service refused to change. */
export const COUPON_LOCKED_RULE =
  "Fixed once the code has been used in a checkout. Make a new code to change it.";

export const COUPON_FIELD_LABELS: Record<CouponField, string> = {
  code: "Code",
  description: "Description",
  kind: "Discount type",
  percent_off: "Percentage off",
  amount_off: "Amount off",
  currency: "Currency",
  plans: "Plans",
  intervals: "Billing periods",
  duration: "Duration",
  cycles: "Billing cycles",
  starts_at: "Starts",
  expires_at: "Expires",
  max_redemptions: "Uses in total",
  max_per_account: "Uses per account",
  active: "On",
  razorpay_offer_id: "Razorpay offer",
  expected_version: "Version",
};

export type CouponFieldErrors = Partial<Record<CouponField, string>>;

export type AdminCouponActionState = {
  status: "idle" | "success" | "error";
  message: string;
  fieldErrors: CouponFieldErrors;
  /** The code the answer is about: after a create, the new one. */
  code: string;
  /** What the operator must check in Razorpay's Dashboard for the code just saved. */
  operatorCheck: string;
};

export const INITIAL_ADMIN_COUPON_STATE: AdminCouponActionState = {
  status: "idle",
  message: "",
  fieldErrors: {},
  code: "",
  operatorCheck: "",
};

/** One value for a name, of bounded length, or null for a repeated or oversized one. */
function single(formData: FormData, name: string, limit = 400): string | null {
  const values = formData.getAll(name);
  if (values.length > 1) return null;
  const value = values[0];
  if (value === undefined) return "";
  if (typeof value !== "string" || value.length > limit) return null;
  return value.trim();
}

/** A whole number in a bounded number of digits, or null. */
function wholeNumber(value: string | null, digits: number): number | null {
  if (value === null || !new RegExp(`^\\d{1,${digits}}$`, "u").test(value)) return null;
  return Number(value);
}

/** An instant from a hidden field the browser filled, to the second and in UTC; "" is none. */
function instantField(value: string | null): string | null | undefined {
  if (value === null) return undefined;
  if (value === "") return null;
  if (!instantSchema.safeParse(value).success) return undefined;
  return new Date(value).toISOString().replace(/\.\d{3}Z$/u, "Z");
}

type FieldReading = { ok: true; value: unknown } | { ok: false };

const BAD: FieldReading = { ok: false };
const good = (value: unknown): FieldReading => ({ ok: true, value });

/** One field of the form, read into what the body carries. */
function readField(formData: FormData, field: CouponEditableField): FieldReading {
  switch (field) {
    case "description": {
      const value = single(formData, field, COUPON_DESCRIPTION_MAX * 2);
      if (value === null) return BAD;
      const text = value.replace(/\s+/gu, " ");
      return text.length > COUPON_DESCRIPTION_MAX ? BAD : good(text);
    }
    case "kind":
    case "duration": {
      const value = single(formData, field, 16);
      const allowed: readonly string[] = field === "kind" ? COUPON_KINDS : COUPON_DURATIONS;
      return value && allowed.includes(value) ? good(value) : BAD;
    }
    case "percent_off": {
      const value = single(formData, field, 8);
      if (value === "") return good(null);
      const number = wholeNumber(value, 3);
      return number !== null && number >= 1 && number <= 100 ? good(number) : BAD;
    }
    case "amount_off": {
      const value = single(formData, field, 16);
      if (value === "") return good(null);
      const minor = value === null ? null : majorToMinor(value);
      return minor === null ? BAD : good(minor);
    }
    case "currency": {
      const value = single(formData, field, 8);
      if (value === "") return good(null);
      return value && (BILLING_CURRENCIES as readonly string[]).includes(value) ? good(value) : BAD;
    }
    case "plans":
    case "intervals": {
      const allowed: readonly string[] = field === "plans" ? PAID_PLANS : BILLING_INTERVALS;
      const values = formData.getAll(field).map((value) => String(value));
      if (values.some((value) => !allowed.includes(value)) || !distinct(values)) return BAD;
      // In the catalogue's order, so the same choice is always sent the same way.
      return good(allowed.filter((value) => values.includes(value)));
    }
    case "cycles": {
      const value = single(formData, field, 8);
      if (value === "") return good(null);
      const number = wholeNumber(value, 3);
      return number !== null && number >= 1 && number <= COUPON_CYCLES_MAX ? good(number) : BAD;
    }
    case "starts_at":
    case "expires_at": {
      const value = instantField(single(formData, field, 64));
      return value === undefined ? BAD : good(value);
    }
    case "max_redemptions": {
      const value = single(formData, field, 16);
      if (value === "") return good(null);
      const number = wholeNumber(value, 7);
      return number !== null && number >= 1 ? good(number) : BAD;
    }
    case "max_per_account": {
      const number = wholeNumber(single(formData, field, 8), 4);
      return number !== null && number >= 1 && number <= COUPON_PER_ACCOUNT_MAX
        ? good(number)
        : BAD;
    }
    case "razorpay_offer_id": {
      const value = single(formData, field, 64);
      return value && RAZORPAY_OFFER_PATTERN.test(value) ? good(value) : BAD;
    }
  }
}

export type CouponFormReading<Body> =
  { ok: true; body: Body } | { ok: false; message: string; fieldErrors: CouponFieldErrors };

function refused<Body>(fieldErrors: CouponFieldErrors, message?: string): CouponFormReading<Body> {
  const named = Object.keys(fieldErrors) as CouponField[];
  return {
    ok: false,
    fieldErrors,
    message:
      message ??
      `Check ${named.map((field) => COUPON_FIELD_LABELS[field].toLowerCase()).join(", ")}.`,
  };
}

/** Every issue the strict schema raised, as the console's own sentence for its field. */
function issuesToErrors(error: z.ZodError): CouponFieldErrors {
  const errors: CouponFieldErrors = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "");
    if (field in COUPON_FIELD_RULES) {
      errors[field as CouponField] = COUPON_FIELD_RULES[field as CouponField];
    }
  }
  return errors;
}

/**
 * The create form, read into the body the service takes. Every field is read; a field that
 * is empty and may be is left out, so the service's own default applies.
 */
export function readCouponCreateForm(formData: FormData): CouponFormReading<AdminCouponCreateBody> {
  const errors: CouponFieldErrors = {};
  const body: Record<string, unknown> = {};

  const code = normaliseCouponCode(single(formData, "code", 64) ?? "");
  if (!COUPON_CODE_PATTERN.test(code)) errors.code = COUPON_FIELD_RULES.code;
  body.code = code;

  for (const field of COUPON_EDITABLE_FIELDS) {
    // A term the chosen kind or duration does not use is not on the form, and is not sent.
    const reading = readField(formData, field);
    if (!reading.ok) {
      errors[field] = COUPON_FIELD_RULES[field];
    } else if (reading.value !== null) {
      body[field] = reading.value;
    }
  }
  body.active = single(formData, "active", 8) === "on";

  // Every problem at once: a field that did not read and a rule between fields that fails.
  const parsed = adminCouponCreateBodySchema.safeParse(body);
  if (!parsed.success || Object.keys(errors).length > 0) {
    return refused({ ...(parsed.success ? {} : issuesToErrors(parsed.error)), ...errors });
  }
  return { ok: true, body: parsed.data };
}

/**
 * The edit form, read into the body the service takes: the version the operator was looking
 * at, and only the fields the form says changed (`changed`, one entry per field, filled in by
 * the form from what it was first shown). A changed field the form no longer shows, such as
 * the percentage after switching to a fixed amount, is sent as null so it is cleared.
 */
export function readCouponUpdateForm(formData: FormData): CouponFormReading<AdminCouponUpdateBody> {
  const version = wholeNumber(single(formData, "expected_version", 12), 9);
  if (version === null) {
    return refused(
      { expected_version: COUPON_FIELD_RULES.expected_version },
      "Reload the page and try again.",
    );
  }
  const changed = formData.getAll("changed").map((value) => String(value));
  if (changed.some((field) => !isCouponEditableField(field)) || !distinct(changed)) {
    return refused({}, "Reload the page and try again.");
  }
  if (changed.length === 0) return refused({}, "Nothing has changed.");

  const errors: CouponFieldErrors = {};
  const body: Record<string, unknown> = { expected_version: version };
  for (const field of changed as CouponEditableField[]) {
    const reading = readField(formData, field);
    if (!reading.ok) errors[field] = COUPON_FIELD_RULES[field];
    else body[field] = reading.value;
  }
  // Every problem at once: a field that did not read and a rule between fields that fails.
  const parsed = adminCouponUpdateBodySchema.safeParse(body);
  if (!parsed.success || Object.keys(errors).length > 0) {
    return refused({ ...(parsed.success ? {} : issuesToErrors(parsed.error)), ...errors });
  }
  return { ok: true, body: parsed.data };
}

/**
 * The code a form names. It names a code, never an account, and only a string the service
 * could have issued is accepted, so the route built from it cannot be anything else.
 */
export function readCouponTarget(formData: FormData): string | null {
  const code = normaliseCouponCode(single(formData, "code", 64) ?? "");
  return COUPON_CODE_PATTERN.test(code) ? code : null;
}

/**
 * Turning a code off or on again: the code, the version it was seen at, and which way. Off
 * needs the code typed out, the same confirmation a destructive change asks for elsewhere.
 */
export function readCouponActiveForm(
  formData: FormData,
):
  | { ok: true; code: string; body: { expected_version: number; active: boolean } }
  | { ok: false; message: string } {
  const code = readCouponTarget(formData);
  const version = wholeNumber(single(formData, "expected_version", 12), 9);
  const active = single(formData, "active", 8);
  if (!code || version === null || (active !== "true" && active !== "false")) {
    return { ok: false, message: "Reload the page and try again." };
  }
  if (
    active === "false" &&
    normaliseCouponCode(single(formData, "confirmation", 64) ?? "") !== code
  ) {
    return { ok: false, message: `Type ${code} to confirm.` };
  }
  return { ok: true, code, body: { expected_version: version, active: active === "true" } };
}

/**
 * The service's `details.fields` on a refused write, as the console's own sentences: the field
 * names are read, its words are not. A locked term says so in the console's words; a field
 * name the console does not know is left to the general message.
 */
export function couponFieldErrorsFrom(
  details: Readonly<Record<string, unknown>>,
): CouponFieldErrors {
  const fields = details.fields;
  const errors: CouponFieldErrors = {};
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) return errors;
  for (const [name, said] of Object.entries(fields as Record<string, unknown>)) {
    if (!(name in COUPON_FIELD_RULES)) continue;
    const field = name as CouponField;
    errors[field] =
      isCouponLockedTerm(field) && typeof said === "string" && said.startsWith("fixed once")
        ? COUPON_LOCKED_RULE
        : COUPON_FIELD_RULES[field];
  }
  return errors;
}

// ------------------------------------------------------------------ how a code reads

type CouponLike = {
  kind: string;
  percent_off: number | null;
  amount_off: number | null;
  currency: string | null;
  duration: string;
  cycles: number | null;
  plans: readonly string[];
  intervals: readonly string[];
  redeemed: number;
  held: number;
  max_redemptions: number | null;
};

/** "50% off" or "₹500 off": a percentage, or money from the smallest unit with its currency. */
export function couponDiscountLabel(
  coupon: Pick<CouponLike, "kind" | "percent_off" | "amount_off" | "currency">,
): string {
  return couponOffLabel({
    kind: coupon.kind === "amount" ? "amount" : "percent",
    percentOff: coupon.percent_off,
    amountOff: coupon.amount_off,
    currency: coupon.currency,
  });
}

/** "First 3 billing cycles", "First billing cycle", or "Every billing cycle". */
export function couponDurationLabel(coupon: Pick<CouponLike, "duration" | "cycles">): string {
  if (coupon.duration !== "cycles" || coupon.cycles === null) return "Every billing cycle";
  return coupon.cycles === 1 ? "First billing cycle" : `First ${coupon.cycles} billing cycles`;
}

/** "Pro, Desk", in the catalogue's order. */
export function couponPlansLabel(plans: readonly string[]): string {
  const known = PAID_PLANS.filter((plan) => plans.includes(plan));
  return known.length > 0 ? known.map((plan) => planLabel(plan)).join(", ") : "No plan";
}

/** "Monthly", "Monthly, yearly". */
export function couponIntervalsLabel(intervals: readonly string[]): string {
  const known = BILLING_INTERVALS.filter((interval) => intervals.includes(interval));
  if (known.length === 0) return "No billing period";
  return known
    .map((interval, index) => {
      const label = intervalLabel(interval);
      return index === 0 ? label : label.toLowerCase();
    })
    .join(", ");
}

/** "3 / 100" or "3 / no limit". */
export function couponUsageLabel(coupon: Pick<CouponLike, "redeemed" | "max_redemptions">): string {
  const limit = coupon.max_redemptions === null ? "no limit" : formatNumber(coupon.max_redemptions);
  return `${formatNumber(coupon.redeemed)} / ${limit}`;
}

const STATUS_LABELS: Record<string, string> = {
  active: "Active",
  inactive: "Turned off",
  scheduled: "Not started",
  expired: "Expired",
  used_up: "Used up",
};

const STATUS_TONES: Record<string, PillTone> = {
  active: "live",
  inactive: "neutral",
  scheduled: "attention",
  expired: "neutral",
  used_up: "attention",
};

export function couponStatusLabel(status: string): string {
  return STATUS_LABELS[status] ?? formatLabel(status || "unknown");
}

export function couponStatusTone(status: string): PillTone {
  return STATUS_TONES[status] ?? "neutral";
}

/**
 * What each field of a code shows when a form first opens on it, as the form sends it. The
 * edit form compares what it is about to send against this, and sends only what differs.
 */
export function couponFormValues(coupon: {
  description: string;
  kind: string;
  percent_off: number | null;
  amount_off: number | null;
  currency: string | null;
  plans: readonly string[];
  intervals: readonly string[];
  duration: string;
  cycles: number | null;
  starts_at: string | null;
  expires_at: string | null;
  max_redemptions: number | null;
  max_per_account: number;
  razorpay_offer_id: string;
}): Record<CouponEditableField, string[]> {
  const one = (value: string | number | null | undefined): string[] =>
    value === null || value === undefined || value === "" ? [] : [String(value)];
  return {
    description: one(coupon.description),
    kind: one(coupon.kind),
    percent_off: one(coupon.percent_off),
    amount_off: one(minorToMajorInput(coupon.amount_off)),
    currency: one(coupon.currency),
    plans: PAID_PLANS.filter((plan) => coupon.plans.includes(plan)),
    intervals: BILLING_INTERVALS.filter((interval) => coupon.intervals.includes(interval)),
    duration: one(coupon.duration),
    cycles: one(coupon.cycles),
    starts_at: one(coupon.starts_at),
    expires_at: one(coupon.expires_at),
    max_redemptions: one(coupon.max_redemptions),
    max_per_account: one(coupon.max_per_account),
    razorpay_offer_id: one(coupon.razorpay_offer_id),
  };
}

/** The fields of `formData` that differ from what the form was first shown. */
export function changedCouponFields(
  formData: FormData,
  initial: Record<CouponEditableField, string[]>,
  fields: readonly CouponEditableField[],
): CouponEditableField[] {
  const comparable = (values: readonly string[]) =>
    values
      .map((value) => value.trim())
      .filter((value) => value !== "")
      .sort()
      .join("\n");
  return fields.filter(
    (field) =>
      comparable(formData.getAll(field).map((value) => String(value))) !==
      comparable(initial[field]),
  );
}

export type { BillingCurrency, BillingInterval, PaidPlan };
