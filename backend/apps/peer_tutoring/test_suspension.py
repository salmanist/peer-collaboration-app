from datetime import timedelta

from django.core.cache import cache
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase

from accounts.models import User

from .models import TutorProfile, TutoringSession

PW = "Zx9!kLm2#QwErT"


@override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])
class AdminDisablingTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.admin = User.objects.create_user("admin@lgu.edu.pk", PW, is_active=True, is_email_verified=True,
                                              role=User.Role.ADMIN, is_staff=True)
        self.tutor_user = User.objects.create_user("tutor@lgu.edu.pk", PW, is_active=True, is_email_verified=True)
        self.learner = User.objects.create_user("learner@lgu.edu.pk", PW, is_active=True, is_email_verified=True)
        self.profile = TutorProfile.objects.create(
            user=self.tutor_user, headline="h", bio="b", subjects=["Math"], is_approved=True, verification_status="approved"
        )
        self.session = TutoringSession.objects.create(
            tutor=self.tutor_user, learner=self.learner, subject_or_skill="Math", status="accepted",
            scheduled_at=timezone.now() + timedelta(days=2), duration_minutes=60,
        )
        self.admin_client, self.tutor_client = APIClient(), APIClient()
        self.admin_client.force_authenticate(self.admin)
        self.tutor_client.force_authenticate(self.tutor_user)

    def patch(self, **body):
        return self.admin_client.patch("/api/admin/tutoring/", {"target": "tutor", "id": self.profile.id, **body}, format="json")

    def test_suspend_requires_reason(self):
        self.assertEqual(self.patch(decision="suspend").status_code, 400)
        self.profile.refresh_from_db()
        self.assertTrue(self.profile.is_active)

    def test_suspend_hides_profile_cancels_sessions_and_notifies(self):
        res = self.patch(decision="suspend", reason="Repeated no-shows")
        self.assertEqual(res.status_code, 200, res.data)
        self.profile.refresh_from_db()
        self.assertTrue(self.profile.admin_suspended)
        self.assertFalse(self.profile.is_active)
        self.assertEqual(self.profile.suspension_reason, "Repeated no-shows")
        self.session.refresh_from_db()
        self.assertEqual(self.session.status, "cancelled")
        self.assertTrue(self.tutor_user.direct_notifications.filter(title__icontains="disabled").exists())
        self.assertTrue(self.learner.direct_notifications.filter(title__icontains="cancelled").exists())

    def test_tutor_cannot_reactivate_a_suspended_profile(self):
        self.patch(decision="suspend", reason="Misconduct")
        self.tutor_client.patch("/api/tutoring/tutors/me/", {"is_active": True}, format="json")
        self.profile.refresh_from_db()
        self.assertFalse(self.profile.is_active)
        self.assertTrue(self.profile.admin_suspended)
        # the plain admin toggle cannot lift it either: only "unsuspend" can
        self.assertEqual(self.patch(is_active=True).status_code, 400)

    def test_unsuspend_restores_profile(self):
        self.patch(decision="suspend", reason="Misconduct")
        self.assertEqual(self.patch(decision="unsuspend").status_code, 200)
        self.profile.refresh_from_db()
        self.assertTrue(self.profile.is_active)
        self.assertFalse(self.profile.admin_suspended)
        self.assertEqual(self.profile.suspension_reason, "")
        self.assertIsNotNone(self.profile.suspension_lifted_at)  # drives the one-time "Profile re-enabled" notice
        data = self.tutor_client.get("/api/tutoring/tutors/me/").data
        self.assertIn("reviewed_at", data)
        self.assertIsNotNone(data["suspension_lifted_at"])

    def test_student_cannot_suspend(self):
        c = APIClient()
        c.force_authenticate(self.learner)
        res = c.patch("/api/admin/tutoring/", {"target": "tutor", "id": self.profile.id, "decision": "suspend", "reason": "x"}, format="json")
        self.assertEqual(res.status_code, 403)
