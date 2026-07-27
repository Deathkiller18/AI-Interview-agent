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
    # Voice turns are latency-bound, not reasoning-bound. Opus 4.8's adaptive
    # thinking puts 6-18s of silence before the first spoken word, which wrecks
    # a live call; a faster model answers in ~1-2s and conducting a
    # conversational interview does not need the extra depth. Grading still
    # uses evaluator_model, so scoring quality is untouched.
    # Set VOICE_INTERVIEWER_MODEL to interviewer_model's value to opt out.
    voice_interviewer_model: str = "claude-sonnet-5"

    default_duration_minutes: int = 15
    min_questions: int = 4
    max_questions: int = 12

    # Score threshold (0-100) at or above which a skill is marked verified.
    verification_threshold: int = 70


@lru_cache
def get_settings() -> Settings:
    return Settings()
