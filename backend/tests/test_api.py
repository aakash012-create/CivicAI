import os
import base64
import json
from io import BytesIO
from pathlib import Path
from uuid import uuid4

os.environ["DATABASE_URL"] = "sqlite://"
os.environ["JWT_SECRET"] = "civicai-tests-only-secret-key-at-least-32-bytes"
os.environ["CIVICAI_ADMIN_EMAIL"] = "admin@civicai.test"
os.environ["CIVICAI_ADMIN_NAME"] = "Test Administrator"
os.environ["CIVICAI_ADMIN_PASSWORD"] = "civicai-tests-admin-password"
os.environ["GEMINI_API_KEY"] = ""
os.environ["SUPABASE_URL"] = ""
os.environ["SUPABASE_SERVICE_ROLE_KEY"] = ""
os.environ["SUPABASE_STORAGE_BUCKET"] = "civicai-tests"
os.environ["YOLO_MODEL_PATH"] = str(Path(__file__).resolve().parents[1] / "missing-test-model.pt")
os.environ["UPLOAD_DIR"] = str(Path(__file__).resolve().parents[1] / ".test-uploads")

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from fastapi.testclient import TestClient

from app.database import Base
from app.main import app, _initialize_database
from app import ai
from app.models import Report, User, utc_now


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client


def sign_in(client: TestClient, email: str, password: str) -> str:
    response = client.post("/api/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200
    return response.json()["access_token"]


def register_citizen(client: TestClient) -> tuple[str, str]:
    email = f"citizen-{uuid4().hex}@example.test"
    password = "citizen-tests-password"
    response = client.post(
        "/api/auth/register",
        json={"name": "Test Citizen", "email": email, "password": password},
    )
    assert response.status_code == 201
    return email, response.json()["access_token"]


def test_citizen_registration_admin_access_and_empty_report_feed(client: TestClient):
    email, token = register_citizen(client)
    assert client.get("/api/reports").status_code == 401
    response = client.get("/api/reports", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 200
    assert all(report["ai_provider"] != "Sample data" for report in response.json())
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).json()["role"] == "citizen"
    admin_token = sign_in(client, "admin@civicai.test", "civicai-tests-admin-password")
    assert client.get("/api/admin/workers", headers={"Authorization": f"Bearer {admin_token}"}).status_code == 200
    assert client.get("/api/admin/workers", headers={"Authorization": f"Bearer {token}"}).status_code == 403
    changed = client.post(
        "/api/auth/change-password",
        headers={"Authorization": f"Bearer {token}"},
        json={"current_password": "citizen-tests-password", "new_password": "a-new-citizen-password"},
    )
    assert changed.status_code == 200
    assert client.post("/api/auth/login", json={"email": email, "password": "citizen-tests-password"}).status_code == 401
    assert client.post("/api/auth/login", json={"email": email, "password": "a-new-citizen-password"}).status_code == 200
    assert client.post(
        "/api/auth/register",
        json={"name": "Another Person", "email": email, "password": "citizen-tests-password"},
    ).status_code == 409


def test_report_submission_uploads_photo_and_flags_nearby_duplicate(client: TestClient):
    _, token = register_citizen(client)
    fields = {
        "description": "A deep pothole is forming by the 12th Main crossing.",
        "category": "Roads",
        "latitude": "12.97161",
        "longitude": "77.59461",
        "address": "12th Main Road",
    }
    first = client.post(
        "/api/reports",
        headers={"Authorization": f"Bearer {token}"},
        data=fields,
    )
    assert first.status_code == 201
    response = client.post(
        "/api/reports",
        headers={"Authorization": f"Bearer {token}"},
        data={
            **fields,
            "description": "Another deep pothole at the 12th Main crossing.",
            "latitude": "12.97162",
        },
        files={"image": ("issue.png", b"\x89PNG\r\n\x1a\n", "image/png")},
    )
    assert response.status_code == 201
    report = response.json()
    assert report["severity"] == 5
    assert report["image_url"].startswith("/uploads/")
    assert report["is_duplicate"] is True
    assert report["duplicate_of_id"] is not None
    image_response = client.get(report["image_url"])
    assert image_response.status_code == 200


def test_staff_can_change_status_and_citizens_cannot(client: TestClient):
    _, citizen_token = register_citizen(client)
    report = client.post(
        "/api/reports",
        headers={"Authorization": f"Bearer {citizen_token}"},
        data={
            "description": "A broken streetlight needs a replacement.",
            "category": "Street lighting",
            "latitude": "37.3317",
            "longitude": "-122.0301",
        },
    )
    assert report.status_code == 201
    report_id = report.json()["id"]
    path = f"/api/reports/{report_id}/status"
    assert client.patch(
        path,
        headers={"Authorization": f"Bearer {citizen_token}"},
        json={"status": "in_progress"},
    ).status_code == 403
    admin_token = sign_in(client, "admin@civicai.test", "civicai-tests-admin-password")
    worker = client.post(
        "/api/admin/workers",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"name": "Test Worker", "email": "worker@example.test", "password": "worker-tests-password"},
    )
    assert worker.status_code == 201
    worker_token = sign_in(client, "worker@example.test", "worker-tests-password")
    updated = client.patch(
        path,
        headers={"Authorization": f"Bearer {worker_token}"},
        json={"status": "in_progress"},
    )
    assert updated.status_code == 200
    assert updated.json()["status"] == "in_progress"
    resolved = client.patch(
        path,
        headers={"Authorization": f"Bearer {worker_token}"},
        json={"status": "resolved"},
    )
    assert resolved.status_code == 200
    assert resolved.json()["status"] == "resolved"


