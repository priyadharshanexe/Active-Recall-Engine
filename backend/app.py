"""Flask entry point. Run from backend/ or use waitress-serve --call app:create_app."""
import os
from pathlib import Path

from dotenv import load_dotenv
from flask import Flask, jsonify, render_template, request
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from werkzeug.exceptions import HTTPException

from ai_engine import GenerationError, SCHEMAS, generate_ai_response

MAX_TEXT_LENGTH = 12_000


def create_app(test_config=None):
    load_dotenv(Path(__file__).with_name(".env"))
    app = Flask(__name__)
    app.config.from_mapping(
        MAX_CONTENT_LENGTH=64 * 1024,
        GEMINI_API_KEY=os.getenv("GEMINI_API_KEY", "").strip(),
        GEMINI_MODEL=os.getenv("GEMINI_MODEL", "gemini-3.1-flash-lite"),
        RATELIMIT_STORAGE_URI=os.getenv("RATELIMIT_STORAGE_URI", "memory://"),
        RATELIMIT_HEADERS_ENABLED=True,
        GENERATION_LIMIT="5 per minute;50 per day",
        GLOBAL_GENERATION_LIMIT="100 per day",
    )
    if test_config:
        app.config.update(test_config)
    limiter = Limiter(key_func=get_remote_address, app=app, default_limits=[])
    # Keep the instance alive even when limits are disabled by a test config.
    app.extensions["generation_limiter"] = limiter

    @app.after_request
    def security_headers(response):
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self'; style-src 'self'; "
            "img-src 'self' data:; object-src 'none'; base-uri 'none'; "
            "frame-ancestors 'none'; form-action 'self'"
        )
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "same-origin"
        if request.path == "/generate":
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.errorhandler(HTTPException)
    def http_error(error):
        messages = {
            400: "Send a valid JSON object.",
            413: "Request too large. Use at most 12,000 characters of notes.",
            415: "Send the request as application/json.",
            429: "Generation limit reached. Please try again later.",
        }
        response = error.get_response()
        response.data = app.json.dumps({"error": messages.get(error.code, error.description)})
        response.content_type = "application/json"
        return response

    @app.route("/")
    def index():
        return render_template("index.html", max_text_length=MAX_TEXT_LENGTH)

    @app.post("/generate")
    @limiter.limit(lambda: app.config["GENERATION_LIMIT"])
    @limiter.shared_limit(lambda: app.config["GLOBAL_GENERATION_LIMIT"], scope="generation-budget", key_func=lambda: "all-visitors")
    def generate():
        data = request.get_json()
        if not isinstance(data, dict):
            return jsonify(error="Send a valid JSON object."), 400
        text, mode = data.get("text"), data.get("mode")
        if not isinstance(mode, str) or mode not in SCHEMAS:
            return jsonify(error="Choose flashcard, quiz, simplify, or summary."), 400
        if not isinstance(text, str) or not text.strip():
            return jsonify(error="Enter some study notes first."), 400
        if len(text) > MAX_TEXT_LENGTH:
            return jsonify(error="Use at most 12,000 characters of notes."), 400
        try:
            return jsonify(generate_ai_response(
                text.strip(), mode, api_key=app.config["GEMINI_API_KEY"], model=app.config["GEMINI_MODEL"],
            ))
        except GenerationError as error:
            # Record only controlled categories and numeric statuses, never
            # exception bodies, credentials, or the user's study material.
            app.logger.warning("Generation failed: mode=%s category=%s provider_status=%s http_status=%s",
                               mode, error.code, error.provider_status, error.status)
            response = jsonify(error=str(error), code=error.code)
            response.status_code = error.status
            if error.retry_after is not None:
                response.headers["Retry-After"] = str(error.retry_after)
            return response
        except Exception:
            app.logger.error("Unexpected generation failure")
            return jsonify(error="Generation failed. Please try again later."), 500

    return app


app = create_app()

if __name__ == "__main__":
    # Local development: refresh edited templates without enabling the debugger.
    app.jinja_env.auto_reload = True
    app.run(debug=False)
