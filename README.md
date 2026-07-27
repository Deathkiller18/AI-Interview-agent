# AI Skills Verifier

A **standalone conversational assessment module**. Given a `user_id` + `skill_name` from a parent system, it conducts a live, timed AI interview with the user — as a **voice call** or a text chat — then returns a structured verification result via REST.

- **No auth, no user management** — user identity lives in the parent website. This module only receives an opaque `user_id`.
- **Own database** — stores only the skills catalog, sessions, conversation transcripts, and verification results.
- **Two separate LLM chains** — the *interviewer* (conversational, sees only topics to probe) and the *evaluator* (strict, structured-output, sees the full scoring rubric). The interviewer never sees scoring criteria, avoiding self-grading bias and rubric leakage into the conversation.
- **Server-side timer** — the session deadline is computed and enforced on the backend; the frontend clock is display-only.
- **Voice or text, same score** — voice mode is a real two-way call (you speak, the interviewer speaks back). Both modes produce the same kind of transcript, and the evaluator sees *only* the transcript — no speech signals like pace, accent or filler words — so a spoken interview and a typed one stay comparable.

## Stack

| Layer | Tech |
|---|---|
| Backend | Python 3.12+, FastAPI, SQLAlchemy 2 |
| LLM | LangChain + `langchain-anthropic` (Claude Opus 4.8 by default) |
| Database | PostgreSQL (falls back to SQLite for local dev if `DATABASE_URL` unset) |
| Frontend | React 18 + Tailwind CSS 4 + Vite |
| Voice | Browser-native Web Speech API (`SpeechRecognition` + `speechSynthesis`) — **no API key, no cost, no audio leaves the browser** |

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

The dev UI includes a start screen where you pick user/skill/duration/mode — in production the parent website calls `POST /session/start` itself and embeds/redirects the user to the interview screen.

---

## Voice interview

Pick **🎤 Voice call** on the start screen and the interview becomes a spoken conversation: the interviewer talks, you answer out loud, it follows up. Speech recognition and synthesis both run **in the browser**, so there is no voice API key to configure and **no audio ever reaches the backend** — the WebSocket carries text only.

### Why a WebSocket if there's no audio?

Latency. Generating a whole question takes 2–4s, and waiting for it before speaking a single word makes every turn feel dead. The socket streams the interviewer's reply **sentence by sentence**, so the browser starts speaking sentence 1 while sentence 3 is still being generated.

```
Browser                                    Backend
  mic ──▶ SpeechRecognition (local)
           │ interim captions (instant, no network)
           │ 1.3s silence ⇒ turn is final
           └──── {"type":"user_turn"} ──▶  persist answer, timer + max-Q check
                                           Claude astream()
           ◀── {"reply_chunk":"…"} ────── sentence splitter
  speechSynthesis speaks sentence 1
           ◀── {"reply_chunk":"…"} ──────
  queued, spoken next                      persist reply, bump question count
           ◀──── {"reply_end", …} ──────  (or finalize + evaluate)

  you talk over it ⇒ {"barge_in"} ──▶  generation aborts, playback cancelled
```

### What makes it feel like a real call

| Behaviour | How |
|---|---|
| No dead air after answers | Reply streamed and spoken per sentence, not per reply |
| You just stop talking — no "send" button | 1.3s silence ends your turn (Space forces it early) |
| Interrupt the interviewer | Barge-in: sustained mic energy + non-echo speech aborts generation (Esc also works) |
| Spoken-sounding questions | Voice mode prompts the interviewer for short, plain-spoken questions — no markdown, no code blocks, no "write a function…" |
| Messy transcription tolerated | The interviewer is told answers arrive via speech recognition and to judge substance, not homophones or missing punctuation |
| Survives a dropped connection | Socket reconnects with backoff and replays the transcript — the interview resumes |
| Mic problems caught early | An audio pre-flight runs **before** the session starts, so the server-side clock never burns while you debug a dead mic |

### Latency: why the voice path is configured differently

Time-to-first-*word* is the whole game on a call. A pause that reads as "thinking" in a chat window reads as "the line dropped" out loud, and the candidate starts talking over it.

