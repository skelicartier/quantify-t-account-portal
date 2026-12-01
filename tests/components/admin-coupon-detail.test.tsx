import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AdminCouponDetail } from "@/components/admin/admin-coupon-detail";
import type { AdminCouponDetailAccess } from "@/lib/admin/access";
import type { AccountApiAdminCoupon, AccountApiMe } from "@/lib/admin/account-api";
import {
  INITIAL_ADMIN_COUPON_STATE,
  readCouponActiveForm,
  type AdminCouponActionState,
} from "@/lib/admin/coupons";
import type { AssuranceState } from "@/lib/auth/assurance";
import { FLAT_FOREVER, OFFER_ID, coupon, redemptionsPayload } from "../fixtures/coupons";

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/coupons/LAUNCH50",
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const NOW = Date.parse("2026-12-03T12:00:00Z");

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

function authorized(
  canWrite = true,
  shown: AccountApiAdminCoupon = coupon(),
): AdminCouponDetailAccess {
  return {
    status: "authorized",
    me,
    assurance,
    detail: redemptionsPayload({ coupon: shown }),
    canWrite,
  };
}

const idle = async (): Promise<AdminCouponActionState> => INITIAL_ADMIN_COUPON_STATE;

function renderDetail(
  access: AdminCouponDetailAccess,
  actions: {
    updateAction?: (
      state: AdminCouponActionState,
      data: FormData,
    ) => Promise<AdminCouponActionState>;
    setActiveAction?: (
      state: AdminCouponActionState,
      data: FormData,
    ) => Promise<AdminCouponActionState>;
  } = {},
) {
  const updateAction = vi.fn(actions.updateAction ?? idle);
  const setActiveAction = vi.fn(actions.setActiveAction ?? idle);
  render(
    <AdminCouponDetail
      access={access}
      now={NOW}
      updateAction={updateAction}
      setActiveAction={setActiveAction}
    />,
  );
  return { updateAction, setActiveAction };
}

