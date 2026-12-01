from django.conf import settings
from django.db.models import Avg, Count, Q
from django.utils import timezone
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.pagination import PageNumberPagination

from accounts.models import StudentRoster, User
from common.models import Department
from common.notifications import notify
from common.photos import photo_url
from apps.lost_and_found.models import ItemClaim, LostAndFoundItem
from apps.peer_tutoring.models import (
    AcademicCourse,
    SessionReview,
    SkillTopic,
    TutorProfile,
    TutoringSession,
)
from apps.resource_sharing.models import PublicResourceRequest, ResourceInterestRequest, ResourceListing

from .audit import audit


def is_platform_admin_user(user):
    """Admin is the DB role only (see User.is_admin); no email, staff or superuser shortcuts."""
    return bool(user and getattr(user, "is_authenticated", False) and getattr(user, "is_admin", False))


AUDIT_BODY_KEYS = ("id", "type", "target", "kind", "action", "decision")  # identifiers only, never values like passwords


class IsPlatformAdmin(permissions.BasePermission):
    """Allows access only to platform administrators; every state-changing call is audit-logged."""

    def has_permission(self, request, view):
        allowed = bool(request.user and request.user.is_authenticated and is_platform_admin_user(request.user))
        if allowed and request.method in ("POST", "PATCH", "PUT", "DELETE"):
            body = request.data if hasattr(request.data, "get") else {}
            meta = {f"req_{k}": body.get(k) for k in AUDIT_BODY_KEYS if isinstance(body.get(k), (str, int))}
            meta.update({f"req_{k}": v for k, v in request.query_params.items() if k in AUDIT_BODY_KEYS})
            audit(request, f"admin_{request.method.lower()}", path=request.path, **meta)
        return allowed


class AdminPendingSummaryView(APIView):
    """Returns counts of pending admin approval requests per module."""
    permission_classes = [IsPlatformAdmin]

    def get(self, request):
        from apps.library.models import LibraryProject, Note
        from apps.printing.models import PrinterProfile
        from apps.ondemand.models import RideProfile

        library_projects = LibraryProject.objects.filter(status=LibraryProject.Status.PENDING).count()
        library_notes = Note.objects.filter(status=LibraryProject.Status.PENDING).count()
        library = library_projects + library_notes
        printing_printers = PrinterProfile.objects.filter(is_approved=False, is_suspended=False).count()
        printing = printing_printers
        rides_profiles = RideProfile.objects.filter(role=RideProfile.Role.DRIVER, is_approved=False, is_suspended=False).count()
        rides = rides_profiles
        tutoring_tutors = TutorProfile.objects.filter(verification_status="pending").count()
        tutoring = tutoring_tutors
        from apps.reports.models import ProfileReport

        reports = ProfileReport.objects.filter(status=ProfileReport.Status.PENDING).count()
        total = library + printing + rides + tutoring + reports
        return Response({
            "total": total,
            "reports": reports,
            "library": library,
            "library_projects": library_projects,
            "library_notes": library_notes,
            "printing": printing,
            "printing_printers": printing_printers,
            "rides": rides,
            "rides_profiles": rides_profiles,
            "tutoring": tutoring,
            "tutoring_tutors": tutoring_tutors,
        })