Current Claude models run **adaptive thinking when the `thinking` parameter is omitted**, and their thinking blocks stream with empty text — so the browser receives nothing at all for several seconds before the first spoken word. Measured on this project's gateway:

| Voice-turn config | TTFT |
|---|---|
| `claude-opus-4-8`, thinking left adaptive | 6.5–18 s |
| `claude-sonnet-5`, thinking left adaptive | ~6 s |
| `claude-sonnet-5`, `thinking: disabled` + `effort: low` | **2.3–4.3 s** |

So `make_llm(..., low_latency=True)` sends `thinking={"type": "disabled"}` and `reasoning_effort="low"` (langchain maps the latter to `output_config.effort`), and voice turns run on `VOICE_INTERVIEWER_MODEL` rather than `INTERVIEWER_MODEL`. Picking the next interview question needs no deep reasoning; **grading is untouched** — the evaluator still runs on `EVALUATOR_MODEL` with thinking on, so scores are unaffected.

Two things this had to survive:

- **Not every model accepts `thinking: disabled`.** Opus 4.8 returns a 400 telling you to use adaptive or explicitly-enabled thinking. The client learns that from the first rejection, remembers it process-wide, and retries without the flag — so pointing `VOICE_INTERVIEWER_MODEL` at such a model degrades to a slower call instead of a broken one.
- **The upstream API is not perfectly reliable.** It intermittently returns a gateway 5xx or a stream with no chunks at all. Because the candidate's answer is committed *before* generation starts, a bare error would leave them mid-conversation with no question and no way forward, so `run_turn` retries generation up to 3× — but **only while nothing has been spoken yet**, since a sentence already played cannot be un-played. After that point the partial reply is kept and persisted instead. `retry_test.py` pins down that boundary.

`ttft_bench.py` re-measures TTFT against the live API.

### The echo problem

On laptop speakers the mic hears the interviewer's own synthesized voice, transcribes it, and the interview starts interviewing itself — corrupting the transcript the evaluator scores. Three layers guard against it:

1. `getUserMedia({ echoCancellation, noiseSuppression, autoGainControl })` — browser AEC.
2. A **self-hear guard** (`voice/textMatch.js`): while TTS is speaking, recognized text that closely matches what we are saying is discarded.
3. Barge-in requires *both* real mic energy *and* text that fails the echo check, so the AI cannot interrupt itself.

Headphones still help, and the pre-flight says so.

### WebSocket protocol

`WS /ws/session/{session_id}` — additive; the REST contract below is unchanged.

**client → server:** `hello` · `user_turn {text}` · `barge_in` · `end` · `ping`
**server → client:** `state {status, remaining_seconds, transcript[]}` · `reply_start` · `reply_chunk {text, seq}` · `reply_end {full_text, ended, end_reason, …}` · `session_end {reason}` · `evaluating` · `result {…}` · `error {detail}` · `pong`

The server also runs a **timer watchdog** on the connection: when the deadline passes it closes the session, runs the evaluator, and pushes `session_end` → `evaluating` → `result` without the client polling. REST timer enforcement remains as the backstop for clients that never open a socket.

### Browser support

`SpeechRecognition` is **Chrome / Edge / Safari** only. Firefox has no support, so the UI detects it and offers the text interview instead. Mic permission denial, or a mic dying mid-interview, also falls back to text with the same session.

> **Privacy note:** Chrome's Web Speech implementation streams microphone audio to Google's servers for transcription. Our backend never receives audio, but that is worth flagging in a compliance review. Swapping in a self-hosted or paid STT/TTS provider is a contained change — the streaming seam (`llm/interviewer.astream_next_question` + `services/stream_service`) stays the same.

---

## API contract

Base URL: `http://<host>:8000`. All bodies are JSON.

> **Trust model (current):** the API validates payload shape only. Signature verification of the parent system's requests (e.g. HMAC on `user_id`) is a planned addition — mount this module behind your private network / gateway until then.

### 1. Start a session

`POST /session/start`

```json
{ "user_id": "u_12345", "skill_name": "Python Programming", "duration_minutes": 15, "voice": false }
```

