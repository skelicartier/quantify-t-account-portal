/**
 * The answers of backend release 2 (de472eb2) as this console reads them: every field the new
 * service added to an answer this release reads is accepted, and the answers whose schemas take
 * unknown fields keep taking them, because the live console once went down on exactly this.
 */
import {
  accountApiAdminDataSourcesSchema,
  accountApiAdminOverviewSchema,
  accountApiAdminPlansSchema,
  accountApiAdminUserAccessDecisionSchema,
} from "@/lib/admin/account-api";

import { adminCatalogue } from "../fixtures/catalogue";
import { dataSourcesDocument } from "../fixtures/data-sources";
import { overviewDocument } from "../fixtures/overview";

describe("backend release 2 answers", () => {
  it("reads an approval that started a trial", () => {
    const answer = accountApiAdminUserAccessDecisionSchema.parse({
      ok: true,
      correlation_id: "qt-decision",
      user_id: "9d3f5b71-4c6e-4a8b-9c0d-1e3f5a7b9c33",
      access: {
        status: "approved",
        decided_at: "2026-12-02T10:00:00Z",
        decided_by: "4c7715ea-9ae3-4abd-b2f7-2d2c9a037d9b",
        reason: "",
      },
      unchanged: false,
      sessions_revoked: 0,
      trading: null,
      decision_emailed: true,
      trial_ends_at: "2026-12-09T10:00:00Z",
      event: { id: "evt-1", event_type: "account.access_approved" },
    });
    expect(answer.trial_ends_at).toBe("2026-12-09T10:00:00Z");
  });

  it("reads Data sources with the vendor's defaults, suggested packs and a field it does not know", () => {
    const answer = accountApiAdminDataSourcesSchema.parse({
      ...dataSourcesDocument("on", { pack: false }),
      a_field_added_later: { anything: true },
      plan: { ...dataSourcesDocument().plan, a_plan_field_added_later: 1 },
    });
    expect(answer.plan.india_eod).toBe(false);
    expect(answer.plan.markets.map((market) => [market.market, market.freshness.state])).toEqual([
      ["US", "realtime"],
      ["EU", "eod"],
      ["AU", "eod"],
    ]);
    expect(answer.symbology.indices).toEqual({});
    expect(answer.suggested_packs?.map((pack) => pack.id)).toEqual(["eu_realtime", "asx"]);
  });

  it("reads the Overview and the plans with fields added later", () => {
    expect(() =>
      accountApiAdminOverviewSchema.parse({ ...overviewDocument(), later: 1 }),
    ).not.toThrow();
    expect(() =>
      accountApiAdminPlansSchema.parse({
        ...adminCatalogue(),
        signup_approval: {
          value: "manual",
          default: "manual",
          choices: ["manual", "automatic"],
          plan: "trial",
          key: "signup_approval",
          revision: 0,
        },
        later: 1,
      }),
    ).not.toThrow();
  });
});
