import { existsSync } from "node:fs";
import { join } from "node:path";

import { render, screen } from "@testing-library/react";

/**
 * The page the confirmation email's link opens.
 *
 * Opening the link used to confirm the address, and since sign-up is approved automatically
 * once the address is confirmed, a mail gateway that fetched the link (Safe Links, Mimecast,
 * Proofpoint and the like) confirmed and approved an account somebody else had registered in
 * that person's name. Now the link only opens a page; the address is confirmed when the
 * person presses the button, which posts an origin-checked action.
 */

const mocks = vi.hoisted(() => ({
  AzureAuthClient: vi.fn(),
  confirmEmailAddress: vi.fn(),
  redirect: vi.fn((destination: string): never => {
    throw new Error(`NEXT_REDIRECT:${destination}`);
  }),
}));

vi.mock("@/lib/azure-auth-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/azure-auth-client")>()),
  AzureAuthClient: mocks.AzureAuthClient,
}));
vi.mock("@/app/auth/confirm/actions", () => ({
  confirmEmailAddress: mocks.confirmEmailAddress,
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import ConfirmEmailPage from "@/app/auth/confirm/page";

const ROOT = join(__dirname, "..", "..");

function page(searchParams: Record<string, string | string[] | undefined>) {
  return ConfirmEmailPage({ searchParams: Promise.resolve(searchParams) });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the confirmation link", () => {
  it("is a page, with no route handler left to spend the token on a GET", () => {
    expect(existsSync(join(ROOT, "src/app/auth/confirm/route.ts"))).toBe(false);
    expect(existsSync(join(ROOT, "src/app/auth/confirm/page.tsx"))).toBe(true);
  });

  it("opens a page with one button, and confirms nothing by being opened", async () => {
    render(await page({ token: "confirm-token" }));

    expect(screen.getByRole("heading", { name: "Confirm your email" })).toBeVisible();
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveAccessibleName("Confirm my email");
    const form = buttons[0]!.closest("form")!;
    expect(form.querySelector('input[name="token"]')).toHaveValue("confirm-token");

    expect(mocks.AzureAuthClient).not.toHaveBeenCalled();
    expect(mocks.confirmEmailAddress).not.toHaveBeenCalled();
  });

  it("keeps the plan the link carries for the press, and drops anything else", async () => {
    render(
      await page({
        token: "confirm-token",
        plan: "terminal",
        interval: "year",
        next: "https://evil.example",
      }),
    );

    const form = screen.getByRole("button", { name: "Confirm my email" }).closest("form")!;
    const fields = Object.fromEntries(
      [...form.querySelectorAll("input")].map((input) => [input.name, input.value]),
    );
    expect(fields).toEqual({ token: "confirm-token", plan: "terminal", interval: "year" });
  });

  it.each([[{}], [{ token: ["one", "two"] }], [{ token: "a".repeat(4097) }], [{ token: "   " }]])(
    "sends a malformed link to the invalid-link page: %j",
    async (searchParams) => {
      await expect(page(searchParams)).rejects.toThrow(
        "NEXT_REDIRECT:/auth/confirmed?reason=invalid-confirm-link",
      );
      expect(mocks.AzureAuthClient).not.toHaveBeenCalled();
    },
  );
});
