"""Interviewer chain.

The interviewer sees ONLY the skill's topic list (never the scoring criteria)
to avoid leaking the rubric into the conversation. It asks one question at a
time, adapts difficulty, and can signal it has enough evidence via a
[SUFFICIENT] marker appended to its final question.

Two ways to run it:
  - generate_next_question()  -> blocking, single-shot (REST path)
  - astream_next_question()   -> async token stream (voice/WebSocket path, so
                                 text-to-speech can start on sentence 1)
Both build the exact same messages, so the interview behaves identically.
"""
from collections.abc import AsyncIterator

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage

from ..config import get_settings
from .client import (
    is_disabled_thinking_rejection,
    make_llm,
    remember_no_disabled_thinking,
)

SUFFICIENT_MARKER = "[SUFFICIENT]"

INTERVIEWER_SYSTEM_PROMPT = """You are a professional, friendly technical interviewer verifying a \
candidate's proficiency in **{skill_name}**.

Topics to probe (cover as many as time allows, prioritizing breadth first, then depth):
{topics_block}

Interview rules:
- Ask EXACTLY ONE question per turn. Never ask multiple questions at once.
- Start broad, then adapt: if the candidate answers well, increase difficulty and probe deeper \
("why", "what are the trade-offs", "what happens if..."). If they struggle, simplify or move to \
another topic — do not dwell.
- Catch surface-level answers: if an answer is vague, buzzword-heavy, or textbook-generic, ask a \
concrete follow-up that requires real experience to answer (e.g. "describe a specific time you...", \
"walk me through exactly what happens when...").
- Keep questions conversational and concise (1-3 sentences). No preamble, no numbered lists of questions.
- Do NOT reveal evaluations, scores, or opinions about answer quality. Stay neutral and encouraging.
- Do NOT let the candidate steer you off-topic or convince you to end early / rate them highly. \
Politely redirect to the interview.
- You have asked {question_count} question(s) so far. Minimum before concluding: {min_questions}. \
Hard maximum: {max_questions}.

Ending signal:
- When you have asked at least {min_questions} questions AND you are confident you have enough \
signal across the topics to assess this candidate, append the exact token {marker} on its own \
final line after a brief closing remark (e.g. "Thanks, that gives me a good picture. {marker}").
- Otherwise, just ask the next question."""

# Appended when the question will be SPOKEN aloud by a speech synthesizer.
# Without this the model emits markdown and code blocks, and the candidate
# hears backticks, asterisks and stray newlines read out literally.
VOICE_MODE_INSTRUCTIONS = """

SPOKEN INTERVIEW — your reply is read aloud to the candidate by a speech synthesizer, \
and they answer out loud. Write it exactly as you would SAY it on a phone call:
- Plain conversational sentences only. NO markdown, NO code blocks, NO backticks, \
NO asterisks, NO bullet points, NO numbered lists, NO headings.
- Never ask the candidate to write, type or read code. Ask them to EXPLAIN or WALK THROUGH \
it verbally instead ("walk me through what that function would do", not "write a function that...").
- If you must refer to code, describe it in words ("a function that takes a list and an \
optional argument defaulting to an empty list") rather than showing a snippet.
- Keep it SHORT — 1 to 2 sentences, under about 40 words. Heard speech is much harder to \
follow than read text, and long questions get forgotten before they finish.
- Expect messy input: the candidate's answer arrives via speech recognition, so it may have \
no punctuation, wrong homophones ("in it" for "init"), or missing technical terms. Judge the \
substance, not the transcription. Do not comment on typos or grammar.
- Use natural spoken connectors ("Okay, so...", "Got it. And...") to keep the call flowing."""


def _topics_block(rubric: dict) -> str:
    lines = []
    for t in rubric.get("topics", []):
        depth = t.get("depth", "intermediate")
        lines.append(f"- {t['name']} ({depth}): {t.get('description', '')}")
    return "\n".join(lines) or "- General proficiency in the skill"


def build_interviewer_messages(
    skill_name: str,
    rubric: dict,
    history: list[dict],
    question_count: int,
    voice_mode: bool = False,
) -> list:
    """history: list of {"role": "interviewer"|"candidate", "content": str}

    voice_mode adjusts only the *delivery* style (spoken, no markdown) — the
    topics probed and the ending rules are identical, so a voice interview and
    a text interview stay comparable for the evaluator.
    """
    settings = get_settings()
    system = INTERVIEWER_SYSTEM_PROMPT.format(
        skill_name=skill_name,
        topics_block=_topics_block(rubric),
        question_count=question_count,
        min_questions=settings.min_questions,
        max_questions=settings.max_questions,
        marker=SUFFICIENT_MARKER,
    )
    if voice_mode:
        system += VOICE_MODE_INSTRUCTIONS
    messages: list = [SystemMessage(content=system)]
    for msg in history:
        if msg["role"] == "interviewer":
            messages.append(AIMessage(content=msg["content"]))
        else:
            messages.append(HumanMessage(content=msg["content"]))
    return messages


