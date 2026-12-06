import hashlib
import hmac
import json
import math
import logging
import mimetypes
import re
import secrets
import smtplib
import ssl
import time
import urllib.error
import urllib.request
from contextlib import asynccontextmanager
from collections import Counter
from datetime import timedelta
from email.message import EmailMessage
from pathlib import Path
from uuid import uuid4

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse, Response
from sqlalchemy import MetaData, delete, desc, inspect, or_, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .ai import analyze_report
from .auth import create_access_token, get_current_user, hash_password, require_admin, require_staff, verify_password
from .config import BREVO_API_KEY, BREVO_FROM_EMAIL, CIVICAI_ADMIN_EMAIL, CIVICAI_ADMIN_NAME, CIVICAI_ADMIN_PASSWORD, CORS_ORIGINS, GEMINI_API_KEY, GEMINI_MODEL, JWT_SECRET, REGISTRATION_OTP_MAX_ATTEMPTS, REGISTRATION_OTP_RESEND_SECONDS, REGISTRATION_OTP_TTL_SECONDS, REQUIRE_REMOTE_IMAGE_STORAGE, SENDGRID_API_KEY, SENDGRID_FROM_EMAIL, SMTP_FROM, SMTP_HOST, SMTP_PASSWORD, SMTP_PORT, SMTP_STARTTLS, SMTP_USERNAME, SMTP_USE_SSL, UPLOAD_DIR, YOLO_MODEL_PATH
from .database import Base, SessionLocal, engine, get_db
from .models import RegistrationOTP, Report, User, utc_now
from .routing import AUTO_DESTINATION, CATEGORIES, PRIVATE_CATEGORIES, ROUTING_DESTINATIONS, suggested_destination
from .schemas import AiStatus, AnalyticsOut, ChartItem, CitizenRegistration, LoginRequest, PasswordChange, RegistrationOTPRequested, RegistrationOTPVerify, ReportOut, StatusUpdate, TokenResponse, UserOut, WorkerCreate
from .storage import download_from_supabase, remote_storage_enabled, upload_to_supabase


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(bind=engine)
    _migrate_existing_report_schema()
    with SessionLocal() as db:
        _initialize_database(db)
    yield


app = FastAPI(
    title="CivicAI API",
    version="1.0.0",
    description="Standalone civic issue reporting, review, and resolution API",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)


def _migrate_existing_report_schema(database_engine=engine) -> None:
    """Add routing fields and allow reports without a physical location, preserving old rows."""
    inspector = inspect(database_engine)
    if "reports" not in inspector.get_table_names():
        return
    column_info = {column["name"]: column for column in inspector.get_columns("reports")}
    needs_location_migration = not column_info["latitude"].get("nullable", True) or not column_info["longitude"].get("nullable", True)
    missing_routing = {"routing_destination", "recipient_name", "is_private"} - column_info.keys()
    if not needs_location_migration and not missing_routing:
        return

    if database_engine.dialect.name == "postgresql":
        with database_engine.begin() as connection:
            if "routing_destination" in missing_routing:
                connection.execute(text("ALTER TABLE reports ADD COLUMN routing_destination VARCHAR(120) NOT NULL DEFAULT ''"))
            if "recipient_name" in missing_routing:
                connection.execute(text("ALTER TABLE reports ADD COLUMN recipient_name VARCHAR(160) NOT NULL DEFAULT ''"))
            if "is_private" in missing_routing:
                connection.execute(text("ALTER TABLE reports ADD COLUMN is_private BOOLEAN NOT NULL DEFAULT FALSE"))
            if needs_location_migration:
                connection.execute(text("ALTER TABLE reports ALTER COLUMN latitude DROP NOT NULL"))
                connection.execute(text("ALTER TABLE reports ALTER COLUMN longitude DROP NOT NULL"))
        return

    if database_engine.dialect.name != "sqlite":
        raise RuntimeError(f"Report schema migration is not configured for {database_engine.dialect.name}")

    # SQLite cannot drop NOT NULL in place. Rebuild the table from SQLAlchemy metadata,
    # copy all existing columns, then restore the original indexes.
    source_table = Report.__table__
    migration_metadata = MetaData()
    User.__table__.to_metadata(migration_metadata)
    source_table.to_metadata(migration_metadata)
    rebuilt = source_table.to_metadata(migration_metadata, name="reports_rebuild")
    rebuilt.c.latitude.nullable = True
    rebuilt.c.longitude.nullable = True
    for index in list(rebuilt.indexes):
        rebuilt.indexes.remove(index)

    with database_engine.connect() as connection:
        connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
        connection.commit()
        with connection.begin():
            rebuilt.create(connection)
            old_columns = set(column_info)
            copy_columns = [column.name for column in source_table.columns if column.name in old_columns]
            names = ", ".join(f'"{name}"' for name in copy_columns)
            connection.exec_driver_sql(
                f'INSERT INTO "reports_rebuild" ({names}) SELECT {names} FROM "reports"'
            )
            connection.exec_driver_sql('DROP TABLE "reports"')
            connection.exec_driver_sql('ALTER TABLE "reports_rebuild" RENAME TO "reports"')
            for index in source_table.indexes:
                index.create(connection, checkfirst=True)
        connection.exec_driver_sql("PRAGMA foreign_keys=ON")