class AdminReportsView(APIView):
    """Review queue for student reports against tutor / printer / driver profiles."""

    permission_classes = [IsPlatformAdmin]

    def get(self, request):
        from apps.reports.models import ProfileReport

        wanted = request.query_params.get("status", "pending")
        module = (request.query_params.get("module") or "all").strip().lower()
        base_qs = ProfileReport.objects.select_related("reporter", "target_user").prefetch_related("evidence")
        if wanted != "all":
            base_qs = base_qs.filter(status=wanted)

        module_filters = {
            "tutoring": Q(kind=ProfileReport.Kind.TUTOR) | Q(kind=ProfileReport.Kind.STUDENT, source="tutoring"),
            "printing": Q(kind=ProfileReport.Kind.PRINTER) | Q(kind=ProfileReport.Kind.STUDENT, source="printing"),
            "rides": Q(kind=ProfileReport.Kind.DRIVER) | Q(kind=ProfileReport.Kind.STUDENT, source__in=["ride", "scheduled_ride", "peer_lift"]),
            "lost_and_found": Q(kind=ProfileReport.Kind.LOST_AND_FOUND) | Q(kind=ProfileReport.Kind.STUDENT, source="lost_and_found"),
            "marketplace": Q(kind=ProfileReport.Kind.MARKETPLACE) | Q(kind=ProfileReport.Kind.STUDENT, source="marketplace"),
        }
        module_counts = {"all": base_qs.count()}
        for mod_key, mod_q in module_filters.items():
            module_counts[mod_key] = base_qs.filter(mod_q).count()

        qs = base_qs.filter(module_filters[module]) if module in module_filters else base_qs
        items = []
        for r in qs[:100]:
            strikes = ProfileReport.objects.filter(
                target_user=r.target_user, kind=r.kind, status=ProfileReport.Status.UPHELD, counted=True
            ).count()
            items.append({
                "id": r.id,
                "kind": r.kind,
                "source": r.source,
                "reason": r.get_reason_display(),
                "description": r.description,
                "status": r.status,
                "admin_note": r.admin_note,
                "created_at": r.created_at.isoformat(),
                "reporter_name": r.reporter.full_name if r.reporter else "Deleted user",
                "reporter_email": r.reporter.email if r.reporter else "",
                "target_name": r.target_user.full_name,
                "target_email": r.target_user.email,
                "target_strikes": strikes,
                "evidence": [
                    {"id": e.id, "title": e.title, "url": request.build_absolute_uri(e.file.url) if e.file.url.startswith("/") else e.file.url}
                    for e in r.evidence.all()
                ],
            })
        return Response({"results": items, "module_counts": module_counts})

    def patch(self, request):
        from apps.reports.models import ProfileReport
        from apps.reports.services import decide_report

        action = request.data.get("action")
        note = (request.data.get("note") or "").strip()
        if action not in ("uphold", "dismiss"):
            return Response({"error": "Invalid action"}, status=status.HTTP_400_BAD_REQUEST)
        if not note:
            return Response({"error": "A note is required"}, status=status.HTTP_400_BAD_REQUEST)
        report = ProfileReport.objects.select_related("reporter", "target_user").filter(id=request.data.get("id")).first()
        if report is None:
            return Response({"error": "Report not found"}, status=status.HTTP_404_NOT_FOUND)
        try:
            result = decide_report(report, action, note, request.user)
        except ValueError as exc:
            return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"message": "Decision saved", "result": result})


class AdminOverviewView(APIView):
    permission_classes = [IsPlatformAdmin]

    def get(self, request):
        total_students = User.objects.filter(role=User.Role.STUDENT).count()
        total_roster = StudentRoster.objects.count()
        
        # Marketplace stats
        active_listings = ResourceListing.objects.filter(status="active").count()
        total_listings = ResourceListing.objects.count()
        total_requests = PublicResourceRequest.objects.count()
        total_interests = ResourceInterestRequest.objects.count()

        # Lost & Found stats
        open_lost_found = LostAndFoundItem.objects.filter(status="open").count()
        total_lost_found = LostAndFoundItem.objects.count()
        total_claims = ItemClaim.objects.count()

        # Tutoring stats
        total_tutors = TutorProfile.objects.count()
        active_tutors = TutorProfile.objects.filter(is_active=True).count()
        total_sessions = TutoringSession.objects.count()
        completed_sessions = TutoringSession.objects.filter(status="completed").count()
        avg_rating = SessionReview.objects.aggregate(avg=Avg("rating"))["avg"] or 0.0
        total_reviews = SessionReview.objects.count()

        return Response({
            "metrics": {
                "total_students": total_students,
                "total_roster": total_roster,
                "active_listings": active_listings,
                "total_listings": total_listings,
                "total_requests": total_requests,
                "total_interests": total_interests,
                "open_lost_found": open_lost_found,
                "total_lost_found": total_lost_found,
                "total_claims": total_claims,
                "total_tutors": total_tutors,
                "active_tutors": active_tutors,
                "total_sessions": total_sessions,
                "completed_sessions": completed_sessions,
                "avg_rating": round(float(avg_rating), 1),
                "total_reviews": total_reviews,
            }
        })


