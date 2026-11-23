import type { Metadata } from "next";

import { AccountOverview } from "@/components/account/account-overview";
import { getAdminEntry } from "@/lib/admin/access";
import {
  getCurrentActivityEvents,
  getCurrentSessions,
  requireCurrentAccount,
} from "@/lib/dal/account";
import { requestNow } from "@/lib/request-time";

export const metadata: Metadata = {
  title: "Account overview",
};

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  // The briefing's lists are extras: a failed read shows as such, never as a broken page.
  // They are started before the guard so they travel with its reads, and shown only once
  // it has passed; `allSettled` never rejects, so a guard that redirects leaves nothing
  // unhandled.
  const extras = Promise.allSettled([
    getAdminEntry(),
    getCurrentSessions(),
    getCurrentActivityEvents(),
  ]);
  const account = await requireCurrentAccount();
  const [entry, sessions, events] = await extras;
  return (
    <AccountOverview
      account={account}
      sessions={sessions.status === "fulfilled" ? sessions.value : null}
      events={events.status === "fulfilled" ? events.value : null}
      role={entry.status === "fulfilled" ? (entry.value?.me.role.effective ?? null) : null}
      now={requestNow()}
    />
  );
}
