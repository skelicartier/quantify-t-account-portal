export type ShellSection = "account" | "admin";

export type ShellIdentity = {
  email: string | null;
  displayName: string;
  initials: string;
  role: string | null;
  plan?: string | null;
  environment?: string | null;
  canEnterAdmin: boolean;
  /** What `me` says this account may do; decides which administration links are shown. */
  capabilities?: readonly string[] | undefined;
  /** The demo's personas, offered in the identity menu; development only. */
  devPersonas?: ReadonlyArray<{ email: string; label: string }> | undefined;
};