class AdminMarketplaceView(APIView):
    permission_classes = [IsPlatformAdmin]

    def get(self, request):
        listings = ResourceListing.objects.select_related("owner").order_by("-created_at")
        requests = PublicResourceRequest.objects.select_related("requester").order_by("-created_at")

        listings_data = []
        for item in listings:
            listings_data.append({
                "id": item.id,
                "title": item.title,
                "category": item.category,
                "course": item.course,
                "condition": item.condition,
                "exchange_type": item.exchange_type,
                "price": str(item.price) if item.price is not None else None,
                "status": item.status,
                "description": item.description,
                "image": item.image.url if item.image else None,
                "owner_id": item.owner_id,
                "owner_email": item.owner.email,
                "owner_name": item.owner.full_name,
                "owner_roll_no": item.owner.roll_number,
                "created_at": item.created_at.isoformat(),
            })

        requests_data = []
        for req in requests:
            requests_data.append({
                "id": req.id,
                "title": req.title,
                "category": req.category,
                "course": req.course,
                "status": req.status,
                "description": req.description,
                "image": req.image.url if req.image else None,
                "requester_id": req.requester_id,
                "requester_email": req.requester.email,
                "requester_name": req.requester.full_name,
                "requester_roll_no": req.requester.roll_number,
                "created_at": req.created_at.isoformat(),
            })

        return Response({
            "listings": listings_data,
            "requests": requests_data,
        })

    def patch(self, request):
        item_type = request.data.get("type", "listing")
        item_id = request.data.get("id")
        if not item_id:
            return Response({"error": "ID is required"}, status=status.HTTP_400_BAD_REQUEST)

        if item_type == "listing":
            try:
                listing = ResourceListing.objects.get(id=item_id)
            except ResourceListing.DoesNotExist:
                return Response({"error": "Listing not found"}, status=status.HTTP_404_NOT_FOUND)

            for field in ["title", "category", "course", "condition", "exchange_type", "price", "status", "description"]:
                if field in request.data:
                    setattr(listing, field, request.data[field])
            listing.save()
            return Response({"message": "Listing updated successfully", "id": listing.id, "status": listing.status})

        elif item_type == "request":
            try:
                req = PublicResourceRequest.objects.get(id=item_id)
            except PublicResourceRequest.DoesNotExist:
                return Response({"error": "Request not found"}, status=status.HTTP_404_NOT_FOUND)

            for field in ["title", "category", "course", "status", "description"]:
                if field in request.data:
                    setattr(req, field, request.data[field])
            req.save()
            return Response({"message": "Request updated successfully", "id": req.id, "status": req.status})

        return Response({"error": "Invalid item type"}, status=status.HTTP_400_BAD_REQUEST)

    def delete(self, request):
        item_type = request.query_params.get("type", "listing")
        item_id = request.query_params.get("id")
        if not item_id:
            return Response({"error": "ID is required"}, status=status.HTTP_400_BAD_REQUEST)

        if item_type == "listing":
            ResourceListing.objects.filter(id=item_id).delete()
            return Response({"message": "Listing deleted successfully"})
        elif item_type == "request":
            PublicResourceRequest.objects.filter(id=item_id).delete()
            return Response({"message": "Request deleted successfully"})

        return Response({"error": "Invalid item type"}, status=status.HTTP_400_BAD_REQUEST)


class AdminLostFoundView(APIView):
    permission_classes = [IsPlatformAdmin]

    def get(self, request):
        items = (
            LostAndFoundItem.objects.select_related("poster")
            .annotate(claims_count_annotated=Count("claims"))
            .order_by("-created_at")
        )
        items_data = []
        for item in items:
            items_data.append({
                "id": item.id,
                "item_type": item.post_type,
                "title": item.title,
                "category": item.category,
                "location": item.location,
                "status": item.status,
                "description": item.description,
                "primary_image": item.image.url if item.image else None,
                "posted_by_id": item.poster_id,
                "posted_by_email": item.poster.email,
                "posted_by_name": item.poster.full_name,
                "posted_by_roll_no": item.poster.roll_number,
                "claims_count": item.claims_count_annotated,
                "created_at": item.created_at.isoformat(),
            })

        return Response({"items": items_data})

    def patch(self, request):
        item_id = request.data.get("id")
        if not item_id:
            return Response({"error": "ID is required"}, status=status.HTTP_400_BAD_REQUEST)

        try:
            item = LostAndFoundItem.objects.get(id=item_id)
        except LostAndFoundItem.DoesNotExist:
            return Response({"error": "Item not found"}, status=status.HTTP_404_NOT_FOUND)

        for field in ["title", "category", "location", "status", "description", "post_type"]:
            if field in request.data:
                setattr(item, field, request.data[field])
        item.save()
        return Response({"message": "Item updated successfully", "id": item.id, "status": item.status})

    def delete(self, request):
        item_id = request.query_params.get("id")
        if not item_id:
            return Response({"error": "ID is required"}, status=status.HTTP_400_BAD_REQUEST)

        LostAndFoundItem.objects.filter(id=item_id).delete()
        return Response({"message": "Lost & Found item deleted successfully"})