def _initialize_database(db: Session) -> None:
    admin = db.scalar(select(User).where(User.email == CIVICAI_ADMIN_EMAIL))
    if admin is not None and admin.role != "admin":
        raise RuntimeError(f"CIVICAI_ADMIN_EMAIL {CIVICAI_ADMIN_EMAIL} belongs to a non-admin user")
    if admin is None:
        password = CIVICAI_ADMIN_PASSWORD or secrets.token_urlsafe(24)
        admin = User(
            name=CIVICAI_ADMIN_NAME or "CivicAI Administrator",
            email=CIVICAI_ADMIN_EMAIL,
            password_hash=hash_password(password),
            role="admin",
        )
        db.add(admin)
        db.commit()
        db.refresh(admin)
        if not CIVICAI_ADMIN_PASSWORD:
            logging.getLogger("civicai.setup").warning(
                "Initial CivicAI administrator created. Sign in with %s and this one-time password: %s",
                CIVICAI_ADMIN_EMAIL,
                password,
            )

    demo_emails = ("citizen@civicai.demo", "admin@civicai.demo", "worker@civicai.demo")
    demo_ids = [
        user_id
        for user_id in db.scalars(select(User.id).where(User.email.in_(demo_emails))).all()
        if user_id != admin.id
    ]
    sample_report_ids = select(Report.id).where(Report.ai_provider == "Sample data")
    db.execute(
        update(Report)
        .where(Report.duplicate_of_id.in_(sample_report_ids))
        .values(duplicate_of_id=None)
    )
    db.execute(delete(Report).where(Report.ai_provider == "Sample data"))
    for report in db.scalars(select(Report)).all():
        if not report.routing_destination:
            report.routing_destination = suggested_destination(report.category)
    if demo_ids:
        db.execute(
            update(Report).where(Report.created_by_id.in_(demo_ids)).values(created_by_id=admin.id)
        )
        db.execute(
            update(Report).where(Report.assigned_worker_id.in_(demo_ids)).values(assigned_worker_id=None)
        )
        db.execute(delete(User).where(User.id.in_(demo_ids)))
    db.commit()


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "CivicAI API"}


