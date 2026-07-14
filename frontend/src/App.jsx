import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { useCountdown, formatTime } from "./useCountdown";

// ---------- Small components ----------

function TimerBadge({ seconds }) {
  const danger = seconds <= 60;
  return (
    <div
      className={`px-4 py-1.5 rounded-full font-mono text-lg font-semibold tabular-nums ${
        danger ? "bg-red-100 text-red-700 animate-pulse" : "bg-slate-100 text-slate-700"
      }`}
    >
      ⏱ {formatTime(seconds)}
    </div>
  );
}

function Bubble({ role, content }) {
  const isInterviewer = role === "interviewer";
  return (
    <div className={`flex ${isInterviewer ? "justify-start" : "justify-end"}`}>
      <div
        className={`max-w-[75%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
          isInterviewer
            ? "bg-white border border-slate-200 text-slate-800 rounded-tl-sm"
            : "bg-blue-600 text-white rounded-tr-sm"
        }`}
      >
        {content}
      </div>
    </div>
  );
}

function TypingDots() {
  return (
    <div className="flex justify-start">
      <div className="bg-white border border-slate-200 rounded-2xl rounded-tl-sm px-4 py-3">
        <span className="inline-flex gap-1">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="w-2 h-2 bg-slate-400 rounded-full animate-bounce"
              style={{ animationDelay: `${i * 0.15}s` }}
            />
          ))}
        </span>
      </div>
    </div>
  );
}