class AdminTutoringView(APIView):
    permission_classes = [IsPlatformAdmin]

    def get(self, request):
        tutors = TutorProfile.objects.select_related("user").prefetch_related("documents").order_by("-average_rating")
        sessions = TutoringSession.objects.select_related("tutor", "learner").order_by("-scheduled_at")
        reviews = SessionReview.objects.select_related("reviewer", "tutor", "session").order_by("-created_at")

        from apps.reports.models import warning_counts
        from apps.reports.ratings import ratings_map

        tutors = list(tutors)
        warns = warning_counts("tutor", [t.user_id for t in tutors])
        tutors_data = []
        for t in tutors:
            tutors_data.append({
                "warnings": warns[t.user_id]["warnings"],
                "pending_reports": warns[t.user_id]["pending"],
                "id": t.id,
                "user_id": t.user_id,
                "email": t.user.email,
                "name": t.user.full_name,
                "photo": photo_url(t, request),
                "roll_no": t.user.roll_number,
                "department": t.user.department,
                "subjects": t.subjects,
                "hourly_rate": str(t.hourly_fee) if t.hourly_fee is not None else None,
                "rating_avg": float(t.average_rating),
                "rating_count": t.total_reviews,
                "is_active": t.is_active,
                "is_approved": t.is_approved,
                "verification_status": t.verification_status,
                "admin_suspended": t.admin_suspended,
                "suspension_reason": t.suspension_reason,
                "rejection_reason": t.rejection_reason,
                "headline": t.headline,
                "bio": t.bio,
                "proof_links": t.proof_links,
                "documents": [
                    {"id": d.id, "title": d.title, "url": request.build_absolute_uri(d.file.url) if d.file.url.startswith("/") else d.file.url}
                    for d in t.documents.all()
                ],
            })

        sessions = list(sessions)
        session_ratings = ratings_map("tutoring", [s.id for s in sessions if s.status == "completed"])
        sessions_data = []
        for s in sessions:
            sessions_data.append({
                "ratings": session_ratings.get(s.id, []),
                "id": s.id,
                "subject": s.subject_or_skill,
                "tutor_name": s.tutor.full_name,
                "tutor_email": s.tutor.email,
                "learner_name": s.learner.full_name,
                "learner_email": s.learner.email,
                "scheduled_at": s.scheduled_at.isoformat(),
                "duration_minutes": s.duration_minutes,
                "meeting_mode": s.meeting_mode,
                "meeting_link": s.meeting_link,
                "location_or_link": s.location_or_link,
                "started_at": s.started_at.isoformat() if s.started_at else None,
                "status": s.status,
            })

        reviews_data = []
        for r in reviews:
            reviews_data.append({
                "id": r.id,
                "session_id": r.session_id,
                "reviewer_name": r.reviewer.full_name,
                "reviewer_email": r.reviewer.email,
                "tutor_name": r.tutor.full_name,
                "rating": r.rating,
                "comment": r.comment,
                "created_at": r.created_at.isoformat(),
            })

        return Response({
            "tutors": tutors_data,
            "sessions": sessions_data,
            "reviews": reviews_data,
        })

    def patch(self, request):
        target = request.data.get("target", "tutor")
        target_id = request.data.get("id")
        if not target_id:
            return Response({"error": "ID is required"}, status=status.HTTP_400_BAD_REQUEST)

        if target == "tutor":
            try:
                tutor = TutorProfile.objects.get(id=target_id)
            except TutorProfile.DoesNotExist:
                return Response({"error": "Tutor profile not found"}, status=status.HTTP_404_NOT_FOUND)

            decision = request.data.get("decision")
            if decision in ("approve", "reject"):
                reason = (request.data.get("reason") or "").strip()
                if decision == "reject" and not reason:
                    return Response({"error": "A rejection reason is required"}, status=status.HTTP_400_BAD_REQUEST)
                approved = decision == "approve"
                tutor.verification_status = "approved" if approved else "rejected"
                tutor.is_approved = approved
                tutor.rejection_reason = "" if approved else reason
                if approved and tutor.admin_suspended:
                    tutor.admin_suspended = False
                    tutor.is_active = True
                    tutor.suspension_reason = ""
                    tutor.suspended_at = None
                    tutor.suspension_lifted_at = timezone.now()
                tutor.reviewed_by = request.user if isinstance(request.user, User) else None
                tutor.reviewed_at = timezone.now()
                tutor.save()
                notify(
                    tutor.user,
                    "Your tutor application was approved. You can now offer sessions."
                    if approved
                    else f"Your tutor application was rejected: {reason} You cannot reapply once rejected; only an administrator can enable your tutor profile.",
                    target=tutor,
                )
                return Response({"message": "Decision saved", "id": tutor.id, "verification_status": tutor.verification_status, "is_approved": tutor.is_approved})

            if decision in ("suspend", "unsuspend"):
                from apps.peer_tutoring.cleanup import cancel_upcoming_tutor_sessions
                from apps.notifications.models import create_user_notification

                if decision == "suspend":
                    if not tutor.is_approved:
                        return Response({"error": "Only an approved tutor can be disabled"}, status=status.HTTP_400_BAD_REQUEST)
                    reason = (request.data.get("reason") or "").strip()
                    if not reason:
                        return Response({"error": "A reason is required to disable a tutor"}, status=status.HTTP_400_BAD_REQUEST)
                    tutor.is_active, tutor.admin_suspended = False, True
                    tutor.suspension_reason, tutor.suspended_at = reason, timezone.now()
                    tutor.save()
                    cancel_upcoming_tutor_sessions(tutor.user, "their tutor profile was disabled")
                    title, message = "Your tutor profile was disabled", f"An administrator disabled your tutor profile: {reason}"
                else:
                    tutor.is_active, tutor.admin_suspended = True, False
                    tutor.suspension_reason, tutor.suspended_at = "", None
                    tutor.suspension_lifted_at = timezone.now()
                    tutor.save()
                    title, message = "Your tutor profile is active again", "An administrator re-enabled your tutor profile."
                create_user_notification(
                    recipient=tutor.user, title=title, message=message, priority="high",
                    sender=request.user, category="general", action_url="/(app)/tutoring/setup",
                    requires_ack=(decision == "suspend"),
                )
                return Response({"message": "Tutor updated successfully", "id": tutor.id, "is_active": tutor.is_active,
                                 "admin_suspended": tutor.admin_suspended, "suspension_reason": tutor.suspension_reason})

            if "is_active" in request.data:
                if tutor.admin_suspended:
                    return Response({"error": "This tutor is disabled. Use Re-enable to enable it again."}, status=status.HTTP_400_BAD_REQUEST)
                tutor.is_active = bool(request.data["is_active"])
            if "is_approved" in request.data:
                tutor.is_approved = bool(request.data["is_approved"])
                tutor.verification_status = "approved" if tutor.is_approved else "pending"
                notify(
                    tutor.user,
                    f"Your peer tutor profile approval was {'granted' if tutor.is_approved else 'revoked'} by an administrator.",
                    target=tutor,
                )
            if "subjects" in request.data:
                tutor.subjects = request.data["subjects"]
            if "hourly_fee" in request.data:
                tutor.hourly_fee = request.data["hourly_fee"]
            tutor.save()
            return Response({"message": "Tutor updated successfully", "id": tutor.id, "is_active": tutor.is_active, "is_approved": tutor.is_approved})

        elif target == "session":
            try:
                session = TutoringSession.objects.get(id=target_id)
            except TutoringSession.DoesNotExist:
                return Response({"error": "Session not found"}, status=status.HTTP_404_NOT_FOUND)

            if "status" in request.data:
                if request.data["status"] not in TutoringSession.Status.values:
                    return Response({"error": "Invalid session status"}, status=status.HTTP_400_BAD_REQUEST)
                session.status = request.data["status"]
                session.save()
            return Response({"message": "Session status updated", "id": session.id, "status": session.status})

        return Response({"error": "Invalid target type"}, status=status.HTTP_400_BAD_REQUEST)

    def delete(self, request):
        target = request.query_params.get("target", "review")
        target_id = request.query_params.get("id")
        if not target_id:
            return Response({"error": "ID is required"}, status=status.HTTP_400_BAD_REQUEST)

        if target == "review":
            review = SessionReview.objects.filter(id=target_id).first()
            if review:
                tutor_user = review.tutor
                review.delete()
                # Recalculate average rating for tutor profile
                tutor_profile = getattr(tutor_user, "tutor_profile", None)
                if tutor_profile:
                    reviews = SessionReview.objects.filter(tutor=tutor_user)
                    tutor_profile.total_reviews = reviews.count()
                    tutor_profile.average_rating = reviews.aggregate(avg=Avg("rating"))["avg"] or 0.0
                    tutor_profile.save()
                return Response({"message": "Review deleted and tutor rating recalculated"})
            return Response({"error": "Review not found"}, status=status.HTTP_404_NOT_FOUND)

        elif target == "session":
            TutoringSession.objects.filter(id=target_id).delete()
            return Response({"message": "Session deleted successfully"})

        return Response({"error": "Invalid target type"}, status=status.HTTP_400_BAD_REQUEST)


