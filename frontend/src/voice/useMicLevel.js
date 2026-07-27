import { useCallback, useEffect, useRef, useState } from "react";

/** Microphone amplitude meter, for the pulsing orb and the mic pre-flight check.
 *
 * The constraints here matter more than the meter does: `echoCancellation`
 * makes the browser subtract the speaker output from the mic signal, which is
 * the first line of defence against the AI hearing its own synthesized voice
 * and interviewing itself. (The second is the text similarity guard in
 * textMatch.js -- AEC is good, not perfect, on laptop speakers.)
 */
export function useMicLevel() {
  const [level, setLevel] = useState(0);
  const [active, setActive] = useState(false);
  const [error, setError] = useState(null);

  const streamRef = useRef(null);
  const ctxRef = useRef(null);
  const rafRef = useRef(null);
  const levelRef = useRef(0);

  const stop = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    ctxRef.current?.close().catch(() => {});
    ctxRef.current = null;
    levelRef.current = 0;
    setLevel(0);
    setActive(false);
  }, []);

  const start = useCallback(async () => {
    if (streamRef.current) return true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      ctxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.75;
      source.connect(analyser);

      const buf = new Uint8Array(analyser.frequencyBinCount);
      let frame = 0;
      const tick = () => {
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        // Scaled so normal speech lands around 0.3-0.8 rather than hugging zero.
        const rms = Math.min(1, Math.sqrt(sum / buf.length) * 4);
        levelRef.current = rms;
        // Repainting every animation frame would re-render the whole call UI
        // 60x a second; ~15fps is plenty for a level meter.
        if (frame++ % 4 === 0) setLevel(rms);
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();

      setActive(true);
      setError(null);
      return true;
    } catch (e) {
      setError(e.name === "NotAllowedError" ? "mic-denied" : e.name || "mic-error");
      setActive(false);
      return false;
    }
  }, []);

  useEffect(() => stop, [stop]);

  return { level, levelRef, active, error, start, stop };
}
