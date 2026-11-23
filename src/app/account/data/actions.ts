"use server";

import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";

import {
  AccountApiRequestError,
  AccountApiUnavailableError,
  cancelAccountApiAccountDeletion,
  fetchAccountApiAccountLifecycle,
  requestAccountApiAccountDeletion,
  requestAccountApiAccountExport,
} from "@/lib/admin/account-api";
import {
  ACCOUNT_DELETION_CANCEL_CONFIRMATION,
  ACCOUNT_DELETION_CONFIRMATION,
  ACCOUNT_EXPORT_CONFIRMATION,
  INITIAL_ACCOUNT_LIFECYCLE_STATE,
  exactConfirmation,
  singleFormValue,
  singlePasswordValue,
  type AccountLifecycleActionState,
} from "@/lib/account/lifecycle-input";
import { lifecycleRowsFingerprint } from "@/lib/account/lifecycle-rows";
import { requireMutationAssurance } from "@/lib/dal/assurance-guard";
import { requireSameOriginServerAction } from "@/lib/security/action-origin";
import { createServerAzureClient } from "@/lib/supabase/server";
import { verifyCurrentPassword } from "@/lib/supabase/verification-client";

const SERVICE_ERROR: AccountLifecycleActionState = {
  ...INITIAL_ACCOUNT_LIFECYCLE_STATE,
  status: "error",
  message: "Account data controls are temporarily unavailable. Please try again.",
};

const CHALLENGE_ERROR: AccountLifecycleActionState = {
  ...SERVICE_ERROR,
  message: "Confirm with your passkey before changing account data state.",
};

const WRONG_PASSWORD_ERROR: AccountLifecycleActionState = {
  status: "error",
  message: "Check the highlighted fields and try again.",
  fieldErrors: {
    currentPassword: ["That password is not correct."],
    confirmation: [],
  },
};

function formError(message: string, confirmationMessage = ""): AccountLifecycleActionState {
  return {
    status: "error",
    message,
    fieldErrors: {
      currentPassword: [],
      confirmation: confirmationMessage ? [confirmationMessage] : [],
    },
  };
}

async function verifiedSession(): Promise<{ accessToken: string; email: string } | null> {
  const azure = await createServerAzureClient();
  const user = await azure.getUser();
  const accessToken = azure.getAccessToken();
  if (!user || !accessToken) return null;
  return { accessToken, email: user.email?.trim().toLowerCase() || "" };
}

async function authorizedLifecycleMutation(formData: FormData, expectedConfirmation: string) {
  // Read as typed: a password's own spaces are part of it.
  const currentPassword = singlePasswordValue(formData, "currentPassword");
  const confirmation = singleFormValue(formData, "confirmation");
  const revision = singleFormValue(formData, "revision", { allowEmpty: true });
  if (!currentPassword) {
    return {
      ok: false as const,
      state: formError("Check the highlighted fields and try again."),
    };
  }
  if (!exactConfirmation(confirmation, expectedConfirmation)) {
    return {
      ok: false as const,
      state: formError(
        "Check the highlighted fields and try again.",
        `Type ${expectedConfirmation} exactly.`,
      ),
    };
  }
  if (revision === null) {
    return {
      ok: false as const,
      state: formError("Refresh this page and try again."),
    };
  }

  const { decision } = await requireMutationAssurance();
  if (decision === "challenge-required") return { ok: false as const, state: CHALLENGE_ERROR };
  if (decision !== "satisfied") return { ok: false as const, state: SERVICE_ERROR };

  const session = await verifiedSession();
  if (!session) return { ok: false as const, state: SERVICE_ERROR };

  const verification = await verifyCurrentPassword(session.email, currentPassword);
  if (verification === "rejected") return { ok: false as const, state: WRONG_PASSWORD_ERROR };
  if (verification !== "verified") return { ok: false as const, state: SERVICE_ERROR };

  const lifecycle = await fetchAccountApiAccountLifecycle(session.accessToken);
  // The revision is the shared lifecycle document's, so any account's export or deletion, or
  // a worker pass, moves it. When this person's own rows are as the page showed them, what
  // they confirmed still holds, and the request goes ahead against the current revision.
  if (lifecycle.revision !== revision && !ownRowsAsShown(formData, lifecycle)) {
    return { ok: false as const, state: formError("This page changed. Reload and try again.") };
  }
  return {
    ok: true as const,
    session,
    lifecycle,
    revision: lifecycle.revision,
    confirmation: confirmation ?? "",
  };
}

function ownRowsAsShown(
  formData: FormData,
  lifecycle: Awaited<ReturnType<typeof fetchAccountApiAccountLifecycle>>,
): boolean {
  const shown = singleFormValue(formData, "ownRows");
  return shown !== null && shown === lifecycleRowsFingerprint(lifecycle);
}

/**
 * Send the change against the revision just read, and once more against a fresh one if
 * another account's work moved the shared document between that read and this write, as long
 * as this person's own rows are still as the page showed them. Each attempt has its own
 * idempotency key: a refused attempt wrote nothing, and the service released its key.
 */
