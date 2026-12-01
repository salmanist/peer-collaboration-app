from rest_framework import serializers

from common.photos import profile_photo_field

from .models import (
    AcademicCourse,
    CollaborationRequest,
    SessionReview,
    SkillTopic,
    TutorProfile,
    TutorProofDocument,
    TutoringChatMessage,
    TutoringSession,
)


class SessionReviewSerializer(serializers.ModelSerializer):
    reviewer_id = serializers.IntegerField(source="reviewer.id", read_only=True)
    reviewer_name = serializers.CharField(source="reviewer.display_name", read_only=True)
    tutor_id = serializers.IntegerField(source="tutor.id", read_only=True)

    class Meta:
        model = SessionReview
        fields = [
            "id",
            "session",
            "reviewer_id",
            "reviewer_name",
            "tutor_id",
            "rating",
            "comment",
            "created_at",
        ]
        read_only_fields = ["id", "reviewer_id", "reviewer_name", "tutor_id", "created_at"]

    def validate_rating(self, value):
        if not (1 <= value <= 5):
            raise serializers.ValidationError("Rating must be between 1 and 5 stars.")
        return value


MAX_PROOF_FILES = 5
MAX_PROOF_LINKS = 5
MAX_PROOF_BYTES = 25 * 1024 * 1024
PROOF_EXTENSIONS = (".pdf", ".jpg", ".jpeg", ".png")


class TutorProofDocumentSerializer(serializers.ModelSerializer):
    url = serializers.SerializerMethodField()

    class Meta:
        model = TutorProofDocument
        fields = ["id", "title", "url", "uploaded_at"]

    def get_url(self, obj):
        request = self.context.get("request")
        url = obj.file.url
        return request.build_absolute_uri(url) if request and url.startswith("/") else url


