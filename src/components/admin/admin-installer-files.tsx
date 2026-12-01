"use client";

import { useRouter } from "next/navigation";
import { useActionState, useId, useState } from "react";

import { Button, ButtonLink } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Checkbox, Field, Input, Select } from "@/components/ui/field";
import { StatusPill } from "@/components/ui/status-pill";
import { Timestamp } from "@/components/ui/timestamp";
import type { InstallerChange, InstallerUploadStart } from "@/app/admin/releases/actions";
import type { AccountApiAdminReleaseFiles, ReleaseFile } from "@/lib/admin/account-api";
import {
  MIN_OS_DEFAULTS,
  PLATFORM_EXTENSION,
  PLATFORM_LABEL,
  formatInstallerSize,
} from "@/lib/downloads/desktop";
import { DESKTOP_PLATFORM_IDS, type DesktopPlatformId } from "@/lib/downloads/platforms";

type AttachInput = {
  version: string;
  platform: DesktopPlatformId;
  fileName: string;
  byteCount: number;
  sha256: string;
  codeSigned: boolean;
  minOs: string;
  source: "upload" | "bucket";
  uploadKey?: string;
};

export type PutFile = (
  url: string,
  headers: Record<string, string>,
  file: Blob,
  onProgress: (fraction: number) => void,
) => Promise<number>;

export type AdminInstallerFilesActions = {
  startUpload: (input: unknown) => Promise<InstallerUploadStart>;
  attach: (input: AttachInput) => Promise<InstallerChange>;
  setWithdrawn: (state: InstallerChange, data: FormData) => Promise<InstallerChange>;
};

type Props = {
  files: AccountApiAdminReleaseFiles | null;
  canPublish: boolean;
  /** Whether installers have a public address for the publish form's URL fields. */
  publicBase: string | null;
  startUpload: (input: unknown) => Promise<InstallerUploadStart>;
  attach: (input: AttachInput) => Promise<InstallerChange>;
  setWithdrawn: (state: InstallerChange, data: FormData) => Promise<InstallerChange>;
  /** Replaced in tests: the browser's own SHA-256 and PUT. */
  digest?: (file: Blob) => Promise<string>;
  putFile?: PutFile;
};

const COLUMNS = [
  { key: "version", label: "Version" },
  { key: "system", label: "System" },
  { key: "file", label: "File" },
  { key: "size", label: "Size", align: "end" as const },
  { key: "sha", label: "SHA-256" },
  { key: "signed", label: "Signed" },
  { key: "os", label: "Oldest system" },
  { key: "attached", label: "Attached" },
  { key: "state", label: "State" },
  { key: "actions", label: "" },
] as const;

/** The SHA-256 of a file, as the browser computes it, in hex. */
async function browserDigest(file: Blob): Promise<string> {
  const buffer = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A PUT straight to the bucket, with progress. The console's server is never in the path. */
const browserPut: PutFile = (url, headers, file, onProgress) =>
  new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    request.onload = () => resolve(request.status);
    request.onerror = () => reject(new Error("upload failed"));
    request.send(file);
  });

function stateOf(file: ReleaseFile, current: Record<string, string>) {
  if (file.withdrawn) return <StatusPill value="withdrawn" tone="neutral" label="Withdrawn" />;
  if (current[file.platform] === file.version) {
    return <StatusPill value="current" tone="live" label="Offered" />;
  }
  return <StatusPill value="older" tone="neutral" label="Older" />;
}

const INITIAL_CHANGE: InstallerChange = { status: "success", message: "" };

function WithdrawForm({
  file,
  setWithdrawn,
}: {
  file: ReleaseFile;
  setWithdrawn: Props["setWithdrawn"];
}) {
  const [state, formAction] = useActionState(setWithdrawn, INITIAL_CHANGE);
  return (
    <form action={formAction}>
      <input type="hidden" name="version" value={file.version} />
      <input type="hidden" name="platform" value={file.platform} />
      <input type="hidden" name="withdrawn" value={String(!file.withdrawn)} />
      <Button type="submit" size="small" variant={file.withdrawn ? "default" : "ghost"}>
        {file.withdrawn ? "Offer again" : "Withdraw"}
      </Button>
      {state.status === "error" && state.message && (
        <span className="quiet" role="alert">
          {state.message}
        </span>
      )}
    </form>
  );
}

