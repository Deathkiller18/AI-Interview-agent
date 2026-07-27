const words = (s) =>
  (s || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

/** Fraction of `heard`'s words that also appear in `spoken` (0..1).
 *
 * Used as the self-hear guard: if the microphone picks up the AI's own
 * synthesized voice through the speakers, speech recognition transcribes the
 * words the AI just said, and the interview starts talking to itself. Browser
 * echo cancellation removes most of it, but not all of it on laptop speakers --
 * so anything that closely matches what we just spoke is discarded.
 */
export function similarity(heard, spoken) {
  const a = words(heard);
  if (!a.length) return 0;
  const b = new Set(words(spoken));
  let hits = 0;
  for (const w of a) if (b.has(w)) hits++;
  return hits / a.length;
}

/** True when `heard` looks like our own TTS output rather than the candidate.
 *
 * Threshold choice is a deliberate trade-off, and it is only applied while the
 * AI is actually speaking:
 *   - Too low and real answers get dropped, because candidates naturally reuse
 *     the question's vocabulary ("the GIL means only one thread...").
 *   - Too high and the AI's own voice is accepted as an answer, and the
 *     interview starts talking to itself -- which corrupts the transcript the
 *     evaluator scores.
 * The second failure is much harder to recover from, so this leans towards
 * rejecting. The cost is a less twitchy barge-in; once playback ends the guard
 * no longer applies and the candidate can answer freely.
 *
 * Very short utterances ("yes", "okay", "right") overlap with the AI's wording
 * by chance, so they need near-total overlap before being called an echo. */
export function looksLikeEcho(heard, spoken, threshold = 0.75) {
  if (!spoken) return false;
  const n = words(heard).length;
  if (n === 0) return true;
  const score = similarity(heard, spoken);
  if (n <= 3) return score >= 0.95;
  return score >= threshold;
}
