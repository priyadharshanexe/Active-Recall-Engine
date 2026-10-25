import json
from types import SimpleNamespace
from unittest.mock import MagicMock

import httpx
import pytest
from google.genai import errors

import ai_engine
import app as app_module

QUESTION = {
    "question": "Which word includes quotes?", "options": ['He said "yes"', "No", "Maybe", "Never"],
    "answer_index": 0, "topic": "Quoted text", "explanation": "The first option contains quotation marks.",
}
VALID = {
    "flashcard": {"flashcards": [{"term": "Cell", "definition": "Unit of life"}]},
    "quiz": {"quiz": [QUESTION]},
    "simplify": {"simplified_explanation": "Cells are building blocks."},
    "summary": {"summary": ["Living things contain cells."]},
}


@pytest.fixture
def client():
    return app_module.create_app({"TESTING": True, "RATELIMIT_ENABLED": False, "GEMINI_API_KEY": ""}).test_client()


def test_home_assets_and_headers(client):
    page = client.get("/")
    assert page.status_code == 200
    assert b'name="viewport"' in page.data
    assert b"onclick=" not in page.data
    assert "unsafe-inline" not in page.headers["Content-Security-Policy"]
    assert page.headers["X-Content-Type-Options"] == "nosniff"
    for filename in ["script.js", "style.css"]:
        assert client.get("/static/" + filename).status_code == 200


@pytest.mark.parametrize("kwargs,status", [
    ({}, 415),
    ({"data": "{", "content_type": "application/json"}, 400),
    ({"data": "null", "content_type": "application/json"}, 400),
    ({"json": []}, 400),
    ({"json": {}}, 400),
    ({"json": {"mode": [], "text": "notes"}}, 400),
    ({"json": {"mode": "wrong", "text": "notes"}}, 400),
    ({"json": {"mode": "summary", "text": "  "}}, 400),
    ({"json": {"mode": "summary", "text": {"a": 1}}}, 400),
    ({"json": {"mode": "summary", "text": "a" * 12001}}, 400),
    ({"data": "a" * 65537, "content_type": "application/json"}, 413),
])
def test_invalid_requests_never_call_provider(client, monkeypatch, kwargs, status):
    provider = MagicMock()
    monkeypatch.setattr(app_module, "generate_ai_response", provider)
    response = client.post("/generate", **kwargs)
    assert response.status_code == status
    assert isinstance(response.json["error"], str)
    assert response.headers["Cache-Control"] == "no-store"
    provider.assert_not_called()


@pytest.mark.parametrize("mode", VALID)
def test_valid_generation_contract(client, monkeypatch, mode):
    provider = MagicMock(return_value=VALID[mode])
    monkeypatch.setattr(app_module, "generate_ai_response", provider)
    response = client.post("/generate", json={"text": " notes ", "mode": mode})
    assert response.status_code == 200
    assert response.json == VALID[mode]
    assert provider.call_args.args == ("notes", mode)


def test_input_boundary(client, monkeypatch):
    monkeypatch.setattr(app_module, "generate_ai_response", lambda *a, **k: VALID["summary"])
    assert client.post("/generate", json={"text": "a" * 12000, "mode": "summary"}).status_code == 200


def test_missing_key_is_an_explicit_service_error(client):
    response = client.post("/generate", json={"text": "notes", "mode": "summary"})
    assert response.status_code == 503
    assert "not configured" in response.json["error"]
    assert not client.application.debug


@pytest.mark.parametrize("status", [502, 503, 504])
def test_generation_errors_preserve_status(client, monkeypatch, status):
    def fail(*args, **kwargs):
        raise ai_engine.GenerationError("Please retry later.", status)
    monkeypatch.setattr(app_module, "generate_ai_response", fail)
    response = client.post("/generate", json={"text": "notes", "mode": "summary"})
    assert response.status_code == status
    assert response.json == {"error": "Please retry later.", "code": "generation_failed"}


def test_unexpected_errors_do_not_expose_details(client, monkeypatch, caplog):
    def fail(*args, **kwargs):
        raise RuntimeError("private-provider-details")
    monkeypatch.setattr(app_module, "generate_ai_response", fail)
    response = client.post("/generate", json={"text": "notes", "mode": "summary"})
    assert response.status_code == 500
    assert "private-provider-details" not in response.text + caplog.text


@pytest.mark.parametrize("mode", VALID)
def test_model_response_validation(mode):
    assert ai_engine.validate_response(json.dumps(VALID[mode]), mode) == VALID[mode]


@pytest.mark.parametrize("mode,payload", [
    ("summary", "not json"), ("summary", None), ("summary", "[]"),
    ("summary", '{"summary":"wrong type"}'), ("summary", '{"summary":[]}'),
    ("summary", '{"summary":["  "]}'), ("summary", '{"summary":[123]}'),
    ("summary", json.dumps({"summary": ["a"] * 21})),
    ("summary", json.dumps({"summary": ["a" * 5001]})),
    ("summary", json.dumps({"summary": ["a"], "unexpected": True})),
    ("quiz", '{"quiz":null}'), ("quiz", '{"quiz":[{}]}'),
    ("quiz", json.dumps({"quiz": [{**QUESTION, "answer_index": 4}]})),
    ("quiz", json.dumps({"quiz": [{**QUESTION, "answer_index": "0"}]})),
    ("quiz", json.dumps({"quiz": [{**QUESTION, "answer_index": True}]})),
    ("quiz", json.dumps({"quiz": [{**QUESTION, "options": ["same", "SAME", "third", "last"]}]})),
    ("quiz", json.dumps({"quiz": [{**QUESTION, "options": ["a", "b"]}]})),
    ("flashcard", '{"flashcards":[{"term":"x"}]}'),
    ("simplify", '{"simplified_explanation":" "}'),
])
def test_invalid_model_results_are_rejected(mode, payload):
    with pytest.raises(ai_engine.GenerationError):
        ai_engine.validate_response(payload, mode)


