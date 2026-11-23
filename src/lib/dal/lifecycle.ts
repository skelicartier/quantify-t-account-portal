import "server-only";

import { redirect } from "next/navigation";

import {
  AccountApiRequestError,
  AccountApiUnavailableError,
  fetchAccountApiAccountLifecycle,
} from "@/lib/admin/account-api";
import { requireCurrentAccount } from "@/lib/dal/account";
import { createServerAzureClient } from "@/lib/supabase/server";

export async function requireCurrentAccountLifecycle() {
  // The read needs only the token, so it travels alongside the guard's own reads instead of
  // after them. What it returns is handed on only once the guard has passed; until then a
  // failure is held (the no-op catch), so a guard that redirects leaves nothing unhandled.
  const azure = await createServerAzureClient({ cookieWriteMode: "best-effort" });
  const accessToken = azure.getAccessToken();
  const lifecycle = accessToken ? fetchAccountApiAccountLifecycle(accessToken) : null;
  lifecycle?.catch(() => {});
  await requireCurrentAccount();
  if (!lifecycle) redirect("/login?next=%2Faccount%2Fdata");
  try {
    return await lifecycle;
  } catch (error) {
    if (error instanceof AccountApiRequestError && error.status === 401) {
      redirect("/login?next=%2Faccount%2Fdata");
    }
    throw new AccountApiUnavailableError();
  }
}
