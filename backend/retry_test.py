"""Turn-retry checks for the streaming path. No network, no DB.

The upstream API is not perfectly reliable -- it intermittently returns a
gateway 5xx or a stream that yields no chunks at all. In a text chat that is a
visible error the user can retry; in a live voice call it is dead air followed
by a broken interview, because the candidate's answer has already been
committed. run_turn therefore retries generation, but only while the candidate
has heard nothing. These checks pin down that boundary.

Run: python retry_test.py
"""
import asyncio

from app.services import stream_service as ss

BEGIN = {
    "ended": False,
    "reply_seq": 2,
    "skill_name": "Python",
    "rubric": {},
    "transcript": [],
    "question_count": 1,
}
TURN_END = {
    "ended": False,
    "end_reason": None,
    "status": "active",
    "remaining_seconds": 600,
    "question_count": 2,
}


async def collect(fail_times: int, chunks_before_failure: int = 0, abort: bool = False):
    """Run one turn against a fake stream; return (attempts_made, events)."""
    calls = {"n": 0}

    async def fake_stream(skill, rubric, history, question_count, voice_mode=True):
        calls["n"] += 1
        if calls["n"] <= fail_times:
            for i in range(chunks_before_failure):
                yield f"Partial sentence number {i}. ", False
            raise RuntimeError("No generation chunks were returned")
        yield "Okay, so what is a decorator? ", False
        yield "Walk me through it.", True
        yield "", True

    async def fake_threadpool(fn, *args):
        return dict(BEGIN) if fn is ss._begin_turn else dict(TURN_END)

    ss.astream_next_question = fake_stream
    ss.run_in_threadpool = fake_threadpool
    ss._RETRY_BACKOFF_SECONDS = 0.0

    events = []
    should_abort = (lambda: True) if abort else (lambda: False)
    async for event in ss.run_turn("sid", "my answer", should_abort):
        events.append(event)
    return calls["n"], events


def texts(events):
    return [e["text"] for e in events if e["type"] == "reply_chunk"]


async def main():
    # Transient failures are invisible to the candidate.
    n, ev = await collect(fail_times=2)
    assert n == 3, n
    assert "error" not in [e["type"] for e in ev], ev
    assert texts(ev) == ["Okay, so what is a decorator?", "Walk me through it."], texts(ev)

    # Exhausted retries report once and write no question to the transcript.
    n, ev = await collect(fail_times=99)
    assert n == ss._MAX_GENERATION_ATTEMPTS, n
    assert [e["type"] for e in ev] == ["reply_start", "error"], ev

    # Once a sentence has been spoken we must NOT retry -- the candidate would
    # hear the first half of the question twice. Keep the partial reply instead.
    n, ev = await collect(fail_times=99, chunks_before_failure=2)
    assert n == 1, f"retried after audio was already out ({n} attempts)"
    assert texts(ev) == ["Partial sentence number 0.", "Partial sentence number 1."]
    assert ev[-1]["type"] == "reply_end", ev[-1]

    # A failed attempt's half-finished sentence must not prefix the retry.
    _, ev = await collect(fail_times=1)
    assert not any("Partial" in t for t in texts(ev)), texts(ev)

    print("retry_test: all turn-retry checks passed")


if __name__ == "__main__":
    asyncio.run(main())
