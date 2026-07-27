"""Shared LLM client construction."""
from typing import Any

from ..config import get_settings

# NVIDIA's hybrid-reasoning Nemotron models think out loud before answering
# unless the system prompt opens with this token. The reasoning is returned in
# additional_kwargs rather than in the content, so it never corrupts a reply --
# but it more than doubles time-to-first-token, which a spoken interview turn
# cannot afford.
NO_THINK_TOKEN = "/no_think"


def without_reasoning(system_prompt: str, model: str) -> str:
    """Prefix a system prompt with the disable-reasoning token, if `model` honours it."""
    if "nemotron" not in model or system_prompt.startswith(NO_THINK_TOKEN):
        return system_prompt
    return f"{NO_THINK_TOKEN}\n{system_prompt}"


def make_llm(
    model: str,
    max_tokens: int = 8000,
    stream_usage: bool = True,
    low_latency: bool = False,
) -> Any:
    """Create a NVIDIA NIM chat model.

    The app uses NVIDIA's hosted API Catalog when only NVIDIA_API_KEY is set.
    For a self-hosted NIM, set NVIDIA_BASE_URL to the endpoint base URL.
    """
    settings = get_settings()
    try:
        from langchain_nvidia_ai_endpoints import ChatNVIDIA
    except ImportError as exc:
        raise RuntimeError(
            "Missing NVIDIA LangChain dependency. Run `pip install -r requirements.txt` "
            "inside the backend virtualenv."
        ) from exc

    # Without this the hosted API Catalog answers every call with a bare
    # `[401] Unauthorized` from deep inside the SDK, which reads like a bad key
    # when the usual cause is simply that backend/.env was never created.
    if not settings.nvidia_api_key and not settings.nvidia_base_url:
        raise RuntimeError(
            "NVIDIA_API_KEY is not set. Copy backend/.env.example to backend/.env and put "
            "your nvapi-... key in it (a key left in .env.example is NOT loaded), or set "
            "NVIDIA_BASE_URL to a self-hosted NIM that needs no key."
        )

    kwargs: dict[str, Any] = {
        "model": model,
        "max_completion_tokens": max_tokens,
        "api_key": settings.nvidia_api_key or None,
        "temperature": 0.2 if low_latency else 0.0,
    }
    if settings.nvidia_base_url:
        kwargs["base_url"] = settings.nvidia_base_url
    if not stream_usage:
        kwargs["stream_options"] = None

    return ChatNVIDIA(**kwargs)
