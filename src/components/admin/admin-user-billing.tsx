import { Callout } from "@/components/ui/callout";
import { Section } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { KeyValue, KeyValueRow } from "@/components/ui/key-value";
import { LocalTime } from "@/components/ui/local-time";
import { StatusPill } from "@/components/ui/status-pill";
import { Timestamp } from "@/components/ui/timestamp";
import {
  formatMoney,
  paymentMethodLabel,
  paymentStatusLabel,
  paymentStatusTone,
  priceLine,
  standingLabel,
  standingTone,
  subscriptionName,
} from "@/lib/account/billing";
import type { AccountApiAdminUserBilling } from "@/lib/admin/account-api";
import { formatLabel } from "@/lib/format";

type AdminUserBillingProps = {
  /** `null` when it could not be read; `undefined` when the page was given none. */
  billing: AccountApiAdminUserBilling | null | undefined;
  now?: number | undefined;
};

const SUBSCRIPTION_COLUMNS = [
  { key: "subscription", label: "Subscription" },
  { key: "status", label: "Status" },
  { key: "paid", label: "Paid until" },
  { key: "id", label: "Razorpay id" },
];

const PAYMENT_COLUMNS = [
  { key: "when", label: "Date" },
  { key: "amount", label: "Amount", align: "end" as const },
  { key: "status", label: "Status" },
  { key: "id", label: "Razorpay id" },
];

const EVENT_COLUMNS = [
  { key: "when", label: "Received" },
  { key: "event", label: "Event" },
  { key: "outcome", label: "Outcome" },
];

/**
 * One account's billing, for staff: what Razorpay has said about its subscriptions, the
 * payments it recorded, and every webhook event that reached it. The events are what tell a
 * payment Razorpay never reported from one this service did not apply.
 *
 * Read-only on purpose. A refund or a cancellation is made in Razorpay's dashboard; its
 * webhook brings the account here into line.
 */
export function AdminUserBilling({ billing, now }: AdminUserBillingProps) {
  if (billing === undefined) return null;
  if (billing === null) {
    return (
      <Section id="admin-user-billing" title="Billing" eyebrow="Razorpay">
        <Callout role="status" tone="attention" compact>
          Billing could not be read just now. The plan above is current.
        </Callout>
      </Section>
    );
  }
  const state = billing.billing;
  const subscription = state.subscription;
  const subscriptions = billing.subscriptions.filter((entry) => entry !== null);

  return (
    <Section
      id="admin-user-billing"
      title="Billing"
      eyebrow="Razorpay"
      description={
        state.mode === "test"
          ? "Razorpay test mode: no real money moves."
          : state.mode === "live"
            ? "Razorpay, live keys."
            : "Razorpay is not set up on this deployment."
      }
    >
      {!billing.webhook_configured && (
        <Callout role="status" tone="danger" compact>
          The Razorpay webhook secret is not set, so renewals, failures and refunds are not being
          applied.
        </Callout>
      )}
      <KeyValue columns={2}>
        <KeyValueRow label="Standing">
          <StatusPill
            value={state.standing}
            label={standingLabel(state.standing)}
            tone={standingTone(state.standing)}
          />
        </KeyValueRow>
        <KeyValueRow label="Subscription">
          {subscription ? (
            <>
              {subscriptionName(subscription)}
              <span className="data-table__secondary">
                {priceLine(subscription.amount, subscription.currency, subscription.interval)}
              </span>
            </>
          ) : (
            <span className="quiet">None</span>
          )}
        </KeyValueRow>
        <KeyValueRow label="Next charge">
          <LocalTime value={subscription?.next_charge_at} fallback="None" />
        </KeyValueRow>
        <KeyValueRow label="Payment method">{paymentMethodLabel(state.payment_method)}</KeyValueRow>
        <KeyValueRow label="Add-ons">
          {(state.addons ?? []).length === 0 ? (
            <span className="quiet">None</span>
          ) : (
            (state.addons ?? []).map((addon) => (
              <span key={addon.key} className="data-table__secondary">
                {`${addon.name} · ${standingLabel(addon.standing)}${addon.gives ? "" : " · gives nothing now: no plan"}`}
              </span>
            ))
          )}
        </KeyValueRow>
      </KeyValue>

      <DataTable
        columns={SUBSCRIPTION_COLUMNS}
        caption="Subscriptions"
        scroll={false}
        isEmpty={subscriptions.length === 0}
        empty={<EmptyState title="This account has never subscribed." compact />}
      >
        {subscriptions.map((entry) => (
          <tr key={entry.id}>
            <td>
              <span className="data-table__primary">{subscriptionName(entry)}</span>
              <span className="data-table__secondary">
                {formatMoney(entry.amount, entry.currency)}
              </span>
            </td>
            <td>
              <StatusPill
                value={entry.standing}
                label={standingLabel(entry.standing)}
                tone={standingTone(entry.standing)}
              />
            </td>
            <td>
              <LocalTime value={entry.paid_through} fallback="Not paid" />
            </td>
            <td className="mono">{entry.razorpay_subscription_id || "Not made"}</td>
          </tr>
        ))}
      </DataTable>

      <DataTable
        columns={PAYMENT_COLUMNS}
        caption="Payments"
        scroll={false}
        isEmpty={state.payments.length === 0}
        empty={<EmptyState title="No payments recorded." compact />}
      >
        {state.payments.map((payment) => (
          <tr key={payment.id}>
            <td>
              <Timestamp value={payment.occurred_at} now={now} mode="both" fallback="Unknown" />
            </td>
            <td className="num">
              {payment.kind === "refund" ? "−" : ""}
              {formatMoney(payment.amount, payment.currency)}
            </td>
            <td>
              <StatusPill
                value={payment.status}
                label={paymentStatusLabel(payment.kind, payment.status)}
                tone={paymentStatusTone(payment.kind, payment.status)}
              />
              {payment.failure_reason && (
                <span className="data-table__secondary">
                  {payment.failure_reason.replaceAll("_", " ")}
                </span>
              )}
            </td>
            <td className="mono">{payment.id}</td>
          </tr>
        ))}
      </DataTable>

      <DataTable
        columns={EVENT_COLUMNS}
        caption="Webhook events received"
        scroll={false}
        isEmpty={billing.events.length === 0}
        empty={<EmptyState title="No webhook events have reached this account." compact />}
      >
        {billing.events.map((event) => (
          <tr key={event.event_id}>
            <td>
              <Timestamp value={event.received_at} now={now} mode="both" fallback="Unknown" />
            </td>
            <td>{formatLabel(event.event_type)}</td>
            <td>
              <StatusPill
                value={event.outcome}
                label={formatLabel(event.outcome)}
                tone={
                  event.outcome === "applied"
                    ? "live"
                    : event.outcome === "unmatched"
                      ? "danger"
                      : "neutral"
                }
              />
            </td>
          </tr>
        ))}
      </DataTable>
    </Section>
  );
}
