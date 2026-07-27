"""Async orchestration for the streaming (voice / WebSocket) interview path.

Why this exists: the blocking REST turn generates the whole question, then
returns it. For a voice call that means 2-4 seconds of dead air. Here the
interviewer's answer is streamed and split into sentences, so the browser can
start speaking sentence 1 while sentence 3 is still being generated.

Threading note: SQLAlchemy here is sync, so every DB step runs in a threadpool
with its own short-lived Session. Nothing is held across an await -- each step
loads what it needs, commits, and returns plain dicts. The evaluator (a
multi-second blocking LLM call, triggered inside _finalize) goes through the
same threadpool so the event loop -- and the timer watchdog running on it --
never stalls.
"""
import asyncio
from collections.abc import AsyncIterator, Callable

from fastapi.concurrency import run_in_threadpool

from .. import models
from ..database import SessionLocal
from ..llm.interviewer import astream_next_question
from . import session_service

# Sentence-final punctuation, including the Devanagari danda for Hindi input.
_SENTENCE_END = ".?!…।"

# A transient upstream hiccup (gateway 5xx, a stream that yields no chunks at
# all) must not end the call -- the candidate is mid-conversation and their
# answer is already saved. Retry quietly, but only while they have heard
# nothing: once a sentence is spoken it cannot be un-spoken.
_MAX_GENERATION_ATTEMPTS = 3
_RETRY_BACKOFF_SECONDS = 0.6

# A period right after one of these is an abbreviation, not a sentence end.
_ABBREVIATIONS = {
    "e.g", "i.e", "etc", "vs", "approx", "dr", "mr", "mrs", "ms", "prof",
    "fig", "no", "sr", "jr", "st", "inc", "ltd",
}


class SentenceChunker:
    """Buffers streamed text and releases it one speakable sentence at a time.

    Feeding raw LLM tokens to speech synthesis produces robotic word-by-word
    output; feeding whole paragraphs re-introduces the latency we are trying to
    remove. Sentences are the right unit -- they carry natural prosody and
    arrive fast enough to feel live.
    """

    def __init__(self, min_chars: int = 10):
        self.min_chars = min_chars
        self._buf = ""

    def _is_boundary(self, idx: int) -> bool:
        """Is the char at `idx` a real sentence end? Requires the NEXT char to
        already be buffered, which is what keeps '3.5' and 'e.g. ' intact."""
        ch = self._buf[idx]
        if ch == "\n":
            return True
        if ch not in _SENTENCE_END:
            return False
        if idx + 1 >= len(self._buf):
            return False  # undecidable yet -- wait for more text
        # A decimal point / version number: '.' not followed by whitespace.
        if not self._buf[idx + 1].isspace():
            return False
        # Abbreviation check: look at the word immediately before the period.
        word = self._buf[:idx].rsplit(None, 1)[-1] if self._buf[:idx].strip() else ""
        if word.lower().lstrip("(\"'") in _ABBREVIATIONS:
            return False
        return True

    def feed(self, text: str) -> list[str]:
        """Add streamed text; return any complete sentences now ready to speak."""
        self._buf += text
        out: list[str] = []
        start = 0
        i = 0
        while i < len(self._buf):
            if self._is_boundary(i):
                candidate = self._buf[start : i + 1].strip()
                # Too short to be worth a separate utterance -- let it merge
                # with the following sentence instead.
                if len(candidate) >= self.min_chars:
                    out.append(candidate)
                    start = i + 1
            i += 1
        if start:
            self._buf = self._buf[start:]
        return out

    def flush(self) -> str | None:
        """Release the trailing partial sentence at end of stream."""
        rest, self._buf = self._buf.strip(), ""
        return rest or None


# --- DB steps (run in threadpool) -------------------------------------------


