// Pure helpers live outside Next.js route modules, which only allow route exports.
export function allowed(path: string[], method: string) {
  if (path.length === 1 && path[0] === "waitlist" && method === "POST") return true;
  if (path.length === 1 && path[0] === "showcase" && method === "GET") return true;
  if (path.length === 2 && path[0] === "validation" && method === "GET") return true;
  if (path.length === 2 && path[0] === "showcase" && method === "GET") return true;
  return path.length === 3 && path[0] === "validation" && path[2] === "responses" && method === "POST";
}

export function safeNext(value: string | null, origin: string) {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return "/";
  }
  try {
    if (decodeURIComponent(value).includes("\\")) return "/";
    const base = new URL(origin);
    const resolved = new URL(value, base);
    return resolved.origin === base.origin
      ? `${resolved.pathname}${resolved.search}${resolved.hash}`
      : "/";
  } catch {
    return "/";
  }
}
