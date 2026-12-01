import io
import shutil
import tempfile

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from PIL import Image
from rest_framework.test import APITestCase

from accounts.models import User
from apps.ondemand.models import RideProfile
from apps.peer_tutoring.models import TutorProfile

MEDIA = tempfile.mkdtemp()
VEHICLE = {"vehicle_make": "Honda", "vehicle_model": "City", "vehicle_colour": "White", "plate_number": "abc-1", "vehicle_seats": 3}


def image(name="me.jpg", extra_bytes=0):
    buffer = io.BytesIO()
    Image.new("RGB", (8, 8)).save(buffer, "JPEG")
    return SimpleUploadedFile(name, buffer.getvalue() + b"0" * extra_bytes, content_type="image/jpeg")


def certificate():
    return SimpleUploadedFile("cert.pdf", b"%PDF-1.4 test", content_type="application/pdf")


@override_settings(
    MEDIA_ROOT=MEDIA,
    STORAGES={
        "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
        "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
    },
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
)
class ProfilePhotoTests(APITestCase):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(MEDIA, ignore_errors=True)

    def setUp(self):
        self.user = User.objects.create_user(email="photo@lgu.edu.pk", password="x-Strong-pass-1")
        self.client.force_authenticate(self.user)

    def tutor_form(self, **extra):
        return {"headline": "h", "bio": "b", "subjects": '["Math"]', "documents": certificate(), **extra}

    def test_tutor_needs_a_photo(self):
        response = self.client.post("/api/tutoring/tutors/", self.tutor_form(), format="multipart")
        self.assertEqual(response.status_code, 400)
        self.assertIn("photo", response.data)

        # proof_links makes the serializer rebuild the multipart data; the photo must survive that.
        form = self.tutor_form(photo=image(), proof_links='["https://linkedin.com/in/x"]')
        response = self.client.post("/api/tutoring/tutors/", form, format="multipart")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertIn("profile_photos/", response.data["photo"])

    def test_legacy_tutor_must_add_a_photo_on_edit_then_keeps_it(self):
        profile = TutorProfile.objects.create(user=self.user, headline="h", bio="b", subjects=["Math"])
        url = f"/api/tutoring/tutors/{profile.pk}/"
        response = self.client.patch(url, {"headline": "new", "documents": certificate()}, format="multipart")
        self.assertIn("photo", response.data)
        response = self.client.patch(url, {"headline": "new", "documents": certificate(), "photo": image()}, format="multipart")
        self.assertEqual(response.status_code, 200, response.data)
        response = self.client.patch(url, {"headline": "newer"}, format="multipart")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response.data["photo"])

    def test_driver_needs_a_photo_and_changing_it_keeps_approval(self):
        url = "/api/ondemand/profile/apply/"
        self.assertIn("photo", self.client.post(url, VEHICLE, format="multipart").data)
        response = self.client.post(url, {**VEHICLE, "photo": image()}, format="multipart")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response.data["photo"])

        RideProfile.objects.filter(user=self.user).update(is_approved=True)
        response = self.client.patch("/api/ondemand/profile/", {"photo": image("new.png")}, format="multipart")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response.data["is_approved"])
        self.assertIn("new", response.data["photo"])

        # Stopping clears the photo along with the vehicle.
        response = self.client.post("/api/ondemand/profile/stop-driving/")
        self.assertIsNone(response.data["photo"])

    def test_rider_cannot_upload_a_driver_photo(self):
        response = self.client.patch("/api/ondemand/profile/", {"photo": image()}, format="multipart")
        self.assertEqual(response.status_code, 400)

    def test_printer_photo_is_optional_kept_and_removable(self):
        url = "/api/printing/printers/me/"
        settings = {"location_note": "Lab", "supports_color": "true", "supports_double_sided": "false"}
        response = self.client.put(url, settings, format="multipart")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertIsNone(response.data["photo"])
        self.assertTrue(self.client.put(url, {**settings, "photo": image()}, format="multipart").data["photo"])
        self.assertTrue(self.client.put(url, settings, format="multipart").data["photo"])
        self.assertIsNone(self.client.put(url, {**settings, "remove_photo": "true"}, format="multipart").data["photo"])

    def test_bad_files_are_rejected(self):
        for bad in (
            SimpleUploadedFile("fake.jpg", b"not an image", content_type="image/jpeg"),
            image("big.jpg", extra_bytes=5 * 1024 * 1024),
            image("me.gif"),
        ):
            response = self.client.put("/api/printing/printers/me/", {"photo": bad}, format="multipart")
            self.assertEqual(response.status_code, 400, bad.name)
            self.assertIn("photo", response.data)
