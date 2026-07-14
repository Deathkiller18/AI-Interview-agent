"""Skills catalog CRUD — rubrics are editable data, not code."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session as DbSession

from .. import models, schemas
from ..database import get_db

router = APIRouter(prefix="/skills", tags=["skills"])


@router.get("", response_model=list[schemas.SkillResponse])
def list_skills(db: DbSession = Depends(get_db)):
    return [
        schemas.SkillResponse(
            id=s.id, name=s.name, description=s.description, rubric=s.rubric
        )
        for s in db.query(models.Skill).order_by(models.Skill.name).all()
    ]


@router.post("", response_model=schemas.SkillResponse, status_code=201)
def create_skill(payload: schemas.SkillCreate, db: DbSession = Depends(get_db)):
    existing = db.query(models.Skill).filter(models.Skill.name.ilike(payload.name)).first()
    if existing:
        raise HTTPException(status_code=409, detail="Skill already exists")
    skill = models.Skill(
        name=payload.name, description=payload.description, rubric=payload.rubric
    )
    db.add(skill)
    db.commit()
    db.refresh(skill)
    return schemas.SkillResponse(
        id=skill.id, name=skill.name, description=skill.description, rubric=skill.rubric
    )


@router.put("/{skill_id}", response_model=schemas.SkillResponse)
def update_skill(skill_id: str, payload: schemas.SkillCreate, db: DbSession = Depends(get_db)):
    skill = db.get(models.Skill, skill_id)
    if not skill:
        raise HTTPException(status_code=404, detail="Skill not found")
    skill.name = payload.name
    skill.description = payload.description
    skill.rubric = payload.rubric
    db.commit()
    db.refresh(skill)
    return schemas.SkillResponse(
        id=skill.id, name=skill.name, description=skill.description, rubric=skill.rubric
    )