class TutorProfileSerializer(serializers.ModelSerializer):
    user_id = serializers.IntegerField(source="user.id", read_only=True)
    tutor_name = serializers.CharField(source="user.display_name", read_only=True)
    tutor_email = serializers.CharField(source="user.email", read_only=True)
    tutor_department = serializers.CharField(source="user.department", read_only=True)
    tutor_enrollment_year = serializers.CharField(source="user.enrollment_year", read_only=True)
    recent_reviews = serializers.SerializerMethodField()
    documents = TutorProofDocumentSerializer(many=True, read_only=True)
    proof_links = serializers.ListField(child=serializers.URLField(), required=False, max_length=MAX_PROOF_LINKS)
    photo = profile_photo_field(required=False)

    class Meta:
        model = TutorProfile
        fields = [
            "id",
            "user_id",
            "tutor_name",
            "tutor_email",
            "tutor_department",
            "tutor_enrollment_year",
            "photo",
            "profile_type",
            "headline",
            "bio",
            "subjects",
            "skills",
            "availability",
            "is_free",
            "hourly_fee",
            "average_rating",
            "total_reviews",
            "is_approved",
            "is_active",
            "admin_suspended",
            "suspension_reason",
            "suspension_lifted_at",
            "reviewed_at",
            "verification_status",
            "rejection_reason",
            "proof_links",
            "documents",
            "recent_reviews",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "user_id",
            "tutor_name",
            "tutor_email",
            "tutor_department",
            "tutor_enrollment_year",
            "average_rating",
            "total_reviews",
            "is_approved",
            "admin_suspended",
            "suspension_reason",
            "suspension_lifted_at",
            "reviewed_at",
            "verification_status",
            "rejection_reason",
            "documents",
            "recent_reviews",
            "created_at",
            "updated_at",
        ]

    def get_recent_reviews(self, obj):
        if "recent_reviews_by_tutor" in self.context:
            reviews = self.context["recent_reviews_by_tutor"].get(obj.user_id, [])
            return SessionReviewSerializer(reviews, many=True).data
        reviews = SessionReview.objects.select_related("reviewer").filter(tutor=obj.user).order_by("-created_at")[:3]
        return SessionReviewSerializer(reviews, many=True).data

    def to_internal_value(self, data):
        # Multipart sends list/JSON fields as strings: accept proof_links as JSON or repeated keys.
        # Avoid data.copy() on QueryDict containing TemporaryUploadedFile (>2.5MB), which crashes deepcopy.
        if hasattr(data, "getlist") and "proof_links" in data:
            import json
            from django.http import QueryDict

            mutable = QueryDict(mutable=True)
            for key in data:
                if key == "documents":
                    continue
                mutable.setlist(key, data.getlist(key))
            raw = mutable.getlist("proof_links")
            if len(raw) == 1 and raw[0].strip().startswith("["):
                try:
                    raw = json.loads(raw[0])
                except ValueError:
                    raise serializers.ValidationError({"proof_links": "Invalid links."})
            normalized = []
            for item in raw:
                if isinstance(item, str):
                    s = item.strip()
                    if s and not s.lower().startswith(("http://", "https://")):
                        s = f"https://{s}"
                    if s:
                        normalized.append(s)
            mutable.setlist("proof_links", normalized)
            data = mutable
        return super().to_internal_value(data)

    def validate_proof_links(self, links):
        from urllib.parse import urlparse

        for url in links or []:
            host = (urlparse(url).hostname or "").lower()
            if host != "linkedin.com" and not host.endswith(".linkedin.com"):
                raise serializers.ValidationError("Only LinkedIn URLs (linkedin.com) are allowed for proof links.")
        return links

    def validate(self, attrs):
        if self.instance is not None and self.instance.verification_status == TutorProfile.VerificationStatus.REJECTED:
            raise serializers.ValidationError({"detail": "You cannot reapply because an administrator has already rejected your application. Only an administrator can enable your tutor profile."})
        if not attrs.get("photo") and not (self.instance and self.instance.photo):
            raise serializers.ValidationError({"photo": "Please add a profile photo."})
        attrs["is_free"] = True
        attrs["hourly_fee"] = None
        if self.instance is not None and self.instance.admin_suspended:
            attrs.pop("is_active", None)  # only an administrator can lift a disabling

        request = self.context.get("request")
        files = request.FILES.getlist("documents") if request else []
        existing = self.instance.documents.count() if self.instance else 0
        if existing + len(files) > MAX_PROOF_FILES:
            raise serializers.ValidationError(
                {"documents": f"Upload at most {MAX_PROOF_FILES} certificates. For more, add a LinkedIn URL."}
            )
        for f in files:
            if not f.name.lower().endswith(PROOF_EXTENSIONS):
                raise serializers.ValidationError({"documents": "Only PDF, JPG or PNG files are allowed."})
            if f.size > MAX_PROOF_BYTES:
                raise serializers.ValidationError({"documents": "Each file must be 25MB or smaller."})

        # Saving or submitting a tutor profile always requires at least one certificate file.
        if existing + len(files) < 1:
            raise serializers.ValidationError(
                {"documents": "Please attach at least one certificate file."}
            )
        return attrs


