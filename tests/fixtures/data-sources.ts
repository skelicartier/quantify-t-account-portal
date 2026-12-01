/**
 * `GET admin/data-sources` as the mock serves it, built from the same store, so the page the
 * tests render and the page the mock serves are one shape; parsed with the console's schema, so a
 * fixture the console would refuse fails here rather than in a test that trusts it.
 */
import { DataSourcesStore, type DataSourcesMode } from "../../scripts/mock-release2";
import {
  accountApiAdminDataSourcesSchema,
  type AccountApiAdminDataSources,
} from "@/lib/admin/account-api";

const EMAILS: Record<string, string> = {
  "9d3f5b71-4c6e-4a8b-9c0d-1e3f5a7b9c33": "user@example.test",
  "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c55": "priya@example.test",
  "4c7715ea-9ae3-4abd-b2f7-2d2c9a037d9b": "owner@example.test",
  "8b2d4e61-1c3a-4f5b-8d9e-2a4c6b8d0f11": "admin@example.test",
};

/**
 * As the service answers after the vendor's answers (2 Dec 2026): real-time US only, Europe and
 * Australia end of day, no indices, India off. `pack` defines the suggested Europe pack, sold by
 * an add-on (not bought unless `bought`), so the pack table has a row.
 */
export function dataSourcesDocument(
  mode: DataSourcesMode = "on",
  options: {
    bought?: boolean;
    pack?: boolean;
    overrides?: Partial<AccountApiAdminDataSources>;
  } = {},
): AccountApiAdminDataSources {
  const pack = options.pack ?? mode !== "off";
  const store = new DataSourcesStore(mode, pack ? ["eu_realtime"] : []);
  const sold = !pack
    ? {}
    : {
        eu_realtime: {
          bought_upstream: options.bought ?? false,
          addons: [
            {
              key: "eu_realtime",
              offered: false,
              bought_upstream: options.bought ?? false,
            },
          ],
        },
      };
  const raw = {
    ok: true,
    correlation_id: "qt-data-sources",
    ...store.overview((id) => EMAILS[id] ?? null, sold),
  };
  return { ...accountApiAdminDataSourcesSchema.parse(raw), ...options.overrides };
}
