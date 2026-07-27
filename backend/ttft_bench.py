import asyncio, time
from app.llm.interviewer import astream_next_question

RUBRIC = {"topics": [
    {"name": "Generators", "depth": "intermediate", "description": "lazy iteration"},
    {"name": "Asyncio", "depth": "advanced", "description": "event loop, tasks"},
]}
HISTORY = [
    {"role": "interviewer", "content": "Hi! Can you tell me the difference between a list and a generator?"},
    {"role": "candidate", "content": "a list holds everything in memory a generator yields lazily one at a time so its better for huge files"},
]

async def one(low):
    t0 = time.perf_counter()
    ttft, out = None, []
    async for chunk, _ in astream_next_question("Python", RUBRIC, HISTORY, 1, voice_mode=low):
        if chunk and ttft is None:
            ttft = time.perf_counter() - t0
        out.append(chunk)
    return ttft, time.perf_counter() - t0, "".join(out).strip()

async def main():
    for label, voice in (("voice (thinking off, effort low)", True),):
        for i in range(3):
            ttft, total, text = await one(voice)
            print(f"{label} run{i+1}: TTFT {ttft:.2f}s  total {total:.2f}s")
            if i == 0:
                print("   reply:", text[:140])

asyncio.run(main())
