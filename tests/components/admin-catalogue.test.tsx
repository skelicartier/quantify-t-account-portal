import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AdminPlans } from "@/components/admin/admin-plans";
import type { AdminPlansAccess } from "@/lib/admin/access";
import type { AccountApiMe } from "@/lib/admin/account-api";
import type { AdminPlanEditState } from "@/lib/admin/plans";
import type { AssuranceState } from "@/lib/auth/assurance";
import { adminCatalogue } from "../fixtures/catalogue";

/**
 * /admin/plans with the catalogue: the Razorpay check (a rupee plan must charge price x 1.18),
 * the module matrix, the add-ons with what each adds and whether it is on sale, and the
 * Owner's editors for tabs, add-ons and listings.
 */

const me: AccountApiMe = {
  ok: true,
  correlation_id: "qt-me",
  user: {
    user_id: "860aac31-73fb-4e10-8f3f-bfcf22a71c11",
    email: "owner@example.test",
    is_active: true,
  },
  role: {
    effective: "owner",
    database: "owner",
    legacy: null,
    mismatch: "missing-in-legacy",
    break_glass: false,
  },
  capabilities: ["account:read-self", "account:read-any", "subscription:write", "plans:write"],
  environment: "production",
};

const assurance: AssuranceState = {
  verifiedTotpFactors: [],
  unverifiedTotpFactorIds: [],
  currentLevel: "aal2",
  requiredLevel: "aal2",
  mfaEnrolled: true,
  challengeRequired: false,
  levelReadable: true,
  factorsReadable: true,
};

function access(canEdit: boolean): AdminPlansAccess {
  return { status: "authorized", me, assurance, plans: adminCatalogue(), canEdit };
}

/** A section and the table inside it share a name; the section comes first. */
function section(name: string): HTMLElement {
  return screen.getAllByRole("region", { name })[0]!;
}

const action = vi.fn(async (): Promise<AdminPlanEditState> => ({
  status: "success",
  message: "Saved.",
}));

it("warns when a rupee Razorpay plan does not charge price x 1.18", () => {
  render(<AdminPlans access={access(false)} />);
  const check = section("Razorpay check");
  expect(within(check).getByRole("alert")).toHaveTextContent(
    "Razorpay plan plan_DESKMONTHLY01 charges ₹24,999; it should charge ₹29,498.82",
  );
  expect(within(check).getByText("Wrong amount")).toBeInTheDocument();
  expect(within(check).getByText("Right amount")).toBeInTheDocument();
});

it("draws the module matrix: tabs by plan, and the add-ons that open each", () => {
  render(<AdminPlans access={access(false)} />);
  const matrix = screen.getByRole("region", { name: "Modules by plan" });
  const theses = within(matrix).getByRole("row", { name: /Theses/u });
  // No plan, Terminal, Terminal Pro, Enterprise.
  expect(
    within(theses)
      .getAllByText(/Open|Shut/u)
      .map((cell) => cell.textContent),
  ).toEqual(["Shut", "Shut", "Open", "Open"]);
  const trade = within(matrix).getByRole("row", { name: /Trade Desk/u });
  expect(trade).toHaveTextContent("Trading pack");
  expect(within(matrix).getByRole("row", { name: /Account/u })).toHaveTextContent("Always open");
  // The tabs are not repeated in the table of plan values.
  expect(within(section("Plans by setting")).queryByText("Theses")).toBeNull();
});

it("lists each add-on with what it adds, its price before GST and why it is not on sale", () => {
  render(<AdminPlans access={access(false)} />);
  const addons = section("Add-ons");
  const ai = within(addons).getByRole("row", { name: /AI Plus/u });
  expect(ai).toHaveTextContent("+1,000 AI chat messages · Claude Opus for chat · +$10 of AI a day");
  expect(ai).toHaveTextContent("₹4,999 + GST · $59 a month");
  expect(ai).toHaveTextContent("No Razorpay plan");
  expect(within(addons).getByRole("row", { name: /Trading pack/u })).toHaveTextContent("On sale");
  const derivatives = within(addons).getByRole("row", { name: /Derivatives pack/u });
  expect(derivatives).toHaveTextContent("Not offered");
  expect(derivatives).toHaveTextContent("not licensed for a paid product");
});

it("offers the editors to the Owner alone", async () => {
  const { unmount } = render(
    <AdminPlans
      access={access(false)}
      modulesAction={action}
      addonAction={action}
      listingAction={action}
    />,
  );
  expect(screen.queryByRole("region", { name: "Change a plan's tabs" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Change or make an add-on" })).toBeNull();
  unmount();

  const user = userEvent.setup();
  render(
    <AdminPlans
      access={access(true)}
      modulesAction={action}
      addonAction={action}
      listingAction={action}
    />,
  );
  const tabs = screen.getByRole("region", { name: "Change a plan's tabs" });
  expect(within(tabs).getByRole("checkbox", { name: "Account" })).toBeDisabled();
  expect(within(tabs).getByRole("checkbox", { name: "Dashboard" })).toBeChecked();
  expect(within(tabs).getByRole("checkbox", { name: "Theses" })).not.toBeChecked();

  const editor = screen.getByRole("region", { name: "Change or make an add-on" });
  await user.selectOptions(within(editor).getByLabelText("Add-on"), "new:data_pack");
  expect(within(editor).getByLabelText("Pack id")).toBeInTheDocument();
  expect(
    within(editor).getByRole("checkbox", { name: "Bought from the data vendor" }),
  ).not.toBeChecked();
  expect(
    within(editor).getByText(/Shown to customers under “Real-time exchange data”/u),
  ).toBeInTheDocument();

  await user.selectOptions(within(editor).getByLabelText("Add-on"), "derivatives_pack");
  expect(within(editor).getByRole("status")).toHaveTextContent("not licensed for a paid product");

  const listing = screen.getByRole("region", { name: "Change what a plan is sold as" });
  expect(within(listing).getByLabelText("Features")).toHaveValue(
    "Dashboard and watchlists\nMarket data across equities, funds, FX, crypto and commodities\nDeep Research ({deep_research} runs / month)",
  );
  expect(within(listing).getByLabelText("Monthly · ₹ before GST")).toHaveValue("14000");
});

it("says a refused listing price once, under the price, and keeps what was typed", async () => {
  const user = userEvent.setup();
  const refuse = vi.fn(async () => ({
    status: "error" as const,
    message: "Enter the monthly INR price in rupees before GST, or leave it empty.",
    field: "price:INR:monthly",
    plan: "pro",
  }));
  render(<AdminPlans access={access(true)} listingAction={refuse} />);
  const listing = screen.getByRole("region", { name: "Change what a plan is sold as" });
  const name = within(listing).getByLabelText("Name");
  await user.clear(name);
  await user.type(name, "Terminal X");
  const price = within(listing).getByLabelText("Monthly · ₹ before GST");
  await user.clear(price);
  await user.type(price, "lots");
  await user.click(within(listing).getByRole("button", { name: /^Save / }));
  expect(
    await within(listing).findAllByText(
      "Enter the monthly INR price in rupees before GST, or leave it empty.",
    ),
  ).toHaveLength(1);
  expect(price).toHaveAttribute("aria-invalid", "true");
  expect(name).not.toHaveAttribute("aria-invalid", "true");
  expect(name).toHaveValue("Terminal X");
  expect(price).toHaveValue("lots");
});
