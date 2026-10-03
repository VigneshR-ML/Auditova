FROM python:3.11-slim AS builder

ENV PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1
WORKDIR /build

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

COPY pyproject.toml README.md ./
COPY src ./src
RUN python -m pip install .

FROM python:3.11-slim AS runtime

ENV PATH="/opt/venv/bin:$PATH" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000
WORKDIR /app

RUN groupadd --gid 10001 auditova \
    && useradd --uid 10001 --gid auditova --no-create-home --shell /usr/sbin/nologin auditova \
    && chown auditova:auditova /app
COPY --from=builder /opt/venv /opt/venv

USER auditova
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import json,os,sys,urllib.request; worker=os.getenv('SERVICE_ROLE') == 'worker' or b'auditova.worker' in open('/proc/1/cmdline','rb').read(); sys.exit(0 if worker or json.load(urllib.request.urlopen('http://127.0.0.1:'+os.getenv('PORT','8000')+'/health', timeout=3)).get('ok') is True else 1)"
CMD ["sh", "-c", "exec uvicorn auditova.api.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
