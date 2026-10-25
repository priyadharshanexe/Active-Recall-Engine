# Active Recall Engine (A.R.E)

A college hackathon study assistant built with Python, Flask, JavaScript, and Gemini. Paste study notes to generate flashcards, quizzes, beginner-friendly explanations, or summaries.

## Current features

- Keyboard-accessible flashcards with hidden answers.
- Multiple-choice quizzes with one submission, explanations, and topics to revisit.
- Simplified explanations and revision summaries.
- Validated requests and AI responses, safe text rendering, visible errors, request limits, and timeouts.
- Responsive layouts and automated backend/browser regression tests.

Quiz history and decks are not saved. Spaced repetition and adaptive learning are not implemented. AI output can be incorrect; verify it against your notes.

## Run locally on Windows (PowerShell)

Requires Python 3.11 and a Gemini API key. Run these commands from the repository root:

```powershell
python -m venv .venv
./.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
Copy-Item backend/.env.example backend/.env
```

If `backend/.env` already exists, edit it rather than overwriting it. Set `GEMINI_API_KEY` to your key. `GEMINI_MODEL` defaults to `gemini-3.1-flash-lite`; select an available compatible Gemini model for your account if necessary.

```powershell
./.venv/Scripts/python.exe backend/app.py
```

Open http://127.0.0.1:5000. The development server runs without debug mode. With no key, the interface still loads and generation shows an explicit configuration error. There is no hidden fallback that presents sample output as live AI.

On Linux/macOS, use `python3 -m venv .venv` and `.venv/bin/python` in place of the Windows Python paths. Environment variables override values in `backend/.env`.

## Verification

Install test dependencies and run the backend tests from the repository root:

```powershell
./.venv/Scripts/python.exe -m pip install -r backend/requirements-dev.txt
./.venv/Scripts/python.exe -m pytest -q
```

Browser tests require Node.js 22 or newer:

```powershell
npm ci
npx playwright install chromium
npm test
```

Playwright starts a loopback-only Waitress test server automatically. Tests run at desktop and mobile widths and include accessibility checks. The test server never uses your Gemini key. Provider boundaries are mocked; these tests do not establish live generation quality or account/model availability. CI runs the same tests on Linux. Browser traces are retained on failures.

## API contract

`POST /generate` accepts an `application/json` object with `text` (a nonempty string, at most 12,000 characters before trimming) and `mode` (`flashcard`, `quiz`, `simplify`, or `summary`). Maximum request body: 64 KiB. Success returns the requested mode's validated data only:

```json
{"quiz":[{"question":"Example?","options":["A","B","C","D"],"answer_index":0,"topic":"Example topic","explanation":"Why A is correct."}]}
```

Other mode keys are `flashcards` (term/definition objects), `simplified_explanation` (string), and `summary` (string array). Errors return `{"error":"Readable message"}` with an appropriate status: 400/415 for invalid requests, 413 for oversized bodies, 429 for local limits, 503 for missing configuration, provider quota, or temporary provider failures, 504 for timeout, and 502 for other provider/response failures. Generation errors also include a safe machine-readable `code`. Temporary provider 500/502/503 responses become HTTP 503 with a retry hint. Logs record only mode, category, and numeric status, never provider exception bodies or notes. Unexpected server errors return 500 without internal details.

Generated strings are rendered as text, including any HTML-like content. Quiz answers use numeric indices, so punctuation and quotation marks do not affect grading.

## Deployment

Use Waitress rather than the Flask development server:

```powershell
Set-Location backend
../.venv/Scripts/waitress-serve.exe --listen=127.0.0.1:8000 --threads=4 --call app:create_app
```

On Linux, the corresponding executable is `../.venv/bin/waitress-serve`. Place the service behind an HTTPS reverse proxy. Configure keys using the hosting provider's secret environment settings. GitHub Pages can host your portfolio but cannot run this Python backend.

Generation defaults to 5 requests/minute and 50/day per source IP, plus a shared cap of 100/day across visitors. Counters include unsuccessful requests to protect the endpoint from repeated failures. Provider attempts have a 30-second HTTP timeout, no automatic retries, and mode-specific output caps of 768 to 2,304 tokens. Flash-Lite uses minimal reasoning and concise output instructions to reduce latency. The browser cancels waiting after 45 seconds; cancellation does not guarantee cancellation of provider work already in flight. These limits reduce usage but are not a monetary spending guarantee: set a provider billing budget as well.

`memory://` storage is suitable for local demos only: counters reset on restart and are separate per process. For public hosting, set `RATELIMIT_STORAGE_URI=redis://...` using a shared Redis instance (the client is already installed). Redis failures do not silently disable limits. Behind a reverse proxy, source IP defaults to the proxy IP, which conservatively groups visitors. Only configure forwarded-header trust for an exact, controlled proxy topology; arbitrary forwarded IP headers are not trusted by this app.

The model and SDK versions are recorded for reproducibility, but provider model lifecycles can change. Generation sends study notes to Google's Gemini service. Avoid confidential information; this app does not intentionally persist notes or generated results.

## Repository layout

- `backend/`: canonical runnable app, schemas, templates, styles, and locked runtime dependencies.
- `tests/`: backend and desktop/mobile browser checks.
- `.github/workflows/checks.yml`: CI configuration.
- `PROJECT_REVIEW.md`: original review and subsequent verification notes.

Local `hack/` folders are experimental prototypes, not the Flask application. Do not publish those as the live AI demo. Keep large source recordings out of the repository; use a compressed recording or a video host for portfolio previews.
