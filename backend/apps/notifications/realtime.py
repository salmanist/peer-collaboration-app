"""Pushes notification events to connected sockets. Failures are swallowed: the HTTP poll is the fallback."""
import json
import logging

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.core.serializers.json import DjangoJSONEncoder

logger = logging.getLogger(__name__)

BROADCAST_GROUP = "notif_broadcast"
ADMIN_GROUP = "notif_admin"


def user_group(user_id):
    return f"notif_user_{user_id}"


def _send(group, message):
    try:
        layer = get_channel_layer()
        if layer is not None:
            async_to_sync(layer.group_send)(group, message)
    except Exception:  # pragma: no cover - never let a socket problem break the request
        logger.exception("notification socket push failed")


def push_new(notification):
    """The same record the bell panel lists, serialized once, for the toast and the panel."""
    from .serializers import CampusNotificationSerializer

    data = CampusNotificationSerializer(notification, context={"user_states": {}}).data
    payload = json.loads(json.dumps(data, cls=DjangoJSONEncoder))
    is_admin_only = (
        notification.category == "admin"
        or (notification.action_url or "").startswith("/(app)/admin")
    )
    if is_admin_only:
        group = ADMIN_GROUP
    elif notification.target_user_id is None:
        group = BROADCAST_GROUP
    else:
        group = user_group(notification.target_user_id)
    _send(group, {"type": "notification.new", "notification": payload})


def push_state(user_id, action, ids=None):
    """Keeps a second device in sync: action is read | cleared | acknowledged | all_cleared | all_read."""
    _send(user_group(user_id), {"type": "notification.state", "action": action, "ids": [str(i) for i in (ids or [])]})
