import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AdminPlans } from "@/components/admin/admin-plans";
import type { AdminPlansAccess } from "@/lib/admin/access";
import type { AccountApiAdminPlans, AccountApiMe } from "@/lib/admin/account-api";
import type { AdminPlanEditState } from "@/lib/admin/plans";
import type { AssuranceState } from "@/lib/auth/assurance";

const OWNER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";
const NOW = Date.parse("2026-11-30T12:00:00Z");

const me: AccountApiMe = {
  ok: true,
  correlation_id: "qt-me",
  user: { user_id: OWNER_ID, email: "owner@example.test", is_active: true },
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

function plan(
  name: string,
  values: Record<string, number | boolean | string | null>,
  overrides = {},
  total = 3,
) {
  return {
    plan: name,
    revision: Object.keys(overrides).length ? 4 : 0,
    updated_at: Object.keys(overrides).length ? "2026-11-29T10:00:00Z" : null,
    updated_by: null,
    effective: { ...values, ...overrides },
    defaults: values,
    overrides,
    accounts: { total, active: total, on_trial: 0 },
  };
}

const document: AccountApiAdminPlans = {
  ok: true,
  correlation_id: "qt-plans",
  generated_at: "2026-11-30T11:59:00Z",
  can_edit: true,
  settings: [
    {
      key: "ai_chat",
      kind: "quota",
      unit: "messages a month",
      minimum: 0,
      maximum: 1_000_000,
      unlimited_allowed: true,
    },
    {
      key: "chat_model",
      kind: "model",
      unit: "",
      choices: ["claude-haiku", "claude-sonnet", "claude-opus"],
    },
    {
      key: "ai_daily_budget_usd",
      kind: "budget",
      unit: "USD a day",
      minimum: 0,
      maximum: 100,
      places: 2,
    },
    { key: "export", kind: "switch", unit: "" },
    {
      key: "watchlists",
      kind: "ceiling",
      unit: "watchlists",
      minimum: 0,
      maximum: 1_000_000,
      unlimited_allowed: true,
    },
  ],
  models: ["claude-haiku", "claude-sonnet", "claude-opus"],
  ai_daily_budget_ceiling_usd: 100,
  plans: [
    plan(
      "free",
      {
        ai_chat: 20,
        chat_model: "claude-haiku",
        ai_daily_budget_usd: 0.25,
        export: false,
        watchlists: 2,
      },
      {},
      66,
    ),
    plan(
      "pro",
      {
        ai_chat: 300,
        chat_model: "claude-haiku",
        ai_daily_budget_usd: 5,
        export: true,
        watchlists: 25,
      },
      { ai_chat: 500, chat_model: "claude-sonnet" },
      12,
    ),
    plan("desk", {
      ai_chat: 1000,
      chat_model: "claude-sonnet",
      ai_daily_budget_usd: 20,
      export: true,
      watchlists: null,
    }),
    plan(
      "teams",
      {
        ai_chat: 1000,
        chat_model: "claude-sonnet",
        ai_daily_budget_usd: 20,
        export: true,
        watchlists: null,
      },
      {},
      0,
    ),
  ],
  trial: {
    ...plan("trial", { plan: "desk", days: 14, deep_research_cap: 8 }),
    accounts: { total: 2, active: 2, on_trial: 2 },
  },
};

const owner: AdminPlansAccess = {
  status: "authorized",
  me,
  assurance,
  plans: document,
  canEdit: true,
};

describe("AdminPlans", () => {
  it("lays every plan side by side with the default under anything the Owner changed", () => {
    render(<AdminPlans access={owner} now={NOW} />);

    const table = screen.getByRole("table", { name: "Plans by setting" });
    const chat = within(table).getByRole("row", { name: /^AI chat/iu });
    const cells = within(chat).getAllByRole("cell");
    expect(cells[0]).toHaveTextContent("20 messages a month");
    expect(cells[1]).toHaveTextContent("500 messages a month");
    expect(cells[1]).toHaveTextContent("Changed · default 300 messages a month");
    expect(within(table).getByRole("row", { name: /^AI spend a day/iu })).toHaveTextContent(
      "$0.25 a day",
    );
    expect(within(table).getByRole("row", { name: /^Watchlists/iu })).toHaveTextContent(
      "Unlimited",
    );
    expect(within(table).getByRole("row", { name: /^Accounts on the plan/iu })).toHaveTextContent(
      "66",
    );
  });

  it("shows the trial's values beside its defaults", () => {
    render(<AdminPlans access={owner} now={NOW} />);

    const trial = screen.getByRole("table", { name: "Trial" });
    expect(within(trial).getByRole("row", { name: /^Trial plan/iu })).toHaveTextContent(
      "Terminal Pro",
    );
    expect(within(trial).getByRole("row", { name: /^Trial length/iu })).toHaveTextContent(
      "14 days",
    );
  });

  it("is read only for an Admin: no editor, and it says why", () => {
    render(<AdminPlans access={{ ...owner, canEdit: false }} updateAction={vi.fn()} now={NOW} />);

    expect(screen.getByText(/Only the Owner can change what a plan grants/u)).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Save/u })).not.toBeInTheDocument();
  });

  it("names how many accounts the change reaches and offers a reset to default on a changed value", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const action = vi.fn(async (_state: AdminPlanEditState, data: FormData) => {
      submissions.push(data);
      return { status: "success" as const, message: "Terminal saved." };
    });
    render(<AdminPlans access={owner} updateAction={action} now={NOW} />);

    await user.selectOptions(screen.getByRole("combobox", { name: "Plan" }), "pro");
    expect(
      screen.getByRole("checkbox", { name: "Apply to the 12 accounts on Terminal now" }),
    ).toBeRequired();

    const mode = screen.getByRole("combobox", { name: "How AI chat is set" });
    expect(within(mode).getByRole("option", { name: "Reset to default" })).toBeInTheDocument();
    await user.selectOptions(mode, "default");
    await user.selectOptions(screen.getByRole("combobox", { name: "How Export is set" }), "set");
    await user.selectOptions(screen.getByRole("combobox", { name: "Export value" }), "off");
    await user.click(
      screen.getByRole("checkbox", { name: "Apply to the 12 accounts on Terminal now" }),
    );
    await user.click(screen.getByRole("button", { name: "Save Terminal" }));

    const sent = submissions[0]!;
    expect(sent.get("plan")).toBe("pro");
    expect(sent.get("expectedRevision")).toBe("4");
    expect(sent.get("mode:ai_chat")).toBe("default");
    expect(sent.get("mode:chat_model")).toBe("set");
    expect(sent.get("value:chat_model")).toBe("claude-sonnet");
    expect(sent.get("mode:export")).toBe("set");
    expect(sent.get("value:export")).toBe("off");
    expect(sent.get("confirm")).toBe("on");
  });

  it("names the live trials when the trial is the one being changed", async () => {
    const user = userEvent.setup();
    render(<AdminPlans access={owner} updateAction={vi.fn()} now={NOW} />);

    await user.selectOptions(screen.getByRole("combobox", { name: "Plan" }), "trial");
    expect(
      screen.getByRole("checkbox", { name: "Apply to the 2 accounts on a trial now" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Save Trial" })).toBeVisible();
  });

  it("says the plans could not be read rather than drawing an empty table", () => {
    render(<AdminPlans access={{ status: "unavailable", me, assurance }} now={NOW} />);

    expect(screen.getByText("The plans could not be read")).toBeVisible();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("renders the administration gate for a caller without administration access", () => {
    render(<AdminPlans access={{ status: "forbidden", me }} now={NOW} />);

    expect(
      screen.getByRole("heading", { name: /not authorized for administration/iu }),
    ).toBeVisible();
  });
});
