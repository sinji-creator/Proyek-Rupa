"""Konfigurasi RUPA AI + Definisi Phase 1 CRISP-DM (Business Understanding)."""
import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()
load_dotenv(".env.local", override=False)


class Settings:
    # ==========================================================
    # CRISP-DM PHASE 1: BUSINESS UNDERSTANDING & SUCCESS CRITERIA
    # ==========================================================
    crisp_dm_version: str = "1.0-crispdm"
    confidence_threshold: float = float(os.getenv("CONFIDENCE_THRESHOLD", "60"))
    min_macro_f1_target: float = 0.70
    max_ece_target: float = 0.12
    min_price_comparables: int = 3
    request_timeout: int = int(os.getenv("REQUEST_TIMEOUT", "12"))

    # ==========================================================
    # KONFIGURASI API GROQ
    # ==========================================================
    api_key: str = os.getenv("GROQ_API_KEY", "")
    base_url: str = os.getenv("OPENAI_COMPATIBLE_BASE_URL", "https://api.groq.com/openai/v1")
    vision_model: str = os.getenv("GROQ_VISION_MODEL") or os.getenv("VISION_MODEL", "meta-llama/llama-4-scout-17b-16e-instruct")
    text_model: str = os.getenv("GROQ_CHAT_MODEL") or os.getenv("TEXT_MODEL", "openai/gpt-oss-120b")

    # ==========================================================
    # KONFIGURASI ARTIFACT MODEL & DATA (PHASE 2-6)
    # ==========================================================
    raw_dir: Path = Path(os.getenv("RAW_DATA_DIR", "data/raw"))
    materials_dir: Path = Path(os.getenv("MATERIALS_DIR", "data/materials"))
    processed_dir: Path = Path(os.getenv("PROCESSED_DATA_DIR", "data/processed"))
    database_path: Path = Path(os.getenv("DATABASE_PATH", "data/rupa.db"))

    model_dir: Path = Path(os.getenv("MODEL_DIR", "models"))
    model_path: Path = Path(os.getenv("CLASSIFIER_PATH", "models/material_classifier.pt"))
    labels_path: Path = Path(os.getenv("LABELS_PATH", "models/material_labels.json"))
    metadata_path: Path = Path(os.getenv("METADATA_PATH", "models/model_metadata.json"))
    data_report_path: Path = Path("models/crisp_dm_data_report.json")
    eval_report_path: Path = Path("models/evaluation_report.json")

    material_categories = [
        "Tekstil",
        "Plastik",
        "Kertas",
        "Kaca",
        "Logam",
        "Kayu",
        "Karet",
        "Lainnya / Campuran",
        "Tidak Diketahui",
    ]

    sell_categories = [
        "Tas dan Dompet",
        "Pakaian",
        "Aksesori",
        "Dekorasi Rumah",
        "Furnitur",
        "Organizer dan Alat Tulis",
        "Bahan dan Material",
    ]


settings = Settings()