@pytest.fixture
def sdk(monkeypatch):
    client = MagicMock()
    factory = MagicMock()
    factory.return_value.__enter__.return_value = client
    monkeypatch.setattr(ai_engine.genai, "Client", factory)
    return factory, client


@pytest.mark.parametrize("mode", VALID)
def test_sdk_uses_schema_timeout_and_configured_model(sdk, mode):
    factory, client = sdk
    client.models.generate_content.return_value = SimpleNamespace(text=json.dumps(VALID[mode]))
    assert ai_engine.generate_ai_response("notes", mode, api_key="test-key", model="configured-model") == VALID[mode]
    assert factory.call_args.kwargs["http_options"].timeout == 30000
    assert factory.call_args.kwargs["http_options"].retry_options.attempts == 1
    kwargs = client.models.generate_content.call_args.kwargs
    assert kwargs["model"] == "configured-model"
    assert kwargs["config"].response_mime_type == "application/json"
    assert kwargs["config"].response_json_schema == ai_engine.SCHEMAS[mode].model_json_schema()
    assert kwargs["config"].max_output_tokens == ai_engine.OUTPUT_TOKEN_LIMITS[mode]
    factory.return_value.__exit__.assert_called_once()


@pytest.mark.parametrize("model,level", [
    ("gemini-3.1-flash-lite", "MINIMAL"),
    ("gemini-3.5-flash-lite", "MINIMAL"),
    ("gemini-3.8-flash", "LOW"),
    ("gemini-2.5-flash", None),
])
def test_thinking_settings_are_compatible(model, level):
    config = ai_engine.thinking_config(model)
    assert (config.thinking_level if config else None) == level


@pytest.mark.parametrize("failure,status", [
    (httpx.ReadTimeout("secret"), 504), (TimeoutError("secret"), 504),
    (errors.APIError(429, {"error": {"message": "secret"}}), 503),
    (errors.APIError(504, {"error": {"message": "secret"}}), 504),
    (errors.APIError(403, {"error": {"message": "secret"}}), 503),
    (errors.APIError(404, {"error": {"message": "secret"}}), 503),
    (errors.APIError(500, {"error": {"message": "secret"}}), 503),
    (errors.APIError(502, {"error": {"message": "secret"}}), 503),
    (errors.APIError(503, {"error": {"message": "secret"}}), 503),
    (RuntimeError("secret"), 502),
])
def test_provider_errors_are_safe(sdk, failure, status):
    _, client = sdk
    client.models.generate_content.side_effect = failure
    with pytest.raises(ai_engine.GenerationError) as raised:
        ai_engine.generate_ai_response("notes", "summary", api_key="test-key", model="model")
    assert raised.value.status == status
    assert "secret" not in str(raised.value)


@pytest.mark.parametrize("provider_status", [500, 502, 503])
def test_provider_failure_is_diagnosable_and_never_automatically_retried(client, sdk, caplog, provider_status):
    client.application.config["GEMINI_API_KEY"] = "private-key"
    _, provider = sdk
    provider.models.generate_content.side_effect = errors.APIError(provider_status, {"error": {"message": "private-provider-details"}})
    response = client.post("/generate", json={"mode": "simplify", "text": "private-study-material"})
    assert response.status_code == 503
    assert response.json["code"] == "provider_unavailable"
    assert "temporarily unavailable" in response.json["error"]
    assert response.headers["Retry-After"] == "5"
    assert f"provider_status={provider_status}" in caplog.text
    assert "mode=simplify" in caplog.text
    for private in ["private-key", "private-provider-details", "private-study-material"]:
        assert private not in response.text + caplog.text
    provider.models.generate_content.assert_called_once()


def test_per_visitor_limit(monkeypatch):
    app = app_module.create_app({"TESTING": True, "GENERATION_LIMIT": "2 per minute", "GLOBAL_GENERATION_LIMIT": "100 per day"})
    provider = MagicMock(return_value=VALID["summary"])
    monkeypatch.setattr(app_module, "generate_ai_response", provider)
    client = app.test_client()
    for _ in range(2):
        assert client.post("/generate", json={"text": "notes", "mode": "summary"}).status_code == 200
    response = client.post("/generate", json={"text": "notes", "mode": "summary"})
    assert response.status_code == 429 and response.json["error"]
    assert "Retry-After" in response.headers
    assert provider.call_count == 2


def test_global_limit_applies_across_visitors(monkeypatch):
    app = app_module.create_app({"TESTING": True, "GENERATION_LIMIT": "100 per minute", "GLOBAL_GENERATION_LIMIT": "2 per day"})
    provider = MagicMock(return_value=VALID["summary"])
    monkeypatch.setattr(app_module, "generate_ai_response", provider)
    client = app.test_client()
    for ip, expected in [("127.0.0.1", 200), ("127.0.0.2", 200), ("127.0.0.3", 429)]:
        response = client.post("/generate", json={"text": "notes", "mode": "summary"}, environ_base={"REMOTE_ADDR": ip})
        assert response.status_code == expected
    assert provider.call_count == 2
