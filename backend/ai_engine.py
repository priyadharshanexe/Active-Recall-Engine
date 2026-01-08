import os
import json
from dotenv import load_dotenv
from google import genai

load_dotenv()

api_key = os.getenv("GEMINI_API_KEY")
print("✅ Gemini API key loaded:", api_key[:6] + "******")

client = genai.Client(api_key=api_key)

MODEL = "gemini-flash-latest"


def empty_response():
    return {
        "flashcards": [],
        "quiz": [],
        "simplified_explanation": "",
        "summary": []
    }


def safe_json_parse(text: str):
    if not text or not text.strip():
        return None

    cleaned = text.strip()
    cleaned = cleaned.replace("```json", "").replace("```", "").strip()

    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        return None


def generate_ai_response(text: str, mode: str):
    try:
        prompt_map = {
            "flashcard": f"""
Return JSON ONLY.
Format:
{{"flashcards":[{{"term":"...","definition":"..."}}]}}
Text:
{text}
""",
            "quiz": f"""
Return JSON ONLY.
Format:
{{"quiz":[{{"question":"...","options":["A","B","C","D"],"answer":"..."}}]}}
Text:
{text}
""",
            "simplify": f"""
Return JSON ONLY.
Format:
{{"simplified_explanation":"..."}}
Text:
{text}
""",
            "summary": f"""
Return JSON ONLY.
Format:
{{"summary":["point 1","point 2"]}}
Text:
{text}
"""
        }

        prompt = prompt_map.get(mode)
        if not prompt:
            return empty_response()

        response = client.models.generate_content(
            model=MODEL,
            contents=prompt
        )

        parsed = safe_json_parse(response.text)

        if not parsed or not isinstance(parsed, dict):
            return empty_response()

        # Normalize keys (guaranteed frontend-safe)
        return {
            "flashcards": parsed.get("flashcards", []),
            "quiz": parsed.get("quiz", []),
            "simplified_explanation": parsed.get("simplified_explanation", ""),
            "summary": parsed.get("summary", [])
        }

    except Exception as e:
        print("AI ENGINE ERROR:", e)
        return empty_response()
