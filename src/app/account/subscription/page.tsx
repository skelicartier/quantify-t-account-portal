import type { Metadata } from "next";

import {
  cancelAddon,
  cancelRenewal,
  checkCoupon,
  confirmAddonCheckout,
  confirmCheckout,
  startAddonCheckout,
  startCheckout,
} from "@/app/account/subscription/actions";
import { AccessHoldPage } from "@/components/account/access-banner";
import { AccountBilling } from "@/components/account/account-billing";
import { AccountSubscription } from "@/components/account/account-subscription";
import { AccountAccessHeldError, getCurrentAccessHold } from "@/lib/dal/access";
import { getBilling, getInvoices, getPublicPricing } from "@/lib/dal/billing";
import { requireSatisfiedAssurance } from "@/lib/dal/assurance-guard";
import { requireCurrentSubscription, type AccountSubscriptionView } from "@/lib/dal/subscription";
import { requestNow } from "@/lib/request-time";

export const metadata: Metadata = { title: "Subscription" };
export const dynamic = "force-dynamic";

const TITLE = "Subscription";
const TITLE_ID = "account-subscription-heading";

export default async function AccountSubscriptionPage() {
  // The passkey door comes before the hold: a client navigation renders this page without
  // the account layout, so the layout's check does not run for it.
  await requireSatisfiedAssurance();
  // A plan is part of the product. A held account has none to read yet, and says so.
  const hold = await getCurrentAccessHold();
  if (hold) return <AccessHoldPage title={TITLE} titleId={TITLE_ID} hold={hold} />;

  let view: AccountSubscriptionView;
  try {
    view = await requireCurrentSubscription();
  } catch (error) {
    if (error instanceof AccountAccessHeldError) {
      return <AccessHoldPage title={TITLE} titleId={TITLE_ID} hold={error.hold} withMessage />;
    }
    throw error;
  }

  // Billing is read beside the plan and degrades on its own: a Razorpay outage must not hide
  // the plan someone already has.
  const [billing, invoices, pricing] = await Promise.all([
    getBilling(),
    getInvoices(),
    getPublicPricing(),
  ]);
  const now = requestNow();
  const selfServe = billing.status === "ready" && billing.data.billing.enabled;

  return (
    <AccountSubscription
      view={view}
      now={now}
      selfServe={selfServe}
      billing={
        <AccountBilling
          billing={billing}
          invoices={invoices}
          pricing={pricing.status === "ready" ? pricing.data : null}
          startAddonCheckout={startAddonCheckout}
          confirmAddonCheckout={confirmAddonCheckout}
          cancelAddon={cancelAddon}
          startCheckout={startCheckout}
          confirmCheckout={confirmCheckout}
          checkCoupon={checkCoupon}
          cancelAction={cancelRenewal}
          now={now}
        />
      }
    />
  );
}