class AdminUsersView(APIView):
    permission_classes = [IsPlatformAdmin]

    def get(self, request):
        users = User.objects.filter(role=User.Role.STUDENT).order_by("-created_at")
        users_data = []
        from .alumni import get_student_graduation_info, next_extension_session, next_summer_session

        summer_session = next_summer_session()
        for u in users:
            grad = get_student_graduation_info(u)
            users_data.append({
                "id": u.id,
                "email": u.email,
                "full_name": u.full_name,
                "roll_no": u.roll_number,
                "department": u.department,
                "role": u.role,
                "is_active": u.is_active,
                "is_staff": u.is_staff,
                "is_admin": is_platform_admin_user(u),
                "is_email_verified": u.is_email_verified,
                "enrollment_session": grad["enrollment_session"],
                "degree_type": grad["degree_type"],
                "valid_until_session": grad["valid_until_session"],
                "active_until_session": grad["active_until_session"],
                "is_alumni": grad["is_alumni"],
                "next_extension_session": next_extension_session(u),
                "next_summer_session": summer_session,
                "created_at": u.created_at.isoformat(),
            })

        return Response({"users": users_data})

    def patch(self, request):
        user_id = request.data.get("id")
        if not user_id:
            return Response({"error": "User ID is required"}, status=status.HTTP_400_BAD_REQUEST)

        try:
            target_user = User.objects.get(id=user_id)
        except User.DoesNotExist:
            return Response({"error": "User not found"}, status=status.HTTP_404_NOT_FOUND)

        if "role" in request.data:
            return Response({"error": "Roles cannot be changed from the app."}, status=status.HTTP_403_FORBIDDEN)
        if target_user.role == User.Role.ADMIN:
            return Response({"error": "Administrator accounts cannot be edited here."}, status=status.HTTP_403_FORBIDDEN)

        from .alumni import format_session, get_student_graduation_info, next_extension_session, next_summer_session, parse_session

        from .alumni_notices import notify_access_extended

        valid_before = get_student_graduation_info(target_user)["valid_until_session"]
        changes = sorted(k for k in ("is_active", "is_email_verified", "new_password", "active_until_session", "extend_semester", "extend_summer") if k in request.data)
        if request.data.get("extend_semester") or request.data.get("extend_summer"):
            # One field holds the single active extension, so either choice replaces the other.
            target_user.active_until_session = (
                next_summer_session() if request.data.get("extend_summer") else next_extension_session(target_user)
            )
            target_user.is_active = True
            target_user.disabled_reason = ""
        elif "active_until_session" in request.data:
            raw_sess = str(request.data.get("active_until_session") or "").strip()
            if not raw_sess:
                target_user.active_until_session = ""
            else:
                parsed = parse_session(raw_sess)
                if not parsed:
                    return Response({"error": "Invalid session format. Use e.g. SP27 or FA27."}, status=status.HTTP_400_BAD_REQUEST)
                target_user.active_until_session = format_session(parsed)
                target_user.is_active = True
                target_user.disabled_reason = ""
        if "is_active" in request.data:
            target_user.is_active = bool(request.data["is_active"])
            if target_user.is_active:
                target_user.disabled_reason = ""  # re-enabled: login works again
        if "is_email_verified" in request.data:
            target_user.is_email_verified = bool(request.data["is_email_verified"])
        if "new_password" in request.data:
            new_pw = str(request.data.get("new_password") or "")
            if len(new_pw) < 8:
                return Response({"error": "Password must be at least 8 characters long"}, status=status.HTTP_400_BAD_REQUEST)
            target_user.set_password(new_pw)
            target_user.session_version += 1

        if "is_active" in request.data and not target_user.is_active:
            target_user.session_version += 1
        target_user.save()
        audit(request, "user_updated", target=target_user, fields=changes)
        grad = get_student_graduation_info(target_user)
        notify_access_extended(target_user, valid_before, grad["valid_until_session"])
        return Response({
            "message": "User updated successfully",
            "id": target_user.id,
            "is_active": target_user.is_active,
            "role": target_user.role,
            "valid_until_session": grad["valid_until_session"],
            "active_until_session": grad["active_until_session"],
            "is_alumni": grad["is_alumni"],
            "next_extension_session": next_extension_session(target_user),
            "next_summer_session": next_summer_session(),
        })

    def delete(self, request):
        user_id = request.query_params.get("id") or request.data.get("id")
        if not user_id:
            return Response({"error": "User ID is required"}, status=status.HTTP_400_BAD_REQUEST)

        try:
            target_user = User.objects.get(id=user_id)
        except User.DoesNotExist:
            return Response({"error": "User not found"}, status=status.HTTP_404_NOT_FOUND)

        if target_user.role == User.Role.ADMIN:
            return Response({"error": "The administrator account cannot be deleted here."}, status=status.HTTP_403_FORBIDDEN)

        audit(request, "user_deleted", target=target_user, email=target_user.email)
        target_user.delete()
        return Response({"message": "User account deleted successfully"})


