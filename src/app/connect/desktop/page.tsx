import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { logout } from "@/app/account/actions";
import { cancelDesktopConnect, connectDesktop } from "@/app/connect/desktop/actions";
import { AuthShell } from "@/components/auth/auth-shell";
import { ConnectDesktopForm } from "@/components/auth/connect-desktop-form";
import Link from "@/components/ui/link";
import { Callout } from "@/components/ui/callout";
import {
  ACCESS_MESSAGES,
  ACCESS_TITLES,
  accessHoldOf,
  normaliseAccessStatus,
} from "@/lib/account/access";
import { getDesktopConnectIdentity } from "@/lib/admin/access";
import {
  AccountApiRequestError,
  fetchAccountApiHandoff,
  type AccountApiHandoff,
} from "@/lib/admin/account-api";
import {
  desktopConnectPath,
  loginPathForDesktopConnect,
  parseDesktopConnectParams,
} from "@/lib/auth/desktop-connect";
import { getCurrentAccessHold } from "@/lib/dal/access";
import { requireSatisfiedAssurance } from "@/lib/dal/assurance-guard";
import { requestNow } from "@/lib/request-time";

export const metadata: Metadata = {
  title: "Connect the desktop app",
};

export const dynamic = "force-dynamic";

type ConnectDesktopPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function toSearchParams(
  parameters: Record<string, string | string[] | undefined>,
): URLSearchParams {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(parameters)) {
    const entries = Array.isArray(value) ? value : value === undefined ? [] : [value];
    for (const entry of entries) query.append(name, entry);
  }
  return query;
}

function Notice({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <AuthShell title={title} description={description}>
      <div className="auth-actions">
        {children}
        <Link className="auth-submit" href="/account">
          <span>Go to your account</span>
        </Link>
      </div>
    </AuthShell>
  );
}

/**
 * The desktop app's "Sign in with browser" lands here. Signed-out visitors go through
 * sign-in (or sign-up) and come back; signed-in visitors see the request the app made —
 * its code and device — and approve or cancel it. The app is polling the Account API and
 * signs itself in once the request is approved; nothing is ever sent to the visitor's
 * computer from here.
 */
export default async function ConnectDesktopPage({ searchParams }: ConnectDesktopPageProps) {
  const handoff = parseDesktopConnectParams(toSearchParams(await searchParams));

  if (!handoff) {
    return (
      <Notice
        title="This connection link is incomplete"
        description="The desktop app opens this page itself when you choose Sign in with browser. Return to the app and try again."
      />
    );
  }

  const nextPath = desktopConnectPath(handoff);
  const { accessToken, me } = await getDesktopConnectIdentity(nextPath);
  // Approving signs a computer in as this account, so a session that still owes its
  // passkey goes through the passkey door first, like every account page, and comes back
  // to this same request. No layout covers this page, so it asks for itself.
  await requireSatisfiedAssurance(nextPath);

  let request: AccountApiHandoff | null = null;
  let unavailable = false;
  try {
    request = await fetchAccountApiHandoff(accessToken, handoff.handoff);
  } catch (error) {
    if (error instanceof AccountApiRequestError && error.status === 401) {
      redirect(loginPathForDesktopConnect(nextPath));
    }
    if (!(error instanceof AccountApiRequestError && error.status === 404)) unavailable = true;
  }

  if (unavailable) {
    return (
      <Notice
        title="The connection service is unavailable"
        description="The desktop app is still waiting. Reload this page in a moment to try again."
      />
    );
  }
  if (request === null || request.status === "expired") {
    return (
      <Notice
        title="This sign-in request has expired"
        description="Return to the desktop app and choose Sign in with browser again. A request stays open for ten minutes."
      />
    );
  }
  if (request.status === "approved" || request.status === "redeemed") {
    return (
      <Notice
        title="Already connected"
        description="This request was approved. The desktop app signs you in on its own; you can close this tab."
      />
    );
  }
  if (request.status === "denied") {
    return (
      <Notice
        title="This request was cancelled"
        description="Nothing was connected. To sign in, return to the desktop app and choose Sign in with browser again."
      />
    );
  }

  // Access is by application, and the service refuses to approve a desktop sign-in for an
  // account it has not admitted. Saying so before the Connect button is pressed beats a
  // button that can only fail; the action still shows the same sentence if the status
  // changes between this read and the press.
  const fromMe = normaliseAccessStatus(me.user.access_status);
  const hold = fromMe ? accessHoldOf(fromMe) : await getCurrentAccessHold();
  if (hold) {
    return <Notice title={ACCESS_TITLES[hold]} description={ACCESS_MESSAGES[hold]} />;
  }

  return (
    <AuthShell
      title="Connect the desktop app"
      description="The app on this computer is waiting to sign in with your account."
      context={
        request.intent === "signup" ? (
          <Callout tone="neutral" role="status" compact>
            Your account is ready. Connect to sign the app in with it.
          </Callout>
        ) : undefined
      }
    >
      <ConnectDesktopForm
        action={connectDesktop}
        cancelAction={cancelDesktopConnect}
        handoff={handoff}
        // Only what the visitor needs to judge the request; its code stays on the server.
        request={{ device_name: request.device_name, created_at: request.created_at }}
        email={me.user.email}
        now={requestNow()}
      />

      <form className="auth__switch" action={logout}>
        <input type="hidden" name="next" value={nextPath} />
        Not you?{" "}
        <button type="submit" className="auth__switch-button">
          Sign out
        </button>
      </form>
    </AuthShell>
  );
}
