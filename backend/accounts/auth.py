"""Authentication & role enforcement.

* Roles come only from the database (`User.role`); token claims are never trusted for permissions.
* `RoleAwareJWTAuthentication` is the single API guard: it revokes tokens after a password change
  (`session_version`) and keeps the admin account out of every student endpoint.
* Login lockout is temporary (never permanent) and answers identically for every kind of email.
"""
from datetime import timedelta

from django.conf import settings
from django.core.cache import cache
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import AuthenticationFailed, PermissionDenied
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer, TokenRefreshSerializer
from rest_framework_simplejwt.tokens import AccessToken, RefreshToken
from rest_framework_simplejwt.authentication import JWTAuthentication

from .audit import audit, client_ip
from .alumni import ALUMNI_LOGIN_ERROR, get_student_graduation_info
from .alumni_notices import notify_if_newly_expired
from .models import AdminAccount, User

# The admin account may only reach these API areas; everything else is student functionality.
ADMIN_ALLOWED_PREFIXES = ("/api/admin/", "/api/auth/", "/api/notifications/")
GENERIC_LOGIN_ERROR = "Invalid email or password."
WINDOW = settings.LOGIN_LOCKOUT_MINUTES * 60


class RoleAwareJWTAuthentication(JWTAuthentication):
    def get_user(self, validated_token):
        if validated_token.get("role") == "admin" and validated_token.get("admin_id") is not None:
            admin_acc = AdminAccount.objects.filter(pk=validated_token["admin_id"], is_active=True).first()
            if admin_acc is None or int(validated_token.get("sv", 0)) != admin_acc.session_version:
                raise AuthenticationFailed("Session expired. Please sign in again.", code="session_revoked")
            return admin_acc
        user = super().get_user(validated_token)
        if int(validated_token.get("sv", 0)) != user.session_version:
            raise AuthenticationFailed("Session expired. Please sign in again.", code="session_revoked")
        if user.role == User.Role.STUDENT and get_student_graduation_info(user)["is_alumni"]:
            notify_if_newly_expired(user)
            raise AuthenticationFailed(ALUMNI_LOGIN_ERROR, code="alumni_expired")
        return user

    def authenticate(self, request):
        result = super().authenticate(request)
        if result is None:
            return None
        user = result[0]
        if user.is_admin and not request.path.startswith(ADMIN_ALLOWED_PREFIXES):
            raise PermissionDenied("The administrator account cannot use student features.")
        return result


def _stamp(token, user):
    """Claims are informational for the client; the server always re-reads the role from the DB."""
    token["role"] = user.role
    token["sv"] = user.session_version
    if isinstance(user, AdminAccount):
        token["admin_id"] = user.id
        token.set_exp(lifetime=settings.ADMIN_REFRESH_TOKEN_LIFETIME)
    elif user.is_admin:
        token.set_exp(lifetime=settings.ADMIN_REFRESH_TOKEN_LIFETIME)
    return token


def issue_admin_tokens(admin_acc: AdminAccount):
    """Issue a signed JWT refresh + access token pair for a standalone AdminAccount."""
    refresh = RefreshToken()
    refresh["admin_id"] = admin_acc.id
    refresh["role"] = "admin"
    refresh["sv"] = admin_acc.session_version
    refresh.set_exp(lifetime=settings.ADMIN_REFRESH_TOKEN_LIFETIME)
    access = refresh.access_token
    access["admin_id"] = admin_acc.id
    access["role"] = "admin"
    access["sv"] = admin_acc.session_version
    access.set_exp(lifetime=settings.ADMIN_ACCESS_TOKEN_LIFETIME)
    return refresh, access


def _notify_admin_lockout(user, request):
    from apps.notifications.models import create_user_notification

    try:
        create_user_notification(
            recipient=user,
            title="Admin account temporarily locked",
            message=f"Too many failed sign-in attempts from {client_ip(request) or 'an unknown address'}. "
            f"Sign-in is paused for {settings.LOGIN_LOCKOUT_MINUTES} minutes.",
            priority="urgent",
            category="admin",
            requires_ack=True,
        )
    except Exception:
        pass


