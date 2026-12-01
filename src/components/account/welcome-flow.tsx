"use client";

import { planBoxLimits, planFeatures } from "@/components/account/plan-box";
import { useActionState, useEffect, useMemo, useRef, useState } from "react";

import { Button, ButtonLink } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox, Field, Input, describedBy } from "@/components/ui/field";
import { LocalTime } from "@/components/ui/local-time";
import { Spinner } from "@/components/ui/spinner";
import {
  formatMoney,
  type BillingCurrency,
  type BillingInterval,
  type CheckoutStart,
  type Confirmation,
  type PaidPlan,
} from "@/lib/account/billing";
import { payOnce, type PaymentOutcome } from "@/lib/account/checkout-runner";
import {
  DOWNLOAD_PATH,
  PURCHASES_OPEN_SOON,
  addonOffer,
  addonsForPlan,
  dataPacksOnRequest,
  heldAddons,
  listedPrice,
  payingPlan,
  purchaseSummary,
  publicPlan,
  type PurchaseIntent,
  type SummaryLine,
} from "@/lib/account/commerce";
import { INITIAL_PROFILE_ACTION_STATE, type ProfileActionState } from "@/lib/account/profile-input";
import {
  documentLoadPath,
  loadRazorpayCheckout,
  reloadDocument as reloadThisDocument,
  type RazorpayConstructor,
  type RazorpayHandlerResponse,
} from "@/lib/account/razorpay-checkout";
import type {
  AccountApiAddonOffer,
  AccountApiBillingOffer,
  AccountApiBillingState,
  AccountApiPublicPricing,
} from "@/lib/admin/account-api";

/** The profile basics the first step shows, and the rest of the profile, kept as it is. */
export type WelcomeProfile = {
  profileVersion: number;
  firstName: string;
  lastName: string;
  company: string;
  occupation: string;
  country: string;
  phone: string;
  /** Sent back unchanged: the profile is saved whole, and this step edits only its basics. */
  kept: Readonly<Record<string, string | readonly string[]>>;
};

type Step = "profile" | "plan" | "pay" | "done";

type ItemState = "waiting" | "paying" | "confirming" | "done" | "scheduled" | "failed" | "skipped";

type PurchaseItem = {
  key: string;
  kind: "plan" | "addon";
  name: string;
  state: ItemState;
  message?: string | undefined;
};

/** `trial`, `paid`, `none` or `owner`, as `me/entitlements` says; null when it was not read. */
export type WelcomeAccess = "trial" | "paid" | "none" | "owner" | null;

export type WelcomeFlowProps = {
  email: string;
  profile: WelcomeProfile;
  updateProfile: (state: ProfileActionState, formData: FormData) => Promise<ProfileActionState>;
  pricing: AccountApiPublicPricing | null;
  billing: AccountApiBillingState | null;
  offers: readonly AccountApiBillingOffer[];
  addonOffers: readonly AccountApiAddonOffer[];
  intent: PurchaseIntent;
  access: WelcomeAccess;
  trialEndsAt: string | null;
  /** Set when the account is waiting for approval or was declined: nothing can be bought. */
  held: string | null;
  startCheckout: (input: {
    plan: PaidPlan;
    interval: BillingInterval;
    currency: BillingCurrency;
  }) => Promise<CheckoutStart>;
  confirmCheckout: (input: RazorpayHandlerResponse) => Promise<Confirmation>;
  startAddonCheckout: (input: {
    addon: string;
    interval: BillingInterval;
    currency: BillingCurrency;
  }) => Promise<CheckoutStart>;
  confirmAddonCheckout: (input: RazorpayHandlerResponse) => Promise<Confirmation>;
  /** Replaced in tests; the page uses Razorpay's own script. */
  loadCheckout?: () => Promise<RazorpayConstructor>;
  documentPath?: () => string | null;
  reloadDocument?: () => void;
  pollMs?: number;
  timeoutMs?: number;
};

const STEPS: readonly { id: Step; label: string }[] = [
  { id: "profile", label: "Profile" },
  { id: "plan", label: "Plan" },
  { id: "pay", label: "Payment" },
  { id: "done", label: "Ready" },
];

