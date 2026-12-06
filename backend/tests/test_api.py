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
from sqlalchemy import create_engine, inspect, select
from sqlalchemy.orm import Session
from fastapi.testclient import TestClient

from app.database import Base, _normalize_database_url
from app.main import app, _initialize_database, _migrate_existing_report_schema, send_registration_code as send_real_registration_code
from app import main as main_module
from app import ai
from app import storage
from app.models import Report, User, utc_now
from app.routing import CATEGORIES


_TEST_OTP_CODES: dict[str, str] = {}


@pytest.fixture(autouse=True)
def fake_registration_email(monkeypatch):
    _TEST_OTP_CODES.clear()
    monkeypatch.setattr(main_module, "registration_email_configured", lambda: True)
    monkeypatch.setattr(
        main_module,
        "send_registration_code",
        lambda email, code: _TEST_OTP_CODES.__setitem__(email, code),
    )


@pytest.mark.parametrize(
    ("source", "expected"),
    [
        ("postgres://user:pass@host:5432/db", "postgresql+psycopg://user:pass@host:5432/db"),
        ("postgresql://user:pass@host:5432/db", "postgresql+psycopg://user:pass@host:5432/db"),
        ("postgresql+psycopg2://user:pass@host:5432/db", "postgresql+psycopg://user:pass@host:5432/db"),
        ("postgresql+psycopg://user:pass@host:5432/db", "postgresql+psycopg://user:pass@host:5432/db"),
        ("sqlite:///civicai.db", "sqlite:///civicai.db"),
    ],
)
def test_database_url_uses_psycopg_v3(source: str, expected: str):
    assert _normalize_database_url(source) == expected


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
    assert response.status_code == 202
    code = _TEST_OTP_CODES[email]
    verified = client.post("/api/auth/register/verify", json={"email": email, "code": code})
    assert verified.status_code == 200
    return email, verified.json()["access_token"]


def test_registration_requires_correct_email_code(client: TestClient):
    email = f"verify-{uuid4().hex}@example.test"
    password = "citizen-tests-password"
    started = client.post(
        "/api/auth/register",
        json={"name": "Verified Citizen", "email": email, "password": password},
    )
    assert started.status_code == 202
    assert client.post("/api/auth/login", json={"email": email, "password": password}).status_code == 401
    wrong_code = "000001" if _TEST_OTP_CODES[email] != "000001" else "000002"
    wrong = client.post("/api/auth/register/verify", json={"email": email, "code": wrong_code})
    assert wrong.status_code == 400
    verified = client.post(
        "/api/auth/register/verify", json={"email": email, "code": _TEST_OTP_CODES[email]}
    )
    assert verified.status_code == 200
    assert verified.json()["user"]["email"] == email


def test_registration_is_disabled_without_smtp(client: TestClient, monkeypatch):
    monkeypatch.setattr(main_module, "registration_email_configured", lambda: False)
    response = client.post(
        "/api/auth/register",
        json={"name": "Unverified Citizen", "email": "no-smtp@example.test", "password": "citizen-tests-password"},
    )
    assert response.status_code == 503
    assert "Email verification is not configured" in response.json()["detail"]


def test_sendgrid_delivery_uses_https_api(monkeypatch):
    monkeypatch.setattr(main_module, "SENDGRID_API_KEY", "test-sendgrid-key")
    monkeypatch.setattr(main_module, "SENDGRID_FROM_EMAIL", "verified@example.test")
    captured = {}

    class FakeResponse:
        status = 202

        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

    def fake_urlopen(request, timeout):
        captured["request"] = request
        captured["timeout"] = timeout
        return FakeResponse()

    monkeypatch.setattr(main_module.urllib.request, "urlopen", fake_urlopen)
    send_real_registration_code("person@example.test", "123456")

    request = captured["request"]
    body = json.loads(request.data)
    assert request.full_url == "https://api.sendgrid.com/v3/mail/send"
    assert request.get_header("Authorization") == "Bearer test-sendgrid-key"
    assert body["from"]["email"] == "verified@example.test"
    assert body["personalizations"][0]["to"][0]["email"] == "person@example.test"
    assert "123456" in body["content"][0]["value"]
    assert captured["timeout"] == 20


