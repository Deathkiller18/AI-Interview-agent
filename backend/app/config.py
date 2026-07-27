"""Application configuration loaded from environment / .env file."""
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    nvidia_api_key: str = ""
    # Optional for self-hosted NIMs. Leave empty to use NVIDIA's hosted API Catalog.
    nvidia_base_url: str = ""
    # Default to local SQLite so the module runs without Postgres in dev.
    database_url: str = "sqlite:///./verifier.db"

    # Nemotron Nano v2 is a hybrid-reasoning model: the evaluator lets it think
    # (better rubric grading), while the interviewer prepends /no_think to keep
    # question turns fast. See app/llm/client.without_reasoning.
    interviewer_model: str = "nvidia/nvidia-nemotron-nano-9b-v2"
    evaluator_model: str = "nvidia/nvidia-nemotron-nano-9b-v2"
    # Voice turns are latency-bound, not reasoning-bound. Keep this on a small
    # hosted/free NVIDIA model by default so the spoken interview starts quickly.
    # Set VOICE_INTERVIEWER_MODEL to interviewer_model's value to opt out.
    voice_interviewer_model: str = "nvidia/nvidia-nemotron-nano-9b-v2"

    default_duration_minutes: int = 15
    min_questions: int = 4
    max_questions: int = 12

    # Score threshold (0-100) at or above which a skill is marked verified.
    verification_threshold: int = 70


@lru_cache
def get_settings() -> Settings:
    return Settings()
