import {
  EXPORT_SECTIONS_KEPT,
  AccountApiRequestError,
  AccountApiUnavailableError,
  type AccountApiAccountLifecycle,
  type AccountApiNotificationState,
  type AccountApiNotifications,
  type AccountApiMe,
  buildAccountApiUrl,
  cancelAccountApiAccountDeletion,
  fetchAccountApiAccountExportDownload,
  fetchAccountApiAccountLifecycle,
  fetchAccountApiNotificationState,
  fetchAccountApiNotifications,
  fetchAccountApiMe,
  fetchAccountApiProfile,
  fetchAccountApiActivity,
  fetchAccountApiSessions,
  deleteAccountApiBrokerConnection,
  deleteAccountApiPortfolio,
  revokeAccountApiBrokerAuthorisation,
  testAccountApiBrokerConnection,
  updateAccountApiPortfolio,
  postAccountApiJson,
  recordAccountApiNotificationReceipt,
  requestAccountApiAccountDeletion,
  requestAccountApiAccountExport,
  resolveAccountApiBaseUrl,
  approveAccountApiHandoff,
  denyAccountApiHandoff,
  fetchAccountApiHandoff,
} from "@/lib/admin/account-api";

const ACCOUNT_API_URL = "https://account-api.example.test/api/v1";
const USER_ID = "860aac31-73fb-4e10-8f3f-bfcf22a71c11";

type TestFetcher = (input: URL, init: RequestInit) => Promise<Response>;

const mePayload: AccountApiMe = {
  ok: true,
  correlation_id: "qt-correlation",
  user: {
    user_id: USER_ID,
    email: "owner@example.test",
    is_active: true,
  },
  role: {
    effective: "owner",
    database: "owner",
    legacy: "admin",
    mismatch: "expected-owner-projection",
    break_glass: false,
  },
  capabilities: [
    "account:read-self",
    "account:read-any",
    "roles:read-report",
    "roles:write",
    "configuration:read",
    "credentials:read-status",
    "releases:read-status",
  ],
  environment: "staging",
};

const accountLifecyclePayload: AccountApiAccountLifecycle = {
  ok: true,
  correlation_id: "qt-lifecycle",
  revision: "lifecycle-revision-123456",
  generated_at: "2026-09-06T01:00:00Z",
  export_queue: { job_limit: 50, returned: 1, per_user_limit: 10 },
  exports: [
    {
      id: "24000000-0000-4000-8000-000000000001",
      format: "json",
      status: "ready",
      requested_at: "2026-09-06T01:00:00Z",
      generated_at: "2026-09-06T01:01:00Z",
      expires_at: "2026-09-13T01:00:00Z",
      attempts: 1,
      max_attempts: 3,
      next_attempt_at: "",
      last_error: "",
      byte_count: 256,
      sections: ["profile", "sessions", "activity"],
      download: {
        available: true,
        private: true,
        encrypted: true,
        source_locked: true,
        content_type: "application/octet-stream",
        filename: "quantify-account-export-24000000-0000-4000-8000-000000000001.json.enc",
        expires_at: "2026-09-06T01:15:00Z",
        ttl_seconds: 900,
        byte_count: 256,
        sha256: "b".repeat(64),
        url: null,
      },
    },
  ],
  deletion: {
    active: {
      id: "25000000-0000-4000-8000-000000000001",
      status: "pending",
      requested_at: "2026-09-06T01:00:00Z",
      scheduled_delete_at: "2026-09-20T01:00:00Z",
      cancelled_at: "",
      completed_at: "",
      cooling_off_seconds: 1_209_600,
      can_cancel: true,
      legal_hold: false,
      hold_reason: "",
      cleanup: {
        sessions: "pending",
        storage: "pending",
        azure: "pending",
        auth: "pending",
        audit_tombstone: "pending",
      },
      attempts: 0,
      max_attempts: 3,
      next_attempt_at: "",
      last_error: "",
      hold: null,
      offline_desktop_cache_note: "not-remotely-deletable",
    },
    requests: [],
  },
};

