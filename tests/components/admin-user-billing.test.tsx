import { render, screen, within } from "@testing-library/react";

import { AdminUserBilling } from "@/components/admin/admin-user-billing";
import type { AccountApiAdminUserBilling } from "@/lib/admin/account-api";
import { PAID_PRO, SUBSCRIPTION_ID } from "../fixtures/billing";

const USER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";

function adminBilling(
  overrides: Partial<AccountApiAdminUserBilling> = {},
): AccountApiAdminUserBilling {
  return {
    ok: true,
    correlation_id: "qt-admin-billing",
    user_id: USER_ID,
    billing: PAID_PRO,
    subscriptions: [PAID_PRO.subscription],
    events: [
      {
        event_id: "evt_1",
        event_type: "subscription.charged",
        outcome: "applied",
        razorpay_subscription_id: SUBSCRIPTION_ID,
        event_created_at: "2026-12-01T10:00:05Z",
        received_at: "2026-12-01T10:00:06Z",
      },
    ],
    webhook_configured: true,
    ...overrides,
  };
}

it("shows staff the account's subscription, its payments and every webhook event that reached it", () => {
  render(<AdminUserBilling billing={adminBilling()} />);
  expect(screen.getByText("Razorpay test mode: no real money moves.")).toBeInTheDocument();
  expect(
    within(screen.getByRole("table", { name: "Subscriptions" })).getByText(SUBSCRIPTION_ID),
  ).toBeInTheDocument();
  expect(
    within(screen.getByRole("table", { name: "Payments" })).getByText("pay_PRO00000000001"),
  ).toBeInTheDocument();
  const events = screen.getByRole("table", { name: "Webhook events received" });
  expect(within(events).getByText("Subscription Charged")).toBeInTheDocument();
  expect(within(events).getByText("Applied")).toBeInTheDocument();
});

it("warns when the webhook secret is missing, and says so when billing could not be read", () => {
  const { unmount } = render(
    <AdminUserBilling billing={adminBilling({ webhook_configured: false })} />,
  );
  expect(screen.getByText(/webhook secret is not set/u)).toBeInTheDocument();
  unmount();
  render(<AdminUserBilling billing={null} />);
  expect(
    screen.getByText("Billing could not be read just now. The plan above is current."),
  ).toBeInTheDocument();
});

it("renders nothing when the page was given no billing", () => {
  const { container } = render(<AdminUserBilling billing={undefined} />);
  expect(container).toBeEmptyDOMElement();
});
