"use server";

import {
  AccountApiRequestError,
  DESKTOP_PLATFORM_IDS,
  requestAccountApiDownloadLink,
  type DesktopPlatformId,
} from "@/lib/admin/account-api";
import { requireMutationAssurance } from "@/lib/dal/assurance-guard";
import { requireSameOriginServerAction } from "@/lib/security/action-origin";
import { createServerAzureClient } from "@/lib/supabase/server";

export type DownloadLinkState =
  | { status: "idle" }
  | { status: "ready"; url: string; fileName: string; platform: DesktopPlatformId }
  | { status: "error"; message: string };

const failure = (message: string): DownloadLinkState => ({ status: "error", message });

/** The service's refusals, said by code; its message text never reaches the page. */
const REFUSALS: Record<string, string> = {
  download_locked: "Choose a plan to download the desktop app.",
  installer_unavailable:
    "That installer is not available right now. Reload the page to see what is.",
  rate_limited: "Too many downloads in the last hour. Try again later.",
  access_pending: "Downloads open once your application is approved.",
  access_declined: "Downloads are not available on this account.",
};

/**
 * Ask the Account API for a ten-minute link to one installer and hand it to the browser,
 * which goes straight to the bucket for the bytes. The link is this account's own, made for
 * this request, and is checked to be an https address before it is handed over.
 */
export async function requestDesktopDownload(
  _previous: DownloadLinkState,
  formData: FormData,
): Promise<DownloadLinkState> {
  await requireSameOriginServerAction();
  const platform = String(formData.get("platform") ?? "");
  if (!(DESKTOP_PLATFORM_IDS as readonly string[]).includes(platform)) {
    return failure("Choose a system to download for.");
  }
  const azure = await createServerAzureClient();
  const accessToken = azure.getAccessToken();
  if (!accessToken) return failure("Sign in again to download.");
  // The Download page sends a session that owes its passkey to the door; the link is asked
  // the same question, since the action can be posted without the page.
  const { decision } = await requireMutationAssurance();
  if (decision === "challenge-required") {
    return failure("Confirm it is you with your passkey (reload the page), then try again.");
  }
  if (decision !== "satisfied") {
    return failure("The download could not be started. Try again in a moment.");
  }
  try {
    const link = await requestAccountApiDownloadLink(accessToken, platform as DesktopPlatformId);
    let address: URL;
    try {
      address = new URL(link.url);
    } catch {
      return failure("The download could not be started. Try again in a moment.");
    }
    if (address.protocol !== "https:" || address.username || address.password) {
      return failure("The download could not be started. Try again in a moment.");
    }
    return {
      status: "ready",
      url: address.toString(),
      fileName: link.file_name,
      platform: link.platform,
    };
  } catch (error) {
    if (error instanceof AccountApiRequestError && REFUSALS[error.code]) {
      return failure(REFUSALS[error.code] as string);
    }
    return failure("The download could not be started. Try again in a moment.");
  }
}
