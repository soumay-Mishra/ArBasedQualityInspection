from datetime import datetime
from typing import Optional
from pydantic import BaseModel
from backend.app.models.user import UserRole

class UserBase(BaseModel):
    username: str
    email: str
    full_name: str
    role: UserRole = UserRole.OPERATOR
    is_active: bool = True

class UserCreate(UserBase):
    password: str

class UserResponse(UserBase):
    id: int
    created_at: datetime

    class Config:
        from_attributes = True

class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserResponse

class TokenPayload(BaseModel):
    sub: Optional[str] = None
    role: Optional[str] = None
