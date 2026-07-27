"""Pydantic request/response schemas — the module's API contract."""
from datetime import datetime

from pydantic import BaseModel, Field


# ---- Session lifecycle ----

class SessionStartRequest(BaseModel):
    user_id: str = Field(min_length=1, max_length=200)
    skill_name: str = Field(min_length=1, max_length=200)
    duration_minutes: int | None = Field(default=None, ge=1, le=120)
    # Optional, backward-compatible: when true the opening question is phrased
    # to be SPOKEN (no markdown/code blocks). Existing callers that omit it get
    # exactly the previous text-chat behaviour.
    voice: bool = False


class SessionStartResponse(BaseModel):
    session_id: str
    skill_name: str
    duration_minutes: int
    expires_at: datetime
    remaining_seconds: int
    opening_question: str


class MessageRequest(BaseModel):
    message: str = Field(min_length=1, max_length=8000)


class MessageResponse(BaseModel):
    session_id: str
    status: str
    reply: str | None = None       # next interviewer question (None if session ended)
    remaining_seconds: int
    question_count: int
    ended: bool = False
    end_reason: str | None = None  # "time_up" | "enough_signal" | None


class SessionStateResponse(BaseModel):
    session_id: str
    status: str
    skill_name: str
    remaining_seconds: int
    question_count: int
    transcript: list["TranscriptMessage"]


class TranscriptMessage(BaseModel):
    role: str
    content: str
    created_at: datetime


# ---- Verification result (what the parent website consumes) ----

class VerificationResultResponse(BaseModel):
    session_id: str
    user_id: str
    skill_name: str
    status: str  # session status: evaluating | completed
    score: int | None = None
    confidence: float | None = None
    verified: bool | None = None
    strengths: list[str] | None = None
    gaps: list[str] | None = None
    reasoning: str | None = None
    evaluated_at: datetime | None = None


# ---- Skills catalog ----

class SkillCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    rubric: dict


class SkillResponse(BaseModel):
    id: str
    name: str
    description: str
    rubric: dict
