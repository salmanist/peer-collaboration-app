from datetime import date

from django.core.cache import cache
from rest_framework.test import APITestCase

from accounts.alumni import get_student_graduation_info, next_summer_session
from accounts.alumni_notices import sweep_new_alumni
from accounts.models import User
from apps.notifications.models import CampusNotification

PASSWORD = "x-Strong-pass-1"


class SummerExtensionTests(APITestCase):
    def setUp(self):
        cache.clear()
        # Fall 2015 BS student: long past graduation.
        self.student = User.objects.create_user(
            email="fa15-bscs-001@lgu.edu.pk", password=PASSWORD, is_active=True, is_email_verified=True
        )
        self.admin = User.objects.create_user(
            email="admin@lgu.edu.pk", password=PASSWORD, is_active=True, is_email_verified=True, role=User.Role.ADMIN
        )
        self.client.force_authenticate(self.admin)

    def set_extension(self, value):
        self.student.active_until_session = value
        self.student.save(update_fields=["active_until_session"])

    def patch(self, **body):
        return self.client.patch("/api/admin/users/", {"id": self.student.id, **body}, format="json")

    def test_next_summer_is_the_next_one_that_has_not_ended(self):
        self.assertEqual(next_summer_session(date(2026, 1, 1)), "SU26")
        self.assertEqual(next_summer_session(date(2026, 8, 31)), "SU26")
        self.assertEqual(next_summer_session(date(2026, 9, 1)), "SU27")
        self.assertEqual(next_summer_session(date(2026, 12, 1)), "SU27")

    def test_summer_access_ends_after_31_august(self):
        self.set_extension("SU27")
        last_day = get_student_graduation_info(self.student, date(2027, 8, 31))
        self.assertFalse(last_day["is_alumni"])
        self.assertEqual(last_day["valid_until_session"], "SU27")
        self.assertEqual(last_day["active_until_session"], "SU27")
        self.assertTrue(get_student_graduation_info(self.student, date(2027, 9, 1))["is_alumni"])

    def test_summer_replaces_semester_extension_and_back(self):
        self.patch(extend_semester=True)
        self.student.refresh_from_db()
        self.assertNotIn("SU", self.student.active_until_session)

        response = self.patch(extend_summer=True)
        self.student.refresh_from_db()
        self.assertEqual(self.student.active_until_session, next_summer_session())
        self.assertEqual(response.data["valid_until_session"], next_summer_session())

        self.patch(extend_semester=True)
        self.student.refresh_from_db()
        self.assertNotIn("SU", self.student.active_until_session)

    def test_summer_that_ends_before_normal_access_has_no_effect(self):
        # Fall 2025 BS student is valid through FA29, well past any summer 2027.
        later = User.objects.create_user(
            email="fa25-bscs-001@lgu.edu.pk", password=PASSWORD, is_active=True, is_email_verified=True,
            active_until_session="SU27",
        )
        info = get_student_graduation_info(later, date(2027, 9, 1))
        self.assertEqual(info["valid_until_session"], "FA29")
        self.assertFalse(info["is_alumni"])

    def test_extension_notice_names_the_summer(self):
        self.patch(extend_summer=True)
        note = CampusNotification.objects.get(target_user=self.student, title="Your student access was extended")
        year = 2000 + int(next_summer_session()[2:])
        self.assertIn(f"Summer {year} (until 31 August {year})", note.message)

    def test_access_ended_notice_after_summer_is_sent_once(self):
        self.set_extension("SU26")  # summer 2026 ended on 31 August 2026
        sweep_new_alumni()
        cache.clear()
        sweep_new_alumni()
        notices = CampusNotification.objects.filter(target_user=self.student, title="Your student access has ended")
        self.assertEqual(notices.count(), 1)
