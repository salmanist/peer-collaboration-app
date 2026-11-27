from datetime import timedelta

from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase

from accounts.models import User

from .lifecycle import auto_complete_expired_sessions, send_session_reminders
from .models import TutorProfile, TutoringSession

PW = "Zx9!kLm2#QwErT"


@override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])
class SessionFlowTests(APITestCase):
    def setUp(self):
        self.tutor = User.objects.create_user("tutor@lgu.edu.pk", PW, is_active=True, is_email_verified=True)
        self.learner = User.objects.create_user("learner@lgu.edu.pk", PW, is_active=True, is_email_verified=True)
        TutorProfile.objects.create(user=self.tutor, headline="h", bio="b", subjects=["Math"], is_approved=True, verification_status="approved")
        self.tc, self.lc = APIClient(), APIClient()
        self.tc.force_authenticate(self.tutor)
        self.lc.force_authenticate(self.learner)

    def make(self, starts_in_minutes, status="accepted", duration=60, **extra):
        return TutoringSession.objects.create(
            tutor=self.tutor, learner=self.learner, subject_or_skill="Math", status=status,
            scheduled_at=timezone.now() + timedelta(minutes=starts_in_minutes), duration_minutes=duration, **extra,
        )

    def patch(self, client, session, status):
        return client.patch(f"/api/tutoring/sessions/{session.id}/status/", {"status": status}, format="json")

    # ---- start / complete ----
    def test_start_window_and_who_can_start(self):
        s = self.make(starts_in_minutes=120)
        self.assertEqual(self.patch(self.tc, s, "started").status_code, 400)  # too early
        s.scheduled_at = timezone.now() + timedelta(minutes=10)  # inside the 15-minute early window
        s.save()
        User.objects.create_user("x@lgu.edu.pk", PW, is_active=True)
        outsider = APIClient()
        outsider.force_authenticate(User.objects.get(email="x@lgu.edu.pk"))
        self.assertEqual(self.patch(outsider, s, "started").status_code, 403)  # participants only
        res = self.patch(self.tc, s, "started")
        self.assertEqual(res.status_code, 200, res.data)
        s.refresh_from_db()
        self.assertIsNotNone(s.started_at)
        self.assertEqual(s.status, "accepted")
        self.assertTrue(self.learner.direct_notifications.filter(title__icontains="started").exists())
        self.assertEqual(self.patch(self.tc, s, "started").status_code, 400)  # not twice

    def test_learner_can_start_too(self):
        s = self.make(starts_in_minutes=5)
        self.assertEqual(self.patch(self.lc, s, "started").status_code, 200)
        self.assertTrue(self.tutor.direct_notifications.filter(title__icontains="started").exists())

    def link(self, client, s, url):
        return client.patch(f"/api/tutoring/sessions/{s.id}/status/", {"status": "meeting_link", "meeting_link": url}, format="json")

    def test_online_session_needs_a_valid_link_before_start(self):
        s = self.make(5, meeting_mode="online", location_or_link="Online")
        self.assertEqual(self.patch(self.tc, s, "started").status_code, 400)  # no link yet
        for bad in ("http://meet.google.com/abc", "https://evil.com/x", "javascript:alert(1)", "https://u:p@zoom.us/j/1", "https://zoom.us.evil.com/j/1"):
            self.assertEqual(self.link(self.lc, s, bad).status_code, 400, bad)
        self.assertEqual(self.link(self.lc, s, "https://meet.google.com/abc-defg-hij").status_code, 200)  # learner adds
        self.assertTrue(self.tutor.direct_notifications.filter(title__icontains="link").exists())
        self.assertEqual(self.link(self.tc, s, "https://us02web.zoom.us/j/123").status_code, 200)  # replaced before start
        self.assertEqual(self.patch(self.tc, s, "started").status_code, 200)
        self.assertEqual(self.link(self.tc, s, "https://discord.gg/abc").status_code, 400)  # locked after start

    def test_on_campus_session_starts_without_link(self):
        s = self.make(5)
        self.assertEqual(self.link(self.tc, s, "https://meet.google.com/abc").status_code, 400)  # not an online session
        self.assertEqual(self.patch(self.tc, s, "started").status_code, 200)

    def test_cannot_complete_before_start_but_can_after(self):
        s = self.make(starts_in_minutes=5)
        self.assertEqual(self.patch(self.lc, s, "completed").status_code, 400)
        self.patch(self.tc, s, "started")
        self.assertEqual(self.patch(self.lc, s, "completed").status_code, 200)
        s.refresh_from_db()
        self.assertEqual(s.status, "completed")

    def test_state_transitions_are_enforced(self):
        pending = self.make(30, status="pending")
        self.assertEqual(self.patch(self.tc, pending, "completed").status_code, 400)  # pending cannot be completed
        self.assertEqual(self.patch(self.tc, pending, "accepted").status_code, 200)
        self.assertEqual(self.patch(self.tc, pending, "declined").status_code, 400)  # already answered
        done = self.make(30, status="cancelled")
        self.assertEqual(self.patch(self.tc, done, "accepted").status_code, 400)  # cannot revive a cancelled session
        started = self.make(5)
        self.patch(self.tc, started, "started")
        self.assertEqual(self.patch(self.lc, started, "cancelled").status_code, 400)  # too late to cancel

    # ---- expiry ----
    def test_unanswered_request_expires_instead_of_completing(self):
        s = self.make(starts_in_minutes=-200, status="pending")
        auto_complete_expired_sessions()
        s.refresh_from_db()
        self.assertEqual(s.status, "expired")
        self.assertTrue(self.learner.direct_notifications.filter(title__icontains="expired").exists())

    def test_accepted_but_never_started_expires_started_completes(self):
        never = self.make(starts_in_minutes=-200)
        started = self.make(starts_in_minutes=-200, started_at=timezone.now() - timedelta(minutes=190))
        recent = self.make(starts_in_minutes=-20)  # still inside the grace period
        auto_complete_expired_sessions()
        for s in (never, started, recent):
            s.refresh_from_db()
        self.assertEqual(never.status, "expired")
        self.assertEqual(started.status, "completed")
        self.assertEqual(recent.status, "accepted")
        # an expired session cannot be reviewed
        res = self.lc.post("/api/tutoring/reviews/", {"session": never.id, "rating": 5, "comment": "x"}, format="json")
        self.assertIn(res.status_code, (400, 404))

    # ---- reminders ----
    def test_reminder_sent_once_to_both_before_start(self):
        soon, later = self.make(starts_in_minutes=20), self.make(starts_in_minutes=300)
        send_session_reminders()
        send_session_reminders()  # a second poll must not duplicate it
        for u in (self.tutor, self.learner):
            self.assertEqual(u.direct_notifications.filter(title__icontains="starts soon").count(), 1)
        soon.refresh_from_db()
        later.refresh_from_db()
        self.assertIsNotNone(soon.reminder_sent_at)
        self.assertIsNone(later.reminder_sent_at)
