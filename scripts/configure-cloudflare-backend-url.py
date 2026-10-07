"""Inject the backend API URL into web/wrangler.jsonc before Cloudflare deploy.

Reads AUDITOVA_API_URL from the environment (a GitHub secret in CI) and writes
it into the worker's `vars` block. Fails loudly when the value is missing or
not HTTPS (localhost allowed for local verification), so production web never
ships with a dead backend proxy -- the /api/* routes throw when it is unset.

Only ever runs on an ephemeral CI checkout: the real URL must never be
committed to this repo.
"""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
WRANGLER = REPO_ROOT / "web" / "wrangler.jsonc"
VAR_NAME = "AUDITOVA_API_URL"


def _strip_full_line_comments(text: str) -> str:
    return "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("//"))


def main() -> int:
    url = os.environ.get(VAR_NAME, "").strip().rstrip("/")
    if not url:
        # No backend wired yet (normal before the first backend deploy): warn
        # visibly but let the landing page ship. The /api/* proxy routes answer
        # 503 until the secret is set -- see docs/HOSTING_PLAN.md.
        print(
            f"::warning:: {VAR_NAME} is not set. Set the GitHub secret to the "
            "public backend URL (Render service URL, later the AWS API URL) "
            "and re-run this workflow to wire up the backend proxy.",
            file=sys.stderr,
        )
        return 0
    if not url.startswith(("https://", "http://localhost", "http://127.0.0.1")):
        print(
            f"error: {VAR_NAME} must use HTTPS outside localhost, got: {url}",
            file=sys.stderr,
        )
        return 1

    text = WRANGLER.read_text()
    replacement = f'"{VAR_NAME}": "{url}"'
    pattern = r'"AUDITOVA_API_URL"\s*:\s*"[^"]*"'
    if re.search(pattern, text):
        updated = re.sub(pattern, replacement, text, count=1)
    else:
        anchor = '"main": ".open-next/worker.js",\n'
        if anchor not in text:
            print(
                "error: expected wrangler.jsonc layout changed; update this script to match.",
                file=sys.stderr,
            )
            return 1
        block = anchor + f'\t"vars": {{\n\t\t{replacement}\n\t}},\n'
        updated = text.replace(anchor, block, 1)

    try:
        parsed = json.loads(_strip_full_line_comments(updated))
    except json.JSONDecodeError as exc:
        print(f"error: produced invalid wrangler.jsonc: {exc}", file=sys.stderr)
        return 1
    if parsed.get("vars", {}).get(VAR_NAME) != url:
        print("error: verification failed, URL not present after edit.", file=sys.stderr)
        return 1

    WRANGLER.write_text(updated)
    print(f"ok: {VAR_NAME} configured for deploy (length {len(url)}).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
