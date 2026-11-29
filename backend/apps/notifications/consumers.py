from channels.generic.websocket import AsyncJsonWebsocketConsumer

from .realtime import ADMIN_GROUP, BROADCAST_GROUP, user_group


class NotificationConsumer(AsyncJsonWebsocketConsumer):
    """One socket per signed-in app: receives new notifications and state changes (read/cleared) live."""

    async def connect(self):
        user = self.scope["user"]
        if not user.is_authenticated:
            await self.close(code=4401)
            return
        if getattr(user, "is_admin", False):
            self.groups_joined = [f"notif_admin_{user.id}", ADMIN_GROUP, BROADCAST_GROUP]
        else:
            self.groups_joined = [user_group(user.id), BROADCAST_GROUP]
        for group in self.groups_joined:
            await self.channel_layer.group_add(group, self.channel_name)
        await self.accept()

    async def disconnect(self, close_code):
        for group in getattr(self, "groups_joined", []):
            await self.channel_layer.group_discard(group, self.channel_name)

    async def receive_json(self, content, **kwargs):
        if content.get("type") == "ping":
            await self.send_json({"type": "pong"})

    async def notification_new(self, event):
        await self.send_json({"type": "notification", "notification": event["notification"]})

    async def notification_state(self, event):
        await self.send_json({"type": "state", "action": event["action"], "ids": event["ids"]})
