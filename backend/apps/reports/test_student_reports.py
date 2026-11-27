from datetime import timedelta

from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User
from apps.peer_tutoring.models import TutoringSession

from .eligibility import can_report
from .models import ProfileReport, StudentReview, student_rating
from .services import decide_report

PW = "Zx9!kLm2#QwErT"


@override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"], ALLOWED_HOSTS=["*"])
class StudentReportTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_user("a@lgu.edu.pk", PW, role="admin", is_active=True)
        self.tutor = User.objects.create_user("t@lgu.edu.pk", PW, is_active=True, is_email_verified=True)
        self.student = User.objects.create_user("s@lgu.edu.pk", PW, is_active=True, is_email_verified=True)
        self.session = TutoringSession.objects.create(
            tutor=self.tutor, learner=self.student, subject_or_skill="Math", status="completed",
            scheduled_at=timezone.now() - timedelta(days=1), duration_minutes=60)

    def test_only_provider_of_finished_service_can_report(self):
        self.assertTrue(can_report(self.tutor, "student", self.student)[0])
        self.assertFalse(can_report(self.student, "student", self.tutor)[0])  # learner is not the provider
        self.session.status = "accepted"
        self.session.save()
        self.assertFalse(can_report(self.tutor, "student", self.student)[0])  # not finished yet

    def test_report_without_proof_and_rating(self):
        c = APIClient()
        c.force_authenticate(self.tutor)
        r = c.post("/api/reports/", {"kind": "student", "target_user_id": self.student.id, "reason": "misconduct",
                                    "description": "Was rude and left the session early."}, format="multipart")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(ProfileReport.objects.get().source, "tutoring")
        body = {"target_user_id": self.student.id, "source": "tutoring", "source_id": self.session.id, "rating": 4}
        self.assertEqual(c.post("/api/reports/student-reviews/", body, format="json").status_code, 201)
        self.assertEqual(c.post("/api/reports/student-reviews/", body, format="json").status_code, 400)  # once only
        self.assertEqual(student_rating(self.student), {"average": 4.0, "count": 1})
        self.assertEqual(StudentReview.objects.count(), 1)

    def test_third_upheld_report_disables_account_and_login_says_so(self):
        results = [decide_report(ProfileReport.objects.create(kind="student", reporter=self.tutor, target_user=self.student,
                                                             reason="misconduct", description="x"), "uphold", "", self.admin)
                   for _ in range(3)]
        self.assertEqual(results[2], "disabled")
        self.student.refresh_from_db()
        self.assertFalse(self.student.is_active)
        self.assertTrue(self.student.disabled_reason)
        c = APIClient()
        ok = c.post("/api/auth/login/", {"email": "s@lgu.edu.pk", "password": PW}, format="json")
        self.assertIn("disabled", str(ok.data).lower())
        bad = c.post("/api/auth/login/", {"email": "s@lgu.edu.pk", "password": "wrong-pass"}, format="json")
        self.assertIn("invalid email or password", str(bad.data).lower())
        # admin re-enables through the normal user toggle
        a = APIClient()
        a.force_authenticate(self.admin)
        a.patch("/api/admin/users/", {"id": self.student.id, "is_active": True}, format="json")
        self.student.refresh_from_db()
        self.assertTrue(self.student.is_active and not self.student.disabled_reason)


@override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"], ALLOWED_HOSTS=["*"])
class WarningsAndMutualRatingTests(TestCase):
    def setUp(self):
        from apps.rides.models import Ride, RideJoinRequest

        self.admin = User.objects.create_user("a@lgu.edu.pk", PW, role="admin", is_active=True)
        self.driver = User.objects.create_user("d@lgu.edu.pk", PW, is_active=True, is_email_verified=True)
        self.p1 = User.objects.create_user("p1@lgu.edu.pk", PW, is_active=True, is_email_verified=True)
        self.p2 = User.objects.create_user("p2@lgu.edu.pk", PW, is_active=True, is_email_verified=True)
        self.ride = Ride.objects.create(offerer=self.driver, departure="A", destination="B", departure_date=timezone.now().date(),
                                        departure_time="10:00", seats_total=3, seats_available=1, status="completed")
        for p in (self.p1, self.p2):
            RideJoinRequest.objects.create(ride=self.ride, requester=p, status="accepted")

    def test_warning_counts_cycle(self):
        from .models import warning_counts

        ProfileReport.objects.create(kind="driver", reporter=self.p1, target_user=self.driver, reason="misconduct", description="x")
        self.assertEqual(warning_counts("driver", [self.driver.id])[self.driver.id], {"warnings": 0, "pending": 1})
        r = ProfileReport.objects.first()
        decide_report(r, "uphold", "", self.admin)
        self.assertEqual(warning_counts("driver", [self.driver.id])[self.driver.id], {"warnings": 1, "pending": 0})

    def test_offerer_rates_both_passengers_and_both_sides_see_ratings(self):
        from .ratings import ratings_map

        d = APIClient()
        d.force_authenticate(self.driver)
        for p in (self.p1, self.p2):
            body = {"target_user_id": p.id, "source": "scheduled_ride", "source_id": self.ride.id, "rating": 5}
            self.assertEqual(d.post("/api/reports/student-reviews/", body, format="json").status_code, 201)
        c = APIClient()
        c.force_authenticate(self.p1)
        body = {"target_user_id": self.driver.id, "source": "scheduled_ride", "source_id": self.ride.id, "rating": 4, "comment": "ok"}
        self.assertEqual(c.post("/api/reports/provider-reviews/", body, format="json").status_code, 201)
        self.assertEqual(c.post("/api/reports/provider-reviews/", body, format="json").status_code, 400)
        mine = ratings_map("scheduled_ride", [self.ride.id], viewer=self.p1)[self.ride.id]
        self.assertEqual(sorted(e["label"] for e in mine), ["Rating by driver", "Rating by passenger"])  # p2's entry hidden
        self.assertEqual(len(ratings_map("scheduled_ride", [self.ride.id])[self.ride.id]), 3)  # admin sees all
        notyet = APIClient()
        notyet.force_authenticate(self.driver)
        self.assertEqual(notyet.post("/api/reports/provider-reviews/", body, format="json").status_code, 400)
