from __future__ import annotations

import argparse
import asyncio

from .graph import run_pipeline
from .logging_utils import get_logger

log = get_logger(__name__)


def main() -> None:
    ap = argparse.ArgumentParser(description="Auditova: mine Reddit pains -> Top-5")
    ap.add_argument("--niche", required=True, help="e.g. 'AI note-taking for founders'")
    ap.add_argument("--run-id", default="", help="optional run id")
    ap.add_argument("--out", default="report.json", help="output path")
    args = ap.parse_args()
    report = asyncio.run(run_pipeline(args.niche, args.run_id))
    Path_out = args.out
    with open(Path_out, "w") as f:
        f.write(report.model_dump_json(indent=2))
    print(f"Saved Top-5 to {Path_out} (run_id={report.run_id})")
    for t in report.top5:
        print(f"#{t.rank} [{t.final_score}] {t.pain.title}")


if __name__ == "__main__":
    main()
