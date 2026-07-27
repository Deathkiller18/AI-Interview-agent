"""End-to-end smoke test: start -> chat turns -> end early -> result.

Run: .venv/Scripts/python.exe e2e_test.py  (backend must be running on :8000)
"""
import json
import time
import urllib.request

BASE = "http://localhost:8000"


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
    "def f(items=[]) creates the list once at definition time, so calls share it and appends "
    "accumulate. Fix: default to None and create a fresh list inside the function.",

    "A generator produces values lazily with yield, keeping only one item in memory, "
    "which is great for large or infinite streams. A list comprehension materializes "
    "everything up front. I once replaced a list comprehension reading a 2GB log file "
    "with a generator pipeline and memory dropped from gigabytes to megabytes.",

    "The GIL means only one thread executes Python bytecode at a time, so threads don't "
    "help CPU-bound work — use multiprocessing for that. Threads still help I/O-bound work "
    "because the GIL is released during blocking I/O. asyncio is single-threaded cooperative "
    "concurrency, best for lots of concurrent network calls.",

    "I use pytest with fixtures for setup, parametrize for table-driven cases, and "
    "unittest.mock or monkeypatch to isolate external services. I also add type hints and "
    "run mypy plus ruff in CI to catch issues before review.",
]

print("=== 1. start session ===")
s = call("POST", "/session/start", {
    "user_id": "e2e-user-2",
    "skill_name": "Python Programming",
    "duration_minutes": 10,
})
sid = s["session_id"]
print("session:", sid)
print("Q1:", s["opening_question"][:160])

ended = False
for i, answer in enumerate(ANSWERS, 1):
    print(f"\n=== 2.{i} candidate answers ===")
    r = call("POST", f"/session/{sid}/message", {"message": answer})
    print(f"remaining={r['remaining_seconds']}s  q={r['question_count']}  ended={r['ended']} ({r['end_reason']})")
    if r["reply"]:
        print("interviewer:", r["reply"][:180])
    if r["ended"]:
        ended = True
        break

if not ended:
    print("\n=== 3. end early ===")
    state = call("POST", f"/session/{sid}/end")
    print("status after end:", state["status"])

print("\n=== 4. fetch result ===")
for _ in range(30):
    result = call("GET", f"/session/{sid}/result")
    if result["status"] == "completed":
        break
    time.sleep(2)

print(json.dumps(result, indent=2))
assert result["status"] == "completed", "evaluation did not complete"
assert isinstance(result["score"], int) and 0 <= result["score"] <= 100
print("\nE2E TEST PASSED")
