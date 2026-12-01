"""Scoped classroom operations; learning records remain in their original tables."""

from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator

from app.course_contract import StableId


class ClassroomInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: StableId
    title: str = Field(min_length=1, max_length=200)

    @field_validator("title")
    @classmethod
    def clean_title(cls, value):
        if not value.strip():
            raise ValueError("请填写教学班名称")
        return value.strip()


class ClassroomMembersInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_roster_token: str = Field(pattern=r"^[a-f0-9]{64}$")
    student_ids: list[StableId] = Field(max_length=200)


class ClassroomStudentInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: StableId
    username: str = Field(min_length=1, max_length=100, pattern=r"^[A-Za-z0-9][A-Za-z0-9_.@-]*$")
    display_name: str = Field(min_length=1, max_length=100)
    initial_password: SecretStr = Field(min_length=12, max_length=200)
    expected_roster_token: str = Field(pattern=r"^[a-f0-9]{64}$")

    @field_validator("display_name")
    @classmethod
    def clean_name(cls, value):
        if not value.strip():
            raise ValueError("请填写学生姓名")
        return value.strip()
