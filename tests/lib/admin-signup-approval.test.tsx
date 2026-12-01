/**
 * Sign-up approval on /admin/plans: the Owner chooses manual or automatic; it is sent with the
 * trial's own edit and the trial's other changed values as they stand, at the trial's revision.
 */
import { render, screen } from "@testing-library/react";

import {
  AdminTrialSetting,
  SIGNUP_APPROVAL_CHOICES,
  TRIAL_ON_SIGNUP_CHOICES,
} from "@/components/admin/admin-signup-approval";
import { INITIAL_ADMIN_PLAN_EDIT_STATE } from "@/lib/admin/plans";
import type { AccountApiMe } from "@/lib/admin/account-api";

import { adminCatalogue } from "../fixtures/catalogue";

const mocks = vi.hoisted(() => ({
  fetchAccountApiMe: vi.fn(),
  fetchAccountApiAdminPlans: vi.fn(),
  updateAccountApiAdminPlan: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerAzureClient: async () => ({ getAccessToken: () => "token" }),
}));
vi.mock("@/lib/dal/assurance-guard", () => ({
  getCurrentAssurance: async () => ({
    verifiedTotpFactors: [],
    unverifiedTotpFactorIds: [],
    currentLevel: "aal2",
    requiredLevel: "aal2",
    mfaEnrolled: true,
    challengeRequired: false,
    levelReadable: true,
    factorsReadable: true,
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/security/action-origin", async () => ({
  ...(await vi.importActual<typeof import("@/lib/security/action-origin")>(
    "@/lib/security/action-origin",
  )),
  requireSameOriginServerAction: vi.fn(async () => undefined),
}));
vi.mock("@/lib/admin/account-api", async () => ({
  ...(await vi.importActual<typeof import("@/lib/admin/account-api")>("@/lib/admin/account-api")),
  fetchAccountApiMe: mocks.fetchAccountApiMe,
  fetchAccountApiAdminPlans: mocks.fetchAccountApiAdminPlans,
  updateAccountApiAdminPlan: mocks.updateAccountApiAdminPlan,
}));

import { updateSignupApproval, updateTrialOnSignup } from "@/app/admin/plans/actions";

const owner: AccountApiMe = {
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
    mismatch: "match",
    break_glass: false,
  },
  capabilities: ["account:read-any", "plans:write"],
  environment: "production",
};

function catalogue() {
  const document = adminCatalogue();
  document.trial = { ...document.trial, revision: 5, overrides: { trial_days: 7 } };
  return {
    ...document,
    signup_approval: {
      value: "automatic",
      default: "automatic",
      choices: ["manual", "automatic"],
      revision: 5,
    },
    trial_on_signup: { value: "off", default: "off", choices: ["off", "on"], revision: 5 },
  };
}

function trialForm(value: string): FormData {
  const data = new FormData();
  data.set("trialOnSignup", value);
  data.set("expectedRevision", "5");
  return data;
}

function form(value: string, revision = "5"): FormData {
  const data = new FormData();
  data.set("signupApproval", value);
  data.set("expectedRevision", revision);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.fetchAccountApiMe.mockResolvedValue(owner);
  mocks.fetchAccountApiAdminPlans.mockResolvedValue(catalogue());
  mocks.updateAccountApiAdminPlan.mockResolvedValue({});
});

describe("sign-up approval", () => {
  it("sends automatic with the trial's other values, at the trial's revision", async () => {
    const result = await updateSignupApproval(INITIAL_ADMIN_PLAN_EDIT_STATE, form("automatic"));
    expect(result.status).toBe("success");
    const [, plan, body] = mocks.updateAccountApiAdminPlan.mock.calls[0]!;
    expect(plan).toBe("trial");
    expect(body).toMatchObject({
      expected_revision: 5,
      overrides: { trial_days: 7, signup_approval: "automatic" },
    });
  });

  it("refuses anything but manual or automatic, and a stale page", async () => {
    expect(
      await updateSignupApproval(INITIAL_ADMIN_PLAN_EDIT_STATE, form("sometimes")),
    ).toMatchObject({
      status: "error",
      field: "signupApproval",
    });
    expect(
      await updateSignupApproval(INITIAL_ADMIN_PLAN_EDIT_STATE, form("automatic", "4")),
    ).toMatchObject({
      status: "conflict",
    });
    expect(mocks.updateAccountApiAdminPlan).not.toHaveBeenCalled();
  });

  it("is the Owner's alone", async () => {
    mocks.fetchAccountApiMe.mockResolvedValue({ ...owner, capabilities: ["account:read-any"] });
    const result = await updateSignupApproval(INITIAL_ADMIN_PLAN_EDIT_STATE, form("automatic"));
    expect(result.status).toBe("error");
    expect(mocks.updateAccountApiAdminPlan).not.toHaveBeenCalled();
  });

  it("sends the trial on sign-up the same way, keeping the trial's other values", async () => {
    const result = await updateTrialOnSignup(INITIAL_ADMIN_PLAN_EDIT_STATE, trialForm("on"));
    expect(result).toMatchObject({ status: "success" });
    expect(mocks.updateAccountApiAdminPlan.mock.calls[0]![2]).toMatchObject({
      expected_revision: 5,
      overrides: { trial_days: 7, trial_on_signup: "on" },
    });
    expect(
      await updateTrialOnSignup(INITIAL_ADMIN_PLAN_EDIT_STATE, trialForm("always")),
    ).toMatchObject({
      status: "error",
      field: "trialOnSignup",
    });
  });

  it("shows each setting as it stands, with one line on what each choice does", () => {
    render(
      <>
        <AdminTrialSetting
          id="a"
          name="signupApproval"
          label="Sign-up approval"
          choices={SIGNUP_APPROVAL_CHOICES}
          value="automatic"
          revision={5}
          action={vi.fn()}
        />
        <AdminTrialSetting
          id="b"
          name="trialOnSignup"
          label="Trial on sign-up"
          choices={TRIAL_ON_SIGNUP_CHOICES}
          value="off"
          revision={5}
          action={vi.fn()}
        />
      </>,
    );
    expect(screen.getByRole("combobox", { name: "Sign-up approval" })).toHaveValue("automatic");
    expect(screen.getByRole("combobox", { name: "Trial on sign-up" })).toHaveValue("off");
    expect(
      screen.getByText("Off: nobody gets a trial unless you give one from their page."),
    ).toBeVisible();
  });
});
