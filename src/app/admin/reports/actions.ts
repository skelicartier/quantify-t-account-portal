"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import {
  AccountApiRequestError,
  enqueueAccountApiAdminReport,
  fetchAccountApiAdminReportDownload,
  fetchAccountApiAdminReports,
  fetchAccountApiMe,
  type AccountApiAdminAuditFilters,
  type AccountApiAdminReportDownload,
} from "@/lib/admin/account-api";
import {
  canReadAuditEvents,
  hasAdminPortalAccess,
  hasSatisfiedPrivilegedAssurance,
} from "@/lib/admin/access";
import { getCurrentAssurance } from "@/lib/dal/assurance-guard";
import { requireSameOriginServerAction } from "@/lib/security/action-origin";
import { createServerAzureClient } from "@/lib/supabase/server";

export type AdminReportActionState = {
  status: "idle" | "success" | "error";
  message: string;
};

const FILTER_FIELDS = [
  "actor_user_id",
  "event_type",
  "outcome",
  "request_id",
  "session_id",
  "source",
  "subject_user_id",
] as const satisfies readonly (keyof AccountApiAdminAuditFilters)[];

const failure = (message: string): AdminReportActionState => ({
  status: "error",
  message,
});

function singleText(formData: FormData, name: string, limit: number): string | null {
  const values = formData.getAll(name);
  if (values.length > 1) return null;
  const value = values[0];
  if (value === undefined) return "";
  if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > limit) return null;
  return value.trim();
}

function reportFilters(formData: FormData): AccountApiAdminAuditFilters | null {
  const filters: AccountApiAdminAuditFilters = {};
  for (const name of FILTER_FIELDS) {
    const value = singleText(formData, name, 160);
    if (value === null) return null;
    if (value) filters[name] = value;
  }
  return filters;
}

export async function enqueueAdminReport(
  _previous: AdminReportActionState,
  formData: FormData,
): Promise<AdminReportActionState> {
  const revision = singleText(formData, "revision", 64);
  const filters = reportFilters(formData);
  if (revision === null || filters === null) {
    return failure("Check the report fields and try again.");
  }

  try {
    await requireSameOriginServerAction();
    const azure = await createServerAzureClient();
    const accessToken = azure.getAccessToken();
    if (!accessToken) return failure("Sign in again to queue a report.");
    const me = await fetchAccountApiMe(accessToken);
    if (!hasAdminPortalAccess(me) || !canReadAuditEvents(me)) {
      return failure("This account cannot queue reports.");
    }
    if (!hasSatisfiedPrivilegedAssurance(await getCurrentAssurance())) {
      return failure("Confirm with your passkey before queueing reports.");
    }
    const current = await fetchAccountApiAdminReports(accessToken);
    if (current.revision !== revision) {
      return failure("The report queue changed. Reload the page before queueing again.");
    }
    await enqueueAccountApiAdminReport(
      accessToken,
      {
        expected_revision: revision,
        report_type: "audit-events",
        format: "csv",
        filters,
      },
      { idempotencyKey: `portal-${randomUUID()}` },
    );
    revalidatePath("/admin/reports");
    return { status: "success", message: "Report queued." };
  } catch (error) {
    if (error instanceof AccountApiRequestError) {
      if (error.status === 409) {
        return failure("The report queue changed. Reload before queueing again.");
      }
      if (error.code === "quota_exceeded") {
        return failure("The report queue is full. Retry later.");
      }
    }
    return failure("Report could not be queued. Reload to check the latest queue.");
  }
}

const REPORT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/**
 * The hosts a signed report link may point at: the private bucket the Account API signs
 * for (S3, virtual-hosted, as its storage shim mints them) and the Azure blob endpoint the
 * same code signs for when it runs there. Anything else is refused rather than followed,
 * so this action can never be used to send a staff browser somewhere else.
 */
const SIGNED_DOWNLOAD_HOSTS = [
  /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]\.s3[.-][a-z0-9-]+\.amazonaws\.com$/u,
  /^[a-z0-9]{3,24}\.blob\.core\.windows\.net$/u,
];

function signedDownloadUrl(download: AccountApiAdminReportDownload["job"]["download"]) {
  if (!download.available || download.source_locked || !download.url) return null;
  let url: URL;
  try {
    url = new URL(download.url);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (!SIGNED_DOWNLOAD_HOSTS.some((host) => host.test(url.hostname))) return null;
  return url.toString();
}

/**
 * Fetch a finished report.
 *
 * A POST rather than a link, because asking the service for the file is itself recorded
 * (`reports.download_requested`), and because the link it answers with is signed for a
 * few minutes and is not something to put in a page. The same gate as queueing a report,
 * in the same order, before the service is asked; the report id is only a lookup, which
 * the service scopes to reports the caller may read.
 */
export async function downloadAdminReport(
  _previous: AdminReportActionState,
  formData: FormData,
): Promise<AdminReportActionState> {
  const reportId = singleText(formData, "reportId", 64)?.toLowerCase() ?? null;
  if (!reportId || !REPORT_ID_PATTERN.test(reportId)) {
    return failure("That report could not be identified. Reload the page.");
  }

  let target: string | null;
  try {
    await requireSameOriginServerAction();
    const azure = await createServerAzureClient();
    const accessToken = azure.getAccessToken();
    if (!accessToken) return failure("Sign in again to download a report.");
    const me = await fetchAccountApiMe(accessToken);
    if (!hasAdminPortalAccess(me) || !canReadAuditEvents(me)) {
      return failure("This account cannot download reports.");
    }
    if (!hasSatisfiedPrivilegedAssurance(await getCurrentAssurance())) {
      return failure("Confirm with your passkey before downloading reports.");
    }
    const receipt = await fetchAccountApiAdminReportDownload(accessToken, reportId);
    target = signedDownloadUrl(receipt.job.download);
  } catch (error) {
    if (error instanceof AccountApiRequestError && [404, 409, 410].includes(error.status)) {
      return failure("This report has expired or is not ready. Reload the page.");
    }
    return failure("The report could not be fetched. Reload to check whether it is still ready.");
  }
  if (!target) {
    return failure("The report could not be fetched. Reload to check whether it is still ready.");
  }
  // Outside the try: redirect() works by throwing, and the catch above would swallow it.
  redirect(target);
}
