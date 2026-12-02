import urllib.error
import urllib.parse
import urllib.request

from fastapi import HTTPException

from .config import SUPABASE_SERVICE_ROLE_KEY, SUPABASE_STORAGE_BUCKET, SUPABASE_URL


def remote_storage_enabled() -> bool:
    return bool(SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY)


def upload_to_supabase(contents: bytes, filename: str, content_type: str) -> str | None:
    if not remote_storage_enabled():
        return None
    bucket = urllib.parse.quote(SUPABASE_STORAGE_BUCKET, safe="")
    object_name = urllib.parse.quote(filename, safe="/")
    request = urllib.request.Request(
        f"{SUPABASE_URL}/storage/v1/object/{bucket}/{object_name}",
        data=contents,
        headers={
            "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
            "apikey": SUPABASE_SERVICE_ROLE_KEY,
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
    return f"{SUPABASE_URL}/storage/v1/object/public/{bucket}/{object_name}"
