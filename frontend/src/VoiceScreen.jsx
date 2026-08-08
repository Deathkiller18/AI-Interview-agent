import { useCallback, useEffect, useRef, useState } from "react";
import { useInterviewSocket } from "./voice/useInterviewSocket";
import { useMicLevel } from "./voice/useMicLevel";
import { useSpeechRecognition } from "./voice/useSpeechRecognition";
import { useSpeechSynthesis } from "./voice/useSpeechSynthesis";
import { useCamera } from "./voice/useCamera";
import { looksLikeEcho, stripEcho } from "./voice/textMatch";
import { GREETING, NUDGE, acknowledgement, classifyReadiness } from "./voice/warmup";

/** Pulsing orb: driven by real mic amplitude while listening, or a breathing
 *  animation while the AI talks. The thin ring shows end-of-turn countdown. */
function Orb({ mode, level, progress }) {
  const scale = mode === "listening" ? 1 + level * 0.5 : 1;
  const palette = {
    listening: "from-blue-400 to-blue-600",
    speaking:  "from-violet-400 to-violet-600",
    thinking:  "from-slate-400 to-slate-600",
    idle:      "from-slate-500 to-slate-700",
  }[mode] || "from-slate-500 to-slate-700";

  const RING = 50;
  const circumference = 2 * Math.PI * RING;

  return (
    <div className="relative grid place-items-center" style={{ width: 128, height: 128 }}>
      {mode === "listening" && (
        <div
          className="absolute rounded-full bg-blue-400/20 transition-transform duration-75"
          style={{ width: 128, height: 128, transform: `scale(${0.7 + level * 0.9})` }}
        />
      )}
      <div
        className={`absolute rounded-full bg-gradient-to-br ${palette} ${
          mode === "speaking" ? "animate-pulse" : ""
        } transition-transform duration-100 shadow-xl`}
        style={{ width: 80, height: 80, transform: `scale(${scale})` }}
      />
      {mode === "listening" && progress > 0.08 && (
        <svg className="absolute -rotate-90" width={120} height={120}>
          <circle cx={60} cy={60} r={RING} fill="none" stroke="currentColor"
            strokeWidth={3} className="text-blue-400/70" strokeLinecap="round"
            strokeDasharray={circumference} strokeDashoffset={circumference * (1 - progress)} />
        </svg>
      )}
      <div className="absolute text-3xl select-none pointer-events-none">
        {mode === "speaking" ? "🔊" : mode === "thinking" ? "···" : "🎤"}
      </div>
    </div>
  );
}

/** The AI interviewer's "video" tile — avatar + orb + status. */
function AiTile({ mode, level, progress, currentQuestion, inWarmup }) {
  return (
    <div className="relative flex-1 min-w-0 bg-slate-800 rounded-2xl overflow-hidden flex flex-col items-center justify-center gap-3 p-6 min-h-[260px]">
      {/* Subtle gradient overlay */}
      <div className="absolute inset-0 bg-gradient-to-b from-slate-700/30 to-slate-900/60 pointer-events-none" />

      {inWarmup && (
        <div className="absolute top-3 left-3 text-[10px] bg-violet-600/80 text-white rounded-full px-2 py-0.5 z-10">
          warm-up (not scored)
        </div>
      )}

      <Orb mode={mode} level={level} progress={progress} />

      <div className="z-10 text-center">
        <div className="text-white font-semibold text-sm">Alex</div>
        <div className="text-slate-400 text-xs mt-0.5">AI Interviewer</div>
      </div>

      {currentQuestion && (
        <div className="z-10 max-w-xs text-center text-sm text-slate-200 leading-relaxed px-2 line-clamp-3">
          "{currentQuestion}"
        </div>
      )}

      {/* Speaking / listening / thinking status badge */}
      <div className={`z-10 text-xs font-medium px-3 py-1 rounded-full ${
        mode === "speaking"  ? "bg-violet-600/80 text-white" :
        mode === "listening" ? "bg-blue-600/80 text-white"   :
        mode === "thinking"  ? "bg-slate-600 text-slate-300" :
        "bg-slate-700 text-slate-400"
      }`}>
        {mode === "speaking" ? "Speaking…" :
         mode === "listening" ? "Listening" :
         mode === "thinking"  ? "Thinking…" :
         mode === "connecting" ? "Connecting…" :
         mode === "ended" ? "Interview ended" : "Idle"}
      </div>

      {/* Name badge at bottom */}
      <div className="absolute bottom-3 left-3 text-xs bg-black/50 text-white rounded px-2 py-0.5">
        Alex · AI Interviewer
      </div>
    </div>
  );
}

