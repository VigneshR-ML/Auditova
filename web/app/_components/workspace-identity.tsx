type IdentitySource = {
  email?: string | null;
  user_metadata?: Record<string, unknown>;
} | null;

export type WorkspaceIdentity = {
  name: string;
  email: string | null;
  initials: string;
};

export function workspaceIdentityFor(user: IdentitySource): WorkspaceIdentity {
  const fullName = user?.user_metadata?.full_name;
  const email = user?.email ?? null;
  const name =
    typeof fullName === "string" && fullName.trim()
      ? fullName.trim()
      : email?.split("@")[0] ?? "Account";
  const initials =
    name
      .split(/\s+|[._-]/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "PC";

  return { name, email, initials };
}

export function IdentityAvatar({
  identity,
  className = "avatar",
}: {
  identity: WorkspaceIdentity;
  className?: string;
}) {
  return (
    <span className={className} aria-label={`${identity.name} account`}>
      {identity.initials}
    </span>
  );
}
