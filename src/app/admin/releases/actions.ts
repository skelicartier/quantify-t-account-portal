"use server";

import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import {
  AccountApiRequestError,
  DESKTOP_PLATFORM_IDS,
  fetchAccountApiMe,
  requestAccountApiAdminReleaseUpload,
} from "@/lib/admin/account-api";
import {
  canPublishRelease,
  hasAdminPortalAccess,
  hasFreshPrivilegedAssurance,
} from "@/lib/admin/access";
import {
  attachReleaseFile,
  fetchReleaseCatalogue,
  publishReleaseManifest,
  ReleaseApiRequestError,
  ReleaseApiUnavailableError,
  rollbackRefusalReason,
  withdrawReleaseFile,
} from "@/lib/admin/release-api";
import { getCurrentAssurance } from "@/lib/dal/assurance-guard";
import {
  releaseAnnouncementHtml,
  releaseAnnouncementSubject,
  releaseAnnouncementText,
} from "@/lib/releases/announcement";
import {
  RELEASE_PLATFORMS,
  releaseManifestSchema,
  type ReleaseActionState,
} from "@/lib/releases/release-input";
import { requireSameOriginServerAction } from "@/lib/security/action-origin";
import { createServerAzureClient } from "@/lib/supabase/server";

/**
 * Publishing, rollback and disable — the three writes that used to live in the desktop's
 * Account tab.
 *
 * Two properties hold across all three, and both are the reason they are written this way:
 *
 *  1. **The browser never sends a manifest for rollback or disable.** It sends a version
 *     string; this module reads the published catalogue server-side and re-posts what is
 *     actually recorded there. A form that posted a manifest back would let anyone who can
 *     reach the action publish arbitrary download URLs under the guise of a rollback.
 *  2. **Nothing here signs anything.** The deploy function signs with a key it fetches from
 *     Key Vault with its own managed identity. The console holds no signing key, and
 *     `QT_RELEASE_SIGNING_PRIVATE_KEY` is in the preflight's forbidden-environment list so
 *     that stays true.
 */

const failure = (message: string): ReleaseActionState => ({ status: "error", message });

type Authorized = { accessToken: string };

/** Every action's gate, in one place so a new one cannot be written without it. */
async function authorize(): Promise<Authorized | ReleaseActionState> {
  await requireSameOriginServerAction();
  const azure = await createServerAzureClient();
  const accessToken = azure.getAccessToken();
  if (!accessToken) return failure("Sign in again to manage releases.");
  const me = await fetchAccountApiMe(accessToken);
  if (!hasAdminPortalAccess(me) || !canPublishRelease(me)) {
    return failure("This account cannot publish releases.");
  }
  if (!hasFreshPrivilegedAssurance(await getCurrentAssurance())) {
    return failure("Confirm with your passkey before publishing a release.");
  }
  return { accessToken };
}

function describe(error: unknown): string {
  if (error instanceof ReleaseApiRequestError) {
    // 401/403 here means the deploy function disagreed with the console about this
    // account, which is worth saying plainly rather than reporting as an outage.
    if (error.status === 401 || error.status === 403) {
      return "The release service refused this account. Sign in again, or check that it holds Owner.";
    }
    return error.message;
  }
  if (error instanceof ReleaseApiUnavailableError) {
    return "The release service could not be reached. Nothing was published.";
  }
  return "The release could not be published. Reload the page to check what is live before retrying.";
}

function readForm(formData: FormData): unknown {
  const text = (name: string) => String(formData.get(name) ?? "").trim();
  const checked = (name: string) => formData.get(name) === "on" || formData.get(name) === "true";
  const checksums: Record<string, string> = {};
  for (const platform of RELEASE_PLATFORMS) {
    checksums[platform.checksum] = text(`checksum_${platform.checksum}`).toLowerCase();
  }
  return {
    name: text("name"),
    title: text("title"),
    version: text("version"),
    description: text("description"),
    features: text("features")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0),
    severity: text("severity"),
    channel: text("channel"),
    download_page_url: text("download_page_url"),
    release_notes_url: text("release_notes_url"),
    banner_image_url: text("banner_image_url"),
    windows_url: text("windows_url"),
    mac_url: text("mac_url"),
    linux_appimage_url: text("linux_appimage_url"),
    linux_deb_url: text("linux_deb_url"),
    linux_rpm_url: text("linux_rpm_url"),
    force_update: checked("force_update"),
    min_supported_version: text("min_supported_version"),
    disabled: checked("disabled"),
    checksums,
  };
}

