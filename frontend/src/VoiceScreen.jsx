import { useCallback, useEffect, useRef, useState } from "react";
import { useInterviewSocket } from "./voice/useInterviewSocket";
import { useMicLevel } from "./voice/useMicLevel";
import { useSpeechRecognition } from "./voice/useSpeechRecognition";
import { useSpeechSynthesis } from "./voice/useSpeechSynthesis";
import { looksLikeEcho } from "./voice/textMatch";

/** Pulsing orb: driven by real mic amplitude while listening, by a synthetic
 * breathing animation while the AI talks. */
function Orb({ mode, level }) {
  const scale = mode === "listening" ? 1 + level * 0.5 : 1;
  const palette = {
    listening: "from-blue-400 to-blue-600",
    speaking: "from-violet-400 to-violet-600",
    thinking: "from-slate-300 to-slate-500",
    idle: "from-slate-200 to-slate-400",
  }[mode];

  return (
    <div className="relative grid place-items-center h-44">
      {mode === "listening" && (
        <div
          className="absolute rounded-full bg-blue-400/20 transition-transform duration-75"
          style={{ width: 176, height: 176, transform: `scale(${0.7 + level * 0.9})` }}
        />
      )}
      <div
        className={`absolute rounded-full bg-gradient-to-br ${palette} ${
          mode === "speaking" ? "animate-pulse" : ""
        } transition-transform duration-100 shadow-lg`}
        style={{ width: 104, height: 104, transform: `scale(${scale})` }}
      />
      <div className="absolute text-4xl select-none">
        {mode === "speaking" ? "🔊" : mode === "thinking" ? "···" : "🎤"}
      </div>
    </div>
  );
}

const STATUS_TEXT = {
  connecting: "Connecting…",
  listening: "Listening — go ahead",
  thinking: "Thinking…",
  speaking: "Interviewer is speaking",
  ended: "Interview complete",
};

