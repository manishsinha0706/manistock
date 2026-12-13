from pydantic_settings import BaseSettings
from functools import lru_cache


class Settings(BaseSettings):
    # Application
    app_env: str = "development"
    app_name: str = "ymani_agent1"
    app_version: str = "0.1.0"
    log_level: str = "INFO"

    # PostgreSQL
    database_url: str
    database_url_sync: str

    # Redis
    redis_url: str = "redis://redis:6379/0"
    celery_broker_url: str = "redis://redis:6379/1"
    celery_result_backend: str = "redis://redis:6379/2"

    # AI
    anthropic_api_key: str = ""
    youtube_api_key: str = ""

    # Data providers
    market_data_provider: str = "mock"
    fundamental_data_provider: str = "mock"
    fmp_api_key: str = ""
    price_cache_ttl: int = 3600
    yfinance_requests_per_minute: int = 60

    # Scanner defaults
    scanner_min_market_cap: float = 500_000_000
    scanner_min_price: float = 3.0
    scanner_min_avg_daily_dollar_volume: float = 5_000_000
    scanner_min_price_history_days: int = 250
    scanner_default_universe: str = "SP500"

    # API
    api_host: str = "0.0.0.0"
    api_port: int = 8000
    cors_origins: str = "http://localhost:3000"

    # Frontend
    next_public_api_base_url: str = "http://localhost:8000"

    class Config:
        env_file = ".env"
        case_sensitive = False

    @property
    def cors_origins_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",")]


@lru_cache()
def get_settings() -> Settings:
    return Settings()