class AdminCatalogView(APIView):
    """Provides full CRUD controls for academic courses, skill topics, and departments."""
    permission_classes = [IsPlatformAdmin]

    def get(self, request):
        departments = Department.objects.order_by("name")
        courses = AcademicCourse.objects.select_related("department").order_by("department__name", "code")
        skills = SkillTopic.objects.order_by("category", "name")

        return Response({
            "departments": [
                {"id": d.id, "name": d.name, "short_name": d.short_name}
                for d in departments
            ],
            "courses": [
                {
                    "id": c.id,
                    "code": c.code,
                    "title": c.title,
                    "department_id": c.department_id,
                    "department_name": c.department.name if c.department else "",
                    "department_short_name": c.department.short_name if c.department else "",
                    "description": c.description,
                    "is_active": c.is_active,
                }
                for c in courses
            ],
            "skills": [
                {
                    "id": s.id,
                    "name": s.name,
                    "category": s.category,
                    "is_active": s.is_active,
                }
                for s in skills
            ],
        })

    def post(self, request):
        item_type = request.data.get("type")
        if item_type == "department":
            name = (request.data.get("name") or "").strip()
            short_name = (request.data.get("short_name") or "").strip()
            if not name:
                return Response({"error": "Department name is required"}, status=status.HTTP_400_BAD_REQUEST)
            dept = Department.objects.create(name=name, short_name=short_name)
            return Response({"message": "Department created successfully", "id": dept.id}, status=status.HTTP_201_CREATED)

        elif item_type == "course":
            code = (request.data.get("code") or "").strip()
            title = (request.data.get("title") or "").strip()
            department_id = request.data.get("department_id")
            description = (request.data.get("description") or "").strip()
            if not code or not title or not department_id:
                return Response({"error": "Code, title, and department are required"}, status=status.HTTP_400_BAD_REQUEST)

            try:
                dept = Department.objects.get(id=department_id)
            except Department.DoesNotExist:
                return Response({"error": "Selected department not found"}, status=status.HTTP_404_NOT_FOUND)

            course = AcademicCourse.objects.create(
                code=code,
                title=title,
                department=dept,
                description=description,
                is_active=request.data.get("is_active", True),
            )
            return Response({"message": "Course created successfully", "id": course.id}, status=status.HTTP_201_CREATED)

        elif item_type == "skill":
            name = (request.data.get("name") or "").strip()
            category = (request.data.get("category") or "").strip()
            if not name or not category:
                return Response({"error": "Skill name and category are required"}, status=status.HTTP_400_BAD_REQUEST)
            skill = SkillTopic.objects.create(
                name=name,
                category=category,
                is_active=request.data.get("is_active", True),
            )
            return Response({"message": "Skill topic created successfully", "id": skill.id}, status=status.HTTP_201_CREATED)

        return Response({"error": "Invalid catalog type"}, status=status.HTTP_400_BAD_REQUEST)

    def patch(self, request):
        item_type = request.data.get("type")
        item_id = request.data.get("id")
        if not item_id or not item_type:
            return Response({"error": "Type and ID are required"}, status=status.HTTP_400_BAD_REQUEST)

        if item_type == "department":
            try:
                dept = Department.objects.get(id=item_id)
            except Department.DoesNotExist:
                return Response({"error": "Department not found"}, status=status.HTTP_404_NOT_FOUND)

            if "name" in request.data:
                dept.name = request.data["name"].strip()
            if "short_name" in request.data:
                dept.short_name = request.data["short_name"].strip()
            dept.save()
            return Response({"message": "Department updated successfully", "id": dept.id})

        elif item_type == "course":
            try:
                course = AcademicCourse.objects.get(id=item_id)
            except AcademicCourse.DoesNotExist:
                return Response({"error": "Course not found"}, status=status.HTTP_404_NOT_FOUND)

            if "code" in request.data:
                course.code = request.data["code"].strip()
            if "title" in request.data:
                course.title = request.data["title"].strip()
            if "department_id" in request.data:
                course.department_id = request.data["department_id"]
            if "description" in request.data:
                course.description = request.data["description"]
            if "is_active" in request.data:
                course.is_active = bool(request.data["is_active"])
            course.save()
            return Response({"message": "Course updated successfully", "id": course.id})

        elif item_type == "skill":
            try:
                skill = SkillTopic.objects.get(id=item_id)
            except SkillTopic.DoesNotExist:
                return Response({"error": "Skill not found"}, status=status.HTTP_404_NOT_FOUND)

            if "name" in request.data:
                skill.name = request.data["name"].strip()
            if "category" in request.data:
                skill.category = request.data["category"].strip()
            if "is_active" in request.data:
                skill.is_active = bool(request.data["is_active"])
            skill.save()
            return Response({"message": "Skill updated successfully", "id": skill.id})

        return Response({"error": "Invalid catalog type"}, status=status.HTTP_400_BAD_REQUEST)

    def delete(self, request):
        item_type = request.query_params.get("type")
        item_id = request.query_params.get("id")
        if not item_id or not item_type:
            return Response({"error": "Type and ID are required"}, status=status.HTTP_400_BAD_REQUEST)

        if item_type == "department":
            Department.objects.filter(id=item_id).delete()
            return Response({"message": "Department deleted successfully"})
        elif item_type == "course":
            AcademicCourse.objects.filter(id=item_id).delete()
            return Response({"message": "Course deleted successfully"})
        elif item_type == "skill":
            SkillTopic.objects.filter(id=item_id).delete()
            return Response({"message": "Skill deleted successfully"})

        return Response({"error": "Invalid catalog type"}, status=status.HTTP_400_BAD_REQUEST)



