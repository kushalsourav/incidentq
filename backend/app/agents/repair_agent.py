"""The Repair agent: a LangChain create_agent agent with at most 2 model calls that explains the planner's chosen action in plain words.

It cannot choose an action: its only tool writes a justification and runbook steps, and the action comes from the rule-based planner's list. It cannot execute anything.
When no model is available or the budget is too low, a fixed template explains the action instead, and the event says so.
"""
from __future__ import annotations
import json
from typing import Any, Callable
from langchain.agents import create_agent
from langchain.agents.middleware import ModelCallLimitMiddleware
from langchain_core.messages import HumanMessage
from langchain_core.tools import StructuredTool
from pydantic import BaseModel, Field
from .llm import ModelBudgetExceeded, ProviderChatModel

Emit = Callable[..., int]
MAX_MODEL_CALLS = 2
SYSTEM_PROMPT = """You are the Repair explainer of an incident-response system. A rule-based planner has already chosen the repair action for a component whose cause the referee proved. You cannot choose or change the action and you cannot run anything.
Call write_explanation exactly once with: a justification of at most three plain sentences (why this action, in this order of reasons: it can be undone or not, its cost, its risk, what it touches), and 3 to 6 short runbook steps a person could follow to apply it, check it, and undo it if it can be undone.
Use only the facts you are given. Do not claim the repair will work: say what to check. Do not mention datasets, labels, or anything not in the facts."""


class Explanation(BaseModel):
    justification: str = Field(max_length=700)
    runbook_steps: list[str] = Field(min_length=2, max_length=6)


def template(plan: dict) -> dict:
    a = plan["action"]
    why = [f"{a['title']} is the first choice because " + a["reason"][0].lower() + a["reason"][1:]]
    steps = [f"Check that {plan['component']} still shows the change.", f"Apply: {a['description']}", "Watch the success checks for 10 minutes."]
    steps.append("Undo it if the checks do not hold." if a["reversible"] else "This cannot be undone, so confirm first.")
    return {"justification": " ".join(why), "runbook_steps": steps}


def explain(plan: dict, verdict_text: str, provider, emit: Emit) -> dict:
    """Returns {justification, runbook_steps, source, model_calls}. `provider` may be None (then the template is used)."""
    if not plan.get("action"):
        return {"justification": "", "runbook_steps": [], "source": "none", "model_calls": 0}
    if provider is None:
        return {**template(plan), "source": "template", "model_calls": 0, "note": "No model was used for the explanation."}
    out: dict[str, Any] = {}

    def write_explanation(justification: str, runbook_steps: list[str]) -> str:
        """Record the justification and the runbook steps for the chosen action. Call once."""
        try:
            e = Explanation(justification=justification, runbook_steps=[s[:200] for s in runbook_steps])
        except Exception as exc:  # noqa: BLE001 - tell the model what to fix
            return f"Rejected: {str(exc)[:200]}"
        out.update(e.model_dump())
        return "Recorded."

    tool = StructuredTool.from_function(func=write_explanation, name="write_explanation", description=(write_explanation.__doc__ or "").strip())
    budget = {"n": 0}
    model = ProviderChatModel(provider=provider, max_calls=MAX_MODEL_CALLS + 1, temperature=0.2, max_tokens=900, budget=budget)
    agent = create_agent(model, [tool], system_prompt=SYSTEM_PROMPT, middleware=[ModelCallLimitMiddleware(run_limit=MAX_MODEL_CALLS, exit_behavior="end")])
    facts = {"verdict": verdict_text, "component": plan["component"], "chosen_action": {k: plan["action"][k] for k in ("title", "description", "cost", "risk", "blast_radius", "reversible")},
             "alternatives": [{k: a[k] for k in ("title", "cost", "risk", "reversible")} for a in plan["alternatives"]], "gate": plan["gate"]["result"], "success_checks": [c["text"] for c in plan["success_checks"]]}
    error = None
    try:
        agent.invoke({"messages": [HumanMessage(content="Facts:\n" + json.dumps(facts, ensure_ascii=False))]}, {"recursion_limit": 8})
    except ModelBudgetExceeded as exc:
        error = f"model budget: {exc}"
    except Exception as exc:  # noqa: BLE001
        error = f"{type(exc).__name__}: {str(exc)[:200]}"
    if out:
        return {**out, "source": "model", "model_calls": budget["n"]}
    return {**template(plan), "source": "template", "model_calls": budget["n"], "note": "The model did not return a usable explanation, so a fixed template was used.", "technical": error}