async function sendAgainstCurrentRevision<T>(
  formData: FormData,
  authorized: { session: { accessToken: string }; revision: string },
  send: (revision: string, idempotencyKey: string) => Promise<T>,
): Promise<T> {
  try {
    return await send(authorized.revision, `portal-${randomUUID()}`);
  } catch (error) {
    if (!(error instanceof AccountApiRequestError && error.code === "revision_conflict")) {
      throw error;
    }
    const fresh = await fetchAccountApiAccountLifecycle(authorized.session.accessToken);
    if (!ownRowsAsShown(formData, fresh)) throw error;
    return await send(fresh.revision, `portal-${randomUUID()}`);
  }
}

function mapAccountApiError(error: unknown): AccountLifecycleActionState {
  if (error instanceof AccountApiRequestError) {
    if (error.code === "revision_conflict") {
      return formError("This page changed. Reload and try again.");
    }
    if (error.code === "quota_exceeded") {
      return formError("This queue is full right now. Try again later.");
    }
    if (error.code === "account_deletion_pending") {
      return formError("A deletion request is already pending for this account.");
    }
    if (error.code === "account_deletion_not_pending") {
      return formError("There is no cancellable deletion request for this account.");
    }
    if (error.code === "legal_hold_active") {
      return formError("This account is under a legal hold, so deletion cannot continue.");
    }
  }
  return SERVICE_ERROR;
}

export async function requestAccountExport(
  _previousState: AccountLifecycleActionState,
  formData: FormData,
): Promise<AccountLifecycleActionState> {
  try {
    await requireSameOriginServerAction();
    const authorized = await authorizedLifecycleMutation(formData, ACCOUNT_EXPORT_CONFIRMATION);
    if (!authorized.ok) return authorized.state;
    await sendAgainstCurrentRevision(formData, authorized, (revision, idempotencyKey) =>
      requestAccountApiAccountExport(
        authorized.session.accessToken,
        { expected_revision: revision, format: "json", confirmation: authorized.confirmation },
        { idempotencyKey },
      ),
    );
    revalidatePath("/account/data");
    return {
      ...INITIAL_ACCOUNT_LIFECYCLE_STATE,
      status: "success",
      message: "Export request queued. It is listed here as ready once the private file is made.",
    };
  } catch (error) {
    if (error instanceof AccountApiUnavailableError) return SERVICE_ERROR;
    return mapAccountApiError(error);
  }
}

export async function requestAccountDeletion(
  _previousState: AccountLifecycleActionState,
  formData: FormData,
): Promise<AccountLifecycleActionState> {
  try {
    await requireSameOriginServerAction();
    const authorized = await authorizedLifecycleMutation(formData, ACCOUNT_DELETION_CONFIRMATION);
    if (!authorized.ok) return authorized.state;
    const result = await sendAgainstCurrentRevision(
      formData,
      authorized,
      (revision, idempotencyKey) =>
        requestAccountApiAccountDeletion(
          authorized.session.accessToken,
          { expected_revision: revision, confirmation: authorized.confirmation },
          { idempotencyKey },
        ),
    );
    revalidatePath("/account/data");
    const accepted: AccountLifecycleActionState = {
      ...INITIAL_ACCOUNT_LIFECYCLE_STATE,
      status: "success",
      message:
        "Deletion request created. The cooling-off window is active and can be cancelled here before it ends.",
    };
    // The service's own account of what the erasure removes and keeps, shown as it stands:
    // it is the statement the erasure itself makes true, so the console does not paraphrase it.
    return result.erasure
      ? { ...accepted, erasure: { erased: result.erasure.erased, kept: [...result.erasure.kept] } }
      : accepted;
  } catch (error) {
    if (error instanceof AccountApiUnavailableError) return SERVICE_ERROR;
    return mapAccountApiError(error);
  }
}

export async function cancelAccountDeletion(
  _previousState: AccountLifecycleActionState,
  formData: FormData,
): Promise<AccountLifecycleActionState> {
  try {
    await requireSameOriginServerAction();
    const authorized = await authorizedLifecycleMutation(
      formData,
      ACCOUNT_DELETION_CANCEL_CONFIRMATION,
    );
    if (!authorized.ok) return authorized.state;
    const requestId = singleFormValue(formData, "requestId");
    if (!requestId) return formError("There is no cancellable deletion request for this account.");
    await sendAgainstCurrentRevision(formData, authorized, (revision, idempotencyKey) =>
      cancelAccountApiAccountDeletion(
        authorized.session.accessToken,
        {
          expected_revision: revision,
          request_id: requestId,
          confirmation: authorized.confirmation,
        },
        { idempotencyKey },
      ),
    );
    revalidatePath("/account/data");
    return {
      ...INITIAL_ACCOUNT_LIFECYCLE_STATE,
      status: "success",
      message: "Deletion request cancelled.",
    };
  } catch (error) {
    if (error instanceof AccountApiUnavailableError) return SERVICE_ERROR;
    return mapAccountApiError(error);
  }
}
