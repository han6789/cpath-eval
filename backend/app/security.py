import hashlib
import hmac
import secrets
from datetime import timedelta

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session
from .config import get_settings
from .db import get_db
from .models import AuthSession, User, now

bearer = HTTPBearer(auto_error=False)
ITERATIONS = 600_000


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), ITERATIONS).hex()
    return f"pbkdf2_sha256${ITERATIONS}${salt}${digest}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, rounds, salt, expected = stored.split("$")
        actual = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), int(rounds)).hex()
        return hmac.compare_digest(expected, actual)
    except (ValueError, TypeError):
        return False


def dummy_verify(password: str) -> None:
    # 未知用户名也执行同量级 PBKDF2，避免响应时间差异暴露用户名是否存在。
    salt = secrets.token_hex(16)
    hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), ITERATIONS)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def issue_token(db: Session, user: User) -> str:
    token = secrets.token_urlsafe(48)
    db.add(
        AuthSession(
            user_id=user.id,
            token_hash=token_hash(token),
            expires_at=now() + timedelta(hours=get_settings().token_hours),
        )
    )
    db.commit()
    return token


def current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer), db: Session = Depends(get_db)
) -> User:
    if not credentials:
        raise HTTPException(401, "请先登录")
    session = db.scalar(
        select(AuthSession).where(
            AuthSession.token_hash == token_hash(credentials.credentials), AuthSession.expires_at > now()
        )
    )
    if not session:
        raise HTTPException(401, "登录已失效，请重新登录")
    return db.get(User, session.user_id)


def teacher(user: User = Depends(current_user)) -> User:
    if user.role not in ("teacher", "admin"):
        raise HTTPException(403, "需要教师或管理员权限")
    return user
