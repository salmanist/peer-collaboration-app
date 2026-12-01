from django.core.cache import cache
from rest_framework.test import APITestCase

from accounts.alumni_notices import sweep_new_alumni
from accounts.models import User
from apps.notifications.models import CampusNotification

PASSWORD = "x-Strong-pass-1"


class AlumniNoticeTests(APITestCase):
    def setUp(self):
        cache.clear()
        # Fall 2015 BS student: long past graduation (valid through FA19).
        self.student = User.objects.create_user(
            email="fa15-bscs-001@lgu.edu.pk", password=PASSWORD, is_active=True, is_email_verified=True
        )
        self.admin = User.objects.create_user(
            email="admin@lgu.edu.pk", password=PASSWORD, is_active=True, is_email_verified=True, role=User.Role.ADMIN
        )
        self.client.force_authenticate(self.admin)

    def notices(self, title):
        return CampusNotification.objects.filter(target_user=self.student, title=title).count()

    def extend(self, **body):
        return self.client.patch("/api/admin/users/", {"id": self.student.id, **body}, format="json")

    def test_expiry_notice_is_sent_once(self):
        sweep_new_alumni()
        cache.clear()  # a second sweep must still not repeat it
        sweep_new_alumni()
        self.client.force_authenticate(None)
        self.client.post("/api/auth/login/", {"email": self.student.email, "password": PASSWORD}, format="json")
        self.assertEqual(self.notices("Your student access has ended"), 1)

    def test_already_notified_student_gets_nothing(self):
        self.student.alumni_notified_for = "FA19"
        self.student.save(update_fields=["alumni_notified_for"])
        sweep_new_alumni()
        self.assertEqual(self.notices("Your student access has ended"), 0)

    def test_login_notifies_before_the_sweep_runs(self):
        self.client.force_authenticate(None)
        self.client.post("/api/auth/login/", {"email": self.student.email, "password": PASSWORD}, format="json")
        self.assertEqual(self.notices("Your student access has ended"), 1)

    def test_extension_notifies_and_names_the_session(self):
        self.assertEqual(self.extend(active_until_session="FA99").status_code, 200)
        note = CampusNotification.objects.get(target_user=self.student, title="Your student access was extended")
        self.assertIn("FA99", note.message)

    def test_same_or_shorter_extension_sends_nothing(self):
        self.extend(active_until_session="FA99")
        self.extend(active_until_session="FA99")
        self.extend(active_until_session="")
        self.assertEqual(self.notices("Your student access was extended"), 1)

    def test_extension_then_later_expiry_notifies_again(self):
        sweep_new_alumni()
        self.extend(active_until_session="FA20")  # expired again once the current session passes FA20
        cache.clear()
        sweep_new_alumni()
        self.assertEqual(self.notices("Your student access has ended"), 2)
