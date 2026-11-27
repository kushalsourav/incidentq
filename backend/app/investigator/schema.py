"""Typed investigation answer and citation validation."""
from __future__ import annotations
import json
import re
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

IdList = list[str]


class Hypothesis(BaseModel):
    model_config = ConfigDict(extra="forbid")
    statement: str = Field(min_length=1, max_length=600)
    stance: Literal["supported", "rejected", "unresolved"]
    evidence_ids: IdList = Field(default_factory=list, max_length=20)


class Claim(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1, max_length=600)
    evidence_ids: IdList = Field(default_factory=list, max_length=20)


class Answer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["diagnosed", "insufficient_evidence"]
    summary: str = Field(default="", max_length=1500)
    root_cause: str | None = Field(default=None, max_length=600)
    root_cause_evidence_ids: IdList = Field(default_factory=list, max_length=20)
    hypotheses: list[Hypothesis] = Field(default_factory=list, max_length=8)
    claims: list[Claim] = Field(default_factory=list, max_length=20)
    next_checks: list[str] = Field(default_factory=list, max_length=10)
    confidence: float = Field(default=0.0, ge=0.0, le=1.0)

    @model_validator(mode="after")
    def _consistent(self):
        if self.status == "diagnosed" and not (self.root_cause or "").strip():
            raise ValueError("status 'diagnosed' requires a root_cause")
        if self.status == "insufficient_evidence" and (self.root_cause or "").strip():
            raise ValueError("status 'insufficient_evidence' must not include a root_cause")
        return self


class AnswerInvalid(ValueError):
    pass


_FENCE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)


def parse_answer(text: str | None) -> Answer:
    if not text or not text.strip():
        raise AnswerInvalid("Empty final answer")
    cleaned = _FENCE.sub("", text.strip())
    try:
        return Answer.model_validate(json.loads(cleaned))
    except json.JSONDecodeError as exc:
        raise AnswerInvalid(f"Final answer is not valid JSON: {exc.msg}") from exc
    except ValidationError as exc:
        problems = "; ".join(f"{'.'.join(str(p) for p in e['loc']) or 'answer'}: {e['msg']}" for e in exc.errors()[:6])
        raise AnswerInvalid(f"Final answer failed validation: {problems}") from exc


def collect_citations(answer: Answer) -> list[tuple[str, str]]:
    """Return (ref, evidence_id) pairs for every citation in the answer."""
    pairs = [("root_cause", e) for e in answer.root_cause_evidence_ids]
    for i, h in enumerate(answer.hypotheses):
        pairs += [(f"hypothesis:{i}", e) for e in h.evidence_ids]
    for i, c in enumerate(answer.claims):
        pairs += [(f"claim:{i}", e) for e in c.evidence_ids]
    return pairs
