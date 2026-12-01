import { BillingAddons } from "@/components/account/billing-addons";
import { BillingCancel } from "@/components/account/billing-cancel";
import { BillingPlans } from "@/components/account/billing-plans";
import { PlanBox, planBoxLimits, planFeatures } from "@/components/account/plan-box";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Card, Section } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { KeyValue, KeyValueRow } from "@/components/ui/key-value";
import { LocalTime } from "@/components/ui/local-time";
import { StatusPill } from "@/components/ui/status-pill";
import { Timestamp } from "@/components/ui/timestamp";
import {
  cancelMode,
  formatMoney,
  paymentMethodLabel,
  paymentStatusLabel,
  paymentStatusTone,
  priceLine,
  standingLabel,
  standingTone,
  subscriptionName,
  type CancelRenewalState,
  type Confirmation,
} from "@/lib/account/billing";
import type { RazorpayHandlerResponse } from "@/lib/account/razorpay-checkout";
import type {
  AccountApiAddonOffer,
  AccountApiBillingState,
  AccountApiBillingSubscription,
  AccountApiPublicPricing,
} from "@/lib/admin/account-api";
import { PURCHASES_OPEN_SOON } from "@/lib/account/commerce";
import { planLabel } from "@/lib/admin/plan-catalogue";
import type { BillingView, InvoicesView } from "@/lib/dal/billing";

type AccountBillingProps = {
  billing: BillingView;
  invoices: InvoicesView;
  /** The public price list: names, prices before GST, and the add-ons. */
  pricing?: AccountApiPublicPricing | null;
  startAddonCheckout?: Parameters<typeof BillingAddons>[0]["startAddonCheckout"];
  confirmAddonCheckout?: Parameters<typeof BillingAddons>[0]["confirmAddonCheckout"];
  cancelAddon?: Parameters<typeof BillingAddons>[0]["cancelAddon"];
  startCheckout: Parameters<typeof BillingPlans>[0]["startCheckout"];
  confirmCheckout: (input: RazorpayHandlerResponse) => Promise<Confirmation>;
  checkCoupon?: Parameters<typeof BillingPlans>[0]["checkCoupon"];
  cancelAction: (state: CancelRenewalState, formData: FormData) => Promise<CancelRenewalState>;
  now?: number | undefined;
};

const PAYMENT_COLUMNS = [
  { key: "when", label: "Date" },
  { key: "what", label: "For" },
  { key: "amount", label: "Amount", align: "end" as const },
  { key: "status", label: "Status" },
];

const INVOICE_COLUMNS = [
  { key: "when", label: "Issued" },
  { key: "number", label: "Invoice" },
  { key: "amount", label: "Amount", align: "end" as const },
  { key: "status", label: "Status" },
  { key: "link", label: "" },
];

function SubscriptionSummary({ billing }: { billing: AccountApiBillingState }) {
  const subscription: AccountApiBillingSubscription | null = billing.subscription;
  if (!subscription) {
    return (
      <EmptyState
        title="No subscription."
        description="This account is not paying for a plan. Choose one below."
        compact
      />
    );
  }
  const endsAt = subscription.paid_through ?? subscription.current_end;
  return (
    <KeyValue columns={2}>
      <KeyValueRow label="Status">
        <StatusPill
          value={subscription.standing}
          label={standingLabel(subscription.standing)}
          tone={standingTone(subscription.standing)}
        />
      </KeyValueRow>
      <KeyValueRow label="Subscription">
        {subscriptionName(subscription)}
        <span className="data-table__secondary">
          {priceLine(subscription.amount, subscription.currency, subscription.interval)}
        </span>
        {subscription.coupon_code && (
          <span className="data-table__secondary">
            With discount code <code className="mono">{subscription.coupon_code}</code>
          </span>
        )}
      </KeyValueRow>
      <KeyValueRow label="Next charge">
        {subscription.next_charge_at ? (
          <LocalTime value={subscription.next_charge_at} />
        ) : (
          <span className="quiet">None: this subscription does not renew</span>
        )}
      </KeyValueRow>
      <KeyValueRow label="Paid until">
        <LocalTime value={endsAt} fallback="Not yet paid" />
      </KeyValueRow>
      <KeyValueRow label="Payment method">{paymentMethodLabel(billing.payment_method)}</KeyValueRow>
      {billing.scheduled && (
        <KeyValueRow label="Next plan">
          {subscriptionName(billing.scheduled)}
          <span className="data-table__secondary">
            From <LocalTime value={billing.scheduled.starts_at} fallback="your next renewal" />
          </span>
        </KeyValueRow>
      )}
    </KeyValue>
  );
}

