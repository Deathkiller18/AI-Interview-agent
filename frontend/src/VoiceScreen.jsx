import { useCallback, useEffect, useRef, useState } from "react";
import { useInterviewSocket } from "./voice/useInterviewSocket";
import { useMicLevel } from "./voice/useMicLevel";
import { useSpeechRecognition } from "./voice/useSpeechRecognition";
import { useSpeechSynthesis } from "./voice/useSpeechSynthesis";
import { looksLikeEcho, stripEcho } from "./voice/textMatch";
import { GREETING, NUDGE, acknowledgement, classifyReadiness } from "./voice/warmup";

/** Pulsing orb: driven by real mic amplitude while listening, by a synthetic
 * breathing animation while the AI talks. The thin ring around it is the
 * end-of-turn countdown -- see `endpointProgress`. */
function Orb({ mode, level, progress }) {
  const scale = mode === "listening" ? 1 + level * 0.5 : 1;
  const palette = {
    listening: "from-blue-400 to-blue-600",
    speaking: "from-violet-400 to-violet-600",
    thinking: "from-slate-300 to-slate-500",
    idle: "from-slate-200 to-slate-400",
  }[mode];

  const RING = 68;
  const circumference = 2 * Math.PI * RING;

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
      {/* Turn-end countdown. Visible only once the candidate has actually gone
          quiet, so it reads as "I'm about to reply" rather than a timer they
          are being raced against. */}
      {mode === "listening" && progress > 0.08 && (
        <svg className="absolute -rotate-90" width={160} height={160}>
          <circle
            cx={80}
            cy={80}
            r={RING}
            fill="none"
            stroke="currentColor"
            strokeWidth={3}
            className="text-blue-500/70"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - progress)}
          />
        </svg>
      )}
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

