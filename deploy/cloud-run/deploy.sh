#!/usr/bin/env bash
set -euo pipefail

: "${PROJECT_ID:?Set PROJECT_ID to the Google Cloud project ID.}"
: "${PROJECT_NUMBER:?Set PROJECT_NUMBER to the Google Cloud project number.}"
: "${REGION:?Set REGION, for example us-central1.}"
: "${REPOSITORY:?Set REPOSITORY to the Artifact Registry repository name.}"
: "${IMAGE_TAG:?Set IMAGE_TAG to the release image tag.}"
: "${API_SERVICE_ACCOUNT_EMAIL:?Set API_SERVICE_ACCOUNT_EMAIL.}"
: "${WORKER_SERVICE_ACCOUNT_EMAIL:?Set WORKER_SERVICE_ACCOUNT_EMAIL.}"
: "${SCHEDULER_SERVICE_ACCOUNT_EMAIL:?Set SCHEDULER_SERVICE_ACCOUNT_EMAIL.}"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPOSITORY}/auditova-backend:${IMAGE_TAG}"

gcloud services enable \
  run.googleapis.com \
  cloudscheduler.googleapis.com \
  secretmanager.googleapis.com \
  artifactregistry.googleapis.com \
  --project="${PROJECT_ID}" \
  --quiet

gcloud builds submit \
  --tag="${IMAGE}" \
  "${ROOT}"

gcloud run services replace "${ROOT}/deploy/cloud-run/api-service.yaml" \
  --region="${REGION}" \
  --project="${PROJECT_ID}"
gcloud run jobs replace "${ROOT}/deploy/cloud-run/research-worker-job.yaml" \
  --region="${REGION}" \
  --project="${PROJECT_ID}"
gcloud run jobs replace "${ROOT}/deploy/cloud-run/export-worker-job.yaml" \
  --region="${REGION}" \
  --project="${PROJECT_ID}"

# Scheduler triggers use the Cloud Run Admin API directly. The scheduler
# identity must be able to execute Cloud Run jobs.
gcloud scheduler jobs create http auditova-research-worker-trigger \
  --location="${REGION}" \
  --schedule="*/2 * * * *" \
  --uri="https://run.googleapis.com/v2/projects/${PROJECT_ID}/locations/${REGION}/jobs/auditova-research-worker:run" \
  --http-method=POST \
  --oauth-service-account-email="${SCHEDULER_SERVICE_ACCOUNT_EMAIL}" \
  --project="${PROJECT_ID}"

gcloud scheduler jobs create http auditova-export-worker-trigger \
  --location="${REGION}" \
  --schedule="*/10 * * * *" \
  --uri="https://run.googleapis.com/v2/projects/${PROJECT_ID}/locations/${REGION}/jobs/auditova-export-worker:run" \
  --http-method=POST \
  --oauth-service-account-email="${SCHEDULER_SERVICE_ACCOUNT_EMAIL}" \
  --project="${PROJECT_ID}"