describe("one code", () => {
  it("shows its terms with units and the check owed in Razorpay's Dashboard", () => {
    renderDetail(authorized());
    expect(screen.getByRole("heading", { level: 1, name: "LAUNCH50" })).toBeInTheDocument();
    const terms = screen.getByRole("article", { name: "What it takes off, for whom" });
    expect(terms).toHaveTextContent("50% off");
    expect(terms).toHaveTextContent("First 3 billing cycles");
    expect(terms).toHaveTextContent("Terminal, Terminal Pro");
    expect(terms).toHaveTextContent("3 / 100");
    expect(terms).toHaveTextContent("1 held by checkouts in progress");
    expect(terms).toHaveTextContent(OFFER_ID);
    expect(
      screen.getByText(/Razorpay's API does not show an offer's discount/u),
    ).toBeInTheDocument();
  });

  it("lists every redemption with the account, plan, time and subscription", () => {
    renderDetail(authorized());
    const table = screen.getByRole("table", { name: "Redemptions of LAUNCH50" });
    const [first, erased] = within(table).getAllByRole("row").slice(1);
    expect(first).toHaveTextContent("person@example.test");
    expect(within(first!).getByRole("link")).toHaveAttribute(
      "href",
      "/admin/users/7e5f9c11-2a3b-4c5d-8e9f-0a1b2c3d4e66",
    );
    expect(first).toHaveTextContent("Terminal, monthly");
    expect(first).toHaveTextContent("INR");
    expect(first).toHaveTextContent("2 Dec 2026, 09:30 UTC");
    expect(first).toHaveTextContent("sub_COUPON00000001");
    // An erased account keeps its use and loses its name.
    expect(erased).toHaveTextContent("Erased account");
    expect(within(erased!).queryByRole("link")).not.toBeInTheDocument();
    expect(erased).toHaveTextContent("Terminal Pro, monthly");
  });

  it("says when nobody has used it yet", () => {
    render(
      <AdminCouponDetail
        access={{
          ...(authorized() as Extract<AdminCouponDetailAccess, { status: "authorized" }>),
          detail: redemptionsPayload({ redemptions: [] }),
        }}
        now={NOW}
        updateAction={vi.fn()}
        setActiveAction={vi.fn()}
      />,
    );
    expect(screen.getByText("Nobody has used this code yet.")).toBeInTheDocument();
  });

  it("says there is no such code, and that one it could not read was not read", () => {
    const { unmount } = render(
      <AdminCouponDetail
        access={{ status: "not-found", me, assurance, code: "NOPE1" }}
        now={NOW}
        updateAction={vi.fn()}
        setActiveAction={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "There is no discount code called NOPE1" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Return to coupons" })).toHaveAttribute(
      "href",
      "/admin/coupons",
    );
    unmount();
    render(
      <AdminCouponDetail
        access={{ status: "unavailable", me, assurance }}
        now={NOW}
        updateAction={vi.fn()}
        setActiveAction={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("This discount code could not be read");
  });

  it("offers no change to someone without coupons:write", () => {
    renderDetail(authorized(false));
    expect(screen.getByText("Changing codes needs the Owner role")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Turn off/u })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
    // Reading stays open: the terms and the uses are still there.
    expect(screen.getByRole("table", { name: "Redemptions of LAUNCH50" })).toBeInTheDocument();
  });
});

describe("turning it off", () => {
  it("needs the code typed in the confirmation, and sends the version through the update action", async () => {
    const user = userEvent.setup();
    const { setActiveAction } = renderDetail(authorized(true, coupon({ version: 5 })), {
      // The real reading of the form, so a wrong confirmation is refused as the action would.
      setActiveAction: async (_state, data) => {
        const reading = readCouponActiveForm(data);
        return reading.ok
          ? {
              ...INITIAL_ADMIN_COUPON_STATE,
              status: "success",
              message: "LAUNCH50 is turned off. Customers can no longer use it at checkout.",
            }
          : { ...INITIAL_ADMIN_COUPON_STATE, status: "error", message: reading.message };
      },
    });

    await user.click(screen.getByRole("button", { name: "Turn off LAUNCH50" }));
    expect(setActiveAction).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Turn off LAUNCH50?" });
    expect(dialog).toHaveTextContent("Customers can no longer use LAUNCH50 at checkout.");

    await user.type(within(dialog).getByLabelText("Confirmation"), "LAUNCH");
    await user.click(within(dialog).getByRole("button", { name: "Turn off" }));
    expect(await within(dialog).findByText("Type LAUNCH50 to confirm.")).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText("Confirmation"));
    await user.type(within(dialog).getByLabelText("Confirmation"), "launch50");
    await user.click(within(dialog).getByRole("button", { name: "Turn off" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Turn off LAUNCH50?" })).not.toBeInTheDocument(),
    );
    expect(
      screen.getByText("LAUNCH50 is turned off. Customers can no longer use it at checkout."),
    ).toBeInTheDocument();
    const sent = setActiveAction.mock.calls[1]![1];
    expect(Object.fromEntries(sent.entries())).toEqual({
      code: "LAUNCH50",
      expected_version: "5",
      active: "false",
      confirmation: "launch50",
    });
  });

  it("closes without sending anything when kept on", async () => {
    const user = userEvent.setup();
    const { setActiveAction } = renderDetail(authorized());
    await user.click(screen.getByRole("button", { name: "Turn off LAUNCH50" }));
    await user.click(screen.getByRole("button", { name: "Keep it on" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(setActiveAction).not.toHaveBeenCalled();
  });

  it("turns a code that is off on again with one press", async () => {
    const user = userEvent.setup();
    const { setActiveAction } = renderDetail(
      authorized(true, coupon({ active: false, status: "inactive", version: 6 })),
    );
    expect(screen.queryByRole("button", { name: /Turn off/u })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Turn LAUNCH50 on again" }));
    await waitFor(() => expect(setActiveAction).toHaveBeenCalledTimes(1));
    expect(Object.fromEntries(setActiveAction.mock.calls[0]![1].entries())).toEqual({
      code: "LAUNCH50",
      expected_version: "6",
      active: "true",
    });
  });
});

describe("editing it", () => {
  it("sends the version and only the fields that changed", async () => {
    const user = userEvent.setup();
    const { updateAction } = renderDetail(authorized(true, coupon({ version: 2 })));

    const description = screen.getByLabelText("Description");
    expect(description).toHaveValue("Launch offer");
    expect(screen.getByLabelText("Percentage off")).toHaveValue("50");
    await user.clear(description);
    await user.type(description, "Launch offer, extended");
    await user.clear(screen.getByLabelText("Uses in total"));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(updateAction).toHaveBeenCalledTimes(1));
    const sent = updateAction.mock.calls[0]![1];
    expect(sent.get("code")).toBe("LAUNCH50");
    expect(sent.get("expected_version")).toBe("2");
    expect(sent.getAll("changed")).toEqual(["description", "max_redemptions"]);
    // Left alone, the start goes back exactly as the service sent it.
    expect(sent.get("starts_at")).toBe("2026-12-01T00:00:00Z");
  });

  it("clears the percentage when the kind changes to a fixed amount", async () => {
    const user = userEvent.setup();
    const { updateAction } = renderDetail(authorized());
    await user.selectOptions(screen.getByLabelText("Type of discount"), "amount");
    await user.type(screen.getByLabelText("Amount off"), "500");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(updateAction).toHaveBeenCalledTimes(1));
    const sent = updateAction.mock.calls[0]![1];
    expect(sent.getAll("changed")).toEqual(["kind", "percent_off", "amount_off", "currency"]);
    expect(sent.has("percent_off")).toBe(false);
    expect(sent.get("amount_off")).toBe("500");
    expect(sent.get("currency")).toBe("INR");
  });

  it("makes plain that the terms are fixed once used, and never sends them", async () => {
    const user = userEvent.setup();
    const { updateAction } = renderDetail(authorized(true, FLAT_FOREVER));

    expect(screen.getAllByText("These terms are fixed")).not.toHaveLength(0);
    expect(screen.getByLabelText("Type of discount")).toBeDisabled();
    expect(screen.getByLabelText("Amount off")).toBeDisabled();
    expect(screen.getByLabelText("Amount off")).toHaveValue("500");
    expect(screen.getByLabelText("Razorpay offer")).toBeDisabled();
    // Plans and dates can still change.
    expect(screen.getByRole("checkbox", { name: "Terminal Pro" })).toBeEnabled();

    await user.click(screen.getByRole("checkbox", { name: "Terminal Pro" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(updateAction).toHaveBeenCalledTimes(1));
    const sent = updateAction.mock.calls[0]![1];
    expect(sent.getAll("changed")).toEqual(["plans"]);
    expect(sent.has("kind")).toBe(false);
    expect(sent.has("amount_off")).toBe(false);
    expect(sent.has("razorpay_offer_id")).toBe(false);
  });
});
