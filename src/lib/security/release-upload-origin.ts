/**
 * The one storage origin the installer upload on Admin > Releases may send to.
 *
 * The browser PUTs an installer straight to the private bucket through a presigned URL, at the
 * bucket's regional virtual-hosted address, `https://<bucket>.s3.<region>.amazonaws.com`. The
 * console's policy lets scripts connect only to this origin and the bot challenge, so without
 * this the browser refused the PUT and no installer could be uploaded from the page.
 *
 * Read from `QT_RELEASE_UPLOAD_ORIGIN` (production:
 * `https://qt-prod-data-849585236723-ap-south-1.s3.ap-south-1.amazonaws.com`). Only an exact
 * https bucket origin is accepted: no wildcard, no path, no port, no other host. Anything else,
 * or nothing, leaves the page with the ordinary policy, so a mistyped value can never widen it.
 * `next.config.ts` reads this when it builds the headers, so the value must be set where the
 * console is built.
 */
const BUCKET_ORIGIN =
  /^https:\/\/[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]\.s3\.[a-z0-9-]+\.amazonaws\.com$/u;

export const RELEASE_UPLOAD_ORIGIN_VARIABLE = "QT_RELEASE_UPLOAD_ORIGIN";

export function releaseUploadOrigin(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): string | null {
  const value = environment[RELEASE_UPLOAD_ORIGIN_VARIABLE]?.trim() ?? "";
  if (!BUCKET_ORIGIN.test(value)) return null;
  // A bucket name never holds two dots in a row or a dot beside a dash.
  if (/\.\.|\.-|-\./u.test(value)) return null;
  return value;
}
