import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { BrokerConnections } from "@/components/account/broker-connections";
import { PortfolioAccounts } from "@/components/account/portfolio-accounts";
import { PreferencesForm } from "@/components/account/preferences-form";
import { ProfileForm } from "@/components/account/profile-form";
import { INITIAL_BROKER_ACTION_STATE, type BrokerActionState } from "@/lib/account/broker-input";
import { INITIAL_KILL_SWITCH_STATE, type KillSwitchActionState } from "@/lib/account/kill-switch";
import {
  INITIAL_PORTFOLIO_ACTION_STATE,
  type PortfolioActionState,
} from "@/lib/account/portfolio-input";
import {
  INITIAL_PREFERENCES_ACTION_STATE,
  INITIAL_PROFILE_ACTION_STATE,
  type PreferencesActionState,
  type ProfileActionState,
} from "@/lib/account/profile-input";
import type { AccountApiPortfolio } from "@/lib/admin/account-api";
import type { AccountProfileDto } from "@/lib/dto/profile";

/*
 * React 19 resets a form after every function action, whether it succeeded or not, and an
 * uncontrolled field goes back to its default. These pin that a refused submit leaves what the
 * person typed on screen, next to the message that describes it.
 */

const profile: AccountProfileDto = {
  userId: "860aac31-73fb-4e10-8f3f-bfcf22a71c11",
  email: "user@example.com",
  firstName: "Avery",
  lastName: "Stone",
  phone: "",
  country: "United States",
  timezone: "America/New_York",
  defaultCurrency: "USD",
  notifyPriceAlerts: true,
  notifyPortfolioMoves: false,
  notifyNewsDigest: true,
  notifyWeeklySummary: false,
  notifyResearchComplete: true,
  notifySecurityAlerts: true,
  displayName: "",
  occupation: "",
  company: "Old Co",
  bio: "Old note.",
  website: "",
  interests: [],
  markets: [],
  primaryWorkflow: "",
  experienceLevel: "",
  uiDensity: "comfortable",
  timeFormat: "24h",
  showMarketTimesInLocal: true,
  gainColour: "green_up",
  changeDisplay: "percent",
  pulseMinSeverity: "medium",
  pulseDesktopAlerts: true,
  researchAiDrafting: true,
  extendedFieldsRead: true,
  profileVersion: 4,
  updatedAt: "2026-09-02T08:00:00.000Z",
};

it("keeps every profile field the person typed when the save is refused", async () => {
  const user = userEvent.setup();
  const refused = vi.fn(async (): Promise<ProfileActionState> => ({
    ...INITIAL_PROFILE_ACTION_STATE,
    status: "error",
    message: "Review the highlighted profile fields.",
    fieldErrors: {
      ...INITIAL_PROFILE_ACTION_STATE.fieldErrors,
      website: ["Enter a full URL, starting with https://."],
    },
  }));
  render(<ProfileForm profile={profile} action={refused} />);

  await user.clear(screen.getByLabelText("Company"));
  await user.type(screen.getByLabelText("Company"), "New Co");
  await user.type(screen.getByLabelText("Website"), "example.com");
  await user.clear(screen.getByLabelText("About"));
  await user.type(screen.getByLabelText("About"), "A long note about rates.");
  await user.selectOptions(screen.getByLabelText("Experience"), "professional");
  await user.click(screen.getByRole("checkbox", { name: "Rates" }));
  await user.click(screen.getByRole("button", { name: "Save profile" }));

  await waitFor(() =>
    expect(screen.getByText("Enter a full URL, starting with https://.")).toBeInTheDocument(),
  );
  expect(refused).toHaveBeenCalledOnce();
  expect(screen.getByLabelText("Company")).toHaveValue("New Co");
  expect(screen.getByLabelText("Website")).toHaveValue("example.com");
  expect(screen.getByLabelText("About")).toHaveValue("A long note about rates.");
  expect(screen.getByLabelText("Experience")).toHaveValue("professional");
  expect(screen.getByRole("checkbox", { name: "Rates" })).toBeChecked();
});

