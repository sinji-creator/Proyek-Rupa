"""AI Sortir Barang (CRISP-DM Deployment): Pure Computer Vision (EfficientNetV2 / ConvNeXt / ResNet) + Safety Gate.
Tidak memakai Vision LLM (Groq/Gemini) untuk klasifikasi gambar.
"""
from io import BytesIO
from PIL import Image
from python_ai.classifier import classify
from python_ai.config import settings
from python_ai.llm import ask_text, has_text_llm_keys
from python_ai.safety import safety_warnings

MATERIAL_TEMPLATES: dict[str, dict] = {
    "Tekstil": {
        "item_name": "barang tekstil / kain bekas",
        "composition": "Serat kain atau denim (perkiraan visual model CNN; pastikan jenis serat lewat label).",
        "action": "Jika masih kuat dan bersih, jahit ulang menjadi tas/pouch atau tawarkan ke kreator tekstil.",
        "ideas": [
            {"title": "Tote bag / pouch kain", "description": "Gunakan panel kain yang masih kuat untuk tas belanja atau tempat alat tulis."},
            {"title": "Tambalan patchwork", "description": "Potong bagian bersih berukuran seragam untuk melapisi atau menambal produk lain."},
            {"title": "Lap kerja / pelindung meja", "description": "Jahit rangkap dua untuk alas setrika atau lap kerja."},
        ],
        "terms": ["tekstil bekas", "kain upcycle"],
    },
    "Plastik": {
        "item_name": "wadah atau kemasan plastik",
        "composition": "Polimer plastik (perkiraan visual model CNN; periksa kode segitiga 1–7 di kemasan).",
        "action": "Lepas label, cuci bersih, pisahkan tutup HDPE, lalu setor ke bank sampah atau kreator plastik cacah.",
        "ideas": [
            {"title": "Pot semai tanaman", "description": "Potong bagian bawah wadah, beri lubang drainase, dan haluskan tepinya."},
            {"title": "Sekat laci atau wadah alat", "description": "Manfaatkan wadah tebal sebagai organizer alat tulis atau baut."},
            {"title": "Pilah tutup HDPE untuk kreator", "description": "Kumpulkan tutup botol bersih per warna untuk papan plastik daur ulang."},
        ],
        "terms": ["plastik", "hdpe"],
    },
    "Kertas": {
        "item_name": "kertas atau kardus bekas",
        "composition": "Serat selulosa kertas/karton (perkiraan visual model CNN; pastikan bebas minyak dan kelembapan).",
        "action": "Lipat rata, pastikan kering dan bebas minyak, lalu pakai ulang untuk packing atau setor ke daur ulang kertas.",
        "ideas": [
            {"title": "Kotak organizer meja", "description": "Potong kardus kokoh, rekatkan dengan lem kertas, dan rapikan tepinya."},
            {"title": "Pelindung packing pengiriman", "description": "Gunakan lembaran kardus sebagai penyekat paket barang pecah belah."},
            {"title": "Bahan bubur kertas kerajinan", "description": "Rendam potongan kertas bersih tanpa lapisan plastik untuk kertas daur ulang."},
        ],
        "terms": ["kertas", "kardus bekas"],
    },
    "Kaca": {
        "item_name": "barang atau pecahan kaca",
        "composition": "Kaca silika bening/berwarna (perkiraan visual model CNN; periksa retakan atau tepi tajam secara langsung).",
        "action": "Jika retak atau pecah, bungkus rapat dalam kardus berlapis berlabel 'Awas Pecahan Kaca' lalu setor ke bank sampah kaca.",
        "ideas": [
            {"title": "Mozaik tatakan / bingkai kaca (khusus pecahan)", "description": "Pakai sarung tangan tebal, kunci kepingan kaca dalam nat semen atau bingkai resin tertutup."},
            {"title": "Kemas aman pecahan kaca untuk bank sampah cullet", "description": "Bungkus rapat pecahan di kardus tebal berlapis koran dan beri label peringatan tajam."},
            {"title": "Vas atau lentera kaca (khusus bila masih utuh)", "description": "Cuci bersih kaca yang tidak retak sebagai vas bunga kering atau tempat lilin LED."},
        ],
        "terms": ["kaca", "daur ulang kaca"],
    },
    "Logam": {
        "item_name": "wadah atau barang logam",
        "composition": "Logam kaleng/aluminium/besi (perkiraan visual model CNN; waspadai tepi tajam dan karat).",
        "action": "Bersihkan, haluskan tepi tajam, lalu salurkan ke kreator pot kaleng atau bank sampah logam.",
        "ideas": [
            {"title": "Tempat kuas dan alat tulis", "description": "Haluskan bibir kaleng dan lapisi kain perca atau cat berbahan dasar air."},
            {"title": "Pot tanaman hias", "description": "Buat lubang drainase di kaleng bersih untuk tanaman hias non-konsumsi."},
            {"title": "Setor ke bank sampah logam", "description": "Kumpulkan wadah aluminium atau besi agar mudah didaur ulang."},
        ],
        "terms": ["logam", "kaleng bekas"],
    },
    "Kayu": {
        "item_name": "barang atau potongan kayu",
        "composition": "Kayu solid/olahan (perkiraan visual model CNN; kekuatan struktur harus dicek langsung).",
        "action": "Periksa sambungan, retakan, dan lapuk terlebih dahulu sebelum memperbaiki atau mengambil kayunya.",
        "ideas": [
            {"title": "Perkuat sambungan dan cat ulang", "description": "Bersihkan retakan, beri lem kayu, klem semalaman, lalu finishing ulang."},
            {"title": "Ambalan rak dinding kecil", "description": "Ambil papan kayu yang masih lurus dan kuat untuk rak pajang ringan."},
            {"title": "Tatakan atau papan dekorasi", "description": "Potong dan ampelas bagian kayu utuh untuk tatakan pot."},
        ],
        "terms": ["kayu bekas", "kayu reklamasi"],
    },
    "Karet": {
        "item_name": "bahan karet / ban bekas",
        "composition": "Karet vulkanisir/elastomer (perkiraan visual model CNN; jangan dibakar).",
        "action": "Cuci bersih dengan sabun dan keringkan sebelum digunakan ulang atau dikirim ke kreator upcycle karet.",
        "ideas": [
            {"title": "Bantalan anti-selip kaki meja", "description": "Potong karet menjadi bantalan kecil di bawah kaki kursi atau meja."},
            {"title": "Tali pengikat serbaguna", "description": "Iris memanjang bagian karet yang masih elastis untuk tali pengikat."},
            {"title": "Kirim ke kreator upcycle karet", "description": "Bersihkan ban dalam bekas untuk diolah menjadi dompet atau strap tas."},
        ],
        "terms": ["karet", "ban dalam bekas"],
    },
    "Lainnya / Campuran": {
        "item_name": "barang material campuran",
        "composition": "Material gabungan atau belum pasti dari foto (perkiraan visual model CNN).",
        "action": "Pisahkan komponen logam, plastik, kain, atau kaca terlebih dahulu sebelum disalurkan.",
        "ideas": [
            {"title": "Pisahkan komponen berdasarkan bahan", "description": "Kelompokkan bagian logam, kain, atau plastik yang aman dilepas."},
            {"title": "Gunakan ulang suku cadang yang masih baik", "description": "Simpan kancing, sekrup, ring, atau strap yang masih kuat."},
            {"title": "Konsultasikan ke titik pilah terdekat", "description": "Tanyakan ke bank sampah lokal mengenai jalur penerimaan material campuran."},
        ],
        "terms": ["material campuran", "perlu pilah"],
    },
}


