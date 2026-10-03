from __future__ import annotations

import json
import re
from pathlib import Path

from ..config import settings
from ..logging_utils import get_logger
from ..models import FinalReport

log = get_logger(__name__)


class FileStore:
    """Production-slim persistence: JSONL append + report file. Swap for Postgres without changing callers."""

    def __init__(self, root: str | None = None):
        self.root = Path(root or settings.DATA_DIR)
        self.root.mkdir(parents=True, exist_ok=True)

    @staticmethod
    def _safe_run_id(run_id: str) -> str:
        safe_run_id = re.sub(r"[^a-zA-Z0-9_-]", "", run_id)[:64]
        if not safe_run_id or safe_run_id != run_id:
            raise ValueError("run_id contains unsupported characters")
        return safe_run_id

    @staticmethod
    def _write_json(path: Path, value: dict) -> None:
        temporary = path.with_suffix(path.suffix + ".tmp")
        temporary.write_text(json.dumps(value, indent=2))
        temporary.replace(path)

    def save_report(self, report: FinalReport) -> Path:
        safe_run_id = self._safe_run_id(report.run_id)
        p = self.root / f"report-{safe_run_id}.json"
        payload = report.model_dump(mode="json")
        self._write_json(p, payload)
        self._write_json(self.root / "report-latest.json", payload)
        log.info("report_saved", path=str(p), top5=len(report.top5))
        return p

    def load_report(self, run_id: str) -> dict | None:
        safe_run_id = self._safe_run_id(run_id)
        path = self.root / f"report-{safe_run_id}.json"
        return json.loads(path.read_text()) if path.exists() else None

    def load_latest_report(self) -> dict | None:
        path = self.root / "report-latest.json"
        return json.loads(path.read_text()) if path.exists() else None

    def save_run_status(self, run: dict) -> Path:
        safe_run_id = self._safe_run_id(str(run.get("run_id", "")))
        path = self.root / f"run-{safe_run_id}.json"
        self._write_json(path, {key: value for key, value in run.items() if key != "report"})
        return path

    def load_run_status(self, run_id: str) -> dict | None:
        safe_run_id = self._safe_run_id(run_id)
        path = self.root / f"run-{safe_run_id}.json"
        return json.loads(path.read_text()) if path.exists() else None

    def append_jsonl(self, name: str, rows: list[dict]) -> Path:
        p = self.root / f"{name}.jsonl"
        with p.open("a") as f:
            for r in rows:
                f.write(json.dumps(r) + "\n")
        return p
