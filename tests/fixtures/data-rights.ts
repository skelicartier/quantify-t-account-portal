import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  accountApiAdminDataRightsSchema,
  accountApiAdminDataRightUpdateSchema,
  type AccountApiAdminDataRightUpdate,
  type AccountApiAdminDataRights,
} from "@/lib/admin/account-api";

/**
 * The Account API's own answers about the Owner's data policy, written by its real routes over
 * its in-memory gateway (the backend's tests/test_admin_data_rights.py set-up): every source of
 * the shared list the desktop's licence profiles are written to, an export of Yahoo's prices
 * allowed for the Owner's account only, FRED's export denied for every account, and the trail
 * of both changes. Read through the console's own schemas, so a shape the console cannot read
 * fails here rather than on the page.
 */
const RAW = JSON.parse(
  readFileSync(join(process.cwd(), "tests/fixtures/data-rights-response.json"), "utf8"),
) as { owner_document: unknown; update: unknown; admin_can_edit: boolean };

export function rawDataRightsDocument(): unknown {
  return structuredClone(RAW.owner_document);
}

export function dataRightsDocument(): AccountApiAdminDataRights {
  return accountApiAdminDataRightsSchema.parse(rawDataRightsDocument());
}

export function dataRightUpdate(): AccountApiAdminDataRightUpdate {
  return accountApiAdminDataRightUpdateSchema.parse(structuredClone(RAW.update));
}

export const ADMIN_CAN_EDIT = RAW.admin_can_edit;
