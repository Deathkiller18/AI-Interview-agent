"""AI Skills Verifier — FastAPI entrypoint."""
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .database import Base, SessionLocal, engine
from .routers import sessions, skills, voice_ws
from .seed import seed_skills


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        seed_skills(db)
    yield


app = FastAPI(
    title="AI Skills Verifier",
    description="Standalone conversational skill-assessment module. "
    "Receives user_id + skill_name from a parent system, runs a timed AI interview, "
    "and returns a structured verification result.",
    version="0.1.0",
    lifespan=lifespan,
)

# Dev CORS — tighten to the parent site's origin in production.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(sessions.router)
app.include_router(skills.router)
app.include_router(voice_ws.router)


@app.get("/health")
def health():
    return {"status": "ok"}
