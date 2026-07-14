"""Application configuration loaded from environment / .env file."""
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    anthropic_api_key: str = ""
    # Default to local SQLite so the module runs without Postgres in dev.
    database_url: str = "sqlite:///./verifier.db"

    interviewer_model: str = "claude-opus-4-8"
    evaluator_model: str = "claude-opus-4-8"

    default_duration_minutes: int = 15
    min_questions: int = 4
    max_questions: int = 12

    # Score threshold (0-100) at or above which a skill is marked verified.
    verification_threshold: int = 70


@lru_cache
def get_settings() -> Settings:
    return Settings()