def _begin_turn(session_id: str, message: str) -> dict:
    """Log the candidate answer and decide whether the interview continues."""
    with SessionLocal() as db:
        session = db.get(models.InterviewSession, session_id)
        if session is None:
            return {"error": "Session not found"}
        if session.status != models.SessionStatus.active:
            return {"error": f"Session is not active (status: {session.status.value})"}

        seq = session_service.append_candidate_message(db, session, message)
        # Commit before the LLM call. The REST path can defer this because it
        # persists the answer and the reply in one Session; here the turn spans
        # two short-lived Sessions, so without an explicit commit this Session
        # closes and rolls the candidate's answer straight back out -- leaving a
        # transcript of nothing but interviewer questions for the evaluator.
        db.commit()
        db.refresh(session)

        ended = session_service.precheck_turn(db, session)
        if ended:
            db.refresh(session)
            return {
                "ended": True,
                "end_reason": ended["end_reason"],
                "status": session.status.value,
                "remaining_seconds": session_service.remaining_seconds(session),
                "question_count": session.question_count,
            }

        return {
            "ended": False,
            "reply_seq": seq + 1,
            "skill_name": session.skill.name,
            "rubric": session.skill.rubric,
            "transcript": session_service.transcript_of(session),
            "question_count": session.question_count,
        }


def _end_turn(session_id: str, seq: int, reply: str, sufficient: bool) -> dict:
    """Persist the interviewer's question; may finalize + evaluate."""
    with SessionLocal() as db:
        session = db.get(models.InterviewSession, session_id)
        if session is None:
            return {"error": "Session not found"}

        outcome = session_service.persist_interviewer_reply(
            db, session, seq, reply, sufficient
        )
        db.refresh(session)
        return {
            "ended": outcome["ended"],
            "end_reason": outcome["end_reason"],
            "status": session.status.value,
            "remaining_seconds": session_service.remaining_seconds(session),
            "question_count": session.question_count,
        }


def load_state(session_id: str) -> dict | None:
    """Full session state + transcript, for the socket's initial sync/resume."""
    with SessionLocal() as db:
        session = db.get(models.InterviewSession, session_id)
        if session is None:
            return None
        # Same server-side timer enforcement the REST poll endpoint does, so a
        # session that expired while nobody was connected is closed on connect.
        if session.status == models.SessionStatus.active and session_service.is_expired(session):
            session_service.force_end_session(db, session, reason="time_up")
            db.refresh(session)
        return {
            "session_id": session.id,
            "status": session.status.value,
            "skill_name": session.skill.name,
            "remaining_seconds": session_service.remaining_seconds(session),
            "question_count": session.question_count,
            "transcript": [
                {"role": m.role, "content": m.content} for m in session.messages
            ],
        }


def expire_if_due(session_id: str) -> dict | None:
    """Close + evaluate the session if its deadline has passed. Returns the new
    state when it fired, else None. Called by the socket's timer watchdog."""
    with SessionLocal() as db:
        session = db.get(models.InterviewSession, session_id)
        if session is None or session.status != models.SessionStatus.active:
            return None
        if not session_service.is_expired(session):
            return None
        session_service.force_end_session(db, session, reason="time_up")
        db.refresh(session)
        return {
            "status": session.status.value,
            "remaining_seconds": 0,
            "question_count": session.question_count,
        }


def end_session_now(session_id: str, reason: str = "ended_by_user") -> dict | None:
    """Close + evaluate immediately (candidate pressed 'End early')."""
    with SessionLocal() as db:
        session = db.get(models.InterviewSession, session_id)
        if session is None:
            return None
        session_service.force_end_session(db, session, reason=reason)
        db.refresh(session)
        return {
            "status": session.status.value,
            "remaining_seconds": session_service.remaining_seconds(session),
            "question_count": session.question_count,
        }