/** The user's "video" tile — webcam feed or a fallback avatar. */
function UserTile({ cam, micLevel, muted }) {
  return (
    <div className="relative w-72 flex-shrink-0 bg-slate-800 rounded-2xl overflow-hidden min-h-[200px]">
      {cam.active ? (
        <video
          ref={cam.attach}
          autoPlay
          muted
          playsInline
          className="w-full h-full object-cover scale-x-[-1]"
        />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
          <div className="w-16 h-16 rounded-full bg-slate-600 flex items-center justify-center text-2xl">
            👤
          </div>
          <div className="text-slate-400 text-xs">Camera off</div>
        </div>
      )}

      {/* Mic level indicator */}
      <div className="absolute bottom-3 left-3 flex items-center gap-1.5">
        <div className={`w-2 h-2 rounded-full ${
          muted ? "bg-red-500" : micLevel > 0.05 ? "bg-green-400 animate-pulse" : "bg-slate-500"
        }`} />
        <span className="text-[10px] text-white/70">{muted ? "Muted" : "You"}</span>
      </div>

      {/* Name badge */}
      <div className="absolute bottom-3 right-3 text-xs bg-black/50 text-white rounded px-2 py-0.5">
        You
      </div>
    </div>
  );
}

/** Bottom control bar — mic, camera, transcript, end call. */
function ControlBar({ muted, onMute, cameraEnabled, onCamera, onFlush, flushDisabled,
                      onTranscript, onFallbackToText, onEndEarly, inWarmup, onReady, onBargein }) {
  return (
    <div className="flex items-center justify-center gap-3 py-4 flex-wrap">
      {inWarmup && (
        <button onClick={onReady}
          className="text-sm bg-violet-600 hover:bg-violet-700 text-white font-semibold rounded-full px-5 py-2 shadow">
          I'm ready →
        </button>
      )}
      <CtrlBtn onClick={onMute} active={muted} danger={muted} label={muted ? "🔇 Unmute" : "🎤 Mute"} />
      <CtrlBtn onClick={onCamera} active={cameraEnabled} label={cameraEnabled ? "📷 Cam on" : "📷 Cam off"} />
      <CtrlBtn onClick={onFlush} disabled={flushDisabled} label="Send ⏎" />
      <CtrlBtn onClick={onTranscript} label="📜 Transcript" />
      <CtrlBtn onClick={onFallbackToText} label="⌨ Type" />
      <button onClick={onEndEarly}
        className="text-sm bg-red-600 hover:bg-red-700 text-white font-semibold rounded-full px-5 py-2 shadow transition-colors">
        🚪 End
      </button>
    </div>
  );
}

function CtrlBtn({ onClick, label, active, danger, disabled }) {
  return (
    <button onClick={onClick} disabled={disabled}
      className={`text-sm rounded-full px-4 py-2 font-medium transition-colors border shadow-sm disabled:opacity-40 ${
        danger   ? "bg-red-900/60 border-red-700 text-red-300 hover:bg-red-800/60" :
        active   ? "bg-slate-600 border-slate-500 text-white hover:bg-slate-500" :
        "bg-slate-700/80 border-slate-600 text-slate-200 hover:bg-slate-600"
      }`}>
      {label}
    </button>
  );
}

const NUDGE_AFTER_MS      = 13000;
const AUTO_START_AFTER_MS = 27000;
const GREETING_TIMEOUT_MS = 25000;

