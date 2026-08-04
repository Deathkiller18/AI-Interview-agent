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

/** Words a candidate says while still assembling the sentence.
 * Kept separate from FILLER because "so" or "because" at the END of what we
 * heard is a strong signal more is coming, even though "so" alone is noise. */
const TRAILING_INCOMPLETE = new Set([
  // fillers / hesitation
  "um", "umm", "uh", "uhh", "er", "err", "hmm", "mmm", "ah", "eh", "like",
  // conjunctions and prepositions that cannot end a thought
  "and", "or", "but", "so", "because", "cause", "cos", "since", "if", "when",
  "while", "which", "that", "then", "than", "with", "without", "for", "from",
  "to", "of", "in", "on", "at", "by", "as", "is", "are", "was", "were", "the",
  "a", "an", "my", "your", "our", "their", "its", "it", "this", "these",
  "those", "we", "i", "you", "they", "he", "she",
  // spoken lead-ins to a list or explanation
  "means", "meaning", "basically", "actually", "also", "however", "example",
  "first", "second", "third", "finally", "lets", "let", "say", "think",
]);

/** Utterances that carry no answer content on their own. */
const FILLER_ONLY = new Set([
  "um", "umm", "uh", "uhh", "er", "err", "hmm", "mmm", "mm", "ah", "aah", "eh",
  "oh", "ok", "okay", "okey", "so", "like", "well", "right", "yeah", "yep",
  "yes", "no", "hello", "hi", "hey", "you", "the", "a", "and", "i",
]);

/** True when the transcript is nothing but hesitation noise.
 *
 * Chrome finalizes "um" as its own result all the time. Sending that as the
 * candidate's answer wastes an interview turn and makes the interviewer reply
 * to nothing, so these are swallowed and the mic keeps listening. */
export function isFillerOnly(text) {
  const w = words(text);
  if (!w.length) return true;
  if (w.length > 3) return false;
  return w.every((x) => FILLER_ONLY.has(x));
}

/** True when the candidate is audibly mid-thought.
 *
 * Endpointing on raw silence alone cuts people off: real answers contain
 * two-second thinking pauses after "and…" or "because…". When the tail looks
 * like this we wait noticeably longer before deciding the turn is over. */
export function looksIncomplete(text) {
  const w = words(text);
  if (!w.length) return true;
  // Barely anything heard yet -- almost certainly the start of a sentence.
  if (w.length <= 2) return true;
  return TRAILING_INCOMPLETE.has(w[w.length - 1]);
}

/** Drop the leading portion of `heard` that is really our own TTS echoing back.
 *
 * Used when the candidate barges in near the end of a question: the buffer is
 * "...reach for each one so a generator is lazy" -- the first half is us, the
 * second half is their answer. Dropping the whole buffer (the old behaviour)
 * silently ate the opening words of every eager answer. */
export function stripEcho(heard, spoken) {
  if (!spoken) return heard;
  const raw = (heard || "").trim().split(/\s+/).filter(Boolean);
  const norm = raw.map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const spokenWords = words(spoken);
  if (raw.length < MIN_ECHO_RUN + 1 || spokenWords.length < MIN_ECHO_RUN) return heard;

  // Word *overlap* cannot separate the two halves here -- a real answer opens
  // with the question's own vocabulary ("a generator is lazy…"). Word ORDER
  // can: the leaked audio is a verbatim run of what we just said, so take the
  // longest prefix that appears contiguously in our own speech and drop it.
  // Never strips the whole buffer; a fully-echoed one is `looksLikeEcho`'s job.
  const maxK = Math.min(norm.length - 1, spokenWords.length);
  for (let k = maxK; k >= MIN_ECHO_RUN; k--) {
    if (containsRun(spokenWords, norm.slice(0, k))) return raw.slice(k).join(" ");
  }
  return heard;
}

/** Shorter runs than this match by coincidence ("and when you"). */
const MIN_ECHO_RUN = 3;

function containsRun(haystack, needle) {
  if (!needle.length || needle.length > haystack.length) return false;
  for (let i = 0; i + needle.length <= haystack.length; i++) {
    let hit = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        hit = false;
        break;
      }
    }
    if (hit) return true;
  }
  return false;
}
