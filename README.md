# AI Skills Verifier

A **standalone conversational assessment module**. Given a `user_id` + `skill_name` from a parent system, it conducts a live, timed AI interview with the user, then returns a structured verification result via REST.

- **No auth, no user management** — user identity lives in the parent website. This module only receives an opaque `user_id`.
- **Own database** — stores only the skills catalog, sessions, conversation transcripts, and verification results.
- **Two separate LLM chains** — the *interviewer* (conversational, sees only topics to probe) and the *evaluator* (strict, structured-output, sees the full scoring rubric). The interviewer never sees scoring criteria, avoiding self-grading bias and rubric leakage into the conversation.
- **Server-side timer** — the session deadline is computed and enforced on the backend; the frontend clock is display-only.

## Stack

| Layer | Tech |
|---|---|
| Backend | Python 3.12+, FastAPI, SQLAlchemy 2 |
| LLM | LangChain + `langchain-anthropic` (Claude Opus 4.8 by default) |
| Database | PostgreSQL (falls back to SQLite for local dev if `DATABASE_URL` unset) |
| Frontend | React 18 + Tailwind CSS 4 + Vite (chat UI with countdown timer) |

## Quick start

### Backend

```bash
cd backend
python -m venv .venv
.venv/Scripts/activate          # Windows  (source .venv/bin/activate on Unix)
pip install -r requirements.txt
copy .env.example .env          # then set ANTHROPIC_API_KEY (and DATABASE_URL for Postgres)
uvicorn app.main:app --reload --port 8000
```

On startup the DB tables are created and a sample skill (**Python Programming**) is seeded automatically. Interactive API docs: http://localhost:8000/docs

### Frontend

```bash
cd frontend
npm install
npm run dev                     # http://localhost:5173 (proxies /api → :8000)
```

The dev UI includes a start screen where you pick user/skill/duration — in production the parent website calls `POST /session/start` itself and embeds/redirects the user to the chat screen.

---

## API contract

Base URL: `http://<host>:8000`. All bodies are JSON.

> **Trust model (current):** the API validates payload shape only. Signature verification of the parent system's requests (e.g. HMAC on `user_id`) is a planned addition — mount this module behind your private network / gateway until then.

### 1. Start a session

`POST /session/start`

```json
{ "user_id": "u_12345", "skill_name": "Python Programming", "duration_minutes": 15 }
```

`duration_minutes` optional (default 15, 1–120).

**200 →**

```json
{
  "session_id": "6f6d…",
  "skill_name": "Python Programming",
  "duration_minutes": 15,
  "expires_at": "2026-07-14T18:45:00Z",
  "remaining_seconds": 900,
  "opening_question": "Hi! To get started, could you tell me…"
}
```

`404` if the skill doesn't exist in the catalog.

### 2. Candidate sends a message

`POST /session/{session_id}/message`

```json
{ "message": "A list is mutable, a tuple is not…" }
```

**200 →**

```json
{
  "session_id": "6f6d…",
  "status": "active",
  "reply": "Good — and what happens if you use a list as a dict key?",
  "remaining_seconds": 812,
  "question_count": 3,
  "ended": false,
  "end_reason": null
}
```

When the session ends (time up, or the interviewer has enough signal, or max questions reached), the response has `"ended": true` and `end_reason` of `"time_up"` or `"enough_signal"`, `status` moves to `evaluating` → `completed`. `409` if the session is no longer active.

### 3. Poll session state (frontend)

`GET /session/{session_id}` — returns status, `remaining_seconds`, and the full transcript. Calling this after the deadline also closes + evaluates the session server-side (timer enforcement does not depend on the client).

### 4. End early

`POST /session/{session_id}/end` — closes the session immediately and evaluates whatever transcript exists.

### 5. Fetch the verification result ← **parent website calls this**

`GET /session/{session_id}/result`

**200 (evaluation in progress) →**

