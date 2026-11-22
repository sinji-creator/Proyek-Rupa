"""AI Sortir Barang (CRISP-DM Deployment): Vision/Text LLM + Classifier Terkalibrasi + Safety Gate."""
from io import BytesIO
from PIL import Image
from python_ai.classifier import classify
from python_ai.config import settings
from python_ai.llm import ask_text, ask_vision
from python_ai.safety import safety_warnings

SORTIR_PROMPT = """Anda adalah AI Sortir Barang untuk RUPA. Perkirakan material hanya dari bukti yang
terlihat atau deskripsi. Jangan mengarang komposisi kimia, jenis polimer, campuran
serat, atau keamanan. Jangan keluarkan angka confidence. Jika tidak cukup bukti,
gunakan material_category='unknown'. Jika bukan barang fisik, supported=false.
Kategori: Tekstil, Plastik, Kertas, Kaca, Logam, Kayu, Karet, Lainnya / Campuran, unknown.
Keluarkan JSON valid:
{
  "supported": true,
  "item_name": "nama barang",
  "material_category": "kategori",
  "composition_estimate": "perkiraan",
  "visible_conditions": ["kondisi"],
  "limitations": ["batasan analisis"],
  "recommended_action": "langkah awal",
  "upcycle_ideas": [
    {"title": "ide 1", "description": "penjelasan"},
    {"title": "ide 2", "description": "penjelasan"},
    {"title": "ide 3", "description": "penjelasan"}
  ],
  "marketplace_search_terms": ["kata kunci"]
}
Gunakan Bahasa Indonesia sederhana dan berikan tiga ide."""


def analyze_item(image_bytes: bytes | None, description: str | None) -> dict:
    image = None
    if image_bytes:
        image = Image.open(BytesIO(image_bytes)).convert("RGB")
        buffer = BytesIO()
        image.thumbnail((1600, 1600))
        image.save(buffer, format="JPEG", quality=85)
        clean_bytes = buffer.getvalue()
        data = ask_vision(
            clean_bytes,
            "image/jpeg",
            SORTIR_PROMPT + "\nKeterangan tambahan: " + (description or "Tidak ada."),
        )
    elif description:
        data = ask_text(SORTIR_PROMPT + "\nDeskripsi pengguna: " + description)
    else:
        raise ValueError("Masukkan gambar atau deskripsi barang.")

    data.setdefault("supported", True)
    data.setdefault("material_category", "unknown")
    data.setdefault("composition_estimate", "Belum dapat dipastikan.")
    data.setdefault("visible_conditions", [])
    data.setdefault("limitations", [])
    data.setdefault("recommended_action", "Periksa barang secara langsung sebelum digunakan.")
    data.setdefault("upcycle_ideas", [])
    data.setdefault("marketplace_search_terms", [])
    data["upcycle_ideas"] = data["upcycle_ideas"][:3]
    while data["supported"] and len(data["upcycle_ideas"]) < 3:
        data["upcycle_ideas"].append({
            "title": "Perlu eksplorasi",
            "description": "Tentukan setelah barang diperiksa langsung.",
        })

    evidence = " ".join([
        description or "",
        str(data.get("item_name", "")),
        str(data.get("composition_estimate", "")),
        " ".join(data.get("visible_conditions", [])),
    ])
    data["warnings"] = safety_warnings(evidence)
    data["confidence"] = None
    data["confidence_note"] = (
        "Confidence tidak diambil dari LLM. Skor memerlukan classifier material CRISP-DM yang sudah dilatih."
    )
    data["crisp_dm_version"] = settings.crisp_dm_version

    if image and data["supported"]:
        try:
            pred = classify(image)
            data["classifier_prediction"] = pred["label"]
            data["crisp_dm_version"] = pred.get("crisp_dm_version", settings.crisp_dm_version)
            if pred["label"].lower() == str(data["material_category"]).lower():
                data["confidence"] = pred["confidence"]
                data["confidence_note"] = "Skor dari EfficientNet-B0 terkalibrasi (Temperature Scaling CRISP-DM)."
            else:
                data["confidence"] = min(float(pred["confidence"]), 59.0)
                data["confidence_note"] = (
                    f"Model vision dan classifier CRISP-DM berbeda ({data['material_category']} vs {pred['label']}); perlu koreksi manual."
                )
        except (FileNotFoundError, RuntimeError, ValueError) as e:
            data["confidence_note"] = f"Classifier CRISP-DM belum aktif: {e}"

    conf = data.get("confidence")
    data["needs_manual_review"] = (
        conf is None
        or float(conf) < settings.confidence_threshold
        or str(data.get("material_category", "")).lower() == "unknown"
    )
    return data
