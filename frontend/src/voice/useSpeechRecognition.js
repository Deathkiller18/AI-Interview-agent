import { useCallback, useEffect, useRef, useState } from "react";
import { isFillerOnly, looksIncomplete } from "./textMatch";

const SR =
  typeof window !== "undefined"
    ? window.SpeechRecognition || window.webkitSpeechRecognition
    : null;

export const speechRecognitionSupported = !!SR;

/** How often the endpointer re-evaluates "have they finished talking?". */
const TICK_MS = 120;
/** How long a dead recognizer may stay dead before the watchdog revives it. */
const WATCHDOG_MS = 1200;

/** Continuous speech recognition with adaptive, voice-aware turn detection.
 *
 * The Web Speech API loses words in ways that are invisible at runtime, and
 * every one of them reads to the candidate as "it didn't hear me":
 *
 *  - Chrome ends the session on its own every few seconds even with
 *    continuous=true. Anything still *interim* at that moment is thrown away by
 *    the browser, mid-sentence. `onend` therefore promotes outstanding interim
 *    text into the final buffer before restarting.
 *  - `start()` throws InvalidStateError while a session is live and is a no-op
 *    if the engine failed to come back up, so a restart loop alone is not
 *    enough -- a watchdog re-checks that we are actually running.
 *  - Chrome stops emitting interim results during long words and slow phrases,
 *    so a silence timer driven purely by `onresult` fires while the candidate
 *    is still speaking. Real microphone amplitude (`getLevel`) is used as a
 *    second, independent voice-activity signal that holds the turn open.
 *
 * Turn detection is deliberately generous. Interview answers contain thinking
 * pauses, and cutting someone off mid-sentence costs a real answer; waiting an
 * extra second costs nothing:
 *
 *    silence needed = silenceMs                       (a settled sentence)
 *                   + incompleteBonusMs               (tail is "and…", "because…", a filler)
 *    …and the clock only runs while the microphone is genuinely quiet.
 */
