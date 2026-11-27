from datetime import timedelta

from django.test import TestCase, override_settings
from django.utils import timezone

from accounts.models import User
from apps.peer_tutoring.models import TutorProfile, TutoringSession

from .models import ProfileReport
from .services import decide_report


@override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])
class ThirdReportSuspendsTutor(TestCase):
    def test_third_upheld_report_suspends_instead_of_deleting(self):
        admin = User.objects.create_user("a@lgu.edu.pk", "Zx9!kLm2#QwErT", role="admin")
        tutor = User.objects.create_user("t@lgu.edu.pk", "Zx9!kLm2#QwErT", is_active=True)
        learner = User.objects.create_user("l@lgu.edu.pk", "Zx9!kLm2#QwErT", is_active=True)
        TutorProfile.objects.create(user=tutor, headline="h", bio="b", subjects=["Math"], is_approved=True, verification_status="approved")
        s = TutoringSession.objects.create(tutor=tutor, learner=learner, subject_or_skill="Math", status="accepted",
                                           scheduled_at=timezone.now() + timedelta(days=1), duration_minutes=60)
        results = []
        for _ in range(3):
            r = ProfileReport.objects.create(kind="tutor", reporter=learner, target_user=tutor, reason="misconduct", description="x")
            results.append(decide_report(r, "uphold", "", admin))
        self.assertEqual(results[:2], ["warning 1/3", "warning 2/3"])
        self.assertEqual(results[2], "disabled")
        p = TutorProfile.objects.get(user=tutor)  # still exists
        self.assertTrue(p.admin_suspended)
        self.assertFalse(p.is_active)
        self.assertTrue(p.suspension_reason)
        s.refresh_from_db()
        self.assertEqual(s.status, "cancelled")
        self.assertTrue(tutor.direct_notifications.filter(title__icontains="disabled", requires_ack=True).exists())


@override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])
class ThirdReportSuspendsPrinterAndDriver(TestCase):
    def _three(self, kind, target, reporter, admin):
        return [decide_report(ProfileReport.objects.create(kind=kind, reporter=reporter, target_user=target, reason="misconduct", description="x"), "uphold", "", admin) for _ in range(3)]

    def test_printer_and_driver_suspended_not_deleted(self):
        from apps.ondemand.models import RideProfile
        from apps.printing.models import PrinterProfile

        admin = User.objects.create_user("a@lgu.edu.pk", "Zx9!kLm2#QwErT", role="admin")
        reporter = User.objects.create_user("r@lgu.edu.pk", "Zx9!kLm2#QwErT", is_active=True)
        printer = User.objects.create_user("p@lgu.edu.pk", "Zx9!kLm2#QwErT", is_active=True)
        driver = User.objects.create_user("d@lgu.edu.pk", "Zx9!kLm2#QwErT", is_active=True)
        PrinterProfile.objects.create(user=printer, is_approved=True)
        RideProfile.objects.create(user=driver, role="driver", is_approved=True, is_online=True)

        self.assertEqual(self._three("printer", printer, reporter, admin)[2], "disabled")
        pp = PrinterProfile.objects.get(user=printer)
        self.assertTrue(pp.is_suspended and not pp.is_approved and pp.suspension_reason)

        self.assertEqual(self._three("driver", driver, reporter, admin)[2], "disabled")
        rp = RideProfile.objects.get(user=driver)
        self.assertTrue(rp.is_suspended and not rp.is_approved and not rp.is_online and rp.role == "driver")
