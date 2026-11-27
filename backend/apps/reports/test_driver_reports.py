from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from accounts.models import User
from apps.ondemand.models import PeerRideRequest

from .eligibility import can_report
from .models import ProfileReport
from .services import decide_report

PW = "Zx9!kLm2#QwErT"


@override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"], ALLOWED_HOSTS=["*"])
class PeerDriverReportTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_user("a@lgu.edu.pk", PW, role="admin", is_active=True)
        self.giver = User.objects.create_user("g@lgu.edu.pk", PW, is_active=True, is_email_verified=True)
        self.rider = User.objects.create_user("r@lgu.edu.pk", PW, is_active=True, is_email_verified=True)
        self.lift = PeerRideRequest.objects.create(
            poster=self.rider, responder=self.giver, kind="need_ride", status="completed",
            pickup_label="A", pickup_lat=1, pickup_lng=1, drop_label="B", drop_lat=1, drop_lng=1)

    def test_passenger_can_report_lift_giver_and_three_strikes_disable_account(self):
        self.assertTrue(can_report(self.rider, "driver", self.giver)[0])
        self.assertFalse(can_report(self.giver, "driver", self.rider)[0])
        out = [decide_report(ProfileReport.objects.create(kind="driver", reporter=self.rider, target_user=self.giver,
                                                         reason="unsafe", description="x"), "uphold", "", self.admin)
               for _ in range(3)]
        self.assertEqual(out[2], "disabled")
        self.giver.refresh_from_db()
        self.assertFalse(self.giver.is_active)

    def test_chat_tells_each_side_what_to_review_after_end(self):
        for user, role in ((self.rider, "passenger"), (self.giver, "driver")):
            c = APIClient()
            c.force_authenticate(user)
            data = c.get(f"/api/ondemand/peer-requests/{self.lift.id}/messages/").json()
            self.assertTrue(data["is_closed"])
            self.assertEqual(data["review"]["role"], role)
            self.assertFalse(data["review"]["done"])