class AdminAuditLogView(APIView):
    """Read-only audit trail; there is intentionally no write/delete endpoint."""

    permission_classes = [IsPlatformAdmin]

    def get(self, request):
        from .models import AuditLog

        qs = AuditLog.objects.all()
        action = request.query_params.get("action", "").strip()
        if action:
            qs = qs.filter(action__icontains=action)
        paginator = PageNumberPagination()
        paginator.page_size = 30
        page = paginator.paginate_queryset(qs, request)
        rows = [
            {
                "id": e.id,
                "action": e.action,
                "actor_email": e.actor_email,
                "target": f"{e.target_type} #{e.target_id}" if e.target_type else "",
                "ip_address": e.ip_address,
                "metadata": e.metadata,
                "created_at": e.created_at.isoformat(),
            }
            for e in page
        ]
        return paginator.get_paginated_response(rows)


class AdminChangePasswordView(APIView):
    """Allows the signed-in admin to change their password directly in the standalone admin_accounts table."""

    permission_classes = [IsPlatformAdmin]

    def post(self, request):
        from .auth import issue_admin_tokens
        from .models import AdminAccount

        current_password = str(request.data.get("current_password") or "")
        new_password = str(request.data.get("new_password") or "")
        if not current_password or not new_password:
            return Response({"error": "Current password and new password are required."}, status=status.HTTP_400_BAD_REQUEST)
        if not request.user.check_password(current_password):
            return Response({"error": "Current password is incorrect."}, status=status.HTTP_400_BAD_REQUEST)
        if len(new_password) < 8:
            return Response({"error": "New password must be at least 8 characters long."}, status=status.HTTP_400_BAD_REQUEST)

        admin_acc = request.user
        if not isinstance(admin_acc, AdminAccount):
            admin_acc = AdminAccount.objects.filter(email__iexact=request.user.email).first()
            if admin_acc is None:
                return Response({"error": "Admin account record not found."}, status=status.HTTP_404_NOT_FOUND)

        admin_acc.set_password(new_password)
        admin_acc.session_version += 1
        admin_acc.password_updated_at = timezone.now()
        admin_acc.save(update_fields=["password", "session_version", "password_updated_at", "updated_at"])
        audit(request, "admin_password_changed", target=admin_acc)

        refresh, access = issue_admin_tokens(admin_acc)
        return Response({
            "message": "Admin password updated successfully.",
            "access": str(access),
            "refresh": str(refresh),
        })
