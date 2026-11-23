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

type Decision = "approve" | "deny";

/**
 * Answers the waiting app's request on the Account API. A missing or ended console
 * session goes back through sign-in and returns here, and a session that still owes its
 * passkey goes through the passkey door and returns here; every other failure is reported
 * in place so the visitor can retry. Nothing is ever redirected to the app: it learns the
 * outcome by polling.
 *
 * Approving is asked the same question as every account write, because it signs a
 * computer in as this account: the Account API approves on any session today, so this is
 * the only place a password alone is stopped from doing it. Cancelling signs nothing in
 * and is left open.
 */
async function decide(formData: FormData, decision: Decision): Promise<DesktopConnectActionState> {
  const handoff = parseDesktopConnectParams(formData);
  if (!handoff) return INCOMPLETE_STATE;
  const nextPath = desktopConnectPath(handoff);

  let result: AccountApiHandoff | null = null;
  let signedOut = false;
  let owesPasskey = false;
  try {
    const azure = await createServerAzureClient();
    const accessToken = azure.getAccessToken()?.trim();
    const options = { idempotencyKey: randomUUID() };
    if (!accessToken) {
      signedOut = true;
    } else if (decision === "deny") {
      result = await denyAccountApiHandoff(accessToken, handoff.handoff, options);
    } else {
      const assurance = (await requireMutationAssurance()).decision;
      if (assurance === "challenge-required") {
        owesPasskey = true;
      } else if (assurance !== "satisfied") {
        return SERVICE_STATE;
      } else {
        result = await approveAccountApiHandoff(accessToken, handoff.handoff, options);
      }
    }
  } catch (error) {
    // Access is by application: approving a desktop sign-in calls the service's admission
    // check, and its refusal is the sentence this page shows as it stands. Read by code, so
    // no other refusal's message can reach the page.
    const hold = accessRefusal(error);
    if (hold) return { status: "access", message: ACCESS_MESSAGES[hold], access: hold };
    if (error instanceof AccountApiRequestError && error.status === 401) {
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
  if (decision === "approve") {
    return { status: "connected", message: null, userCode: result.user_code };
  }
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
