from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEPLOY = ROOT / "deploy" / "cloud-run"


def test_cloud_run_templates_keep_required_topology() -> None:
    api = (DEPLOY / "api-service.yaml").read_text()
    research = (DEPLOY / "research-worker-job.yaml").read_text()
    export = (DEPLOY / "export-worker-job.yaml").read_text()

    assert "kind: Service" in api
    assert "auditova-api" in api
    assert 'autoscaling.knative.dev/minScale: "0"' in api
    assert "kind: Job" in research
    assert "auditova-research-worker" in research
    assert "auditova-research-worker" in research
    assert "WORKER_MAX_RUNTIME_SECONDS" in research
    assert "timeoutSeconds: 3300" in research
    assert "kind: Job" in export
    assert "auditova-export-worker" in export
    assert "timeoutSeconds: 600" in export
    for template in (api, research, export):
        assert "railway" not in template.lower()
        assert "SUPABASE_SERVICE_ROLE_KEY" in template
        assert "valueFrom:" in template
        assert "secretKeyRef:" in template


def test_cloud_run_deploy_script_schedules_bounded_jobs() -> None:
    script = (DEPLOY / "deploy.sh").read_text()

    assert "*/2 * * * *" in script
    assert "*/10 * * * *" in script
    assert "jobs/auditova-research-worker:run" in script
    assert "jobs/auditova-export-worker:run" in script
    assert "gcloud run services replace" in script
    assert "gcloud run jobs replace" in script
