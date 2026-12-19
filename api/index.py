# Vercel runs this file as a Python serverless function; vercel.json sends /api/* here.
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import create_app  # noqa: E402

app = create_app()
