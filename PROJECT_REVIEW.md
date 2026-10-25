# Active Recall Engine: portfolio readiness review

> Historical review of the original code. The listed defects have since been repaired; see [FIX_VERIFICATION.md](FIX_VERIFICATION.md) for current changes, verification, and remaining deployment limits.

Reviewed on 25 October 2026. Scope: tracked Flask application in `backend/`, README, local untracked `hack/` prototypes, and the public portfolio page. No application code was changed. No real Gemini requests were made or credentials displayed.

## Assessment

A coherent hackathon MVP: notes become flashcards, multiple-choice quizzes, simplified explanations, and summaries. Flask routes, the AI adapter, templates, and static assets are separated clearly. Flashcards hide their definitions, and quiz mistakes feed a revision list. This is suitable material for a portfolio case study after the reliability and rendering issues below are addressed.

The current implementation demonstrates API integration and a basic learning workflow. It does not yet implement persistent progress, spaced repetition, or adaptive assessment. Avoid describing those as existing features. There is no evidence here measuring improved retention or reduced study time.

## Findings, ordered by priority

### 1. High: generated content is interpreted as HTML

Locations: `backend/static/script.js:66`, `:85`, `:114`, `:121`, `:172`, `:191`.

AI-generated terms, definitions, questions, options, explanations, and summaries are interpolated into `innerHTML`. Model output is an untrusted input boundary. HTML with an event handler reaches the output unchanged; if such output is returned, a browser can execute it in the application origin. Quiz option strings are also placed inside quoted HTML attributes: an ordinary option containing a double quote can break its value and cause incorrect grading.

Verification: a mocked flashcard term containing an image event handler remained raw in the generated markup. An option containing `He said "yes"` produced a malformed value attribute. This verified the unsafe rendering path, not a live provider exploit or browser execution.

Fix: construct elements with `document.createElement`, assign visible strings through `textContent`, and assign radio values through DOM properties. Prefer option IDs or numeric indices for grading. If rich text is later needed, sanitize it using an appropriate maintained sanitizer. A stricter content security policy can provide additional protection after removing inline handlers.

### 2. High: failures masquerade as successful generation

Locations: `backend/app.py:18-33`, `backend/ai_engine.py:80-95`, `backend/static/script.js:55`.

Malformed JSON, missing content type, arrays, and null request bodies all produce HTTP 200 with empty output. Provider exceptions and invalid model JSON do the same. The frontend's `data.error` branch is therefore not reached for these failures, and HTTP status is never checked. The route's exception response also changes `summary` from a list to a string.

Verification: Flask test-client requests reproduced all of these cases. A simulated provider failure returned HTTP 200 and empty arrays.

Fix: reject invalid requests with an appropriate 4xx response; return explicit, consistently shaped error JSON for upstream and configuration failures; distinguish timeouts, unavailable service, and quota failures where practical. Check `res.ok` in the frontend, show a useful retry message, and handle empty results explicitly.

### 3. High: no application-level protection for a public paid API endpoint

Locations: `backend/app.py:15-23`, `backend/ai_engine.py:75-78`.

There are no application-level limits on input length, request body size, request frequency, or generation output. Empty text and object-valued text both reach the mocked model call. Once publicly deployed, anyone able to reach this endpoint could repeatedly trigger provider work. External hosting protections were not available for inspection.

Fix: validate a JSON object with a supported mode and a nonempty bounded string; cap request and output sizes; add rate limits and a spending policy for the demo. Authentication is useful for private saved decks, but a public demo can instead use sample data and strict generation limits. Add an explicit timeout policy and bounded retries only for suitable transient failures.

### 4. Medium: missing API key crashes application import

Location: `backend/ai_engine.py:8-11`.

`api_key[:6]` raises `TypeError` when the environment variable is absent, before Flask can start. The startup log also prints part of the key unnecessarily.

Verification: importing the actual engine source with dotenv loading disabled and no environment key reproduced `TypeError: 'NoneType' object is not subscriptable`.

Fix: validate configuration with a clear message, remove key-prefix logging, and provide a placeholder `.env.example`. Keep secrets server-side. The existing `backend/.env` is ignored by Git; its contents were not read.

### 5. Medium: parsed JSON is not validated against the frontend contract

Location: `backend/ai_engine.py:80-90`.

Checking that the top-level value is a dictionary does not validate its contents. `{"summary":"a string"}`, `{"quiz":null}`, and `{"quiz":[{}]}` all pass through. The frontend then fails when it calls `.map` or accesses question fields. Quiz answers need not match any option, which can make a question impossible to answer correctly.

Verification: all these malformed model responses were accepted by the real adapter source with a mocked provider. The wrong summary type produced the generic frontend error in the JavaScript harness.

Fix: use a schema for every mode, validate the provider result locally, require nonempty usable results, and enforce that a question's answer identifies one of its options. Gemini supports schema-constrained output, but local semantic validation is still necessary: https://ai.google.dev/gemini-api/docs/generate-content/structured-output

### 6. Medium: quiz submission leaves inconsistent state

