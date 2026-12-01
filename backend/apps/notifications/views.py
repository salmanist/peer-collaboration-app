from django.db.models import Q
from django.utils import timezone
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.audit import audit
from accounts.models import User as AccountsUser

from .models import CampusNotification, UserNotificationState
from .realtime import push_state
from .serializers import CampusNotificationSerializer, CreateCampusNotificationSerializer


def is_admin_user(user):
    return bool(user and user.is_authenticated and getattr(user, "is_admin", False))


def visible_notifications(user):
    """Active notifications this user may see: broadcasts plus the ones addressed to them."""
    if not isinstance(user, AccountsUser):
        return CampusNotification.objects.filter(target_user__isnull=True, is_active=True)
    qs = CampusNotification.objects.filter(Q(target_user__isnull=True) | Q(target_user=user), is_active=True)
    if not is_admin_user(user):
        qs = qs.exclude(category="admin").exclude(action_url__startswith="/(app)/admin")
    return qs


def apply_state(user, ids, **fields):
    """Bulk upsert of per-user state rows (one query to find them, one to create, one to update)."""
    if not isinstance(user, AccountsUser):
        return
    ids = list(ids)
    existing = set(UserNotificationState.objects.filter(user=user, notification_id__in=ids).values_list("notification_id", flat=True))
    UserNotificationState.objects.bulk_create(
        [UserNotificationState(user=user, notification_id=i) for i in ids if i not in existing], ignore_conflicts=True
    )
    UserNotificationState.objects.filter(user=user, notification_id__in=ids).update(**fields)


class StudentNotificationListView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        try:
            from django.core.cache import cache
            if cache.add("tutoring_reminders_tick", "1", timeout=60):
                from apps.peer_tutoring.lifecycle import send_session_reminders
                send_session_reminders()
            from accounts.alumni_notices import sweep_new_alumni
            sweep_new_alumni()
        except Exception:
            pass
        is_real_user = isinstance(request.user, AccountsUser)
        user_states = (
            {
                s.notification_id: s
                for s in UserNotificationState.objects.filter(
                    user=request.user, notification__is_active=True
                )
            }
            if is_real_user
            else {}
        )

        notifications = (
            CampusNotification.objects.select_related("created_by").filter(
                Q(target_user__isnull=True) | Q(target_user=request.user),
                is_active=True,
            )
            if is_real_user
            else CampusNotification.objects.select_related("created_by").filter(
                target_user__isnull=True,
                is_active=True,
            )
        )
        cleared_ids = [nid for nid, st in user_states.items() if st.is_cleared]
        if cleared_ids:
            notifications = notifications.exclude(id__in=cleared_ids)  # cleared = hidden for this user only
        if not is_admin_user(request.user):
            # Admin-only alerts (review requests, lockouts...) must never reach a student's list.
            notifications = notifications.exclude(category="admin").exclude(action_url__startswith="/(app)/admin")
        serializer = CampusNotificationSerializer(
            notifications, many=True, context={"request": request, "user_states": user_states}
        )

        unseen_count = 0
        has_unseen_popup = False
        latest_popup_notification = None

        for item in notifications:
            state = user_states.get(item.id)
            is_read = state.is_read if state else False
            is_popup_dismissed = state.is_popup_dismissed if state else False

            if not is_read:
                unseen_count += 1

            if not is_popup_dismissed and not has_unseen_popup:
                has_unseen_popup = True
                latest_popup_notification = CampusNotificationSerializer(
                    item, context={"request": request, "user_states": user_states}
                ).data

        return Response(
            {
                "notifications": serializer.data,
                "unseen_count": unseen_count,
                "has_unseen_popup": has_unseen_popup,
                "latest_popup_notification": latest_popup_notification,
            },
            status=status.HTTP_200_OK,
        )


def _get_visible_or_404(request, notification_id):
    notification = visible_notifications(request.user).filter(id=notification_id).first()
    if notification is None:
        return None, Response({"detail": "Notification not found"}, status=status.HTTP_404_NOT_FOUND)
    return notification, None


class DismissPopupView(APIView):
    """Hides the toast only. The notification stays in the bell panel."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, notification_id):
        notification, error = _get_visible_or_404(request, notification_id)
        if error:
            return error
        apply_state(request.user, [notification.id], is_popup_dismissed=True, dismissed_at=timezone.now())
        return Response({"status": "popup_dismissed", "notification_id": notification.id})


class MarkReadView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, notification_id):
        notification, error = _get_visible_or_404(request, notification_id)
        if error:
            return error
        apply_state(request.user, [notification.id], is_read=True, is_popup_dismissed=True, read_at=timezone.now())
        push_state(request.user.id, "read", [notification.id])
        return Response({"status": "marked_read", "notification_id": notification.id})


class MarkAllReadView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        ids = visible_notifications(request.user).values_list("id", flat=True)
        apply_state(request.user, ids, is_read=True, is_popup_dismissed=True, read_at=timezone.now())
        push_state(request.user.id, "all_read")
        return Response({"status": "all_marked_read"})


class ClearNotificationView(APIView):
    """Removes one notification from this user's panel (read + cleared). The record stays in the database."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, notification_id):
        notification, error = _get_visible_or_404(request, notification_id)
        if error:
            return error
        if notification.requires_ack:
            state = UserNotificationState.objects.filter(user=request.user, notification=notification).first()
            if state is None or state.acknowledged_at is None:
                return Response(
                    {"detail": "This notice must be acknowledged before it can be removed."},
                    status=status.HTTP_409_CONFLICT,
                )
        now = timezone.now()
        apply_state(request.user, [notification.id], is_read=True, is_popup_dismissed=True, is_cleared=True, read_at=now, cleared_at=now)
        push_state(request.user.id, "cleared", [notification.id])
        return Response({"status": "cleared", "notification_id": notification.id})


