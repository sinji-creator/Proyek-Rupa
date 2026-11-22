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
DEFAULT_VISION_PRIMARY = "meta-llama/llama-4-maverick-17b-128e-instruct"
DEFAULT_VISION_FALLBACK = "meta-llama/llama-4-scout-17b-16e-instruct"


def _post_chat(messages: list[dict], model: str, use_json_format: bool, timeout_sec: int) -> requests.Response:
    payload: dict = {
        "model": model,
        "messages": messages,
        "temperature": 0.15,
    }
    if use_json_format:
        payload["response_format"] = {"type": "json_object"}
    return requests.post(
        settings.base_url.rstrip("/") + "/chat/completions",
        headers={
            "Authorization": f"Bearer {settings.api_key}",
            "Content-Type": "application/json",
        },
        json=payload,
        timeout=timeout_sec,
    )


def request_ai(messages: list[dict], model: str, fallback_models: list[str] | None = None, min_timeout: int = 0) -> dict:
    if not settings.api_key:
        raise RuntimeError("GROQ_API_KEY belum diisi pada file .env atau .env.local.")
    timeout_sec = max(settings.request_timeout, min_timeout)
    candidates: list[str] = []
    for m in [model, *(fallback_models or [])]:
        if m and m not in candidates:
            candidates.append(m)

    last_exc: Exception | None = None
    try:
        for idx, candidate in enumerate(candidates):
            response = _post_chat(messages, candidate, True, timeout_sec)
            if response.status_code == 400:
                response_no_json = _post_chat(messages, candidate, False, timeout_sec)
                if response_no_json.ok:
                    content = response_no_json.json()["choices"][0]["message"]["content"]
                    return extract_json(content)
                response = response_no_json
            if response.status_code in (400, 404, 429) and idx + 1 < len(candidates):
                continue
            response.raise_for_status()
            content = response.json()["choices"][0]["message"]["content"]
            return extract_json(content)
        raise RuntimeError(f"Permintaan AI gagal: {last_exc or 'Semua model fallback gagal.'}")
    except requests.Timeout as e:
        raise RuntimeError("Analisis melewati batas waktu. Silakan coba lagi.") from e
    except (requests.RequestException, KeyError, ValueError) as e:
        raise RuntimeError(f"Permintaan AI gagal: {e}") from e


def ask_text(prompt: str) -> dict:
    return request_ai([{"role": "user", "content": prompt}], settings.text_model, [DEFAULT_TEXT_FALLBACK])


def ask_vision(image_bytes: bytes, mime_type: str, prompt: str) -> dict:
    encoded = base64.b64encode(image_bytes).decode("utf-8")
    content = [
        {"type": "text", "text": prompt},
        {"type": "image_url", "image_url": {"url": f"data:{mime_type};base64,{encoded}"}},
    ]
    return request_ai(
        [{"role": "user", "content": content}],
        settings.vision_model,
        [DEFAULT_VISION_PRIMARY, DEFAULT_VISION_FALLBACK],
        min_timeout=20,
    )