@app.post("/api/auth/login", response_model=TokenResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> TokenResponse:
    user = db.scalar(select(User).where(User.email == payload.email.strip().lower()))
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Email or password is incorrect")
    return TokenResponse(access_token=create_access_token(user), user=UserOut.model_validate(user))


def registration_email_configured() -> bool:
    return bool(
        (BREVO_API_KEY and BREVO_FROM_EMAIL)
        or (SENDGRID_API_KEY and SENDGRID_FROM_EMAIL)
        or (SMTP_HOST and SMTP_FROM)
    )


def send_registration_code(email: str, code: str) -> None:
    if BREVO_API_KEY and BREVO_FROM_EMAIL:
        request = urllib.request.Request(
            "https://api.brevo.com/v3/smtp/email",
            data=json.dumps({
                "sender": {"email": BREVO_FROM_EMAIL, "name": "CivicAI"},
                "to": [{"email": email}],
                "subject": "Your CivicAI verification code",
                "textContent": (
                    f"Your CivicAI registration code is {code}. It expires in "
                    f"{max(1, REGISTRATION_OTP_TTL_SECONDS // 60)} minutes. "
                    "If you did not request this, you can ignore this email."
                ),
            }).encode(),
            headers={
                "api-key": BREVO_API_KEY,
                "accept": "application/json",
                "content-type": "application/json",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=20):
                pass
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")[:1000]
            raise RuntimeError(f"Brevo returned HTTP {exc.code}: {detail}") from exc
        return

    if SENDGRID_API_KEY and SENDGRID_FROM_EMAIL:
        request = urllib.request.Request(
            "https://api.sendgrid.com/v3/mail/send",
            data=json.dumps({
                "from": {"email": SENDGRID_FROM_EMAIL, "name": "CivicAI"},
                "personalizations": [{"to": [{"email": email}]}],
                "subject": "Your CivicAI verification code",
                "content": [{
                    "type": "text/plain",
                    "value": (
                        f"Your CivicAI registration code is {code}. It expires in "
                        f"{max(1, REGISTRATION_OTP_TTL_SECONDS // 60)} minutes. "
                        "If you did not request this, you can ignore this email."
                    ),
                }],
            }).encode(),
            headers={
                "Authorization": f"Bearer {SENDGRID_API_KEY}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                if response.status != 202:
                    raise RuntimeError(f"SendGrid returned unexpected HTTP status {response.status}")
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")[:1000]
            raise RuntimeError(f"SendGrid returned HTTP {exc.code}: {detail}") from exc
        return

    message = EmailMessage()
    message["Subject"] = "Your CivicAI verification code"
    message["From"] = SMTP_FROM
    message["To"] = email
    message.set_content(
        f"Your CivicAI registration code is {code}. It expires in "
        f"{max(1, REGISTRATION_OTP_TTL_SECONDS // 60)} minutes. "
        "If you did not request this, you can ignore this email."
    )
    context = ssl.create_default_context()
    if SMTP_USE_SSL:
        with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, context=context, timeout=20) as server:
            if SMTP_USERNAME:
                server.login(SMTP_USERNAME, SMTP_PASSWORD)
            server.send_message(message)
        return
    with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=20) as server:
        if SMTP_STARTTLS:
            server.starttls(context=context)
        if SMTP_USERNAME:
            server.login(SMTP_USERNAME, SMTP_PASSWORD)
        server.send_message(message)


def _registration_code_hash(email: str, code: str) -> str:
    value = f"civicai-registration:{email}:{code}".encode()
    return hmac.new(JWT_SECRET.encode(), value, hashlib.sha256).hexdigest()


@app.post("/api/auth/register", response_model=RegistrationOTPRequested, status_code=status.HTTP_202_ACCEPTED)
def register_citizen(payload: CitizenRegistration, db: Session = Depends(get_db)) -> RegistrationOTPRequested:
    if not registration_email_configured():
        raise HTTPException(
            status_code=503,
            detail="Email verification is not configured yet. Please contact the CivicAI administrator.",
        )
    if db.scalar(select(User.id).where(User.email == payload.email)) is not None:
        raise HTTPException(status_code=409, detail="An account with this email already exists")

    now = int(time.time())
    pending = db.get(RegistrationOTP, payload.email)
    if pending and now - pending.sent_at < REGISTRATION_OTP_RESEND_SECONDS:
        remaining = REGISTRATION_OTP_RESEND_SECONDS - (now - pending.sent_at)
        raise HTTPException(status_code=429, detail=f"Please wait {remaining} seconds before requesting another code")

    code = f"{secrets.randbelow(1_000_000):06d}"
    pending = RegistrationOTP(
        email=payload.email,
        name=payload.name,
        password_hash=hash_password(payload.password),
        code_hash=_registration_code_hash(payload.email, code),
        expires_at=now + REGISTRATION_OTP_TTL_SECONDS,
        sent_at=now,
        attempts=0,
    )
    db.merge(pending)
    db.commit()
    try:
        send_registration_code(payload.email, code)
    except Exception as exc:
        logging.getLogger("civicai.email").exception("Failed to send citizen registration email")
        db.execute(delete(RegistrationOTP).where(RegistrationOTP.email == payload.email))
        db.commit()
        raise HTTPException(status_code=502, detail="Could not send the verification email. Check the email settings and try again.") from exc
    return RegistrationOTPRequested(
        message=f"A verification code was sent to {payload.email}.",
        expires_in_seconds=REGISTRATION_OTP_TTL_SECONDS,
    )


@app.post("/api/auth/register/verify", response_model=TokenResponse)
def verify_registration_code(payload: RegistrationOTPVerify, db: Session = Depends(get_db)) -> TokenResponse:
    pending = db.get(RegistrationOTP, payload.email)
    if pending is None:
        raise HTTPException(status_code=400, detail="No pending registration was found. Request a new code.")
    now = int(time.time())
    if now >= pending.expires_at:
        db.delete(pending)
        db.commit()
        raise HTTPException(status_code=400, detail="That code has expired. Request a new one.")
    if pending.attempts >= REGISTRATION_OTP_MAX_ATTEMPTS:
        db.delete(pending)
        db.commit()
        raise HTTPException(status_code=429, detail="Too many incorrect codes. Request a new one.")
    expected = _registration_code_hash(payload.email, payload.code)
    if not hmac.compare_digest(expected, pending.code_hash):
        pending.attempts += 1
        if pending.attempts >= REGISTRATION_OTP_MAX_ATTEMPTS:
            db.delete(pending)
            db.commit()
            raise HTTPException(status_code=429, detail="Too many incorrect codes. Request a new one.")
        db.commit()
        raise HTTPException(status_code=400, detail="The verification code is incorrect")
    if db.scalar(select(User.id).where(User.email == payload.email)) is not None:
        db.delete(pending)
        db.commit()
        raise HTTPException(status_code=409, detail="An account with this email already exists")

    user = User(name=pending.name, email=pending.email, password_hash=pending.password_hash, role="citizen")
    db.add(user)
    db.delete(pending)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    db.refresh(user)
    return TokenResponse(access_token=create_access_token(user), user=UserOut.model_validate(user))


@app.get("/api/auth/me", response_model=UserOut)
def current_user(user: User = Depends(get_current_user)) -> UserOut:
    return UserOut.model_validate(user)


@app.post("/api/auth/change-password")
def change_password(
    payload: PasswordChange,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    if not verify_password(payload.current_password, user.password_hash):
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    user.password_hash = hash_password(payload.new_password)
    db.commit()
    return {"message": "Password updated"}


@app.get("/api/admin/workers", response_model=list[UserOut])
def list_workers(
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> list[User]:
    return list(db.scalars(select(User).where(User.role == "worker").order_by(User.name)).all())


@app.post("/api/admin/workers", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def create_worker(
    payload: WorkerCreate,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> User:
    user = User(
        name=payload.name,
        email=payload.email,
        password_hash=hash_password(payload.password),
        role="worker",
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    db.refresh(user)
    return user


@app.get("/api/ai/status", response_model=AiStatus)
def ai_status(user: User = Depends(get_current_user)) -> AiStatus:
    model_exists = YOLO_MODEL_PATH.is_file()
    return AiStatus(
        gemini_enabled=bool(GEMINI_API_KEY),
        gemini_model=GEMINI_MODEL,
        yolo_enabled=model_exists,
        yolo_model_file=YOLO_MODEL_PATH.name if model_exists else None,
    )


@app.get("/api/reports", response_model=list[ReportOut])
def list_reports(
    search: str = Query(default="", max_length=120),
    category: str | None = Query(default=None),
    report_status: str | None = Query(default=None, alias="status"),
    limit: int = Query(default=100, ge=1, le=500),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[Report]:
    statement = select(Report)
    if search.strip():
        needle = f"%{search.strip()}%"
        statement = statement.where(
            Report.title.ilike(needle)
            | Report.description.ilike(needle)
            | Report.category.ilike(needle)
            | Report.address.ilike(needle)
            | Report.routing_destination.ilike(needle)
            | Report.recipient_name.ilike(needle)
        )
    if user.role == "citizen":
        statement = statement.where(Report.created_by_id == user.id)
    if category and category in CATEGORIES:
        statement = statement.where(Report.category == category)
    if report_status in {"reported", "under_review", "in_progress", "resolved"}:
        statement = statement.where(Report.status == report_status)
    return list(db.scalars(statement.order_by(desc(Report.created_at)).limit(limit)).all())


def _distance_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    radius = 6_371_000
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    delta_phi = math.radians(lat2 - lat1)
    delta_lambda = math.radians(lon2 - lon1)
    value = math.sin(delta_phi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(delta_lambda / 2) ** 2
    value = min(1, value)
    return radius * 2 * math.atan2(math.sqrt(value), math.sqrt(1 - value))


def _title_from_description(description: str) -> str:
    title = re.split(r"[.!?\n]", description.strip(), maxsplit=1)[0].strip()
    if len(title) > 76:
        title = title[:73].rsplit(" ", 1)[0] + "..."
    return title[:140] or "New community report"


@app.post("/api/reports", response_model=ReportOut, status_code=status.HTTP_201_CREATED)
async def create_report(
    description: str = Form(..., min_length=8, max_length=3000),
    category: str = Form(...),
    latitude: float | None = Form(default=None, ge=-90, le=90),
    longitude: float | None = Form(default=None, ge=-180, le=180),
    address: str = Form(default="", max_length=255),
    routing_destination: str = Form(default=AUTO_DESTINATION, max_length=120),
    recipient_name: str = Form(default="", max_length=160),
    is_private: bool = Form(default=False),
    image: UploadFile | None = File(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Report:
    if category not in CATEGORIES:
        raise HTTPException(status_code=422, detail="Choose a valid report category")
    if (latitude is None) != (longitude is None):
        raise HTTPException(status_code=422, detail="Provide both map coordinates or leave both blank")
    if routing_destination not in {AUTO_DESTINATION, *ROUTING_DESTINATIONS}:
        raise HTTPException(status_code=422, detail="Choose a valid receiving office")
    image_path: str | None = None
    image_url: str | None = None
    if image and image.filename:
        allowed_types = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
        suffix = allowed_types.get(image.content_type or "")
        if suffix is None:
            raise HTTPException(status_code=415, detail="Upload a JPG, PNG, or WebP image")
        if REQUIRE_REMOTE_IMAGE_STORAGE and not remote_storage_enabled():
            raise HTTPException(status_code=503, detail="Persistent image storage is not configured")
        contents = await image.read(8 * 1024 * 1024 + 1)
        if len(contents) > 8 * 1024 * 1024:
            raise HTTPException(status_code=413, detail="Images must be 8 MB or smaller")
        name = f"{uuid4().hex}{suffix}"
        target = UPLOAD_DIR / name
        target.write_bytes(contents)
        image_path = str(target)
    analysis = analyze_report(description, category, image_path)
    report_is_private = is_private or analysis["category"] in PRIVATE_CATEGORIES
    if image_path:
        try:
            image_url = upload_to_supabase(
                Path(image_path).read_bytes(),
                f"reports/{Path(image_path).name}",
                image.content_type or "application/octet-stream",
            )
        except HTTPException:
            Path(image_path).unlink(missing_ok=True)
            raise
    if image_path and image_url and remote_storage_enabled():
        Path(image_path).unlink(missing_ok=True)
    elif image_path:
        image_url = f"/uploads/{Path(image_path).name}"
    duplicate = None
    if latitude is not None and longitude is not None and not report_is_private:
        recent_reports = db.scalars(select(Report).order_by(desc(Report.created_at)).limit(250)).all()
        duplicate = next(
            (
                report
                for report in recent_reports
                if report.latitude is not None
                and report.longitude is not None
                and not report.is_private
                and report.category == analysis["category"]
                and _distance_meters(latitude, longitude, report.latitude, report.longitude) <= 120
            ),
            None,
        )
    report = Report(
        title=_title_from_description(description),
        description=description.strip(),
        category=analysis["category"],
        status="reported",
        severity=analysis["severity"],
        latitude=latitude,
        longitude=longitude,
        address=address.strip(),
        routing_destination=(
            suggested_destination(analysis["category"])
            if routing_destination == AUTO_DESTINATION
            else routing_destination
        ),
        recipient_name=recipient_name.strip(),
        is_private=report_is_private,
        image_url=image_url,
        ai_summary=analysis["summary"],
        ai_labels=analysis["labels"],
        ai_provider=analysis["provider"],
        is_duplicate=duplicate is not None,
        duplicate_of_id=duplicate.id if duplicate else None,
        created_by_id=user.id,
    )
    db.add(report)
    db.commit()
    db.refresh(report)
    return report


@app.get("/api/reports/{report_id}", response_model=ReportOut)
def get_report(
    report_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Report:
    report = db.get(Report, report_id)
    if report is None:
        raise HTTPException(status_code=404, detail="Report not found")
    if user.role == "citizen" and report.created_by_id != user.id:
        raise HTTPException(status_code=404, detail="Report not found")
    return report


@app.get("/api/reports/{report_id}/image")
def get_report_image(
    report_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    report = db.get(Report, report_id)
    if report is None or not report.image_url:
        raise HTTPException(status_code=404, detail="Report image not found")
    if user.role == "citizen" and report.created_by_id != user.id:
        raise HTTPException(status_code=404, detail="Report image not found")
    if report.image_url.startswith("supabase://"):
        stored_image = download_from_supabase(report.image_url)
        if stored_image is None:
            raise HTTPException(status_code=404, detail="Report image not found")
        contents, content_type = stored_image
        return Response(
            content=contents,
            media_type=content_type,
            headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
        )
    if report.image_url.startswith(("https://", "http://")):
        return RedirectResponse(report.image_url)
    image_path = UPLOAD_DIR / Path(report.image_url).name
    if not image_path.is_file():
        raise HTTPException(status_code=404, detail="Report image not found")
    return FileResponse(image_path, media_type=mimetypes.guess_type(image_path.name)[0] or "application/octet-stream")


@app.patch("/api/reports/{report_id}/status", response_model=ReportOut)
def update_report_status(
    report_id: int,
    payload: StatusUpdate,
    staff: User = Depends(require_staff),
    db: Session = Depends(get_db),
) -> Report:
    report = db.get(Report, report_id)
    if report is None:
        raise HTTPException(status_code=404, detail="Report not found")
    report.status = payload.status
    report.updated_at = utc_now()
    if payload.status == "in_progress" and staff.role == "worker":
        report.assigned_worker_id = staff.id
    if payload.status == "resolved":
        report.resolved_at = utc_now()
    elif report.resolved_at is not None:
        report.resolved_at = None
    db.commit()
    db.refresh(report)
    return report


@app.get("/api/analytics", response_model=AnalyticsOut)
def analytics(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AnalyticsOut:
    statement = select(Report)
    if user.role == "citizen":
        statement = statement.where(Report.created_by_id == user.id)
    reports = list(db.scalars(statement).all())
    total = len(reports)
    resolved = [report for report in reports if report.status == "resolved"]
    open_count = total - len(resolved)
    durations = [
        (report.resolved_at - report.created_at).total_seconds() / 3600
        for report in resolved
        if report.resolved_at is not None and report.created_at is not None
    ]
    category_counts = Counter(report.category for report in reports)
    destination_counts = Counter(report.routing_destination for report in reports if report.routing_destination)
    week_start = (utc_now() - timedelta(days=6)).date()
    day_counts = Counter(
        report.created_at.date().isoformat()
        for report in reports
        if report.created_at is not None and report.created_at.date() >= week_start
    )
    days = [week_start + timedelta(days=offset) for offset in range(7)]
    return AnalyticsOut(
        total_reports=total,
        open_reports=open_count,
        resolved_reports=len(resolved),
        resolution_rate=round(len(resolved) / total * 100, 1) if total else 0,
        average_resolution_hours=round(sum(durations) / len(durations), 1) if durations else None,
        by_category=[ChartItem(label=category, value=category_counts.get(category, 0)) for category in CATEGORIES],
        by_destination=[
            ChartItem(label=label, value=count)
            for label, count in destination_counts.most_common(8)
        ],
        last_seven_days=[ChartItem(label=day.strftime("%a"), value=day_counts.get(day.isoformat(), 0)) for day in days],
    )
