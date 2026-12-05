import os
import secrets
from pathlib import Path

from dotenv import load_dotenv


BACKEND_DIR = Path(__file__).resolve().parents[1]
load_dotenv(BACKEND_DIR / ".env")
DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{BACKEND_DIR / 'civicai.db'}")
_jwt_secret = os.getenv("JWT_SECRET", "").strip()
if _jwt_secret and len(_jwt_secret) < 32:
    raise RuntimeError("JWT_SECRET must contain at least 32 characters")
JWT_SECRET = _jwt_secret or secrets.token_urlsafe(48)
JWT_ALGORITHM = "HS256"
TOKEN_EXPIRE_MINUTES = 60 * 12
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.8-flash")
CIVICAI_ADMIN_EMAIL = os.getenv("CIVICAI_ADMIN_EMAIL", "admin@civicai.local").strip().lower()
CIVICAI_ADMIN_NAME = os.getenv("CIVICAI_ADMIN_NAME", "CivicAI Administrator").strip()
CIVICAI_ADMIN_PASSWORD = os.getenv("CIVICAI_ADMIN_PASSWORD", "").strip()
SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
SUPABASE_STORAGE_BUCKET = os.getenv("SUPABASE_STORAGE_BUCKET", "civicai-reports").strip()
REQUIRE_REMOTE_IMAGE_STORAGE = os.getenv("REQUIRE_REMOTE_IMAGE_STORAGE", "false").strip().lower() in {
    "1", "true", "yes", "on"
}
_yolo_path = Path(os.getenv("YOLO_MODEL_PATH", "models/civicai.pt"))
YOLO_MODEL_PATH = _yolo_path if _yolo_path.is_absolute() else BACKEND_DIR / _yolo_path
_upload_path = Path(os.getenv("UPLOAD_DIR", "uploads"))
UPLOAD_DIR = _upload_path if _upload_path.is_absolute() else BACKEND_DIR / _upload_path
CORS_ORIGINS = [
    origin.strip()
    for origin in os.getenv(
        "CORS_ORIGINS", "http://localhost:5173,http://localhost:8080"
    ).split(",")
    if origin.strip()
]
