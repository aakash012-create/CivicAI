from datetime import datetime
from typing import Literal

import re

from pydantic import BaseModel, ConfigDict, Field, field_validator


Role = Literal["citizen", "admin", "worker"]
ReportStatus = Literal["reported", "under_review", "in_progress", "resolved"]


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    email: str
    role: Role


class LoginRequest(BaseModel):
    email: str
    password: str


class AccountCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=5, max_length=255)
    password: str = Field(min_length=12, max_length=128)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 2:
            raise ValueError("Enter a name with at least 2 characters")
        return value

    @field_validator("email")
    @classmethod
    def clean_email(cls, value: str) -> str:
        value = value.strip().lower()
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
            raise ValueError("Enter a valid email address")
        return value


class CitizenRegistration(AccountCreate):
    pass


class RegistrationOTPVerify(BaseModel):
    email: str = Field(min_length=5, max_length=255)
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")

    @field_validator("email")
    @classmethod
    def clean_email(cls, value: str) -> str:
        value = value.strip().lower()
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
            raise ValueError("Enter a valid email address")
        return value


class RegistrationOTPRequested(BaseModel):
    message: str
    expires_in_seconds: int


class WorkerCreate(AccountCreate):
    pass


class PasswordChange(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=12, max_length=128)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class ReportOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    description: str
    category: str
    status: ReportStatus
    severity: int
    latitude: float | None
    longitude: float | None
    address: str
    routing_destination: str
    recipient_name: str
    is_private: bool
    image_url: str | None
    ai_summary: str
    ai_labels: list[str]
    ai_provider: str
    is_duplicate: bool
    duplicate_of_id: int | None
    upvote_count: int
    created_by_id: int
    reporter_name: str | None
    reporter_email: str | None
    assigned_worker_id: int | None
    created_at: datetime
    updated_at: datetime
    resolved_at: datetime | None


class StatusUpdate(BaseModel):
    status: ReportStatus


class ChartItem(BaseModel):
    label: str
    value: int | float


class AnalyticsOut(BaseModel):
    total_reports: int
    open_reports: int
    resolved_reports: int
    resolution_rate: float
    average_resolution_hours: float | None
    by_category: list[ChartItem]
    by_destination: list[ChartItem]
    last_seven_days: list[ChartItem]


class AiStatus(BaseModel):
    gemini_enabled: bool
    gemini_model: str
    yolo_enabled: bool
    yolo_model_file: str | None
    fallback_enabled: bool = True
