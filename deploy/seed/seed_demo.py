"""Seed rerunnable, clearly fictional demo data into the local-http Aura stack."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from aura_demo_seed.cli import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
