import { render, screen } from "@testing-library/react";

/**
 * The Overnight page's backend reads. When the URL names a morning (every day switcher and
 * Earlier mornings link does), that morning's brief does not depend on the list of mornings,
 * so the two are read together rather than one after the other.
 */

const mocks = vi.hoisted(() => ({
  getCurrentAccessHold: vi.fn(),
  getOvernightMornings: vi.fn(),
  getOvernightBrief: vi.fn(),
  AccountOvernight: vi.fn(),
}));

vi.mock("@/lib/dal/access", () => ({ getCurrentAccessHold: mocks.getCurrentAccessHold }));
vi.mock("@/lib/dal/overnight", () => ({
  getOvernightMornings: mocks.getOvernightMornings,
  getOvernightBrief: mocks.getOvernightBrief,
}));
vi.mock("@/lib/request-time", () => ({ requestNow: () => Date.parse("2026-10-06T00:00:00Z") }));
vi.mock("@/components/account/account-overnight", async (original) => ({
  ...(await original<typeof import("@/components/account/account-overnight")>()),
  AccountOvernight: (props: { date?: string; brief: unknown }) => {
    mocks.AccountOvernight(props);
    return <p>{`overnight ${props.date ?? "none"}`}</p>;
  },
}));

import OvernightPage from "@/app/account/overnight/page";

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const flush = () => new Promise((done) => setTimeout(done, 0));

const MORNINGS = {
  status: "ready" as const,
  mornings: [{ date: "2026-10-05" }, { date: "2026-10-04" }],
  keep: 30,
};
const BRIEF = { status: "missing" as const };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentAccessHold.mockResolvedValue(null);
  mocks.getOvernightMornings.mockResolvedValue(MORNINGS);
  mocks.getOvernightBrief.mockResolvedValue(BRIEF);
});

it("reads a named morning's brief while the list of mornings is still on its way", async () => {
  const mornings = deferred<typeof MORNINGS>();
  mocks.getOvernightMornings.mockReturnValue(mornings.promise);

  const page = OvernightPage({ searchParams: Promise.resolve({ date: "2026-10-04" }) });
  await flush();

  expect(mocks.getOvernightBrief).toHaveBeenCalledWith("2026-10-04");
  mornings.resolve(MORNINGS);
  render(await page);
  expect(screen.getByText("overnight 2026-10-04")).toBeVisible();
  expect(mocks.AccountOvernight).toHaveBeenCalledWith(
    expect.objectContaining({ date: "2026-10-04", brief: BRIEF }),
  );
  expect(mocks.getOvernightBrief).toHaveBeenCalledTimes(1);
});

it("waits for the list when no morning is named, and opens the newest", async () => {
  render(await OvernightPage({ searchParams: Promise.resolve({}) }));

  expect(mocks.getOvernightBrief).toHaveBeenCalledWith("2026-10-05");
  expect(mocks.getOvernightMornings.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.getOvernightBrief.mock.invocationCallOrder[0]!,
  );
});

it("reads no brief on the mornings tab, and nothing at all for a held account", async () => {
  render(
    await OvernightPage({ searchParams: Promise.resolve({ tab: "mornings", date: "2026-10-04" }) }),
  );
  expect(mocks.getOvernightBrief).not.toHaveBeenCalled();

  mocks.getCurrentAccessHold.mockResolvedValue("pending");
  render(await OvernightPage({ searchParams: Promise.resolve({ date: "2026-10-04" }) }));
  expect(mocks.getOvernightMornings).toHaveBeenCalledTimes(1);
  expect(mocks.getOvernightBrief).not.toHaveBeenCalled();
});
