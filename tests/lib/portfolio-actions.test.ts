/**
 * The portfolio actions answer only a session the console would show the page to. A session
 * that still owes its passkey is sent to the passkey door by every page, so an action posted
 * straight to the server must not let it open, rename, re-default or close a book either.
 */
import { INITIAL_PORTFOLIO_ACTION_STATE } from "@/lib/account/portfolio-input";

const mocks = vi.hoisted(() => ({
  createServerAzureClient: vi.fn(),
  createAccountApiPortfolio: vi.fn(),
  updateAccountApiPortfolio: vi.fn(),
  deleteAccountApiPortfolio: vi.fn(),
  requireMutationAssurance: vi.fn(),
  requireSameOriginServerAction: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerAzureClient: mocks.createServerAzureClient,
}));
vi.mock("@/lib/admin/account-api", async () => ({
  ...(await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api")),
  createAccountApiPortfolio: mocks.createAccountApiPortfolio,
  updateAccountApiPortfolio: mocks.updateAccountApiPortfolio,
  deleteAccountApiPortfolio: mocks.deleteAccountApiPortfolio,
}));
vi.mock("@/lib/dal/assurance-guard", () => ({
  requireMutationAssurance: mocks.requireMutationAssurance,
}));
vi.mock("@/lib/security/action-origin", () => ({
  requireSameOriginServerAction: mocks.requireSameOriginServerAction,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

import {
  closePortfolio,
  createPortfolio,
  makePortfolioDefault,
  renamePortfolio,
} from "@/app/account/portfolios/actions";

const PORTFOLIO = "pf-7c2a4e6b8d01";
const INITIAL = INITIAL_PORTFOLIO_ACTION_STATE;

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

const ACTIONS = [
  ["open", () => createPortfolio(INITIAL, form({ name: "Growth", startingCash: "1000" }))],
  ["rename", () => renamePortfolio(INITIAL, form({ portfolioId: PORTFOLIO, name: "Income" }))],
  ["re-default", () => makePortfolioDefault(INITIAL, form({ portfolioId: PORTFOLIO }))],
  [
    "close",
    () =>
      closePortfolio(
        INITIAL,
        form({ portfolioId: PORTFOLIO, portfolioName: "Growth", confirmName: "Growth" }),
      ),
  ],
] as const;

function writes(): number {
  return (
    mocks.createAccountApiPortfolio.mock.calls.length +
    mocks.updateAccountApiPortfolio.mock.calls.length +
    mocks.deleteAccountApiPortfolio.mock.calls.length
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireSameOriginServerAction.mockResolvedValue(undefined);
  mocks.createServerAzureClient.mockResolvedValue({ getAccessToken: () => "console-token" });
  mocks.requireMutationAssurance.mockResolvedValue({ decision: "satisfied" });
  mocks.createAccountApiPortfolio.mockResolvedValue({});
  mocks.updateAccountApiPortfolio.mockResolvedValue({});
  mocks.deleteAccountApiPortfolio.mockResolvedValue({});
});

describe("portfolio actions and the passkey a session owes", () => {
  it.each(ACTIONS)("%s refuses a session that owes its passkey", async (_label, act) => {
    mocks.requireMutationAssurance.mockResolvedValue({ decision: "challenge-required" });

    const result = await act();

    expect(result.status).toBe("error");
    expect(result.message).toMatch(/passkey/u);
    expect(writes()).toBe(0);
  });

  it.each(ACTIONS)(
    "%s refuses when what the session owes could not be read",
    async (_label, act) => {
      mocks.requireMutationAssurance.mockResolvedValue({ decision: "unavailable" });

      const result = await act();

      expect(result.status).toBe("error");
      expect(writes()).toBe(0);
    },
  );

  it.each(ACTIONS)("%s goes ahead for a session that owes nothing", async (_label, act) => {
    const result = await act();

    expect(result.status).toBe("success");
    expect(writes()).toBe(1);
  });

  it("checks the origin before it asks what the session owes", async () => {
    mocks.requireSameOriginServerAction.mockRejectedValue(new Error("cross-site"));

    const result = await createPortfolio(INITIAL, form({ name: "Growth" }));

    expect(result.status).toBe("error");
    expect(mocks.requireMutationAssurance).not.toHaveBeenCalled();
    expect(writes()).toBe(0);
  });
});
