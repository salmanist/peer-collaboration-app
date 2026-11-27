from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView

from .audit import audit
from .auth import RoleTokenObtainPairSerializer, RoleTokenRefreshSerializer
from .models import User


class LoginView(TokenObtainPairView):
    serializer_class = RoleTokenObtainPairSerializer
    permission_classes = [permissions.AllowAny]
    authentication_classes = []


class SafeRefreshView(TokenRefreshView):
    serializer_class = RoleTokenRefreshSerializer
    authentication_classes = []


class LogoutView(APIView):
    """Blacklists the refresh token so the session cannot be revived."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def post(self, request):
        try:
            token = RefreshToken(request.data.get("refresh", ""))
            user = User.objects.filter(pk=token.get("user_id")).first()
            token.blacklist()
            if user is not None and user.is_admin:
                audit(request, "admin_logout", actor=user)
        except TokenError:
            pass
        return Response(status=status.HTTP_204_NO_CONTENT)
