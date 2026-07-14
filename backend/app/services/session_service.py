"""Session orchestration: lifecycle, server-side timer, evaluation trigger."""
from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session as DbSession

from .. import models
from ..config import get_settings
from ..llm.evaluator import evaluate_transcript
from ..llm.interviewer import generate_next_question, generate_opening_question


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(dt: datetime) -> datetime:
    """SQLite drops tzinfo; normalize to UTC-aware for comparisons."""
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def remaining_seconds(session: models.InterviewSession) -> int:
    return max(0, int((_aware(session.expires_at) - _now()).total_seconds()))


def is_expired(session: models.InterviewSession) -> bool:
    return remaining_seconds(session) <= 0


def transcript_of(session: models.InterviewSession) -> list[dict]:
    return [{"role": m.role, "content": m.content} for m in session.messages]


def start_session(
    db: DbSession, user_id: str, skill: models.Skill, duration_minutes: int
) -> tuple[models.InterviewSession, str]:
    """Create a session and generate the opening question."""
    session = models.InterviewSession(
        user_id=user_id,
        skill_id=skill.id,
        duration_minutes=duration_minutes,
        expires_at=_now() + timedelta(minutes=duration_minutes),
        status=models.SessionStatus.active,
        question_count=1,
    )
    db.add(session)
    db.flush()  # get session.id

    opening = generate_opening_question(skill.name, skill.rubric)
    db.add(
        models.ConversationLog(
            session_id=session.id, seq=0, role="interviewer", content=opening
        )
    )
    db.commit()
    db.refresh(session)
    return session, opening


def handle_candidate_message(
    db: DbSession, session: models.InterviewSession, message: str
) -> dict:
    """Append candidate reply; either ask next question or end + evaluate.

    Timer is enforced HERE, server-side: if the deadline passed, the candidate
    message is still logged (it was typed within the UI window) and the session
    is closed and evaluated as-is.
    """
    settings = get_settings()
    skill = session.skill

    next_seq = len(session.messages)
    db.add(
        models.ConversationLog(
            session_id=session.id, seq=next_seq, role="candidate", content=message
        )
    )
    db.flush()
    db.refresh(session)

    # --- server-side time check ---
    if is_expired(session):
        _finalize(db, session, end_reason="time_up")
        return {
            "reply": None,
            "ended": True,
            "end_reason": "time_up",
        }

    # --- max question guard ---
    if session.question_count >= settings.max_questions:
        _finalize(db, session, end_reason="enough_signal")
        return {"reply": None, "ended": True, "end_reason": "enough_signal"}

    reply, sufficient = generate_next_question(
        skill.name, skill.rubric, transcript_of(session), session.question_count
    )

    db.add(
        models.ConversationLog(
            session_id=session.id, seq=next_seq + 1, role="interviewer", content=reply
        )
    )

    if sufficient and session.question_count >= settings.min_questions:
        _finalize(db, session, end_reason="enough_signal")
        return {"reply": reply, "ended": True, "end_reason": "enough_signal"}

    session.question_count += 1
    db.commit()
    return {"reply": reply, "ended": False, "end_reason": None}


def force_end_session(db: DbSession, session: models.InterviewSession, reason: str = "time_up"):
    """Called when the timer expires without a final message (poll/timeout path)."""
    if session.status == models.SessionStatus.active:
        _finalize(db, session, end_reason=reason)


def _finalize(db: DbSession, session: models.InterviewSession, end_reason: str):
    """Close the session and run the evaluator on whatever transcript exists."""
    settings = get_settings()
    session.status = models.SessionStatus.evaluating
    session.ended_at = _now()
    db.commit()
    db.refresh(session)

    evaluation = evaluate_transcript(
        session.skill.name, session.skill.rubric, transcript_of(session)
    )

    result = models.VerificationResult(
        session_id=session.id,
        user_id=session.user_id,
        skill_id=session.skill_id,
        score=evaluation.score,
        confidence=evaluation.confidence,
        verified=evaluation.score >= settings.verification_threshold,
        strengths=evaluation.strengths,
        gaps=evaluation.gaps,
        reasoning=evaluation.reasoning,
    )
    db.add(result)
    session.status = models.SessionStatus.completed
    db.commit()