export default function VoiceScreen({
  sessionId, lang, onTranscript, onEnded, onRemaining, onFallbackToText,
  cameraEnabled: initialCameraEnabled = false,
}) {
  const [mode, setMode] = useState("connecting");
  const [turns, setTurns] = useState([]);
  const [liveCaption, setLiveCaption] = useState("");
  const [currentQuestion, setCurrentQuestion] = useState("");
  const [showTranscript, setShowTranscript] = useState(false);
  const [muted, setMuted] = useState(false);
  const [notice, setNotice] = useState(null);
  const [camOn, setCamOn] = useState(initialCameraEnabled);
  const [warmStage, setWarmStage] = useState("greeting");

  const mic = useMicLevel();
  const cam = useCamera();
  const modeRef = useRef(mode);
  useEffect(() => { modeRef.current = mode; }, [mode]);

  const sendRef           = useRef(null);
  const endedRef          = useRef(false);
  const inFlightRef       = useRef(false);
  const queuedTurnRef     = useRef(null);
  const warmRef           = useRef("greeting");
  const openingRef        = useRef("");
  const warmTimersRef     = useRef([]);
  const ackSeedRef        = useRef(0);
  const warmDeadlineRef   = useRef(null);
  const ttsRef            = useRef(null);
  const sttRef            = useRef(null);

  const setWarm = useCallback((stage) => {
    warmRef.current = stage;
    setWarmStage(stage);
  }, []);
  const clearWarmTimers = () => {
    warmTimersRef.current.forEach(clearTimeout);
    warmTimersRef.current = [];
  };

  const startInterviewNow = useCallback((kind) => {
    clearWarmTimers();
    if (warmRef.current === "starting" || warmRef.current === "done") return;
    setWarm("starting");
    setMode("speaking");
    const t = ttsRef.current;
    if (kind) t?.enqueue(acknowledgement(kind, ackSeedRef.current++));
    t?.enqueue(openingRef.current || "Let's begin.");
    t?.finishStream();
    setCurrentQuestion(openingRef.current);
  }, [setWarm]);

  const tts = useSpeechSynthesis({
    lang,
    onEnd: () => {
      if (endedRef.current) return;
      const pending = sttRef.current?.peek() || "";
      if (pending) {
        const kept = stripEcho(pending, tts.spokenRef.current);
        sttRef.current?.setBuffer(looksLikeEcho(kept, tts.spokenRef.current) ? "" : kept);
      }
      sttRef.current?.start();
      switch (warmRef.current) {
        case "greeting":
        case "reasking": {
          setWarm("waiting");
          setMode("listening");
          clearWarmTimers();
          const now = Date.now();
          if (!warmDeadlineRef.current) {
            warmDeadlineRef.current = { nudgeAt: now + NUDGE_AFTER_MS, autoAt: now + AUTO_START_AFTER_MS };
          }
          const { nudgeAt, autoAt } = warmDeadlineRef.current;
          if (nudgeAt > now) {
            warmTimersRef.current.push(setTimeout(() => {
              if (warmRef.current !== "waiting") return;
              setMode("speaking"); setWarm("reasking");
              NUDGE.forEach((line) => tts.enqueue(line));
              tts.finishStream();
            }, nudgeAt - now));
          }
          warmTimersRef.current.push(setTimeout(() => {
            if (warmRef.current !== "waiting") return;
            startInterviewNow("unclear");
          }, Math.max(0, autoAt - now)));
          return;
        }
        case "starting": setWarm("done"); break;
        default: break;
      }
      setMode("listening");
    },
  });
  ttsRef.current = tts;

  const shouldAccept = useCallback((text) => {
    if (modeRef.current === "speaking" && looksLikeEcho(text, tts.spokenRef.current)) return false;
    return true;
  }, [tts.spokenRef]);

  const handleWarmupTurn = useCallback((text) => {
    clearWarmTimers();
    const kind = classifyReadiness(text);
    if (kind === "not-ready") {
      setMode("speaking"); setWarm("reasking");
      warmDeadlineRef.current = null;
      tts.enqueue(acknowledgement(kind, ackSeedRef.current++));
      tts.finishStream();
      return;
    }
    startInterviewNow(kind);
  }, [setWarm, startInterviewNow, tts]);

  const submitTurn = useCallback((text) => {
    if (endedRef.current) return;
    if (warmRef.current !== "done") {
      setLiveCaption("");
      if (warmRef.current === "waiting") handleWarmupTurn(text);
      return;
    }
    if (inFlightRef.current) {
      queuedTurnRef.current = queuedTurnRef.current ? `${queuedTurnRef.current} ${text}` : text;
      setLiveCaption("");
      return;
    }
    setTurns((t) => [...t, { role: "candidate", content: text }]);
    onTranscript?.({ role: "candidate", content: text });
    setLiveCaption("");
    setMode("thinking");
    inFlightRef.current = true;
    sendRef.current?.({ type: "user_turn", text });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onTranscript, handleWarmupTurn]);

  const stt = useSpeechRecognition({
    lang,
    silenceMs:        warmStage === "done" ? 2200 : 1100,
    incompleteBonusMs:warmStage === "done" ? 1400 : 500,
    dropFiller:       warmStage === "done",
    getLevel:         () => mic.levelRef.current,
    shouldAccept,
    onTurn: submitTurn,
    onSpeechStart: (text) => {
      setLiveCaption(text);
      if (
        modeRef.current === "speaking" &&
        mic.levelRef.current > 0.18 &&
        !looksLikeEcho(text, tts.spokenRef.current)
      ) {
        if (warmRef.current !== "done") {
          if (warmRef.current === "starting") return;
          tts.cancel(); clearWarmTimers(); setWarm("waiting"); setMode("listening");
          return;
        }
        tts.cancel();
        sendRef.current?.({ type: "barge_in" });
        setMode("listening");
      }
    },
  });
  sttRef.current = stt;

  const handleMessage = useCallback((msg) => {
    switch (msg.type) {
      case "state": {
        onRemaining?.(msg.remaining_seconds);
        if (msg.transcript?.length) {
          setTurns(msg.transcript);
          const lastQ = [...msg.transcript].reverse().find((m) => m.role === "interviewer");
          if (lastQ) setCurrentQuestion(lastQ.content);
        }
        if (msg.status !== "active") { endedRef.current = true; setMode("ended"); return; }
        const answered = (msg.transcript || []).some((m) => m.role === "candidate");
        if (!answered && msg.transcript?.length === 1 && warmRef.current === "greeting") {
          openingRef.current = msg.transcript[0].content;
          setCurrentQuestion("");
          setMode("speaking");
          stt.start();
          GREETING.forEach((line) => tts.enqueue(line));
          tts.finishStream();
          warmTimersRef.current.push(setTimeout(() => {
            if (warmRef.current === "greeting") startInterviewNow("unclear");
          }, GREETING_TIMEOUT_MS));
        } else if (modeRef.current === "connecting") {
          setWarm("done"); setMode("listening"); stt.start();
        }
        break;
      }
      case "reply_start":
        setCurrentQuestion(""); setMode("speaking"); stt.discard(); stt.start(); break;
      case "reply_chunk":
        setCurrentQuestion((q) => `${q} ${msg.text}`.trim()); tts.enqueue(msg.text); break;
      case "reply_end": {
        onRemaining?.(msg.remaining_seconds);
        inFlightRef.current = false;
        if (msg.full_text) {
          setTurns((t) => [...t, { role: "interviewer", content: msg.full_text }]);
          onTranscript?.({ role: "interviewer", content: msg.full_text });
        }
        if (msg.ended) { endedRef.current = true; queuedTurnRef.current = null; stt.stop(); }
        tts.finishStream();
        const queued = queuedTurnRef.current;
        if (queued && !msg.ended) { queuedTurnRef.current = null; submitTurn(queued); }
        break;
      }
      case "session_end":
        endedRef.current = true; inFlightRef.current = false; queuedTurnRef.current = null;
        clearWarmTimers(); stt.stop(); tts.cancel(); setMode("ended");
        setNotice(msg.reason === "time_up" ? "⏰ Time's up — evaluating your answers…" : null);
        break;
      case "evaluating": endedRef.current = true; stt.stop(); setMode("ended"); break;
      case "result":
        endedRef.current = true; clearWarmTimers(); stt.stop(); tts.cancel(); onEnded?.(msg); break;
      case "error":
        setNotice(msg.detail);
        inFlightRef.current = false;
        if (modeRef.current === "thinking") { setMode("listening"); stt.start(); }
        break;
      default: break;
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onEnded, onRemaining, onTranscript, submitTurn]);

  const { connected, send } = useInterviewSocket(sessionId, handleMessage);
  useEffect(() => { sendRef.current = send; }, [send]);

  // Start / stop mic
  useEffect(() => { mic.start(); return () => mic.stop(); /* eslint-disable-next-line */ }, []);
  useEffect(() => () => clearWarmTimers(), []);
  useEffect(() => { stt.setMuted(muted); }, [muted, stt.setMuted]);

  // Start camera if it was enabled in MicCheck
  useEffect(() => {
    if (initialCameraEnabled) {
      cam.start().then((ok) => setCamOn(ok));
    }
    return () => cam.stop();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleCamera = async () => {
    if (camOn) { cam.stop(); setCamOn(false); }
    else { const ok = await cam.start(); if (ok) setCamOn(true); }
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
      if (e.code === "Escape" && modeRef.current === "speaking") {
        tts.cancel();
        if (warmRef.current === "done") send({ type: "barge_in" });
        setMode("listening"); stt.start();
      }
      if (e.code === "Space" && modeRef.current === "listening") {
        e.preventDefault(); stt.flushNow(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [send]);

  const micBlocked = mic.error === "mic-denied" || stt.error === "mic-denied";
  const inWarmup   = warmStage !== "done" && mode !== "ended";

  // ── Render: meeting-style dark layout ────────────────────────────────────
  return (
    <div className="flex-1 flex flex-col bg-slate-900 rounded-2xl overflow-hidden">

      {/* ── Top notices ─────────────────────────────────────────────────── */}
      <div className="flex flex-col items-center gap-1 pt-3 px-4">
        {!connected && mode !== "ended" && (
          <div className="text-xs text-amber-300 bg-amber-900/40 border border-amber-700/50 rounded-full px-3 py-1">
            Reconnecting…
          </div>
        )}
        {micBlocked && (
          <div className="text-xs text-red-300 bg-red-900/40 border border-red-700/50 rounded-xl px-4 py-2 max-w-md text-center">
            <b>Microphone stopped working.</b>{" "}
            <button onClick={onFallbackToText} className="underline">Switch to text chat</button>
          </div>
        )}
        {notice && (
          <div className="text-xs text-slate-300 bg-slate-700/60 rounded-lg px-4 py-1.5">{notice}</div>
        )}
      </div>

      {/* ── Video tiles ─────────────────────────────────────────────────── */}
      <div className="flex flex-1 gap-3 p-4 min-h-0">
        <AiTile
          mode={muted ? "idle" : mode}
          level={mic.level}
          progress={warmStage === "done" ? stt.endpointProgress : 0}
          currentQuestion={currentQuestion}
          inWarmup={inWarmup}
        />
        <UserTile cam={cam} micLevel={mic.level} muted={muted} />
      </div>

      {/* ── Live caption (candidate speaking) ──────────────────────────── */}
      {mode === "listening" && (
        <div className="mx-4 mb-2 bg-black/40 border border-slate-700 rounded-xl px-4 py-2.5">
          <div className="text-[10px] text-slate-400 mb-0.5">
            {liveCaption
              ? stt.endpointProgress > 0.08
                ? "Pausing — keep talking if you're not done"
                : "You're saying…"
              : "Start speaking — take your pauses, I'll wait"}
          </div>
          <div className="text-sm text-slate-100 min-h-[1.25rem]">
            {liveCaption || stt.interim || <span className="text-slate-600">…</span>}
          </div>
        </div>
      )}

      {/* ── Control bar ─────────────────────────────────────────────────── */}
      <ControlBar
        muted={muted}                      onMute={() => setMuted((m) => !m)}
        cameraEnabled={camOn}              onCamera={toggleCamera}
        onFlush={() => stt.flushNow(true)} flushDisabled={mode !== "listening"}
        onTranscript={() => setShowTranscript((s) => !s)}
        onFallbackToText={onFallbackToText}
        onEndEarly={() => {
          // Signal parent to end; parent calls api.endSession then fetchResult
          sendRef.current?.({ type: "barge_in" });
          onFallbackToText(); // reuse parent's end-early path via text fallback
        }}
        inWarmup={inWarmup}
        onReady={() => { stt.discard(); tts.cancel(); startInterviewNow("ready"); }}
      />

      {/* ── Transcript drawer ───────────────────────────────────────────── */}
      {showTranscript && (
        <div className="mx-4 mb-3 max-h-44 overflow-y-auto bg-slate-800 border border-slate-700 rounded-xl p-3 space-y-1.5 text-xs">
          {turns.map((t, i) => (
            <div key={i}>
              <span className={`font-semibold ${t.role === "interviewer" ? "text-violet-400" : "text-blue-400"}`}>
                {t.role === "interviewer" ? "Alex" : "You"}:{" "}
              </span>
              <span className="text-slate-300">{t.content}</span>
            </div>
          ))}
          {!turns.length && <div className="text-slate-500">No turns yet.</div>}
        </div>
      )}
    </div>
  );
}
