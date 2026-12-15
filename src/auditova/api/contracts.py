from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_validator, model_validator

SLUG_PATTERN = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
EMAIL_LOCAL_PATTERN = re.compile(r"^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$", re.IGNORECASE)
EMAIL_DOMAIN_LABEL_PATTERN = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$", re.IGNORECASE)


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class CaseInput(StrictModel):
    title: str = Field(min_length=3, max_length=180)
    thesis: str = Field(min_length=10, max_length=8_000)
    customerHint: str = Field(default="", max_length=500)
    geographies: list[str] = Field(default_factory=list, max_length=10)
    language: str = Field(default="en", min_length=2, max_length=16)
    constraints: list[str] = Field(default_factory=list, max_length=20)
    excludedTerms: list[str] = Field(default_factory=list, max_length=30)
    requestedSources: list[str] = Field(default_factory=list, max_length=20)
    depth: Literal["brief", "full", "deep"] = "full"
    cacheMode: Literal["allow", "fresh", "private"] = "allow"

    @field_validator("geographies", "constraints", "excludedTerms", "requestedSources")
    @classmethod
    def unique_small_strings(cls, values: list[str]) -> list[str]:
        if any(not value or len(value) > 120 for value in values):
            raise ValueError("List entries must be non-empty and at most 120 characters.")
        return list(dict.fromkeys(values))


class RefreshInput(StrictModel):
    depth: Literal["brief", "full", "deep"] = "full"


class CompareInput(StrictModel):
    reportIds: list[str] = Field(min_length=2, max_length=10)


class CampaignContent(StrictModel):
    problemStatement: str = Field(min_length=10, max_length=2_000)
    proposedOutcome: str = Field(min_length=10, max_length=2_000)
    qualificationQuestion: str = Field(min_length=5, max_length=500)
    responseOptions: list[str] = Field(min_length=2, max_length=5)
    privacyUrl: HttpUrl
    primaryUnknown: str = Field(default="", max_length=1_000)
    successCondition: str = Field(default="", max_length=500)
    killCondition: str = Field(default="", max_length=500)

    @field_validator("responseOptions")
    @classmethod
    def valid_response_options(cls, values: list[str]) -> list[str]:
        if any(not value.strip() or len(value) > 100 for value in values):
            raise ValueError("Response options must be between 1 and 100 characters.")
        return list(dict.fromkeys(values))


class ConsentConfig(StrictModel):
    allowFeedback: bool = True
    allowEmail: bool = False
    policyVersion: str = Field(default="1", min_length=1, max_length=32)


class AnalyticsConfig(StrictModel):
    allowExplicitCountry: bool = False


class CampaignCreateInput(StrictModel):
    reportId: str = Field(min_length=36, max_length=36)
    slug: str = Field(min_length=3, max_length=100)
    content: CampaignContent
    consentConfig: ConsentConfig = Field(default_factory=ConsentConfig)
    analyticsConfig: AnalyticsConfig = Field(default_factory=AnalyticsConfig)

    @field_validator("slug")
    @classmethod
    def valid_slug(cls, value: str) -> str:
        if not SLUG_PATTERN.fullmatch(value):
            raise ValueError("Slug must contain lowercase letters, numbers, and single hyphens.")
        return value


class CampaignUpdateInput(StrictModel):
    content: CampaignContent | None = None
    consentConfig: ConsentConfig | None = None
    analyticsConfig: AnalyticsConfig | None = None

    @model_validator(mode="after")
    def must_update_a_field(self):
        if not any((self.content, self.consentConfig, self.analyticsConfig)):
            raise ValueError("At least one campaign field must be provided.")
        return self


class PublicResponseInput(StrictModel):
    response: str = Field(min_length=1, max_length=100)
    feedback: str | None = Field(default=None, max_length=2_000)
    email: str | None = Field(default=None, max_length=254)
    country: str | None = Field(default=None, min_length=2, max_length=2)
    contactConsent: bool = False

    @model_validator(mode="after")
    def consent_matches_email(self):
        if self.email and not self.contactConsent:
            raise ValueError("Email requires separate contact consent.")
        if self.contactConsent and not self.email:
            raise ValueError("Contact consent requires an email address.")
        if self.country:
            self.country = self.country.upper()
        return self


class WaitlistInput(StrictModel):
    email: str = Field(min_length=3, max_length=254)
    useCase: str = Field(default="Not provided", min_length=3, max_length=2_000)
    consent: Literal[True]
    source: str = Field(min_length=1, max_length=64, pattern=r"^[a-z0-9][a-z0-9_-]*$")

    @field_validator("useCase", mode="before")
    @classmethod
    def default_use_case(cls, value: object) -> object:
        if value is None or (isinstance(value, str) and len(value.strip()) < 3):
            return "Not provided"
        return value.strip() if isinstance(value, str) else value

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        normalized = value.lower()
        if normalized.count("@") != 1:
            raise ValueError("Email address is invalid.")
        local, domain = normalized.rsplit("@", 1)
        labels = domain.split(".")
        if (
            len(local) > 64
            or local.startswith(".")
            or local.endswith(".")
            or ".." in local
            or not EMAIL_LOCAL_PATTERN.fullmatch(local)
            or len(labels) < 2
            or any(not EMAIL_DOMAIN_LABEL_PATTERN.fullmatch(label) for label in labels)
        ):
            raise ValueError("Email address is invalid.")
        return normalized


class ShowcaseContent(StrictModel):
    title: str = Field(min_length=3, max_length=180)
    summary: str = Field(min_length=10, max_length=2_000)
    tags: list[str] = Field(default_factory=list, max_length=8)
    publicLink: HttpUrl | None = None


class ShowcaseCreateInput(StrictModel):
    reportId: str = Field(min_length=36, max_length=36)
    slug: str = Field(min_length=3, max_length=100)
    content: ShowcaseContent

    @field_validator("slug")
    @classmethod
    def valid_slug(cls, value: str) -> str:
        if not SLUG_PATTERN.fullmatch(value):
            raise ValueError("Slug must contain lowercase letters, numbers, and single hyphens.")
        return value


class ShowcaseModerationInput(StrictModel):
    decision: Literal["approved", "rejected"]
    reason: str = Field(default="", max_length=500)


class ExportCompletionInput(StrictModel):
    leaseToken: str = Field(min_length=36, max_length=36)
    status: Literal["ready", "failed"]
    storagePath: str | None = Field(default=None, min_length=1, max_length=256)
    expiresAt: str | None = Field(default=None, max_length=64)
    errorCode: str | None = Field(default=None, max_length=64)

    @model_validator(mode="after")
    def complete_export_has_required_details(self):
        if self.status == "ready" and not self.storagePath:
            raise ValueError("Ready exports require a storage path.")
        if self.status == "failed" and not self.errorCode:
            raise ValueError("Failed exports require an error code.")
        return self


class ExportInput(StrictModel):
    format: Literal["csv", "json"]


class BillingCheckoutInput(StrictModel):
    planCode: Literal["pro", "ultra"]


class DispatchInput(StrictModel):
    runId: str = Field(min_length=36, max_length=36)
    attempt: int = Field(ge=1, le=20)
    targetRelease: str = Field(min_length=1, max_length=128)


class PaddleEvent(StrictModel):
    event_id: str = Field(min_length=1, max_length=128)
    event_type: str = Field(min_length=1, max_length=128)
    occurred_at: str = Field(min_length=1, max_length=64)
    data: dict[str, Any]
