from django.conf import settings
from django.db import models


class ProfileReport(models.Model):
    """A student's report against another student's service profile (tutor / printer / driver)."""

    class Kind(models.TextChoices):
        TUTOR = "tutor", "Tutor"
        PRINTER = "printer", "Printer"
        DRIVER = "driver", "Driver"
        STUDENT = "student", "Student"  # a provider reporting the student they served
        LOST_AND_FOUND = "lost_and_found", "Lost & Found"
        MARKETPLACE = "marketplace", "Marketplace"

    class Reason(models.TextChoices):
        MISCONDUCT = "misconduct", "Misconduct"
        FALSE_INFO = "false_information", "False information about the service"
        NO_SHOW = "no_show", "Did not show up / did not deliver"
        UNSAFE = "unsafe", "Unsafe behaviour"
        OVERCHARGING = "overcharging", "Asked for money / overcharged"
        OTHER = "other", "Other"

    class Status(models.TextChoices):
        PENDING = "pending", "Pending review"
        UPHELD = "upheld", "Upheld"
        DISMISSED = "dismissed", "Dismissed"

    kind = models.CharField(max_length=20, choices=Kind.choices)
    # Which service a student report came from (blank for reports about providers).
    source = models.CharField(max_length=20, blank=True, default="")
    # Per-item/chat context key for Marketplace & Lost & Found (e.g. "resource:42", "public_request:7", "lf_item:12").
    context_key = models.CharField(max_length=64, blank=True, default="")
    reporter = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="reports_made"
    )
    target_user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="reports_received")
    reason = models.CharField(max_length=20, choices=Reason.choices)
    description = models.TextField(max_length=2000)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    admin_note = models.TextField(blank=True, default="")
    reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    reviewed_at = models.DateTimeField(null=True, blank=True)
    # False once the strikes were used up by a termination, so a re-approved profile starts clean.
    counted = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["kind", "target_user", "status", "counted"]),
            models.Index(fields=["kind", "reporter", "target_user", "context_key"]),
        ]


class ReportEvidence(models.Model):
    report = models.ForeignKey(ProfileReport, on_delete=models.CASCADE, related_name="evidence")
    file = models.FileField(upload_to="report_proofs/")
    title = models.CharField(max_length=255, blank=True, default="")


class StudentReview(models.Model):
    """A provider's private-to-providers rating of the student they served (one per interaction)."""

    SOURCES = ["tutoring", "printing", "ride", "scheduled_ride", "peer_lift"]

    reviewer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="given_student_reviews")
    student = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="received_student_reviews")
    source = models.CharField(max_length=20)
    source_id = models.PositiveIntegerField()
    rating = models.PositiveSmallIntegerField()
    comment = models.CharField(max_length=255, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["source", "source_id", "reviewer", "student"], name="one_student_review_per_person")
        ]


def student_rating(user):
    """{'average': float, 'count': int} for a student's provider reviews."""
    from django.db.models import Avg, Count

    stats = StudentReview.objects.filter(student=user).aggregate(a=Avg("rating"), c=Count("id"))
    return {"average": round(stats["a"] or 0, 1), "count": stats["c"]}


class ProviderReview(models.Model):
    """A passenger's rating of the driver / lift giver after a ride (tutoring and printing already have their own)."""

    reviewer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="given_provider_reviews")
    provider = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="received_provider_reviews")
    source = models.CharField(max_length=20)  # ride | scheduled_ride | peer_lift
    source_id = models.PositiveIntegerField()
    rating = models.PositiveSmallIntegerField()
    comment = models.CharField(max_length=255, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [models.UniqueConstraint(fields=["source", "source_id", "reviewer"], name="one_provider_review_per_ride")]


def warning_counts(kind, user_ids):
    """{user_id: {"warnings": upheld reports counting toward the next disabling, "pending": reports awaiting review}}."""
    from django.db.models import Count, Q

    rows = (
        ProfileReport.objects.filter(kind=kind, target_user_id__in=list(user_ids))
        .values("target_user_id")
        .annotate(
            warnings=Count("id", filter=Q(status=ProfileReport.Status.UPHELD, counted=True)),
            pending=Count("id", filter=Q(status=ProfileReport.Status.PENDING)),
        )
    )
    found = {r["target_user_id"]: {"warnings": r["warnings"], "pending": r["pending"]} for r in rows}
    return {uid: found.get(uid, {"warnings": 0, "pending": 0}) for uid in user_ids}
