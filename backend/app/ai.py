import base64
import json
import urllib.error
import urllib.request
from pathlib import Path

from .config import GEMINI_API_KEY, GEMINI_MODEL, YOLO_MODEL_PATH
from .routing import CATEGORIES


_yolo_model = None
_yolo_attempted = False


def _load_yolo():
    global _yolo_model, _yolo_attempted
    if _yolo_attempted or not YOLO_MODEL_PATH.is_file():
        return None
    _yolo_attempted = True
    try:
        from ultralytics import YOLO

        _yolo_model = YOLO(str(YOLO_MODEL_PATH))
    except Exception:
        _yolo_model = None
    return _yolo_model


def detect_objects(image_path: str | None) -> list[str]:
    if not image_path:
        return []
    model = _load_yolo()
    if model is None:
        return []
    try:
        results = model.predict(source=image_path, verbose=False)
        names = results[0].names
        seen: dict[str, float] = {}
        for box in results[0].boxes:
            class_id = int(box.cls[0])
            confidence = float(box.conf[0])
            label = str(names[class_id])
            seen[label] = max(seen.get(label, 0), confidence)
        return [
            f"{label} ({confidence:.0%})"
            for label, confidence in sorted(seen.items(), key=lambda item: -item[1])[:5]
        ]
    except Exception:
        return []


def _fallback(description: str, requested_category: str, detections: list[str]) -> dict:
    text = description.lower()
    keywords = {
        "Roads": ("pothole", "road", "sidewalk", "pavement", "traffic", "signal", "manhole", "crack"),
        "Waste": ("garbage", "waste", "trash", "dump", "bin", "litter", "overflow"),
        "Street lighting": ("light", "lamp", "dark", "streetlight", "street light"),
        "Water": ("water", "leak", "drain", "flood", "sewer", "pipe"),
        "Public safety": ("unsafe", "hazard", "exposed", "danger", "fallen", "blocked"),
        "Cybercrime / Online fraud": ("cyber", "phishing", "scam", "fraud", "hacked", "online", "otp"),
        "Government services": ("government", "office", "bribe", "corruption", "certificate", "benefit"),
        "Health & medical": ("hospital", "doctor", "medicine", "clinic", "health", "medical"),
        "Education": ("school", "teacher", "college", "education", "student", "exam"),
        "Consumer & company complaints": ("company", "product", "refund", "consumer", "service", "delivery"),
        "Telecom & internet": ("internet", "mobile network", "telecom", "broadband", "sim card"),
        "Environment & pollution": ("pollution", "smoke", "noise", "tree", "environment", "chemical"),
        "Housing & land": ("housing", "rent", "land", "property", "tenant", "eviction"),
        "Employment & labour": ("salary", "wages", "employer", "labour", "employment", "workplace"),
        "Women & child safety": ("child", "woman", "women", "harassment", "domestic violence", "abuse"),
    }
    category = requested_category
    if category == "Other":
        category = next(
            (name for name, terms in keywords.items() if any(term in text for term in terms)),
            "Other",
        )
    high_risk = ("open manhole", "exposed wire", "traffic signal", "deep pothole", "flood", "fire")
    medium_risk = ("pothole", "leak", "blocked", "broken", "overflow", "unsafe")
    severity = 5 if any(term in text for term in high_risk) else 3 if any(term in text for term in medium_risk) else 2
    summary = description.strip()
    if len(summary) > 170:
        summary = summary[:167].rsplit(" ", 1)[0] + "..."
    labels = [category.lower()]
    if detections:
        labels.extend(f"YOLO: {item}" for item in detections[:3])
    return {
        "category": category,
        "severity": severity,
        "summary": summary or "Community report submitted for staff review.",
        "labels": labels,
        "provider": "YOLO + rules" if detections else "Rule-based fallback",
    }


def _gemini_analysis(
    description: str,
    requested_category: str,
    detections: list[str],
    image_path: str | None,
) -> dict | None:
    if not GEMINI_API_KEY:
        return None
    prompt = (
        "Triage this citizen-submitted community grievance. Return only JSON with keys "
        f'"category" (one of {", ".join(CATEGORIES)}), '
        '"severity" (integer 1 to 5; 5 is most urgent), "summary" (one sentence), '
        'and "labels" (array of up to 4 short strings). Do not claim an emergency response. '
        f"Selected category: {requested_category}. Description: {description}. "
        f"Local object detections: {', '.join(detections) if detections else 'none'}."
    )
    input_items: list[dict] = [{"type": "text", "text": prompt}]
    if image_path:
        try:
            image_bytes = Path(image_path).read_bytes()
            mime_type = {
                ".jpg": "image/jpeg",
                ".jpeg": "image/jpeg",
                ".png": "image/png",
                ".webp": "image/webp",
            }.get(Path(image_path).suffix.lower())
            if mime_type:
                input_items.append(
                    {
                        "type": "image",
                        "data": base64.b64encode(image_bytes).decode("ascii"),
                        "mime_type": mime_type,
                    }
                )
        except OSError:
            pass
    body = json.dumps(
        {
            "model": GEMINI_MODEL,
            "input": input_items,
            "store": False,
            "response_format": {
                "type": "text",
                "mime_type": "application/json",
                "schema": {
                    "type": "object",
                    "properties": {
                        "category": {"type": "string", "enum": CATEGORIES},
                        "severity": {"type": "integer"},
                        "summary": {"type": "string"},
                        "labels": {"type": "array", "items": {"type": "string"}},
                    },
                    "required": ["category", "severity", "summary", "labels"],
                },
            },
        }
    ).encode()
    request = urllib.request.Request(
        "https://generativelanguage.googleapis.com/v1beta/interactions",
        data=body,
        headers={
            "Content-Type": "application/json",
            "x-goog-api-key": GEMINI_API_KEY,
            "Api-Revision": "2026-05-20",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=12) as response:
            payload = json.loads(response.read())
        result_text = payload.get("output_text")
        if not isinstance(result_text, str):
            for step in payload.get("steps", []):
                if step.get("type") != "model_output":
                    continue
                for item in step.get("content", []):
                    if item.get("type") == "text" and isinstance(item.get("text"), str):
                        result_text = item["text"]
                        break
                if result_text:
                    break
        if not result_text:
            return None
        parsed = json.loads(result_text)
        category = parsed.get("category")
        if category not in CATEGORIES:
            category = requested_category if requested_category in CATEGORIES else "Other"
        return {
            "category": category,
            "severity": max(1, min(5, int(parsed.get("severity", 2)))),
            "summary": str(parsed.get("summary", "Report ready for staff review"))[:500],
            "labels": [str(label)[:40] for label in parsed.get("labels", [])[:4]],
            "provider": "Gemini" + (" + YOLO" if detections else ""),
        }
    except (urllib.error.URLError, TimeoutError, KeyError, IndexError, TypeError, ValueError):
        return None


def analyze_report(description: str, requested_category: str, image_path: str | None = None) -> dict:
    detections = detect_objects(image_path)
    return _gemini_analysis(description, requested_category, detections, image_path) or _fallback(
        description, requested_category, detections
    )
