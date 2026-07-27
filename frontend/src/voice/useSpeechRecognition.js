import { useCallback, useEffect, useRef, useState } from "react";

const SR =
  typeof window !== "undefined"
    ? window.SpeechRecognition || window.webkitSpeechRecognition
    : null;

export const speechRecognitionSupported = !!SR;

/** Continuous speech recognition with silence-based turn detection.
 *
 * The Web Speech API is quirky in ways that matter here:
 *  - Chrome fires `onend` on its own after a few seconds of silence, even with
 *    continuous=true. Without an explicit restart loop the microphone dies
 *    silently part-way through the interview and the candidate keeps talking to
 *    nothing. `shouldListenRef` drives that restart.
 *  - `start()` throws InvalidStateError if the recognizer is already running,
 *    so starts are guarded by `runningRef`.
 *  - Interim results are never guaranteed to be finalized, so a turn flush
 *    includes whatever interim text is outstanding.
 *
 * A turn is emitted when the candidate stops talking for `silenceMs` -- that is
 * what makes it feel like a call rather than a walkie-talkie.
 */
export function useSpeechRecognition({
  lang = "en-IN",
  silenceMs = 1300,
  onTurn,
  onSpeechStart,
  shouldAccept,
} = {}) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState(null);

  const recogRef = useRef(null);
  const runningRef = useRef(false);
  const shouldListenRef = useRef(false);
  const mutedRef = useRef(false);

  const finalRef = useRef("");
  const interimRef = useRef("");
  const timerRef = useRef(null);

  // Callbacks live in refs so the recognizer's handlers never capture stale
  // props -- the recognizer instance outlives many renders.
  const onTurnRef = useRef(onTurn);
  const onSpeechStartRef = useRef(onSpeechStart);
  const shouldAcceptRef = useRef(shouldAccept);
  useEffect(() => {
    onTurnRef.current = onTurn;
    onSpeechStartRef.current = onSpeechStart;
    shouldAcceptRef.current = shouldAccept;
  });

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const flushTurn = useCallback(() => {
    clearTimer();
    const text = `${finalRef.current} ${interimRef.current}`.replace(/\s+/g, " ").trim();
    finalRef.current = "";
    interimRef.current = "";
    setInterim("");
    if (!text) return;
    if (shouldAcceptRef.current && !shouldAcceptRef.current(text)) return;
    onTurnRef.current?.(text);
  }, []);

  const armSilenceTimer = useCallback(() => {
    clearTimer();
    timerRef.current = setTimeout(flushTurn, silenceMs);
  }, [flushTurn, silenceMs]);

  useEffect(() => {
    if (!SR) return undefined;

    const recog = new SR();
    recog.continuous = true;
    recog.interimResults = true;
    recog.lang = lang;
    recog.maxAlternatives = 1;
    recogRef.current = recog;

    recog.onstart = () => {
      runningRef.current = true;
      setListening(true);
    };

    recog.onresult = (event) => {
      if (mutedRef.current) return;
      let interimText = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = result[0].transcript;
        if (result.isFinal) finalRef.current += ` ${transcript}`;
        else interimText += transcript;
      }
      interimRef.current = interimText;
      setInterim(interimText);

      const combined = `${finalRef.current} ${interimText}`.trim();
      if (combined) onSpeechStartRef.current?.(combined);
      armSilenceTimer();
    };

    recog.onerror = (event) => {
      // no-speech / aborted are routine; the restart loop handles them.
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
      runningRef.current = false;
      setListening(false);
      // Chrome ends the session on its own; restart if we still want to listen.
      if (shouldListenRef.current) {
        try {
          recog.start();
        } catch {
          /* already starting -- onstart will fire */
        }
      }
    };

    return () => {
      shouldListenRef.current = false;
      clearTimer();
      try {
        recog.onend = null;
        recog.stop();
      } catch {
        /* ignore */
      }
      recogRef.current = null;
    };
  }, [lang, armSilenceTimer]);

  const start = useCallback(() => {
    if (!recogRef.current) return;
    setError(null);
    shouldListenRef.current = true;
    if (runningRef.current) return;
    try {
      recogRef.current.start();
    } catch {
      /* already running */
    }
  }, []);

  const stop = useCallback(() => {
    shouldListenRef.current = false;
    clearTimer();
    finalRef.current = "";
    interimRef.current = "";
    setInterim("");
    try {
      recogRef.current?.stop();
    } catch {
      /* ignore */
    }
  }, []);

  /** Drop whatever has been heard so far without emitting a turn. Used when the
   * AI's own voice was picked up, or when the session ends mid-sentence. */
  const discard = useCallback(() => {
    clearTimer();
    finalRef.current = "";
    interimRef.current = "";
    setInterim("");
  }, []);

  const setMuted = useCallback((value) => {
    mutedRef.current = value;
    if (value) discard();
  }, [discard]);

  return {
    supported: speechRecognitionSupported,
    listening,
    interim,
    error,
    start,
    stop,
    discard,
    setMuted,
    flushNow: flushTurn,
  };
}
