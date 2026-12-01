/**
 * The Data sources page: the key as set or not (never a value) with the command that enters
 * it, credits and streaming against the plan with its state, requests per account as counts,
 * the plan and limits, what each plan receives, the packs with "bought from Twelve Data" as
 * their switch, the indices waiting for confirmation; read only for an Admin; and a plain
 * account of a service that is not deployed or an Account API that does not serve the page.
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AdminDataSources } from "@/components/admin/admin-data-sources";
import type { AdminDataSourcesAccess } from "@/lib/admin/access";
import type { AccountApiMe } from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";
import { KEY_COMMAND } from "@/lib/admin/data-sources";

import { dataSourcesDocument } from "../fixtures/data-sources";

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/data-sources",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
}));

const me: AccountApiMe = {
  ok: true,
  correlation_id: "qt-me",
  user: {
    user_id: "4c7715ea-9ae3-4abd-b2f7-2d2c9a037d9b",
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
  capabilities: ["account:read-any", "secrets:read", "plans:write"],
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

const action = vi.fn(async () => ({ status: "idle" as const, message: null }));
const actions = { settings: action, pack: action, bought: action };

function authorized(document = dataSourcesDocument(), canEdit = true): AdminDataSourcesAccess {
  return { status: "authorized", me, assurance, document, canEdit };
}

describe("the Data sources page", () => {
  it("says whether the key is set, never its value, and gives the command that enters it", () => {
    render(<AdminDataSources access={authorized()} actions={actions} />);
    const service = screen.getByRole("region", { name: "Service" });
    expect(within(service).getByText("Twelve Data key")).toBeVisible();
    expect(within(service).getByText("Set")).toBeVisible();
    expect(within(service).getByText(KEY_COMMAND)).toBeVisible();
    expect(screen.getByRole("heading", { name: "To replace the key" })).toBeVisible();
  });

  it("shows credits and streaming against the plan, with the day's peak and the state", () => {
    render(<AdminDataSources access={authorized()} actions={actions} />);
    const usage = screen.getByRole("list", { name: "Market data usage" });
    expect(within(usage).getByText("1,180")).toBeVisible();
    expect(within(usage).getByText(/of 2,500 usable \(2,584 on the plan\)/u)).toBeVisible();
    expect(within(usage).getByText(/of 2,500 · peak today 845 · Within budget/u)).toBeVisible();
    expect(within(usage).getByText("412,380")).toBeVisible();
  });

  it("warns when the streaming budget is nearly full and names the next plan", () => {
    render(
      <AdminDataSources
        access={authorized(dataSourcesDocument("nearly-full"))}
        actions={actions}
      />,
    );
    expect(screen.getByText(/peak today 2,290 · Nearly full/u)).toBeVisible();
    expect(screen.getByText(/move to the vendor's Enterprise plan/u)).toBeVisible();
  });

  it("lists requests per account as counts, each opening the account", () => {
    render(<AdminDataSources access={authorized()} actions={actions} />);
    const table = screen.getByRole("region", { name: "Market data requests by account today" });
    const link = within(table).getByRole("link", { name: "user@example.test" });
    expect(link).toHaveAttribute("href", "/admin/users/9d3f5b71-4c6e-4a8b-9c0d-1e3f5a7b9c33");
    expect(within(table).getByText("4,210")).toBeVisible();
  });

  it("offers the Owner the plan, limits, offering and pack forms, and no index to confirm", () => {
    render(<AdminDataSources access={authorized()} actions={actions} />);
    expect(screen.getByRole("form", { name: "Plan facts" })).toBeVisible();
    expect(screen.getByRole("form", { name: "Limits" })).toBeVisible();
    expect(screen.getByRole("form", { name: "What each plan receives" })).toBeVisible();
    expect(screen.getByRole("form", { name: "Make or change a pack" })).toBeVisible();
    expect(screen.getByLabelText("Streaming symbols")).toHaveValue("2500");
    expect(screen.getByLabelText("Quotes on Terminal")).toBeChecked();
    expect(
      screen.getByRole("button", { name: "Bought from Twelve Data: Europe real-time" }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
  });

  it("has the India switch off, with one line on what it does", () => {
    render(<AdminDataSources access={authorized()} actions={actions} />);
    const india = screen.getByRole("checkbox", { name: "India end of day (NSE and BSE)" });
    expect(india).not.toBeChecked();
    expect(screen.getByText(/every \.NS and \.BO symbol says not available/u)).toBeVisible();
  });

  it("shows Europe and Australia end of day, and real-time for the US alone", () => {
    render(<AdminDataSources access={authorized(dataSourcesDocument(), false)} />);
    const facts = screen.getByRole("region", {
      name: "The vendor plan and how fresh each market is",
    });
    const row = (name: string) => within(facts).getByText(name).closest("tr") as HTMLElement;
    expect(within(row("United States")).getByText("Real-time")).toBeVisible();
    expect(within(row("Europe")).getByText("End of day")).toBeVisible();
    expect(within(row("Australia")).getByText("End of day")).toBeVisible();
    expect(within(row("India (NSE, BSE)")).getByText("Not carried")).toBeVisible();
  });

  it("starts a pack from a suggestion in one press", async () => {
    const user = userEvent.setup();
    render(
      <AdminDataSources
        access={authorized(dataSourcesDocument("on", { pack: false }))}
        actions={actions}
      />,
    );
    const start = screen.getByRole("group", { name: "Start from a suggested pack" });
    await user.click(within(start).getByRole("button", { name: "Australia (ASX)" }));
    expect(screen.getByLabelText("Id")).toHaveValue("asx");
    expect(screen.getByLabelText("Name")).toHaveValue("Australia (ASX)");
    expect(screen.getByLabelText("Venues")).toHaveValue("XASX");
    expect(screen.getByRole("checkbox", { name: "Streaming" })).toBeChecked();
    await user.click(within(start).getByRole("button", { name: "Europe real-time" }));
    expect(screen.getByLabelText("Id")).toHaveValue("eu_realtime");
  });

  it("shows an Admin everything and no control", () => {
    render(
      <AdminDataSources access={authorized(dataSourcesDocument(), false)} actions={actions} />,
    );
    expect(screen.getByText("Only the Owner can change the market data settings.")).toBeVisible();
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.getByText("Not bought")).toBeVisible();
    const limits = screen.getByRole("region", { name: "How the service shares the plan out" });
    expect(within(limits).getByText("600 credits a minute")).toBeVisible();
  });

  it("marks a pack bought as the catalogue says", () => {
    render(
      <AdminDataSources access={authorized(dataSourcesDocument("on", { bought: true }), false)} />,
    );
    expect(screen.getByText("Bought")).toBeVisible();
  });

  it("says plainly when the service is not deployed, with the steps", () => {
    render(<AdminDataSources access={authorized(dataSourcesDocument("off"))} actions={actions} />);
    expect(screen.getByText("The market-data service is not deployed")).toBeVisible();
    expect(screen.getByText(/--market-data up/u)).toBeVisible();
    expect(screen.getByText("Not reported")).toBeVisible();
    expect(screen.getByRole("heading", { name: "To enter the key" })).toBeVisible();
  });

  it("says when the Account API does not serve the page yet, and when it did not answer", () => {
    const { rerender } = render(
      <AdminDataSources access={{ status: "unavailable", me, assurance, reason: "not-served" }} />,
    );
    expect(screen.getByText("The account service does not serve Data sources yet")).toBeVisible();
    rerender(
      <AdminDataSources access={{ status: "unavailable", me, assurance, reason: "unreachable" }} />,
    );
    expect(screen.getByText("Data sources could not be read")).toBeVisible();
  });

  it("says plainly that the vendor provides no indices, and what else the plan leaves out", () => {
    render(<AdminDataSources access={authorized()} actions={actions} />);
    const coverage = screen.getByRole("region", { name: "Not on the data plan" });
    expect(
      within(coverage).getByText(/The data vendor provides no indices \(ETFs only\)/u),
    ).toBeVisible();
    expect(within(coverage).getByText(/Exporting price tables needs Twelve Data/u)).toBeVisible();
    expect(within(coverage).getByText(/India is not carried/u)).toBeVisible();
    expect(screen.queryByText(/\^GSPC/u)).toBeNull();
  });
});