function StandingNotice({ billing }: { billing: AccountApiBillingState }) {
  const subscription = billing.subscription;
  if (!subscription) return null;
  if (subscription.standing === "past_due") {
    return (
      <Callout role="status" tone="attention" title="Your last renewal did not go through">
        Razorpay is trying the payment again. Your plan carries on until{" "}
        <LocalTime value={subscription.grace_ends_at} fallback="the grace period ends" />; if no
        payment goes through by then, this account has no plan and the desktop app locks.
      </Callout>
    );
  }
  if (subscription.standing === "lapsed" || subscription.standing === "halted") {
    return (
      <Callout role="status" tone="danger" title="Your subscription stopped after failed payments">
        This account is back on Free. Subscribe again below to restore{" "}
        {planLabel(subscription.plan)}.
      </Callout>
    );
  }
  if (subscription.standing === "refunded") {
    return (
      <Callout role="status" tone="attention" title="Your last payment was refunded">
        The period it paid for has ended, so this account is on Free until the next payment.
      </Callout>
    );
  }
  return null;
}

/**
 * The account's billing: what it pays for and how that stands, the plans to choose from, the
 * payments made and Razorpay's invoices for them.
 *
 * Every figure here is the service's: a status from what Razorpay told it, a price from the
 * Razorpay plan, a payment from Razorpay's own record. The page never decides one.
 */