it("keeps the preferences the person chose when the save is refused", async () => {
  const user = userEvent.setup();
  const refused = vi.fn(async (): Promise<PreferencesActionState> => ({
    ...INITIAL_PREFERENCES_ACTION_STATE,
    status: "error",
    message: "Review the highlighted preference fields.",
    fieldErrors: {
      ...INITIAL_PREFERENCES_ACTION_STATE.fieldErrors,
      timezone: ["Select a valid timezone."],
    },
  }));
  render(<PreferencesForm profile={profile} action={refused} />);

  await user.clear(screen.getByLabelText("Timezone"));
  await user.type(screen.getByLabelText("Timezone"), "Asia/Kolkatta");
  await user.click(screen.getByRole("checkbox", { name: /portfolio moves/iu }));
  await user.click(screen.getByRole("button", { name: "Save preferences" }));

  await waitFor(() => expect(screen.getByText("Select a valid timezone.")).toBeInTheDocument());
  expect(screen.getByLabelText("Timezone")).toHaveValue("Asia/Kolkatta");
  expect(screen.getByRole("checkbox", { name: /portfolio moves/iu })).toBeChecked();
});

const noopBroker = async (): Promise<BrokerActionState> => INITIAL_BROKER_ACTION_STATE;
const noopKillSwitch = async (): Promise<KillSwitchActionState> => INITIAL_KILL_SWITCH_STATE;

function renderBrokers(connect: (state: BrokerActionState) => Promise<BrokerActionState>) {
  return render(
    <BrokerConnections
      connections={[]}
      tradingHalted={false}
      haltedAt={null}
      authorisations={{ status: "ready", items: [] }}
      now={Date.parse("2026-09-13T12:00:00Z")}
      connect={connect}
      test={noopBroker}
      disconnect={noopBroker}
      killSwitch={noopKillSwitch}
      resume={noopBroker}
      revoke={noopBroker}
    />,
  );
}

async function fillConnectForm() {
  const user = userEvent.setup();
  const form = screen.getByRole("button", { name: "Connect broker" }).closest("form")!;
  await user.type(within(form).getByLabelText("Name"), "Desk one");
  for (const secret of form.querySelectorAll<HTMLInputElement>('input[type="password"]')) {
    await user.type(secret, "secret-value");
  }
  await user.type(within(form).getByLabelText("Largest single order"), "25,000");
  await user.type(within(form).getByLabelText("Orders per day"), "40");
  await user.click(within(form).getByRole("button", { name: "Connect broker" }));
  return form;
}

it("keeps the connection name and limits after a refused connect, and clears the credentials", async () => {
  renderBrokers(async () => ({
    status: "error",
    message: "Largest single order is not a number.",
  }));

  const form = await fillConnectForm();

  await waitFor(() =>
    expect(within(form).getByText("Largest single order is not a number.")).toBeInTheDocument(),
  );
  expect(within(form).getByLabelText("Name")).toHaveValue("Desk one");
  expect(within(form).getByLabelText("Largest single order")).toHaveValue("25,000");
  expect(within(form).getByLabelText("Orders per day")).toHaveValue("40");
  for (const secret of form.querySelectorAll<HTMLInputElement>('input[type="password"]')) {
    expect(secret).toHaveValue("");
  }
});

it("clears the whole connect form once the connection is made", async () => {
  renderBrokers(async () => ({ status: "success", message: "Connected." }));

  const form = await fillConnectForm();

  await waitFor(() => expect(within(form).getByText("Connected.")).toBeInTheDocument());
  expect(within(form).getByLabelText("Name")).toHaveValue("");
  expect(within(form).getByLabelText("Largest single order")).toHaveValue("");
  for (const secret of form.querySelectorAll<HTMLInputElement>('input[type="password"]')) {
    expect(secret).toHaveValue("");
  }
});

