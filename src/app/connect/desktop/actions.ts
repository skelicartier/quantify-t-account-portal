"use server";

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";

import { ACCESS_MESSAGES, accessRefusal } from "@/lib/account/access";
import {
  AccountApiRequestError,
  approveAccountApiHandoff,
  denyAccountApiHandoff,
  type AccountApiHandoff,
} from "@/lib/admin/account-api";
import {
  desktopConnectPath,
  loginPathForDesktopConnect,
  parseDesktopConnectCode,
  parseDesktopConnectParams,
  type DesktopConnectActionState,
} from "@/lib/auth/desktop-connect";
import { passkeyChallengePath, requireMutationAssurance } from "@/lib/dal/assurance-guard";
import { requireSameOriginServerAction } from "@/lib/security/action-origin";
import { createServerAzureClient } from "@/lib/supabase/server";

const INCOMPLETE_STATE: DesktopConnectActionState = {
  status: "error",
  message:
    "This connection request is incomplete. Return to Quantify Terminal and choose Sign in with browser again.",
};

const REFUSED_STATE: DesktopConnectActionState = {
  status: "error",
  message: "This account can't connect the desktop app right now.",
};

const GONE_STATE: DesktopConnectActionState = {
  status: "error",
  message:
    "This request has expired or was already answered. Return to Quantify Terminal and choose Sign in with browser again.",
};

const SERVICE_STATE: DesktopConnectActionState = {
  status: "error",
  message: "The connection could not be completed. Please try again.",
};

const CODE_MISSING_STATE: DesktopConnectActionState = {
  status: "error",
  field: "user_code",
  message: "Type the code your desktop app shows.",
};

const CODE_MISMATCH_STATE: DesktopConnectActionState = {
  status: "error",
  field: "user_code",
  message: "That code does not match the one your desktop app shows. Check it and type it again.",
};

const CLOSED_STATE: DesktopConnectActionState = {
  status: "closed",
  message:
    "Too many wrong codes, so this request is closed and nothing was connected. Return to the desktop app and choose Sign in with browser again.",
};

type Decision = "approve" | "deny";

/**
 * Answers the waiting app's request on the Account API. A missing or ended console
 * session goes back through sign-in and returns here, and a session that still owes its
 * passkey goes through the passkey door and returns here; every other failure is reported
 * in place so the visitor can retry. Nothing is ever redirected to the app: it learns the
 * outcome by polling.
 *
 * Both answers are asked the same question as every account write first: approving signs a
 * computer in as this account, and the Account API refuses approve and deny alike while the
 * session still owes its passkey, so a session that owes it goes through the door instead
 * of pressing a button that can only fail. Approving also carries the code the visitor typed
 * from their desktop app; the service checks it, so a link sent from somebody else's app
 * cannot be approved with one press.
 */
async function decide(formData: FormData, decision: Decision): Promise<DesktopConnectActionState> {
  const handoff = parseDesktopConnectParams(formData);
  if (!handoff) return INCOMPLETE_STATE;
  const nextPath = desktopConnectPath(handoff);
  const userCode = decision === "approve" ? parseDesktopConnectCode(formData) : null;
  if (decision === "approve" && userCode === null) return CODE_MISSING_STATE;

  let result: AccountApiHandoff | null = null;
  let signedOut = false;
  let owesPasskey = false;
  try {
    const azure = await createServerAzureClient();
    const accessToken = azure.getAccessToken()?.trim();
    const options = { idempotencyKey: randomUUID() };
    if (!accessToken) {
      signedOut = true;
    } else {
      const assurance = (await requireMutationAssurance()).decision;
      if (assurance === "challenge-required") {
        owesPasskey = true;
      } else if (assurance !== "satisfied") {
        return SERVICE_STATE;
      } else if (decision === "deny") {
        result = await denyAccountApiHandoff(accessToken, handoff.handoff, options);
      } else {
        result = await approveAccountApiHandoff(
          accessToken,
          handoff.handoff,
          userCode as string,
          options,
        );
      }
    }
  } catch (error) {
    // The two answers about the typed code, read by code before any status: the service may
    // close the request with more than one status, and either is a plain sentence here.
    if (error instanceof AccountApiRequestError && error.code === "handoff_closed") {
      return CLOSED_STATE;
    }
    if (error instanceof AccountApiRequestError && error.code === "code_mismatch") {
      return CODE_MISMATCH_STATE;
    }
    if (
      error instanceof AccountApiRequestError &&
      error.code === "malformed_request" &&
      "user_code" in error.details
    ) {
      return CODE_MISSING_STATE;
    }
    // Access is by application: approving a desktop sign-in calls the service's admission
    // check, and its refusal is the sentence this page shows as it stands. Read by code, so
    // no other refusal's message can reach the page.
    const hold = accessRefusal(error);
    if (hold) return { status: "access", message: ACCESS_MESSAGES[hold], access: hold };
    if (error instanceof AccountApiRequestError && error.code === "second_factor_required") {
      // The service asks for a passkey proved in this session when the account has one; the
      // console's own read of that can be a moment behind it, so the door is offered here too.
      owesPasskey = true;
    } else if (error instanceof AccountApiRequestError && error.status === 401) {
      signedOut = true;
    } else if (error instanceof AccountApiRequestError && error.status === 403) {
      return REFUSED_STATE;
    } else if (
      error instanceof AccountApiRequestError &&
      (error.status === 404 || error.status === 409)
    ) {
      return GONE_STATE;
    } else {
      return SERVICE_STATE;
    }
  }

  // Outside the try: `redirect` signals by throwing, and the catch above would swallow it.
  if (owesPasskey) redirect(passkeyChallengePath(nextPath));
  if (signedOut || result === null) redirect(loginPathForDesktopConnect(nextPath));
  if (decision === "approve") return { status: "connected", message: null };
  return { status: "cancelled", message: null };
}

export async function connectDesktop(
  _previousState: DesktopConnectActionState,
  formData: FormData,
): Promise<DesktopConnectActionState> {
  try {
    await requireSameOriginServerAction();
  } catch {
    return SERVICE_STATE;
  }
  return decide(formData, "approve");
}

export async function cancelDesktopConnect(
  _previousState: DesktopConnectActionState,
  formData: FormData,
): Promise<DesktopConnectActionState> {
  try {
    await requireSameOriginServerAction();
  } catch {
    return SERVICE_STATE;
  }
  return decide(formData, "deny");
}