export function AccountBilling({
  billing,
  invoices,
  pricing = null,
  startAddonCheckout,
  confirmAddonCheckout,
  cancelAddon,
  startCheckout,
  confirmCheckout,
  checkCoupon,
  cancelAction,
  now,
}: AccountBillingProps) {
  // The add-ons the plan may have, beside the plans: what each adds and costs, Buy and Cancel.
  // Shown while payments are off too, with nothing to press, so the page lists what is sold.
  const addonsSection = (
    state: AccountApiBillingState | null,
    addonOffers: readonly AccountApiAddonOffer[],
    plan: "pro" | "desk" | null,
    selling: boolean,
  ) =>
    pricing &&
    pricing.addons.length > 0 &&
    startAddonCheckout &&
    confirmAddonCheckout &&
    cancelAddon ? (
      <Section
        id="account-subscription-addons"
        eyebrow="Add-ons"
        title="Add-ons"
        description="Add-ons need a plan, are billed with it and end with it."
      >
        <BillingAddons
          pricing={pricing}
          billing={state}
          addonOffers={addonOffers}
          plan={plan}
          selling={selling}
          startAddonCheckout={startAddonCheckout}
          confirmAddonCheckout={confirmAddonCheckout}
          cancelAddon={cancelAddon}
        />
      </Section>
    ) : null;

  if (billing.status === "off") {
    return pricing ? (
      <>
        <PurchasesOpenSoon pricing={pricing} />
        {addonsSection(null, [], null, false)}
      </>
    ) : null;
  }
  if (billing.status !== "ready") {
    return (
      <Section id="account-subscription-billing" eyebrow="Billing" title="Billing">
        <Callout role="status" tone="attention" compact>
          Billing could not be loaded just now. Your plan and allowances above are current.
        </Callout>
      </Section>
    );
  }
  const state = billing.data.billing;
  const offers = billing.data.offers ?? [];
  const hasHistory = state.subscription !== null || state.payments.length > 0;
  // Payments switched off (until the Razorpay account is approved): the plans are said plainly
  // as coming, never as broken.
  if (!state.enabled && !hasHistory)
    return pricing ? (
      <>
        <PurchasesOpenSoon pricing={pricing} />
        {addonsSection(state, [], null, false)}
      </>
    ) : null;
  const paidPlan =
    subscription_plan(state) === "pro" || subscription_plan(state) === "desk"
      ? (subscription_plan(state) as "pro" | "desk")
      : null;
  const subscription = state.subscription;
  const mode = cancelMode(state);

  return (
    <>
      <Section id="account-subscription-billing" eyebrow="Billing" title="Billing">
        <StandingNotice billing={state} />
        <Card
          eyebrow="Subscription"
          titleId="account-subscription-billing-card"
          title={
            subscription ? `${planLabel(subscription.plan)} through Razorpay` : "Not subscribed"
          }
        >
          <SubscriptionSummary billing={state} />
          {mode && (
            <BillingCancel
              action={cancelAction}
              mode={mode}
              refunded={subscription?.standing === "refunded"}
              endsAt={subscription?.paid_through ?? subscription?.current_end ?? null}
              planName={subscription ? planLabel(subscription.plan) : "Your plan"}
            />
          )}
        </Card>
      </Section>

      {state.enabled && offers.length > 0 && (
        <Section id="account-subscription-plans" eyebrow="Plans" title="Choose a plan">
          <BillingPlans
            offers={offers}
            billing={state}
            pricing={pricing}
            startCheckout={startCheckout}
            confirmCheckout={confirmCheckout}
            checkCoupon={checkCoupon}
          />
        </Section>
      )}
      {!state.enabled && pricing && <PurchasesOpenSoon pricing={pricing} />}

      {addonsSection(state, billing.data.addon_offers ?? [], paidPlan, state.enabled)}

      {hasHistory && (
        <Section id="account-subscription-payments" eyebrow="Payments" title="Payments">
          <DataTable
            columns={PAYMENT_COLUMNS}
            caption="Payments"
            scroll={false}
            isEmpty={state.payments.length === 0}
            empty={<EmptyState title="No payments yet." compact />}
          >
            {state.payments.map((payment) => (
              <tr key={payment.id}>
                <td>
                  <Timestamp value={payment.occurred_at} now={now} mode="both" fallback="Unknown" />
                </td>
                <td>
                  <span className="data-table__primary">
                    {payment.kind === "refund"
                      ? "Refund"
                      : payment.plan
                        ? subscriptionName(payment)
                        : "Subscription"}
                  </span>
                  {payment.failure_reason && (
                    <span className="data-table__secondary">
                      {payment.failure_reason.replaceAll("_", " ")}
                    </span>
                  )}
                </td>
                <td className="num">
                  {payment.kind === "refund" ? "−" : ""}
                  {formatMoney(payment.amount, payment.currency)}
                  {payment.kind === "charge" && payment.amount_refunded > 0 && (
                    <span className="data-table__secondary">
                      {formatMoney(payment.amount_refunded, payment.currency)} refunded
                    </span>
                  )}
                </td>
                <td>
                  <StatusPill
                    value={payment.status}
                    label={paymentStatusLabel(payment.kind, payment.status)}
                    tone={paymentStatusTone(payment.kind, payment.status)}
                  />
                </td>
              </tr>
            ))}
          </DataTable>
        </Section>
      )}

      {hasHistory && (
        <Section id="account-subscription-invoices" eyebrow="Invoices" title="Invoices">
          {invoices.status !== "ready" ? (
            <Callout role="status" tone="attention" compact>
              Invoices could not be loaded from Razorpay just now. Each one is also emailed to you
              when it is issued.
            </Callout>
          ) : (
            <DataTable
              columns={INVOICE_COLUMNS}
              caption="Invoices"
              scroll={false}
              isEmpty={invoices.data.invoices.length === 0}
              empty={<EmptyState title="No invoices yet." compact />}
            >
              {invoices.data.invoices.map((invoice) => (
                <tr key={invoice.id}>
                  <td>
                    <Timestamp value={invoice.issued_at} now={now} fallback="Unknown" />
                  </td>
                  <td className="mono">{invoice.number || invoice.id}</td>
                  <td className="num">
                    {invoice.amount === null ? "" : formatMoney(invoice.amount, invoice.currency)}
                  </td>
                  <td>
                    <StatusPill value={invoice.status} />
                  </td>
                  <td>
                    {invoice.url && (
                      <a
                        className="text-link"
                        href={invoice.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        View invoice
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </DataTable>
          )}
        </Section>
      )}
    </>
  );
}

/** The plan the account pays for now, read from its subscription's standing. */
function subscription_plan(state: AccountApiBillingState): string | null {
  const current = state.subscription;
  if (!current) return null;
  return ["active", "cancelling", "past_due", "changing"].includes(current.standing)
    ? current.plan
    : null;
}

/** The plans while payments are switched off: two boxes with everything but a working button. */
function PurchasesOpenSoon({
  pricing,
  current,
}: {
  pricing: AccountApiPublicPricing;
  current?: string | null | undefined;
}) {
  return (
    <Section
      id="account-subscription-plans"
      eyebrow="Plans"
      title="Choose a plan"
      description="Prices before GST. Nothing is charged until purchases open."
      actions={<Badge>{PURCHASES_OPEN_SOON.replace(/\.$/u, "")}</Badge>}
    >
      <div className="plan-grid">
        {pricing.plans.map((plan) => {
          const month = plan.prices.INR.month;
          const dollars = plan.prices.USD.month;
          const paid = plan.key === "pro" || plan.key === "desk" ? plan.key : null;
          return (
            <PlanBox
              key={plan.key}
              id={`soon-plan-${plan.slug}`}
              name={plan.name}
              tags={[
                ...(plan.badge ? [plan.badge] : []),
                ...(current && current === plan.key ? ["Current"] : []),
              ]}
              current={Boolean(current && current === plan.key)}
              price={month ? month.display : "To be announced"}
              per={month ? "a month + GST" : undefined}
              alternative={dollars ? `${dollars.display} a month outside India` : undefined}
              tagline={plan.tagline}
              features={planFeatures(plan)}
              limits={paid ? planBoxLimits(paid, plan) : []}
              action={
                <Button block disabled>
                  {PURCHASES_OPEN_SOON}
                </Button>
              }
            />
          );
        })}
      </div>
    </Section>
  );
}
