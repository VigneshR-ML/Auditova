from __future__ import annotations

from urllib.parse import quote

import httpx

from .config import settings


class StorageError(Exception):
    pass


class SupabaseStorage:
    def __init__(self) -> None:
        if not settings.SUPABASE_URL or not settings.SUPABASE_SERVICE_ROLE_KEY:
            raise StorageError("Private export storage is not configured.")
        self.base_url = settings.SUPABASE_URL.rstrip("/")
        self.bucket = settings.SUPABASE_STORAGE_BUCKET
        self.headers = {
            "authorization": f"Bearer {settings.SUPABASE_SERVICE_ROLE_KEY}",
            "apikey": settings.SUPABASE_SERVICE_ROLE_KEY,
        }

    async def upload(self, path: str, content: bytes, content_type: str) -> None:
        encoded_path = quote(path, safe="/")
        async with httpx.AsyncClient(timeout=20.0) as client:
            response = await client.post(
                f"{self.base_url}/storage/v1/object/{self.bucket}/{encoded_path}",
                headers={**self.headers, "content-type": content_type, "x-upsert": "false"},
                content=content,
            )
        if response.status_code not in {200, 201}:
            raise StorageError("Private export storage rejected the upload.")

    async def signed_url(self, path: str, expires_in: int) -> str:
        encoded_path = quote(path, safe="/")
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.post(
                f"{self.base_url}/storage/v1/object/sign/{self.bucket}/{encoded_path}",
                headers=self.headers,
                json={"expiresIn": expires_in},
            )
        if response.status_code != 200:
            raise StorageError("Private export storage could not create a download URL.")
        signed_path = response.json().get("signedURL")
        if not isinstance(signed_path, str) or not signed_path.startswith("/"):
            raise StorageError("Private export storage returned an invalid download URL.")
        return f"{self.base_url}/storage/v1{signed_path}"
