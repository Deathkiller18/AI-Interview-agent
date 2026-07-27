import { useEffect, useRef, useState } from "react";
import { Bubble, TypingDots } from "./components";

/** The original text-chat interview, unchanged in behaviour: it drives the
 * session over plain REST (`POST /session/{id}/message`), independently of the
 * voice WebSocket. This is the fallback whenever speech is unavailable. */
export default function ChatScreen({ messages, busy, onSend }) {
  const [input, setInput] = useState("");
  const scrollRef = useRef(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, busy]);

  const send = () => {
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    onSend(text);
  };

  return (
    <>
      <div ref={scrollRef} className="flex-1 overflow-y-auto space-y-4 py-4 pr-2">
        {messages.map((m, i) => (
          <Bubble key={i} role={m.role} content={m.content} />
        ))}
        {busy && <TypingDots />}
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-3 flex gap-3">
        <textarea
          rows={2}
          className="flex-1 resize-none text-sm px-2 py-1.5 focus:outline-none"
          placeholder="Type your answer… (Enter to send, Shift+Enter for newline)"
          value={input}
          disabled={busy}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <button
          onClick={send}
          disabled={busy || !input.trim()}
          className="self-end bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white font-semibold rounded-xl px-5 py-2.5 text-sm transition-colors"
        >
          Send
        </button>
      </div>
    </>
  );
}
