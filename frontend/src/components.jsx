import { formatTime } from "./useCountdown";

export function TimerBadge({ seconds }) {
  const danger = seconds <= 60;
  return (
    <div
      className={`px-4 py-1.5 rounded-full font-mono text-lg font-semibold tabular-nums ${
        danger ? "bg-red-100 text-red-700 animate-pulse" : "bg-slate-100 text-slate-700"
      }`}
    >
      ⏱ {formatTime(seconds)}
    </div>
  );
}

export function Bubble({ role, content }) {
  const isInterviewer = role === "interviewer";
  return (
    <div className={`flex ${isInterviewer ? "justify-start" : "justify-end"}`}>
      <div
        className={`max-w-[75%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
          isInterviewer
            ? "bg-white border border-slate-200 text-slate-800 rounded-tl-sm"
            : "bg-blue-600 text-white rounded-tr-sm"
        }`}
      >
        {content}
      </div>
    </div>
  );
}

export function TypingDots() {
  return (
    <div className="flex justify-start">
      <div className="bg-white border border-slate-200 rounded-2xl rounded-tl-sm px-4 py-3">
        <span className="inline-flex gap-1">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="w-2 h-2 bg-slate-400 rounded-full animate-bounce"
              style={{ animationDelay: `${i * 0.15}s` }}
            />
          ))}
        </span>
      </div>
    </div>
  );
}

export function ResultCard({ result }) {
  if (result.status === "evaluating" || result.score == null) {
    return (
      <div className="text-center py-10">
        <div className="text-4xl mb-3 animate-spin inline-block">⚙️</div>
        <p className="text-slate-600 font-medium">Evaluating your interview…</p>
        <p className="text-slate-400 text-sm mt-1">This takes a few seconds.</p>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <div className="text-center">
        <div
          className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-sm font-semibold ${
            result.verified ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"
          }`}
        >
          {result.verified ? "✓ Skill Verified" : "✗ Not Verified"}
        </div>
        <div className="mt-4 text-5xl font-bold text-slate-800 tabular-nums">
          {result.score}
          <span className="text-2xl text-slate-400">/100</span>
        </div>
        <div className="text-sm text-slate-500 mt-1">
          Confidence: {Math.round(result.confidence * 100)}%
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <div className="bg-green-50 border border-green-100 rounded-xl p-4">
          <h3 className="font-semibold text-green-800 text-sm mb-2">Strengths</h3>
          <ul className="space-y-1.5 text-sm text-green-900">
            {(result.strengths || []).map((s, i) => (
              <li key={i} className="flex gap-2">
                <span>•</span>
                <span>{s}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="bg-amber-50 border border-amber-100 rounded-xl p-4">
          <h3 className="font-semibold text-amber-800 text-sm mb-2">Gaps</h3>
          <ul className="space-y-1.5 text-sm text-amber-900">
            {(result.gaps || []).map((g, i) => (
              <li key={i} className="flex gap-2">
                <span>•</span>
                <span>{g}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
        <h3 className="font-semibold text-slate-700 text-sm mb-2">Assessor reasoning</h3>
        <p className="text-sm text-slate-600 leading-relaxed">{result.reasoning}</p>
      </div>
    </div>
  );
}
