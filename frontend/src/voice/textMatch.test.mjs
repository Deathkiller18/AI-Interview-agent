/** Echo-guard checks. Pure functions, no DOM needed.
 *
 * Run: node src/voice/textMatch.test.mjs
 *
 * These matter because both failure directions are bad and invisible at
 * runtime: too eager and real answers vanish from the transcript, too lax and
 * the AI's own synthesized voice gets recorded as the candidate's answer.
 */
import assert from "node:assert/strict";
import {
  isFillerOnly,
  looksIncomplete,
  looksLikeEcho,
  similarity,
  stripEcho,
} from "./textMatch.js";

const SPOKEN =
  "Okay, so can you explain the difference between an iterator and a generator, " +
  "and when you would reach for each one?";

// --- must be treated as echo: the mic picked up our own voice ---------------
assert.equal(
  looksLikeEcho("can you explain the difference between an iterator and a generator", SPOKEN),
  true,
  "verbatim playback must be rejected",
);
assert.equal(
  looksLikeEcho("and when you would reach for each one", SPOKEN),
  true,
  "tail of our own sentence must be rejected",
);

// --- must NOT be treated as echo: these are real answers --------------------
// The candidate naturally reuses the question's nouns; that alone is not echo.
assert.equal(
  looksLikeEcho(
    "a generator is lazy it yields one value at a time whereas an iterator is " +
      "any object implementing the iterator protocol so I reach for generators " +
      "when the sequence is huge or infinite",
    SPOKEN,
  ),
  false,
  "a real answer reusing question vocabulary must be accepted",
);
assert.equal(
  looksLikeEcho("I would use a generator for large log files", SPOKEN),
  false,
  "substantive answer must be accepted",
);

// Short confirmations overlap by chance -- only reject on near-total overlap.
assert.equal(looksLikeEcho("yes exactly", SPOKEN), false, "short answer must be accepted");
assert.equal(looksLikeEcho("hmm okay", SPOKEN), false, "filler must be accepted");

// --- edge cases -------------------------------------------------------------
assert.equal(looksLikeEcho("anything", ""), false, "nothing spoken yet => never echo");
assert.equal(looksLikeEcho("", SPOKEN), true, "empty transcription is not an answer");

assert.equal(similarity("", "abc"), 0);
assert.ok(similarity("iterator generator", SPOKEN) > 0.9);
assert.ok(similarity("kubernetes helm chart", SPOKEN) < 0.1);

// --- filler guard -----------------------------------------------------------
// Chrome finalizes hesitation noises as standalone results constantly. Sending
// one as an answer burns an interview turn and makes the interviewer reply to
// nothing, so these are swallowed while the mic keeps listening.
for (const noise of ["um", "uh", "hmm", "okay", "so", "", "   ", "yeah ok"]) {
  assert.equal(isFillerOnly(noise), true, `"${noise}" must not become a turn`);
}
for (const real of [
  "yes because the GIL",
  "a generator is lazy",
  "no I would use a set",
]) {
  assert.equal(isFillerOnly(real), false, `"${real}" is a real answer`);
}

// --- endpoint patience ------------------------------------------------------
// These decide whether we wait the extra second before deciding a turn ended.
// Getting them wrong cuts a candidate off mid-sentence, which is the single
// most damaging thing a voice interviewer can do.
// Note the shape of the heuristic: it fires on the LAST word only. A tail like
// "…is that a generator" reads as finished here and gets the shorter wait --
// the microphone-amplitude hold in useSpeechRecognition is what covers that
// case, not this function.
for (const midThought of [
  "the main difference is that",
  "I would use it because",
  "so the way it works is um",
  "well",
]) {
  assert.equal(looksIncomplete(midThought), true, `"${midThought}" is mid-thought`);
}
for (const settled of [
  "a generator is lazy and yields one value at a time",
  "I have used celery for that in production",
]) {
  assert.equal(looksIncomplete(settled), false, `"${settled}" is a finished thought`);
}

// --- echo stripping ---------------------------------------------------------
// A candidate who starts answering half a second early leaves the tail of our
// own question sitting in front of their words. Dropping the whole buffer (the
// old behaviour) silently ate the start of every eager answer.
assert.equal(
  stripEcho("and when you would reach for each one a generator is lazy", SPOKEN),
  "a generator is lazy",
  "our own tail must be trimmed, the answer kept",
);
assert.equal(
  stripEcho("kubernetes helm chart rollout strategy", SPOKEN),
  "kubernetes helm chart rollout strategy",
  "an unrelated answer must pass through untouched",
);
assert.equal(stripEcho("anything at all", ""), "anything at all", "nothing spoken => no-op");

console.log("textMatch: all echo-guard, filler and endpoint checks passed");