```json
{ "session_id": "6f6d…", "user_id": "u_12345", "skill_name": "Python Programming", "status": "evaluating" }
```

**200 (done) →**

```json
{
  "session_id": "6f6d…",
  "user_id": "u_12345",
  "skill_name": "Python Programming",
  "status": "completed",
  "score": 78,
  "confidence": 0.82,
  "verified": true,
  "strengths": ["Solid grasp of mutability and iterators…"],
  "gaps": ["Limited concurrency depth — could not explain the GIL's effect…"],
  "reasoning": "Candidate demonstrated…",
  "evaluated_at": "2026-07-14T18:46:12Z"
}
```

`verified` is `score >= VERIFICATION_THRESHOLD` (default 70, configurable).

### Skills catalog (admin)

- `GET /skills` — list skills with rubrics
- `POST /skills` — add a skill (name, description, rubric JSON) — **adding a skill = adding a row, no code changes**
- `PUT /skills/{skill_id}` — update a rubric

#### Rubric JSON shape

```json
{
  "topics": [
    { "name": "Concurrency", "depth": "advanced", "description": "GIL, threading vs asyncio…" }
  ],
  "scoring_criteria": [
    { "criterion": "Technical accuracy", "weight": 0.35, "description": "…" }
  ],
  "level_expectations": { "junior": "…", "mid": "…", "senior": "…" }
}
```

The **interviewer** only ever receives `topics`. The **evaluator** receives the full rubric.

---

## Integration flow (parent website)

```
Parent site                    Skills Verifier                 User's browser
    │  POST /session/start  →      │
    │  ← session_id                │
    │  (embed/redirect user to chat UI with session_id)
    │                              │  ← POST /session/{id}/message ──  chat turns
    │                              │  timer expires or enough signal
    │                              │  evaluator scores transcript
    │  GET /session/{id}/result →  │
    │  ← { score, verified, … }    │
    │  (show badge on profile)     │
```

## Configuration (`backend/.env`)

| Var | Default | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | Required for LLM calls |
| `DATABASE_URL` | `sqlite:///./verifier.db` | Postgres URL in production |
| `INTERVIEWER_MODEL` | `claude-opus-4-8` | Conversational interviewer model |
| `EVALUATOR_MODEL` | `claude-opus-4-8` | Structured-output evaluator model |
| `DEFAULT_DURATION_MINUTES` | `15` | Session length if not passed |
| `MIN_QUESTIONS` / `MAX_QUESTIONS` | `4` / `12` | Bounds on interviewer question count |
| `VERIFICATION_THRESHOLD` | `70` | Score at/above which `verified: true` |

## Project layout

```
backend/
  app/
    main.py            # FastAPI app, startup table-create + seed
    config.py          # env-driven settings
    database.py        # SQLAlchemy engine/session
    models.py          # skills, sessions, conversation_logs, verification_results
    schemas.py         # API request/response models (the contract)
    seed.py            # sample "Python Programming" skill + rubric
    llm/
      client.py        # ChatAnthropic factory
      interviewer.py   # conversational chain (topics only, [SUFFICIENT] signal)
      evaluator.py     # strict structured-output chain (full rubric)
    routers/
      sessions.py      # /session/* endpoints
      skills.py        # /skills catalog CRUD
    services/
      session_service.py  # lifecycle, server-side timer, evaluation trigger
frontend/
  src/
    App.jsx            # start screen, chat UI, timer, result card
    api.js             # thin fetch wrapper
    useCountdown.js    # server-synced countdown hook
```

## Notes & known limitations (v0.1)

- Evaluation runs synchronously in the request that ends the session (a few seconds). For production scale, move `_finalize`'s evaluator call to a background task/queue.
- No parent-system signature verification yet (payload shape validation only).
- No streaming of interviewer replies (single-shot responses keep the API simple for now).
- CORS is `*` for dev — restrict to the parent site's origin before deploying.
