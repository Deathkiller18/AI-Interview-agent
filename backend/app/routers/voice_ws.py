"""WebSocket transport for the voice interview.

This is purely additive -- the REST contract the parent website integrates with
(`/session/start`, `/message`, `/{id}`, `/end`, `/result`) is unchanged, and the
text-chat UI still uses it. The socket exists so the interviewer's reply can be
streamed sentence-by-sentence to the browser's speech synthesizer instead of
arriving in one 2-4 second lump.

No audio crosses this socket. Speech recognition and synthesis both run in the
browser (Web Speech API), so what travels here is plain text.

Protocol
--------
client -> server
    {"type": "hello"}                     re-send state (also sent on connect)
    {"type": "user_turn", "text": "..."}  candidate's finalized answer
    {"type": "barge_in"}                  candidate talked over the AI; stop generating
    {"type": "end"}                       end the interview early
    {"type": "ping"}

server -> client
    {"type": "state", ...}                status + remaining_seconds + full transcript
    {"type": "reply_start"}
    {"type": "reply_chunk", "text", "seq"}   one speakable sentence
    {"type": "reply_end", "full_text", "ended", "end_reason", ...}
    {"type": "session_end", "reason"}     pushed by the server-side timer
    {"type": "evaluating"}                evaluator is running
    {"type": "result", ...}               the verification verdict
    {"type": "error", "detail"}
    {"type": "pong"}
"""
import asyncio
import contextlib

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool

from ..services import stream_service

router = APIRouter(tags=["voice"])

# How often the timer watchdog re-checks the deadline.
_TICK_SECONDS = 1.0


@router.websocket("/ws/session/{session_id}")
async def interview_socket(ws: WebSocket, session_id: str):
    await ws.accept()

    state = await run_in_threadpool(stream_service.load_state, session_id)
    if state is None:
        await ws.send_json({"type": "error", "detail": "Session not found"})
        await ws.close(code=4404)
        return

    # Serializes sends between the receive loop, the turn task and the watchdog.
    send_lock = asyncio.Lock()

    async def send(msg: dict) -> None:
        async with send_lock:
            with contextlib.suppress(RuntimeError, WebSocketDisconnect):
                await ws.send_json(msg)

    await send({"type": "state", **state})

    # A session can already be over when the client connects (e.g. it expired
    # while disconnected, and load_state just closed it). Report and stop.
    if state["status"] != "active":
        await _push_result(send, session_id)
        await ws.close()
        return

    abort = asyncio.Event()
    turn_task: asyncio.Task | None = None
    finished = asyncio.Event()
    # Local mirror of the server deadline so the watchdog doesn't hit the DB
    # every second. The DB remains authoritative -- expire_if_due re-checks.
    deadline = asyncio.get_running_loop().time() + state["remaining_seconds"]

    async def run_turn_task(text: str) -> None:
        nonlocal deadline
        try:
            async for event in stream_service.run_turn(session_id, text, abort.is_set):
                if "remaining_seconds" in event:
                    deadline = (
                        asyncio.get_running_loop().time() + event["remaining_seconds"]
                    )
                await send(event)
                if event.get("ended"):
                    await _push_result(send, session_id)
                    finished.set()
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 - surface, don't kill the socket
            await send({"type": "error", "detail": f"Turn failed: {exc}"})

    async def watchdog() -> None:
        """Enforce the deadline server-side and push the result when time is up.

        The REST endpoints enforce the timer too; this just means a connected
        client learns about it immediately instead of on its next poll.
        """
        nonlocal deadline
        while not finished.is_set():
            await asyncio.sleep(_TICK_SECONDS)
            if asyncio.get_running_loop().time() < deadline:
                continue

            # Local clock says we're done -- confirm against the DB before
            # telling the candidate their interview is over.
            fresh = await run_in_threadpool(stream_service.load_state, session_id)
            if fresh is None:
                return
            if fresh["status"] == "active" and fresh["remaining_seconds"] > 0:
                deadline = (
                    asyncio.get_running_loop().time() + fresh["remaining_seconds"]
                )
                continue

            if turn_task and not turn_task.done():
                turn_task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await turn_task

            await send({"type": "session_end", "reason": "time_up"})
            await send({"type": "evaluating"})
            # force_end_session runs the evaluator synchronously; keep it off
            # the event loop.
            await run_in_threadpool(stream_service.expire_if_due, session_id)
            await _push_result(send, session_id)
            finished.set()
            return

    watchdog_task = asyncio.create_task(watchdog())

    try:
        while not finished.is_set():
            msg = await ws.receive_json()
            kind = msg.get("type")

            if kind == "ping":
                await send({"type": "pong"})

            elif kind == "hello":
                fresh = await run_in_threadpool(stream_service.load_state, session_id)
                if fresh:
                    await send({"type": "state", **fresh})

            elif kind == "barge_in":
                # Candidate started speaking over the AI: stop generating. The
                # browser cancels playback locally, so this only has to stop
                # the server-side stream.
                abort.set()

            elif kind == "user_turn":
                text = (msg.get("text") or "").strip()
                if not text:
                    continue
                if turn_task and not turn_task.done():
                    await send(
                        {"type": "error", "detail": "A turn is already in progress"}
                    )
                    continue
                abort.clear()
                turn_task = asyncio.create_task(run_turn_task(text))

            elif kind == "end":
                if turn_task and not turn_task.done():
                    turn_task.cancel()
                    with contextlib.suppress(asyncio.CancelledError):
                        await turn_task
                await send({"type": "session_end", "reason": "ended_by_user"})
                await send({"type": "evaluating"})
                await run_in_threadpool(
                    stream_service.end_session_now, session_id, "ended_by_user"
                )
                await _push_result(send, session_id)
                finished.set()

            else:
                await send({"type": "error", "detail": f"Unknown message: {kind!r}"})

    except (WebSocketDisconnect, RuntimeError):
        pass
    except Exception as exc:  # noqa: BLE001
        await send({"type": "error", "detail": str(exc)})
    finally:
        for task in (turn_task, watchdog_task):
            if task and not task.done():
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError, Exception):
                    await task
        with contextlib.suppress(RuntimeError, WebSocketDisconnect):
            await ws.close()


async def _push_result(send, session_id: str) -> None:
    """Send the verification verdict (or an `evaluating` placeholder)."""
    result = await run_in_threadpool(stream_service.load_result, session_id)
    if result is None:
        return
    if result.get("score") is None:
        await send({"type": "evaluating"})
        return
    await send({"type": "result", **result})
