from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from rest_framework import parsers, permissions
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from common.notifications import notify_admins

from .eligibility import can_report, report_eligibility_details, served_student
from .models import ProfileReport, ProviderReview, ReportEvidence, StudentReview, student_rating
from .ratings import RIDE_SOURCES

User = get_user_model()

MAX_FILES = 5
MAX_BYTES = 25 * 1024 * 1024
EXTENSIONS = (".pdf", ".jpg", ".jpeg", ".png")


def _target(request, source):
    try:
        return User.objects.filter(pk=int(source.get("target_user_id"))).first()
    except (TypeError, ValueError):
        return None


class ReportEligibilityView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        context_key = (request.query_params.get("context_key") or "").strip()[:64]
        ok, reason, already_reported, _ = report_eligibility_details(request.user, request.query_params.get("kind", ""), _target(request, request.query_params), context_key=context_key)
        return Response({"can_report": ok, "reason": reason, "already_reported": already_reported})



class ReportCreateView(APIView):
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [parsers.MultiPartParser, parsers.FormParser, parsers.JSONParser]

    def post(self, request):
        kind = request.data.get("kind", "")
        target = _target(request, request.data)
        context_key = (request.data.get("context_key") or "").strip()[:64]
        ok, reason, _, canonical_context_key = report_eligibility_details(request.user, kind, target, context_key=context_key)
        if not ok:
            raise ValidationError({"detail": reason})

        report_reason = request.data.get("reason", "")
        if report_reason not in ProfileReport.Reason.values:
            raise ValidationError({"reason": "Choose a reason for the report."})
        description = (request.data.get("description") or "").strip()
        if len(description) < 20:
            raise ValidationError({"description": "Please describe what happened (at least 20 characters)."})
        if len(description) > 2000:
            raise ValidationError({"description": "The description is too long (max 2000 characters)."})

        files = request.FILES.getlist("documents")
        if not files and kind != ProfileReport.Kind.STUDENT:  # proof is optional when a provider reports a student
            raise ValidationError({"documents": "Attach at least one screenshot or document as proof."})
        if len(files) > MAX_FILES:
            raise ValidationError({"documents": f"Attach at most {MAX_FILES} files."})
        for f in files:
            if not f.name.lower().endswith(EXTENSIONS):
                raise ValidationError({"documents": "Only PDF, JPG or PNG files are allowed."})
            if f.size > MAX_BYTES:
                raise ValidationError({"documents": "Each file must be 25MB or smaller."})

        try:
            with transaction.atomic():
                report = ProfileReport.objects.create(
                    kind=kind, reporter=request.user, target_user=target, reason=report_reason, description=description,
                    source=served_student(request.user, target)[0][0] if kind == ProfileReport.Kind.STUDENT else "",
                    context_key=canonical_context_key,
                )
                for f in files:
                    ReportEvidence.objects.create(report=report, file=f, title=f.name[:255])
        except IntegrityError:
            raise ValidationError({"detail": "Couldn't save your report. Please try again."})

        notify_admins(
            "New Profile Report - Review Needed",
            f"A {kind} profile was reported ({report.get_reason_display()}). Tap to review the proof.",
            sender=request.user,
            tab="reports",
        )
        return Response({"id": report.id, "status": report.status}, status=201)


class StudentReviewView(APIView):
    """A provider rates the student they served: POST {target_user_id, source, source_id, rating, comment}."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        student = _target(request, request.data)
        source, source_id = request.data.get("source"), request.data.get("source_id")
        try:
            rating, source_id = int(request.data.get("rating")), int(source_id)
        except (TypeError, ValueError):
            raise ValidationError({"detail": "Choose a rating from 1 to 5."})
        if not 1 <= rating <= 5:
            raise ValidationError({"detail": "Choose a rating from 1 to 5."})
        if student is None or student.pk == request.user.pk or (source, source_id) not in [
            (s, i) for s, i, _ in served_student(request.user, student)
        ]:
            raise ValidationError({"detail": "You can only rate a student after finishing a service with them."})
        _, created = StudentReview.objects.get_or_create(
            reviewer=request.user, student=student, source=source, source_id=source_id,
            defaults={"rating": rating, "comment": (request.data.get("comment") or "").strip()[:255]},
        )
        if not created:
            raise ValidationError({"detail": "You already rated this student for this service."})
        return Response({"rating": student_rating(student)}, status=201)


class ProviderReviewView(APIView):
    """A passenger rates the driver / lift giver after a ride: POST {target_user_id, source, source_id, rating, comment}."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        provider = _target(request, request.data)
        source = request.data.get("source")
        try:
            rating, source_id = int(request.data.get("rating")), int(request.data.get("source_id"))
        except (TypeError, ValueError):
            raise ValidationError({"detail": "Choose a rating from 1 to 5."})
        if not 1 <= rating <= 5:
            raise ValidationError({"detail": "Choose a rating from 1 to 5."})
        if (
            provider is None
            or provider.pk == request.user.pk
            or source not in RIDE_SOURCES
            or (source, source_id) not in [(s, i) for s, i, _ in served_student(provider, request.user)]
        ):
            raise ValidationError({"detail": "You can only rate a driver after a completed ride with them."})
        _, created = ProviderReview.objects.get_or_create(
            reviewer=request.user, source=source, source_id=source_id,
            defaults={"provider": provider, "rating": rating, "comment": (request.data.get("comment") or "").strip()[:255]},
        )
        if not created:
            raise ValidationError({"detail": "You already rated this ride."})
        return Response({"ok": True}, status=201)
