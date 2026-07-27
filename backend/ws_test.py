"""End-to-end smoke test for the voice WebSocket transport.

Drives a full interview over /ws/session/{id} with scripted text turns -- the
same path the browser uses, minus the microphone. Verifies that the
interviewer's reply arrives as streamed sentences, that the [SUFFICIENT] marker
never leaks into a spoken chunk, and that a verification result comes back.

Run: .venv/Scripts/python.exe ws_test.py   (backend must be running on :8000)
"""
import asyncio
import json
import time
import urllib.request

import websockets

BASE = "http://localhost:8000"
WS_BASE = "ws://localhost:8000"


def call(method: str, path: str, body: dict | None = None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        f"{BASE}{path}", data=data, method=method,
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req) as resp:
        return json.loads(resp.read())


ANSWERS = [
    "Mutable types like lists, dicts and sets can be changed in place; immutable types "
    "like tuples, strings and ints cannot. The classic bug is a mutable default argument: "
    "def f(items=[]) creates the list once at definition time, so calls share it.",

    "A generator produces values lazily with yield, keeping one item in memory, which is "
    "great for large streams. I replaced a list comprehension reading a 2GB log file with "
    "a generator pipeline and memory dropped from gigabytes to megabytes.",

    "The GIL means only one thread executes Python bytecode at a time, so threads don't "
    "help CPU-bound work -- use multiprocessing. Threads still help I/O-bound work because "
    "the GIL is released during blocking I/O. asyncio is cooperative concurrency.",

    "I use pytest with fixtures for setup, parametrize for table-driven cases, and "
    "monkeypatch to isolate external services. I run mypy and ruff in CI.",

    "Decorators wrap a function to add behaviour without changing its body. I use "
    "functools.wraps to preserve metadata, and I've written retry and timing decorators.",
]


async def main():
    print("=== 1. start session (REST) ===")
    s = call("POST", "/session/start", {
        "user_id": "ws-test-user",
        "skill_name": "Python Programming",
        "duration_minutes": 10,
        "voice": True,
    })
    sid = s["session_id"]
    print("session:", sid)
    print("Q1:", s["opening_question"][:140])

    result = None
    total_chunks = 0
    turns_sent = 0

    async with websockets.connect(f"{WS_BASE}/ws/session/{sid}", max_size=2**22) as ws:
        state = json.loads(await ws.recv())
        assert state["type"] == "state", state
        print(f"\nconnected: status={state['status']} "
              f"remaining={state['remaining_seconds']}s "
              f"transcript={len(state['transcript'])} msgs")

        for i, answer in enumerate(ANSWERS, 1):
            print(f"\n=== 2.{i} candidate answers over socket ===")
            await ws.send(json.dumps({"type": "user_turn", "text": answer}))
            turns_sent += 1

            chunks, ended, t0, first_chunk_at = [], False, time.perf_counter(), None
            while True:
                evt = json.loads(await asyncio.wait_for(ws.recv(), timeout=120))
                kind = evt["type"]

                if kind == "reply_start":
                    pass
                elif kind == "reply_chunk":
                    if first_chunk_at is None:
                        first_chunk_at = time.perf_counter() - t0
                    chunks.append(evt["text"])
                    # This is the whole point of streaming: TTS speaks this now.
                    assert "[SUFFICIENT" not in evt["text"], f"marker leaked: {evt['text']!r}"
                    # Anything a speech synthesizer would read out literally.
                    for bad in ("```", "**", "* ", "# "):
                        assert bad not in evt["text"], (
                            f"markdown {bad!r} would be spoken aloud: {evt['text']!r}"
                        )
                    print(f"   chunk[{evt['seq']}] {evt['text'][:90]}")
                elif kind == "reply_end":
                    ended = evt["ended"]
                    print(f"   -> {len(chunks)} sentence(s), "
                          f"first in {first_chunk_at:.2f}s, "
                          f"q={evt['question_count']} remaining={evt['remaining_seconds']}s "
                          f"ended={ended} ({evt['end_reason']})")
                    total_chunks += len(chunks)
                    break
                elif kind == "evaluating":
                    print("   evaluating...")
                elif kind == "result":
                    result = evt
                    break
                elif kind == "error":
                    raise AssertionError(f"server error: {evt['detail']}")

            assert chunks, "no streamed sentences received"
            if ended:
                break

        # Interviewer didn't stop on its own -> end early over the socket.
        if result is None:
            print("\n=== 3. end early over socket ===")
            await ws.send(json.dumps({"type": "end"}))

        while result is None:
            evt = json.loads(await asyncio.wait_for(ws.recv(), timeout=180))
            if evt["type"] == "result":
                result = evt
            elif evt["type"] in ("session_end", "evaluating"):
                print(f"   {evt['type']}", evt.get("reason", ""))
            elif evt["type"] == "error":
                raise AssertionError(f"server error: {evt['detail']}")

    print("\n=== 4. result pushed over socket ===")
    print(json.dumps({k: v for k, v in result.items() if k != "type"}, indent=2)[:900])

    assert result["status"] == "completed", result["status"]
    assert isinstance(result["score"], int) and 0 <= result["score"] <= 100
    assert total_chunks > 0

    # The transcript must contain what was actually streamed, with no marker.
    final = call("GET", f"/session/{sid}")
    joined = " ".join(m["content"] for m in final["transcript"])
    assert "[SUFFICIENT]" not in joined, "marker leaked into the stored transcript"

    # The candidate's answers must actually be persisted. Turns arrive over the
    # socket across two separate DB sessions, so a missing commit silently
    # yields a transcript of interviewer questions only -- and an evaluator that
    # scores 0 because it saw no answers.
    spoken = [m for m in final["transcript"] if m["role"] == "candidate"]
    assert len(spoken) == turns_sent, (
        f"candidate answers lost: sent {turns_sent}, stored {len(spoken)}"
    )
    assert ANSWERS[0][:40] in joined, "candidate answer text not stored verbatim"
    assert result["score"] > 0, f"scored {result['score']} despite substantive answers"

    print(f"\ntranscript: {len(final['transcript'])} messages "
          f"({len(spoken)} candidate answers persisted), "
          f"{total_chunks} streamed sentences, no marker leak")
    print("\nWS E2E TEST PASSED")


asyncio.run(main())
