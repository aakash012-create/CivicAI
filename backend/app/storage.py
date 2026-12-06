import urllib.error
import urllib.parse
import urllib.request

from fastapi import HTTPException

from .config import SUPABASE_SERVICE_ROLE_KEY, SUPABASE_STORAGE_BUCKET, SUPABASE_URL


def remote_storage_enabled() -> bool:
    return bool(SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY)


def _supabase_auth_headers() -> dict[str, str]:
    headers = {"apikey": SUPABASE_SERVICE_ROLE_KEY}
    if not SUPABASE_SERVICE_ROLE_KEY.startswith("sb_secret_"):
        headers["Authorization"] = f"Bearer {SUPABASE_SERVICE_ROLE_KEY}"
    return headers


def upload_to_supabase(contents: bytes, filename: str, content_type: str) -> str | None:
    if not remote_storage_enabled():
        return None
    bucket = urllib.parse.quote(SUPABASE_STORAGE_BUCKET, safe="")
    object_name = urllib.parse.quote(filename, safe="/")
    request = urllib.request.Request(
        f"{SUPABASE_URL}/storage/v1/object/{bucket}/{object_name}",
        data=contents,
        headers={
            **_supabase_auth_headers(),
            "Content-Type": content_type,
            "x-upsert": "false",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=20):
            pass
    except (urllib.error.URLError, TimeoutError) as error:
        raise HTTPException(status_code=502, detail="Image storage is unavailable; please try again") from error
    return f"supabase://{SUPABASE_STORAGE_BUCKET}/{filename}"


def download_from_supabase(reference: str) -> tuple[bytes, str] | None:
    if not remote_storage_enabled():
        raise HTTPException(status_code=503, detail="Persistent image storage is not configured")
    if not reference.startswith("supabase://"):
        raise HTTPException(status_code=404, detail="Report image not found")
    bucket_name, separator, object_name = reference.removeprefix("supabase://").partition("/")
    if not separator or bucket_name != SUPABASE_STORAGE_BUCKET or not object_name:
        raise HTTPException(status_code=404, detail="Report image not found")
    bucket = urllib.parse.quote(bucket_name, safe="")
    object_path = urllib.parse.quote(object_name, safe="/")
    request = urllib.request.Request(
        f"{SUPABASE_URL}/storage/v1/object/{bucket}/{object_path}",
        headers=_supabase_auth_headers(),
        method="GET",
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return response.read(), response.headers.get_content_type()
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return None
        raise HTTPException(status_code=502, detail="Image storage is unavailable; please try again") from error
    except (urllib.error.URLError, TimeoutError) as error:
        raise HTTPException(status_code=502, detail="Image storage is unavailable; please try again") from error
