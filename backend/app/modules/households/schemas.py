import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.modules.households.models import MemberRole


class HouseholdCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)

    @field_validator("name")
    @classmethod
    def strip_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("name must not be blank")
        return value


class HouseholdRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str


class MembershipRead(BaseModel):
    """One of the signed-in user's households, with their role in it."""

    household_id: uuid.UUID
    household_name: str
    role: MemberRole


class MemberRead(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    display_name: str
    role: MemberRole
    joined_at: datetime


class InvitationRead(BaseModel):
    code: str
    expires_at: datetime
    household_name: str


class AcceptInvitationRequest(BaseModel):
    code: str = Field(min_length=1, max_length=32)
