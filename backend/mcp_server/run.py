"""Entry point used by .kiro/settings/mcp.json: `backend/.venv/bin/python backend/mcp_server/run.py`.
Works from any working directory by adding backend/ to sys.path."""
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

from mcp_server.server import main  # noqa: E402

if __name__ == "__main__":
    main()