class TutoringSessionSerializer(serializers.ModelSerializer):
    tutor_id = serializers.IntegerField(source="tutor.id", read_only=True)
    tutor_name = serializers.CharField(source="tutor.display_name", read_only=True)
    tutor_email = serializers.CharField(source="tutor.email", read_only=True)
    tutor_department = serializers.CharField(source="tutor.department", read_only=True)
    learner_id = serializers.IntegerField(source="learner.id", read_only=True)
    learner_name = serializers.CharField(source="learner.display_name", read_only=True)
    learner_email = serializers.CharField(source="learner.email", read_only=True)
    learner_department = serializers.CharField(source="learner.department", read_only=True)
    has_review = serializers.SerializerMethodField()
    review = SessionReviewSerializer(read_only=True)
    learner_rating = serializers.SerializerMethodField()
    ratings = serializers.SerializerMethodField()

    class Meta:
        model = TutoringSession
        fields = [
            "id",
            "tutor_id",
            "tutor_name",
            "tutor_email",
            "tutor_department",
            "learner_id",
            "learner_name",
            "learner_email",
            "learner_department",
            "subject_or_skill",
            "session_type",
            "meeting_mode",
            "location_or_link",
            "meeting_link",
            "scheduled_at",
            "duration_minutes",
            "notes",
            "status",
            "started_at",
            "has_review",
            "learner_rating",
            "ratings",
            "review",
            "created_at",
            "updated_at",
        ]
        extra_kwargs = {"location_or_link": {"required": False}}
        read_only_fields = [
            "meeting_link",
            "id",
            "tutor_id",
            "tutor_name",
            "tutor_email",
            "tutor_department",
            "learner_id",
            "learner_name",
            "learner_email",
            "learner_department",
            "started_at",
            "has_review",
            "learner_rating",
            "ratings",
            "review",
            "created_at",
            "updated_at",
        ]

    def validate(self, attrs):
        # Online: the link is added after acceptance, so booking needs no location. On campus: a place is required.
        if self.instance is None:
            if attrs.get("meeting_mode") == "online":
                attrs["location_or_link"] = "Online"
            elif not (attrs.get("location_or_link") or "").strip():
                raise serializers.ValidationError({"location_or_link": "Please specify the campus location."})
        return attrs

    def get_ratings(self, obj):
        if obj.status != "completed":
            return []
        from apps.reports.ratings import ratings_map

        return ratings_map("tutoring", [obj.id])[obj.id]

    def get_learner_rating(self, obj):
        from apps.reports.models import student_rating

        return student_rating(obj.learner)

    def get_has_review(self, obj) -> bool:
        return hasattr(obj, "review") and obj.review is not None


class TutoringSessionStatusSerializer(serializers.ModelSerializer):
    class Meta:
        model = TutoringSession
        fields = ["status"]


class CollaborationRequestSerializer(serializers.ModelSerializer):
    creator_id = serializers.IntegerField(source="creator.id", read_only=True)
    creator_name = serializers.CharField(source="creator.display_name", read_only=True)
    creator_email = serializers.CharField(source="creator.email", read_only=True)
    creator_department = serializers.CharField(source="creator.department", read_only=True)

    class Meta:
        model = CollaborationRequest
        fields = [
            "id",
            "creator_id",
            "creator_name",
            "creator_email",
            "creator_department",
            "title",
            "category",
            "required_skills",
            "description",
            "contact_info",
            "status",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "creator_id",
            "creator_name",
            "creator_email",
            "creator_department",
            "created_at",
            "updated_at",
        ]


class TutoringChatMessageSerializer(serializers.ModelSerializer):
    sender_id = serializers.IntegerField(source="sender.id", read_only=True)
    sender_name = serializers.CharField(source="sender.display_name", read_only=True)
    image = serializers.ImageField(required=False, allow_null=True)

    class Meta:
        model = TutoringChatMessage
        fields = ["id", "session", "sender_id", "sender_name", "body", "image", "created_at"]
        read_only_fields = ["id", "session", "sender_id", "sender_name", "created_at"]


class AcademicCourseSerializer(serializers.ModelSerializer):
    display_name = serializers.CharField(read_only=True)
    department_id = serializers.IntegerField(source="department.id", read_only=True)
    department_name = serializers.CharField(source="department.name", read_only=True)
    department_short_name = serializers.CharField(source="department.short_name", read_only=True)
    department = serializers.CharField(source="department.name", read_only=True)

    class Meta:
        model = AcademicCourse
        fields = [
            "id",
            "code",
            "title",
            "department",
            "department_id",
            "department_name",
            "department_short_name",
            "description",
            "display_name",
            "is_active",
        ]
        read_only_fields = ["id", "display_name", "department_id", "department_name", "department_short_name", "department"]


class SkillTopicSerializer(serializers.ModelSerializer):
    class Meta:
        model = SkillTopic
        fields = ["id", "name", "category", "is_active"]
        read_only_fields = ["id"]