// Warm-up pacing. Long enough not to hurry someone who is settling in, short
// enough that it never feels like the call has hung.
const NUDGE_AFTER_MS = 13000;
const AUTO_START_AFTER_MS = 27000;
// Backstop for a greeting whose playback never reports finishing.
const GREETING_TIMEOUT_MS = 25000;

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
  // "greeting" -> "waiting" -> "starting" -> "done". Only "done" is the real
  // interview; everything before it is the scripted hello and stays local.
  const [warmStage, setWarmStage] = useState("greeting");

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

  // --- warm-up state ---------------------------------------------------------
  const warmRef = useRef("greeting");
  const openingRef = useRef("");
  const warmTimersRef = useRef([]);
  const ackSeedRef = useRef(0);
  // Absolute deadlines, fixed the first time we start waiting. Re-arming them
  // from "now" on every nudge would nudge forever and never actually start.
  const warmDeadlineRef = useRef(null);
  const setWarm = useCallback((stage) => {
    warmRef.current = stage;
    setWarmStage(stage);
  }, []);
  const clearWarmTimers = () => {
    warmTimersRef.current.forEach(clearTimeout);
    warmTimersRef.current = [];
  };

  const ttsRef = useRef(null);
  const sttRef = useRef(null);

  /** Acknowledge, ask the opening question, and hand over to the server. */
  const startInterviewNow = useCallback(
    (kind) => {
      clearWarmTimers();
      if (warmRef.current === "starting" || warmRef.current === "done") return;
      setWarm("starting");
      setMode("speaking");
      const t = ttsRef.current;
      if (kind) t?.enqueue(acknowledgement(kind, ackSeedRef.current++));
      t?.enqueue(openingRef.current || "Let's begin.");
      t?.finishStream();
      setCurrentQuestion(openingRef.current);
    },
    [setWarm],
  );

  const tts = useSpeechSynthesis({
    lang,
    onEnd: () => {
      // The interviewer finished talking -> hand the floor back.
      if (endedRef.current) return;

      // Whatever the mic caught during playback: keep the candidate's half of
      // it. Blanket-discarding here used to eat the opening words of every
      // answer that started a beat early.
      const pending = sttRef.current?.peek() || "";
      if (pending) {
        const kept = stripEcho(pending, tts.spokenRef.current);
        sttRef.current?.setBuffer(looksLikeEcho(kept, tts.spokenRef.current) ? "" : kept);
      }
      sttRef.current?.start();

      switch (warmRef.current) {
        case "greeting":
        case "reasking": {
          // Asked "are you ready?" -- now wait for them.
          setWarm("waiting");
          setMode("listening");
          clearWarmTimers();
          const now = Date.now();
          if (!warmDeadlineRef.current) {
            warmDeadlineRef.current = {
              nudgeAt: now + NUDGE_AFTER_MS,
              autoAt: now + AUTO_START_AFTER_MS,
            };
          }
          const { nudgeAt, autoAt } = warmDeadlineRef.current;
          if (nudgeAt > now) {
            warmTimersRef.current.push(
              setTimeout(() => {
                if (warmRef.current !== "waiting") return;
                setMode("speaking");
                setWarm("reasking");
                NUDGE.forEach((line) => tts.enqueue(line));
                tts.finishStream();
              }, nudgeAt - now),
            );
          }
          warmTimersRef.current.push(
            setTimeout(
              () => {
                // Silent long enough that they may have stepped away, or the
                // mic died. Starting is kinder than waiting forever -- the
                // interview clock is already running.
                if (warmRef.current !== "waiting") return;
                startInterviewNow("unclear");
              },
              Math.max(0, autoAt - now),
            ),
          );
          return;
        }

        case "starting":
          setWarm("done");
          break;

        default:
          break;
      }
      setMode("listening");
    },
  });
  ttsRef.current = tts;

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

  /** The candidate answered "are you ready?". Handled entirely locally. */
  const handleWarmupTurn = useCallback(
    (text) => {
      clearWarmTimers();
      const kind = classifyReadiness(text);

      if (kind === "not-ready") {
        // They asked for a moment. Reassure, then wait again on a fresh clock.
        setMode("speaking");
        setWarm("reasking");
        warmDeadlineRef.current = null;
        tts.enqueue(acknowledgement(kind, ackSeedRef.current++));
        tts.finishStream();
        return;
      }

      startInterviewNow(kind);
    },
    [setWarm, startInterviewNow, tts],
  );

  const submitTurn = useCallback(
    (text) => {
      if (endedRef.current) return;

      // Still in the hello. Nothing here belongs in the interview transcript.
      if (warmRef.current !== "done") {
        setLiveCaption("");
        if (warmRef.current === "waiting") handleWarmupTurn(text);
        return;
      }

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
    [onTranscript, handleWarmupTurn],
  );

  const stt = useSpeechRecognition({
    lang,
    // Interview answers are full of thinking pauses. Two-plus seconds of real
    // silence -- extended when the sentence is obviously unfinished -- is what
    // stops the interviewer talking over someone mid-thought.
    //
    // The warm-up is the opposite problem: the expected reply is "yeah, ready",
    // and waiting three seconds to react to it feels broken. So it runs snappy,
    // and with the filler guard OFF -- "yes" and "okay" are exactly the answers
    // we are waiting for there, but would be discarded as noise mid-interview.
    silenceMs: warmStage === "done" ? 2200 : 1100,
    incompleteBonusMs: warmStage === "done" ? 1400 : 500,
    dropFiller: warmStage === "done",
    // Independent voice-activity signal, so a gap in Chrome's interim results
    // is never mistaken for the candidate having stopped.
    getLevel: () => mic.levelRef.current,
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
        // During the scripted hello there is nothing streaming server-side to
        // stop, and cutting the greeting off mid-word is fine -- they clearly
        // want to get going.
        if (warmRef.current !== "done") {
          if (warmRef.current === "starting") return; // let the question finish
          tts.cancel();
          clearWarmTimers();
          setWarm("waiting");
          setMode("listening");
          return;
        }
        tts.cancel();
        sendRef.current?.({ type: "barge_in" });
        setMode("listening");
      }
    },
  });
  sttRef.current = stt;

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
          // First connect: transcript holds exactly the opening question and no
          // answers yet. Hold that question back and play the scripted hello
          // first -- the question is asked once they say they're ready.
          const answered = (msg.transcript || []).some((m) => m.role === "candidate");
          if (!answered && msg.transcript?.length === 1 && warmRef.current === "greeting") {
            openingRef.current = msg.transcript[0].content;
            setCurrentQuestion("");
            setMode("speaking");
            stt.start(); // listen through the greeting so barge-in works
            GREETING.forEach((line) => tts.enqueue(line));
            tts.finishStream();
            // Dead-man's switch. If synthesis never reports back -- a blocked
            // autoplay policy, a voice that failed to load -- the warm-up would
            // sit in "greeting" forever while the interview clock runs down.
            warmTimersRef.current.push(
              setTimeout(() => {
                if (warmRef.current === "greeting") startInterviewNow("unclear");
              }, GREETING_TIMEOUT_MS),
            );
          } else if (modeRef.current === "connecting") {
            // Reconnected mid-interview: skip the pleasantries.
            setWarm("done");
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
          clearWarmTimers();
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
          clearWarmTimers();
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

  useEffect(() => clearWarmTimers, []);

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
        if (warmRef.current === "done") send({ type: "barge_in" });
        setMode("listening");
        stt.start();
      }
      if (e.code === "Space" && modeRef.current === "listening") {
        e.preventDefault();
        stt.flushNow(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [send]);

  const micBlocked = mic.error === "mic-denied" || stt.error === "mic-denied";
  const inWarmup = warmStage !== "done" && mode !== "ended";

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

      {inWarmup && (
        <div className="text-xs font-medium text-violet-700 bg-violet-50 border border-violet-100 rounded-full px-3 py-1">
          Warming up — this part isn’t scored
        </div>
      )}

      <Orb
        mode={muted ? "idle" : mode}
        level={mic.level}
        progress={warmStage === "done" ? stt.endpointProgress : 0}
      />

      <div className="text-sm font-medium text-slate-500">
        {muted
          ? "Muted"
          : inWarmup && mode === "listening"
            ? "No rush — say “I’m ready” when you are"
            : STATUS_TEXT[mode] || ""}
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
              {liveCaption
                ? stt.endpointProgress > 0.08
                  ? "Pausing… keep talking if you’re not done"
                  : "You’re saying…"
                : "Start speaking — take your pauses, I’ll wait"}
            </div>
            <div className="text-sm text-slate-700 min-h-[1.25rem]">
              {liveCaption || stt.interim}
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2">
        {inWarmup && (
          <button
            onClick={() => {
              stt.discard();
              tts.cancel();
              startInterviewNow("ready");
            }}
            className="text-sm bg-violet-600 hover:bg-violet-700 text-white font-semibold rounded-lg px-4 py-1.5"
          >
            I’m ready →
          </button>
        )}
        <button
          onClick={() => setMuted((m) => !m)}
          className="text-sm border border-slate-300 rounded-lg px-3 py-1.5 bg-white hover:border-slate-400"
        >
          {muted ? "🔇 Unmute" : "🎤 Mute"}
        </button>
        <button
          onClick={() => stt.flushNow(true)}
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
