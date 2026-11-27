from django.core.cache import cache
from django.test import TransactionTestCase, override_settings
from rest_framework.test import APIClient, APITestCase

from accounts.models import User

from .models import CampusNotification, UserNotificationState, create_user_notification

PW = "Zx9!kLm2#QwErT"
FAST = override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])


def make_user(email, **extra):
    return User.objects.create_user(email, PW, is_active=True, is_email_verified=True, **extra)


def login(email):
    c = APIClient()
    res = c.post("/api/auth/login/", {"email": email, "password": PW}, format="json")
    assert res.status_code == 200, res.data
    c.credentials(HTTP_AUTHORIZATION="Bearer " + res.data["access"])
    return c, res.data["access"]


@FAST
class LifecycleTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.a = make_user("sp-23-bscs-001@lgu.edu.pk")
        self.b = make_user("sp-23-bscs-002@lgu.edu.pk")
        self.ca, _ = login(self.a.email)
        self.cb, _ = login(self.b.email)

    def ids(self, client):
        return [n["id"] for n in client.get("/api/notifications/").data["notifications"]]

    def test_clear_hides_for_that_user_only_and_keeps_the_row(self):
        broadcast = CampusNotification.objects.create(title="All", message="m")  # target_user NULL
        mine = create_user_notification(self.a, "Mine", "m")
        self.assertEqual(self.ca.post(f"/api/notifications/{mine.id}/clear/").status_code, 200)
        self.assertEqual(self.ca.post(f"/api/notifications/{broadcast.id}/clear/").status_code, 200)
        self.assertNotIn(str(mine.id), self.ids(self.ca))
        self.assertNotIn(str(broadcast.id), self.ids(self.ca))
        self.assertIn(str(broadcast.id), self.ids(self.cb))  # still there for the other student
        self.assertTrue(CampusNotification.objects.filter(pk=mine.pk).exists())  # never deleted
        state = UserNotificationState.objects.get(user=self.a, notification=mine)
        self.assertTrue(state.is_read and state.is_cleared)

    def test_unread_count_drops_when_cleared(self):
        n1, n2 = create_user_notification(self.a, "1", "m"), create_user_notification(self.a, "2", "m")
        self.assertEqual(self.ca.get("/api/notifications/").data["unseen_count"], 2)
        self.ca.post(f"/api/notifications/{n1.id}/clear/")
        self.assertEqual(self.ca.get("/api/notifications/").data["unseen_count"], 1)

    def test_toast_dismissal_never_removes_the_bell_item(self):
        n = create_user_notification(self.a, "T", "m")
        self.assertEqual(self.ca.post(f"/api/notifications/{n.id}/dismiss-popup/").status_code, 200)
        data = self.ca.get("/api/notifications/").data
        item = next(x for x in data["notifications"] if x["id"] == str(n.id))
        self.assertTrue(item["is_popup_dismissed"])
        self.assertFalse(item["is_read"])

    def test_critical_notice_needs_acknowledgement(self):
        n = create_user_notification(self.a, "Security", "m", requires_ack=True)
        ok = create_user_notification(self.a, "Normal", "m")
        self.assertEqual(self.ca.post(f"/api/notifications/{n.id}/clear/").status_code, 409)
        res = self.ca.post("/api/notifications/clear-all/")
        self.assertEqual(res.status_code, 200)
        ids = self.ids(self.ca)
        self.assertIn(str(n.id), ids)
        self.assertNotIn(str(ok.id), ids)
        self.assertEqual(self.ca.post(f"/api/notifications/{n.id}/acknowledge/").status_code, 200)
        self.assertNotIn(str(n.id), self.ids(self.ca))
        self.assertTrue(CampusNotification.objects.filter(pk=n.pk).exists())

    def test_cannot_touch_someone_elses_notification(self):
        theirs = create_user_notification(self.b, "Private", "m")
        for action in ("clear", "mark-read", "acknowledge", "dismiss-popup"):
            self.assertEqual(self.ca.post(f"/api/notifications/{theirs.id}/{action}/").status_code, 404, action)
        self.assertFalse(UserNotificationState.objects.filter(user=self.a, notification=theirs).exists())

    def test_clear_all_empties_panel(self):
        for i in range(4):
            create_user_notification(self.a, f"n{i}", "m")
        res = self.ca.post("/api/notifications/clear-all/")
        self.assertEqual(res.data["count"], 4)
        data = self.ca.get("/api/notifications/").data
        self.assertEqual(data["notifications"], [])
        self.assertEqual(data["unseen_count"], 0)

    def test_unauthenticated_gets_401(self):
        self.assertEqual(APIClient().post("/api/notifications/clear-all/").status_code, 401)


@FAST
class SocketTests(TransactionTestCase):
    """Real-time delivery: the same record that the bell lists is pushed to the open socket."""

    def _fixture_teardown(self):
        # TransactionTestCase would TRUNCATE every table, which Postgres refuses with FK-linked tables; clean up directly.
        User.objects.all().delete()

    def setUp(self):
        cache.clear()
        self.user = make_user("sp-23-bscs-010@lgu.edu.pk")
        self.other = make_user("sp-23-bscs-011@lgu.edu.pk")

    async def _connect(self, token):
        from channels.testing import WebsocketCommunicator

        from config.asgi import application

        comm = WebsocketCommunicator(application, f"/ws/notifications/?token={token}")
        connected, _ = await comm.connect()
        return comm, connected

    def test_socket_delivers_new_notification_and_rejects_bad_tokens(self):
        from asgiref.sync import async_to_sync
        from channels.db import database_sync_to_async

        _, token = login(self.user.email)

        async def scenario():
            bad, ok_bad = await self._connect("garbage")
            assert not ok_bad
            comm, ok = await self._connect(token)
            assert ok
            n = await database_sync_to_async(create_user_notification)(self.user, "Live", "hello")
            msg = await comm.receive_json_from(timeout=5)
            assert msg["type"] == "notification" and msg["notification"]["id"] == str(n.id), msg
            assert msg["notification"]["is_read"] is False
            # a notification for someone else is never delivered to this socket
            await database_sync_to_async(create_user_notification)(self.other, "Other", "x")
            assert await comm.receive_nothing(timeout=0.5)
            await comm.disconnect()

        async_to_sync(scenario)()

    def test_revoked_token_cannot_connect(self):
        from asgiref.sync import async_to_sync

        _, token = login(self.user.email)
        self.user.session_version += 1  # e.g. password changed
        self.user.save()
        _, ok = async_to_sync(self._connect)(token)
        self.assertFalse(ok)