const notificationsPayload: AccountApiNotifications = {
  ok: true,
  correlation_id: "qt-notifications",
  revision: "notif-revision-123456",
  notifications: [
    {
      id: "notice1",
      title: "Service notice",
      body: "Maintenance tonight.",
      severity: "info",
      display: "popup",
      dismissible: true,
      active: true,
      created_at: "2026-09-04T00:00:00Z",
      starts_at: "2026-09-04T00:00:00Z",
      expires_at: "2099-09-04T00:00:00Z",
      actions: [
        { label: "Open", url: "https://account.example.test", kind: "link", primary: true },
      ],
    },
  ],
};

const notificationStatePayload: AccountApiNotificationState = {
  ok: true,
  correlation_id: "qt-notification-state",
  state: [
    {
      notification_id: "notice1",
      status: "read",
      occurred_at: "2026-09-05T01:00:00Z",
    },
  ],
  receipts: [
    {
      id: "receipt1",
      notification_id: "notice1",
      status: "read",
      occurred_at: "2026-09-05T01:00:00Z",
      created_at: "2026-09-05T01:00:00Z",
    },
  ],
};

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function firstFetchCall(fetcher: ReturnType<typeof vi.fn<TestFetcher>>): [URL, RequestInit] {
  const call = fetcher.mock.calls[0];
  if (!call) throw new Error("Expected fetch to be called");
  return call;
}

