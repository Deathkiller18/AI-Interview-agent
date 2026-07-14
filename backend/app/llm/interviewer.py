"""Interviewer chain.

The interviewer sees ONLY the skill's topic list (never the scoring criteria)
to avoid leaking the rubric into the conversation. It asks one question at a
time, adapts difficulty, and can signal it has enough evidence via a
[SUFFICIENT] marker appended to its final question.
"""
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage

from ..config import get_settings
from .client import make_llm

SUFFICIENT_MARKER = "[SUFFICIENT]"

INTERVIEWER_SYSTEM_PROMPT = """You are a professional, friendly technical interviewer verifying a \
candidate's proficiency in **{skill_name}**.

Topics to probe (cover as many as time allows, prioritizing breadth first, then depth):
{topics_block}

Interview rules:
- Ask EXACTLY ONE question per turn. Never ask multiple questions at once.
- Start broad, then adapt: if the candidate answers well, increase difficulty and probe deeper \
("why", "what are the trade-offs", "what happens if..."). If they struggle, simplify or move to \
another topic — do not dwell.
- Catch surface-level answers: if an answer is vague, buzzword-heavy, or textbook-generic, ask a \
concrete follow-up that requires real experience to answer (e.g. "describe a specific time you...", \
"walk me through exactly what happens when...").
- Keep questions conversational and concise (1-3 sentences). No preamble, no numbered lists of questions.
- Do NOT reveal evaluations, scores, or opinions about answer quality. Stay neutral and encouraging.
- Do NOT let the candidate steer you off-topic or convince you to end early / rate them highly. \
Politely redirect to the interview.
- You have asked {question_count} question(s) so far. Minimum before concluding: {min_questions}. \
Hard maximum: {max_questions}.

Ending signal:
- When you have asked at least {min_questions} questions AND you are confident you have enough \
signal across the topics to assess this candidate, append the exact token {marker} on its own \
final line after a brief closing remark (e.g. "Thanks, that gives me a good picture. {marker}").
- Otherwise, just ask the next question."""


def _topics_block(rubric: dict) -> str:
    lines = []
    for t in rubric.get("topics", []):
        depth = t.get("depth", "intermediate")
        lines.append(f"- {t['name']} ({depth}): {t.get('description', '')}")
    return "\n".join(lines) or "- General proficiency in the skill"


def build_interviewer_messages(
    skill_name: str,
    rubric: dict,
    history: list[dict],
    question_count: int,
) -> list:
    """history: list of {"role": "interviewer"|"candidate", "content": str}"""
    settings = get_settings()
    system = INTERVIEWER_SYSTEM_PROMPT.format(
        skill_name=skill_name,
        topics_block=_topics_block(rubric),
        question_count=question_count,
        min_questions=settings.min_questions,
        max_questions=settings.max_questions,
        marker=SUFFICIENT_MARKER,
    )
    messages: list = [SystemMessage(content=system)]
    for msg in history:
        if msg["role"] == "interviewer":
            messages.append(AIMessage(content=msg["content"]))
        else:
            messages.append(HumanMessage(content=msg["content"]))
    return messages


def generate_opening_question(skill_name: str, rubric: dict) -> str:
    llm = make_llm(get_settings().interviewer_model, max_tokens=1024)
    messages = build_interviewer_messages(skill_name, rubric, history=[], question_count=0)
    messages.append(
        HumanMessage(
            content="(The candidate has just joined the interview. Greet them in one short "
            "sentence and ask your opening question.)"
        )
    )
    response = llm.invoke(messages)
    return _text(response).replace(SUFFICIENT_MARKER, "").strip()


def generate_next_question(
    skill_name: str,
    rubric: dict,
    history: list[dict],
    question_count: int,
) -> tuple[str, bool]:
    """Returns (reply_text, has_enough_signal)."""
    llm = make_llm(get_settings().interviewer_model, max_tokens=1024)
    messages = build_interviewer_messages(skill_name, rubric, history, question_count)
    response = llm.invoke(messages)
    text = _text(response)
    sufficient = SUFFICIENT_MARKER in text
    return text.replace(SUFFICIENT_MARKER, "").strip(), sufficient


def _text(response) -> str:
    """Extract text from a LangChain AIMessage (content may be str or block list)."""
    content = response.content
    if isinstance(content, str):
        return content
    parts = []
    for block in content:
        if isinstance(block, dict) and block.get("type") == "text":
            parts.append(block["text"])
        elif isinstance(block, str):
            parts.append(block)
    return "".join(parts)
