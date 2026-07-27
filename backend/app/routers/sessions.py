"""Session endpoints — the core API the parent website integrates with."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session as DbSession

from .. import models, schemas
from ..config import get_settings
from ..database import get_db
from ..services import session_service

router = APIRouter(prefix="/session", tags=["session"])


def _get_session(db: DbSession, session_id: str) -> models.InterviewSession:
    session = db.get(models.InterviewSession, session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return session


@router.post("/start", response_model=schemas.SessionStartResponse)
def start_session(payload: schemas.SessionStartRequest, db: DbSession = Depends(get_db)):
    settings = get_settings()
    skill = (
        db.query(models.Skill)
        .filter(models.Skill.name.ilike(payload.skill_name))
        .first()
    )
    if not skill:
        raise HTTPException(status_code=404, detail=f"Skill '{payload.skill_name}' not found")

    duration = payload.duration_minutes or settings.default_duration_minutes
    session, opening = session_service.start_session(
        db, payload.user_id, skill, duration, voice=payload.voice
    )

    return schemas.SessionStartResponse(
        session_id=session.id,
        skill_name=skill.name,
        duration_minutes=duration,
        expires_at=session.expires_at,
        remaining_seconds=session_service.remaining_seconds(session),
        opening_question=opening,
    )


@router.post("/{session_id}/message", response_model=schemas.MessageResponse)
def post_message(
    session_id: str, payload: schemas.MessageRequest, db: DbSession = Depends(get_db)
):
    session = _get_session(db, session_id)
    if session.status != models.SessionStatus.active:
        raise HTTPException(
            status_code=409, detail=f"Session is not active (status: {session.status.value})"
        )

    outcome = session_service.handle_candidate_message(db, session, payload.message)
    db.refresh(session)

    return schemas.MessageResponse(
        session_id=session.id,
        status=session.status.value,
        reply=outcome["reply"],
        remaining_seconds=session_service.remaining_seconds(session),
        question_count=session.question_count,
        ended=outcome["ended"],
        end_reason=outcome["end_reason"],
    )


@router.get("/{session_id}", response_model=schemas.SessionStateResponse)
def get_session_state(session_id: str, db: DbSession = Depends(get_db)):
    """Poll endpoint for the frontend: also enforces the timer server-side —
    if the deadline passed while the candidate was idle, the session is
    closed and evaluated here."""
    session = _get_session(db, session_id)

    if session.status == models.SessionStatus.active and session_service.is_expired(session):
        session_service.force_end_session(db, session, reason="time_up")
        db.refresh(session)

    return schemas.SessionStateResponse(
        session_id=session.id,
        status=session.status.value,
        skill_name=session.skill.name,
        remaining_seconds=session_service.remaining_seconds(session),
        question_count=session.question_count,
        transcript=[
            schemas.TranscriptMessage(role=m.role, content=m.content, created_at=m.created_at)
            for m in session.messages
        ],
    )


@router.post("/{session_id}/end", response_model=schemas.SessionStateResponse)
def end_session_early(session_id: str, db: DbSession = Depends(get_db)):
    """Candidate (or parent system) ends the interview early; evaluates as-is."""
    session = _get_session(db, session_id)
    if session.status == models.SessionStatus.active:
        session_service.force_end_session(db, session, reason="ended_by_user")
        db.refresh(session)
    return get_session_state(session_id, db)


@router.get("/{session_id}/result", response_model=schemas.VerificationResultResponse)
def get_result(session_id: str, db: DbSession = Depends(get_db)):
    """The endpoint the parent website calls to fetch the verification verdict."""
    session = _get_session(db, session_id)

    # Enforce timer here too, in case nobody polled
    if session.status == models.SessionStatus.active and session_service.is_expired(session):
        session_service.force_end_session(db, session, reason="time_up")
        db.refresh(session)

    base = schemas.VerificationResultResponse(
        session_id=session.id,
        user_id=session.user_id,
        skill_name=session.skill.name,
        status=session.status.value,
    )
    if session.result:
        r = session.result
        base.score = r.score
        base.confidence = r.confidence
        base.verified = r.verified
        base.strengths = r.strengths
        base.gaps = r.gaps
        base.reasoning = r.reasoning
        base.evaluated_at = r.created_at
    return base
