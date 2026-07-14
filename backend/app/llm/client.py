"""Shared LLM client construction."""
from langchain_anthropic import ChatAnthropic

from ..config import get_settings


def make_llm(model: str, max_tokens: int = 2048) -> ChatAnthropic:
    settings = get_settings()
    return ChatAnthropic(
        model=model,
        max_tokens=max_tokens,
        api_key=settings.anthropic_api_key,
    )