const ITEM_WORDS: Record<ItemState, string> = {
  waiting: "Waiting",
  paying: "In Razorpay checkout",
  confirming: "Confirming payment",
  done: "Paid",
  scheduled: "Starts at renewal",
  failed: "Not paid",
  skipped: "Skipped",
};

const PROFILE_FIELDS = [
  { name: "firstName", label: "First name", autoComplete: "given-name", optional: false },
  { name: "lastName", label: "Last name", autoComplete: "family-name", optional: false },
  { name: "company", label: "Firm", autoComplete: "organization", optional: true },
  { name: "occupation", label: "Occupation", autoComplete: "organization-title", optional: true },
  { name: "country", label: "Country", autoComplete: "country-name", optional: true },
  { name: "phone", label: "Phone", autoComplete: "tel", optional: true },
] as const;

type ProfileFieldName = (typeof PROFILE_FIELDS)[number]["name"];

function Steps({ current }: { current: Step }) {
  const index = STEPS.findIndex((step) => step.id === current);
  return (
    <ol className="welcome-steps" aria-label="Steps">
      {STEPS.map((step, position) => (
        <li
          key={step.id}
          className="welcome-steps__item"
          data-state={position < index ? "done" : position === index ? "current" : "next"}
          aria-current={position === index ? "step" : undefined}
        >
          <span className="welcome-steps__index num">{position + 1}</span>
          {step.label}
        </li>
      ))}
    </ol>
  );
}

/**
 * The profile basics, pre-filled and skippable. The fields are held here rather than left to
 * the browser: a form action resets an uncontrolled form when it returns, and a refused save
 * must keep everything typed and mark only the field that is wrong.
 */
function ProfileStep({
  email,
  profile,
  action,
  onDone,
}: {
  email: string;
  profile: WelcomeProfile;
  action: WelcomeFlowProps["updateProfile"];
  onDone: () => void;
}) {
  const [values, setValues] = useState<Record<ProfileFieldName, string>>(() => ({
    firstName: profile.firstName,
    lastName: profile.lastName,
    company: profile.company,
    occupation: profile.occupation,
    country: profile.country,
    phone: profile.phone,
  }));
  const [state, formAction, pending] = useActionState(
    async (previous: ProfileActionState, formData: FormData) => {
      const next = await action(previous, formData);
      if (next.status === "success") onDone();
      return next;
    },
    INITIAL_PROFILE_ACTION_STATE,
  );
  const formRef = useRef<HTMLFormElement>(null);
  const errors = state.fieldErrors;
  const version = state.profileVersion ?? profile.profileVersion;
  const error = (name: ProfileFieldName) => errors[name]?.[0];

  // Focus goes to the first field the service refused, so the person lands on what to fix.
  useEffect(() => {
    if (state.status !== "error") return;
    const first = PROFILE_FIELDS.find((field) => errors[field.name]?.[0]);
    if (first) formRef.current?.querySelector<HTMLInputElement>(`[name="${first.name}"]`)?.focus();
  }, [state, errors]);

  return (
    <form ref={formRef} className="form welcome-panel" action={formAction} noValidate>
      <div className="welcome-panel__head">
        <h2 id="welcome-profile-heading">Your profile</h2>
        <p className="quiet">
          How the terminal addresses you. Signed in as <span className="mono">{email}</span>.
        </p>
      </div>
      <input type="hidden" name="profileVersion" value={version} />
      {Object.entries(profile.kept).map(([name, value]) =>
        Array.isArray(value) ? (
          value.map((item) => (
            <input key={`${name}-${item}`} type="hidden" name={name} value={item} />
          ))
        ) : (
          <input key={name} type="hidden" name={name} value={value as string} />
        ),
      )}
      <div className="welcome-grid">
        {PROFILE_FIELDS.map((field) => {
          const id = `welcome-${field.name}`;
          const message = error(field.name);
          return (
            <Field
              key={field.name}
              id={id}
              label={field.label}
              note={field.optional ? "Optional" : undefined}
              error={message}
            >
              <Input
                id={id}
                name={field.name}
                type={field.name === "phone" ? "tel" : "text"}
                autoComplete={field.autoComplete}
                value={values[field.name]}
                onChange={(event) => {
                  const next = event.currentTarget.value;
                  setValues((current) => ({ ...current, [field.name]: next }));
                }}
                invalid={Boolean(message)}
                aria-describedby={describedBy(id, { error: message })}
              />
            </Field>
          );
        })}
      </div>
      {state.status !== "idle" && state.status !== "success" && state.message && (
        <Callout role="alert" tone="danger" compact>
          {state.message}
        </Callout>
      )}
      <div className="form-actions">
        <Button type="submit" variant="primary" disabled={pending}>
          Save and continue
        </Button>
        <Button variant="ghost" onClick={onDone} disabled={pending}>
          Skip for now
        </Button>
      </div>
    </form>
  );
}