Locations: `backend/static/script.js:81-107`, `:136-159`.

Each submission appends another score. Changing an answer and resubmitting adds the new correctness class without removing the previous one. `innerHTML +=` recreates the existing quiz DOM and can reset live form state. A new quiz clears the weak-area array but leaves the old weak-area display visible. An empty generated quiz still receives a Submit button and can report `0 / 0` with a congratulatory weak-area message.

Verification: the JavaScript harness reproduced duplicate score blocks, simultaneous `wrong` and `correct` classes, stale weak-area display after generation, and the empty-quiz success message. Browser form-state reset was identified from the DOM replacement operation and was not browser-tested.

Fix: define a single submission policy, update a dedicated score element, clear old correctness classes if retries are supported, reset rendered weak-area state for new quizzes, and prevent submission for empty quizzes. Show correct answers and an explanation to close the learning loop.

### 7. Medium: mobile and keyboard use need attention

Locations: `backend/templates/index.html:3-7`, `:39-57`, textarea elements; `backend/static/style.css`.

The HTML has no viewport meta tag. CSS has a fixed two-column mode grid and no media queries. The fixed navbar can crowd narrow layouts. Mode tiles and generated flashcards are clickable divs without keyboard interaction. Textareas rely on placeholders rather than explicit labels, and focus outlines are removed from textareas.

Fix: add viewport configuration, responsive single-column layouts, native buttons or links, visible focus states, explicit textarea labels, and an announced loading/error region. Verify desktop and narrow mobile widths in a browser; that visual check has not been performed in this review.

### 8. Low: generate button labels are corrupted

Location: `backend/static/script.js:128`.

The cleanup changes `Generating...` to `Generat`, regardless of the original button label.

Verification: reproduced in the JavaScript harness.

Fix: save the original label before setting the loading text and restore it in `finally`.

### 9. Portfolio setup and deployment gaps

- `README.md:30-33` gives root-level commands even though the requirements and entry point are in `backend/`; the fenced code block is not closed. Document virtual environment setup, `cd backend`, environment configuration, and startup.
- `backend/requirements.txt` has no version constraints or lock file, so fresh installs are not reproducible.
- `backend/app.py:37` enables Flask debug mode when run directly. Use a production server and explicit production configuration before public deployment.
- `gemini-flash-latest` is a moving model alias. Make the model configurable and record the tested model and dependency versions for the demo.
- No automated test suite, CI configuration, or deployment configuration was found among tracked files.
- The Flask app does not serve `hack/`. Those local prototypes are untracked. `hack/script.js` uses sentence heuristics rather than Gemini; the nested prototypes mainly demonstrate particle UI behavior. Choose one canonical interface before presenting the project.
- The local `ARE.mp4` is about 213 MB and is untracked. Use a compressed preview or a suitable video host for the portfolio instead of committing the raw recording.

## Verification performed

- Parsed all local Python source files for syntax and checked the main frontend JavaScript with `node --check`.
- Served the homepage and both static assets through Flask's test client: HTTP 200.
- Exercised all four modes with valid mocked provider responses: expected payloads returned.
- Reproduced malformed requests, upstream failure, invalid JSON, wrong field types, and invalid quiz answer contracts using Flask and the actual engine source with a mocked SDK.
- Ran the actual frontend script in Node's VM with a minimal document/fetch harness to verify unsafe markup construction, malformed option attributes, button label corruption, quiz state issues, and schema failure handling.
- Read the public portfolio HTML: the Projects section currently has an update placeholder, and the page presents Python backend and integration experience.

Limits: `google-genai` and pytest are not installed in the active Python environment. Provider behavior, credentials, model availability, live latency, real generation quality, browser JavaScript execution, visual layout, and production hosting were not validated. Mocked happy-path checks do not prove that live generation works.

## Recommended improvement order

1. Repair safe rendering, request/response validation, explicit errors, configuration handling, and quiz state.
2. Add regression tests for those failure boundaries, pin dependencies, improve setup instructions, and add CI.
3. Create a predictable sample-notes demo with a clearly identified offline fallback, then verify mobile and keyboard use.
4. Add saved decks and quiz attempts, followed by a review queue with confidence feedback and spaced repetition. These features would give the application more depth as a learning tool and demonstrate persistence and backend design.
5. Add question topics, answer explanations, and links back to source passages. Measure generation correctness and usability on a small documented sample before making learning-outcome claims.

## Suggested portfolio presentation

Title: **Active Recall Engine — AI Study Assistant**

Description: **Built a Flask application that converts study notes into flashcards, multiple-choice quizzes, simplified explanations, and revision summaries using Gemini. Implemented interactive answer reveal, quiz scoring, and a revision list based on missed questions.**

Show a screenshot or short recording of the actual Flask app, explain your personal contribution and hackathon constraints, link the source if you choose to make it accessible, and include a working demo or clearly labeled recorded demo. Emphasize error handling and tests once implemented. Do not call it production-ready or claim adaptive learning, persistent analytics, or measured retention gains until those are supported.
