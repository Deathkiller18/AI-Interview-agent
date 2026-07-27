"""Shared LLM client construction."""
from langchain_anthropic import ChatAnthropic

from ..config import get_settings

# Models that answer thinking={"type": "disabled"} with a 400 (Opus 4.8 is one:
# it only offers adaptive or explicitly-enabled thinking). Learned from the
# first rejection instead of hardcoded, so pointing the config at a different
# model never needs a code change here.
_NO_DISABLED_THINKING: set[str] = set()


def is_disabled_thinking_rejection(exc: BaseException) -> bool:
    """True if `exc` is a model refusing to have its thinking turned off."""
    return "thinking.type.disabled" in str(exc)


def remember_no_disabled_thinking(model: str) -> None:
    """Stop sending thinking={"type": "disabled"} to `model` for this process."""
    _NO_DISABLED_THINKING.add(model)


def make_llm(
    model: str,
    max_tokens: int = 8000,
    stream_usage: bool = True,
    low_latency: bool = False,
) -> ChatAnthropic:
    # Note: models with always-on/adaptive thinking spend part of max_tokens on
    # internal reasoning before any visible text — keep this budget generous or
    # short replies can come back empty (stop_reason: max_tokens mid-thinking).
    #
    # low_latency=True is for turns where time-to-first-token matters more than
    # depth (the live voice call). Current models run ADAPTIVE THINKING when the
    # thinking param is omitted, and their thinking blocks stream with empty
    # text — so from the browser's point of view the reply is just several
    # seconds of silence before the first spoken word. Turning thinking off and
    # asking for low effort removes that pause. Asking the next interview
    # question needs no deep reasoning, and grading still runs on
    # evaluator_model with thinking on, so scoring quality is untouched.
    # (budget_tokens and temperature/top_p/top_k are 400s on these models —
    # reasoning_effort is the supported lever; langchain maps it to
    # output_config.effort.)
    #
    # stream_usage=False is needed on the .astream() path: langchain-anthropic
    # (through 1.5.2) crashes on the final message_delta event with
    # "'dict' object has no attribute 'model_dump'" because it assumes the SDK
    # returns a pydantic model for context_management, while anthropic 0.120
    # returns a plain dict. Both offending branches are gated on stream_usage,
    # so turning it off avoids them. We lose per-chunk token counts, which the
    # interviewer does not use. Revisit once the upstream fix lands.
    settings = get_settings()
    extra = {}
    if low_latency:
        extra["reasoning_effort"] = "low"
        if model not in _NO_DISABLED_THINKING:
            extra["thinking"] = {"type": "disabled"}
    return ChatAnthropic(
        model=model,
        max_tokens=max_tokens,
        api_key=settings.anthropic_api_key,
        stream_usage=stream_usage,
        **extra,
    )
