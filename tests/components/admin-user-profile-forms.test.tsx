import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AdminUserProfileForms } from "@/components/admin/admin-user-profile-forms";
import type { AdminUserEmailState, AdminUserProfileState } from "@/lib/admin/user-profile";

const TARGET_ID = "7e5f9c11-2a3b-4c5d-8e9f-0a1b2c3d4e66";

const profile = {
  first_name: "Meera",
  last_name: "Iyer",
  display_name: "Meera",
  phone: "+91 98",
  country: "India",
  company: "Northgate",
  email: "meera@example.test",
  email_confirmed: true,
  profile_version: 7,
};

describe("AdminUserProfileForms", () => {
  it("edits the profile in one panel and sends the version it was drawn from", async () => {
    const user = userEvent.setup();
    const sent: FormData[] = [];
    const profileAction = vi.fn(async (_state: AdminUserProfileState, data: FormData) => {
      sent.push(data);
      return { status: "success" as const, message: "Profile saved: company." };
    });
    render(
      <AdminUserProfileForms
        userId={TARGET_ID}
        profile={profile}
        canEditProfile
        canChangeEmail
        profileAction={profileAction}
        emailAction={vi.fn()}
      />,
    );

    const panel = screen.getByRole("article", { name: "Names and contact details" });
    const company = within(panel).getByRole("textbox", { name: "Company" });
    expect(company).toHaveValue("Northgate");
    await user.clear(company);
    await user.type(company, "Northgate Capital");
    await user.click(within(panel).getByRole("button", { name: "Save profile" }));

    expect(sent[0]?.get("company")).toBe("Northgate Capital");
    expect(sent[0]?.get("expectedProfileVersion")).toBe("7");
    expect(sent[0]?.get("userId")).toBe(TARGET_ID);
    expect(await within(panel).findByText("Profile saved: company.")).toBeVisible();
  });

  it("changes the address only behind a confirmation and says what happens next", async () => {
    const user = userEvent.setup();
    const sent: FormData[] = [];
    const emailAction = vi.fn(async (_state: AdminUserEmailState, data: FormData) => {
      sent.push(data);
      return { status: "success" as const, message: "A link was sent." };
    });
    render(
      <AdminUserProfileForms
        userId={TARGET_ID}
        profile={profile}
        canEditProfile
        canChangeEmail
        profileAction={vi.fn()}
        emailAction={emailAction}
      />,
    );

    const panel = screen.getByRole("article", { name: "Email address" });
    expect(panel).toHaveTextContent("Signs in as meera@example.test");
    expect(
      within(panel).getByRole("checkbox", { name: /Send the confirmation link/u }),
    ).toBeRequired();
    await user.type(
      within(panel).getByRole("textbox", { name: "New email address" }),
      "meera@new.example",
    );
    await user.click(within(panel).getByRole("checkbox", { name: /Send the confirmation link/u }));
    await user.click(within(panel).getByRole("button", { name: "Save email" }));

    expect(sent[0]?.get("email")).toBe("meera@new.example");
    expect(sent[0]?.get("confirm")).toBe("on");
  });

  it("says why a control is absent instead of offering one the service would refuse", () => {
    render(
      <AdminUserProfileForms
        userId={TARGET_ID}
        profile={profile}
        canEditProfile={false}
        canChangeEmail={false}
        profileAction={vi.fn()}
        emailAction={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: "Save profile" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save email" })).not.toBeInTheDocument();
    expect(screen.getByText(/Only the Owner changes another staff member/u)).toBeVisible();
  });
});
