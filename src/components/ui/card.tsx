import { ArrowRight } from "lucide-react";
import Link from "@/components/ui/link";
import type { ReactNode } from "react";

type CardProps = {
  /** The panel's tag: a few mono capitals that say what the panel is (PLAN, BILLING). */
  eyebrow?: ReactNode;
  title?: ReactNode;
  titleAs?: "h2" | "h3" | undefined;
  titleId?: string | undefined;
  description?: ReactNode;
  /** A caveat that protects someone, kept short and boxed inside the panel. */
  note?: ReactNode;
  important?: boolean | undefined;
  danger?: boolean | undefined;
  soft?: boolean | undefined;
  actions?: ReactNode;
  className?: string | undefined;
  children?: ReactNode;
};

function cardClass({
  important,
  danger,
  soft,
  className,
}: Pick<CardProps, "important" | "danger" | "soft" | "className">) {
  return [
    "card",
    important ? "card--important" : "",
    danger ? "card--danger" : "",
    soft ? "card--soft" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** The tag drawn in a panel's header from its eyebrow; plain text only, else nothing. */
function tagOf(eyebrow: ReactNode): string | undefined {
  return typeof eyebrow === "string" && eyebrow.trim() ? eyebrow.trim() : undefined;
}

export function Card({
  eyebrow,
  title,
  titleAs: TitleTag = "h3",
  titleId,
  description,
  note,
  important,
  danger,
  soft,
  actions,
  className,
  children,
}: CardProps) {
  return (
    <article
      className={cardClass({ important, danger, soft, className })}
      aria-labelledby={titleId}
    >
      {/* The tag is drawn from an attribute, so it labels the panel without repeating its words
          in the text a reader or a search of the page finds. */}
      {tagOf(eyebrow) && (
        <span className="panel-tag" data-tag={tagOf(eyebrow)} aria-hidden="true" />
      )}
      {title && (
        <TitleTag className="card__title" id={titleId}>
          {title}
        </TitleTag>
      )}
      {description && <p className="card__desc">{description}</p>}
      {note && <p className="panel-note">{note}</p>}
      {children && <div className="card__body">{children}</div>}
      {actions && <div className="card__actions">{actions}</div>}
    </article>
  );
}

type LinkCardProps = {
  href: string;
  /** Kept for callers; not drawn — the console has no dash-labels over titles. */
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
};

/** A whole-card link; the arrow is decorative, the title is the accessible name. */
export function LinkCard({ href, title, description }: LinkCardProps) {
  return (
    <Link className="card card--interactive" href={href}>
      <span className="card__title">{title}</span>
      {description && <span className="card__desc">{description}</span>}
      <ArrowRight className="card__arrow" size={18} aria-hidden="true" />
    </Link>
  );
}

type SectionProps = {
  id: string;
  title: ReactNode;
  /** The panel's tag: a few mono capitals that say what the panel is (PLANS, ADD-ONS). */
  eyebrow?: ReactNode;
  description?: ReactNode;
  /** A caveat that protects someone, kept short and boxed inside the panel. */
  note?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
};

/** A titled region: the `<h2>` and everything it introduces share one `<section>`. */
/**
 * A titled panel, HQ's: a header row with its tag, a title clearly bigger than the body, one
 * short line of purpose and its action at the right; then its content in the panel.
 */
export function Section({
  id,
  title,
  eyebrow,
  description,
  note,
  actions,
  className,
  children,
}: SectionProps) {
  const headingId = `${id}-heading`;
  const tag = tagOf(eyebrow);
  return (
    <section
      id={id}
      className={["section", className ?? ""].filter(Boolean).join(" ")}
      aria-labelledby={headingId}
    >
      <div className="section__header">
        <div>
          {tag && <span className="panel-tag" data-tag={tag} aria-hidden="true" />}
          <h2 id={headingId}>{title}</h2>
          {description && <p className="section__desc">{description}</p>}
        </div>
        {actions && <div className="section__actions">{actions}</div>}
      </div>
      <div className="section__body">
        {note && <p className="panel-note">{note}</p>}
        {children}
      </div>
    </section>
  );
}