type Phase =
  | { kind: "idle" }
  | { kind: "hashing" }
  | { kind: "uploading"; percent: number }
  | { kind: "checking" }
  | { kind: "done"; message: string }
  | { kind: "error"; message: string };

function UploadForm({
  startUpload,
  attach,
  digest,
  putFile,
}: Pick<Props, "startUpload" | "attach"> & {
  digest: (file: Blob) => Promise<string>;
  putFile: PutFile;
}) {
  const id = useId();
  const router = useRouter();
  const [platform, setPlatform] = useState<DesktopPlatformId>("windows");
  const [minOs, setMinOs] = useState(MIN_OS_DEFAULTS.windows);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const busy = phase.kind === "hashing" || phase.kind === "uploading" || phase.kind === "checking";

  async function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    // Read from the input itself: the chosen File, with its name, whatever FormData makes of it.
    const input = form.elements.namedItem("file");
    const file = input instanceof HTMLInputElement ? (input.files?.[0] ?? null) : null;
    const version = String(data.get("version") ?? "").trim();
    if (!file || file.size === 0) {
      setPhase({ kind: "error", message: "Choose the installer file." });
      return;
    }
    const fileName = file.name;
    if (!fileName.endsWith(PLATFORM_EXTENSION[platform])) {
      setPhase({
        kind: "error",
        message: `A ${PLATFORM_LABEL[platform]} installer is a ${PLATFORM_EXTENSION[platform]} file.`,
      });
      return;
    }
    setPhase({ kind: "hashing" });
    let sha256: string;
    try {
      sha256 = await digest(file);
    } catch {
      setPhase({ kind: "error", message: "This browser could not read the file." });
      return;
    }
    const stated = { version, platform, fileName, byteCount: file.size, sha256 };
    const started = await startUpload(stated);
    if (started.status !== "ready") {
      setPhase({ kind: "error", message: started.message });
      return;
    }
    setPhase({ kind: "uploading", percent: 0 });
    let status: number;
    try {
      status = await putFile(started.url, started.headers, file, (fraction) =>
        setPhase({ kind: "uploading", percent: Math.round(fraction * 100) }),
      );
    } catch {
      setPhase({
        kind: "error",
        message: "The upload did not reach the bucket. Nothing was attached.",
      });
      return;
    }
    if (status < 200 || status >= 300) {
      setPhase({
        kind: "error",
        message:
          "The bucket refused the upload (the file changed while it was read, or the link expired). Nothing was attached.",
      });
      return;
    }
    setPhase({ kind: "checking" });
    const result = await attach({
      ...stated,
      codeSigned: data.get("code_signed") === "on",
      minOs: String(data.get("min_os") ?? "").trim(),
      source: "upload",
      uploadKey: started.uploadKey,
    });
    if (result.status === "success") {
      setPhase({ kind: "done", message: result.message });
      form.reset();
      router.refresh();
    } else {
      setPhase({ kind: "error", message: result.message });
    }
  }

  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(event.currentTarget);
      }}
    >
      <div className="form-grid">
        <Field id={`${id}-version`} label="Version" hint="Digits and dots, e.g. 1.4.0.">
          <Input
            id={`${id}-version`}
            name="version"
            required
            inputMode="decimal"
            autoComplete="off"
          />
        </Field>
        <Field id={`${id}-platform`} label="System">
          <Select
            id={`${id}-platform`}
            name="platform"
            value={platform}
            onChange={(event) => {
              const next = event.currentTarget.value as DesktopPlatformId;
              setPlatform(next);
              setMinOs(MIN_OS_DEFAULTS[next]);
            }}
          >
            {DESKTOP_PLATFORM_IDS.map((item) => (
              <option key={item} value={item}>
                {PLATFORM_LABEL[item]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          id={`${id}-file`}
          label="Installer"
          hint={`The ${PLATFORM_EXTENSION[platform]} file the build made.`}
        >
          <Input
            id={`${id}-file`}
            name="file"
            type="file"
            required
            accept={PLATFORM_EXTENSION[platform]}
          />
        </Field>
        <Field
          id={`${id}-min-os`}
          label="Oldest system it runs on"
          hint="Shown to customers on the tile. Check it against the build."
        >
          <Input
            id={`${id}-min-os`}
            name="min_os"
            required
            maxLength={80}
            value={minOs}
            onChange={(event) => setMinOs(event.currentTarget.value)}
          />
        </Field>
        <div className="form-grid__span">
          <Checkbox
            id={`${id}-signed`}
            name="code_signed"
            label="Code-signed"
            description="Tick only when this file is signed with the company's certificate. Customers are told how to open an unsigned one."
          />
        </div>
      </div>
      <div className="form-actions">
        <Button type="submit" variant="primary" busy={busy} disabled={busy}>
          Upload and attach
        </Button>
      </div>
      {phase.kind === "hashing" && (
        <p className="quiet" role="status">
          Reading the file and computing its SHA-256.
        </p>
      )}
      {phase.kind === "uploading" && (
        <p className="quiet" role="status">
          Uploading to the bucket: {phase.percent}%.
        </p>
      )}
      {phase.kind === "checking" && (
        <p className="quiet" role="status">
          Checking S3&apos;s SHA-256 against this file and attaching it.
        </p>
      )}
      {(phase.kind === "done" || phase.kind === "error") && (
        <Callout
          tone={phase.kind === "error" ? "danger" : "success"}
          role={phase.kind === "error" ? "alert" : "status"}
          compact
        >
          {phase.message}
        </Callout>
      )}
    </form>
  );
}

function RegisterForm({ attach }: Pick<Props, "attach">) {
  const id = useId();
  const router = useRouter();
  const [platform, setPlatform] = useState<DesktopPlatformId>("windows");
  const [result, setResult] = useState<InstallerChange | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    setBusy(true);
    const answer = await attach({
      version: String(data.get("version") ?? "").trim(),
      platform,
      fileName: String(data.get("file_name") ?? "").trim(),
      byteCount: Number(String(data.get("byte_count") ?? "").trim()),
      sha256: String(data.get("sha256") ?? "")
        .trim()
        .toLowerCase(),
      codeSigned: data.get("code_signed") === "on",
      minOs: String(data.get("min_os") ?? "").trim(),
      source: "bucket",
    });
    setBusy(false);
    setResult(answer);
    if (answer.status === "success") router.refresh();
  }

  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(event.currentTarget);
      }}
    >
      <p className="quiet">
        For a file the build already wrote to{" "}
        <code>releases/&lt;version&gt;/&lt;system&gt;/&lt;file&gt;</code> in one PUT with{" "}
        <code>--checksum-algorithm SHA256</code>. The release service checks S3&apos;s SHA-256 of it
        against the one given here.
      </p>
      <div className="form-grid">
        <Field id={`${id}-version`} label="Version">
          <Input
            id={`${id}-version`}
            name="version"
            required
            inputMode="decimal"
            autoComplete="off"
          />
        </Field>
        <Field id={`${id}-platform`} label="System">
          <Select
            id={`${id}-platform`}
            name="platform"
            value={platform}
            onChange={(event) => setPlatform(event.currentTarget.value as DesktopPlatformId)}
          >
            {DESKTOP_PLATFORM_IDS.map((item) => (
              <option key={item} value={item}>
                {PLATFORM_LABEL[item]}
              </option>
            ))}
          </Select>
        </Field>
        <Field id={`${id}-file-name`} label="File name">
          <Input
            id={`${id}-file-name`}
            name="file_name"
            required
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
        <Field id={`${id}-size`} label="Size in bytes">
          <Input
            id={`${id}-size`}
            name="byte_count"
            required
            inputMode="numeric"
            autoComplete="off"
          />
        </Field>
        <Field id={`${id}-sha`} label="SHA-256" className="form-grid__span">
          <Input
            id={`${id}-sha`}
            name="sha256"
            required
            className="mono"
            autoComplete="off"
            spellCheck={false}
            placeholder="64 hex characters"
          />
        </Field>
        <Field id={`${id}-min-os`} label="Oldest system it runs on">
          <Input
            id={`${id}-min-os`}
            name="min_os"
            required
            maxLength={80}
            key={platform}
            defaultValue={MIN_OS_DEFAULTS[platform]}
          />
        </Field>
        <div className="form-grid__span">
          <Checkbox id={`${id}-signed`} name="code_signed" label="Code-signed" />
        </div>
      </div>
      <div className="form-actions">
        <Button type="submit" busy={busy} disabled={busy}>
          Attach file from the bucket
        </Button>
      </div>
      {result && result.message && (
        <Callout
          tone={result.status === "error" ? "danger" : "success"}
          role={result.status === "error" ? "alert" : "status"}
          compact
        >
          {result.message}
        </Callout>
      )}
    </form>
  );
}

