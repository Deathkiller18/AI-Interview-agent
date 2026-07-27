/** Echo-guard checks. Pure functions, no DOM needed.
 *
 * Run: node src/voice/textMatch.test.mjs
 *
 * These matter because both failure directions are bad and invisible at
 * runtime: too eager and real answers vanish from the transcript, too lax and
 * the AI's own synthesized voice gets recorded as the candidate's answer.
 */
import assert from "node:assert/strict";
import { looksLikeEcho, similarity } from "./textMatch.js";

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

console.log("textMatch: all echo-guard checks passed");
