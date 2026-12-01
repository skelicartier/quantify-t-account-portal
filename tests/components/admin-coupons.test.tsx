import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AdminCoupons } from "@/components/admin/admin-coupons";
import type { AdminCouponsAccess } from "@/lib/admin/access";
import type { AccountApiMe } from "@/lib/admin/account-api";
import {
  COUPON_FIELD_RULES,
  INITIAL_ADMIN_COUPON_STATE,
  type AdminCouponActionState,
} from "@/lib/admin/coupons";
import type { AssuranceState } from "@/lib/auth/assurance";
import { FLAT_FOREVER, OFFER_ID, coupon, couponsPayload } from "../fixtures/coupons";

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/coupons",
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const NOW = Date.parse("2026-12-01T12:00:00Z");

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
    mismatch: "match",
    break_glass: false,
  },
  capabilities: ["account:read-any", "coupons:read", "coupons:write"],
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

function authorized(canWrite = true, list = [coupon(), FLAT_FOREVER]): AdminCouponsAccess {
  return { status: "authorized", me, assurance, coupons: couponsPayload(list), canWrite };
}

function renderPage(
  access: AdminCouponsAccess,
  createAction = vi.fn(async (): Promise<AdminCouponActionState> => INITIAL_ADMIN_COUPON_STATE),
) {
  render(<AdminCoupons access={access} now={NOW} createAction={createAction} />);
  return createAction;
}

