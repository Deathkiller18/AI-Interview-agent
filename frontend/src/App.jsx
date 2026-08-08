import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { useCountdown } from "./useCountdown";
import { ResultCard, TimerBadge } from "./components";
import ChatScreen from "./ChatScreen";
import MicCheck from "./MicCheck";
import VoiceScreen from "./VoiceScreen";
import { speechRecognitionSupported } from "./voice/useSpeechRecognition";
import { speechSynthesisSupported } from "./voice/useSpeechSynthesis";

const voiceSupported = speechRecognitionSupported && speechSynthesisSupported;

/** Group the catalog by `rubric.category` for the picker.
 * The category is presentation metadata carried inside the rubric rather than a
 * column, so a skill added through POST /skills without one still shows up. */
function byCategory(skills) {
  const groups = new Map();
  for (const s of skills) {
    const key = s.rubric?.category || "Other";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  return [...groups.entries()];
}

function StartScreen({ onStart, busy, error }) {
  const [userId, setUserId] = useState("demo-user-1");
  const [skills, setSkills] = useState([]);
  const [skillName, setSkillName] = useState("");
  const [duration, setDuration] = useState(15);
  const [mode, setMode] = useState(voiceSupported ? "voice" : "text");

  useEffect(() => {
    api
      .listSkills()
      .then((list) => {
        setSkills(list);
        if (list.length) setSkillName(list[0].name);
      })
      .catch(() => {});
  }, []);

  const selected = skills.find((s) => s.name === skillName);
  // Only the topic names — never the scoring criteria, which would tell the
  // candidate exactly what to perform.
  const topics = (selected?.rubric?.topics || []).map((t) => t.name);

  const ModeCard = ({ value, icon, title, subtitle, disabled }) => (
    <button
      type="button"
      disabled={disabled}
      onClick={() => setMode(value)}
      className={`flex-1 text-left border rounded-xl p-3 transition-colors ${
        mode === value
          ? "border-blue-500 bg-blue-50 ring-1 ring-blue-500"
          : "border-slate-300 hover:border-slate-400"
      } ${disabled ? "opacity-40 cursor-not-allowed" : ""}`}
    >
      <div className="text-lg">{icon}</div>
      <div className="text-sm font-semibold text-slate-800">{title}</div>
      <div className="text-xs text-slate-500">{subtitle}</div>
    </button>
  );

  return (
    <div className="max-w-md mx-auto mt-20 bg-white rounded-2xl shadow-lg border border-slate-200 p-8">
      <h1 className="text-2xl font-bold text-slate-800">AI Skills Verifier</h1>
      <p className="text-slate-500 text-sm mt-1 mb-6">
        A live AI interview to verify your skill level. (In production, user &amp; skill come from
        the parent site.)
      </p>

      <label className="block text-sm font-medium text-slate-700 mb-1">User ID</label>
      <input
        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-blue-500"
        value={userId}
        onChange={(e) => setUserId(e.target.value)}
      />

      <label className="block text-sm font-medium text-slate-700 mb-1">Skill</label>
      <select
        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
        value={skillName}
        onChange={(e) => setSkillName(e.target.value)}
      >
        {byCategory(skills).map(([category, group]) => (
          <optgroup key={category} label={category}>
            {group.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {topics.length > 0 && (
        <div className="mt-2 mb-4">
          <p className="text-xs text-slate-500 mb-1.5">You’ll be asked about</p>
          <div className="flex flex-wrap gap-1.5">
            {topics.map((t) => (
              <span
                key={t}
                className="text-[11px] leading-none bg-slate-100 text-slate-600 rounded-full px-2 py-1"
              >
                {t}
              </span>
            ))}
          </div>
        </div>
      )}
      {topics.length === 0 && <div className="mb-4" />}

      <label className="block text-sm font-medium text-slate-700 mb-1">Duration (minutes)</label>
      <input
        type="number"
        min="1"
        max="120"
        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-blue-500"
        value={duration}
        onChange={(e) => setDuration(Number(e.target.value))}
      />

      <label className="block text-sm font-medium text-slate-700 mb-1">Interview mode</label>
      <div className="flex gap-3 mb-2">
        <ModeCard
          value="voice"
          icon="🎤"
          title="Voice call"
          subtitle="Speak your answers"
          disabled={!voiceSupported}
        />
        <ModeCard value="text" icon="💬" title="Text chat" subtitle="Type your answers" />
      </div>
      {!voiceSupported && (
        <p className="text-xs text-amber-700 mb-4">
          Voice needs Chrome, Edge or Safari — this browser doesn’t support the Web Speech API.
        </p>
      )}
      <div className="mb-6" />

      {error && <p className="text-red-600 text-sm mb-4">{error}</p>}

      <button
        disabled={busy || !skillName || !userId}
        onClick={() => onStart(userId, skillName, duration, mode)}
        className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white font-semibold rounded-lg py-2.5 transition-colors"
      >
        {busy ? "Starting interview…" : mode === "voice" ? "Continue → audio check" : "Start Interview"}
      </button>
    </div>
  );
}

export default function App() {
  // start | miccheck | interview | result
  const [phase, setPhase] = useState("start");
  const [mode, setMode] = useState("text"); // voice | text
  const [pending, setPending] = useState(null); // form values held during miccheck
  const [session, setSession] = useState(null);
  const [messages, setMessages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [remaining, setRemaining] = useState(0);
  const [result, setResult] = useState(null);
  const [lang, setLang] = useState("en-IN");
  const [cameraEnabled, setCameraEnabled] = useState(false);

  const seconds = useCountdown(remaining);

  const fetchResult = useCallback(async (sessionId) => {
    setPhase("result");
    for (let i = 0; i < 60; i++) {
      const r = await api.getResult(sessionId);
      setResult(r);
      if (r.status === "completed") return;
      await new Promise((res) => setTimeout(res, 2000));
    }
  }, []);

  // Text mode polls the server when the local clock runs out. Voice mode gets a
  // pushed `session_end` over the socket instead, so it skips this.
  useEffect(() => {
    if (phase !== "interview" || mode !== "text" || seconds > 0 || !session) return;
    (async () => {
      try {
        const state = await api.getSession(session.session_id);
        if (state.status !== "active") {
          setMessages((m) => [
            ...m,
            {
              role: "interviewer",
              content: "⏰ Time's up! Thanks for the conversation — evaluating your answers now.",
            },
          ]);
          await fetchResult(session.session_id);
        } else {
          setRemaining(state.remaining_seconds);
        }
      } catch {
        /* ignore */
      }
    })();
  }, [seconds, phase, mode, session, fetchResult]);

  const beginSession = async (userId, skillName, duration, chosenMode) => {
    setBusy(true);
    setError(null);
    try {
      const s = await api.startSession(userId, skillName, duration, chosenMode === "voice");
      setSession(s);
      setMessages([{ role: "interviewer", content: s.opening_question }]);
      setRemaining(s.remaining_seconds);
      setMode(chosenMode);
      setPhase("interview");
    } catch (e) {
      setError(e.message);
      setPhase("start");
    } finally {
      setBusy(false);
    }
  };

  // Voice runs the audio pre-flight FIRST — the session (and its server-side
  // timer) must not start until we know the mic actually works.
  const onStart = (userId, skillName, duration, chosenMode) => {
    if (chosenMode === "voice") {
      setPending({ userId, skillName, duration });
      setPhase("miccheck");
      return;
    }
    beginSession(userId, skillName, duration, "text");
  };

  const sendText = async (text) => {
    setMessages((m) => [...m, { role: "candidate", content: text }]);
    setBusy(true);
    try {
      const res = await api.sendMessage(session.session_id, text);
      setRemaining(res.remaining_seconds);
      if (res.reply) setMessages((m) => [...m, { role: "interviewer", content: res.reply }]);
      if (res.ended) await fetchResult(session.session_id);
    } catch (e) {
      setError(e.message);
      try {
        const r = await api.getResult(session.session_id);
        if (r.status !== "active") await fetchResult(session.session_id);
      } catch {
        /* ignore */
      }
    } finally {
      setBusy(false);
    }
  };

  const endEarly = async () => {
    await api.endSession(session.session_id);
    await fetchResult(session.session_id);
  };

  if (phase === "start") {
    return (
      <div className="min-h-screen bg-slate-100">
        <StartScreen onStart={onStart} busy={busy} error={error} />
      </div>
    );
  }

  if (phase === "miccheck") {
    return (
      <div className="min-h-screen bg-slate-100">
        <MicCheck
          lang={lang}
          onLang={setLang}
          onBack={() => setPhase("start")}
          onReady={(camEnabled) => {
            setCameraEnabled(camEnabled);
            beginSession(pending.userId, pending.skillName, pending.duration, "voice");
          }}
          onUseText={() =>
            beginSession(pending.userId, pending.skillName, pending.duration, "text")
          }
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-6 py-3 flex items-center justify-between shadow-sm">
        <div>
          <h1 className="font-bold text-slate-800">
            {session?.skill_name} — {mode === "voice" ? "Voice" : "Skill Verification"} Interview
          </h1>
          <p className="text-xs text-slate-400">Session {session?.session_id?.slice(0, 8)}</p>
        </div>
        <div className="flex items-center gap-3">
          {phase === "interview" && <TimerBadge seconds={seconds} />}
          {phase === "interview" && (
            <button
              onClick={endEarly}
              className="text-sm text-slate-500 hover:text-red-600 border border-slate-300 rounded-lg px-3 py-1.5 transition-colors"
            >
              End early
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 overflow-hidden max-w-3xl w-full mx-auto flex flex-col p-4">
        {phase === "result" && result ? (
          <div className="bg-white rounded-2xl shadow border border-slate-200 p-8 mt-6 overflow-y-auto">
            <ResultCard result={result} />
          </div>
        ) : mode === "voice" ? (
          <VoiceScreen
            sessionId={session.session_id}
            lang={lang}
            cameraEnabled={cameraEnabled}
            onRemaining={setRemaining}
            onTranscript={(m) => setMessages((prev) => [...prev, m])}
            onEnded={(r) => {
              setResult(r);
              setPhase("result");
              if (r.status !== "completed") fetchResult(session.session_id);
            }}
            onFallbackToText={() => setMode("text")}
          />
        ) : (
          <ChatScreen messages={messages} busy={busy} onSend={sendText} />
        )}
      </main>
    </div>
  );
}
