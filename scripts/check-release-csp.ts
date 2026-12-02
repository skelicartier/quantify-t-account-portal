/**
 * Read the Content-Security-Policy a running console actually serves for Admin > Releases,
 * and check it lets the browser reach the bucket the installer upload PUTs to, and that no
 * other page does.
 *
 *   QT_RELEASE_UPLOAD_ORIGIN=https://<bucket>.s3.<region>.amazonaws.com \
 *     npx tsx scripts/check-release-csp.ts [https://console.quantifyterminal.com]
 *
 * The header rules apply whether or not the visitor is signed in (a signed-out request gets
 * the same header on its redirect to sign-in), so this needs no session. With the variable
 * unset it checks the opposite: that no page names a bucket.
 */
import { releaseUploadOrigin } from "../src/lib/security/release-upload-origin";

const BASE = process.argv[2] ?? process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000";

function connectSources(policy: string | null): string[] {
  const directive = (policy ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("connect-src "));
  return directive ? directive.split(/\s+/u).slice(1) : [];
}

async function servedPolicy(path: string): Promise<string | null> {
  const response = await fetch(new URL(path, BASE), { redirect: "manual" });
  return response.headers.get("content-security-policy");
}

async function main(): Promise<number> {
  const expected = releaseUploadOrigin();
  const problems: string[] = [];

  const releases = connectSources(await servedPolicy("/admin/releases"));
  if (releases.length === 0) problems.push("/admin/releases is served with no connect-src");
  if (releases.some((source) => source.includes("*"))) {
    problems.push(`/admin/releases connect-src has a wildcard: ${releases.join(" ")}`);
  }
  if (expected && !releases.includes(expected)) {
    problems.push(`/admin/releases connect-src lacks ${expected}: ${releases.join(" ")}`);
  }
  if (!expected && releases.some((source) => source.includes("amazonaws"))) {
    problems.push(`/admin/releases names a bucket with no origin configured`);
  }

  for (const path of ["/admin/users", "/account", "/login", "/account/subscription"]) {
    const sources = connectSources(await servedPolicy(path));
    if (sources.some((source) => source.includes("amazonaws"))) {
      problems.push(`${path} names the bucket too: ${sources.join(" ")}`);
    }
  }

  for (const problem of problems) console.error(`  ! ${problem}`);
  if (problems.length === 0) {
    console.log(`  ✓ /admin/releases connect-src: ${releases.join(" ")}`);
  }
  return problems.length === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
