"use client";

import { Check, Copy, Download } from "lucide-react";
import { useActionState, useEffect, useState } from "react";

import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Card, Section } from "@/components/ui/card";
import { KeyValue, KeyValueRow } from "@/components/ui/key-value";
import { Timestamp } from "@/components/ui/timestamp";
import type { DownloadLinkState } from "@/app/account/download/actions";
import type { DownloadsView } from "@/lib/dal/downloads";
import {
  FAMILY_LABEL,
  UNSIGNED_STEPS,
  checksumCommand,
  downloadTiles,
  formatInstallerSize,
  installSteps,
  unsignedFamilies,
  type DownloadTile,
  type SystemFamily,
} from "@/lib/downloads/desktop";
import type { DesktopDownload } from "@/lib/admin/account-api";

type LinkAction = (state: DownloadLinkState, data: FormData) => Promise<DownloadLinkState>;

type Props = {
  view: Exclude<DownloadsView, { status: "access" }>;
  detected: SystemFamily | null;
  requestLink: LinkAction;
  /** Replaced in tests; the page sends the browser to the link. */
  navigate?: (url: string) => void;
};

const INITIAL: DownloadLinkState = { status: "idle" };

function goTo(url: string) {
  window.location.assign(url);
}

function CopyChecksum({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      size="small"
      variant="ghost"
      aria-label={copied ? "SHA-256 copied" : "Copy SHA-256"}
      onClick={() => {
        void navigator.clipboard
          ?.writeText(value)
          .then(() => setCopied(true))
          .catch(() => setCopied(false));
      }}
    >
      {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      {copied ? "Copied" : "Copy"}
    </Button>
  );
}

function DownloadButton({
  download,
  locked,
  requestLink,
  navigate,
}: {
  download: DesktopDownload;
  locked: boolean;
  requestLink: LinkAction;
  navigate: (url: string) => void;
}) {
  const [state, formAction] = useActionState(requestLink, INITIAL);
  useEffect(() => {
    if (state.status === "ready") navigate(state.url);
  }, [state, navigate]);
  return (
    <form action={formAction} className="form">
      <input type="hidden" name="platform" value={download.platform} />
      <Button type="submit" variant="primary" disabled={locked}>
        <Download size={16} aria-hidden="true" />
        Download
      </Button>
      {state.status === "error" && (
        <Callout tone="danger" role="alert" compact>
          {state.message}
        </Callout>
      )}
      {state.status === "ready" && (
        <p className="quiet" role="status">
          Downloading {state.fileName}.
        </p>
      )}
    </form>
  );
}

function Tile({
  tile,
  locked,
  requestLink,
  navigate,
}: {
  tile: DownloadTile;
  locked: boolean;
  requestLink: LinkAction;
  navigate: (url: string) => void;
}) {
  const { download, family } = tile;
  const titleId = `download-${tile.key}`;
  const title = (
    <>
      {download?.label ?? FAMILY_LABEL[family]}
      {tile.detected && <Badge>Your system</Badge>}
    </>
  );
  if (!download) {
    return (
      <Card
        titleId={titleId}
        title={title}
        description={`No ${FAMILY_LABEL[family]} installer has been published yet.`}
      />
    );
  }
  return (
    <Card
      titleId={titleId}
      title={title}
      important={tile.detected}
      description={download.min_os ? `Runs on ${download.min_os}.` : undefined}
      actions={
        <DownloadButton
          download={download}
          locked={locked}
          requestLink={requestLink}
          navigate={navigate}
        />
      }
    >
      <KeyValue>
        <KeyValueRow label="Version">{download.version}</KeyValueRow>
        {download.released_at && (
          <KeyValueRow label="Released">
            <Timestamp value={download.released_at} mode="absolute" />
          </KeyValueRow>
        )}
        <KeyValueRow label="Size">{formatInstallerSize(download.byte_count)}</KeyValueRow>
        <KeyValueRow label="File" mono>
          {download.file_name}
        </KeyValueRow>
        <KeyValueRow label="Code-signed">{download.code_signed ? "Yes" : "Not yet"}</KeyValueRow>
        <KeyValueRow label="SHA-256" mono>
          {download.sha256} {download.sha256 && <CopyChecksum value={download.sha256} />}
        </KeyValueRow>
      </KeyValue>
      <p className="quiet">{download.install_note}</p>
    </Card>
  );
}

function Steps({ tiles }: { tiles: DownloadTile[] }) {
  const shown = tiles.filter((tile) => tile.download);
  if (shown.length === 0) return null;
  return (
    <Section id="download-install" title="Installing">
      <div className="card-grid">
        {shown.map((tile) => {
          const download = tile.download as DesktopDownload;
          const unsigned = tile.family !== "linux" && download.code_signed !== true;
          return (
            <Card
              key={tile.key}
              title={`Install on ${download.label}`}
              titleId={`install-${tile.key}`}
            >
              <ol className="list-rows">
                {installSteps(tile.family, download).map((step, index) => (
                  <li key={step} className="list-row">
                    <span className="list-row__main">
                      <span className="list-row__title">Step {index + 1}</span>
                      <span className="list-row__desc">{step}</span>
                    </span>
                  </li>
                ))}
              </ol>
              {unsigned && (
                <p className="quiet">{UNSIGNED_STEPS[tile.family as "windows" | "mac"]}</p>
              )}
              {download.file_name && (
                <p className="quiet">
                  To check the download, compare the SHA-256 above with what{" "}
                  <code>{checksumCommand(tile.family, download.file_name)}</code> prints.
                </p>
              )}
            </Card>
          );
        })}
      </div>
    </Section>
  );
}

export function AccountDownload({ view, detected, requestLink, navigate = goTo }: Props) {
  const header = (
    <PageHeader
      title="Download"
      titleId="download-heading"
      description="The Quantify Terminal desktop app for Windows, macOS and Linux. Sign in to it with this account."
    />
  );
  if (view.status !== "ready") {
    return (
      <>
        {header}
        <div className="page-content">
          <Callout
            tone={view.status === "unavailable" ? "danger" : "attention"}
            role="status"
            title={
              view.status === "unavailable"
                ? "Downloads could not be loaded"
                : "Downloads are not available yet"
            }
          >
            <p>
              {view.status === "unavailable"
                ? "The download service did not answer. Reload the page in a moment."
                : "The desktop app cannot be downloaded from the console yet. Write to support and we will send it to you."}
            </p>
          </Callout>
        </div>
      </>
    );
  }

  const { downloads } = view;
  const locked = !downloads.allowed;
  const tiles = downloadTiles(downloads.platforms, detected);
  const unsigned = unsignedFamilies(downloads.platforms);
  return (
    <>
      {header}
      <div className="page-content">
        {locked && (
          <Callout tone="attention" role="status" title="Choose a plan to download">
            <p>
              The desktop app comes with a plan or a trial. Choose one, and the download opens here
              straight away.
            </p>
            <p>
              <ButtonLink href="/account/subscription" variant="primary">
                Choose a plan
              </ButtonLink>
            </p>
          </Callout>
        )}
        {!locked && unsigned.length > 0 && (
          <Callout tone="neutral" role="status" title="Not code-signed yet">
            <p>
              Our code-signing certificates are on their way, so{" "}
              {unsigned.map((family) => FAMILY_LABEL[family]).join(" and ")} may warn the first time
              you open the app. The steps below say how to open it anyway. Every installer is
              checked against its SHA-256 before a link is made.
            </p>
          </Callout>
        )}
        <Section id="download-platforms" title="Desktop app">
          <div className="card-grid">
            {tiles.map((tile) => (
              <Tile
                key={tile.key}
                tile={tile}
                locked={locked}
                requestLink={requestLink}
                navigate={navigate}
              />
            ))}
          </div>
        </Section>
        {!locked && <Steps tiles={tiles} />}
      </div>
    </>
  );
}
