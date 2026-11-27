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
from .models import User

# The admin account may only reach these API areas; everything else is student functionality.
ADMIN_ALLOWED_PREFIXES = ("/api/admin/", "/api/auth/", "/api/notifications/")
GENERIC_LOGIN_ERROR = "Invalid email or password."
WINDOW = settings.LOGIN_LOCKOUT_MINUTES * 60


class RoleAwareJWTAuthentication(JWTAuthentication):
    def get_user(self, validated_token):
        user = super().get_user(validated_token)
        if int(validated_token.get("sv", 0)) != user.session_version:
            raise AuthenticationFailed("Session expired. Please sign in again.", code="session_revoked")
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
    if user.is_admin:
        token.set_exp(lifetime=settings.ADMIN_REFRESH_TOKEN_LIFETIME)
    return token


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
        user = User.objects.filter(email__iexact=email).first()

        locked = user is not None and user.locked_until and user.locked_until > timezone.now()
        if locked or cache.get(email_key, 0) >= settings.LOGIN_MAX_FAILURES or cache.get(ip_key, 0) >= settings.LOGIN_MAX_PER_IP:
            if user is not None and user.is_admin:
                audit(request, "admin_login_blocked", actor=user)
            raise Throttled429()

        # Disabled by reports: say so, but only to whoever knows the password (no email enumeration).
        if user is not None and user.disabled_reason and not user.is_active and user.check_password(attrs.get("password", "")):
            raise AuthenticationFailed(
                "Your account has been disabled after confirmed reports. Please contact an administrator.", code="account_disabled"
            )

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
        user = User.objects.filter(pk=old.get("user_id")).first()
        if user is None or not user.is_active or int(old.get("sv", 0)) != user.session_version:
            raise InvalidToken("Session expired")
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


