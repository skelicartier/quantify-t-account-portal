/**
 * Admin > Releases uploads an installer from the browser straight to the private bucket. The
 * console's policy let scripts connect only to this origin and the bot challenge, so the PUT
 * was refused and nothing could be uploaded. That one page now also names the bucket's exact
 * origin, read from the environment; every other page keeps the ordinary policy.
 */
import nextConfig from "../../next.config";
import { releaseUploadOrigin } from "@/lib/security/release-upload-origin";

const BUCKET = "https://qt-prod-data-849585236723-ap-south-1.s3.ap-south-1.amazonaws.com";
const VARIABLE = "QT_RELEASE_UPLOAD_ORIGIN";

async function policies() {
  const rules = (await nextConfig.headers?.()) ?? [];
  const csp = (source: string) =>
    rules
      .filter((rule) => rule.source === source)
      .flatMap((rule) => rule.headers)
      .filter(({ key }) => key === "Content-Security-Policy")
      .map(({ value }) => value);
  return { rules, csp };
}

function connectSources(policy: string): string[] {
  const directive = policy
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("connect-src "));
  return directive ? directive.split(/\s+/u).slice(1) : [];
}

const saved = process.env[VARIABLE];
afterEach(() => {
  if (saved === undefined) delete process.env[VARIABLE];
  else process.env[VARIABLE] = saved;
});

describe("the release page's policy", () => {
  it("names the bucket's exact origin on /admin/releases alone, after the rule for every page", async () => {
    process.env[VARIABLE] = BUCKET;
    const { rules, csp } = await policies();

    const [releases] = csp("/admin/releases");
    expect(releases).toBeDefined();
    expect(connectSources(releases!)).toEqual([
      "'self'",
      "https://challenges.cloudflare.com",
      BUCKET,
    ]);
    expect(releases).not.toContain("*");

    // Of two rules setting one header the later wins, so this one must come after the
    // catch-all.
    const all = rules.findIndex((rule) => rule.source === "/:path*");
    const page = rules.findIndex((rule) => rule.source === "/admin/releases");
    expect(page).toBeGreaterThan(all);

    for (const source of ["/:path*", "/account/subscription", "/account/welcome"]) {
      for (const policy of csp(source)) expect(policy).not.toContain("amazonaws");
    }
  });

  it("leaves the page with the ordinary policy when the origin is not set", async () => {
    delete process.env[VARIABLE];
    const { csp } = await policies();

    const [ordinary] = csp("/:path*");
    for (const policy of csp("/admin/releases")) {
      expect(policy).toBe(ordinary);
    }
    expect(JSON.stringify(csp("/admin/releases"))).not.toContain("amazonaws");
  });
});

describe("releaseUploadOrigin", () => {
  it("accepts the bucket's exact regional origin", () => {
    expect(releaseUploadOrigin({ [VARIABLE]: ` ${BUCKET} ` })).toBe(BUCKET);
  });

  it.each([
    [undefined],
    [""],
    ["https://*.s3.ap-south-1.amazonaws.com"],
    ["https://*.amazonaws.com"],
    ["http://qt-prod-data.s3.ap-south-1.amazonaws.com"],
    [`${BUCKET}/`],
    [`${BUCKET}/releases`],
    [`${BUCKET}:443`],
    ["https://qt-prod-data.s3.ap-south-1.amazonaws.com.evil.example"],
    ["https://evil.example"],
    ["https://user@qt-prod-data.s3.ap-south-1.amazonaws.com"],
    [`${BUCKET} https://evil.example`],
    [`${BUCKET}; script-src *`],
  ])("refuses %j and leaves the policy as it is", (value) => {
    expect(releaseUploadOrigin({ [VARIABLE]: value })).toBeNull();
  });
});