def _match_category_from_text(text: str) -> str:
    lower = (text or "").lower()
    if any(k in lower for k in ["kaca", "beling", "gelas", "cermin", "botol kaca"]):
        return "Kaca"
    if any(k in lower for k in ["jeans", "denim", "kain", "katun", "baju", "celana", "tekstil"]):
        return "Tekstil"
    if any(k in lower for k in ["plastik", "botol", "galon", "hdpe", "pet", "ember"]):
        return "Plastik"
    if any(k in lower for k in ["kertas", "kardus", "karton", "koran", "majalah"]):
        return "Kertas"
    if any(k in lower for k in ["kaleng", "logam", "besi", "aluminium", "seng"]):
        return "Logam"
    if any(k in lower for k in ["kayu", "kursi", "meja", "lemari", "palet", "bambu"]):
        return "Kayu"
    if any(k in lower for k in ["karet", "ban", "selang", "sandal"]):
        return "Karet"
    return "unknown"


def _generate_advice_text(category: str, detected_hint: str, description: str | None, backbone: str) -> dict:
    if not has_text_llm_keys():
        return {}
    prompt = f"""Anda adalah konsultan pengolahan & upcycle barang bekas RUPA.
Model Computer Vision ({backbone}) mengidentifikasi foto pengguna sebagai kategori: "{category}".
Pola visual terdekat: {detected_hint or 'tidak ada'}.
Catatan pengguna: {(description or '').strip() or 'Tidak ada'}.

Buat saran pengolahan yang aman dan realistis dalam Bahasa Indonesia sebagai JSON:
{{
  "item_name": "nama barang singkat",
  "composition_estimate": "perkiraan bahan singkat",
  "recommended_action": "langkah awal paling aman",
  "upcycle_ideas": [
    {{"title": "ide 1", "description": "cara singkat"}},
    {{"title": "ide 2", "description": "cara singkat"}},
    {{"title": "ide 3", "description": "cara singkat"}}
  ],
  "marketplace_search_terms": ["kata kunci 1", "kata kunci 2"]
}}
Jangan ubah kategori material dari "{category}" dan utamakan keselamatan jika ada indikasi benda tajam/pecahan."""
    try:
        data = ask_text(prompt)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def analyze_item(image_bytes: bytes | None, description: str | None) -> dict:
    if image_bytes:
        image = Image.open(BytesIO(image_bytes)).convert("RGB")
        pred = classify(image)
        category = pred["label"] if pred["label"] in MATERIAL_TEMPLATES else "Lainnya / Campuran"
        template = MATERIAL_TEMPLATES.get(category, MATERIAL_TEMPLATES["Lainnya / Campuran"])
        backbone = pred.get("backbone", settings.vision_backbone)
        calibrated = bool(pred.get("calibrated"))
        conf = float(pred["confidence"])
        detected_hint = ", ".join(pred.get("detected_objects", []))

        advice = _generate_advice_text(category, detected_hint, description, backbone)
        item_name = str(advice.get("item_name") or template["item_name"]).strip()
        composition = str(advice.get("composition_estimate") or template["composition"]).strip()
        action = str(advice.get("recommended_action") or template["action"]).strip()
        raw_ideas = advice.get("upcycle_ideas")
        ideas = raw_ideas[:3] if isinstance(raw_ideas, list) and len(raw_ideas) >= 1 else template["ideas"]
        raw_terms = advice.get("marketplace_search_terms")
        terms = raw_terms[:5] if isinstance(raw_terms, list) and len(raw_terms) >= 1 else template["terms"]

        visible_conditions = [
            f"Terklasifikasi oleh model Computer Vision ({backbone}) sebagai {category}.",
        ]
        if detected_hint:
            visible_conditions.append(f"Pola visual terdekat yang terdeteksi: {detected_hint}.")
        if description and description.strip():
            visible_conditions.append(f"Catatan pengguna: {description.strip()}")

        limitations = [
            f"Klasifikasi gambar dilakukan oleh model Computer Vision ({backbone}); penulisan saran teks memakai Groq/Gemini Teks dengan rotasi key.",
            "Komposisi kimia, ketebalan, dan kebersihan/keamanan fisik tetap harus diperiksa secara langsung.",
        ]
        if not calibrated:
            limitations.append("Model CV belum di-fine-tune pada dataset lokal (data/materials); jalankan `python -m python_ai.crisp_dm_pipeline` untuk kalibrasi Temperature Scaling penuh.")

        evidence = " ".join([description or "", category, item_name, detected_hint])
        warnings = safety_warnings(evidence)
        needs_review = (not calibrated) or (conf < settings.confidence_threshold) or (category == "Lainnya / Campuran")

        return {
            "supported": True,
            "item_name": item_name,
            "material_category": category,
            "composition_estimate": composition,
            "visible_conditions": visible_conditions,
            "limitations": limitations,
            "recommended_action": action,
            "upcycle_ideas": ideas,
            "marketplace_search_terms": terms,
            "warnings": warnings,
            "confidence": conf,
            "classifier_prediction": pred["label"],
            "vision_backbone": backbone,
            "calibrated": calibrated,
            "confidence_note": (
                f"Skor probabilitas terkalibrasi (Temperature Scaling CRISP-DM) dari {backbone}."
                if calibrated
                else f"Estimasi transfer fitur dari {backbone} (belum dikalibrasi pada dataset lokal; wajib verifikasi manual)."
            ),
            "needs_manual_review": needs_review,
            "crisp_dm_version": pred.get("crisp_dm_version", settings.crisp_dm_version),
        }

    if description and description.strip():
        category = _match_category_from_text(description)
        if category == "unknown":
            return {
                "supported": True,
                "item_name": "barang belum dikenal",
                "material_category": "unknown",
                "composition_estimate": "Deskripsi belum cukup untuk memastikan material.",
                "visible_conditions": [description.strip()],
                "limitations": ["Tidak ada foto yang dianalisis."],
                "recommended_action": "Pilih kategori material secara manual atau unggah foto barang.",
                "upcycle_ideas": [],
                "marketplace_search_terms": [],
                "warnings": safety_warnings(description),
                "confidence": None,
                "needs_manual_review": True,
                "crisp_dm_version": settings.crisp_dm_version,
            }
        template = MATERIAL_TEMPLATES[category]
        return {
            "supported": True,
            "item_name": template["item_name"],
            "material_category": category,
            "composition_estimate": template["composition"],
            "visible_conditions": [description.strip()],
            "limitations": ["Berdasarkan deskripsi teks pengguna tanpa analisis foto."],
            "recommended_action": template["action"],
            "upcycle_ideas": template["ideas"],
            "marketplace_search_terms": template["terms"],
            "warnings": safety_warnings(description),
            "confidence": None,
            "needs_manual_review": True,
            "crisp_dm_version": settings.crisp_dm_version,
        }

    raise ValueError("Masukkan gambar atau deskripsi barang.")