function ResultCard({ result }) {
  if (result.status === "evaluating" || result.score == null) {
    return (
      <div className="text-center py-10">
        <div className="text-4xl mb-3 animate-spin inline-block">⚙️</div>
        <p className="text-slate-600 font-medium">Evaluating your interview…</p>
        <p className="text-slate-400 text-sm mt-1">This takes a few seconds.</p>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <div className="text-center">
        <div
          className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-sm font-semibold ${
            result.verified ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"
          }`}
        >
          {result.verified ? "✓ Skill Verified" : "✗ Not Verified"}
        </div>
        <div className="mt-4 text-5xl font-bold text-slate-800 tabular-nums">
          {result.score}
          <span className="text-2xl text-slate-400">/100</span>
        </div>
        <div className="text-sm text-slate-500 mt-1">
          Confidence: {Math.round(result.confidence * 100)}%
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <div className="bg-green-50 border border-green-100 rounded-xl p-4">
          <h3 className="font-semibold text-green-800 text-sm mb-2">Strengths</h3>
          <ul className="space-y-1.5 text-sm text-green-900">
            {(result.strengths || []).map((s, i) => (
              <li key={i} className="flex gap-2">
                <span>•</span>
                <span>{s}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="bg-amber-50 border border-amber-100 rounded-xl p-4">
          <h3 className="font-semibold text-amber-800 text-sm mb-2">Gaps</h3>
          <ul className="space-y-1.5 text-sm text-amber-900">
            {(result.gaps || []).map((g, i) => (
              <li key={i} className="flex gap-2">
                <span>•</span>
                <span>{g}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
        <h3 className="font-semibold text-slate-700 text-sm mb-2">Assessor reasoning</h3>
        <p className="text-sm text-slate-600 leading-relaxed">{result.reasoning}</p>
      </div>
    </div>
  );
}

// ---------- Screens ----------

function StartScreen({ onStart, busy, error }) {
  const [userId, setUserId] = useState("demo-user-1");
  const [skills, setSkills] = useState([]);
  const [skillName, setSkillName] = useState("");
  const [duration, setDuration] = useState(15);

  useEffect(() => {
    api.listSkills().then((list) => {
      setSkills(list);
      if (list.length) setSkillName(list[0].name);
    }).catch(() => {});
  }, []);

  return (
    <div className="max-w-md mx-auto mt-20 bg-white rounded-2xl shadow-lg border border-slate-200 p-8">
      <h1 className="text-2xl font-bold text-slate-800">AI Skills Verifier</h1>
      <p className="text-slate-500 text-sm mt-1 mb-6">
        A live AI interview to verify your skill level. (In production, user &
        skill come from the parent site.)
      </p>

      <label className="block text-sm font-medium text-slate-700 mb-1">User ID</label>
      <input
        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-blue-500"
        value={userId}
        onChange={(e) => setUserId(e.target.value)}
      />

      <label className="block text-sm font-medium text-slate-700 mb-1">Skill</label>
      <select
        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm mb-4 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
        value={skillName}
        onChange={(e) => setSkillName(e.target.value)}
      >
        {skills.map((s) => (
          <option key={s.id} value={s.name}>{s.name}</option>
        ))}
      </select>

      <label className="block text-sm font-medium text-slate-700 mb-1">
        Duration (minutes)
      </label>
      <input
        type="number"
        min="1"
        max="120"
        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm mb-6 focus:outline-none focus:ring-2 focus:ring-blue-500"
        value={duration}
        onChange={(e) => setDuration(Number(e.target.value))}
      />

      {error && <p className="text-red-600 text-sm mb-4">{error}</p>}

      <button
        disabled={busy || !skillName || !userId}
        onClick={() => onStart(userId, skillName, duration)}
        className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white font-semibold rounded-lg py-2.5 transition-colors"
      >
        {busy ? "Starting interview…" : "Start Interview"}
      </button>
    </div>
  );
}

export default function App() {
  const [phase, setPhase] = useState("start"); // start | interview | result
  const [session, setSession] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [remaining, setRemaining] = useState(0);
  const [result, setResult] = useState(null);
  const scrollRef = useRef(null);

  const seconds = useCountdown(remaining);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  const fetchResult = useCallback(async (sessionId) => {
    setPhase("result");
    // Poll until evaluation completes
    for (let i = 0; i < 60; i++) {
      const r = await api.getResult(sessionId);
      setResult(r);
      if (r.status === "completed") return;
      await new Promise((res) => setTimeout(res, 2000));
    }
  }, []);

  // When the local countdown hits zero mid-interview, ask the server
  // (server is authoritative — it closes and evaluates the session).
  useEffect(() => {
    if (phase !== "interview" || seconds > 0 || !session) return;
    (async () => {
      try {
        const state = await api.getSession(session.session_id);
        if (state.status !== "active") {
          setMessages((m) => [
            ...m,
            { role: "interviewer", content: "⏰ Time's up! Thanks for the conversation — evaluating your answers now." },
          ]);
          await fetchResult(session.session_id);
        } else {
          setRemaining(state.remaining_seconds); // clock drift — resync
        }
      } catch { /* ignore */ }
    })();
  }, [seconds, phase, session, fetchResult]);

  const start = async (userId, skillName, duration) => {
    setBusy(true);
    setError(null);
    try {
      const s = await api.startSession(userId, skillName, duration);
      setSession(s);
      setMessages([{ role: "interviewer", content: s.opening_question }]);
      setRemaining(s.remaining_seconds);
      setPhase("interview");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    const text = input.trim();
    if (!text || busy || !session) return;
    setInput("");
    setMessages((m) => [...m, { role: "candidate", content: text }]);
    setBusy(true);
    try {
      const res = await api.sendMessage(session.session_id, text);
      setRemaining(res.remaining_seconds);
      if (res.reply) {
        setMessages((m) => [...m, { role: "interviewer", content: res.reply }]);
      }
      if (res.ended) {
        await fetchResult(session.session_id);
      }
    } catch (e) {
      setError(e.message);
      // Session may have been closed server-side (e.g. timer) — check result
      try {
        const r = await api.getResult(session.session_id);
        if (r.status !== "active") await fetchResult(session.session_id);
      } catch { /* ignore */ }
    } finally {
      setBusy(false);
    }
  };

  if (phase === "start") {
    return (
      <div className="min-h-screen bg-slate-100">
        <StartScreen onStart={start} busy={busy} error={error} />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col">
      {/* Header */}
      <header className="bg-white border-b border-slate-200 px-6 py-3 flex items-center justify-between shadow-sm">
        <div>
          <h1 className="font-bold text-slate-800">
            {session?.skill_name} — Skill Verification Interview
          </h1>
          <p className="text-xs text-slate-400">Session {session?.session_id?.slice(0, 8)}</p>
        </div>
        <div className="flex items-center gap-3">
          {phase === "interview" && <TimerBadge seconds={seconds} />}
          {phase === "interview" && (
            <button
              onClick={async () => {
                await api.endSession(session.session_id);
                await fetchResult(session.session_id);
              }}
              className="text-sm text-slate-500 hover:text-red-600 border border-slate-300 rounded-lg px-3 py-1.5 transition-colors"
            >
              End early
            </button>
          )}
        </div>
      </header>

      {/* Body */}
      <main className="flex-1 overflow-hidden max-w-3xl w-full mx-auto flex flex-col p-4">
        {phase === "result" && result ? (
          <div className="bg-white rounded-2xl shadow border border-slate-200 p-8 mt-6 overflow-y-auto">
            <ResultCard result={result} />
          </div>
        ) : (
          <>
            <div ref={scrollRef} className="flex-1 overflow-y-auto space-y-4 py-4 pr-2">
              {messages.map((m, i) => (
                <Bubble key={i} role={m.role} content={m.content} />
              ))}
              {busy && <TypingDots />}
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-3 flex gap-3">
              <textarea
                rows={2}
                className="flex-1 resize-none text-sm px-2 py-1.5 focus:outline-none"
                placeholder="Type your answer… (Enter to send, Shift+Enter for newline)"
                value={input}
                disabled={busy}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
              />
              <button
                onClick={send}
                disabled={busy || !input.trim()}
                className="self-end bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white font-semibold rounded-xl px-5 py-2.5 text-sm transition-colors"
              >
                Send
              </button>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
