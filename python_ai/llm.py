"""Klien HTTP Groq (OpenAI-compatible) untuk vision dan text JSON completion."""
import base64
import json
import requests
from python_ai.config import settings


def extract_json(raw_text: str) -> dict:
    if not raw_text:
        raise ValueError("Respons AI kosong.")
    cleaned = raw_text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.replace("```json", "", 1).replace("```", "").strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end > start:
            return json.loads(cleaned[start : end + 1])
        raise ValueError("Respons AI bukan JSON yang valid.")


DEFAULT_TEXT_FALLBACK = "openai/gpt-oss-120b"
DEFAULT_VISION_FALLBACK = "meta-llama/llama-4-scout-17b-16e-instruct"


def request_ai(messages: list[dict], model: str, fallback_model: str | None = None) -> dict:
    if not settings.api_key:
        raise RuntimeError("GROQ_API_KEY belum diisi pada file .env atau .env.local.")
    try:
        response = requests.post(
            settings.base_url.rstrip("/") + "/chat/completions",
            headers={
                "Authorization": f"Bearer {settings.api_key}",
                "Content-Type": "application/json",
            },
            json={
                "model": model,
                "messages": messages,
                "temperature": 0.2,
                "response_format": {"type": "json_object"},
            },
            timeout=settings.request_timeout,
        )
        if response.status_code in (400, 404) and fallback_model and fallback_model != model:
            response = requests.post(
                settings.base_url.rstrip("/") + "/chat/completions",
                headers={
                    "Authorization": f"Bearer {settings.api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": fallback_model,
                    "messages": messages,
                    "temperature": 0.2,
                    "response_format": {"type": "json_object"},
                },
                timeout=settings.request_timeout,
            )
        response.raise_for_status()
        content = response.json()["choices"][0]["message"]["content"]
        return extract_json(content)
    except requests.Timeout as e:
        raise RuntimeError("Analisis melewati batas waktu. Silakan coba lagi.") from e
    except (requests.RequestException, KeyError, ValueError) as e:
        raise RuntimeError(f"Permintaan AI gagal: {e}") from e


def ask_text(prompt: str) -> dict:
    return request_ai([{"role": "user", "content": prompt}], settings.text_model, DEFAULT_TEXT_FALLBACK)


def ask_vision(image_bytes: bytes, mime_type: str, prompt: str) -> dict:
    encoded = base64.b64encode(image_bytes).decode("utf-8")
    content = [
        {"type": "text", "text": prompt},
        {"type": "image_url", "image_url": {"url": f"data:{mime_type};base64,{encoded}"}},
    ]
    return request_ai([{"role": "user", "content": content}], settings.vision_model, DEFAULT_VISION_FALLBACK)