def test_brevo_delivery_uses_https_api(monkeypatch):
    monkeypatch.setattr(main_module, "BREVO_API_KEY", "test-brevo-key")
    monkeypatch.setattr(main_module, "BREVO_FROM_EMAIL", "verified@example.test")
    captured = {}

    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

    def fake_urlopen(request, timeout):
        captured["request"] = request
        captured["timeout"] = timeout
        return FakeResponse()

    monkeypatch.setattr(main_module.urllib.request, "urlopen", fake_urlopen)
    send_real_registration_code("person@example.test", "654321")

    request = captured["request"]
    headers = {key.lower(): value for key, value in request.header_items()}
    body = json.loads(request.data)
    assert request.full_url == "https://api.brevo.com/v3/smtp/email"
    assert headers["api-key"] == "test-brevo-key"
    assert body["sender"]["email"] == "verified@example.test"
    assert body["to"][0]["email"] == "person@example.test"
    assert "654321" in body["textContent"]
    assert captured["timeout"] == 20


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
    image_response = client.get(
        f"/api/reports/{report['id']}/image",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert image_response.status_code == 200


def test_citizens_only_see_their_reports_while_staff_sees_all(client: TestClient):
    _, first_token = register_citizen(client)
    _, second_token = register_citizen(client)
    first_headers = {"Authorization": f"Bearer {first_token}"}
    second_headers = {"Authorization": f"Bearer {second_token}"}
    image_bytes = b"\x89PNG\r\n\x1a\nreport photo"

    first_response = client.post(
        "/api/reports",
        headers=first_headers,
        data={
            "description": "A broken streetlight near the public park entrance.",
            "category": "Roads",
        },
        files={"image": ("streetlight.png", image_bytes, "image/png")},
    )
    second_response = client.post(
        "/api/reports",
        headers=second_headers,
        data={
            "description": "A damaged sidewalk beside the community library.",
            "category": "Roads",
        },
    )
    assert first_response.status_code == second_response.status_code == 201
    first_report = first_response.json()
    second_report = second_response.json()
    assert first_report["is_private"] is False
    assert second_report["is_private"] is False

    first_feed = client.get("/api/reports", headers=first_headers).json()
    second_feed = client.get("/api/reports", headers=second_headers).json()
    assert {item["id"] for item in first_feed} == {first_report["id"]}
    assert {item["id"] for item in second_feed} == {second_report["id"]}
    assert client.get(f"/api/reports/{first_report['id']}", headers=second_headers).status_code == 404
    assert client.get(f"/api/reports/{second_report['id']}", headers=first_headers).status_code == 404
    assert client.get(
        f"/api/reports/{first_report['id']}/image", headers=second_headers
    ).status_code == 404
    assert client.get(
        f"/api/reports/{first_report['id']}/image", headers=first_headers
    ).status_code == 200

    first_analytics = client.get("/api/analytics", headers=first_headers).json()
    second_analytics = client.get("/api/analytics", headers=second_headers).json()
    assert first_analytics["total_reports"] == 1
    assert second_analytics["total_reports"] == 1

    admin_token = sign_in(client, "admin@civicai.test", "civicai-tests-admin-password")
    admin_headers = {"Authorization": f"Bearer {admin_token}"}
    admin_feed = client.get("/api/reports", headers=admin_headers).json()
    admin_ids = {item["id"] for item in admin_feed}
    assert {first_report["id"], second_report["id"]}.issubset(admin_ids)
    admin_detail = client.get(f"/api/reports/{first_report['id']}", headers=admin_headers)
    assert admin_detail.status_code == 200
    assert admin_detail.json()["reporter_name"] == "Test Citizen"
    assert admin_detail.json()["reporter_email"].startswith("citizen-")
    assert client.get("/api/analytics", headers=admin_headers).json()["total_reports"] >= 2


def test_multi_issue_routing_supports_private_locationless_cyber_reports(client: TestClient):
    _, owner_token = register_citizen(client)
    report_response = client.post(
        "/api/reports",
        headers={"Authorization": f"Bearer {owner_token}"},
        data={
            "description": "Someone sent me a fake bank link and tried to steal my money.",
            "category": "Cybercrime / Online fraud",
            "routing_destination": "Automatic recommendation",
            "recipient_name": "District cybercrime desk",
        },
    )
    assert report_response.status_code == 201
    report = report_response.json()
    assert report["category"] == "Cybercrime / Online fraud"
    assert report["routing_destination"] == "Police cybercrime cell"
    assert report["recipient_name"] == "District cybercrime desk"
    assert report["latitude"] is None and report["longitude"] is None
    assert report["is_private"] is True

    _, other_token = register_citizen(client)
    other_headers = {"Authorization": f"Bearer {other_token}"}
    other_feed = client.get("/api/reports", headers=other_headers).json()
    assert all(item["id"] != report["id"] for item in other_feed)
    assert client.get(f"/api/reports/{report['id']}", headers=other_headers).status_code == 404
    assert client.get(f"/api/reports/{report['id']}/image", headers=other_headers).status_code == 404
    assert any(item["id"] == report["id"] for item in client.get(
        "/api/reports", headers={"Authorization": f"Bearer {owner_token}"}
    ).json())


def test_private_report_photo_uses_authenticated_supabase_storage(client: TestClient, monkeypatch):
    _, owner_token = register_citizen(client)
    image_bytes = b"\x89PNG\r\n\x1a\nprivate evidence"
    requests = []

    class FakeHeaders:
        def get_content_type(self):
            return "image/png"

    class FakeResponse:
        headers = FakeHeaders()

        def __init__(self, body=b""):
            self.body = body

        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def read(self):
            return self.body

    def fake_urlopen(request, timeout):
        requests.append(request)
        if request.get_method() == "POST":
            return FakeResponse()
        return FakeResponse(image_bytes)

    monkeypatch.setattr(storage, "SUPABASE_URL", "https://civicai-tests.supabase.co")
    monkeypatch.setattr(storage, "SUPABASE_SERVICE_ROLE_KEY", "sb_secret_test-service-key")
    monkeypatch.setattr(storage.urllib.request, "urlopen", fake_urlopen)

    response = client.post(
        "/api/reports",
        headers={"Authorization": f"Bearer {owner_token}"},
        data={
            "description": "Someone sent me a fake bank link and tried to steal my money.",
            "category": "Cybercrime / Online fraud",
        },
        files={"image": ("evidence.png", image_bytes, "image/png")},
    )
    assert response.status_code == 201
    report = response.json()
    assert report["is_private"] is True
    assert report["image_url"].startswith("supabase://civicai-tests/reports/")
    assert "/public/" not in report["image_url"]
    assert len(requests) == 1
    assert requests[0].get_method() == "POST"
    assert requests[0].get_header("Apikey") == "sb_secret_test-service-key"
    assert requests[0].get_header("Authorization") is None

    image_response = client.get(
        f"/api/reports/{report['id']}/image",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert image_response.status_code == 200
    assert image_response.content == image_bytes
    assert image_response.headers["cache-control"] == "no-store"
    assert requests[-1].get_method() == "GET"

    _, other_token = register_citizen(client)
    denied = client.get(
        f"/api/reports/{report['id']}/image",
        headers={"Authorization": f"Bearer {other_token}"},
    )
    assert denied.status_code == 404


def test_company_complaint_can_choose_manual_destination(client: TestClient):
    _, token = register_citizen(client)
    response = client.post(
        "/api/reports",
        headers={"Authorization": f"Bearer {token}"},
        data={
            "description": "The internet company has ignored repeated billing complaints.",
            "category": "Consumer & company complaints",
            "routing_destination": "Consumer protection office",
            "recipient_name": "Example Broadband Ltd",
        },
    )
    assert response.status_code == 201
    result = response.json()
    assert result["routing_destination"] == "Consumer protection office"
    assert result["recipient_name"] == "Example Broadband Ltd"
    assert result["is_private"] is True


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
    worker_detail = client.get(
        f"/api/reports/{report_id}", headers={"Authorization": f"Bearer {worker_token}"}
    )
    assert worker_detail.status_code == 200
    assert worker_detail.json()["reporter_name"] == "Test Citizen"
    assert worker_detail.json()["reporter_email"]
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
    assert len(result["by_category"]) == len(CATEGORIES)
    assert isinstance(result["by_destination"], list)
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


def test_sqlite_upgrade_preserves_old_reports_and_makes_location_optional():
    migration_engine = create_engine("sqlite://")
    with migration_engine.begin() as connection:
        connection.exec_driver_sql("""
            CREATE TABLE reports (
                id INTEGER PRIMARY KEY,
                title VARCHAR(140) NOT NULL,
                description TEXT NOT NULL,
                category VARCHAR(40) NOT NULL,
                status VARCHAR(30) NOT NULL,
                severity INTEGER NOT NULL,
                latitude FLOAT NOT NULL,
                longitude FLOAT NOT NULL,
                address VARCHAR(255) NOT NULL,
                image_url VARCHAR(500),
                ai_summary TEXT NOT NULL,
                ai_labels JSON NOT NULL,
                ai_provider VARCHAR(80) NOT NULL,
                is_duplicate BOOLEAN NOT NULL,
                duplicate_of_id INTEGER,
                upvote_count INTEGER NOT NULL,
                created_by_id INTEGER NOT NULL,
                assigned_worker_id INTEGER,
                created_at DATETIME NOT NULL,
                updated_at DATETIME NOT NULL,
                resolved_at DATETIME
            )
        """)
        connection.exec_driver_sql("CREATE INDEX ix_reports_status ON reports (status)")
        connection.exec_driver_sql("""
            INSERT INTO reports VALUES (
                1, 'Old report', 'Existing report text', 'Roads', 'reported', 2,
                12.5, 77.5, 'Old address', NULL, '', '[]', 'Rule-based fallback',
                0, NULL, 0, 1, NULL, '2026-12-01 10:00:00', '2026-12-01 10:00:00', NULL
            )
        """)

    _migrate_existing_report_schema(migration_engine)
    columns = {column["name"]: column for column in inspect(migration_engine).get_columns("reports")}
    assert columns["latitude"]["nullable"] is True
    assert columns["longitude"]["nullable"] is True
    assert {"routing_destination", "recipient_name", "is_private"}.issubset(columns)
    with migration_engine.connect() as connection:
        old = connection.exec_driver_sql("SELECT title, description, latitude FROM reports WHERE id = 1").one()
    assert old == ("Old report", "Existing report text", 12.5)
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