describe("the table of codes", () => {
  it("shows every column with its unit", () => {
    renderPage(authorized());
    const table = screen.getByRole("table", { name: "Discount codes" });
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((header) => header.textContent);
    expect(headers).toEqual([
      "Code",
      "Discount",
      "Plans",
      "Duration",
      "Window",
      "Used / limit",
      "Status",
    ]);

    const [launch, flat] = within(table).getAllByRole("row").slice(1);
    expect(within(launch!).getByRole("link", { name: "LAUNCH50" })).toHaveAttribute(
      "href",
      "/admin/coupons/LAUNCH50",
    );
    expect(launch).toHaveTextContent("Launch offer");
    expect(launch).toHaveTextContent("50% off");
    expect(launch).toHaveTextContent("Terminal, Terminal Pro");
    expect(launch).toHaveTextContent("Monthly");
    expect(launch).toHaveTextContent("First 3 billing cycles");
    expect(launch).toHaveTextContent("From 1 Dec 2026");
    expect(launch).toHaveTextContent("No end");
    expect(launch).toHaveTextContent("3 / 100");
    expect(launch).toHaveTextContent("1 held by checkouts in progress");
    expect(launch).toHaveTextContent("Active");

    // Money from the smallest unit, with its currency.
    expect(flat).toHaveTextContent("₹500 off");
    expect(flat).toHaveTextContent("Monthly, yearly");
    expect(flat).toHaveTextContent("Every billing cycle");
    expect(flat).toHaveTextContent("Any time");
    expect(flat).toHaveTextContent("7 / no limit");
    expect(flat).not.toHaveTextContent("held");
    expect(flat).toHaveTextContent("Terms fixed");
  });

  it("says when there are no codes, and who can make one", () => {
    renderPage(authorized(false, []));
    expect(screen.getByText("No discount codes yet.")).toBeInTheDocument();
    expect(screen.getByText("An Owner creates them.")).toBeInTheDocument();
  });

  it("says a list it could not read was not read, rather than show it empty", () => {
    renderPage({ status: "unavailable", me, assurance });
    expect(screen.getByRole("alert")).toHaveTextContent("The discount codes could not be read");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByText("No discount codes yet.")).not.toBeInTheDocument();
  });

  it("answers someone without coupons:read like the other admin pages", () => {
    renderPage({ status: "capability-required", me, assurance, capability: "coupons:read" });
    expect(screen.getByRole("heading", { name: "Coupons is not available" })).toBeInTheDocument();
    expect(screen.getByText(/view discount codes/u)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});

describe("the create form", () => {
  it("is shown only to someone who holds coupons:write", () => {
    renderPage(authorized(false));
    expect(screen.queryByRole("button", { name: "Create code" })).not.toBeInTheDocument();
    expect(screen.getByText("Creating codes needs the Owner role")).toBeInTheDocument();
  });

  it("asks for each amount in its unit and sends what was typed", async () => {
    const user = userEvent.setup();
    const createAction = renderPage(
      authorized(),
      vi.fn(async () => ({
        status: "success" as const,
        message: "LAUNCH-25 is created and on. Check its offer in the Razorpay Dashboard now.",
        fieldErrors: {},
        code: "LAUNCH-25",
        operatorCheck: `In the Razorpay Dashboard, check that ${OFFER_ID} takes ₹250 off.`,
      })),
    );

    expect(screen.getByLabelText("Percentage off")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Type of discount"), "amount");
    expect(screen.queryByLabelText("Percentage off")).not.toBeInTheDocument();
    expect(screen.getByText(/In rupees or US dollars, as a decimal/u)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Code"), "launch-25");
    await user.type(screen.getByLabelText("Amount off"), "250.50");
    await user.selectOptions(screen.getByLabelText("Currency"), "USD");
    await user.type(screen.getByLabelText("Billing cycles"), "2");
    await user.click(screen.getByRole("checkbox", { name: "Terminal Pro" }));
    await user.type(screen.getByLabelText("Razorpay offer"), OFFER_ID);
    await user.click(screen.getByRole("button", { name: "Create code" }));

    await waitFor(() => expect(createAction).toHaveBeenCalledTimes(1));
    const sent = (createAction.mock.calls[0] as unknown[])[1] as FormData;
    expect(sent.get("code")).toBe("launch-25");
    expect(sent.get("kind")).toBe("amount");
    expect(sent.get("amount_off")).toBe("250.50");
    expect(sent.get("currency")).toBe("USD");
    expect(sent.has("percent_off")).toBe(false);
    expect(sent.getAll("plans")).toEqual(["pro"]);
    expect(sent.getAll("intervals")).toEqual(["monthly", "yearly"]);
    expect(sent.get("duration")).toBe("cycles");
    expect(sent.get("cycles")).toBe("2");
    expect(sent.get("starts_at")).toBe("");
    expect(sent.get("max_per_account")).toBe("1");
    expect(sent.get("active")).toBe("on");
    expect(sent.has("changed")).toBe(false);

    const outcome = await screen.findByRole("status", { name: "" });
    expect(outcome).toHaveTextContent("LAUNCH-25 is created and on.");
    expect(outcome).toHaveTextContent(`check that ${OFFER_ID} takes ₹250 off`);
    expect(within(outcome).getByRole("link", { name: "Open LAUNCH-25" })).toHaveAttribute(
      "href",
      "/admin/coupons/LAUNCH-25",
    );
    // A create that went through starts the form again from empty.
    expect(screen.getByLabelText("Code")).toHaveValue("");
  });

  it("keeps what was typed when the service refuses it, and says which field is wrong", async () => {
    const user = userEvent.setup();
    renderPage(
      authorized(),
      vi.fn(async () => ({
        status: "error" as const,
        message: "Nothing was saved. Check percentage off.",
        fieldErrors: { percent_off: COUPON_FIELD_RULES.percent_off },
        code: "SPRING",
        operatorCheck: "",
      })),
    );

    await user.type(screen.getByLabelText("Code"), "SPRING");
    await user.type(screen.getByLabelText("Percentage off"), "20");
    await user.type(screen.getByLabelText("Billing cycles"), "3");
    await user.type(screen.getByLabelText("Razorpay offer"), OFFER_ID);
    await user.click(screen.getByRole("button", { name: "Create code" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Nothing was saved. Check percentage off.",
    );
    expect(screen.getByLabelText("Percentage off")).toHaveAccessibleDescription(
      expect.stringContaining(COUPON_FIELD_RULES.percent_off),
    );
    expect(screen.getByLabelText("Percentage off")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Code")).toHaveValue("SPRING");
    expect(screen.getByLabelText("Razorpay offer")).toHaveValue(OFFER_ID);
  });
});
