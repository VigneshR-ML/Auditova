from __future__ import annotations

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    ENVIRONMENT: str = "development"
    APP_ORIGINS: str = "http://localhost:3000"
    TRUSTED_HOSTS: str = "localhost,127.0.0.1,testserver"
    API_MAX_BODY_BYTES: int = 65_536
    API_RATE_LIMIT_WINDOW_SECONDS: int = 60
    API_RATE_LIMIT_AUTHENTICATED: int = 120
    API_RATE_LIMIT_PUBLIC: int = 20
    API_CONCURRENT_RUNS_PER_USER: int = 2
    INTERNAL_DISPATCH_SECRET: str = ""
    INTERNAL_DISPATCH_TOLERANCE_SECONDS: int = 300
    SUPABASE_URL: str = ""
    SUPABASE_ANON_KEY: str = ""
    SUPABASE_SERVICE_ROLE_KEY: str = ""
    SUPABASE_STORAGE_BUCKET: str = "auditova-private"
    AUTH_CACHE_SECONDS: int = 60
    FIELD_ENCRYPTION_KEY: str = ""
    ABUSE_HASH_SECRET: str = ""
    WAITLIST_POLICY_VERSION: str = "2026-09-28"
    PADDLE_API_KEY: str = ""
    PADDLE_WEBHOOK_SECRET: str = ""
    PADDLE_ENVIRONMENT: str = "sandbox"
    PADDLE_PRO_PRICE_ID: str = ""
    PADDLE_ULTRA_PRICE_ID: str = ""
    PADDLE_WEBHOOK_TOLERANCE_SECONDS: int = 300
    PADDLE_CHECKOUT_URL: str = ""
    BILLING_ENABLED: bool = False
    CHECKOUT_PENDING_SECONDS: int = 120
    WORKER_POLL_SECONDS: float = 2.0
    # Consecutive empty polls before a bounded run exits early (0 disables).
    # Scheduled Actions sweeps set this so idle checks cost ~1 minute.
    WORKER_IDLE_EXIT_POLLS: int = 0
    WORKER_RELEASE: str = "research-local"
    WORKER_LEASE_SECONDS: int = 300
    WORKER_HEARTBEAT_SECONDS: int = 15
    WORKER_MAX_ATTEMPTS: int = 3
    REPORT_FRESH_DAYS: int = 30
    METHODOLOGY_VERSION: str = "1.5"
    EVIDENCE_CACHE_TTL_DAYS: int = 90
    EVIDENCE_CACHE_MAX_ROWS: int = 5000
    EVIDENCE_CACHE_MAX_BYTES: int = 209_715_200
    WORKER_MODE: str = "all"
    WORKER_MAX_RUNTIME_SECONDS: float = 3000.0
    WORKER_MAX_ITEMS_PER_EXECUTION: int = 25
    EXPORT_SIGNED_URL_SECONDS: int = 86_400
    CAMPAIGN_SHARE_TTL_DAYS: int = 30
    CLUSTER_SIMILARITY_THRESHOLD: float = 0.35
    CLUSTER_MIN_ITEMS: int = 2
    CLUSTER_MAX_PER_RUN: int = 50
    OBSERVABILITY_ENABLED: bool = True
    OBSERVABILITY_MAX_SPANS: int = 500
    SENTRY_DSN: str = ""
    AUDIT_CHAIN_PERSIST: bool = True
    ENABLE_DEMO_RESEARCH: bool = False
    REDDIT_CLIENT_ID: str = ""
    REDDIT_CLIENT_SECRET: str = ""
    REDDIT_USERNAME: str = ""
    REDDIT_PASSWORD: str = ""
    OPENAI_API_KEY: str = ""
    OPENAI_MODEL: str = "gpt-4o-mini"
    JUDGE_MODEL: str = "gpt-4o"
    GATE_MODEL: str = "gpt-4o-mini"
    RELEVANCE_MIN: float = 0.3
    PROXY_SHARED_SECRET: str = ""
    # Primary model provider. "groq" is free (no card) and OpenAI-compatible;
    # "openai" is the paid fallback. The chain in llm.chat_json tries the
    # primary first, then any other configured provider, then mock output.
    LLM_PROVIDER: str = "groq"
    LLM_MAX_ATTEMPTS: int = 3
    GROQ_MAX_ATTEMPTS: int = 3
    LLM_REQUEST_INTERVAL_SECONDS: float = 2.1
    GROQ_API_KEY: str = ""
    GROQ_MODEL: str = "openai/gpt-oss-20b"
    GROQ_JUDGE_MODEL: str = "openai/gpt-oss-120b"
    GROQ_GATE_MODEL: str = "openai/gpt-oss-20b"
    GATE_WORTH_THRESHOLD: float = 0.62
    GATE_EVIDENCE_THRESHOLD: float = 0.45
    TAVILY_API_KEY: str = ""
    GITHUB_ACTIONS_TOKEN: str = ""
    GITHUB_REPOSITORY: str = "VigneshR-ML/Auditova"
    GITHUB_RESEARCH_WORKFLOW: str = "research-worker.yml"
    GITHUB_WORKFLOW_REF: str = "main"
    DATABASE_URL: str = "sqlite+aiosqlite:///./auditova.db"
    DATA_DIR: str = "./data"
    LOG_LEVEL: str = "INFO"
    MAX_TOTAL_POSTS: int = 500
    MAX_DEPTH: int = 3
    TOP_K_COURTROOM: int = 20
    TOP_RESULTS: int = 10
    REDDIT_SOURCE: str = "auto"
    REDDIT_TIME_FILTER: str = "year"
    REDDIT_REQUEST_DELAY_SECONDS: float = 2.5
    REDDIT_CACHE_DIR: str = "/tmp/auditova/reddit-cache"
    REDDIT_CACHE_TTL_SECONDS: int = 21600
    REDDIT_CACHE_MAX_ENTRIES: int = 256
    REDDIT_CACHE_MAX_BYTES: int = 33_554_432
    REDDIT_USER_AGENT: str = "Auditova/1.0 (public market research; contact: local-user)"
    SCHOLARLY_USER_AGENT: str = "Auditova/1.0 (evidence research; contact: support@auditova.app)"
    SCHOLARLY_CONTACT_EMAIL: str = "support@auditova.app"
    SCHOLARLY_SOURCES: str = "openalex,arxiv,europe_pmc,crossref"
    SCHOLARLY_MAX_RESULTS_PER_SOURCE: int = 10
    SCHOLARLY_MAX_QUERIES: int = 6
    # The catalog is fail-closed: only policy-approved LIVE adapters can make requests.
    SOURCE_ADAPTER_FEATURE_FLAGS: str = "sources.scholarly,sources.web"
    SOURCE_ADAPTER_POLICY_APPROVALS: str = (
        "openalex,arxiv,europe_pmc,crossref,hacker_news,stack_exchange,github,sec_edgar,cordis"
    )
    SOURCE_ADAPTER_LEGAL_ACKNOWLEDGEMENTS: str = "scholarly_metadata_v1,source_policy_v1"
    SOURCE_ADAPTER_FIXTURES_ENABLED: bool = False
    SOURCE_ADAPTER_TIMEOUT_SECONDS: float = 15.0
    SOURCE_ADAPTER_CONNECT_TIMEOUT_SECONDS: float = 5.0
    SOURCE_ADAPTER_MAX_RESPONSE_BYTES: int = 8 * 1024 * 1024
    SOURCE_ADAPTER_MAX_CONNECTIONS: int = 8
    SOURCE_ADAPTER_REQUESTS_PER_MINUTE: int = 30
    SOURCE_ADAPTER_MAX_CONCURRENT_REQUESTS: int = 2
    SOURCE_ADAPTER_REQUEST_BUDGET: int = 250
    SOURCE_ADAPTER_CIRCUIT_FAILURE_THRESHOLD: int = 3
    SOURCE_ADAPTER_CIRCUIT_OPEN_SECONDS: float = 60.0
    SOURCE_ADAPTER_MAX_RETRIES: int = 1
    CORS_ORIGINS: str = "http://localhost:3000"


settings = Settings()