function money(amount: number, currency: BillingCurrency): string {
  return formatMoney(amount, currency);
}

function per(interval: BillingInterval): string {
  return interval === "yearly" ? "year" : "month";
}

/**
 * What the last step says the account has, when nothing was paid for on this visit: the
 * trial, the plan it already pays for, all access, a review, or nothing yet.
 */
function Standing({
  access,
  trialEndsAt,
  held,
  selling,
  planName,
}: {
  access: WelcomeAccess;
  trialEndsAt: string | null;
  held: string | null;
  selling: boolean;
  planName: string | null;
}) {
  if (held) {
    return (
      <Callout role="status" tone="attention" title="Your account is being reviewed">
        {held} You can choose and buy a plan as soon as it is approved.
      </Callout>
    );
  }
  if (access === "owner") {
    return <p>This is the Owner&rsquo;s account: every tab and allowance is open.</p>;
  }
  if (access === "trial") {
    return (
      <p>
        You are on a trial
        {trialEndsAt ? (
          <>
            {" "}
            until <LocalTime value={trialEndsAt} />
          </>
        ) : null}
        . Nothing is charged until you buy a plan.
      </p>
    );
  }
  if (access === "paid") {
    return <p>You are on {planName ?? "a paid plan"}.</p>;
  }
  return (
    <Callout role="status" tone="attention" title={selling ? "No plan yet" : PURCHASES_OPEN_SOON}>
      {selling
        ? "Choose a plan above and pay for it to open the terminal and download the app."
        : "You will be able to buy a plan here shortly."}
    </Callout>
  );
}

/**
 * The first run after sign-up: the profile basics, then the plan and its add-ons with the price
 * before GST, the GST and the total, then Razorpay's checkout for the plan and each add-on in
 * turn, and what the account now has, with the download.
 *
 * Every price on it is the service's price list, the one the website is built from; what is
 * charged is Razorpay's plan, and only the service says a payment went through. While payments
 * are switched off it says so plainly and lets the person carry on with the trial.
 */
