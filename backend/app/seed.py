"""Seed data: one sample skill so the module works end-to-end out of the box."""
from sqlalchemy.orm import Session as DbSession

from . import models

PYTHON_PROGRAMMING_RUBRIC = {
    "topics": [
        {
            "name": "Core language fundamentals",
            "depth": "intermediate",
            "description": "Data types, mutability, comprehensions, iterators/generators, "
            "exception handling, context managers",
        },
        {
            "name": "Functions and OOP",
            "depth": "intermediate",
            "description": "Decorators, closures, classes vs dataclasses, dunder methods, "
            "inheritance vs composition",
        },
        {
            "name": "Standard library & ecosystem",
            "depth": "basic",
            "description": "collections, itertools, pathlib, virtual environments, pip/poetry, "
            "common third-party packages",
        },
        {
            "name": "Concurrency",
            "depth": "advanced",
            "description": "GIL, threading vs multiprocessing vs asyncio, when to use each",
        },
        {
            "name": "Testing & code quality",
            "depth": "intermediate",
            "description": "pytest, fixtures, mocking, type hints, linting",
        },
        {
            "name": "Real-world experience",
            "depth": "intermediate",
            "description": "Debugging war stories, performance profiling, packaging/deployment",
        },
    ],
    "scoring_criteria": [
        {
            "criterion": "Technical accuracy",
            "weight": 0.35,
            "description": "Answers are factually correct; misconceptions are penalized",
        },
        {
            "criterion": "Depth of understanding",
            "weight": 0.25,
            "description": "Can explain WHY, trade-offs, and internals — not just recite syntax",
        },
        {
            "criterion": "Practical experience",
            "weight": 0.25,
            "description": "Evidence of real hands-on work: concrete examples, debugging stories, "
            "awareness of production concerns",
        },
        {
            "criterion": "Communication",
            "weight": 0.15,
            "description": "Clear, structured explanations appropriate for a technical peer",
        },
    ],
    "level_expectations": {
        "junior": "Solid fundamentals, can explain core concepts, limited depth on internals",
        "mid": "Comfortable with OOP patterns, testing, ecosystem; some concurrency awareness",
        "senior": "Explains internals (GIL, memory model), trade-offs, and has production war stories",
    },
}


def seed_skills(db: DbSession) -> None:
    if db.query(models.Skill).filter(models.Skill.name == "Python Programming").first():
        return
    db.add(
        models.Skill(
            name="Python Programming",
            description="General-purpose Python proficiency: language, ecosystem, and practice.",
            rubric=PYTHON_PROGRAMMING_RUBRIC,
        )
    )
    db.commit()
