import { useCallback, useEffect, useRef, useState } from "react";

const synth = typeof window !== "undefined" ? window.speechSynthesis : null;

export const speechSynthesisSupported = !!synth;

/** Rank voices so the candidate hears the best one the OS actually has.
 * Default voices are usually the oldest, most robotic ones on the system. */
function scoreVoice(voice, lang) {
  let score = 0;
  const name = voice.name.toLowerCase();
  if (voice.lang === lang) score += 100;
  else if (voice.lang?.split("-")[0] === lang.split("-")[0]) score += 50;
  if (/natural|neural|premium|enhanced/.test(name)) score += 40;
  if (/google/.test(name)) score += 20;
  if (/microsoft/.test(name)) score += 15;
  if (voice.localService) score += 5;
  return score;
}

/** Queued speech synthesis for streamed sentences.
 *
 * Sentences arrive over the WebSocket while the model is still generating, so
 * they are queued and spoken in order -- playback starts on sentence 1 instead
 * of waiting for the whole reply.
 */
export function useSpeechSynthesis({ lang = "en-IN", rate = 1.02, onEnd } = {}) {
  const [voices, setVoices] = useState([]);
  const [voice, setVoice] = useState(null);
  const [speaking, setSpeaking] = useState(false);

  const queueRef = useRef([]);
  const speakingRef = useRef(false);
  const cancelledRef = useRef(false);
  const voiceRef = useRef(null);
  const doneRef = useRef(false); // stream finished; drain then fire onEnd
  const onEndRef = useRef(onEnd);
  // What we have said recently -- the echo guard compares heard text to this.
  const spokenRef = useRef("");

  useEffect(() => {
    onEndRef.current = onEnd;
  });
  useEffect(() => {
    voiceRef.current = voice;
  }, [voice]);

  // getVoices() is populated asynchronously; on Chrome the first call is empty.
  useEffect(() => {
    if (!synth) return undefined;
    const load = () => {
      const list = synth.getVoices();
      if (!list.length) return;
      setVoices(list);
      setVoice((current) => {
        if (current && list.some((v) => v.voiceURI === current.voiceURI)) return current;
        return [...list].sort((a, b) => scoreVoice(b, lang) - scoreVoice(a, lang))[0] || null;
      });
    };
    load();
    synth.addEventListener("voiceschanged", load);
    return () => synth.removeEventListener("voiceschanged", load);
  }, [lang]);

  const pump = useCallback(() => {
    if (!synth || speakingRef.current || cancelledRef.current) return;
    const next = queueRef.current.shift();
    if (next === undefined) {
      if (doneRef.current) {
        doneRef.current = false;
        setSpeaking(false);
        onEndRef.current?.();
      }
      return;
    }

    const utter = new SpeechSynthesisUtterance(next);
    utter.lang = lang;
    utter.rate = rate;
    utter.pitch = 1;
    if (voiceRef.current) utter.voice = voiceRef.current;

    speakingRef.current = true;
    setSpeaking(true);
    spokenRef.current = `${spokenRef.current} ${next}`.slice(-1200);

    const finish = () => {
      speakingRef.current = false;
      pump();
    };
    utter.onend = finish;
    utter.onerror = finish;

    synth.speak(utter);
  }, [lang, rate]);

  /** Queue one sentence for playback. */
  const enqueue = useCallback(
    (text) => {
      const clean = (text || "").trim();
      if (!clean) return;
      cancelledRef.current = false;
      queueRef.current.push(clean);
      setSpeaking(true);
      pump();
    },
    [pump],
  );

  /** Mark the stream complete: onEnd fires once the queue drains. */
  const finishStream = useCallback(() => {
    doneRef.current = true;
    if (!speakingRef.current && !queueRef.current.length) {
      doneRef.current = false;
      setSpeaking(false);
      onEndRef.current?.();
    }
  }, []);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    doneRef.current = false;
    queueRef.current = [];
    speakingRef.current = false;
    setSpeaking(false);
    try {
      synth?.cancel();
    } catch {
      /* ignore */
    }
  }, []);

  /** Browsers block speech until a user gesture has occurred. Called from the
   * Start button so the opening question is not silently swallowed. */
  const prime = useCallback(() => {
    if (!synth) return;
    try {
      const u = new SpeechSynthesisUtterance(" ");
      u.volume = 0;
      synth.speak(u);
    } catch {
      /* ignore */
    }
  }, []);

  // Chrome stops synthesis after ~15s of continuous speech. Sentence-sized
  // utterances mostly avoid it; this heartbeat covers the rest.
  useEffect(() => {
    if (!synth || !speaking) return undefined;
    const id = setInterval(() => {
      if (synth.speaking && !synth.paused) {
        synth.pause();
        synth.resume();
      }
    }, 10000);
    return () => clearInterval(id);
  }, [speaking]);

  useEffect(() => () => {
    try {
      synth?.cancel();
    } catch {
      /* ignore */
    }
  }, []);

  return {
    supported: speechSynthesisSupported,
    speaking,
    voices,
    voice,
    setVoice,
    enqueue,
    finishStream,
    cancel,
    prime,
    spokenRef,
  };
}
