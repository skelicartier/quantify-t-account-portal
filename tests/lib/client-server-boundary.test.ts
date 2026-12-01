/**
 * A client component never imports, by value, a module marked `import "server-only"`, directly
 * or through another module.
 *
 * What went wrong: the release page's installer list (a client component) took the platform
 * list from the Account API client, which is server-only. The unit tests mock `server-only`
 * away, so they passed, while `next dev` refused to compile the page and every other page with
 * it, and `next build` would have failed the deploy. A type import is erased and is fine.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/u.test(name) ? [path] : [];
  });
}

/** The module paths a file imports by value: not `import type`, not only `type` names. */
function valueImports(source: string): string[] {
  const out: string[] = [];
  const statements = source.matchAll(
    /^\s*(?:import|export)\s+(type\s+)?([^;]*?)\s+from\s+["']([^"']+)["']|^\s*import\s+["']([^"']+)["']/gmu,
  );
  for (const match of statements) {
    if (match[4]) {
      out.push(match[4]);
      continue;
    }
    if (match[1]) continue;
    const clause = match[2] ?? "";
    const braces = clause.match(/\{([^}]*)\}/u);
    const outside = clause
      .replace(/\{[^}]*\}/u, "")
      .replace(/,/gu, "")
      .trim();
    const named = braces
      ? (braces[1] ?? "")
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean)
      : [];
    if (outside || named.some((name) => !name.startsWith("type "))) out.push(match[3] ?? "");
  }
  return out;
}

function resolveModule(from: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith("@/")) base = join(SRC, specifier.slice(2));
  else if (specifier.startsWith(".")) base = resolve(dirname(from), specifier);
  else return null;
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

const isClient = (source: string) => /^\s*["']use client["'];?/u.test(source);
const isServerOnly = (source: string) => /^\s*import\s+["']server-only["'];?\s*$/mu.test(source);

/** The chain from `start` to a server-only module through value imports, or null. */
function serverOnlyChain(start: string): string[] | null {
  const seen = new Set<string>([start]);
  const queue: string[][] = [[start]];
  while (queue.length > 0) {
    const chain = queue.shift() as string[];
    const file = chain[chain.length - 1] as string;
    const source = readFileSync(file, "utf8");
    if (chain.length > 1 && isServerOnly(source)) return chain;
    // A server action module is a reference on the client, not its code.
    if (chain.length > 1 && /^\s*["']use server["'];?/u.test(source)) continue;
    for (const specifier of valueImports(source)) {
      const target = resolveModule(file, specifier);
      if (!target || seen.has(target)) continue;
      seen.add(target);
      queue.push([...chain, target]);
    }
  }
  return null;
}

describe("the client and server boundary", () => {
  it("reads value and type imports apart", () => {
    expect(valueImports('import type { A } from "@/x";')).toEqual([]);
    expect(valueImports('import { type A, type B } from "@/x";')).toEqual([]);
    expect(valueImports('import { type A, B } from "@/x";')).toEqual(["@/x"]);
    expect(valueImports('import X, { type A } from "@/x";')).toEqual(["@/x"]);
    expect(valueImports('import "@/x";')).toEqual(["@/x"]);
    expect(valueImports('import {\n  A,\n  type B,\n} from "@/x";')).toEqual(["@/x"]);
  });

  it("never brings a server-only module into a client component", () => {
    const offenders = sourceFiles(SRC)
      .filter((file) => isClient(readFileSync(file, "utf8")))
      .map((file) => serverOnlyChain(file))
      .filter((chain): chain is string[] => chain !== null)
      .map((chain) => chain.map((file) => relative(ROOT, file)).join(" -> "));
    expect(offenders).toEqual([]);
  });
});
