import math
import logging
import re
import secrets
from contextlib import asynccontextmanager
from collections import Counter
from datetime import timedelta
from pathlib import Path
from uuid import uuid4

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy import delete, desc, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .ai import CATEGORIES, analyze_report
from .auth import create_access_token, get_current_user, hash_password, require_admin, require_staff, verify_password
from .config import CIVICAI_ADMIN_EMAIL, CIVICAI_ADMIN_NAME, CIVICAI_ADMIN_PASSWORD, CORS_ORIGINS, GEMINI_API_KEY, GEMINI_MODEL, UPLOAD_DIR, YOLO_MODEL_PATH
from .database import Base, SessionLocal, engine, get_db
from .models import Report, User, utc_now
from .schemas import AiStatus, AnalyticsOut, ChartItem, CitizenRegistration, LoginRequest, PasswordChange, ReportOut, StatusUpdate, TokenResponse, UserOut, WorkerCreate
from .storage import remote_storage_enabled, upload_to_supabase


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(bind=engine)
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
app.mount("/uploads", StaticFiles(directory=str(UPLOAD_DIR)), name="uploads")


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


@app.post("/api/auth/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def register_citizen(payload: CitizenRegistration, db: Session = Depends(get_db)) -> TokenResponse:
    user = User(
        name=payload.name,
        email=payload.email,
        password_hash=hash_password(payload.password),
        role="citizen",
    )
    db.add(user)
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
            Report.title.ilike(needle) | Report.description.ilike(needle) | Report.address.ilike(needle)
        )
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
    latitude: float = Form(..., ge=-90, le=90),
    longitude: float = Form(..., ge=-180, le=180),
    address: str = Form(default="", max_length=255),
    image: UploadFile | None = File(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Report:
    if category not in CATEGORIES:
        raise HTTPException(status_code=422, detail="Choose a valid report category")
    image_path: str | None = None
    image_url: str | None = None
    if image and image.filename:
        allowed_types = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
        suffix = allowed_types.get(image.content_type or "")
        if suffix is None:
            raise HTTPException(status_code=415, detail="Upload a JPG, PNG, or WebP image")
        contents = await image.read(8 * 1024 * 1024 + 1)
        if len(contents) > 8 * 1024 * 1024:
            raise HTTPException(status_code=413, detail="Images must be 8 MB or smaller")
        name = f"{uuid4().hex}{suffix}"
        target = UPLOAD_DIR / name
        target.write_bytes(contents)
        image_path = str(target)
        try:
            image_url = upload_to_supabase(contents, f"reports/{name}", image.content_type or "application/octet-stream")
        except HTTPException:
            target.unlink(missing_ok=True)
            raise
        image_url = image_url or f"/uploads/{name}"
    analysis = analyze_report(description, category, image_path)
    if image_path and remote_storage_enabled():
        Path(image_path).unlink(missing_ok=True)
    recent_reports = db.scalars(select(Report).order_by(desc(Report.created_at)).limit(250)).all()
    duplicate = next(
        (
            report
            for report in recent_reports
            if report.category == analysis["category"]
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
    return report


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
    reports = list(db.scalars(select(Report)).all())
    total = len(reports)
    resolved = [report for report in reports if report.status == "resolved"]
    open_count = total - len(resolved)
    durations = [
        (report.resolved_at - report.created_at).total_seconds() / 3600
        for report in resolved
        if report.resolved_at is not None and report.created_at is not None
    ]
    category_counts = Counter(report.category for report in reports)
    categories = ["Roads", "Waste", "Street lighting", "Water", "Public safety", "Other"]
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
        by_category=[ChartItem(label=category, value=category_counts.get(category, 0)) for category in categories],
        last_seven_days=[ChartItem(label=day.strftime("%a"), value=day_counts.get(day.isoformat(), 0)) for day in days],
    )
