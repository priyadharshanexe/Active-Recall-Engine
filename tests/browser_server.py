"""Loopback-only test server: real errors, no credentials or paid AI calls."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app import create_app
from waitress import serve

if __name__ == "__main__":
    serve(create_app({"GEMINI_API_KEY": "", "RATELIMIT_ENABLED": False}), host="127.0.0.1", port=5057)
