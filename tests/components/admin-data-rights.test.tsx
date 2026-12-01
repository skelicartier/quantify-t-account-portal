/**
 * /admin/data-rights as the Owner, an Admin and the gate see it: every source with what its own
 * terms say and the Owner's override of each use, the editor (Owner only) whose confirmation
 * names the risk of a change beyond a source's terms, and the trail of changes.
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AdminDataRights } from "@/components/admin/admin-data-rights";
import type { AdminDataRightsAccess } from "@/lib/admin/access";
import type { AccountApiAdminDataRights, AccountApiMe } from "@/lib/admin/account-api";
import { INITIAL_ADMIN_DATA_RIGHT_EDIT_STATE } from "@/lib/admin/data-rights";
import type { AssuranceState } from "@/lib/auth/assurance";

import { ADMIN_CAN_EDIT, dataRightsDocument } from "../fixtures/data-rights";

const OWNER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";
const NOW = Date.parse("2026-12-01T12:00:00Z");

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
  capabilities: ["account:read-self", "account:read-any", "data-rights:read", "data-rights:write"],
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
  canEdit = true,
  document: AccountApiAdminDataRights = dataRightsDocument(),
): AdminDataRightsAccess {
  return { status: "authorized", me, assurance, document, canEdit };
}

function rowOf(provider: string): HTMLElement {
  const table = screen.getByRole("region", { name: "Data sources by use" });
  const header = within(table).getByRole("rowheader", { name: new RegExp(`^${provider}`, "u") });
  return header.closest("tr") as HTMLElement;
}

describe("AdminDataRights", () => {
  it("lists every source the service sent, with who it is and what its own terms say", () => {
    const document = dataRightsDocument();
    render(<AdminDataRights access={authorized(false, document)} now={NOW} />);

    const table = screen.getByRole("region", { name: "Data sources by use" });
    expect(within(table).getAllByRole("rowheader")).toHaveLength(document.sources.length);
    const yahoo = rowOf("Yahoo Finance \\(via yfinance\\)");
    expect(
      within(yahoo).getByText(/^Terms not yet read: may be shown; not exported/u),
    ).toBeVisible();
  });

  it("shows each use on the terms or as the Owner changed it, and for whom", () => {
    render(<AdminDataRights access={authorized()} now={NOW} />);

    const cells = within(rowOf("Yahoo Finance \\(via yfinance\\)")).getAllByRole("cell");
    // Display, export, AI.
    expect(cells[0]).toHaveTextContent("AllowedSource terms");
    expect(cells[1]).toHaveTextContent(
      "Allowed by the OwnerOwner's account only · beyond the source's terms",
    );
    expect(cells[2]).toHaveTextContent("RefusedSource terms");
    const fred = within(rowOf("Federal Reserve Bank of St. Louis")).getAllByRole("cell");
    expect(fred[1]).toHaveTextContent("Refused by the OwnerEvery account · terms allow");
  });

  it("shows the trail of changes with what each was before and after", () => {
    render(<AdminDataRights access={authorized()} now={NOW} />);

    const trail = screen.getByRole("region", { name: "Data policy changes" });
    const rows = within(trail).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Federal Reserve Bank of St. Louis");
    expect(rows[0]).toHaveTextContent("Source terms");
    expect(rows[0]).toHaveTextContent("Deny · Every account");
    expect(rows[1]).toHaveTextContent("Allow · Owner's account only");
    expect(rows[1]).toHaveTextContent("Beyond the source\u2019s terms");
    expect(rows[1]).toHaveTextContent("Internal market monitor PDF");
    expect(rows[1]).toHaveTextContent("owner@example.test");
  });

  it("offers an Admin no editor and says why", () => {
    expect(ADMIN_CAN_EDIT).toBe(false);
    render(<AdminDataRights access={authorized(false)} updateAction={vi.fn()} now={NOW} />);

    expect(
      screen.getByText("Only the Owner can change the data policy.", { exact: false }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save change" })).toBeNull();
  });

  it("says the policy could not be read rather than showing it empty", () => {
    render(<AdminDataRights access={{ status: "unavailable", me, assurance }} now={NOW} />);
    expect(screen.getByText("The data policy could not be read")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Data sources by use" })).toBeNull();
  });

  it("keeps somebody without the capability out", () => {
    render(
      <AdminDataRights
        access={{ status: "capability-required", me, assurance, capability: "data-rights:read" }}
        now={NOW}
      />,
    );
    expect(screen.queryByRole("region", { name: "Data sources by use" })).toBeNull();
  });

  it("says when the trail cannot be read and still shows the policy", () => {
    const document = { ...dataRightsDocument(), history: [], history_available: false };
    render(<AdminDataRights access={authorized(true, document)} now={NOW} />);
    expect(screen.getByText("The trail could not be read")).toBeVisible();
    expect(screen.getByRole("region", { name: "Data sources by use" })).toBeVisible();
  });
});

describe("the editor", () => {
  it("names the risk of a change beyond the source's terms in the service's words, and asks for it to be confirmed", async () => {
    const user = userEvent.setup();
    const action = vi.fn(async () => INITIAL_ADMIN_DATA_RIGHT_EDIT_STATE);
    render(<AdminDataRights access={authorized()} updateAction={action} now={NOW} />);

    // It opens on the change the founder asked for: Yahoo's export, for his account.
    expect(screen.getByLabelText("Source")).toHaveValue("yfinance");
    expect(screen.getByLabelText("Use")).toHaveValue("export");
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(
      "Yahoo Finance (via yfinance)'s own terms do not allow exporting its values",
    );
    expect(alert).toHaveTextContent("for the Owner's own account only (internal use)");
    expect(
      screen.getByRole("checkbox", {
        name: "I understand this goes beyond Yahoo Finance (via yfinance)'s terms",
      }),
    ).toBeRequired();
    expect(screen.getByRole("checkbox", { name: "Apply to my account only" })).toBeRequired();

    await user.selectOptions(screen.getByLabelText("For"), "everyone");
    expect(screen.getByRole("alert")).toHaveTextContent("for every account, customers included");
    expect(screen.getByRole("checkbox", { name: "Apply to every account" })).toBeVisible();
  });

  it("asks no acknowledgement for a deny, which only narrows the terms", async () => {
    const user = userEvent.setup();
    render(<AdminDataRights access={authorized()} updateAction={vi.fn()} now={NOW} />);

    await user.selectOptions(screen.getByLabelText("Source"), "gdelt");
    await user.selectOptions(screen.getByLabelText("Set to"), "deny");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /I understand/u })).toBeNull();
    expect(screen.getByRole("button", { name: "Save change" })).toBeEnabled();
  });

  it("will not send an override that says what the terms already say", async () => {
    const user = userEvent.setup();
    render(<AdminDataRights access={authorized()} updateAction={vi.fn()} now={NOW} />);

    await user.selectOptions(screen.getByLabelText("Use"), "display");
    expect(screen.getByText(/own terms already allow display/u)).toBeVisible();
    expect(screen.getByRole("button", { name: "Save change" })).toBeDisabled();
  });

  it("draws the form from the revision of the source and use chosen", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <AdminDataRights access={authorized()} updateAction={vi.fn()} now={NOW} />,
    );
    const revision = () =>
      (container.querySelector('input[name="expectedRevision"]') as HTMLInputElement).value;

    expect(revision()).toBe("1");
    await user.selectOptions(screen.getByLabelText("Use"), "ai");
    expect(revision()).toBe("0");
  });
});
