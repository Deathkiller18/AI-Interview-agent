import { useEffect, useRef, useState } from "react";
import { useMicLevel } from "./voice/useMicLevel";
import { speechRecognitionSupported, useSpeechRecognition } from "./voice/useSpeechRecognition";
import { speechSynthesisSupported, useSpeechSynthesis } from "./voice/useSpeechSynthesis";

function LevelMeter({ level }) {
  const bars = 24;
  const lit = Math.round(level * bars);
  return (
    <div className="flex items-end gap-[3px] h-10">
      {Array.from({ length: bars }).map((_, i) => (
        <div
          key={i}
          className={`w-1.5 rounded-full transition-all duration-75 ${
            i < lit ? (i > bars * 0.8 ? "bg-red-400" : "bg-green-500") : "bg-slate-200"
          }`}
          style={{ height: `${20 + (i / bars) * 80}%` }}
        />
      ))}
    </div>
  );
}

function Check({ ok, label, hint }) {
  return (
    <div className="flex items-start gap-3">
      <span
        className={`mt-0.5 w-5 h-5 shrink-0 rounded-full grid place-items-center text-xs font-bold ${
          ok ? "bg-green-100 text-green-700" : "bg-slate-100 text-slate-400"
        }`}
      >
        {ok ? "✓" : "•"}
      </span>
      <div>
        <div className={`text-sm ${ok ? "text-slate-800" : "text-slate-500"}`}>{label}</div>
        {hint && <div className="text-xs text-slate-400 mt-0.5">{hint}</div>}
      </div>
    </div>
  );
}

/** Audio pre-flight, run BEFORE the interview clock starts.
 *
 * Discovering a dead microphone three questions into a timed interview is the
 * worst possible failure -- the timer is server-side and does not stop for it.
 * So we prove the mic, speech recognition and speech synthesis all work first,
 * exactly like a video-call app's "test your audio" step.
 */
export default function MicCheck({ lang, onLang, onReady, onUseText, onBack }) {
  const mic = useMicLevel();
  const tts = useSpeechSynthesis({ lang });
  const [heard, setHeard] = useState("");
  const [testedVoice, setTestedVoice] = useState(false);
  const startedRef = useRef(false);

  const stt = useSpeechRecognition({
    lang,
    // Snappier than the interview: here we only need to prove the mic works,
    // and `dropFiller` is off so a plain "hello" still counts as a pass.
    silenceMs: 1200,
    incompleteBonusMs: 400,
    dropFiller: false,
    getLevel: () => mic.levelRef.current,
    onTurn: (text) => setHeard(text),
  });

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    mic.start().then((ok) => {
      if (ok) stt.start();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const micOk = mic.active && !mic.error;
  const denied = mic.error === "mic-denied" || stt.error === "mic-denied";
  const sttOk = heard.trim().length > 0;
  const allOk = micOk && sttOk && testedVoice;

  const playTest = () => {
    tts.prime();
    tts.enqueue("Hi! I'm your interviewer. If you can hear me clearly, you're all set.");
    tts.finishStream();
    setTestedVoice(true);
  };

  const proceed = () => {
    stt.stop();
    mic.stop();
    tts.cancel();
    onReady();
  };

  if (!speechRecognitionSupported || !speechSynthesisSupported) {
    return (
      <div className="max-w-md mx-auto mt-20 bg-white rounded-2xl shadow-lg border border-slate-200 p-8">
        <h2 className="text-xl font-bold text-slate-800">Voice not supported here</h2>
        <p className="text-sm text-slate-500 mt-2 leading-relaxed">
          This browser doesn’t support the Web Speech API. Voice interviews work in{" "}
          <b>Chrome, Edge or Safari</b>. You can take the same interview as a text chat instead —
          it’s scored identically.
        </p>
        <button
          onClick={onUseText}
          className="mt-6 w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-lg py-2.5"
        >
          Continue as text chat
        </button>
        <button onClick={onBack} className="mt-2 w-full text-slate-500 text-sm py-2">
          Back
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto mt-16 bg-white rounded-2xl shadow-lg border border-slate-200 p-8">
      <h2 className="text-xl font-bold text-slate-800">Audio check</h2>
      <p className="text-slate-500 text-sm mt-1 mb-6">
        Let’s make sure your mic works <b>before</b> the interview timer starts.
      </p>

      {denied ? (
        <div className="bg-red-50 border border-red-100 rounded-xl p-4 text-sm text-red-800">
          <b>Microphone blocked.</b> Allow mic access from the icon in your browser’s address bar,
          then reload. Or take the interview as a text chat instead.
        </div>
      ) : (
        <>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-5">
            <div className="text-xs font-medium text-slate-500 mb-2">
              1. Say something — “hello, testing one two three”
            </div>
            <LevelMeter level={mic.level} />
            <div className="mt-3 text-sm min-h-[2.5rem]">
              {stt.interim && <span className="text-slate-400">{stt.interim}</span>}
              {heard && <span className="text-slate-800 font-medium">“{heard}”</span>}
              {!heard && !stt.interim && (
                <span className="text-slate-300">waiting to hear you…</span>
              )}
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-5">
            <div className="text-xs font-medium text-slate-500 mb-2">
              2. Check you can hear the interviewer
            </div>
            <button
              onClick={playTest}
              className="text-sm bg-white border border-slate-300 hover:border-blue-400 rounded-lg px-4 py-2 font-medium text-slate-700"
            >
              {tts.speaking ? "🔊 Playing…" : "▶ Play test voice"}
            </button>
          </div>
        </>
      )}

      <div className="space-y-2.5 mb-5">
        <Check ok={micOk} label="Microphone connected" />
        <Check ok={sttOk} label="Speech recognised" hint="We heard you clearly" />
        <Check ok={testedVoice} label="Interviewer voice audible" />
      </div>

      <div className="grid grid-cols-2 gap-3 mb-5">
        <label className="block">
          <span className="block text-xs font-medium text-slate-600 mb-1">Your accent</span>
          <select
            value={lang}
            onChange={(e) => onLang(e.target.value)}
            className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-sm bg-white"
          >
            <option value="en-IN">English (India)</option>
            <option value="en-US">English (US)</option>
            <option value="en-GB">English (UK)</option>
            <option value="en-AU">English (Australia)</option>
          </select>
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-slate-600 mb-1">Interviewer voice</span>
          <select
            value={tts.voice?.voiceURI || ""}
            onChange={(e) =>
              tts.setVoice(tts.voices.find((v) => v.voiceURI === e.target.value) || null)
            }
            className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-sm bg-white"
          >
            {tts.voices
              .filter((v) => v.lang?.startsWith("en"))
              .map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name}
                </option>
              ))}
          </select>
        </label>
      </div>

      <div className="bg-amber-50 border border-amber-100 rounded-lg px-3 py-2 text-xs text-amber-800 mb-5">
        🎧 <b>Headphones recommended.</b> On speakers the interviewer’s voice can leak into your
        mic and get transcribed as your answer.
      </div>

      <button
        onClick={proceed}
        disabled={!allOk}
        className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white font-semibold rounded-lg py-2.5 transition-colors"
      >
        {allOk ? "Start voice interview →" : "Complete the checks above"}
      </button>
      <div className="flex justify-between mt-3">
        <button onClick={onBack} className="text-slate-500 text-sm">
          ← Back
        </button>
        <button onClick={onUseText} className="text-slate-500 hover:text-blue-600 text-sm">
          Skip — use text chat
        </button>
      </div>
    </div>
  );
}
