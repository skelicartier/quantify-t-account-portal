"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { BillingCancel } from "@/components/account/billing-cancel";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { LocalTime } from "@/components/ui/local-time";
import { Spinner } from "@/components/ui/spinner";
import { StatusPill } from "@/components/ui/status-pill";
import {
  standingLabel,
  standingTone,
  type BillingCurrency,
  type BillingInterval,
  type CancelRenewalState,
  type CheckoutStart,
  type Confirmation,
  type PaidPlan,
} from "@/lib/account/billing";
import { payOnce } from "@/lib/account/checkout-runner";
import {
  PURCHASES_OPEN_SOON,
  addonOffer,
  addonsForPlan,
  dataPacksOnRequest,
  listedPrice,
} from "@/lib/account/commerce";
import type { RazorpayConstructor, RazorpayHandlerResponse } from "@/lib/account/razorpay-checkout";
import type {
  AccountApiAddonOffer,
  AccountApiBillingState,
  AccountApiPublicPricing,
} from "@/lib/admin/account-api";

type BillingAddonsProps = {
  pricing: AccountApiPublicPricing;
  billing: AccountApiBillingState | null;
  addonOffers: readonly AccountApiAddonOffer[];
  /** The plan the account is on, when it is on Terminal or Terminal Pro. */
  plan: PaidPlan | null;
  selling: boolean;
  startAddonCheckout: (input: {
    addon: string;
    interval: BillingInterval;
    currency: BillingCurrency;
  }) => Promise<CheckoutStart>;
  confirmAddonCheckout: (input: RazorpayHandlerResponse) => Promise<Confirmation>;
  cancelAddon: (state: CancelRenewalState, formData: FormData) => Promise<CancelRenewalState>;
  loadCheckout?: () => Promise<RazorpayConstructor>;
  pollMs?: number;
  timeoutMs?: number;
};

type Phase =
  | { kind: "idle" }
  | { kind: "busy"; addon: string; stage: "opening" | "paying" | "confirming" }
  | { kind: "done"; addon: string }
  | { kind: "error"; message: string };

/**
 * The add-ons for the account's plan: what each adds and costs, whether the account has it,
 * and Buy or Cancel for each. An add-on is billed in the plan's own period and currency, so
 * the two renew together and read as one bill.
 */
export function BillingAddons({
  pricing,
  billing,
  addonOffers,
  plan,
  selling,
  startAddonCheckout,
  confirmAddonCheckout,
  cancelAddon,
  loadCheckout,
  pollMs,
  timeoutMs,
}: BillingAddonsProps) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const interval: BillingInterval =
    billing?.subscription?.interval === "yearly" ? "yearly" : "monthly";
  const currency: BillingCurrency = billing?.subscription?.currency === "USD" ? "USD" : "INR";
  const shown = plan ? addonsForPlan(pricing, plan) : pricing.addons;
  const owned = new Map((billing?.addons ?? []).map((entry) => [entry.key, entry]));
  const busy = phase.kind === "busy";
  const onRequest = dataPacksOnRequest(pricing);

  async function buy(addon: string) {
    setPhase({ kind: "busy", addon, stage: "opening" });
    const outcome = await payOnce({
      start: () => startAddonCheckout({ addon, interval, currency }),
      confirm: confirmAddonCheckout,
      alive: () => alive.current,
      onStage: (stage) => setPhase({ kind: "busy", addon, stage }),
      ...(loadCheckout ? { loadCheckout } : {}),
      ...(pollMs !== undefined ? { pollMs } : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    });
    if (outcome === null) return;
    if (outcome.kind === "confirmed") {
      setPhase({ kind: "done", addon });
      router.refresh();
    } else if (outcome.kind === "dismissed") {
      setPhase({ kind: "idle" });
    } else if (outcome.kind === "slow") {
      setPhase({
        kind: "error",
        message:
          "Your payment is still being confirmed. Refresh in a few minutes, or contact support.",
      });
    } else {
      setPhase({ kind: "error", message: outcome.message });
    }
  }

  return (
    <div className="stack">
      {!selling && (
        <Callout role="status" tone="attention" compact>
          {PURCHASES_OPEN_SOON}
        </Callout>
      )}
      {selling && !plan && (
        <p className="quiet">An add-on goes on top of a plan. Choose a plan first.</p>
      )}
      <div className="addon-list">
        {shown.map((addon) => {
          const entry = owned.get(addon.key);
          const cell = listedPrice(addon, interval, currency);
          const onSale = Boolean(cell && addonOffer(addonOffers, addon.key, interval, currency));
          const subscription = entry?.subscription;
          const ends = subscription?.paid_through ?? subscription?.current_end ?? null;
          const cancellable =
            entry &&
            subscription &&
            !subscription.cancel_at_period_end &&
            entry.standing !== "cancelling";
          const working = phase.kind === "busy" && phase.addon === addon.key;
          return (
            <div key={addon.key} className="addon-row">
              <div>
                <div className="addon-row__name">{addon.name}</div>
                <div className="quiet">{addon.description}</div>
                <div className="quiet">
                  {cell
                    ? `${cell.display} a ${interval === "yearly" ? "year" : "month"}${currency === "INR" ? " + GST" : ""}`
                    : "Price to be announced"}
                </div>
              </div>
              <div className="addon-row__actions">
                {entry && (
                  <StatusPill
                    value={entry.standing}
                    label={entry.gives ? standingLabel(entry.standing) : "Paused: no plan"}
                    tone={entry.gives ? standingTone(entry.standing) : "attention"}
                  />
                )}
                {entry && ends && subscription?.cancel_at_period_end && (
                  <span className="quiet">
                    Ends <LocalTime value={ends} />
                  </span>
                )}
                {!entry && selling && plan && (
                  <Button
                    variant="primary"
                    size="small"
                    onClick={() => void buy(addon.key)}
                    disabled={busy || !onSale}
                    busy={working}
                  >
                    {onSale ? "Buy" : "Not on sale yet"}
                  </Button>
                )}
                {cancellable && (
                  <BillingCancel
                    action={cancelAddon}
                    endsAt={ends}
                    planName={addon.name}
                    addon={addon.key}
                  />
                )}
              </div>
            </div>
          );
        })}
        {onRequest && (
          <div className="addon-row">
            <div>
              <div className="addon-row__name">{onRequest.label}</div>
              <div className="quiet">
                Extra markets or real-time exchange feeds beyond the plan&rsquo;s own data.
              </div>
            </div>
            <div className="addon-row__actions">
              <span className="quiet">
                {onRequest.status}:{" "}
                <a href={`mailto:${onRequest.contactEmail}`}>{onRequest.contactEmail}</a>
              </span>
            </div>
          </div>
        )}
      </div>
      {phase.kind === "busy" && phase.stage === "confirming" && (
        <div className="billing-confirming" role="status" aria-live="polite">
          <Spinner size="block" />
          <p className="billing-confirming__title">Confirming payment</p>
          <p className="quiet">This usually takes a few seconds. Keep this page open.</p>
        </div>
      )}
      {phase.kind === "done" && (
        <Callout role="status" tone="success" compact>
          Payment confirmed. The add-on is on this account now.
        </Callout>
      )}
      {phase.kind === "error" && (
        <Callout role="alert" tone="danger" compact>
          {phase.message}
        </Callout>
      )}
    </div>
  );
}
