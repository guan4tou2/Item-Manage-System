from datetime import date
from typing import Annotated, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, Field, field_validator, model_validator

WallTime = Annotated[str, Field(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")]
DigestChannel = Literal["in_app", "email", "line", "telegram", "web_push"]


class NotificationScheduleWrite(BaseModel):
    timezone: str = Field(default="Asia/Taipei", min_length=1, max_length=64)
    quiet_start: WallTime | None = None
    quiet_end: WallTime | None = None
    digest_time: WallTime | None = None
    digest_channel: DigestChannel = "in_app"

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError) as error:
            raise ValueError("unknown IANA timezone") from error
        return value

    @model_validator(mode="after")
    def quiet_range(self):
        if (self.quiet_start is None) != (self.quiet_end is None):
            raise ValueError("quiet hours require a start and an end")
        if self.quiet_start is not None and self.quiet_start == self.quiet_end:
            raise ValueError("quiet hours must start and end at different times")
        return self


class NotificationScheduleRead(NotificationScheduleWrite):
    last_digest_on: date | None = None
    available_channels: list[DigestChannel]
