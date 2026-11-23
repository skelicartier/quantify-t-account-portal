import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AdminSecretControls } from "@/components/admin/admin-secret-controls";
import type { AdminSecretActionState } from "@/lib/admin/secret-input";

const SLOT = "POLYGON_API_KEY";
const KEY = "pk_live_0123456789abcdef0123456789abcdef0123456789abcdef0123456789ab";

type Action = (state: AdminSecretActionState, data: FormData) => Promise<AdminSecretActionState>;

const idle: Action = async (state) => state;

function controls(
  overrides: Partial<Parameters<typeof AdminSecretControls>[0]> & { setAction?: Action } = {},
) {
  return (
    <AdminSecretControls
      slot={SLOT}
      label="Market data key"
      kind="single"
      isSecret
      keyCount={1}
      currentFingerprint="a1b2c3d4e5f6"
      disabledReason={null}
      setAction={idle}
      revokeAction={idle}
      restoreAction={idle}
      {...overrides}
    />
  );
}

describe("AdminSecretControls clearing", () => {
  it("clears every key of a rotating pool, so it sends no single key's fingerprint", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const revokeAction = vi.fn<Action>(async (_state, data) => {
      submissions.push(data);
      return { status: "success", message: "Credential cleared.", slot: SLOT };
    });

    render(controls({ kind: "multi", keyCount: 3, revokeAction }));
    await user.click(screen.getByRole("checkbox", { name: "Clear Market data key" }));
    await user.click(screen.getByRole("button", { name: "Clear this credential" }));
    await waitFor(() => expect(submissions).toHaveLength(1));

    expect(submissions[0]?.get("slot")).toBe(SLOT);
    expect(submissions[0]?.has("expectedFingerprint")).toBe(false);
  });

  it("still names the key it means on a single-value credential", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const revokeAction = vi.fn<Action>(async (_state, data) => {
      submissions.push(data);
      return { status: "success", message: "Credential cleared.", slot: SLOT };
    });

    render(controls({ revokeAction }));
    await user.click(screen.getByRole("checkbox", { name: "Clear Market data key" }));
    await user.click(screen.getByRole("button", { name: "Clear this credential" }));
    await waitFor(() => expect(submissions).toHaveLength(1));
    expect(submissions[0]?.get("expectedFingerprint")).toBe("a1b2c3d4e5f6");
  });
});

describe("AdminSecretControls after a refused save", () => {
  it("leaves the pasted value and the confirmation where they were, as the message says", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const setAction = vi.fn<Action>(async (_state, data) => {
      submissions.push(data);
      return {
        status: "error",
        message: "Confirm with your passkey before changing a credential.",
        slot: SLOT,
      };
    });

    render(controls({ setAction }));
    const field = screen.getByLabelText("New value for Market data key");
    await user.type(field, KEY);
    await user.click(screen.getByRole("checkbox", { name: /i have this value/i }));
    await user.click(screen.getByRole("button", { name: "Save credential" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/still in the field/i);
    expect(field).toHaveValue(KEY);
    expect(screen.getByRole("checkbox", { name: /i have this value/i })).toBeChecked();
    expect(submissions[0]?.get("value")).toBe(KEY);
  });

  it("clears the value once the save succeeds", async () => {
    const user = userEvent.setup();
    const setAction = vi.fn<Action>(async () => ({
      status: "success",
      message: "Credential saved.",
      slot: SLOT,
    }));

    render(controls({ setAction }));
    await user.type(screen.getByLabelText("New value for Market data key"), KEY);
    await user.click(screen.getByRole("checkbox", { name: /i have this value/i }));
    await user.click(screen.getByRole("button", { name: "Save credential" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Credential saved.");
    await waitFor(() =>
      expect(screen.getByLabelText("New value for Market data key")).toHaveValue(""),
    );
    expect(screen.getByRole("checkbox", { name: /i have this value/i })).not.toBeChecked();
  });

  it("keeps the chosen mode of a rotating pool after a refusal", async () => {
    const user = userEvent.setup();
    const submissions: FormData[] = [];
    const setAction = vi.fn<Action>(async (_state, data) => {
      submissions.push(data);
      return { status: "error", message: "The credential store is unavailable.", slot: SLOT };
    });

    render(controls({ kind: "multi", keyCount: 3, setAction }));
    await user.type(screen.getByLabelText("Add a key to Market data key"), KEY);
    await user.selectOptions(screen.getByRole("combobox", { name: "How to apply it" }), "replace");
    await user.click(screen.getByRole("checkbox", { name: /i have this value/i }));
    await user.click(screen.getByRole("button", { name: "Save key" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    expect(screen.getByRole("combobox", { name: "How to apply it" })).toHaveValue("replace");
    expect(screen.getByLabelText("Add a key to Market data key")).toHaveValue(KEY);
  });
});

describe("AdminSecretControls and password managers", () => {
  it("asks browsers and password managers neither to fill nor to save a provider key", () => {
    render(controls());
    const field = screen.getByLabelText("New value for Market data key");
    expect(field).toHaveAttribute("type", "password");
    // `off` is ignored on a password field; `new-password` is the value browsers honour.
    expect(field).toHaveAttribute("autocomplete", "new-password");
    expect(field).toHaveAttribute("data-1p-ignore");
    expect(field).toHaveAttribute("data-lpignore", "true");
  });
});