export async function publishRelease(
  _previous: ReleaseActionState,
  formData: FormData,
): Promise<ReleaseActionState> {
  const parsed = releaseManifestSchema.safeParse(readForm(formData));
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const field = first?.path.join(".") || "the form";
    return failure(`${first?.message ?? "Check the release details."} (${field})`);
  }
  // Typed here rather than in the form: the same version going out twice is the mistake
  // this catches, and it is the one nobody notices until a client reports the wrong build.
  if (String(formData.get("confirm_version") ?? "").trim() !== parsed.data.version) {
    return failure("Type the version number in the confirmation box to publish.");
  }

  try {
    const gate = await authorize();
    if ("status" in gate) return gate;

    const result = await publishReleaseManifest(gate.accessToken, {
      ...parsed.data,
      // The function stamps its own if this is absent; sending one keeps the published
      // record and the audit row talking about the same moment.
      created_at: new Date().toISOString().replace(/\.\d+Z$/u, "Z"),
    });
    revalidatePath("/admin/releases");
    return {
      status: "success",
      message: result.serving
        ? `Release ${result.version} published. Desktops will offer it within a few minutes.`
        : `Release ${result.version} recorded in the catalogue but not served: it is marked disabled.`,
      announcement: {
        subject: releaseAnnouncementSubject(parsed.data),
        html: releaseAnnouncementHtml(parsed.data),
        text: releaseAnnouncementText(parsed.data),
      },
    };
  } catch (error) {
    return failure(describe(error));
  }
}

export async function rollbackRelease(
  _previous: ReleaseActionState,
  formData: FormData,
): Promise<ReleaseActionState> {
  const version = String(formData.get("version") ?? "").trim();
  if (!version) return failure("Choose a release to roll back to.");
  if (String(formData.get("confirm_version") ?? "").trim() !== version) {
    return failure("Type the version number to confirm the rollback.");
  }

  try {
    const gate = await authorize();
    if ("status" in gate) return gate;

    const catalogue = await fetchReleaseCatalogue(gate.accessToken);
    const manifest = catalogue.manifests[version];
    if (!manifest) return failure(`No published release is recorded for version ${version}.`);
    if (version === catalogue.currentVersion) {
      return failure(`Version ${version} is already the release being served.`);
    }
    const refusal = rollbackRefusalReason(manifest);
    if (refusal) return failure(refusal);

    // Re-served as current, and enabled: rolling back to a release still marked disabled
    // would report success and change nothing a client can see.
    const result = await publishReleaseManifest(gate.accessToken, {
      ...manifest,
      disabled: false,
      created_at: new Date().toISOString().replace(/\.\d+Z$/u, "Z"),
    });
    revalidatePath("/admin/releases");
    return {
      status: "success",
      message:
        `Rolled back to ${result.version}. It is the release desktops will now install — ` +
        `machines already on a later build stay there, because an update check only ever ` +
        `offers a higher version.`,
    };
  } catch (error) {
    return failure(describe(error));
  }
}

/**
 * Stop (or resume) serving the current release.
 *
 * Only the served release: a disabled flag on an older catalogue entry changes nothing any
 * client reads, so offering the control there would be a button that reports success and
 * does nothing. Rolling back is what you want for an older version.
 */
export async function setReleaseDisabled(
  _previous: ReleaseActionState,
  formData: FormData,
): Promise<ReleaseActionState> {
  const version = String(formData.get("version") ?? "").trim();
  const disabled = String(formData.get("disabled") ?? "") === "true";
  if (!version) return failure("Choose a release.");

  try {
    const gate = await authorize();
    if ("status" in gate) return gate;

    const catalogue = await fetchReleaseCatalogue(gate.accessToken);
    if (version !== catalogue.currentVersion) {
      return failure(
        `Only the release currently being served can be turned off. ${version} is not it — roll back instead.`,
      );
    }
    const manifest = catalogue.manifests[version];
    if (!manifest) return failure(`No published release is recorded for version ${version}.`);
    const refusal = rollbackRefusalReason(manifest);
    if (refusal) return failure(refusal);

    await publishReleaseManifest(gate.accessToken, { ...manifest, disabled });
    revalidatePath("/admin/releases");
    return {
      status: "success",
      message: disabled
        ? `Release ${version} is no longer served. Desktops stop being offered it within a few minutes; installed copies keep running.`
        : `Release ${version} is being served again.`,
    };
  } catch (error) {
    return failure(describe(error));
  }
}

// ------------------------------------------------------------------------- installer files

/**
 * Uploading an installer, attaching it, and withdrawing one. The same gate as publishing:
 * what is attached is what customers download, so it is the Owner's, with a fresh passkey.
 *
 * The bytes never pass through here. `startInstallerUpload` hands the browser a presigned PUT
 * the Account API made with the stated size and SHA-256 signed in; the browser uploads
 * straight to the bucket; `attachInstallerFile` asks the release service to check S3's own
 * digest against what was stated and list the file.
 */

const VERSION = /^[0-9]+(?:\.[0-9]+){0,3}$/u;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

