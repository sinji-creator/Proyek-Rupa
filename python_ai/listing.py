"""AI Listing Barang (CRISP-DM Deployment): Groq Text + Claim Review Gate + Price Comparables Gate."""
from python_ai.config import settings
from python_ai.llm import ask_text
from python_ai.safety import check_listing_claims, safety_warnings


def generate_listing(
    name: str,
    material: str,
    condition: str,
    process: str,
    price: str | int | None = None,
) -> dict:
    prompt = f"""Anda adalah AI Listing untuk marketplace RUPA. Buat draf yang jujur dan tidak
mengarang fakta. Hindari klaim absolut seperti 100% ramah lingkungan, zero waste,
bebas racun, antibakteri, atau aman untuk semua orang tanpa bukti.
Data produk:
Nama: {name}
Material pilihan penjual: {material}
Kondisi: {condition}
Proses/informasi: {process or 'Tidak diberikan'}
Harga input penjual: {f'Rp{price}' if price else 'Belum ditentukan'}
Kembalikan JSON valid:
{{
  "title": "judul singkat maksimal 70 karakter",
  "titles": ["judul alternatif 1", "judul alternatif 2", "judul alternatif 3"],
  "category": "salah satu dari {', '.join(settings.sell_categories)}",
  "material_tags": ["tag material"],
  "description": "deskripsi produk",
  "keywords": ["kata kunci"]
}}
Bahasa Indonesia sederhana. Jangan membuat referensi harga."""

    result = ask_text(prompt)
    result.setdefault("title", name)
    result.setdefault("titles", [result["title"]])
    result.setdefault("category", material)
    result.setdefault("material_tags", [material.lower()] if material else ["upcycle"])
    result.setdefault("description", process)
    result.setdefault("keywords", [w.lower() for w in [name, material] if w])

    text = " ".join([
        str(result.get("title", "")),
        str(result.get("description", "")),
        " ".join(result.get("material_tags", [])),
    ])

    result["safety_warnings"] = safety_warnings(text)
    result["claim_warnings"] = check_listing_claims(text)
    result["needs_claim_review"] = bool(result["claim_warnings"] or result["safety_warnings"])
    result["price_comparisons"] = []
    result["price_reference_status"] = (
        f"Membutuhkan minimal {settings.min_price_comparables} listing pembanding valid."
    )
    result["crisp_dm_version"] = settings.crisp_dm_version
    return result
