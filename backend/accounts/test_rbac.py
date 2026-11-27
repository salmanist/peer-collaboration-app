"""Authentication / role-separation checks (run: manage.py test accounts.test_rbac)."""
from django.core.cache import cache
from django.test import override_settings
from rest_framework.test import APIClient, APITestCase

from .models import AuditLog, User

STRONG = "Zx9!kLm2#QwErT"


def login(client, email, password):
    return client.post("/api/auth/login/", {"email": email, "password": password}, format="json")


@override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])
class RbacTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.student = User.objects.create_user("sp-23-bscs-001@lgu.edu.pk", STRONG, is_active=True, is_email_verified=True)
        self.other = User.objects.create_user("sp-23-bscs-002@lgu.edu.pk", STRONG, is_active=True, is_email_verified=True)
        self.admin = User.objects.create_user("admin@lgu.edu.pk", STRONG, is_active=True, is_email_verified=True,
                                              role=User.Role.ADMIN, is_staff=True)

    def authed(self, email):
        c = APIClient()
        res = login(c, email, STRONG)
        self.assertEqual(res.status_code, 200, res.data)
        c.credentials(HTTP_AUTHORIZATION="Bearer " + res.data["access"])
        return c, res.data

    # 1 + 2
    def test_student_and_admin_login(self):
        c, data = self.authed(self.student.email)
        self.assertEqual(c.get("/api/auth/me/").status_code, 200)
        self.assertEqual(data["user"]["role"], "student")
        a, data = self.authed(self.admin.email)
        self.assertEqual(a.get("/api/admin/overview/").status_code, 200)
        self.assertEqual(data["user"]["role"], "admin")

    # 3 + 4 + 6
    def test_student_blocked_from_admin_api_and_anonymous_gets_401(self):
        c, _ = self.authed(self.student.email)
        for path in ["overview", "users", "pending-summary", "audit-log", "reports", "tutoring", "catalog", "marketplace"]:
            self.assertEqual(c.get(f"/api/admin/{path}/").status_code, 403, path)
        self.assertEqual(c.get("/api/notifications/admin/").status_code, 403)
        self.assertEqual(APIClient().get("/api/admin/overview/").status_code, 401)
        self.assertEqual(APIClient().get("/api/tutoring/tutors/").status_code, 401)

    # 5: nothing the client sends can create admin power
    def test_role_cannot_be_changed_or_forged(self):
        c, _ = self.authed(self.student.email)
        c.patch("/api/auth/me/", {"role": "admin", "is_staff": True}, format="json")
        self.student.refresh_from_db()
        self.assertEqual(self.student.role, "student")
        a, _ = self.authed(self.admin.email)
        res = a.patch("/api/admin/users/", {"id": self.student.id, "role": "admin"}, format="json")
        self.assertEqual(res.status_code, 403)
        self.student.refresh_from_db()
        self.assertEqual(self.student.role, "student")
        # Email-based promotion is gone: an admin-looking email is still a student.
        u = User.objects.create_user("administrator@lgu.edu.pk", STRONG)
        self.assertEqual(u.role, "student")

    # 12
    def test_admin_cannot_use_student_features_or_be_edited(self):
        a, _ = self.authed(self.admin.email)
        self.assertEqual(a.get("/api/tutoring/tutors/").status_code, 403)
        self.assertEqual(a.get("/api/printing/mine/").status_code, 403)
        self.assertEqual(a.get("/api/notifications/").status_code, 200)
        res = a.patch("/api/admin/users/", {"id": self.admin.id, "new_password": "Another#Pass99"}, format="json")
        self.assertEqual(res.status_code, 403)

    def test_admin_email_cannot_register_or_reset(self):
        res = APIClient().post("/api/auth/register/", {"email": "admin@lgu.edu.pk", "password": STRONG}, format="json")
        self.assertEqual(res.status_code, 400)
        res = APIClient().post("/api/auth/forgot-password/", {"email": "admin@lgu.edu.pk"}, format="json")
        self.assertEqual(res.status_code, 404)
        self.assertEqual(self.admin.verifications.count(), 0)

    # 7 + 11
    def test_logout_and_password_change_revoke_sessions(self):
        c, data = self.authed(self.student.email)
        out = APIClient().post("/api/auth/logout/", {"refresh": data["refresh"]}, format="json")
        self.assertEqual(out.status_code, 204)
        self.assertEqual(APIClient().post("/api/auth/refresh/", {"refresh": data["refresh"]}, format="json").status_code, 401)
        c, data = self.authed(self.student.email)
        self.student.session_version += 1
        self.student.save()
        self.assertEqual(c.get("/api/auth/me/").status_code, 401)
        self.assertEqual(APIClient().post("/api/auth/refresh/", {"refresh": data["refresh"]}, format="json").status_code, 401)

    def test_garbage_token_rejected(self):
        c = APIClient()
        c.credentials(HTTP_AUTHORIZATION="Bearer not.a.token")
        self.assertEqual(c.get("/api/auth/me/").status_code, 401)

    # 9
    def test_lockout_generic_errors_and_no_enumeration(self):
        wrong = [login(APIClient(), e, "bad") for e in (self.student.email, self.admin.email, "nobody@lgu.edu.pk")]
        self.assertEqual({r.status_code for r in wrong}, {401})
        self.assertEqual(len({str(r.data["detail"]) for r in wrong}), 1)
        for _ in range(5):
            login(APIClient(), self.admin.email, "bad")
        self.assertEqual(login(APIClient(), self.admin.email, STRONG).status_code, 429)
        actions = set(AuditLog.objects.values_list("action", flat=True))
        self.assertIn("admin_login_failed", actions)
        self.assertIn("admin_login_locked", actions)
        self.assertTrue(self.admin.direct_notifications.filter(title__icontains="locked").exists())

    def test_wrong_admin_password_gives_no_tokens(self):
        res = login(APIClient(), self.admin.email, "WrongPass!1")
        self.assertNotIn("access", res.data)

    def test_admin_session_is_short(self):
        from rest_framework_simplejwt.tokens import AccessToken, RefreshToken

        _, data = self.authed(self.admin.email)
        a, r = AccessToken(data["access"]), RefreshToken(data["refresh"])
        self.assertLessEqual(a["exp"] - a["iat"], 605)  # a second or two of clock drift
        self.assertLessEqual(r["exp"] - r["iat"], 8 * 3600)
        _, sdata = self.authed(self.student.email)
        s = RefreshToken(sdata["refresh"])
        self.assertGreater(s["exp"] - s["iat"], 8 * 3600)

    def test_audit_log_written_and_read_only(self):
        a, _ = self.authed(self.admin.email)
        a.patch("/api/admin/users/", {"id": self.student.id, "is_active": True}, format="json")
        self.assertTrue(AuditLog.objects.filter(action="admin_login").exists())
        self.assertTrue(AuditLog.objects.filter(action="user_updated", target_id=str(self.student.id)).exists())
        res = a.get("/api/admin/audit-log/")
        self.assertEqual(res.status_code, 200)
        self.assertNotIn("password", str(res.data).lower())
        self.assertEqual(a.post("/api/admin/audit-log/", {}, format="json").status_code, 405)
        with self.assertRaises(PermissionError):
            AuditLog.objects.first().delete()
        c, _ = self.authed(self.student.email)
        self.assertEqual(c.get("/api/admin/audit-log/").status_code, 403)

    # 10: spot check object-level privacy
    def test_users_only_see_their_own_notifications(self):
        from apps.notifications.models import create_user_notification

        n = create_user_notification(self.other, "Private", "for other only")
        c, _ = self.authed(self.student.email)
        ids = [x["id"] for x in c.get("/api/notifications/").data["notifications"]]
        self.assertNotIn(str(n.id), ids)

    def test_admin_hidden_from_student_lists_and_undeletable(self):
        a, _ = self.authed(self.admin.email)
        emails = [u["email"] for u in a.get("/api/admin/users/").data["users"]]
        self.assertNotIn(self.admin.email, emails)
        self.assertEqual(len(emails), 2)
        self.assertEqual(a.get("/api/admin/overview/").data["metrics"]["total_students"], 2)
        self.assertEqual(a.delete(f"/api/admin/users/?id={self.admin.id}").status_code, 403)
        self.assertTrue(User.objects.filter(pk=self.admin.pk).exists())

    def test_students_never_get_admin_only_notifications(self):
        from apps.notifications.models import create_user_notification

        n = create_user_notification(self.student, "Review Needed", "x", category="admin", action_url="/(app)/admin?tab=reports")
        ok = create_user_notification(self.student, "Hello", "y")
        c, _ = self.authed(self.student.email)
        data = c.get("/api/notifications/").data
        ids = [x["id"] for x in data["notifications"]]
        self.assertNotIn(str(n.id), ids)
        self.assertIn(str(ok.id), ids)
        from common.notifications import notify_admins

        notify_admins("New report", "review")
        a, _ = self.authed(self.admin.email)
        self.assertTrue(any(x["title"] == "New report" for x in a.get("/api/notifications/").data["notifications"]))
        self.assertFalse(any(x["title"] == "New report" for x in c.get("/api/notifications/").data["notifications"]))