`duration_minutes` optional (default 15, 1–120). `voice` optional (default `false`) — when `true`, the opening question is phrased to be spoken aloud. Existing callers that omit it get the previous text behaviour unchanged.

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
| `INTERVIEWER_MODEL` | `claude-opus-4-8` | Conversational interviewer model (text chat) |
| `VOICE_INTERVIEWER_MODEL` | `claude-sonnet-5` | Interviewer model for **voice** turns — latency-bound, see [Latency](#latency-why-the-voice-path-is-configured-differently). Set to `INTERVIEWER_MODEL`'s value to opt out |
| `EVALUATOR_MODEL` | `claude-opus-4-8` | Structured-output evaluator model (grading — never the voice model) |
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
                       #   + astream_next_question() for voice, + MarkerGuard
      evaluator.py     # strict structured-output chain (full rubric)
    routers/
      sessions.py      # /session/* endpoints
      skills.py        # /skills catalog CRUD
      voice_ws.py      # /ws/session/{id} — streamed turns + timer watchdog
    services/
      session_service.py  # lifecycle, server-side timer, evaluation trigger
      stream_service.py   # async turn orchestration, sentence chunking
  ws_test.py           # end-to-end test over the WebSocket (no mic needed)
  e2e_test.py          # end-to-end test over REST
frontend/
  src/
    App.jsx            # phase routing: start → miccheck → interview → result
    StartScreen        # (in App.jsx) user/skill/duration/mode picker
    MicCheck.jsx       # audio pre-flight, runs BEFORE the timer starts
    VoiceScreen.jsx    # the call UI: orb, live captions, barge-in, transcript
    ChatScreen.jsx     # original text chat (fallback, REST-driven)
    components.jsx     # TimerBadge, Bubble, TypingDots, ResultCard (shared)
    api.js             # thin fetch wrapper + wsUrl()
    useCountdown.js    # server-synced countdown hook
    voice/
      useSpeechRecognition.js  # STT + silence-based turn detection + restart loop
      useSpeechSynthesis.js    # queued TTS, voice picker, Chrome keepalive
      useMicLevel.js           # amplitude meter + echo-cancelled getUserMedia
      useInterviewSocket.js    # WS client, reconnect + resume
      textMatch.js             # self-hear / echo guard
      textMatch.test.mjs       # echo-guard tests (node, no DOM)
```

## Tests

```bash
cd backend
.venv/Scripts/python.exe e2e_test.py     # REST path: start → turns → end → result
.venv/Scripts/python.exe ws_test.py      # voice path over the WebSocket, no mic needed
.venv/Scripts/python.exe retry_test.py   # turn-retry boundary (no network, no DB)
cd ../frontend && node src/voice/textMatch.test.mjs   # echo-guard logic
```

`ws_test.py` asserts the things that break silently: that streamed sentences arrive, that the `[SUFFICIENT]` marker and markdown never reach the speech synthesizer, and that **candidate answers are actually persisted** (a missing commit once produced a transcript of interviewer questions only, which the evaluator scored 0).

`retry_test.py` covers the opposite failure: that a flaky upstream is retried silently, that retrying *stops* the moment a sentence has been spoken, and that a failed attempt's half-finished sentence never prefixes the retry.

## Notes & known limitations

- Evaluation runs synchronously in the request/turn that ends the session (a few seconds). For production scale, move `_finalize`'s evaluator call to a background task/queue.
- No parent-system signature verification yet (payload shape validation only).
- CORS is `*` for dev — restrict to the parent site's origin before deploying.
- **Voice is Chrome/Edge/Safari only**, and browser TTS voice quality varies by OS — it is noticeably more synthetic than a paid provider. This is the trade-off for zero cost and zero keys.
- `stream_usage=False` is set on the streaming interviewer LLM to dodge an upstream bug: `langchain-anthropic` (through 1.5.2) crashes on the final `message_delta` event with `'dict' object has no attribute 'model_dump'` when paired with `anthropic` 0.120. See the comment in `llm/client.py`; revert once fixed upstream.
- The text-chat path still uses single-shot REST responses; only voice streams.