class RoleTokenObtainPairSerializer(TokenObtainPairSerializer):
    @classmethod
    def get_token(cls, user):
        return _stamp(super().get_token(user), user)

    def validate(self, attrs):
        request = self.context["request"]
        email = str(attrs.get("email", "")).strip().lower()
        attrs["email"] = email
        ip = client_ip(request) or "?"
        ip_key, email_key = f"login-ip:{ip}", f"login-email:{email}"
        # 1. Check standalone AdminAccount table first.
        admin_acc = AdminAccount.objects.filter(email__iexact=email).first()
        if admin_acc is not None:
            admin_locked = admin_acc.locked_until and admin_acc.locked_until > timezone.now()
            if admin_locked or cache.get(email_key, 0) >= settings.LOGIN_MAX_FAILURES or cache.get(ip_key, 0) >= settings.LOGIN_MAX_PER_IP:
                audit(request, "admin_login_blocked", actor=admin_acc)
                raise Throttled429()
            if not admin_acc.is_active or not admin_acc.check_password(attrs.get("password", "")):
                cache.set(ip_key, cache.get(ip_key, 0) + 1, WINDOW)
                cache.set(email_key, cache.get(email_key, 0) + 1, WINDOW)
                admin_acc.failed_logins += 1
                if admin_acc.failed_logins >= settings.LOGIN_MAX_FAILURES:
                    admin_acc.failed_logins = 0
                    admin_acc.locked_until = timezone.now() + timedelta(minutes=settings.LOGIN_LOCKOUT_MINUTES)
                    audit(request, "admin_login_locked", actor=admin_acc)
                admin_acc.save(update_fields=["failed_logins", "locked_until", "updated_at"])
                audit(request, "admin_login_failed", actor=admin_acc)
                raise AuthenticationFailed(GENERIC_LOGIN_ERROR)
            cache.delete(email_key)
            if admin_acc.failed_logins or admin_acc.locked_until:
                admin_acc.failed_logins, admin_acc.locked_until = 0, None
                admin_acc.save(update_fields=["failed_logins", "locked_until", "updated_at"])
            self.user = admin_acc
            refresh, access = issue_admin_tokens(admin_acc)
            audit(request, "admin_login_succeeded", actor=admin_acc)
            return {
                "refresh": str(refresh),
                "access": str(access),
                "user": {
                    "id": admin_acc.id,
                    "email": admin_acc.email,
                    "full_name": admin_acc.display_name,
                    "department": "",
                    "enrollment_year": "",
                    "roll_number": "",
                    "role": "admin",
                    "is_active": admin_acc.is_active,
                    "is_email_verified": True,
                    "bio": "",
                    "phone_number": "",
                },
            }

        user = User.objects.filter(email__iexact=email).first()

        locked = user is not None and user.locked_until and user.locked_until > timezone.now()
        if locked or cache.get(email_key, 0) >= settings.LOGIN_MAX_FAILURES or cache.get(ip_key, 0) >= settings.LOGIN_MAX_PER_IP:
            if user is not None and user.is_admin:
                audit(request, "admin_login_blocked", actor=user)
            raise Throttled429()

        # Disabled/deactivated account: say so, but only to whoever knows the password (no email enumeration).
        if user is not None and not user.is_active and user.check_password(attrs.get("password", "")):
            if user.disabled_reason:
                raise AuthenticationFailed(
                    "Your account has been disabled after confirmed reports. Please contact an administrator.", code="account_disabled"
                )
            if user.is_email_verified:
                raise AuthenticationFailed(
                    "Your account has been deactivated by an administrator. Please contact Student Affairs for assistance.", code="account_deactivated"
                )

        # Alumni check: graduated students cannot log in unless an admin extended their active_until_session.
        if (
            user is not None
            and user.role == User.Role.STUDENT
            and user.is_active
            and get_student_graduation_info(user)["is_alumni"]
            and user.check_password(attrs.get("password", ""))
        ):
            notify_if_newly_expired(user)
            raise AuthenticationFailed(ALUMNI_LOGIN_ERROR, code="alumni_expired")

        try:
            data = super().validate(attrs)
            if not self.user.is_email_verified:
                raise AuthenticationFailed(GENERIC_LOGIN_ERROR)
        except AuthenticationFailed:
            cache.set(ip_key, cache.get(ip_key, 0) + 1, WINDOW)
            cache.set(email_key, cache.get(email_key, 0) + 1, WINDOW)
            if user is not None:
                user.failed_logins += 1
                if user.failed_logins >= settings.LOGIN_MAX_FAILURES:
                    user.failed_logins = 0
                    user.locked_until = timezone.now() + timedelta(minutes=settings.LOGIN_LOCKOUT_MINUTES)
                    if user.is_admin:
                        audit(request, "admin_login_locked", actor=user)
                        _notify_admin_lockout(user, request)
                user.save(update_fields=["failed_logins", "locked_until"])
                if user.is_admin:
                    audit(request, "admin_login_failed", actor=user)
            raise AuthenticationFailed(GENERIC_LOGIN_ERROR)

        cache.delete(email_key)
        if self.user.failed_logins or self.user.locked_until:
            self.user.failed_logins, self.user.locked_until = 0, None
            self.user.save(update_fields=["failed_logins", "locked_until"])
        if self.user.is_admin:
            audit(request, "admin_login", actor=self.user)
        from .serializers import UserSerializer

        if self.user.is_admin:
            access = AccessToken(data["access"])
            access.set_exp(lifetime=settings.ADMIN_ACCESS_TOKEN_LIFETIME)
            data["access"] = str(access)
        data["user"] = UserSerializer(self.user).data
        return data