const installerSchema = z
  .object({
    version: z.string().trim().regex(VERSION),
    platform: z.enum(DESKTOP_PLATFORM_IDS),
    fileName: z
      .string()
      .trim()
      .regex(FILE_NAME)
      .refine((value) => !value.includes("..")),
    byteCount: z
      .number()
      .int()
      .positive()
      .max(8 * 1024 * 1024 * 1024),
    sha256: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[0-9a-f]{64}$/u),
  })
  .strict();

const attachSchema = installerSchema
  .extend({
    codeSigned: z.boolean(),
    minOs: z.string().trim().min(1).max(80),
    source: z.enum(["upload", "bucket"]),
    uploadKey: z.string().max(400).optional(),
  })
  .strict();

export type InstallerUploadStart =
  | {
      status: "ready";
      url: string;
      headers: Record<string, string>;
      uploadKey: string;
    }
  | { status: "error"; message: string };

export type InstallerChange = { status: "success" | "error"; message: string };

function installerRefusal(error: unknown): string {
  if (error instanceof AccountApiRequestError) {
    if (error.code === "malformed_request") {
      const fields = Object.keys(error.details).filter((name) => name !== "unknown_fields");
      return fields.length
        ? `Check ${fields.join(", ").replaceAll("_", " ")}.`
        : "Check the installer details.";
    }
    if (error.status === 401 || error.status === 403) {
      return "The account service refused this account. Sign in again, or check that it holds Owner.";
    }
    if (error.code === "configuration_invalid") {
      return "Signed uploads are not switched on for this deployment.";
    }
  }
  return describe(error);
}

export async function startInstallerUpload(input: unknown): Promise<InstallerUploadStart> {
  const parsed = installerSchema.safeParse(input);
  if (!parsed.success) {
    return { status: "error", message: "Check the version, system and file before uploading." };
  }
  try {
    const gate = await authorize();
    if ("status" in gate) return { status: "error", message: gate.message ?? "Not allowed." };
    const answer = await requestAccountApiAdminReleaseUpload(
      gate.accessToken,
      {
        version: parsed.data.version,
        platform: parsed.data.platform,
        file_name: parsed.data.fileName,
        byte_count: parsed.data.byteCount,
        sha256: parsed.data.sha256,
      },
      { idempotencyKey: randomUUID() },
    );
    const url = new URL(answer.upload.url);
    if (url.protocol !== "https:") {
      return { status: "error", message: "The upload address is not https. Nothing was sent." };
    }
    return {
      status: "ready",
      url: url.toString(),
      headers: answer.upload.headers,
      uploadKey: answer.upload.upload_key,
    };
  } catch (error) {
    return { status: "error", message: installerRefusal(error) };
  }
}

export async function attachInstallerFile(input: unknown): Promise<InstallerChange> {
  const parsed = attachSchema.safeParse(input);
  if (!parsed.success) return { status: "error", message: "Check the installer details." };
  const data = parsed.data;
  if (data.source === "upload" && !data.uploadKey) {
    return { status: "error", message: "Upload the file first." };
  }
  try {
    const gate = await authorize();
    if ("status" in gate) return { status: "error", message: gate.message ?? "Not allowed." };
    const common = {
      version: data.version,
      platform: data.platform,
      file_name: data.fileName,
      byte_count: data.byteCount,
      sha256: data.sha256,
      code_signed: data.codeSigned,
      min_os: data.minOs,
    };
    const file = await attachReleaseFile(
      gate.accessToken,
      data.source === "upload"
        ? { ...common, source: "upload", upload_key: data.uploadKey as string }
        : { ...common, source: "bucket" },
    );
    revalidatePath("/admin/releases");
    revalidatePath("/account/download");
    return {
      status: "success",
      message: `${file.file_name} is attached to ${file.version}. Customers can download it now.`,
    };
  } catch (error) {
    return { status: "error", message: installerRefusal(error) };
  }
}

export async function setInstallerWithdrawn(
  _previous: InstallerChange,
  formData: FormData,
): Promise<InstallerChange> {
  const version = String(formData.get("version") ?? "").trim();
  const platform = String(formData.get("platform") ?? "");
  const withdrawn = String(formData.get("withdrawn") ?? "") === "true";
  if (!VERSION.test(version) || !(DESKTOP_PLATFORM_IDS as readonly string[]).includes(platform)) {
    return { status: "error", message: "Choose an installer." };
  }
  try {
    const gate = await authorize();
    if ("status" in gate) return { status: "error", message: gate.message ?? "Not allowed." };
    await withdrawReleaseFile(gate.accessToken, { version, platform, withdrawn });
    revalidatePath("/admin/releases");
    revalidatePath("/account/download");
    return {
      status: "success",
      message: withdrawn
        ? `${version} is no longer offered for this system. The newest one not withdrawn is offered instead.`
        : `${version} is offered again.`,
    };
  } catch (error) {
    return { status: "error", message: installerRefusal(error) };
  }
}
