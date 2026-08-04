/** The 20 seconds before the interview proper.
 *
 * Dropping someone straight into "explain the GIL" is jarring, and it is also
 * the moment where a broken microphone or a too-quiet speaker does the most
 * damage -- the candidate spends their first real answer discovering the audio
 * doesn't work. So the interviewer opens the way a person would: says hello,
 * checks they're comfortable, and waits for them to say they're ready.
 *
 * All of this is scripted in the browser rather than generated:
 *  - it is instant, so the call opens with a voice instead of a loading pause;
 *  - it cannot wander off-script or ask a real question early;
 *  - it stays OUT of the transcript, so "yeah I'm good, bit nervous" is never
 *    scored as evidence of technical skill.
 */

/** Spoken one sentence at a time so playback starts immediately and the
 * candidate can barge in between sentences. */
export const GREETING = [
  "Hey, welcome in — really glad you could make it.",
  "I'll be your interviewer today. This is just a relaxed conversation, no trick questions, so take your time and think out loud.",
  "Before we start — are you comfortable, and all set to go?",
];

export const NUDGE = [
  "No rush at all. Just say you're ready whenever you'd like to begin.",
];

const NOT_READY = [
  "hold", "wait", "moment", "minute", "sec", "second", "later", "not yet",
  "one min", "give me", "hang on", "no not", "nope", "water", "noisy",
];

const READY = [
  "ready", "yes", "yeah", "yep", "yup", "sure", "ok", "okay", "good", "great",
  "fine", "set", "go", "start", "begin", "lets", "let's", "comfortable",
  "all good", "i am", "im",
];

/** Read the candidate's answer to "are you ready?".
 *
 * Leans towards starting: a false "ready" costs nothing (the first question is
 * gentle and they can still take their time answering), whereas repeatedly
 * asking someone who already said yes is exactly the awkwardness this is
 * meant to avoid. Only a clear "give me a minute" holds. */
export function classifyReadiness(text) {
  const t = (text || "").toLowerCase();
  if (!t.trim()) return "unclear";
  if (NOT_READY.some((p) => t.includes(p))) return "not-ready";
  if (READY.some((p) => t.includes(p))) return "ready";
  return "unclear";
}

/** What the interviewer says back, before moving on. Varied a little so a
 * candidate retaking the interview doesn't hear the identical robot twice. */
export function acknowledgement(kind, seed = 0) {
  if (kind === "not-ready") {
    return pick(
      [
        "Of course, take your time. I'll be right here — just say the word.",
        "No problem at all, sort yourself out. Tell me when you're set.",
      ],
      seed,
    );
  }
  if (kind === "unclear") {
    return pick(
      ["Alright, let's get going then.", "Okay, let's jump in."],
      seed,
    );
  }
  return pick(
    [
      "Perfect, let's get started.",
      "Great — let's dive in then.",
      "Lovely. Okay, first one.",
    ],
    seed,
  );
}

function pick(list, seed) {
  return list[Math.abs(seed) % list.length];
}
