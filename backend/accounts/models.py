import random
import time
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.contrib.auth.models import PermissionsMixin
from django.db import models
from django.utils import timezone


class PersonalProfile(models.Model):
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="personal_profile")
    bio = models.CharField(max_length=300, blank=True, default="")
    skills = models.JSONField(default=list, blank=True)
    gender = models.CharField(max_length=10, blank=True, default="")


class UserManager(BaseUserManager):
    def create_user(self, email, password=None, **extra_fields):
        if not email:
            raise ValueError("Users need an email address")
        email = self.normalize_email(email)
        user = self.model(email=email, **extra_fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_superuser(self, email, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        extra_fields.setdefault("is_active", True)
        extra_fields.setdefault("is_email_verified", True)
        extra_fields.setdefault("role", User.Role.ADMIN)
        return self.create_user(email, password, **extra_fields)


_ROSTER_CACHE = {}  # email -> (timestamp, roster_entry)
_ROSTER_CACHE_TTL = 300  # 5 minutes cache to prevent repetitive roundtrips

def prime_roster_cache(users_or_emails):
    """Pre-fetch and cache StudentRoster records for multiple users or emails in a single query."""
    if not users_or_emails:
        return
    emails = []
    for item in users_or_emails:
        if isinstance(item, str):
            emails.append(item.strip().lower())
        elif hasattr(item, "email") and item.email:
            emails.append(item.email.strip().lower())
    now = time.time()
    missing = [
        e for e in set(emails)
        if e and (e not in _ROSTER_CACHE or (now - _ROSTER_CACHE[e][0]) >= _ROSTER_CACHE_TTL)
    ]
    if not missing:
        return
    entries = StudentRoster.objects.filter(email__in=missing).select_related("dept")
    found = set()
    for entry in entries:
        clean = entry.email.strip().lower()
        _ROSTER_CACHE[clean] = (now, entry)
        found.add(clean)
    for e in missing:
        if e not in found:
            _ROSTER_CACHE[e] = (now, None)

def get_cached_roster_entry(email):
    if not email:
        return None
    email_clean = email.strip().lower()
    now = time.time()
    if email_clean in _ROSTER_CACHE:
        cached_time, entry = _ROSTER_CACHE[email_clean]
        if now - cached_time < _ROSTER_CACHE_TTL:
            return entry
    entry = (
        StudentRoster.objects.filter(email__iexact=email_clean)
        .select_related("dept")
        .first()
    )
    _ROSTER_CACHE[email_clean] = (now, entry)
    return entry


class User(AbstractBaseUser, PermissionsMixin):
    class Role(models.TextChoices):
        STUDENT = "student", "Student"
        ADMIN = "admin", "Admin"

    email = models.EmailField(unique=True)
    role = models.CharField(max_length=10, choices=Role.choices, default=Role.STUDENT)

    is_email_verified = models.BooleanField(default=False)
    # Stays False until the OTP is verified, so unverified accounts can't log in.
    is_active = models.BooleanField(default=False)
    is_staff = models.BooleanField(default=False)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    objects = UserManager()

    # Bumped on password change/reset so every token issued earlier stops working.
    session_version = models.PositiveIntegerField(default=0)
    failed_logins = models.PositiveSmallIntegerField(default=0)
    locked_until = models.DateTimeField(null=True, blank=True)
    # Set when reports got the account disabled; login then says so instead of 'invalid credentials'.
    # Set when reports got the account disabled; login then says so instead of 'invalid credentials'.
    disabled_reason = models.CharField(max_length=255, blank=True, default="")
    # Optional admin-granted semester extension (e.g. "FA27") for students covering an extra/failed subject.
    active_until_session = models.CharField(max_length=16, blank=True, default="")
    # Expiry session the student was last told about ("access has ended"), so the notice is sent once.
    alumni_notified_for = models.CharField(max_length=16, blank=True, default="")

    @property
    def is_admin(self) -> bool:
        """Admin is a DB role only: never derived from an email, request body or token claim."""
        return self.is_active and self.role == self.Role.ADMIN

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = []

    @property
    def roster_entry(self):
        """Fetch student details from StudentRoster matching email (process-cached)."""
        return get_cached_roster_entry(self.email)

    @property
    def full_name(self) -> str:
        roster = self.roster_entry
        if roster and roster.full_name and roster.full_name.strip():
            return roster.full_name.strip()
        username = self.email.split("@")[0]
        return username.replace(".", " ").replace("_", " ").title()

    @property
    def department(self) -> str:
        roster = self.roster_entry
        return roster.dept_name if roster else ""

    @property
    def dept_name(self) -> str:
        return self.department

    @property
    def dept_id(self):
        roster = self.roster_entry
        return roster.dept_id if roster else None

    @property
    def enrollment_year(self) -> str:
        roster = self.roster_entry
        return str(roster.enrollment_year) if roster and roster.enrollment_year else ""

    @property
    def gender(self) -> str:
        profile = getattr(self, "personal_profile", None)
        if profile and getattr(profile, "gender", None) and profile.gender.strip() and profile.gender.strip().lower() in ("male", "female"):
            return profile.gender.strip().lower()
        roster = self.roster_entry
        return (roster.gender or "other").strip().lower() if roster else "other"

    @property
    def phone_number(self) -> str:
        roster = self.roster_entry
        return roster.phone_number if roster else ""

    @property
    def display_name(self) -> str:
        return self.full_name

    @property
    def roll_number(self) -> str:
        roster = self.roster_entry
        if roster and roster.roll_no and roster.roll_no.strip():
            return roster.roll_no.strip()
        return self.email.split("@")[0].upper()

    @property
    def roll_no(self) -> str:
        return self.roll_number

    def __str__(self):
        return self.display_name or self.email


def default_otp_expiry():
    return timezone.now() + timedelta(minutes=settings.EMAIL_OTP_LIFETIME_MINUTES)


def generate_otp():
    return f"{random.randint(0, 999999):06d}"


class EmailVerification(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="verifications")
    code = models.CharField(max_length=6, default=generate_otp)
    expires_at = models.DateTimeField(default=default_otp_expiry)
    created_at = models.DateTimeField(auto_now_add=True)

    def is_expired(self):
        return timezone.now() > self.expires_at


class StudentRoster(models.Model):
    """Whitelist of officially enrolled LGU emails, imported from the
    university's own records via `manage.py import_roster`. Registration
    checks against this instead of trusting the email domain alone."""

    email = models.EmailField(unique=True)
    roll_no = models.CharField(max_length=50, blank=True, default="")
    full_name = models.CharField(max_length=150, blank=True, default="")
    dept = models.ForeignKey(
        "common.Department",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        db_column="dept_id",
        related_name="roster_students",
    )
    enrollment_year = models.CharField(max_length=50, blank=True, default="")
    gender = models.CharField(max_length=6, default="other")
    phone_number = models.CharField(max_length=20, blank=True, default="")
    imported_at = models.DateTimeField(auto_now_add=True)

    @property
    def dept_name(self) -> str:
        if self.dept:
            return self.dept.name
        elif self.dept_id:
            from common.models import Department
            d = Department.objects.filter(id=self.dept_id).first()
            return d.name if d else ""
        return ""

    def __str__(self):
        dept_text = self.dept_name or (f"Dept #{self.dept_id}" if self.dept_id else "No Dept")
        return f"{self.full_name or self.email} - {self.roll_no or 'No Roll No'} ({dept_text})"


class AuditLog(models.Model):
    """Append-only record of authentication and privileged actions. Never store secrets in `metadata`."""

    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    actor_email = models.CharField(max_length=254, blank=True, default="")
    action = models.CharField(max_length=60, db_index=True)
    target_type = models.CharField(max_length=60, blank=True, default="")
    target_id = models.CharField(max_length=60, blank=True, default="")
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=300, blank=True, default="")
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at", "-pk"]

    def save(self, *args, **kwargs):
        if self.pk:
            raise PermissionError("Audit log entries cannot be modified.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise PermissionError("Audit log entries cannot be deleted.")


class AdminAccount(models.Model):
    """Completely independent Neon table for platform administrator accounts (not linked to accounts_user)."""

    email = models.EmailField(unique=True)
    full_name = models.CharField(max_length=150, blank=True, default="")
    password = models.CharField(max_length=255, blank=True, default="")
    is_active = models.BooleanField(default=True)
    session_version = models.PositiveIntegerField(default=0)
    failed_logins = models.PositiveSmallIntegerField(default=0)
    locked_until = models.DateTimeField(null=True, blank=True)
    password_updated_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "admin_accounts"
        ordering = ["email"]

    # Django/DRF auth interface compatibility
    is_authenticated = True
    is_anonymous = False
    is_staff = True
    is_email_verified = True
    role = "admin"
    department = ""
    dept_name = ""
    dept_id = None
    enrollment_year = ""
    roll_number = ""
    roll_no = ""
    phone_number = ""
    gender = "other"

    @property
    def is_admin(self) -> bool:
        return bool(self.is_active)

    @property
    def display_name(self) -> str:
        return (self.full_name or "").strip() or self.email.split("@")[0].replace(".", " ").replace("_", " ").title()

    def set_password(self, raw_password: str) -> None:
        from django.contrib.auth.hashers import make_password
        self.password = make_password(raw_password)

    def check_password(self, raw_password: str) -> bool:
        from django.contrib.auth.hashers import check_password
        if not self.password:
            return False
        raw = self.password.strip()
        if not raw.startswith(("argon2$", "pbkdf2_sha256$", "bcrypt_sha256$", "scrypt$")):
            # Allow direct plain-text password edits in Neon; auto-hash on match.
            if raw == raw_password:
                self.set_password(raw_password)
                self.password_updated_at = timezone.now()
                self.save(update_fields=["password", "password_updated_at", "updated_at"])
                return True
            return False
        return check_password(raw_password, raw)

    def __str__(self):
        return f"AdminAccount({self.email})"
