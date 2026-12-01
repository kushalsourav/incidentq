"""The fixed catalogue of repair actions. Nothing outside this list can be proposed, and nothing here is executed: repairs are simulated on dataset replays."""
from __future__ import annotations
from dataclasses import asdict, dataclass


@dataclass(frozen=True)
class Action:
    id: str
    title: str
    cost: int             # 1 (cheap) to 5
    risk: int             # 1 (safe) to 5
    blast_radius: str     # component | service | system
    reversible: bool      # can it be undone?
    needs_approval: bool  # a person must agree before it runs
    description: str

    def as_dict(self) -> dict:
        return asdict(self)


CATALOG: dict[str, Action] = {a.id: a for a in [
    Action("restart_component", "Restart the component", 2, 3, "component", False, False, "Stop and start the component. Clears stuck state but drops what is in flight, and cannot be undone."),
    Action("rollback_last_deploy", "Roll back the last deploy", 3, 3, "service", True, False, "Return the component to the version before its last deploy. A deploy can be rolled forward again."),
    Action("scale_out", "Scale out", 3, 1, "component", True, False, "Add capacity to the component. Easy to scale back in."),
    Action("shift_traffic_away", "Shift traffic away", 2, 4, "service", True, True, "Send callers to another copy of the component. Touches every caller, so a person must agree."),
    Action("raise_timeout", "Raise the timeout", 1, 2, "component", True, False, "Let callers wait longer for the component. It hides slowness rather than removing it."),
]}
CATALOG_NOTE = "A fixed list. A repair can only come from here."