class Throttled429(PermissionDenied):
    status_code = status.HTTP_429_TOO_MANY_REQUESTS
    default_detail = f"Too many attempts. Please wait {settings.LOGIN_LOCKOUT_MINUTES} minutes and try again."
    default_code = "throttled"


class RoleTokenRefreshSerializer(TokenRefreshSerializer):
    def validate(self, attrs):
        try:
            old = RefreshToken(attrs["refresh"])
        except TokenError as exc:
            raise InvalidToken(exc.args[0])
        if old.get("role") == "admin" and old.get("admin_id") is not None:
            admin_acc = AdminAccount.objects.filter(pk=old.get("admin_id"), is_active=True).first()
            if admin_acc is None or int(old.get("sv", 0)) != admin_acc.session_version:
                raise InvalidToken("Session expired")
            new_refresh, access = issue_admin_tokens(admin_acc)
            new_refresh["exp"] = old["exp"]
            return {"refresh": str(new_refresh), "access": str(access)}
        user = User.objects.filter(pk=old.get("user_id")).first()
        if user is None or not user.is_active or int(old.get("sv", 0)) != user.session_version:
            raise InvalidToken("Session expired")
        if user.role == User.Role.STUDENT and get_student_graduation_info(user)["is_alumni"]:
            notify_if_newly_expired(user)
            raise InvalidToken(ALUMNI_LOGIN_ERROR, code="alumni_expired")
        data = super().validate(attrs)
        if user.is_admin:
            # Rotation must not extend an admin session beyond its original 8-hour window.
            new_refresh = RefreshToken(data["refresh"])
            new_refresh["exp"] = old["exp"]
            data["refresh"] = str(new_refresh)
            access = AccessToken(data["access"])
            access.set_exp(lifetime=settings.ADMIN_ACCESS_TOKEN_LIFETIME)
            data["access"] = str(access)
        return data


