import os
import re

from rest_framework import serializers

from accounts.models import User
from common.photos import photo_url

from .models import PrinterProfile, PrintRating, PrintRequest

ALLOWED_EXTENSIONS = {".pdf", ".doc", ".docx", ".png", ".jpg", ".jpeg"}
MAX_DOCUMENT_BYTES = 25 * 1024 * 1024
PAGE_RANGE_PATTERN = re.compile(r"^\d+(-\d+)?(,\d+(-\d+)?)*$")


from apps.reports.models import student_rating


class PrintUserSerializer(serializers.ModelSerializer):
    rating = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ["id", "email", "full_name", "rating"]

    def get_rating(self, user):
        return student_rating(user)  # how providers rated this student


class PrintRatingSerializer(serializers.ModelSerializer):
    class Meta:
        model = PrintRating
        fields = ["score", "comment"]


class PrinterProfileSerializer(serializers.ModelSerializer):
    id = serializers.IntegerField(source="user_id", read_only=True)
    full_name = serializers.CharField(source="user.full_name", read_only=True)
    department = serializers.CharField(source="user.department", read_only=True)
    average_rating = serializers.SerializerMethodField()
    rating_count = serializers.SerializerMethodField()

    class Meta:
        model = PrinterProfile
        fields = [
            "id", "full_name", "department", "photo", "location_note", "supports_color", "supports_double_sided", "is_approved",
            "is_suspended", "suspension_reason", "average_rating", "rating_count",
        ]
        read_only_fields = ["is_approved", "is_suspended", "suspension_reason"]

    # Annotated by the list/detail views; a freshly created profile has no ratings yet.
    def get_average_rating(self, profile):
        average = getattr(profile, "average_rating", None)
        return round(average, 1) if average else None

    def get_rating_count(self, profile):
        return getattr(profile, "rating_count", 0)


class PrintRequestSerializer(serializers.ModelSerializer):
    requester = PrintUserSerializer(read_only=True)
    printer = PrintUserSerializer(read_only=True)
    target_printer = PrintUserSerializer(read_only=True)
    printer_photo = serializers.SerializerMethodField()
    target_printer_photo = serializers.SerializerMethodField()
    # Write side of target_printer: just the chosen printer's user id.
    target_printer_id = serializers.PrimaryKeyRelatedField(
        source="target_printer",
        queryset=User.objects.filter(printer_profile__isnull=False),
        required=False,
        allow_null=True,
        write_only=True,
    )
    rating = PrintRatingSerializer(read_only=True, allow_null=True)
    document = serializers.FileField(required=False)
    note_file_id = serializers.IntegerField(write_only=True, required=False, allow_null=True)
    document_name = serializers.SerializerMethodField()
    ratings = serializers.SerializerMethodField()

    class Meta:
        model = PrintRequest
        fields = [
            "id", "requester", "printer", "printer_photo", "target_printer", "target_printer_photo", "target_printer_id", "document", "note_file_id", "document_name",
            "page_range", "copies", "is_color", "is_double_sided", "status", "collection_note", "rating", "ratings",
            "created_at", "accepted_at", "completed_at",
        ]
        read_only_fields = [
            "id", "requester", "printer", "status", "collection_note", "created_at", "accepted_at", "completed_at",
        ]

    def validate(self, attrs):
        doc = attrs.get("document")
        note_file_id = attrs.get("note_file_id")
        if not doc and not note_file_id:
            raise serializers.ValidationError({"document": "Please choose a document to print."})
        if not doc and note_file_id:
            from apps.library.models import NoteFile
            nf = NoteFile.objects.filter(pk=note_file_id).first()
            if not nf or not nf.file:
                raise serializers.ValidationError({"document": "The selected course note file could not be found."})
            ext = os.path.splitext(nf.file.name)[1].lower()
            if ext not in ALLOWED_EXTENSIONS:
                raise serializers.ValidationError({"document": "Only PDF, Word and image files can be printed."})
            attrs["_note_file"] = nf
        return attrs

    def create(self, validated_data):
        validated_data.pop("note_file_id", None)
        nf = validated_data.pop("_note_file", None)
        if nf is not None and not validated_data.get("document"):
            validated_data["document"] = nf.file
        return super().create(validated_data)

    def get_ratings(self, print_request):
        if print_request.status != PrintRequest.Status.DONE:
            return []
        from apps.reports.ratings import ratings_map

        return ratings_map("printing", [print_request.pk])[print_request.pk]

    def _printer_photo(self, user):
        return photo_url(getattr(user, "printer_profile", None), self.context.get("request"))

    def get_printer_photo(self, print_request):
        return self._printer_photo(print_request.printer)

    def get_target_printer_photo(self, print_request):
        return self._printer_photo(print_request.target_printer)

    def get_document_name(self, print_request):
        return os.path.basename(print_request.document.name)

    def validate_document(self, document):
        if os.path.splitext(document.name)[1].lower() not in ALLOWED_EXTENSIONS:
            raise serializers.ValidationError("Only PDF, Word and image files can be printed.")
        if document.size > MAX_DOCUMENT_BYTES:
            raise serializers.ValidationError("Documents can be at most 25 MB.")
        return document

    def validate_page_range(self, value):
        value = value.replace(" ", "")
        if value and not PAGE_RANGE_PATTERN.match(value):
            raise serializers.ValidationError('Use a format like "1-5,8", or leave empty for all pages.')
        return value

    def validate_target_printer_id(self, printer):
        if printer and printer == self.context["request"].user:
            raise serializers.ValidationError("You can't send a request to yourself.")
        return printer
