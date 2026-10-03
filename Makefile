.PHONY: install install-web format-check lint typecheck test check-web test-web test-e2e \
	build-web check docker-build verify-production run-api run-web run-worker run-cli

install:
	python -m pip install -e ".[dev]"

install-web:
	npm --prefix web ci

format-check:
	ruff format --check src tests

lint:
	ruff check src tests

typecheck:
	mypy src

test:
	pytest -q

check-web:
	npm --prefix web run lint
	npm --prefix web run test

test-web:
	npm --prefix web run test

test-e2e:
	npm --prefix web run test:e2e

build-web:
	npm --prefix web run build

check: format-check lint typecheck test check-web build-web

docker-build:
	docker build --tag auditova-api:local .
	docker build --tag auditova-web:local web

verify-production:
	./scripts/verify-production.sh

run-api:
	uvicorn auditova.api.main:app --reload --port 8000

run-web:
	npm --prefix web run dev

run-worker:
	python -m auditova.worker

run-cli:
	python -m auditova.cli --help
