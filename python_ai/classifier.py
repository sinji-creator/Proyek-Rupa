"""Inference classifier EfficientNet-B0 terkalibrasi (hasil CRISP-DM Phase 4-6)."""
import json
from functools import lru_cache
import torch
from PIL import Image
from torchvision import models, transforms
from python_ai.config import settings

EVAL_TRANSFORM = transforms.Compose([
    transforms.Resize(256),
    transforms.CenterCrop(224),
    transforms.ToTensor(),
    transforms.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225]),
])


@lru_cache(maxsize=1)
def load_classifier():
    if not settings.model_path.exists() or not settings.labels_path.exists():
        raise FileNotFoundError("Classifier CRISP-DM belum dilatih (models/material_classifier.pt tidak ditemukan).")

    labels = json.loads(settings.labels_path.read_text(encoding="utf-8"))
    try:
        checkpoint = torch.load(settings.model_path, map_location="cpu", weights_only=True)
    except TypeError:
        checkpoint = torch.load(settings.model_path, map_location="cpu")

    state_dict = checkpoint.get("model_state_dict") or checkpoint.get("state_dict") or checkpoint
    state_dict = {k.replace("module.", "", 1): v for k, v in state_dict.items()}

    model = models.efficientnet_b0(weights=None)
    model.classifier[1] = torch.nn.Linear(model.classifier[1].in_features, len(labels))
    model.load_state_dict(state_dict)
    model.eval()

    temperature = max(float(checkpoint.get("temperature", 1.0)), 1e-6)
    metadata = {}
    if settings.metadata_path.exists():
        metadata = json.loads(settings.metadata_path.read_text(encoding="utf-8"))

    return model, labels, temperature, metadata


def classify(image: Image.Image) -> dict:
    model, labels, temperature, metadata = load_classifier()
    tensor = EVAL_TRANSFORM(image.convert("RGB")).unsqueeze(0)
    with torch.inference_mode():
        logits = model(tensor) / temperature
        probs = torch.softmax(logits, dim=1)[0]
    score, index = torch.max(probs, dim=0)
    top2_vals, top2_idx = torch.topk(probs, k=min(2, len(labels)))
    return {
        "label": labels[int(index)],
        "confidence": round(float(score) * 100.0, 2),
        "top_predictions": [
            {"label": labels[int(i)], "confidence": round(float(v) * 100.0, 2)}
            for v, i in zip(top2_vals.tolist(), top2_idx.tolist())
        ],
        "temperature": temperature,
        "crisp_dm_version": metadata.get("crisp_dm_version", settings.crisp_dm_version),
        "passed_evaluation_gate": metadata.get("passed_business_criteria"),
    }
