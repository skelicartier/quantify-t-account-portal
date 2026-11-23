/**
 * Every customer page asks the passkey door itself, before it reads or shows anything.
 *
 * The account layout runs the door too, but a client navigation (or a hand-made request that
 * names the layout as already mounted) renders only the page segment, and the layout does not
 * run for it. So a page that relied on the layout would render for a session that still owes
 * its passkey. These pages used to: Overnight and Portfolios read their data, and
 * Subscription, Overnight and Portfolios answered a held account, before any door.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const mocks = vi.hoisted(() => ({
  requireSatisfiedAssurance: vi.fn(),
  getCurrentAccessHold: vi.fn(),
  getPortfolios: vi.fn(),
  getOvernightMornings: vi.fn(),
  getOvernightBrief: vi.fn(),
  requireCurrentSubscription: vi.fn(),
}));

vi.mock("@/lib/dal/assurance-guard", () => ({
  requireSatisfiedAssurance: mocks.requireSatisfiedAssurance,
}));
vi.mock("@/lib/dal/access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/dal/access")>("@/lib/dal/access");
  return { ...actual, getCurrentAccessHold: mocks.getCurrentAccessHold };
});
vi.mock("@/lib/dal/account", () => ({ getCurrentAccount: vi.fn() }));
vi.mock("@/lib/dal/portfolios", () => ({ getPortfolios: mocks.getPortfolios }));
vi.mock("@/lib/dal/overnight", () => ({
  getOvernightMornings: mocks.getOvernightMornings,
  getOvernightBrief: mocks.getOvernightBrief,
}));
vi.mock("@/lib/dal/subscription", () => ({
  requireCurrentSubscription: mocks.requireCurrentSubscription,
}));
vi.mock("@/app/account/portfolios/actions", () => ({
  closePortfolio: vi.fn(),
  createPortfolio: vi.fn(),
  makePortfolioDefault: vi.fn(),
  renamePortfolio: vi.fn(),
}));
vi.mock("@/lib/request-time", () => ({ requestNow: () => Date.parse("2026-10-06T00:00:00Z") }));

import OvernightPage from "@/app/account/overnight/page";
import PortfoliosPage from "@/app/account/portfolios/page";
import AccountSubscriptionPage from "@/app/account/subscription/page";

const DOOR = new Error("NEXT_REDIRECT:/passkey");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireSatisfiedAssurance.mockRejectedValue(DOOR);
  mocks.getCurrentAccessHold.mockResolvedValue("pending");
});

describe("pages that used to rely on the account layout for the passkey door", () => {
  it.each([
    ["Overnight", () => OvernightPage({ searchParams: Promise.resolve({}) })],
    ["Portfolios", () => PortfoliosPage()],
    ["Subscription", () => AccountSubscriptionPage()],
  ])("%s sends a session that owes its passkey to the door first", async (_label, render) => {
    await expect(render()).rejects.toBe(DOOR);

    expect(mocks.getCurrentAccessHold).not.toHaveBeenCalled();
    expect(mocks.getPortfolios).not.toHaveBeenCalled();
    expect(mocks.getOvernightMornings).not.toHaveBeenCalled();
    expect(mocks.getOvernightBrief).not.toHaveBeenCalled();
    expect(mocks.requireCurrentSubscription).not.toHaveBeenCalled();
  });
});

const ROOT = join(__dirname, "..", "..");
const ACCOUNT_PAGES = join(ROOT, "src", "app", "account");
const DAL = join(ROOT, "src", "lib", "dal");

function pageFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return pageFiles(path);
    return name === "page.tsx" ? [path] : [];
  });
}

/**
 * The loaders a page may start with. Each one runs the door itself before it reads, which the
 * second half of the test checks against the loader's own source, so a loader cannot be added
 * to this list without the door in it.
 */
const DOOR_GUARDS = [
  "requireSatisfiedAssurance",
  "requireCurrentAccount",
  "requireCurrentProfile",
  "requireCurrentSessions",
  "requireCurrentActivityEvents",
  "requireCurrentAccountLifecycle",
  "requireCurrentNotificationCenter",
  "requireCurrentSubscription",
  "getBrokerConnections",
];

function firstIndexOf(text: string, needles: string[]): number {
  const found = needles.map((needle) => text.indexOf(needle)).filter((index) => index >= 0);
  return found.length === 0 ? -1 : Math.min(...found);
}

describe("every customer page", () => {
  it.each(pageFiles(ACCOUNT_PAGES).map((path) => [relative(ROOT, path), path]))(
    "%s runs the passkey door before its first answer",
    (_label, path) => {
      const source = readFileSync(path, "utf8");
      const start = source.indexOf("export default async function");
      expect(start).toBeGreaterThanOrEqual(0);
      const body = source.slice(start);

      const guard = firstIndexOf(
        body,
        DOOR_GUARDS.map((name) => `${name}(`),
      );
      const firstAnswer = firstIndexOf(body, ["return ", "return(", "getCurrentAccessHold("]);

      expect(guard).toBeGreaterThanOrEqual(0);
      expect(guard).toBeLessThan(firstAnswer);
    },
  );

  it("starts only from loaders that run the door themselves", () => {
    const sources = readdirSync(DAL)
      .filter((name) => name.endsWith(".ts"))
      .map((name) => readFileSync(join(DAL, name), "utf8"))
      .join("\n");
    for (const name of DOOR_GUARDS.filter((guard) => guard !== "requireSatisfiedAssurance")) {
      const start = sources.search(new RegExp(`(function|const) ${name}\\b`, "u"));
      expect(start, name).toBeGreaterThanOrEqual(0);
      // The loader's own body, up to the next top-level declaration.
      const rest = sources.slice(start + 1);
      const end = rest.search(/\n(export )?(async )?(function|const) /u);
      const body = rest.slice(0, end < 0 ? undefined : end);
      expect(/requireSatisfiedAssurance\(|requireCurrentAccount\(/u.test(body), name).toBe(true);
    }
  });
});