export function AdminInstallerFiles({
  files,
  canPublish,
  publicBase,
  startUpload,
  attach,
  setWithdrawn,
  digest = browserDigest,
  putFile = browserPut,
}: Props) {
  const versions = files
    ? [...new Set(files.files.filter((file) => !file.withdrawn).map((file) => file.version))]
    : [];
  return (
    <Card
      eyebrow="Downloads"
      title="Installer files"
      titleId="admin-installer-files-heading"
      description="What customers download from the console's Download page. A version holds one file per system; each system offers its newest file that is not withdrawn."
    >
      {!files ? (
        <Callout tone="attention" role="status" compact>
          The installer list could not be read from the account service. The releases above are
          unaffected.
        </Callout>
      ) : (
        <DataTable
          caption="Installer files"
          columns={COLUMNS}
          isEmpty={files.files.length === 0}
          empty={
            <EmptyState
              compact
              title="No installer has been attached yet"
              description="Customers see that no installer is published for their system until one is."
            />
          }
          minWidth={980}
        >
          {files.files.map((file) => (
            <tr key={`${file.version}-${file.platform}`}>
              <td className="num">{file.version}</td>
              <td>{PLATFORM_LABEL[file.platform]}</td>
              <td className="mono">{file.file_name}</td>
              <td className="data-table__num">{formatInstallerSize(file.byte_count)}</td>
              <td className="mono" title={file.sha256}>
                {file.sha256.slice(0, 12)}…
              </td>
              <td>{file.code_signed ? "Yes" : "No"}</td>
              <td>{file.min_os}</td>
              <td>
                <Timestamp value={file.attached_at} mode="absolute" />
              </td>
              <td>{stateOf(file, files.current)}</td>
              <td>{canPublish && <WithdrawForm file={file} setWithdrawn={setWithdrawn} />}</td>
            </tr>
          ))}
        </DataTable>
      )}
      {canPublish && versions.length > 0 && (
        <div className="form-actions">
          {versions.slice(0, 4).map((version) => (
            <ButtonLink
              key={version}
              size="small"
              href={`/admin/releases?installers=${encodeURIComponent(version)}#admin-release-publish-heading`}
            >
              Fill the publish form with {version}
            </ButtonLink>
          ))}
        </div>
      )}
      {canPublish && versions.length > 0 && !publicBase && (
        <p className="quiet">
          The publish form takes the checksums from these files. Their download addresses for
          installed desktops are filled once <code>QT_RELEASE_FILES_PUBLIC_URL</code> names the
          updates address that serves <code>/releases/</code>.
        </p>
      )}
      {canPublish && files && (
        <>
          <UploadForm startUpload={startUpload} attach={attach} digest={digest} putFile={putFile} />
          <details>
            <summary>Attach a file the build already put in the bucket</summary>
            <RegisterForm attach={attach} />
          </details>
        </>
      )}
    </Card>
  );
}