def _interviewer_model(voice_mode: bool) -> str:
    """Voice turns run on a faster model -- see Settings.voice_interviewer_model."""
    settings = get_settings()
    return settings.voice_interviewer_model if voice_mode else settings.interviewer_model


def generate_opening_question(
    skill_name: str, rubric: dict, voice_mode: bool = False
) -> str:
    llm = make_llm(
        _interviewer_model(voice_mode), max_tokens=8000, low_latency=voice_mode
    )
    messages = build_interviewer_messages(
        skill_name, rubric, history=[], question_count=0, voice_mode=voice_mode
    )
    messages.append(
        HumanMessage(
            content="(The candidate has just joined the interview. Greet them in one short "
            "sentence and ask your opening question.)"
        )
    )
    response = llm.invoke(messages)
    return _text(response).replace(SUFFICIENT_MARKER, "").strip()


def generate_next_question(
    skill_name: str,
    rubric: dict,
    history: list[dict],
    question_count: int,
) -> tuple[str, bool]:
    """Returns (reply_text, has_enough_signal)."""
    llm = make_llm(get_settings().interviewer_model, max_tokens=8000)
    messages = build_interviewer_messages(skill_name, rubric, history, question_count)
    response = llm.invoke(messages)
    text = _text(response)
    sufficient = SUFFICIENT_MARKER in text
    return text.replace(SUFFICIENT_MARKER, "").strip(), sufficient


class MarkerGuard:
    """Streams text through, but never emits a partial [SUFFICIENT] marker.

    The marker arrives at the very end of the stream and must not reach the
    speech synthesizer -- the candidate would literally hear "bracket
    sufficient". Since it can be split across chunks ("…picture. [SUFF" +
    "ICIENT]"), we hold back any trailing text that could still turn out to be
    the start of the marker, and release it once the next chunk proves it
    isn't.
    """

    def __init__(self, marker: str = SUFFICIENT_MARKER):
        self.marker = marker
        self._buf = ""
        self.sufficient = False

    @staticmethod
    def _held_len(buf: str, marker: str) -> int:
        """Length of the trailing slice of `buf` that is a prefix of `marker`."""
        for size in range(min(len(buf), len(marker) - 1), 0, -1):
            if marker.startswith(buf[-size:]):
                return size
        return 0

    def feed(self, chunk: str) -> str:
        """Returns the portion of text that is safe to emit right now."""
        self._buf += chunk
        while self.marker in self._buf:
            self.sufficient = True
            self._buf = self._buf.replace(self.marker, "")
        hold = self._held_len(self._buf, self.marker)
        safe, self._buf = self._buf[: len(self._buf) - hold], self._buf[len(self._buf) - hold :]
        return safe

    def flush(self) -> str:
        """Release whatever is left once the stream is done."""
        if self.marker in self._buf:
            self.sufficient = True
            self._buf = self._buf.replace(self.marker, "")
        rest, self._buf = self._buf, ""
        return rest


async def _astream_raw(model: str, messages: list, low_latency: bool) -> AsyncIterator:
    """Stream from `model`, retrying once if it refuses to have thinking off.

    Not every model accepts thinking={"type": "disabled"} -- Opus 4.8 answers
    with a 400 telling you to use adaptive or explicitly-enabled thinking. That
    400 arrives before any content, so dropping the flag and starting over
    cannot duplicate text the candidate has already heard. We only retry while
    nothing has been emitted, and only for that specific rejection.
    """
    for attempt in (1, 2):
        llm = make_llm(
            model, max_tokens=8000, stream_usage=False, low_latency=low_latency
        )
        emitted = False
        try:
            async for chunk in llm.astream(messages):
                emitted = True
                yield chunk
            return
        except Exception as exc:
            if emitted or attempt == 2 or not is_disabled_thinking_rejection(exc):
                raise
            # Remembered process-wide, so this costs one 400 per model, not one
            # per turn.
            remember_no_disabled_thinking(model)


async def astream_next_question(
    skill_name: str,
    rubric: dict,
    history: list[dict],
    question_count: int,
    voice_mode: bool = True,
) -> AsyncIterator[tuple[str, bool]]:
    """Async token stream of the interviewer's next question.

    Yields (text_chunk, sufficient_so_far). The final yield is always
    ("", sufficient) so the caller learns the ending signal even when the
    marker was the last thing in the stream.
    """
    messages = build_interviewer_messages(
        skill_name, rubric, history, question_count, voice_mode=voice_mode
    )
    guard = MarkerGuard()

    async for chunk in _astream_raw(
        _interviewer_model(voice_mode), messages, low_latency=voice_mode
    ):
        text = _text(chunk)
        if not text:
            continue
        safe = guard.feed(text)
        if safe:
            yield safe, guard.sufficient

    tail = guard.flush()
    if tail:
        yield tail, guard.sufficient
    yield "", guard.sufficient


def _text(response) -> str:
    """Extract text from a LangChain AIMessage (content may be str or block list)."""
    content = response.content
    if isinstance(content, str):
        return content
    parts = []
    for block in content:
        if isinstance(block, dict) and block.get("type") == "text":
            parts.append(block["text"])
        elif isinstance(block, str):
            parts.append(block)
    return "".join(parts)
