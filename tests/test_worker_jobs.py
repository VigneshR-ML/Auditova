from __future__ import annotations

from pathlib import Path

import pytest

from auditova import worker
from auditova.config import settings


async def test_bounded_worker_exits_when_queue_is_empty(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "DATABASE_URL", f"sqlite+aiosqlite:///{tmp_path}/jobs.db")
    stats = await worker.run_bounded("all", max_runtime_seconds=0.2, max_items=5, poll_seconds=0.01)

    assert stats["research"] == 0
    assert stats["exports"] == 0
    assert stats["idle_polls"] >= 1


async def test_bounded_worker_respects_mode_and_item_limit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "DATABASE_URL", f"sqlite+aiosqlite:///{tmp_path}/jobs.db")

    async def fake_research(self) -> bool:
        return True

    async def fake_export(self) -> bool:
        raise AssertionError("export mode must not process research jobs")

    monkeypatch.setattr(worker.ResearchWorker, "process_once", fake_research)
    monkeypatch.setattr(worker.ExportWorker, "process_once", fake_export)
    stats = await worker.run_bounded(
        "research", max_runtime_seconds=5, max_items=3, poll_seconds=0.01
    )

    assert stats == {"research": 3, "exports": 0, "idle_polls": 0}


async def test_bounded_worker_rejects_invalid_configuration() -> None:
    with pytest.raises(ValueError, match="Worker mode"):
        await worker.run_bounded("combined", max_runtime_seconds=1, max_items=1)
    with pytest.raises(ValueError, match="runtime must be positive"):
        await worker.run_bounded("export", max_runtime_seconds=0, max_items=1)
    with pytest.raises(ValueError, match="at least one item"):
        await worker.run_bounded("export", max_runtime_seconds=1, max_items=0)


async def test_bounded_worker_exits_early_after_consecutive_idle_polls(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import time

    monkeypatch.setattr(settings, "DATABASE_URL", f"sqlite+aiosqlite:///{tmp_path}/idle.db")
    started = time.monotonic()
    stats = await worker.run_bounded(
        "all",
        max_runtime_seconds=300,
        max_items=5,
        poll_seconds=0.01,
        idle_exit_polls=3,
    )
    elapsed = time.monotonic() - started
    assert stats["idle_polls"] == 3
    assert stats["research"] == 0 and stats["exports"] == 0
    assert elapsed < 60


async def test_bounded_worker_idle_exit_disabled_by_default(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import time

    monkeypatch.setattr(settings, "DATABASE_URL", f"sqlite+aiosqlite:///{tmp_path}/idle2.db")
    started = time.monotonic()
    stats = await worker.run_bounded("all", max_runtime_seconds=0.2, max_items=5, poll_seconds=0.01)
    elapsed = time.monotonic() - started
    assert stats["idle_polls"] >= 1
    assert elapsed >= 0.2


async def test_bounded_worker_rejects_negative_idle_exit() -> None:
    with pytest.raises(ValueError, match="Idle exit"):
        await worker.run_bounded("all", max_runtime_seconds=1, max_items=1, idle_exit_polls=-1)