export function WelcomeFlow(props: WelcomeFlowProps) {
  const {
    email,
    profile,
    updateProfile,
    pricing,
    billing,
    offers,
    addonOffers,
    intent,
    access,
    trialEndsAt,
    held,
    startCheckout,
    confirmCheckout,
    startAddonCheckout,
    confirmAddonCheckout,
    loadCheckout = loadRazorpayCheckout,
    documentPath = documentLoadPath,
    reloadDocument = reloadThisDocument,
    pollMs,
    timeoutMs,
  } = props;
  const current = payingPlan(billing);
  const owned = useMemo(() => heldAddons(billing), [billing]);
  const [step, setStep] = useState<Step>("profile");
  const [plan, setPlan] = useState<PaidPlan>(
    intent.plan ?? (current === "pro" || current === "desk" ? current : "desk"),
  );
  const [interval, setBillingInterval] = useState<BillingInterval>(
    intent.interval ?? (billing?.subscription?.interval === "yearly" ? "yearly" : "monthly"),
  );
  const [currency, setCurrency] = useState<BillingCurrency>(
    intent.currency ?? (billing?.subscription?.currency === "USD" ? "USD" : "INR"),
  );
  const [chosenAddons, setChosenAddons] = useState<Set<string>>(() => new Set(intent.addons));
  const [items, setItems] = useState<PurchaseItem[]>([]);
  const [running, setRunning] = useState(false);
  const alive = useRef(true);

  const selling = Boolean(billing?.enabled) && !held;
  const purchasable = selling && offers.some((offer) => offer.available);

  useEffect(() => {
    alive.current = true;
    // Reached without loading this page (a redirect after signing in), the document keeps the
    // policy of the page it came from, which does not let Checkout run: load it as itself.
    const loadedAt = purchasable ? documentPath() : null;
    if (loadedAt !== null && loadedAt !== window.location.pathname) {
      reloadDocument();
      return;
    }
    if (purchasable) loadCheckout().catch(() => undefined);
    return () => {
      alive.current = false;
    };
  }, [purchasable, loadCheckout, documentPath, reloadDocument]);

  const chosenPlan = pricing ? publicPlan(pricing, plan) : undefined;
  const buyPlan =
    current === null ||
    current !== plan ||
    billing?.subscription?.interval !== interval ||
    billing?.subscription?.currency !== currency;
  const planBuyable =
    !buyPlan ||
    offers.some(
      (offer) =>
        offer.plan === plan &&
        offer.interval === interval &&
        offer.currency === currency &&
        offer.available,
    );
  const addonsHere = pricing ? addonsForPlan(pricing, plan) : [];
  const onRequest = dataPacksOnRequest(pricing);
  const selectedAddons = addonsHere.filter(
    (addon) =>
      chosenAddons.has(addon.key) &&
      !owned.has(addon.key) &&
      listedPrice(addon, interval, currency) !== null &&
      addonOffer(addonOffers, addon.key, interval, currency),
  );

  const lines: SummaryLine[] = [];
  const planPrice = chosenPlan ? listedPrice(chosenPlan, interval, currency) : null;
  if (buyPlan && chosenPlan && planPrice) {
    lines.push({
      key: plan,
      name: chosenPlan.name,
      price: planPrice.amount,
      gst: planPrice.gst,
      total: planPrice.total,
    });
  }
  for (const addon of selectedAddons) {
    const cell = listedPrice(addon, interval, currency)!;
    lines.push({
      key: addon.key,
      name: addon.name,
      price: cell.amount,
      gst: cell.gst,
      total: cell.total,
    });
  }
  const summary = purchaseSummary(lines);
  const canPay = purchasable && lines.length > 0 && (!buyPlan || planBuyable);
  const planName = current && pricing ? (publicPlan(pricing, current)?.name ?? null) : null;

  function toggleAddon(key: string, on: boolean) {
    setChosenAddons((previous) => {
      const next = new Set(previous);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  function setItem(key: string, patch: Partial<PurchaseItem>) {
    setItems((previous) =>
      previous.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    );
  }

  async function run(queue: PurchaseItem[]) {
    setRunning(true);
    for (const item of queue) {
      if (item.state === "done" || item.state === "scheduled" || item.state === "skipped") continue;
      setItem(item.key, { state: "paying", message: undefined });
      const outcome: PaymentOutcome | null = await payOnce({
        start: () =>
          item.kind === "plan"
            ? startCheckout({ plan, interval, currency })
            : startAddonCheckout({ addon: item.key, interval, currency }),
        confirm: item.kind === "plan" ? confirmCheckout : confirmAddonCheckout,
        loadCheckout,
        alive: () => alive.current,
        onStage: (stage) => setItem(item.key, { state: stage }),
        ...(pollMs !== undefined ? { pollMs } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      });
      if (!alive.current || outcome === null) return;
      if (outcome.kind === "confirmed") {
        setItem(item.key, { state: outcome.scheduled ? "scheduled" : "done" });
        continue;
      }
      const message =
        outcome.kind === "dismissed"
          ? "Checkout was closed before paying. Nothing was charged."
          : outcome.kind === "slow"
            ? "Your payment is still being confirmed. Refresh in a few minutes, or contact support."
            : outcome.message;
      setItem(item.key, { state: "failed", message });
      setRunning(false);
      return;
    }
    setRunning(false);
    setStep("done");
  }

  function startPaying() {
    const queue: PurchaseItem[] = lines.map((line) => ({
      key: line.key,
      kind: line.key === plan && buyPlan ? "plan" : "addon",
      name: line.name,
      state: "waiting",
    }));
    setItems(queue);
    setStep("pay");
    void run(queue);
  }

  const failed = items.find((item) => item.state === "failed");
  const paidItems = items.filter((item) => item.state === "done" || item.state === "scheduled");
  const boughtNow = paidItems.length > 0;
  // The desktop app is for an account that can use it: on a trial, a plan, or the Owner's. The
  // download page checks again.
  const mayDownload =
    !held && (boughtNow || access === "trial" || access === "paid" || access === "owner");
  // A way past the plans without paying: carry on with the trial, keep the plan already held,
  // or (payments off, or under review) simply finish.
  const finishLabel =
    access === "trial"
      ? "Continue with the trial"
      : access === "paid" || access === "owner" || held || !selling
        ? "Finish"
        : null;

  return (
    <div className="welcome">
      <Steps current={step} />

      {step === "profile" && (
        <ProfileStep
          email={email}
          profile={profile}
          action={updateProfile}
          onDone={() => setStep("plan")}
        />
      )}

      {step === "plan" && (
        <section className="welcome-panel" aria-labelledby="welcome-plan-heading">
          <div className="welcome-panel__head">
            <h2 id="welcome-plan-heading">Choose your plan</h2>
            {access === "trial" && trialEndsAt ? (
              <p className="quiet">
                Your trial runs until <LocalTime value={trialEndsAt} />. Nothing is charged until
                you buy.
              </p>
            ) : access === "paid" && planName ? (
              <p className="quiet">You are on {planName}. Add to it below, or change it.</p>
            ) : (
              <p className="quiet">
                Prices in rupees are before 18% GST. International customers pay in US dollars, with
                no GST.
              </p>
            )}
          </div>

          {held && (
            <Callout role="status" tone="attention" title="Your account is being reviewed">
              {held} The prices are below; buying opens once the account is approved.
            </Callout>
          )}
          {!held && !selling && (
            <Callout role="status" tone="attention" title={PURCHASES_OPEN_SOON}>
              {access === "trial"
                ? "Your trial works in the meantime, and nothing is charged."
                : "Choose what you want now; you will be able to pay for it here shortly."}
            </Callout>
          )}

          {!pricing ? (
            <Callout role="status" tone="attention" compact>
              Prices could not be loaded just now. Refresh in a moment, or open Subscription.
            </Callout>
          ) : (
            <>
              <div className="billing-plans__controls">
                <div className="segmented" role="group" aria-label="Billing period">
                  {(["monthly", "yearly"] as const).map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={interval === option}
                      onClick={() => setBillingInterval(option)}
                    >
                      {option === "monthly" ? "Monthly" : "Yearly · 2 months free"}
                    </button>
                  ))}
                </div>
                <div className="segmented" role="group" aria-label="Currency">
                  {(["INR", "USD"] as const).map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={currency === option}
                      onClick={() => setCurrency(option)}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              </div>

              <fieldset className="welcome-plans">
                <legend className="sr-only">Plan</legend>
                {pricing.plans.map((entry) => {
                  const cell = listedPrice(entry, interval, currency);
                  const key = entry.key as PaidPlan;
                  const id = `welcome-plan-${entry.slug}`;
                  return (
                    <label
                      key={entry.key}
                      className="welcome-plan"
                      htmlFor={id}
                      data-selected={plan === key || undefined}
                    >
                      <input
                        type="radio"
                        id={id}
                        name="plan"
                        value={entry.key}
                        checked={plan === key}
                        onChange={() => setPlan(key)}
                      />
                      <span className="welcome-plan__tags">
                        {entry.badge && <span className="welcome-plan__badge">{entry.badge}</span>}
                        {current === key && <span className="welcome-plan__badge">Your plan</span>}
                      </span>
                      <span className="welcome-plan__name">{entry.name}</span>
                      <span className="welcome-plan__line quiet">{entry.tagline}</span>
                      <span className="welcome-plan__price">
                        {cell ? (
                          <>
                            <span className="num">{cell.display}</span>
                            <span className="quiet">
                              {" "}
                              / {per(interval)}
                              {currency === "INR" ? " + GST" : ""}
                            </span>
                          </>
                        ) : (
                          <span className="quiet">Not sold this way</span>
                        )}
                      </span>
                      <ul className="welcome-plan__features">
                        {planFeatures(entry).map((feature) => (
                          <li key={feature}>{feature}</li>
                        ))}
                      </ul>
                      {(key === "pro" || key === "desk") && (
                        <span className="welcome-plan__limits">
                          {planBoxLimits(key, entry).map((limit) => (
                            <span key={limit.label}>
                              <span className="welcome-plan__limit-label">{limit.label}</span>
                              <span>{limit.value}</span>
                            </span>
                          ))}
                        </span>
                      )}
                    </label>
                  );
                })}
              </fieldset>

              {(addonsHere.length > 0 || onRequest) && (
                <fieldset className="welcome-addons">
                  <legend className="welcome-addons__legend">Add-ons</legend>
                  {addonsHere.map((addon) => {
                    const cell = listedPrice(addon, interval, currency);
                    const onSale =
                      cell !== null &&
                      Boolean(addonOffer(addonOffers, addon.key, interval, currency));
                    const have = owned.has(addon.key);
                    const priceText = cell
                      ? `${cell.display} / ${per(interval)}${currency === "INR" ? " + GST" : ""}`
                      : "Price to be announced";
                    return (
                      <Checkbox
                        key={addon.key}
                        id={`welcome-addon-${addon.key}`}
                        label={`${addon.name} · ${have ? "You have this" : priceText}`}
                        description={addon.description}
                        checked={have || (onSale && chosenAddons.has(addon.key))}
                        disabled={have || !onSale || !selling}
                        onChange={(event) => toggleAddon(addon.key, event.currentTarget.checked)}
                      />
                    );
                  })}
                  {onRequest && (
                    <p className="welcome-addons__request">
                      <span className="welcome-addons__request-name">{onRequest.label}</span>
                      <span className="quiet">
                        {" · "}
                        {onRequest.status}:{" "}
                        <a href={`mailto:${onRequest.contactEmail}`}>{onRequest.contactEmail}</a>
                      </span>
                    </p>
                  )}
                </fieldset>
              )}

              <div
                className="welcome-summary"
                aria-labelledby="welcome-summary-heading"
                role="group"
              >
                <h3 id="welcome-summary-heading" className="welcome-summary__title">
                  Summary
                </h3>
                {lines.length === 0 ? (
                  <p className="quiet">
                    {current
                      ? "Nothing new to buy. Choose an add-on, or change the plan."
                      : "Choose a plan."}
                  </p>
                ) : (
                  <table className="welcome-summary__table">
                    <tbody>
                      {lines.map((line) => (
                        <tr key={line.key}>
                          <th scope="row">{line.name}</th>
                          <td className="num">{money(line.price, currency)}</td>
                        </tr>
                      ))}
                      <tr>
                        <th scope="row">{currency === "INR" ? "GST at 18%" : "GST"}</th>
                        <td className="num">
                          {currency === "INR" ? money(summary.gst, currency) : "None"}
                        </td>
                      </tr>
                      <tr className="welcome-summary__total">
                        <th scope="row">Total a {per(interval)}</th>
                        <td className="num">{money(summary.total, currency)}</td>
                      </tr>
                    </tbody>
                  </table>
                )}
                {buyPlan && !planBuyable && selling && (
                  <p className="quiet">
                    This plan cannot be paid for in {currency} {interval} just now.
                  </p>
                )}
              </div>

              <div className="form-actions">
                {purchasable && (
                  <Button variant="primary" onClick={startPaying} disabled={!canPay}>
                    {lines.length > 1 ? `Pay for ${lines.length} items` : "Continue to payment"}
                  </Button>
                )}
                {finishLabel && (
                  <Button
                    variant={purchasable ? "default" : "primary"}
                    onClick={() => setStep("done")}
                  >
                    {finishLabel}
                  </Button>
                )}
                <Button variant="ghost" onClick={() => setStep("profile")}>
                  Back
                </Button>
              </div>
              <p className="panel-note">
                For a team of five or more, {pricing.enterprise.name} is priced with you:{" "}
                <a href={`mailto:${pricing.enterprise.contact_email}`}>
                  {pricing.enterprise.contact_email}
                </a>
                . Monthly plans can be cancelled at any time; yearly plans are billed upfront.
              </p>
            </>
          )}
          {!pricing && finishLabel && (
            <div className="form-actions">
              <Button variant="primary" onClick={() => setStep("done")}>
                {finishLabel}
              </Button>
            </div>
          )}
        </section>
      )}

      {step === "pay" && (
        <section className="welcome-panel" aria-labelledby="welcome-pay-heading">
          <div className="welcome-panel__head">
            <h2 id="welcome-pay-heading">Payment</h2>
            <p className="quiet">
              Each item is its own subscription, paid in Razorpay&apos;s checkout one after another.
              Keep this page open.
            </p>
          </div>
          <ol className="welcome-queue" aria-live="polite">
            {items.map((item, index) => (
              <li key={item.key} className="welcome-queue__item" data-state={item.state}>
                <span className="welcome-queue__index num">{index + 1}</span>
                <span className="welcome-queue__name">{item.name}</span>
                <span className="welcome-queue__state">
                  {(item.state === "paying" || item.state === "confirming") && <Spinner />}
                  {ITEM_WORDS[item.state]}
                </span>
                {item.message && <span className="welcome-queue__message">{item.message}</span>}
              </li>
            ))}
          </ol>
          {failed && !running && (
            <div className="form-actions">
              <Button variant="primary" onClick={() => void run(items)}>
                Try {failed.name} again
              </Button>
              {failed.kind === "addon" && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    const next = items.map((item) =>
                      item.key === failed.key
                        ? { ...item, state: "skipped" as const, message: undefined }
                        : item,
                    );
                    setItems(next);
                    void run(next);
                  }}
                >
                  Skip this add-on
                </Button>
              )}
              {failed.kind === "plan" && (
                <Button variant="ghost" onClick={() => setStep("plan")}>
                  Back to plans
                </Button>
              )}
            </div>
          )}
        </section>
      )}

      {step === "done" && (
        <section className="welcome-panel" aria-labelledby="welcome-done-heading">
          <div className="welcome-panel__head">
            <h2 id="welcome-done-heading">{boughtNow ? "You are set up" : "Where you stand"}</h2>
            {boughtNow && (
              <p className="quiet">Payment confirmed. This is what the account has now.</p>
            )}
          </div>
          {boughtNow ? (
            <ul className="welcome-owned">
              {paidItems.map((item) => (
                <li key={item.key}>
                  <strong>{item.name}</strong>
                  <span className="quiet">
                    {item.state === "scheduled"
                      ? " · starts when your current paid period ends"
                      : " · active"}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Standing
              access={access}
              trialEndsAt={trialEndsAt}
              held={held}
              selling={selling}
              planName={planName}
            />
          )}
          {mayDownload && (
            <p className="quiet">
              Install the desktop app and sign in with this account: your plan is there. Receipts,
              add-ons and invoices are under Subscription.
            </p>
          )}
          <div className="form-actions">
            {mayDownload && (
              <ButtonLink href={DOWNLOAD_PATH} variant="primary">
                Download the app
              </ButtonLink>
            )}
            <ButtonLink href="/account/subscription" variant={mayDownload ? "ghost" : "primary"}>
              Subscription
            </ButtonLink>
            {!boughtNow && (
              <Button variant="ghost" onClick={() => setStep("plan")}>
                Back to plans
              </Button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