def test_analytics_returns_live_category_and_week_data(client: TestClient):
    token = sign_in(client, "admin@civicai.test", "civicai-tests-admin-password")
    response = client.get("/api/analytics", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 200
    result = response.json()
    assert result["total_reports"] >= 0
    assert result["open_reports"] + result["resolved_reports"] == result["total_reports"]
    assert len(result["by_category"]) == 6
    assert len(result["last_seven_days"]) == 7


def test_startup_removes_only_sample_rows_and_preserves_submitted_reports():
    migration_engine = create_engine("sqlite://")
    Base.metadata.create_all(bind=migration_engine)
    with Session(migration_engine) as db:
        citizen = User(name="Legacy Citizen", email="citizen@civicai.demo", password_hash="x", role="citizen")
        demo_admin = User(name="Legacy Admin", email="admin@civicai.demo", password_hash="x", role="admin")
        worker = User(name="Legacy Worker", email="worker@civicai.demo", password_hash="x", role="worker")
        db.add_all([citizen, demo_admin, worker])
        db.flush()
        sample = Report(
            title="Seeded sample",
            description="Seeded information",
            category="Roads",
            latitude=1,
            longitude=1,
            ai_provider="Sample data",
            created_by_id=citizen.id,
        )
        submitted = Report(
            title="Resident report",
            description="A real resident submission to preserve.",
            category="Roads",
            latitude=2,
            longitude=2,
            ai_provider="Rule-based fallback",
            created_by_id=citizen.id,
            assigned_worker_id=worker.id,
            is_duplicate=True,
        )
        db.add_all([sample, submitted])
        db.flush()
        submitted.duplicate_of_id = sample.id
        db.commit()

        _initialize_database(db)

        reports = list(db.scalars(select(Report)).all())
        assert len(reports) == 1
        assert reports[0].title == "Resident report"
        assert reports[0].ai_provider != "Sample data"
        assert reports[0].duplicate_of_id is None
        assert reports[0].assigned_worker_id is None
        admin = db.scalar(select(User).where(User.email == "admin@civicai.test"))
        assert admin is not None
        assert reports[0].created_by_id == admin.id
        assert db.scalar(select(User.id).where(User.email.in_((
            "citizen@civicai.demo", "admin@civicai.demo", "worker@civicai.demo"
        )))) is None
    migration_engine.dispose()


def test_gemini_uses_stateless_interactions_api_and_structured_image_input(monkeypatch, tmp_path):
    image_path = tmp_path / "issue.png"
    image_path.write_bytes(b"sample-image")
    monkeypatch.setattr(ai, "GEMINI_API_KEY", "test-gemini-key")
    monkeypatch.setattr(ai, "GEMINI_MODEL", "gemini-test-model")

    def fake_urlopen(request, timeout):
        assert request.full_url == "https://generativelanguage.googleapis.com/v1beta/interactions"
        assert timeout == 12
        headers = {key.lower(): value for key, value in request.header_items()}
        assert headers["x-goog-api-key"] == "test-gemini-key"
        body = json.loads(request.data)
        assert body["model"] == "gemini-test-model"
        assert body["store"] is False
        assert body["response_format"]["mime_type"] == "application/json"
        assert body["input"][1] == {
            "type": "image",
            "data": base64.b64encode(b"sample-image").decode("ascii"),
            "mime_type": "image/png",
        }
        response = {"steps": [{"type": "model_output", "content": [{
            "type": "text",
            "text": json.dumps({"category": "Roads", "severity": 8, "summary": "Road damage.", "labels": ["pothole"]}),
        }]}]}
        return BytesIO(json.dumps(response).encode())

    monkeypatch.setattr(ai.urllib.request, "urlopen", fake_urlopen)
    result = ai._gemini_analysis("Large pothole", "Roads", [], str(image_path))
    assert result == {
        "category": "Roads",
        "severity": 5,
        "summary": "Road damage.",
        "labels": ["pothole"],
        "provider": "Gemini",
    }
