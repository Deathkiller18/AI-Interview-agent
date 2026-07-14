"""ORM models: skills, sessions, conversation_logs, verification_results."""
import enum
import uuid
from datetime import datetime, timezone

from sqlalchemy import JSON, DateTime, Enum, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


def _uuid() -> str:
    return str(uuid.uuid4())


def _now() -> datetime:
    return datetime.now(timezone.utc)


class SessionStatus(str, enum.Enum):
    active = "active"
    evaluating = "evaluating"
    completed = "completed"
    expired = "expired"  # timed out before evaluation finished (transient)


class Skill(Base):
    """Skill catalog entry. Rubric is a JSON competency framework — adding a
    new skill is a new row, no code changes."""

    __tablename__ = "skills"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(200), unique=True, index=True)
    description: Mapped[str] = mapped_column(Text, default="")
    # Rubric JSON shape:
    # {
    #   "topics": [{"name": str, "description": str, "depth": "basic|intermediate|advanced"}],
    #   "scoring_criteria": [{"criterion": str, "weight": float, "description": str}],
    #   "level_expectations": {"junior": str, "mid": str, "senior": str}
    # }
    # Interviewer only ever sees "topics"; evaluator sees the full rubric.
    rubric: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)

    sessions: Mapped[list["InterviewSession"]] = relationship(back_populates="skill")


class InterviewSession(Base):
    __tablename__ = "sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(String(200), index=True)  # opaque id from parent system
    skill_id: Mapped[str] = mapped_column(ForeignKey("skills.id"))
    status: Mapped[SessionStatus] = mapped_column(
        Enum(SessionStatus), default=SessionStatus.active, index=True
    )
    duration_minutes: Mapped[int] = mapped_column(Integer)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    # Hard deadline computed server-side at start; frontend clock is never trusted.
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    question_count: Mapped[int] = mapped_column(Integer, default=0)

    skill: Mapped[Skill] = relationship(back_populates="sessions")
    messages: Mapped[list["ConversationLog"]] = relationship(
        back_populates="session", order_by="ConversationLog.seq"
    )
    result: Mapped["VerificationResult | None"] = relationship(
        back_populates="session", uselist=False
    )


class ConversationLog(Base):
    """Full transcript, one row per message, kept for audit/dispute."""

    __tablename__ = "conversation_logs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("sessions.id"), index=True)
    seq: Mapped[int] = mapped_column(Integer)  # ordering within the session
    role: Mapped[str] = mapped_column(String(20))  # "interviewer" | "candidate"
    content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)

    session: Mapped[InterviewSession] = relationship(back_populates="messages")


class VerificationResult(Base):
    __tablename__ = "verification_results"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("sessions.id"), unique=True, index=True)
    user_id: Mapped[str] = mapped_column(String(200), index=True)
    skill_id: Mapped[str] = mapped_column(ForeignKey("skills.id"))
    score: Mapped[int] = mapped_column(Integer)  # 0-100
    confidence: Mapped[float] = mapped_column(Float)  # 0.0-1.0
    verified: Mapped[bool] = mapped_column(default=False)
    strengths: Mapped[list] = mapped_column(JSON, default=list)
    gaps: Mapped[list] = mapped_column(JSON, default=list)
    reasoning: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)

    session: Mapped[InterviewSession] = relationship(back_populates="result")
