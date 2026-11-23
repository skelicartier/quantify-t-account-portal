import { render } from "@testing-library/react";

import type { AccountApiAdminReleaseStatus, AccountApiMe } from "@/lib/admin/account-api";
import type { AssuranceState } from "@/lib/auth/assurance";
import { INITIAL_RELEASE_ACTION_STATE } from "@/lib/releases/release-input";

/**
 * The release manager is a client component, so every prop it is given is serialised into
 * the page. The raw manifests are re-read on the server by rollback and disable, and never
 * used in the browser, so they must not be among those props.
 */
const received = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("@/components/admin/admin-release-manager", () => ({
  AdminReleaseManager: (props: Record<string, unknown>) => {
    received.props.push(props);
    return null;
  },
}));

import { AdminReleases } from "@/components/admin/admin-platform-status";

const me = {
  ok: true,
  correlation_id: "qt-me",
  user: {
    user_id: "860aac31-73fb-4e10-8f3f-bfcf22a71c11",
    email: "owner@example.test",
    is_active: true,
  },
  role: {
    effective: "owner",
    database: "owner",
    legacy: "admin",
    mismatch: "match",
    break_glass: false,
  },
  capabilities: ["account:read-any", "releases:read-status", "releases:publish"],
  environment: "staging",
} satisfies AccountApiMe;

const assurance: AssuranceState = {
  verifiedTotpFactors: [],
  unverifiedTotpFactorIds: [],
  currentLevel: "aal2",
  requiredLevel: "aal2",
  mfaEnrolled: true,
  challengeRequired: false,
  levelReadable: true,
  factorsReadable: true,
};

const releaseStatus: AccountApiAdminReleaseStatus = {
  ok: true,
  correlation_id: "qt-releases",
  generated_at: "2026-09-06T01:00:00Z",
  release_management: {
    configured: true,
    publish_enabled: true,
    rollback_enabled: true,
    requires_https_url: true,
    requires_checksum: true,
    requires_server_signature: true,
    status: "console",
  },
};

const noop = async () => INITIAL_RELEASE_ACTION_STATE;

it("hands the release manager the catalogue's entries, not the raw manifests", () => {
  const entries = [
    {
      version: "1.3.0",
      title: "",
      description: "The previous release.",
      severity: "recommended",
      channel: "stable",
      created_at: "2026-09-01T00:00:00Z",
      disabled: false,
      force_update: false,
      signed: true,
    },
  ];
  render(
    <AdminReleases
      access={{
        status: "authorized",
        me,
        assurance,
        releaseStatus,
        canPublish: true,
        catalogue: {
          signingConfigured: true,
          currentVersion: "1.3.0",
          entries,
          manifests: {
            "1.3.0": { version: "1.3.0", windows_url: "https://staged.example.test/qt.exe" },
          },
        },
        catalogueFailure: null,
      }}
      publish={noop}
      rollback={noop}
      setDisabled={noop}
    />,
  );

  expect(received.props).toHaveLength(1);
  const catalogue = received.props[0]?.catalogue as Record<string, unknown>;
  expect(catalogue).toEqual({ signingConfigured: true, currentVersion: "1.3.0", entries });
  expect(catalogue).not.toHaveProperty("manifests");
});
