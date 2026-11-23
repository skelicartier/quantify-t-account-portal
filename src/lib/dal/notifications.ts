import "server-only";

import { redirect } from "next/navigation";
import {
  AccountApiRequestError,
  AccountApiUnavailableError,
  fetchAccountApiNotificationState,
  fetchAccountApiNotifications,
} from "@/lib/admin/account-api";
import { requireCurrentAccount } from "@/lib/dal/account";
import { createServerAzureClient } from "@/lib/supabase/server";

export async function requireCurrentNotificationCenter() {
  // As on the Data page: the two reads travel alongside the guard, and are handed on only
  // once it has passed. The no-op catch holds a failure until then.
  const azure = await createServerAzureClient({ cookieWriteMode: "best-effort" });
  const accessToken = azure.getAccessToken();
  const reads = accessToken
    ? Promise.all([
        fetchAccountApiNotifications(accessToken),
        fetchAccountApiNotificationState(accessToken),
      ])
    : null;
  reads?.catch(() => {});
  await requireCurrentAccount();
  if (!reads) redirect("/login?next=%2Faccount%2Fnotifications");
  try {
    const [document, state] = await reads;
    return { document, state };
  } catch (error) {
    if (error instanceof AccountApiRequestError && error.status === 401) {
      redirect("/login?next=%2Faccount%2Fnotifications");
    }
    throw new AccountApiUnavailableError();
  }
}

export async function requireCurrentNotifications() {
  return (await requireCurrentNotificationCenter()).document;
}
