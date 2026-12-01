/**
 * Every Server Action file in the console, read from the source itself.
 *
 * The preflight's same-origin rule checked a fixed list of files, and four action files (the
 * brokers, portfolios, passkey and releases actions) were not on it, so a new action file, or
 * one that lost its gate, would still have passed. These tests find every "use server" file
 * on disk, so the list cannot fall behind, and check what each customer action asks first:
 * the same origin, and (unless it is one of the few listed below) whether the session still
 * owes its passkey.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import {
  exportedActionsWithout,
  SAME_ORIGIN_SERVER_ACTION_PATHS,
} from "@/lib/preflight/source-analysis";

const ROOT = join(__dirname, "..", "..");

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/u.test(name) ? [path] : [];
  });
}

const SERVER_ACTION_FILES = sourceFiles(join(ROOT, "src", "app"))
  .filter((path) => /^\s*["']use server["'];?/u.test(readFileSync(path, "utf8")))
  .map((path) => relative(ROOT, path).split("\\").join("/"))
  .sort();

/**
 * Customer actions that do not ask for the passkey, each for a stated reason. Anything else
 * a customer can post must refuse a session that owes its passkey.
 */
const PASSKEY_EXEMPT: Readonly<Record<string, readonly string[]>> = {
  // Signing out must always work, and the theme is a cookie on this device only.
  "src/app/account/actions.ts": ["logout", "setConsoleTheme"],
  // These are how a session proves its passkey (and adds or removes one). What each step
  // demands is the service's rule: adding a second passkey and removing one need a fresh proof.
  "src/app/account/security/passkey-actions.ts": [
    "beginPasskeyRegistration",
    "finishPasskeyRegistration",
    "beginPasskeyVerification",
    "finishPasskeyVerification",
    "removePasskey",
  ],
  // Changes nothing: it only says the change is not offered yet.
  "src/app/account/security/actions.ts": ["changeEmail"],
  // The brakes: stopping trading and revoking a standing authorisation only take risk away,
  // and must work for a session that cannot reach its passkey right now.
  "src/app/account/brokers/actions.ts": ["engageKillSwitch", "revokeStandingAuthorisation"],
  // Checking a discount code changes nothing, and confirming a payment already made at
  // Razorpay only records it: refusing that would leave a paid plan unconfirmed.
  "src/app/account/subscription/actions.ts": [
    "checkCoupon",
    "confirmCheckout",
    "confirmAddonCheckout",
  ],
};

describe("Server Action files", () => {
  it("finds the console's action files at all", () => {
    expect(SERVER_ACTION_FILES.length).toBeGreaterThan(10);
  });

  it("are every one on the preflight's same-origin list", () => {
    expect(SERVER_ACTION_FILES).toEqual([...SAME_ORIGIN_SERVER_ACTION_PATHS].sort());
  });

  it.each(SERVER_ACTION_FILES)("%s checks the origin in every exported action", (path) => {
    const source = readFileSync(join(ROOT, path), "utf8");

    expect(exportedActionsWithout(source, "requireSameOriginServerAction")).toEqual([]);
  });

  it.each(
    SERVER_ACTION_FILES.filter(
      (path) => path.startsWith("src/app/account/") || path.startsWith("src/app/connect/"),
    ),
  )("%s refuses a session that owes its passkey in every other action", (path) => {
    const source = readFileSync(join(ROOT, path), "utf8");
    const exempt = new Set(PASSKEY_EXEMPT[path] ?? []);

    const missing = exportedActionsWithout(source, "requireMutationAssurance").filter(
      (name) => !exempt.has(name),
    );

    expect(missing).toEqual([]);
  });
});