function book(overrides: Partial<AccountApiPortfolio> = {}): AccountApiPortfolio {
  return {
    id: "3f1b6c20-8d4a-4e59-91b7-0c2a5e8d4f10",
    name: "Main",
    base_currency: "USD",
    benchmark_symbol: "SPY",
    starting_cash: 250000,
    cash_balance: 182430.5,
    is_paper: false,
    is_default: true,
    created_at: "2026-01-16T10:00:00Z",
    updated_at: "2026-09-10T10:00:00Z",
    ...overrides,
  };
}

const noopPortfolio = async (): Promise<PortfolioActionState> => INITIAL_PORTFOLIO_ACTION_STATE;

function portfolioResult(status: "success" | "error", message: string): PortfolioActionState {
  return { status, message, fieldErrors: INITIAL_PORTFOLIO_ACTION_STATE.fieldErrors };
}

function renderPortfolios(
  create: () => Promise<PortfolioActionState>,
  rename: () => Promise<PortfolioActionState> = noopPortfolio,
) {
  return render(
    <PortfolioAccounts
      portfolios={[book()]}
      maxPortfolios={100}
      create={create}
      rename={rename}
      makeDefault={noopPortfolio}
      close={noopPortfolio}
    />,
  );
}

async function fillOpenForm() {
  const user = userEvent.setup();
  const form = screen.getByRole("button", { name: "Open portfolio" }).closest("form")!;
  await user.type(within(form).getByLabelText("Name"), "Growth");
  await user.clear(within(form).getByLabelText("Benchmark"));
  await user.type(within(form).getByLabelText("Benchmark"), "QQQ");
  await user.clear(within(form).getByLabelText("Currency"));
  await user.type(within(form).getByLabelText("Currency"), "EUR");
  await user.type(within(form).getByLabelText(/Opening balance/iu), "1,000");
  await user.click(within(form).getByRole("button", { name: "Open portfolio" }));
  return form;
}

it("keeps what was typed into a new portfolio after a refused open", async () => {
  renderPortfolios(async () => portfolioResult("error", "That name is already used."));

  const form = await fillOpenForm();

  await waitFor(() =>
    expect(within(form).getByText("That name is already used.")).toBeInTheDocument(),
  );
  expect(within(form).getByLabelText("Name")).toHaveValue("Growth");
  expect(within(form).getByLabelText("Benchmark")).toHaveValue("QQQ");
  expect(within(form).getByLabelText("Currency")).toHaveValue("EUR");
  expect(within(form).getByLabelText(/Opening balance/iu)).toHaveValue("1,000");
});

it("returns the new-portfolio form to its defaults once the book is opened", async () => {
  renderPortfolios(async () => portfolioResult("success", "Portfolio opened."));

  const form = await fillOpenForm();

  await waitFor(() => expect(within(form).getByText("Portfolio opened.")).toBeInTheDocument());
  expect(within(form).getByLabelText("Name")).toHaveValue("");
  expect(within(form).getByLabelText("Benchmark")).toHaveValue("SPY");
  expect(within(form).getByLabelText("Currency")).toHaveValue("USD");
});

it("keeps a refused rename in the row's fields", async () => {
  const user = userEvent.setup();
  renderPortfolios(noopPortfolio, async () =>
    portfolioResult("error", "Enter a benchmark symbol."),
  );

  const row = screen.getByRole("row", { name: /Main/iu });
  await user.click(within(row).getByRole("button", { name: "Rename" }));
  await user.clear(within(row).getByLabelText(/Name for Main/iu));
  await user.type(within(row).getByLabelText(/Name for Main/iu), "Core");
  await user.clear(within(row).getByLabelText(/Benchmark for Main/iu));
  await user.type(within(row).getByLabelText(/Benchmark for Main/iu), "S&P");
  await user.click(within(row).getByRole("button", { name: "Save" }));

  await waitFor(() => expect(within(row).getByText("Enter a benchmark symbol.")).toBeVisible());
  expect(within(row).getByLabelText(/Name for Main/iu)).toHaveValue("Core");
  expect(within(row).getByLabelText(/Benchmark for Main/iu)).toHaveValue("S&P");
});
