"""Create ONE improvement proposal from a stored evaluation through the existing endpoint (task 6.5). Makes no model request.

    cd backend && INCIDENTIQ_ENV_FILE=/nonexistent .venv/bin/python ../scripts/verify/create_proposal_from_evaluation.py <evaluation_id>

The endpoint `POST /api/evaluations/{id}/proposals` is called through a TestClient WITHOUT the application lifespan, so nothing else runs
(no start-up migration, no seeding, no scheduler). Outbound sockets are blocked for the duration of the call, so a model request would raise.
The script refuses to run when public demo mode is on (the endpoint writes) or when a proposal for the evaluation already exists (one proposal per run).
It writes the rows of one proposal and its `created` event to the database named by INCIDENTIQ_DB_PATH (default backend/data/incidentiq.sqlite) and nothing else.
"""
from __future__ import annotations
import json
import os
import socket
import sys

sys.path.insert(0, os.getcwd())


def main(evaluation_id: str) -> int:
    from fastapi.testclient import TestClient
    from app.main import app
    from app.readonly import enabled as public_demo
    from app.store import connect
    if public_demo():
        print("refused: public demo mode is on", file=sys.stderr)
        return 2
    with connect() as conn:
        if conn.execute("SELECT 1 FROM improvement_proposals WHERE source_evaluation_id=?", (evaluation_id,)).fetchone():
            print("refused: a proposal for this evaluation already exists", file=sys.stderr)
            return 3

    def blocked(*args, **kwargs):
        raise RuntimeError("outbound network is blocked while the proposal is created")
    real_connect, socket.socket.connect = socket.socket.connect, blocked
    try:
        response = TestClient(app).post(f"/api/evaluations/{evaluation_id}/proposals")
    finally:
        socket.socket.connect = real_connect
    print(json.dumps({"status_code": response.status_code, "body": response.json()}, indent=1, sort_keys=True))
    return 0 if response.status_code == 201 else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
