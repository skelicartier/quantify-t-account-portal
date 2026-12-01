import "server-only";

import { cache } from "react";

import { accessRefusal, type AccessHold } from "@/lib/account/access";
import {
  AccountApiRequestError,
  AccountApiUnavailableError,
  fetchAccountApiDownloads,
  type AccountApiDownloads,
} from "@/lib/admin/account-api";
import { createServerAzureClient } from "@/lib/supabase/server";

/**
 * The desktop installers this account may download, as the Account API reports them.
 *
 * Degrades rather than throws, like the other account readings: an outage is said on a
 * working page. "This service has no downloads route yet" (a 404 from a backend before it)
 * is said as its own state, not as an outage and not as "nothing published", because the
 * three call for different words.
 */
export type DownloadsView =
  | { status: "ready"; downloads: AccountApiDownloads }
  | { status: "not-offered" }
  | { status: "unavailable" }
  | { status: "access"; access: AccessHold };

export const getDesktopDownloads = cache(async (): Promise<DownloadsView> => {
  const azure = await createServerAzureClient();
  const accessToken = azure.getAccessToken();
  if (!accessToken) return { status: "unavailable" };
  try {
    return { status: "ready", downloads: await fetchAccountApiDownloads(accessToken) };
  } catch (error) {
    const hold = accessRefusal(error);
    if (hold) return { status: "access", access: hold };
    if (error instanceof AccountApiRequestError && error.status === 404) {
      return { status: "not-offered" };
    }
    if (error instanceof AccountApiRequestError || error instanceof AccountApiUnavailableError) {
      return { status: "unavailable" };
    }
    throw error;
  }
});
