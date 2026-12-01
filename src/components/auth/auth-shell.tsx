import Link from "@/components/ui/link";
import { LockKeyhole } from "lucide-react";
import type { ReactNode } from "react";

import { Wordmark } from "@/components/brand/wordmark";

type AuthShellProps = {
  title: string;
  /** One line that says what this page is for. */
  description?: ReactNode;
  /** A line between the heading and the form: the plan chosen on the website, a notice. */
  context?: ReactNode;
  children: ReactNode;
};

const MARKETING_SITE = "https://www.quantifyterminal.com";

/**
 * The credential surface: the wordmark at the top, one column with a heading, a line of
 * purpose and the form, and a foot with the legal links and a quiet word on how the
 * session is protected. No image and no chrome. The brand is said once, by the wordmark:
 * headings, switch lines and the foot never repeat it. It follows the console's theme, so
 * somebody who chose light sees light from the first page.
 */
export function AuthShell({ title, description, context, children }: AuthShellProps) {
  return (
    <main className="auth auth--entry" id="main-content">
      <header className="auth__top">
        <Link className="auth__wordmark" href="/login" aria-label="Quantify Terminal account home">
          <Wordmark size="large" />
        </Link>
      </header>
      <section className="auth__body" aria-labelledby="auth-heading">
        <div className="auth__header">
          <h1 className="auth__title" id="auth-heading">
            {title}
          </h1>
          {description && <p className="auth__desc">{description}</p>}
        </div>
        {context}
        {children}
      </section>
      <footer className="auth__foot">
        <AuthLegal />
        <p className="auth__trust">
          <LockKeyhole aria-hidden="true" size={12} strokeWidth={2} />
          Encrypted connection. Passkeys supported.
        </p>
      </footer>
    </main>
  );
}

/** The single legal line at the foot of every page that sits outside the console shell. */
export function AuthLegal() {
  return (
    <p className="auth__legal">
      <a href={`${MARKETING_SITE}/privacy`} rel="noreferrer">
        Privacy
      </a>
      <a href={`${MARKETING_SITE}/terms`} rel="noreferrer">
        Terms
      </a>
    </p>
  );
}

/** The way to the other door ("Already have an account? Sign in"), quiet, under the form. */
export function AuthSwitch({ children }: { children: ReactNode }) {
  return <p className="auth__switch">{children}</p>;
}