class AcknowledgeNotificationView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, notification_id):
        notification, error = _get_visible_or_404(request, notification_id)
        if error:
            return error
        now = timezone.now()
        apply_state(
            request.user, [notification.id], is_read=True, is_popup_dismissed=True, is_cleared=True,
            read_at=now, cleared_at=now, acknowledged_at=now,
        )
        push_state(request.user.id, "cleared", [notification.id])
        return Response({"status": "acknowledged", "notification_id": notification.id})


class ClearAllNotificationsView(APIView):
    """Clears everything except notices that still need acknowledgement."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        qs = visible_notifications(request.user).filter(requires_ack=False)
        if not is_admin_user(request.user):
            qs = qs.exclude(category="admin")
        ids = list(qs.values_list("id", flat=True))
        now = timezone.now()
        apply_state(request.user, ids, is_read=True, is_popup_dismissed=True, is_cleared=True, read_at=now, cleared_at=now)
        push_state(request.user.id, "all_cleared", ids)
        return Response({"status": "all_cleared", "count": len(ids)})


class AdminNotificationListCreateView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        if not is_admin_user(request.user):
            return Response(
                {"detail": "Admin access required"}, status=status.HTTP_403_FORBIDDEN
            )

        # Broadcast history only: rows with a target_user are private per-student alerts
        # (rides, printing, marketplace...) and don't belong in the Admin Center.
        notifications = CampusNotification.objects.select_related("created_by").filter(target_user__isnull=True).exclude(category="admin")
        user_states = (
            {s.notification_id: s for s in UserNotificationState.objects.filter(user=request.user)}
            if isinstance(request.user, AccountsUser)
            else {}
        )
        serializer = CampusNotificationSerializer(
            notifications, many=True, context={"request": request, "user_states": user_states}
        )
        return Response(serializer.data, status=status.HTTP_200_OK)

    def post(self, request):
        if not is_admin_user(request.user):
            return Response(
                {"detail": "Admin access required"}, status=status.HTTP_403_FORBIDDEN
            )

        serializer = CreateCampusNotificationSerializer(data=request.data)
        if serializer.is_valid():
            notification = serializer.save(created_by=request.user if isinstance(request.user, AccountsUser) else None)
            audit(request, "broadcast_created", target=notification)
            out_serializer = CampusNotificationSerializer(
                notification, context={"request": request}
            )
            return Response(out_serializer.data, status=status.HTTP_201_CREATED)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


class CampusHighlightsListView(APIView):
    """Returns active admin broadcasts marked as Campus Highlights for the Home carousel."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        highlights = (
            CampusNotification.objects.select_related("created_by")
            .filter(target_user__isnull=True, is_active=True, is_highlight=True)
            .exclude(category="admin")
            .order_by("-created_at")[:15]
        )
        serializer = CampusNotificationSerializer(highlights, many=True, context={"request": request, "user_states": {}})
        return Response(serializer.data, status=status.HTTP_200_OK)


class AdminNotificationDetailView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def patch(self, request, notification_id):
        if not is_admin_user(request.user):
            return Response({"detail": "Admin access required"}, status=status.HTTP_403_FORBIDDEN)
        notification = CampusNotification.objects.filter(id=notification_id, target_user__isnull=True).first()
        if not notification:
            return Response({"detail": "Notification not found"}, status=status.HTTP_404_NOT_FOUND)
        if "is_highlight" in request.data:
            raw = request.data.get("is_highlight")
            notification.is_highlight = raw in (True, "true", "True", "1", 1)
            notification.save(update_fields=["is_highlight"])
            audit(request, "broadcast_highlight_toggled", target=notification, detail={"is_highlight": notification.is_highlight})
        return Response(CampusNotificationSerializer(notification, context={"request": request}).data, status=status.HTTP_200_OK)
    permission_classes = [permissions.IsAuthenticated]

    def delete(self, request, notification_id):
        if not is_admin_user(request.user):
            return Response(
                {"detail": "Admin access required"}, status=status.HTTP_403_FORBIDDEN
            )

        try:
            notification = CampusNotification.objects.get(id=notification_id)
        except CampusNotification.DoesNotExist:
            return Response(
                {"detail": "Notification not found"},
                status=status.HTTP_404_NOT_FOUND,
            )

        notification.is_active = False
        notification.save()
        audit(request, "broadcast_removed", target=notification)
        return Response({"status": "deactivated", "id": notification_id})