describe("Account API client", () => {
  it("builds route URLs from the configured versioned base", () => {
    const base = resolveAccountApiBaseUrl({ QT_ACCOUNT_API_URL: `${ACCOUNT_API_URL}/` });

    expect(buildAccountApiUrl(base, "/me").toString()).toBe(`${ACCOUNT_API_URL}/me`);
  });

  it.each([
    ["https://account-api.example.test", "https://account-api.example.test/api/v1/me"],
    ["https://account-api.example.test/", "https://account-api.example.test/api/v1/me"],
    ["http://localhost:7071", "http://localhost:7071/api/v1/me"],
    ["http://127.0.0.1:7071/api/v1", "http://127.0.0.1:7071/api/v1/me"],
  ])("appends the versioned route prefix when the base %s omits it", (value, expected) => {
    const base = resolveAccountApiBaseUrl({ QT_ACCOUNT_API_URL: value });

    expect(buildAccountApiUrl(base, "me").toString()).toBe(expected);
  });

  it("logs a bounded breadcrumb and fails closed on a non-JSON response", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetcher = vi.fn<TestFetcher>(
      async () =>
        new Response("<html>404</html>", {
          status: 404,
          headers: { "content-type": "text/html", "x-correlation-id": "qt-platform-404" },
        }),
    );

    await expect(
      fetchAccountApiMe("bearer-token", {
        environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
        fetcher,
      }),
    ).rejects.toMatchObject({
      name: "AccountApiUnavailableError",
      correlationId: "qt-platform-404",
    });
    expect(consoleError).toHaveBeenCalledTimes(1);
    const line = String(consoleError.mock.calls[0]?.[0]);
    expect(line).toContain("[account-api] route=me method=GET outcome=non_json_response");
    expect(line).toContain("correlation_id=qt-platform-404");
    expect(line).not.toContain("bearer-token");
    consoleError.mockRestore();
  });

  it("logs schema issue paths without echoing the payload", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetcher = vi.fn<TestFetcher>(async () =>
      jsonResponse({ ...mePayload, environment: "", secret_field: "do-not-log" }),
    );

    await expect(
      fetchAccountApiMe("bearer-token", {
        environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
        fetcher,
      }),
    ).rejects.toBeInstanceOf(AccountApiUnavailableError);
    const line = String(consoleError.mock.calls[0]?.[0]);
    expect(line).toContain("outcome=schema_mismatch");
    expect(line).toContain("issues=environment");
    expect(line).toContain("correlation_id=qt-correlation");
    expect(line).not.toContain("do-not-log");
    consoleError.mockRestore();
  });

  it.each(["..", ".", "a/b", "", "x".repeat(65)])(
    "refuses the id %j in a customer route before anything is sent",
    async (id) => {
      const fetcher = vi.fn<TestFetcher>(async () => jsonResponse({ ok: true }));
      const options = {
        environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
        fetcher,
        idempotencyKey: "key",
      };

      for (const call of [
        () => testAccountApiBrokerConnection("bearer-token", id, options),
        () => deleteAccountApiBrokerConnection("bearer-token", id, options),
        () => updateAccountApiPortfolio("bearer-token", id, { name: "x" }, options),
        () => deleteAccountApiPortfolio("bearer-token", id, options),
        () => revokeAccountApiBrokerAuthorisation("bearer-token", id, {}, options),
      ]) {
        await expect(call()).rejects.toBeInstanceOf(AccountApiUnavailableError);
      }
      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it("never builds a route that a dot segment would rewrite", () => {
    const base = resolveAccountApiBaseUrl({ QT_ACCOUNT_API_URL: ACCOUNT_API_URL });

    expect(() => buildAccountApiUrl(base, "me/brokers/../delete")).toThrow(
      AccountApiUnavailableError,
    );
    expect(() => buildAccountApiUrl(base, "me/brokers/./delete")).toThrow(
      AccountApiUnavailableError,
    );
    expect(buildAccountApiUrl(base, "me/brokers/5c1f7b90-0a2e/delete").toString()).toBe(
      `${ACCOUNT_API_URL}/me/brokers/5c1f7b90-0a2e/delete`,
    );
  });

  it.each([
    "",
    "not-a-url",
    "http://account-api.example.test/api/v1",
    "https://user:pass@account-api.example.test/api/v1",
    "https://account-api.example.test/api/v1?token=secret",
  ])("rejects unsafe Account API base URL %s", (value) => {
    expect(() => resolveAccountApiBaseUrl({ QT_ACCOUNT_API_URL: value })).toThrow(
      AccountApiUnavailableError,
    );
  });

  it("calls /me with the server-side bearer token and no-store fetch", async () => {
    const fetcher = vi.fn<TestFetcher>(async () => jsonResponse(mePayload));

    const result = await fetchAccountApiMe(" bearer-token ", {
      environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
      fetcher,
    });

    expect(result.user.user_id).toBe(USER_ID);
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = firstFetchCall(fetcher);
    expect(url.toString()).toBe(`${ACCOUNT_API_URL}/me`);
    expect(init.cache).toBe("no-store");
    expect(init.headers).toMatchObject({
      Accept: "application/json",
      Authorization: "Bearer bearer-token",
    });
  });

  it.each(["first%last@example.com", "a!b@example.com", "user@münchen.de"])(
    "reads /me for an account whose own address %s is valid but unusual",
    async (email) => {
      const fetcher = vi.fn<TestFetcher>(async () =>
        jsonResponse({ ...mePayload, user: { ...mePayload.user, email } }),
      );

      const result = await fetchAccountApiMe("bearer-token", {
        environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
        fetcher,
      });

      expect(result.user.email).toBe(email);
    },
  );

  it("still refuses a /me whose address is not an address at all", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetcher = vi.fn<TestFetcher>(async () =>
      jsonResponse({ ...mePayload, user: { ...mePayload.user, email: "no-at-sign" } }),
    );

    await expect(
      fetchAccountApiMe("bearer-token", {
        environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
        fetcher,
      }),
    ).rejects.toBeInstanceOf(AccountApiUnavailableError);
    consoleError.mockRestore();
  });

  it("reads and mutates account lifecycle state with endpoint-only export downloads", async () => {
    const exportPayload = {
      ok: true,
      correlation_id: "qt-export",
      revision: "lifecycle-revision-next",
      export: { ...accountLifecyclePayload.exports[0]!, status: "queued", generated_at: "" },
      event: { id: "event-export", event_type: "account.export_requested" },
      replayed: false,
      legacy_mirrored: true,
    };
    const downloadPayload = {
      ok: true,
      correlation_id: "qt-export-download",
      generated_at: "2026-09-06T01:02:00Z",
      export: {
        ...accountLifecyclePayload.exports[0]!,
        download: {
          ...accountLifecyclePayload.exports[0]!.download,
          source_locked: false,
          url: "https://downloads.example.test/export.json?sig=fake",
        },
      },
      event: { id: "event-download", event_type: "account.export_download_requested" },
      legacy_mirrored: true,
    };
    const deletionPayload = {
      ok: true,
      correlation_id: "qt-delete",
      revision: "lifecycle-revision-delete",
      deletion: accountLifecyclePayload.deletion.active!,
      event: { id: "event-delete", event_type: "account.deletion_requested" },
      replayed: false,
      legacy_mirrored: true,
    };
    const cancelPayload = {
      ...deletionPayload,
      correlation_id: "qt-delete-cancel",
      revision: "lifecycle-revision-cancel",
      deletion: {
        ...accountLifecyclePayload.deletion.active!,
        status: "cancelled",
        can_cancel: false,
      },
      event: { id: "event-cancel", event_type: "account.deletion_cancelled" },
    };
    const fetcher = vi
      .fn<TestFetcher>()
      .mockResolvedValueOnce(jsonResponse(accountLifecyclePayload))
      .mockResolvedValueOnce(jsonResponse(exportPayload))
      .mockResolvedValueOnce(jsonResponse(downloadPayload))
      .mockResolvedValueOnce(jsonResponse(deletionPayload))
      .mockResolvedValueOnce(jsonResponse(cancelPayload));

    const lifecycle = await fetchAccountApiAccountLifecycle("bearer-token", {
      environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
      fetcher,
    });
    const exportResult = await requestAccountApiAccountExport(
      "bearer-token",
      {
        expected_revision: lifecycle.revision,
        format: "json",
        confirmation: "EXPORT MY DATA",
      },
      {
        environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
        fetcher,
        idempotencyKey: "export-idempotency-key",
      },
    );
    const download = await fetchAccountApiAccountExportDownload(
      "bearer-token",
      lifecycle.exports[0]!.id,
      { environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL }, fetcher },
    );
    const deletion = await requestAccountApiAccountDeletion(
      "bearer-token",
      {
        expected_revision: lifecycle.revision,
        confirmation: "DELETE MY ACCOUNT",
      },
      {
        environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
        fetcher,
        idempotencyKey: "delete-idempotency-key",
      },
    );
    const cancellation = await cancelAccountApiAccountDeletion(
      "bearer-token",
      {
        expected_revision: deletion.revision,
        request_id: lifecycle.deletion.active!.id,
        confirmation: "KEEP MY ACCOUNT",
      },
      {
        environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
        fetcher,
        idempotencyKey: "cancel-idempotency-key",
      },
    );

    expect(lifecycle.exports[0]?.download.url).toBeNull();
    expect(exportResult.event?.event_type).toBe("account.export_requested");
    expect(download.event?.event_type).toBe("account.export_download_requested");
    expect(download.export.download.url).toBe(
      "https://downloads.example.test/export.json?sig=fake",
    );
    expect(download.export.download.source_locked).toBe(false);
    expect(deletion.event?.event_type).toBe("account.deletion_requested");
    expect(cancellation.event?.event_type).toBe("account.deletion_cancelled");
    expect(fetcher.mock.calls[0]?.[0].toString()).toBe(`${ACCOUNT_API_URL}/account/lifecycle`);
    expect(fetcher.mock.calls[1]?.[0].toString()).toBe(
      `${ACCOUNT_API_URL}/account/exports/request`,
    );
    expect(fetcher.mock.calls[2]?.[0].toString()).toBe(
      `${ACCOUNT_API_URL}/account/exports/${lifecycle.exports[0]!.id}/download`,
    );
    expect(fetcher.mock.calls[3]?.[0].toString()).toBe(
      `${ACCOUNT_API_URL}/account/deletion/request`,
    );
    expect(fetcher.mock.calls[4]?.[0].toString()).toBe(
      `${ACCOUNT_API_URL}/account/deletion/cancel`,
    );
    for (const [url, init] of fetcher.mock.calls) {
      expect(url.toString()).not.toMatch(/password|secret|artifact|signed/iu);
      expect(String(init.body ?? "")).not.toMatch(/current-password|bearer-token/iu);
    }
  });

  it("reads an export whatever its number of sections", async () => {
    // The Data page failed for every account with an export once the service's export had 35
    // sections and the console allowed 32. The release adds payments, discount codes and the
    // AI ledger: these are its 38, as `lifecycle.ACCOUNT_EXPORT_SECTIONS` names them.
    const released = [
      "profile",
      "preferences",
      "sessions",
      "activity",
      "notifications",
      "roles",
      "portfolio_accounts",
      "portfolio_transactions",
      "holdings",
      "watchlists",
      "watchlist_items",
      "price_alerts",
      "ai_chat_sessions",
      "app_states",
      "overnight_briefs",
      "account",
      "account_sessions",
      "auth_events",
      "admin_activity_logs",
      "account_subscription_state",
      "account_entitlements",
      "usage_counters",
      "usage_events",
      "ai_usage",
      "ai_account_days",
      "broker_connections",
      "broker_order_intents",
      "broker_order_cancellations",
      "broker_standing_authorisations",
      "broker_trading_state",
      "broker_trading_events",
      "billing_subscriptions",
      "billing_payments",
      "billing_coupon_redemptions",
      "billing_webhook_events",
      "support_conversations",
      "support_messages",
      "desktop-cache-guidance",
    ];
    // A later service with far more sections still reads; the console keeps the first ones.
    const many = Array.from(
      { length: EXPORT_SECTIONS_KEPT + 50 },
      (_, index) => `section_${index}`,
    );
    const withSections = (sections: string[]) => ({
      ...accountLifecyclePayload,
      exports: [{ ...accountLifecyclePayload.exports[0]!, sections }],
    });
    const fetcher = vi
      .fn<TestFetcher>()
      .mockResolvedValueOnce(jsonResponse(withSections(released)))
      .mockResolvedValueOnce(jsonResponse(withSections(many)));
    const options = { environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL }, fetcher };

    const now = await fetchAccountApiAccountLifecycle("bearer-token", options);
    expect(released).toHaveLength(38);
    expect(now.exports[0]!.sections).toEqual(released);

    const later = await fetchAccountApiAccountLifecycle("bearer-token", options);
    expect(later.exports[0]!.sections).toHaveLength(EXPORT_SECTIONS_KEPT);
    expect(later.exports[0]!.sections[0]).toBe("section_0");
  });

  it("reads a profile that carries the extended columns, and one with a field it does not know", async () => {
    const baseProfile = {
      user_id: USER_ID,
      first_name: "Avery",
      last_name: "Stone",
      email: "owner@example.test",
      phone: "",
      country: "United States",
      is_admin: false,
      is_active: true,
      timezone: "UTC",
      default_currency: "USD",
      subscription_tier: "free",
      two_factor_enabled: false,
      notify_price_alerts: true,
      notify_portfolio_moves: false,
      notify_news_digest: true,
      data_refresh_rate: "",
      theme_preference: "",
      profile_version: 4,
      created_at: "2026-09-01T00:00:00Z",
      last_login_at: "",
      updated_at: "2026-09-02T00:00:00Z",
      access_status: "approved",
    };
    const fetcher = vi.fn<TestFetcher>(async () =>
      jsonResponse({
        ok: true,
        correlation_id: "qt-profile",
        profile: {
          ...baseProfile,
          display_name: "Avery S.",
          interests: "stocks,macro",
          start_tab: "dashboard",
          gain_colour: "red_up",
          notify_weekly_summary: true,
          // A column the service may add before this console knows it.
          added_later: "anything",
        },
      }),
    );

    const result = await fetchAccountApiProfile("bearer-token", {
      environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
      fetcher,
    });

    expect(result.profile.display_name).toBe("Avery S.");
    expect(result.profile.interests).toBe("stocks,macro");
    expect(result.profile.gain_colour).toBe("red_up");
    expect(result.profile.notify_weekly_summary).toBe(true);
    expect(result.profile).not.toHaveProperty("added_later");
  });

  it("hands on session and activity rows with fields it does not know, for the mapper to read", async () => {
    const session = {
      id: "4a9d2d8b-f3b4-430f-9554-5e6cfb9d9a80",
      user_id: USER_ID,
      source: "web",
      provider: "azure",
      client_instance_id: null,
      device_name: null,
      created_at: "2026-09-01T08:00:00Z",
      last_seen_at: "2026-09-03T08:00:00Z",
      expires_at: null,
      revoked_at: null,
      revoke_reason: null,
      ip_address: "203.0.113.9",
    };
    const event = {
      id: "22101fb2-9fe0-4833-8122-41d41f98f08d",
      user_id: USER_ID,
      session_id: null,
      event_type: "login.success",
      outcome: "challenged",
      source: "web",
      occurred_at: "2026-09-03T08:01:00Z",
      created_at: "2026-09-03T08:01:01Z",
    };
    const fetcher = vi
      .fn<TestFetcher>()
      .mockResolvedValueOnce(
        jsonResponse({ ok: true, correlation_id: "qt-s", sessions: [session], next: null }),
      )
      .mockResolvedValueOnce(jsonResponse({ ok: true, correlation_id: "qt-a", events: [event] }));
    const options = { environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL }, fetcher };

    const sessions = await fetchAccountApiSessions("bearer-token", options);
    const activity = await fetchAccountApiActivity("bearer-token", options);

    expect(sessions.sessions).toHaveLength(1);
    expect(activity.events).toHaveLength(1);
  });

  it("reads both the older encrypted export descriptor and the plain JSON one", async () => {
    const encrypted = accountLifecyclePayload.exports[0]!;
    const plain = {
      ...encrypted,
      id: "24000000-0000-4000-8000-000000000002",
      download: {
        ...encrypted.download,
        encrypted: false,
        content_type: "application/json",
        filename: "quantify-account-export-24000000-0000-4000-8000-000000000002.json",
      },
    };
    const fetcher = vi.fn<TestFetcher>(async () =>
      jsonResponse({
        ...accountLifecyclePayload,
        export_queue: { job_limit: 200, returned: 2, per_user_limit: 3 },
        exports: [plain, encrypted],
      }),
    );

    const lifecycle = await fetchAccountApiAccountLifecycle("bearer-token", {
      environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
      fetcher,
    });

    expect(lifecycle.export_queue.per_user_limit).toBe(3);
    expect(lifecycle.exports.map((item) => item.download.encrypted)).toEqual([false, true]);
    expect(lifecycle.exports.map((item) => item.download.content_type)).toEqual([
      "application/json",
      "application/octet-stream",
    ]);
  });

  it("fetches visible notifications without target selectors", async () => {
    const fetcher = vi.fn<TestFetcher>(async () => jsonResponse(notificationsPayload));

    const result = await fetchAccountApiNotifications("bearer-token", {
      environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
      fetcher,
    });

    expect(result.notifications[0]?.id).toBe("notice1");
    expect(JSON.stringify(result)).not.toContain("target");
    const [url, init] = firstFetchCall(fetcher);
    expect(url.toString()).toBe(`${ACCOUNT_API_URL}/notifications`);
    expect(init.method).toBe("GET");
  });

  it("fetches notification state without raw audit metadata", async () => {
    const fetcher = vi.fn<TestFetcher>(async () => jsonResponse(notificationStatePayload));

    const result = await fetchAccountApiNotificationState("bearer-token", {
      environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
      fetcher,
    });

    expect(result.state[0]?.status).toBe("read");
    expect(JSON.stringify(result)).not.toContain("metadata");
    const [url, init] = firstFetchCall(fetcher);
    expect(url.toString()).toBe(`${ACCOUNT_API_URL}/notifications/state`);
    expect(init.method).toBe("GET");
  });

  it("records notification receipts with a server-generated idempotency key", async () => {
    const receiptPayload = {
      ok: true,
      correlation_id: "qt-notification-receipt",
      receipt: { notification_id: "notice1", status: "read" },
      event: { id: "event-1", event_type: "notification.receipt" },
      replayed: false,
    };
    const fetcher = vi.fn<TestFetcher>(async () => jsonResponse(receiptPayload));

    const result = await recordAccountApiNotificationReceipt("bearer-token", "notice1", "read", {
      environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
      fetcher,
      idempotencyKey: "receipt-abcdef123456",
    });

    expect(result.event.event_type).toBe("notification.receipt");
    const [url, init] = firstFetchCall(fetcher);
    expect(url.toString()).toBe(`${ACCOUNT_API_URL}/notifications/receipts`);
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ notification_id: "notice1", status: "read" }));
    expect(init.headers).toMatchObject({ "Idempotency-Key": "receipt-abcdef123456" });
  });

  const HANDOFF = "c2VjcmV0LWhhbmRvZmYtaWQtZnJvbS10aGUtYXBw";
  const handoffAnswer = {
    ok: true,
    correlation_id: "qt-handoff",
    status: "pending",
    user_code: "K7X4-P2M9",
    device_name: "Aaryan's MacBook Pro",
    client: "desktop",
    intent: "login",
    created_at: "2026-09-12T00:00:00Z",
    expires_at: "2026-09-12T00:10:00Z",
    approved_at: null,
  };

  it("reads a pending desktop handoff by its id", async () => {
    const fetcher = vi.fn<TestFetcher>(async () => jsonResponse(handoffAnswer));

    const result = await fetchAccountApiHandoff("bearer-token", HANDOFF, {
      environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
      fetcher,
    });

    expect(result.status).toBe("pending");
    expect(result.user_code).toBe("K7X4-P2M9");
    const [url, init] = firstFetchCall(fetcher);
    expect(url.toString()).toBe(`${ACCOUNT_API_URL}/auth/handoff/${HANDOFF}`);
    expect(init.method ?? "GET").toBe("GET");
    expect(init.headers).toMatchObject({ Authorization: "Bearer bearer-token" });
  });

  it("approves and denies a handoff through their own routes", async () => {
    const fetcher = vi.fn<TestFetcher>(async () =>
      jsonResponse({ ...handoffAnswer, status: "approved", approved_at: "2026-09-12T00:00:30Z" }),
    );

    const approved = await approveAccountApiHandoff("bearer-token", HANDOFF, "k7x4 p2m9", {
      environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
      fetcher,
      idempotencyKey: "portal-handoff-1",
    });
    expect(approved.status).toBe("approved");
    const [url, init] = firstFetchCall(fetcher);
    expect(url.toString()).toBe(`${ACCOUNT_API_URL}/auth/handoff/${HANDOFF}/approve`);
    expect(init.method).toBe("POST");
    // The code the visitor typed, as typed: the service compares it, ignoring case, spaces
    // and dashes, against the one the desktop app shows.
    expect(JSON.parse(String(init.body))).toEqual({ user_code: "k7x4 p2m9" });
    expect(init.headers).toMatchObject({
      Authorization: "Bearer bearer-token",
      "Idempotency-Key": "portal-handoff-1",
    });

    const denier = vi.fn<TestFetcher>(async () =>
      jsonResponse({ ...handoffAnswer, status: "denied" }),
    );
    const denied = await denyAccountApiHandoff("bearer-token", HANDOFF, {
      environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
      fetcher: denier,
      idempotencyKey: "portal-handoff-2",
    });
    expect(denied.status).toBe("denied");
    expect(firstFetchCall(denier)[0].toString()).toBe(
      `${ACCOUNT_API_URL}/auth/handoff/${HANDOFF}/deny`,
    );
  });

  it("fails closed on a malformed handoff id or an answer with a secret in it", async () => {
    const fetcher = vi.fn<TestFetcher>(async () =>
      jsonResponse({ ...handoffAnswer, challenge: "c".repeat(43) }),
    );

    await expect(
      fetchAccountApiHandoff("bearer-token", "short", {
        environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
        fetcher,
      }),
    ).rejects.toBeInstanceOf(AccountApiUnavailableError);
    expect(fetcher).not.toHaveBeenCalled();

    await expect(
      fetchAccountApiHandoff("bearer-token", HANDOFF, {
        environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
        fetcher,
      }),
    ).rejects.toBeInstanceOf(AccountApiUnavailableError);
  });

  it("posts JSON with a generated idempotency key supplied by server code", async () => {
    const fetcher = vi.fn<TestFetcher>(async () =>
      jsonResponse({ ok: true, correlation_id: "qt-session" }),
    );

    await postAccountApiJson(
      "sessions/register",
      "bearer-token",
      { source: "portal", device_name: "Web portal" },
      {
        environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
        fetcher,
        idempotencyKey: "portal-abcdef123456",
      },
    );

    const [url, init] = firstFetchCall(fetcher);
    expect(url.toString()).toBe(`${ACCOUNT_API_URL}/sessions/register`);
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ source: "portal", device_name: "Web portal" }));
    expect(init.headers).toMatchObject({
      Accept: "application/json",
      Authorization: "Bearer bearer-token",
      "Content-Type": "application/json",
      "Idempotency-Key": "portal-abcdef123456",
    });
  });

  it("maps typed API failures without leaking provider details", async () => {
    const fetcher = vi.fn<TestFetcher>(async () =>
      jsonResponse(
        {
          ok: false,
          correlation_id: "qt-error",
          error: { code: "forbidden", message: "This account is not permitted." },
        },
        403,
      ),
    );

    await expect(
      fetchAccountApiMe("bearer-token", {
        environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
        fetcher,
      }),
    ).rejects.toMatchObject({
      status: 403,
      code: "forbidden",
      correlationId: "qt-error",
    } satisfies Partial<AccountApiRequestError>);
  });

  it("maps fetch failures to the generic administration outage", async () => {
    const fetcher = vi.fn<TestFetcher>(async () => {
      throw new TypeError("connection reset with internal details");
    });

    await expect(
      fetchAccountApiMe("bearer-token", {
        environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
        fetcher,
      }),
    ).rejects.toThrow(AccountApiUnavailableError);
  });

  it("fails closed for malformed success payloads", async () => {
    const fetcher = vi.fn<TestFetcher>(async () =>
      jsonResponse({ ok: true, user: { user_id: USER_ID } }),
    );

    await expect(
      fetchAccountApiMe("bearer-token", {
        environment: { QT_ACCOUNT_API_URL: ACCOUNT_API_URL },
        fetcher,
      }),
    ).rejects.toThrow(AccountApiUnavailableError);
  });
});
