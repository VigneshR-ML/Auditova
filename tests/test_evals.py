from __future__ import annotations

from pathlib import Path

import pytest

from auditova.evals import evaluate_golden_set, load_golden_set


@pytest.mark.asyncio
async def test_local_golden_fixture_loads_and_evaluates() -> None:
    fixture = Path(__file__).parent / "fixtures" / "courtroom_v2" / "local-golden.json"
    golden_set = load_golden_set(fixture)

    async def runner(_case_input):
        return {"confidence": {"confidence": 0.7}, "citation_audit": {"coverage_bps": 10_000}}

    result = await evaluate_golden_set(golden_set, runner, evaluator_version="fixture")

    assert golden_set.metadata["provenance"] == "local-test-fixture"
    assert result.metrics() == {"caseCount": 1, "passCount": 1, "passRate": 1.0}


def test_public_benchmark_claim_is_rejected(tmp_path: Path) -> None:
    path = tmp_path / "not-a-benchmark.json"
    path.write_text(
        '{"metadata":{"public_benchmark":true},"cases":[{"id":"x","input":{},"expected":{"verdict":"x"}}]}'
    )

    with pytest.raises(ValueError, match="public benchmark"):
        load_golden_set(path)