def load_result(session_id: str) -> dict | None:
    """The verification verdict, once the evaluator has finished."""
    with SessionLocal() as db:
        session = db.get(models.InterviewSession, session_id)
        if session is None:
            return None
        base = {
            "session_id": session.id,
            "user_id": session.user_id,
            "skill_name": session.skill.name,
            "status": session.status.value,
        }
        if session.result:
            r = session.result
            base.update(
                score=r.score,
                confidence=r.confidence,
                verified=r.verified,
                strengths=r.strengths,
                gaps=r.gaps,
                reasoning=r.reasoning,
                evaluated_at=r.created_at.isoformat(),
            )
        return base


# --- The streaming turn ------------------------------------------------------


async def run_turn(
    session_id: str,
    message: str,
    should_abort: Callable[[], bool] = lambda: False,
) -> AsyncIterator[dict]:
    """Drive one candidate->interviewer exchange, yielding socket events.

    Events: {"type": "reply_start"} , {"type": "reply_chunk", ...},
            {"type": "reply_end", ...} or {"type": "error", ...}

    `should_abort` is polled between chunks so a barge-in (candidate starts
    talking over the AI) stops generation immediately. Whatever was already
    spoken is still persisted, so the transcript matches what the candidate
    actually heard.
    """
    begin = await run_in_threadpool(_begin_turn, session_id, message)

    if "error" in begin:
        yield {"type": "error", "detail": begin["error"]}
        return

    if begin["ended"]:
        yield {
            "type": "reply_end",
            "full_text": "",
            "ended": True,
            "end_reason": begin["end_reason"],
            "status": begin["status"],
            "remaining_seconds": begin["remaining_seconds"],
            "question_count": begin["question_count"],
        }
        return

    yield {"type": "reply_start"}

    parts: list[str] = []
    sufficient = False
    seq = 0
    aborted = False
    chunker = SentenceChunker()
    last_error: Exception | None = None

    for attempt in range(1, _MAX_GENERATION_ATTEMPTS + 1):
        # Fresh per attempt: a failed attempt can leave half a sentence in the
        # chunker, which would otherwise be spoken as a prefix of the retry.
        chunker = SentenceChunker()
        sufficient = False
        stream = astream_next_question(
            begin["skill_name"],
            begin["rubric"],
            begin["transcript"],
            begin["question_count"],
        )
        try:
            async for text, suff in stream:
                sufficient = suff
                if should_abort():
                    aborted = True
                    break
                for sentence in chunker.feed(text):
                    parts.append(sentence)
                    yield {"type": "reply_chunk", "text": sentence, "seq": seq}
                    seq += 1
            last_error = None
            break
        except Exception as exc:  # noqa: BLE001 - retried below, or reported
            last_error = exc
            if parts or attempt == _MAX_GENERATION_ATTEMPTS:
                break
            await asyncio.sleep(_RETRY_BACKOFF_SECONDS * attempt)
        finally:
            await stream.aclose()

    if last_error is not None and not parts:
        # Nothing was generated on any attempt. The candidate's answer is
        # already committed, so the call can carry on from their next turn.
        yield {"type": "error", "detail": f"Could not generate a question: {last_error}"}
        return

    if not aborted:
        tail = chunker.flush()
        if tail:
            parts.append(tail)
            yield {"type": "reply_chunk", "text": tail, "seq": seq}

    full_text = " ".join(parts).strip()

    if not full_text:
        # Nothing usable came back (aborted immediately, or an empty
        # generation). Don't write an empty question into the transcript.
        yield {"type": "error", "detail": "No reply generated"}
        return

    end = await run_in_threadpool(
        _end_turn, session_id, begin["reply_seq"], full_text, sufficient and not aborted
    )
    if "error" in end:
        yield {"type": "error", "detail": end["error"]}
        return

    yield {
        "type": "reply_end",
        "full_text": full_text,
        "aborted": aborted,
        "ended": end["ended"],
        "end_reason": end["end_reason"],
        "status": end["status"],
        "remaining_seconds": end["remaining_seconds"],
        "question_count": end["question_count"],
    }
