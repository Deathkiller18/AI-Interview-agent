import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Manages the user's webcam stream.
 *
 * Usage:
 *   const cam = useCamera();
 *   await cam.start();          // requests permission + starts stream
 *   cam.attach(videoElement);   // point a <video> at the stream
 *   cam.stop();                 // release the track
 *
 * cam.active  — stream is running
 * cam.error   — "cam-denied" | "cam-unavailable" | null
 */
export function useCamera() {
  const [active, setActive] = useState(false);
  const [error, setError] = useState(null);
  const streamRef = useRef(null);
  // We keep a ref to every <video> element that has been attached so we can
  // wire up the stream retroactively if attach() is called before start().
  const videoElRef = useRef(null);

  const start = useCallback(async () => {
    if (streamRef.current) return true; // already running
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
      });
      streamRef.current = stream;
      if (videoElRef.current) videoElRef.current.srcObject = stream;
      setActive(true);
      setError(null);
      return true;
    } catch (e) {
      const denied =
        e.name === "NotAllowedError" ||
        e.name === "PermissionDeniedError" ||
        e.name === "SecurityError";
      const missing =
        e.name === "NotFoundError" || e.name === "DevicesNotFoundError";
      setError(denied ? "cam-denied" : missing ? "cam-unavailable" : "cam-error");
      setActive(false);
      return false;
    }
  }, []);

  const stop = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoElRef.current) videoElRef.current.srcObject = null;
    setActive(false);
  }, []);

  /** Call this as a ref callback on a <video> element. */
  const attach = useCallback((el) => {
    videoElRef.current = el;
    if (el && streamRef.current) el.srcObject = streamRef.current;
  }, []);

  // Release track on unmount
  useEffect(() => () => {
    if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
  }, []);

  return { active, error, start, stop, attach, streamRef };
}