export default function VoiceScreen({
  sessionId,
  lang,
  onTranscript,
  onEnded,
  onRemaining,
  onFallbackToText,
}) {
  const [mode, setMode] = useState("connecting");
  const [turns, setTurns] = useState([]);
  const [liveCaption, setLiveCaption] = useState("");
  const [currentQuestion, setCurrentQuestion] = useState("");
  const [showTranscript, setShowTranscript] = useState(false);
  const [muted, setMuted] = useState(false);
  const [notice, setNotice] = useState(null);

  const mic = useMicLevel();
  const modeRef = useRef(mode);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  const sendRef = useRef(null);
  const endedRef = useRef(false);
  // A reply is streaming from the server. The server rejects a second
  // user_turn while one is in flight, so anything the candidate says during
  // that window is queued and sent on reply_end.
  const inFlightRef = useRef(false);
  const queuedTurnRef = useRef(null);

  const tts = useSpeechSynthesis({
    lang,
    onEnd: () => {
      // AI finished talking -> hand the floor back to the candidate.
      if (endedRef.current) return;
      setMode("listening");
      // Drop whatever the mic picked up of our own voice, then make sure
      // recognition is running (it stays on during playback for barge-in, but
      // Chrome may have ended the session on its own).
      stt.discard();
      stt.start();
    },
  });

  /** Reject speech that is really the AI's own voice echoing back through the
   * speakers. Browser AEC catches most of it; this catches the rest. */
  const shouldAccept = useCallback(
    (text) => {
      if (modeRef.current === "speaking" && looksLikeEcho(text, tts.spokenRef.current)) {
        return false;
      }
      return true;
    },
    [tts.spokenRef],
  );

  const submitTurn = useCallback(
    (text) => {
      if (endedRef.current) return;

      // Spoken while the interviewer was still talking (a barge-in): hold it
      // until the in-flight reply closes out, otherwise the server rejects it.
      if (inFlightRef.current) {
        queuedTurnRef.current = queuedTurnRef.current
          ? `${queuedTurnRef.current} ${text}`
          : text;
        setLiveCaption("");
        return;
      }

      setTurns((t) => [...t, { role: "candidate", content: text }]);
      onTranscript?.({ role: "candidate", content: text });
      setLiveCaption("");
      setMode("thinking");
      inFlightRef.current = true;
      sendRef.current?.({ type: "user_turn", text });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onTranscript],
  );

  const stt = useSpeechRecognition({
    lang,
    silenceMs: 1300,
    shouldAccept,
    onTurn: submitTurn,
    onSpeechStart: (text) => {
      setLiveCaption(text);
      // Barge-in: candidate talks over the AI. Requires real speech energy AND
      // text that isn't just our own voice echoing, so the AI can't interrupt
      // itself.
      if (
        modeRef.current === "speaking" &&
        mic.levelRef.current > 0.18 &&
        !looksLikeEcho(text, tts.spokenRef.current)
      ) {
        tts.cancel();
        sendRef.current?.({ type: "barge_in" });
        setMode("listening");
      }
    },
  });

  const handleMessage = useCallback(
    (msg) => {
      switch (msg.type) {
        case "state": {
          onRemaining?.(msg.remaining_seconds);
          if (msg.transcript?.length) {
            setTurns(msg.transcript);
            const lastQ = [...msg.transcript].reverse().find((m) => m.role === "interviewer");
            if (lastQ) setCurrentQuestion(lastQ.content);
          }
          if (msg.status !== "active") {
            endedRef.current = true;
            setMode("ended");
            return;
          }
          // Speak the opening question on first connect (transcript has exactly
          // one interviewer message and no answers yet).
          const answered = (msg.transcript || []).some((m) => m.role === "candidate");
          if (!answered && msg.transcript?.length === 1) {
            setMode("speaking");
            stt.start(); // listen through the greeting so barge-in works
            tts.enqueue(msg.transcript[0].content);
            tts.finishStream();
          } else if (modeRef.current === "connecting") {
            setMode("listening");
            stt.start();
          }
          break;
        }

        case "reply_start":
          setCurrentQuestion("");
          setMode("speaking");
          // Keep recognition running while the interviewer talks -- that is the
          // only way a barge-in can be detected. The echo guard
          // (shouldAccept/looksLikeEcho) stops our own voice being treated as
          // the candidate's answer.
          stt.discard();
          stt.start();
          break;

        case "reply_chunk":
          // Speak each sentence the moment it arrives -- this is what removes
          // the multi-second dead air after every answer.
          setCurrentQuestion((q) => `${q} ${msg.text}`.trim());
          tts.enqueue(msg.text);
          break;

        case "reply_end": {
          onRemaining?.(msg.remaining_seconds);
          inFlightRef.current = false;
          if (msg.full_text) {
            setTurns((t) => [...t, { role: "interviewer", content: msg.full_text }]);
            onTranscript?.({ role: "interviewer", content: msg.full_text });
          }
          if (msg.ended) {
            endedRef.current = true;
            queuedTurnRef.current = null;
            stt.stop();
          }
          tts.finishStream();

          // Anything the candidate said over the interviewer is sent now.
          const queued = queuedTurnRef.current;
          if (queued && !msg.ended) {
            queuedTurnRef.current = null;
            submitTurn(queued);
          }
          break;
        }

        case "session_end":
          endedRef.current = true;
          inFlightRef.current = false;
          queuedTurnRef.current = null;
          stt.stop();
          tts.cancel();
          setMode("ended");
          setNotice(
            msg.reason === "time_up" ? "⏰ Time’s up — evaluating your answers…" : null,
          );
          break;

        case "evaluating":
          endedRef.current = true;
          stt.stop();
          setMode("ended");
          break;

        case "result":
          endedRef.current = true;
          stt.stop();
          tts.cancel();
          onEnded?.(msg);
          break;

        case "error":
          setNotice(msg.detail);
          // Release the turn lock, otherwise one failed turn silently blocks
          // the candidate from answering for the rest of the interview.
          inFlightRef.current = false;
          if (modeRef.current === "thinking") {
            setMode("listening");
            stt.start();
          }
          break;

        default:
          break;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onEnded, onRemaining, onTranscript, submitTurn],
  );

  const { connected, send } = useInterviewSocket(sessionId, handleMessage);
  useEffect(() => {
    sendRef.current = send;
  }, [send]);

  useEffect(() => {
    mic.start();
    return () => mic.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // stt is a fresh object each render, so depend on the stable callback only —
  // otherwise this fires every render and keeps discarding buffered speech.
  useEffect(() => {
    stt.setMuted(muted);
  }, [muted, stt.setMuted]);

  // Keyboard shortcuts: Esc stops the AI talking, Space force-sends the turn.
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
      if (e.code === "Escape" && modeRef.current === "speaking") {
        tts.cancel();
        send({ type: "barge_in" });
        setMode("listening");
        stt.start();
      }
      if (e.code === "Space" && modeRef.current === "listening") {
        e.preventDefault();
        stt.flushNow();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [send]);

  const micBlocked = mic.error === "mic-denied" || stt.error === "mic-denied";

  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-4 py-4">
      {!connected && mode !== "ended" && (
        <div className="text-xs text-amber-700 bg-amber-50 border border-amber-100 rounded-full px-3 py-1">
          Reconnecting…
        </div>
      )}

      {micBlocked && (
        <div className="bg-red-50 border border-red-100 rounded-xl p-4 text-sm text-red-800 max-w-md">
          <b>Microphone stopped working.</b> Allow mic access in your browser, or{" "}
          <button onClick={onFallbackToText} className="underline font-semibold">
            switch to text chat
          </button>{" "}
          to finish this interview.
        </div>
      )}

      {notice && (
        <div className="text-sm text-slate-600 bg-slate-100 rounded-lg px-4 py-2">{notice}</div>
      )}

      <Orb mode={muted ? "idle" : mode} level={mic.level} />

      <div className="text-sm font-medium text-slate-500">
        {muted ? "Muted" : STATUS_TEXT[mode] || ""}
      </div>

      {currentQuestion && (
        <p className="max-w-xl text-center text-lg leading-relaxed text-slate-800 px-4">
          “{currentQuestion}”
        </p>
      )}

      <div className="w-full max-w-xl min-h-[4rem] px-4">
        {mode === "listening" && (
          <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3 shadow-sm">
            <div className="text-xs text-slate-400 mb-1">
              {liveCaption ? "You’re saying…" : "Start speaking — I’ll wait for you to pause"}
            </div>
            <div className="text-sm text-slate-700 min-h-[1.25rem]">
              {liveCaption || stt.interim}
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          onClick={() => setMuted((m) => !m)}
          className="text-sm border border-slate-300 rounded-lg px-3 py-1.5 bg-white hover:border-slate-400"
        >
          {muted ? "🔇 Unmute" : "🎤 Mute"}
        </button>
        <button
          onClick={() => stt.flushNow()}
          disabled={mode !== "listening"}
          className="text-sm border border-slate-300 rounded-lg px-3 py-1.5 bg-white hover:border-blue-400 disabled:opacity-40"
        >
          Send now ⏎
        </button>
        <button
          onClick={() => setShowTranscript((s) => !s)}
          className="text-sm border border-slate-300 rounded-lg px-3 py-1.5 bg-white hover:border-slate-400"
        >
          {showTranscript ? "Hide" : "Transcript"}
        </button>
        <button
          onClick={onFallbackToText}
          className="text-sm border border-slate-300 rounded-lg px-3 py-1.5 bg-white hover:border-slate-400"
        >
          ⌨ Type instead
        </button>
      </div>

      {showTranscript && (
        <div className="w-full max-w-xl max-h-56 overflow-y-auto bg-white border border-slate-200 rounded-xl p-4 space-y-2 text-sm">
          {turns.map((t, i) => (
            <div key={i}>
              <span
                className={`font-semibold ${
                  t.role === "interviewer" ? "text-violet-700" : "text-blue-700"
                }`}
              >
                {t.role === "interviewer" ? "Interviewer" : "You"}:{" "}
              </span>
              <span className="text-slate-700">{t.content}</span>
            </div>
          ))}
          {!turns.length && <div className="text-slate-400">No turns yet.</div>}
        </div>
      )}
    </div>
  );
}
