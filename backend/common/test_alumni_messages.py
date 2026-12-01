from django.core.cache import cache
from rest_framework.test import APITestCase
from rest_framework_simplejwt.tokens import RefreshToken

from accounts.alumni import ALUMNI_LOGIN_ERROR
from accounts.models import StudentRoster, User

PASSWORD = "x-Strong-pass-1"


class AlumniMessageTests(APITestCase):
    def setUp(self):
        cache.clear()
        # A BS student enrolled in Fall 2015 is long past the 4-year programme.
        self.user = User.objects.create_user(
            email="fa15-bscs-001@lgu.edu.pk", password=PASSWORD, is_active=True, is_email_verified=True
        )

    def login(self, password=PASSWORD):
        return self.client.post("/api/auth/login/", {"email": self.user.email, "password": password}, format="json")

    def test_expired_student_with_correct_password_gets_the_message(self):
        response = self.login()
        self.assertEqual(response.status_code, 401)
        self.assertEqual(str(response.data["detail"]), ALUMNI_LOGIN_ERROR)
        self.assertIn("contact the admin", ALUMNI_LOGIN_ERROR)

    def test_wrong_password_does_not_reveal_that_the_account_expired(self):
        self.assertEqual(str(self.login("wrong-password").data["detail"]), "Invalid email or password.")

    def test_refresh_says_why_so_the_app_can_show_it(self):
        refresh = RefreshToken.for_user(self.user)
        refresh["sv"] = self.user.session_version
        response = self.client.post("/api/auth/refresh/", {"refresh": str(refresh)}, format="json")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.data["code"], "alumni_expired")
        self.assertEqual(str(response.data["detail"]), ALUMNI_LOGIN_ERROR)

    def test_admin_extension_restores_login(self):
        self.user.active_until_session = "FA99"
        self.user.save(update_fields=["active_until_session"])
        self.assertEqual(self.login().status_code, 200)

    def test_registration_uses_the_same_guidance(self):
        email = "fa15-bscs-002@lgu.edu.pk"
        StudentRoster.objects.create(email=email, roll_no="FA15-BSCS-002", enrollment_year="FA15")
        response = self.client.post("/api/auth/register/", {"email": email, "password": PASSWORD}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertIn("Your degree programme ended after FA19", str(response.data))
        self.assertIn("contact the admin", str(response.data))