export function useSpeechRecognition({
  lang = "en-IN",
  silenceMs = 2200,
  incompleteBonusMs = 1400,
  maxTurnMs = 120000,
  vadThreshold = 0.08,
  vadHoldMs = 3500,
  // The mic pre-flight wants to prove it heard *anything*, including "hello".
  dropFiller = true,
  getLevel,
  onTurn,
  onSpeechStart,
  shouldAccept,
} = {}) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState(null);
  // 0..1 -- how far through the "are they done?" wait we are. Drives the UI
  // ring so the candidate can see the turn is about to be sent and talk on.
  const [endpointProgress, setEndpointProgress] = useState(0);

  const recogRef = useRef(null);
  const runningRef = useRef(false);
  const shouldListenRef = useRef(false);
  const mutedRef = useRef(false);
  const startingRef = useRef(false);

  const finalRef = useRef("");
  const interimRef = useRef("");
  // Two clocks: `lastVoiceAt` is "any evidence of speech" (recognizer OR mic
  // amplitude), `lastResultAt` is "the recognizer actually produced words".
  // The second one bounds how long background noise can stall a turn.
  const lastVoiceAtRef = useRef(0);
  const lastResultAtRef = useRef(0);
  const turnStartedAtRef = useRef(0);
  const audioStoppedAtRef = useRef(0);
  const tryStartRef = useRef(null);

  // Options and callbacks live in refs: the recognizer instance outlives many
  // renders, and rebuilding it mid-answer would drop audio. Nothing below may
  // end up in the recognizer effect's dependency list.
  const optsRef = useRef({});
  optsRef.current = {
    silenceMs,
    incompleteBonusMs,
    maxTurnMs,
    vadThreshold,
    vadHoldMs,
    dropFiller,
    getLevel,
  };
  const onTurnRef = useRef(onTurn);
  const onSpeechStartRef = useRef(onSpeechStart);
  const shouldAcceptRef = useRef(shouldAccept);
  useEffect(() => {
    onTurnRef.current = onTurn;
    onSpeechStartRef.current = onSpeechStart;
    shouldAcceptRef.current = shouldAccept;
  });

  const buffered = useCallback(
    () => `${finalRef.current} ${interimRef.current}`.replace(/\s+/g, " ").trim(),
    [],
  );

  const reset = useCallback(() => {
    finalRef.current = "";
    interimRef.current = "";
    turnStartedAtRef.current = 0;
    setInterim("");
    setEndpointProgress(0);
  }, []);

  /** Emit whatever has been heard as one candidate turn.
   * `force` is set when the candidate pressed "Send now": they meant it, so the
   * filler guard is skipped. */
  const flushTurn = useCallback(
    (force = false) => {
      const text = buffered();
      reset();
      if (!text) return;
      // "um" on its own is not an answer. Swallow it rather than burning a turn.
      if (!force && optsRef.current.dropFiller && isFillerOnly(text)) return;
      if (shouldAcceptRef.current && !shouldAcceptRef.current(text)) return;
      onTurnRef.current?.(text);
    },
    [buffered, reset],
  );

  // Keep a stable handle for the ticker, which must not be rebuilt per render.
  const flushRef = useRef(flushTurn);
  useEffect(() => {
    flushRef.current = flushTurn;
  }, [flushTurn]);

  /** The endpointer. One interval for the whole session -- far more reliable
   * than re-arming a setTimeout on every recognition event, and it is the only
   * place that decides a turn is over. */
  useEffect(() => {
    const id = setInterval(() => {
      if (!shouldListenRef.current || mutedRef.current) return;
      const text = buffered();
      if (!text) {
        setEndpointProgress((p) => (p === 0 ? p : 0));
        return;
      }

      const {
        silenceMs: base,
        incompleteBonusMs: bonus,
        maxTurnMs: cap,
        vadThreshold: vad,
        vadHoldMs: hold,
        getLevel: level,
      } = optsRef.current;
      const now = Date.now();

      // Runaway guard: something is feeding us audio forever (a TV in the
      // background, a stuck engine). Ship the turn rather than never replying.
      if (turnStartedAtRef.current && now - turnStartedAtRef.current > cap) {
        flushRef.current();
        return;
      }

      const needed = base + (looksIncomplete(text) ? bonus : 0);

      // Amplitude must never be able to hold a turn open forever: in a noisy
      // room the meter sits above the threshold permanently and the interviewer
      // would simply never reply. Once this long has passed since the last
      // *recognized words*, the meter loses and the turn ends.
      const sinceWords = now - lastResultAtRef.current;
      if (sinceWords >= needed + hold) {
        flushRef.current();
        return;
      }

      // Independent voice-activity check. Chrome goes quiet on `onresult` for
      // seconds at a time while someone is mid-sentence; the microphone does
      // not lie, so real amplitude keeps the turn open.
      if (level && level() > vad) {
        lastVoiceAtRef.current = now;
        setEndpointProgress((p) => (p === 0 ? p : 0));
        return;
      }

      const quietFor = now - lastVoiceAtRef.current;
      // Quantized: this ticks 8x a second and drives a re-render of the call UI.
      const next = Math.round(Math.min(1, Math.max(0, quietFor / needed)) * 20) / 20;
      setEndpointProgress((p) => (p === next ? p : next));
      if (quietFor >= needed) flushRef.current();
    }, TICK_MS);
    return () => clearInterval(id);
  }, [buffered]);

  useEffect(() => {
    if (!SR) return undefined;

    const recog = new SR();
    recog.continuous = true;
    recog.interimResults = true;
    recog.lang = lang;
    // Chrome only ever returns the top hypothesis in continuous mode, but
    // asking for alternatives costs nothing and helps engines that do.
    recog.maxAlternatives = 3;
    recogRef.current = recog;

    const tryStart = () => {
      if (!shouldListenRef.current || runningRef.current || startingRef.current) return;
      startingRef.current = true;
      try {
        recog.start();
      } catch {
        // Already starting, or the engine refused -- the watchdog retries.
        startingRef.current = false;
      }
    };

    recog.onstart = () => {
      startingRef.current = false;
      runningRef.current = true;
      setListening(true);
      setError((e) => (e === "network" ? null : e));
    };

    recog.onaudiostart = () => {
      // Audio is flowing again after one of Chrome's self-inflicted restarts.
      // The candidate was not silent during that gap -- the recognizer simply
      // wasn't listening -- so credit the outage back to both clocks instead of
      // counting it as them having finished. Only the real, measured gap is
      // credited, so a restart loop still lets genuine silence accumulate.
      const stoppedAt = audioStoppedAtRef.current;
      audioStoppedAtRef.current = 0;
      if (!stoppedAt || !buffered()) return;
      const gap = Date.now() - stoppedAt;
      if (gap <= 0 || gap > 2000) return;
      lastVoiceAtRef.current += gap;
      lastResultAtRef.current += gap;
    };

    recog.onaudioend = () => {
      audioStoppedAtRef.current = Date.now();
    };

    recog.onspeechstart = () => {
      lastVoiceAtRef.current = Date.now();
    };

    recog.onresult = (event) => {
      if (mutedRef.current) return;
      let interimText = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = result[0]?.transcript || "";
        if (result.isFinal) finalRef.current += ` ${transcript}`;
        else interimText += transcript;
      }
      interimRef.current = interimText;
      setInterim(interimText);

      const combined = buffered();
      if (combined) {
        const now = Date.now();
        if (!turnStartedAtRef.current) turnStartedAtRef.current = now;
        lastVoiceAtRef.current = now;
        lastResultAtRef.current = now;
        onSpeechStartRef.current?.(combined);
      }
    };

    recog.onerror = (event) => {
      // no-speech / aborted are routine; onend + the watchdog restart us.
      if (event.error === "no-speech" || event.error === "aborted") return;
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        shouldListenRef.current = false;
        setError("mic-denied");
      } else if (event.error === "network") {
        setError("network");
      } else {
        setError(event.error);
      }
    };

    recog.onend = () => {
      startingRef.current = false;
      runningRef.current = false;
      setListening(false);
      // Chrome discards un-finalized results when a session ends. Promote them
      // ourselves, otherwise the last few words of every answer vanish at a
      // point the candidate cannot see or predict.
      if (interimRef.current.trim()) {
        finalRef.current += ` ${interimRef.current}`;
        interimRef.current = "";
        setInterim("");
      }
      tryStart();
    };

    // Watchdog: if a start was swallowed, or the engine died without `onend`,
    // bring it back. Without this the microphone goes deaf part-way through the
    // interview and the candidate keeps talking to nothing.
    const watchdog = setInterval(() => {
      if (shouldListenRef.current && !runningRef.current) tryStart();
    }, WATCHDOG_MS);

    tryStartRef.current = tryStart;

    return () => {
      shouldListenRef.current = false;
      clearInterval(watchdog);
      tryStartRef.current = null;
      try {
        recog.onend = null;
        recog.stop();
      } catch {
        /* ignore */
      }
      recogRef.current = null;
    };
  }, [lang, buffered]);

  const start = useCallback(() => {
    if (!recogRef.current) return;
    setError((e) => (e === "mic-denied" ? e : null));
    shouldListenRef.current = true;
    lastVoiceAtRef.current = Date.now();
    lastResultAtRef.current = Date.now();
    tryStartRef.current?.();
  }, []);

  const stop = useCallback(() => {
    shouldListenRef.current = false;
    reset();
    try {
      recogRef.current?.stop();
    } catch {
      /* ignore */
    }
  }, [reset]);

  /** Whatever has been heard but not yet emitted. Lets the caller decide
   * (e.g. "is this the AI's own voice?") instead of discarding blindly. */
  const peek = useCallback(() => buffered(), [buffered]);

  /** Replace the pending buffer -- used to keep the candidate's words after
   * stripping our own TTS echo off the front of them. */
  const setBuffer = useCallback((text) => {
    const now = Date.now();
    finalRef.current = text ? ` ${text}` : "";
    interimRef.current = "";
    setInterim("");
    lastVoiceAtRef.current = now;
    lastResultAtRef.current = now;
    turnStartedAtRef.current = text ? now : 0;
  }, []);

  /** Drop what has been heard without emitting a turn. */
  const discard = useCallback(() => {
    reset();
    lastVoiceAtRef.current = Date.now();
    lastResultAtRef.current = Date.now();
  }, [reset]);

  const setMuted = useCallback(
    (value) => {
      mutedRef.current = value;
      if (value) discard();
      else {
        lastVoiceAtRef.current = Date.now();
        lastResultAtRef.current = Date.now();
      }
    },
    [discard],
  );

  return {
    supported: speechRecognitionSupported,
    listening,
    interim,
    error,
    endpointProgress,
    start,
    stop,
    discard,
    peek,
    setBuffer,
    setMuted,
    flushNow: flushTurn,
  };
}
