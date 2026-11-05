"""Release boundary for retired research features; historical data is untouched."""

from fastapi import Depends, HTTPException

from app.config import get_settings
from app.models import User
from app.security import current_user


def require_legacy_learning(user: User = Depends(current_user)):
    if not get_settings().legacy_learning_enabled:
        raise HTTPException(410, "此功能已停用，请从课程继续学习或进入编程练习。")
