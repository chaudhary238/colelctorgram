from datetime import date

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # App
    app_env: str = "development"
    app_debug: bool = True
    frontend_url: str = "http://localhost:3000"
    # Closed beta (beta branch → beta.scorred.com): no self-signup and no social
    # sign-in — only the accounts provisioned by scripts/provision_beta_users.py
    # can log in. Tests flip it off (conftest) to keep exercising signup.
    invite_only: bool = True
    # Closed beta: user-created communities and events go live at once instead of
    # waiting for a Scorred admin; they're marked auto_approved and still sit in
    # the admin console queue for after-the-fact review. Off = normal pre-approval.
    beta_auto_approve: bool = True
    # Beta analytics cohort: accounts created on/after this date are the provisioned
    # testers (GA4 account_type=tester). Older rows were copied from QA — founders and
    # QA accounts are tracked as account_type=team so reports can filter them out.
    analytics_cohort_start: date = date(2026, 10, 28)

    # Database
    database_url: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/collectohub"
    sync_database_url: str = "postgresql://postgres:postgres@localhost:5432/collectohub"

    # Redis
    redis_url: str = "redis://localhost:6379/0"

    # JWT
    secret_key: str = "change-me-in-production"
    access_token_expire_minutes: int = 15
    refresh_token_expire_days: int = 30

    # OAuth
    google_client_id: str = ""
    google_client_secret: str = ""
    apple_client_id: str = ""  # Apple "Services ID" (DF-37a); social buttons stay hidden until set
    oauth_redirect_uri: str = "http://localhost:8000/auth/google/callback"

    # Object storage (S3-compatible: Cloudflare R2, Backblaze B2, Supabase, AWS S3…)
    r2_account_id: str = ""
    r2_access_key_id: str = ""
    r2_secret_access_key: str = ""
    r2_bucket: str = "collectohub-media"
    r2_public_url: str = "https://cdn.collectohub.com"
    # When set, overrides the R2-derived endpoint (e.g. Backblaze B2:
    # https://s3.us-west-004.backblazeb2.com). Leave blank to use R2.
    s3_endpoint_url: str = ""
    # R2 uses "auto"; B2/S3 need a real region (e.g. "us-west-004", "us-east-1").
    s3_region: str = "auto"

    # Local media fallback (used when object storage is not configured, e.g. local dev).
    # Absolute base URL the browser can reach this backend at, for upload + serving.
    media_local_base_url: str = "http://localhost:8000"

    @property
    def r2_configured(self) -> bool:
        # Configured = creds + a target (an explicit S3 endpoint, or an R2 account id
        # we can derive the R2 endpoint from).
        has_creds = bool(self.r2_access_key_id and self.r2_secret_access_key)
        has_target = bool(self.s3_endpoint_url or self.r2_account_id)
        return has_creds and has_target

    # Email (Resend — B-71). Unset key = emails are logged, not sent (local dev).
    resend_api_key: str = ""
    # Until a domain is verified in Resend, only `onboarding@resend.dev` works as
    # sender and it only delivers to the Resend account owner's email.
    email_from: str = "Scorred <onboarding@resend.dev>"

    # Expo Push
    expo_push_url: str = "https://exp.host/--/api/v2/push/send"

    # AI providers (services/llm.py). Set the ones you use.
    anthropic_api_key: str = ""
    openai_api_key: str = ""
    gemini_api_key: str = ""

    # AI scan (Add to database). Off until the chosen model's provider has a key.
    # Any claude-…, gpt-… or gemini-… model; backups are comma separated, tried in order.
    # Gemini Flash-Lite (founder 2026-12-26). 3.1 first: on 12 real photos it named all 12, the
    # newer 3.5 got 7 and was often overloaded. Each model has its own allowance.
    scan_model: str = "gemini-3.1-flash-lite"
    scan_backup_models: str = "gemini-3.5-flash-lite,gemini-3.8-flash"
    # Once per account. Raising it tops up existing accounts by the difference.
    # 100 while testing (founder 2026-12-26); the launch number is 10.
    # When the normal scan refuses a photo, leaves a field empty or is unsure, and the item isn't in our own
    # database, ask a stronger model that may use Google Search (founder 2026-12-29).
    # On since 2026-12-30, the founder's decision. Google's terms count the AI's own answer as a "Grounded
    # Result" and restrict storing it and showing it to others; SCAN_SEARCH=false switches this step off.
    scan_search: bool = True
    scan_search_model: str = "gemini-helium"
    scan_search_below: int = 70  # a title, brand or database match scored under this (0-100) isn't trusted
    scan_free_tokens: int = 100
    scan_daily_cap: int = 300   # all users together, so a bug or abuse can't run up the bill
    # Development only: canned scan results and pretend payments, for clicking through the flow.
    # Admins and the @handles below get the same preview anywhere until the real keys are set
    # (routers/scans.py). The list gives nothing else: no admin access.
    scan_preview_users: str = "freeelf,avi"  # comma separated (founder 2026-12-26)
    scan_demo: bool = False
    scan_demo_delay: float = 3.0

    # Buying scan tokens (Razorpay). Off until all three are set.
    razorpay_key_id: str = ""
    razorpay_key_secret: str = ""
    razorpay_webhook_secret: str = ""

    @property
    def scan_previewers(self) -> set[str]:
        return {h.strip().lstrip("@").lower() for h in self.scan_preview_users.split(",") if h.strip()}

    @property
    def demo_scans(self) -> bool:
        return self.scan_demo and self.app_env == "development"

    @property
    def scan_models(self) -> list[str]:
        return [m.strip() for m in (self.scan_model + "," + self.scan_backup_models).split(",") if m.strip()]

    @property
    def scan_enabled(self) -> bool:
        from app.services.llm import usable
        return self.demo_scans or bool(usable(self.scan_models))

    @property
    def payments_enabled(self) -> bool:
        return self.demo_scans or bool(self.razorpay_key_id and self.razorpay_key_secret and self.razorpay_webhook_secret)

    # Observability
    sentry_dsn: str = ""

    @property
    def cors_origins(self) -> list[str]:
        if self.app_env == "production":
            return [self.frontend_url]
        return [self.frontend_url, "http://localhost:3000", "http://127.0.0.1:3000"]

    @model_validator(mode="after")
    def _guard_production(self):
        """Fail fast rather than boot a production process with insecure defaults."""
        if self.app_env != "production":
            return self
        problems: list[str] = []
        if self.secret_key in (
            "",
            "change-me-in-production",
            "change-me-in-production-use-openssl-rand-hex-32",
        ):
            problems.append("SECRET_KEY must be a strong random value (openssl rand -hex 32)")
        if "postgres:postgres@localhost" in self.database_url:
            problems.append("DATABASE_URL still points at the local dev default")
        if not self.r2_configured:
            problems.append(
                "Object storage creds required: R2_ACCESS_KEY_ID + R2_SECRET_ACCESS_KEY "
                "plus either S3_ENDPOINT_URL (B2/S3) or R2_ACCOUNT_ID (R2)"
            )
        if problems:
            raise ValueError(
                "Refusing to start in production with invalid config:\n  - "
                + "\n  - ".join(problems)
            )
        return self


settings = Settings()
