import { mapAccountProfile } from "@/lib/dto/profile";

const USER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";
const LEGACY_PHOTO_PATH = "/Users/person/Pictures/avatar.png";

const identity = {
  id: USER_ID,
  email: " USER@Example.com ",
  user_metadata: { app_passcode_hash: "forbidden-pin-hash" },
  access_token: "forbidden-token",
};

function profile(overrides: Record<string, unknown> = {}) {
  return {
    user_id: USER_ID,
    first_name: " Avery ",
    last_name: " Stone ",
    phone: "+1 415 555 0100",
    country: "United States",
    timezone: "America/New_York",
    default_currency: "usd",
    notify_price_alerts: true,
    notify_portfolio_moves: false,
    notify_news_digest: true,
    profile_version: 4,
    updated_at: "2026-09-02T08:00:00.000Z",
    role: "owner",
    ...overrides,
  };
}

describe("account profile DTO", () => {
  it("projects a UUID-owned desktop-compatible profile without raw paths or secrets", () => {
    const dto = mapAccountProfile(identity, profile());

    expect(dto).toEqual({
      userId: USER_ID,
      email: "user@example.com",
      firstName: "Avery",
      lastName: "Stone",
      phone: "+1 415 555 0100",
      country: "United States",
      timezone: "America/New_York",
      defaultCurrency: "USD",
      notifyPriceAlerts: true,
      notifyPortfolioMoves: false,
      notifyNewsDigest: true,
      // Absent from the row on purpose: this fixture is a profile as the Account API returned
      // it BEFORE these columns existed, and the DTO has to keep projecting it. A portal that
      // ships ahead of the function must not render every profile as unreadable.
      notifyWeeklySummary: false,
      notifyResearchComplete: true,
      notifySecurityAlerts: true,
      displayName: "",
      occupation: "",
      company: "",
      bio: "",
      website: "",
      interests: [],
      markets: [],
      primaryWorkflow: "",
      experienceLevel: "",
      uiDensity: "comfortable",
      timeFormat: "24h",
      showMarketTimesInLocal: true,
      gainColour: "green_up",
      changeDisplay: "percent",
      pulseMinSeverity: "medium",
      pulseDesktopAlerts: true,
      researchAiDrafting: true,
      // The read did not carry the descriptive and focus columns, so the defaults above are
      // not the stored values and the profile form must neither show nor send them.
      extendedFieldsRead: false,
      profileVersion: 4,
      updatedAt: "2026-09-02T08:00:00.000Z",
    });
    const serialized = JSON.stringify(dto);
    expect(serialized).not.toContain("forbidden-pin-hash");
    expect(serialized).not.toContain("forbidden-token");
    expect(serialized).not.toContain("owner");
  });

  it("projects the stored descriptive and focus columns when the read carries them, and says so", () => {
    const dto = mapAccountProfile(
      identity,
      profile({
        display_name: "Avery S.",
        occupation: "Analyst",
        company: "Example Capital",
        bio: "Rates and FX.",
        website: "https://example.com",
        interests: "rates,currencies",
        markets: "europe",
        primary_workflow: "research",
        experience_level: "professional",
      }),
    );

    expect(dto).toMatchObject({
      displayName: "Avery S.",
      occupation: "Analyst",
      company: "Example Capital",
      bio: "Rates and FX.",
      website: "https://example.com",
      interests: ["rates", "currencies"],
      markets: ["europe"],
      primaryWorkflow: "research",
      experienceLevel: "professional",
      extendedFieldsRead: true,
    });
    // One column missing means the read is not the whole stored profile.
    expect(mapAccountProfile(identity, profile({ display_name: "Avery S." }))).toMatchObject({
      extendedFieldsRead: false,
    });
  });

  it("fails closed for a mismatched profile owner or malformed Auth UUID", () => {
    expect(
      mapAccountProfile(identity, profile({ user_id: "22222222-2222-4222-8222-222222222222" })),
    ).toBeNull();
    expect(mapAccountProfile({ ...identity, id: "email-shaped-identity" }, profile())).toBeNull();
  });

  it("never projects the legacy desktop-owned photo column even when a row carries it", () => {
    const dto = mapAccountProfile(identity, profile({ profile_photo_path: LEGACY_PHOTO_PATH }));

    expect(dto).not.toBeNull();
    expect(dto).not.toHaveProperty("profilePhotoUrl");
    expect(dto).not.toHaveProperty("profilePhotoPath");
    const serialized = JSON.stringify(dto);
    expect(serialized).not.toContain("profile_photo_path");
    expect(serialized).not.toContain(LEGACY_PHOTO_PATH);
    expect(serialized).not.toContain("photo");
  });
});
