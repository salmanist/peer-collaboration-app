from datetime import timedelta
from decimal import Decimal
from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.db import transaction
from django.db.models import Avg, Count, Q
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django_filters.rest_framework import DjangoFilterBackend
from rest_framework import filters, generics, parsers, permissions
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .meeting_links import MESSAGE as MEETING_LINK_MESSAGE, clean_meeting_link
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
from apps.notifications.models import create_user_notification
from common.notifications import notify_admins
from .cleanup import cancel_upcoming_tutor_sessions
from .permissions import IsCollaborationCreator, IsProfileOwner, IsSessionParticipant
from .serializers import (
    AcademicCourseSerializer,
    CollaborationRequestSerializer,
    SessionReviewSerializer,
    SkillTopicSerializer,
    TutorProfileSerializer,
    TutoringChatMessageSerializer,
    TutoringSessionSerializer,
    TutoringSessionStatusSerializer,
)


import math

from .lifecycle import auto_complete_expired_sessions, earliest_end_time, start_window  # noqa: E402


def save_proof_files(profile, request):
    for f in request.FILES.getlist("documents"):
        TutorProofDocument.objects.create(profile=profile, file=f, title=f.name[:255])


def resubmit_for_review(profile, request):
    """Any edit by the tutor sends the profile back to the admin queue (rejected or approved -> pending)
    and always notifies admins, even if it was already pending."""
    was_pending = profile.verification_status == TutorProfile.VerificationStatus.PENDING
    if not was_pending:
        profile.verification_status = TutorProfile.VerificationStatus.PENDING
        profile.rejection_reason = ""
        profile.is_approved = False
        profile.save(update_fields=["verification_status", "rejection_reason", "is_approved", "updated_at"])
    who = request.user.full_name or request.user.email
    if profile.admin_suspended:
        reason_note = f" (previously disabled: {profile.suspension_reason})" if profile.suspension_reason else " (previously disabled by admin)"
        title = "Disabled Tutor Reapplied - Review Needed"
        msg = f"{who}{reason_note} reapplied for tutor approval. Tap to review."
    else:
        title = "Tutor Application Updated - Review Needed" if was_pending else "Tutor Profile Updated - Review Needed"
        msg = f"{who} updated their tutor {'application' if was_pending else 'profile and needs re-approval'}. Tap to review."
    notify_admins(
        title,
        msg,
        sender=request.user,
        tab="tutoring",
        sub="tutors",
    )


class TutorProfileListCreateView(generics.ListCreateAPIView):
    serializer_class = TutorProfileSerializer
    parser_classes = [parsers.MultiPartParser, parsers.FormParser, parsers.JSONParser]
    permission_classes = [permissions.IsAuthenticated]
    filter_backends = [DjangoFilterBackend, filters.SearchFilter, filters.OrderingFilter]
    filterset_fields = {
        "is_free": ["exact"],
        "is_active": ["exact"],
    }
    search_fields = ["user__email", "headline", "bio", "subjects", "skills"]
    ordering_fields = ["average_rating", "total_reviews", "created_at"]
    ordering = ["-average_rating", "-total_reviews"]

    def get_queryset(self):
        # You never see yourself in the list of tutors to book.
        qs = TutorProfile.objects.select_related("user").filter(is_active=True, is_approved=True).exclude(user=self.request.user)

        profile_type = self.request.query_params.get("profile_type")
        if profile_type == "tutor":
            qs = qs.filter(profile_type__in=[TutorProfile.ProfileType.TUTOR, TutorProfile.ProfileType.BOTH])
        elif profile_type == "mentor":
            qs = qs.filter(profile_type__in=[TutorProfile.ProfileType.MENTOR, TutorProfile.ProfileType.BOTH])

        subject_query = self.request.query_params.get("subject")
        skill_query = self.request.query_params.get("skill")
        if subject_query:
            clean_sub = subject_query.strip()
            terms = [clean_sub]
            if "OOP" in clean_sub or "Object Oriented" in clean_sub:
                terms.extend(["OOP", "Object Oriented", "Object Oriented Programming", "Object Oriented Programming (OOP)"])
            if "DSA" in clean_sub or "Data Structures" in clean_sub:
                terms.extend(["DSA", "Data Structures", "Algorithms", "Data Structures & Algorithms"])

            sub_q = Q()
            for t in set(terms):
                sub_q |= Q(subjects__icontains=t) | Q(headline__icontains=t) | Q(bio__icontains=t)
            qs = qs.filter(sub_q)

        if skill_query:
            clean_skill = skill_query.strip()
            terms = [clean_skill]
            if "/" in clean_skill:
                terms.extend([part.strip() for part in clean_skill.split("/") if part.strip()])
            if "(" in clean_skill:
                terms.append(clean_skill.split("(")[0].strip())

            skill_q = Q()
            for t in set(terms):
                skill_q |= Q(skills__icontains=t) | Q(headline__icontains=t) | Q(bio__icontains=t)
            qs = qs.filter(skill_q)
        return qs

    def list(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset())

        page = self.paginate_queryset(queryset)
        items = page if page is not None else list(queryset)

        # Batch fetch recent reviews with select_related("reviewer") in 1 single join query
        tutor_user_ids = [p.user_id for p in items]
        recent_reviews_by_tutor = {}
        if tutor_user_ids:
            reviews = (
                SessionReview.objects.filter(tutor_id__in=tutor_user_ids)
                .select_related("reviewer")
                .order_by("-created_at")
            )
            for rev in reviews:
                if rev.tutor_id not in recent_reviews_by_tutor:
                    recent_reviews_by_tutor[rev.tutor_id] = []
                if len(recent_reviews_by_tutor[rev.tutor_id]) < 3:
                    recent_reviews_by_tutor[rev.tutor_id].append(rev)

        serializer = self.get_serializer(
            items,
            many=True,
            context={**self.get_serializer_context(), "recent_reviews_by_tutor": recent_reviews_by_tutor},
        )
        if page is not None:
            return self.get_paginated_response(serializer.data)
        return Response(serializer.data)

    def perform_create(self, serializer):
        if TutorProfile.objects.filter(user=self.request.user).exists():
            raise ValidationError({"detail": "You already have a tutor/mentor profile. Use update instead."})
        profile = serializer.save(user=self.request.user)
        save_proof_files(profile, self.request)
        notify_admins(
            "New Tutor Request in Admin Center",
            f"{self.request.user.full_name or self.request.user.email} applied to become a peer tutor. Tap to review.",
            sender=self.request.user,
            tab="tutoring",
            sub="tutors",
        )


class TutorProfileDetailView(generics.RetrieveUpdateAPIView):
    serializer_class = TutorProfileSerializer
    parser_classes = [parsers.MultiPartParser, parsers.FormParser, parsers.JSONParser]
    permission_classes = [permissions.IsAuthenticated]
    queryset = TutorProfile.objects.select_related("user").all()

    def check_object_permissions(self, request, obj):
        super().check_object_permissions(request, obj)
        if request.method in ["PUT", "PATCH"] and obj.user_id != request.user.id:
            raise PermissionDenied("You can only edit your own tutor profile.")

    def perform_update(self, serializer):
        profile = serializer.save()
        save_proof_files(profile, self.request)
        resubmit_for_review(profile, self.request)


class TutorProofDocumentDeleteView(APIView):
    """Owner removes one of their submitted certificates; counts as an edit, so the profile goes back to review."""

    permission_classes = [permissions.IsAuthenticated]

    def delete(self, request, pk):
        doc = get_object_or_404(TutorProofDocument.objects.select_related("profile"), pk=pk, profile__user=request.user)
        profile = doc.profile
        if profile.verification_status == TutorProfile.VerificationStatus.REJECTED:
            raise ValidationError({"detail": "You cannot reapply because an administrator has already rejected your application. Only an administrator can enable your tutor profile."})
        # Allow deleting any certificate (even the last one); saving the profile enforces >= 1 certificate.

        doc.file.delete(save=False)
        doc.delete()
        resubmit_for_review(profile, request)
        return Response(status=204)


class MyTutorProfileView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = TutorProfileSerializer
    parser_classes = [parsers.MultiPartParser, parsers.FormParser, parsers.JSONParser]
    permission_classes = [permissions.IsAuthenticated]

    def get_object(self):
        profile = TutorProfile.objects.select_related("user").filter(user=self.request.user).first()
        if profile is None:
            raise Http404("You have not set up a tutor profile yet.")
        return profile

    def perform_update(self, serializer):
        profile = serializer.save()
        save_proof_files(profile, self.request)
        resubmit_for_review(profile, self.request)

    def perform_destroy(self, instance):
        """Stop being a tutor: the profile (and its rating summary) is deleted and the student goes back to
        a plain learner. Upcoming sessions they were due to teach are cancelled and the learners told;
        finished sessions and the reviews people left stay as history."""
        user = self.request.user
        if instance.verification_status == TutorProfile.VerificationStatus.REJECTED:
            raise ValidationError({"detail": "You cannot delete a rejected tutor application to reapply. Only an administrator can enable your tutor profile."})
        with transaction.atomic():
            cancel_upcoming_tutor_sessions(user, "they stopped being a tutor")
            instance.delete()


class TutoringSessionListCreateView(generics.ListCreateAPIView):
    serializer_class = TutoringSessionSerializer
    permission_classes = [permissions.IsAuthenticated]
    filter_backends = [DjangoFilterBackend, filters.OrderingFilter]
    filterset_fields = ["status", "session_type", "meeting_mode"]
    ordering_fields = ["scheduled_at", "created_at"]
    ordering = ["-scheduled_at"]

    def get_queryset(self):
        auto_complete_expired_sessions()
        role_filter = self.request.query_params.get("role")
        user = self.request.user
        if role_filter == "tutor":
            has_active_profile = TutorProfile.objects.filter(user=user, is_active=True, is_approved=True).exists()
            if not has_active_profile:
                return TutoringSession.objects.none()
            return TutoringSession.objects.select_related("tutor", "learner", "review").filter(tutor=user)
        if role_filter == "learner":
            return TutoringSession.objects.select_related("tutor", "learner", "review").filter(learner=user)
        return TutoringSession.objects.select_related("tutor", "learner", "review").filter(
            Q(tutor=user) | Q(learner=user)
        )

    def perform_create(self, serializer):
        tutor_id = self.request.data.get("tutor_id")
        if not tutor_id:
            raise ValidationError({"tutor_id": "Tutor ID is required."})
        if int(tutor_id) == self.request.user.id:
            raise ValidationError({"detail": "You cannot book a tutoring session with yourself."})

        if not TutorProfile.objects.filter(user_id=tutor_id, is_active=True, is_approved=True).exists():
            raise ValidationError({"detail": "This tutor is not currently approved or active."})
        session = serializer.save(tutor_id=tutor_id, learner=self.request.user)
        try:
            learner_name = getattr(self.request.user, "full_name", None) or self.request.user.email
            subject = serializer.validated_data.get("subject", "Peer Tutoring")
            when_str = timezone.localtime(session.scheduled_at).strftime("%b %d at %I:%M %p") if session.scheduled_at else "your chosen slot"
            tutor_name = getattr(session.tutor, "full_name", None) or session.tutor.email
            create_user_notification(
                recipient=session.tutor,
                title="New Peer Tutoring Request",
                message=f"{learner_name} requested a {subject} study session with you ({when_str}).",
                priority="high",
                sender=self.request.user,
                category="sessions",
                action_url="/(app)/tutoring/sessions/mine?tab=tutor",
            )
            create_user_notification(
                recipient=self.request.user,
                title="Tutoring Session Booked",
                message=f"You booked a {subject} tutoring session with {tutor_name} for {when_str}. You will receive a reminder 30 minutes before the session.",
                priority="normal",
                sender=self.request.user,
                category="sessions",
                action_url="/(app)/tutoring/sessions/mine?tab=learner",
            )
        except Exception:
            pass


class TutoringSessionDetailView(generics.RetrieveAPIView):
    serializer_class = TutoringSessionSerializer
    permission_classes = [permissions.IsAuthenticated, IsSessionParticipant]

    def get_object(self):
        auto_complete_expired_sessions()
        obj = get_object_or_404(
            TutoringSession.objects.select_related("tutor", "learner", "review"),
            pk=self.kwargs["pk"],
        )
        self.check_object_permissions(self.request, obj)
        return obj


class TutoringSessionStatusUpdateView(generics.UpdateAPIView):
    serializer_class = TutoringSessionStatusSerializer
    permission_classes = [permissions.IsAuthenticated]
    queryset = TutoringSession.objects.select_related("tutor", "learner").all()

    def patch(self, request, *args, **kwargs):
        session = self.get_object()
        new_status = request.data.get("status")
        user_id = request.user.id

        auto_complete_expired_sessions()
        session.refresh_from_db()
        S = TutoringSession.Status

        if new_status == "started":
            # Not a status: records that the session really began. Tutor or learner, inside the start window.
            if user_id not in {session.tutor_id, session.learner_id}:
                raise PermissionDenied("Only the tutor or the learner can start the session.")
            if session.status != S.ACCEPTED:
                raise ValidationError({"detail": "Only an accepted session can be started."})
            if session.started_at:
                raise ValidationError({"detail": "This session has already been started."})
            if session.meeting_mode == TutoringSession.MeetingMode.ONLINE and not session.meeting_link:
                raise ValidationError({"detail": "Add a Google Meet, Zoom or Discord link before starting the session."})
            opens, closes = start_window(session)
            now = timezone.now()
            if now < opens:
                raise ValidationError({"detail": "You can start the session 15 minutes before its scheduled time."})
            if now > closes:
                raise ValidationError({"detail": "This session is too old to start."})
            session.started_at = now
            session.save(update_fields=["started_at", "updated_at"])
            try:
                create_user_notification(
                    recipient=session.learner if user_id == session.tutor_id else session.tutor,
                    title="Your tutoring session has started",
                    message=f"{request.user.full_name} started your {session.subject_or_skill} session. Open the chat to join.",
                    priority="high", sender=request.user, category="sessions",
                    action_url="/(app)/tutoring/sessions/mine",
                )
            except Exception:
                pass
            return Response(TutoringSessionSerializer(session).data)

        if new_status == "meeting_link":
            if user_id not in {session.tutor_id, session.learner_id}:
                raise PermissionDenied("Only session participants can add the meeting link.")
            if session.meeting_mode != TutoringSession.MeetingMode.ONLINE:
                raise ValidationError({"detail": "Only online sessions have a meeting link."})
            if session.status != S.ACCEPTED or session.started_at:
                raise ValidationError({"detail": "The link can only be changed before an accepted session starts."})
            link = clean_meeting_link(request.data.get("meeting_link"))
            if link is None:
                raise ValidationError({"detail": MEETING_LINK_MESSAGE})
            session.meeting_link = link
            session.save(update_fields=["meeting_link", "updated_at"])
            other = session.learner if user_id == session.tutor_id else session.tutor
            try:
                create_user_notification(
                    recipient=other, title="Meeting link added",
                    message=f"{request.user.full_name} added the meeting link for your {session.subject_or_skill} session.",
                    priority="high", sender=request.user, category="sessions", action_url="/(app)/tutoring/sessions/mine",
                )
            except Exception:
                pass
            return Response(TutoringSessionSerializer(session).data)

        if new_status in [S.ACCEPTED, S.DECLINED]:
            if session.tutor_id != user_id:
                raise PermissionDenied("Only the tutor can accept or decline this session request.")
            if session.status != S.PENDING:
                raise ValidationError({"detail": "This request has already been answered or has expired."})
        elif new_status == S.CANCELLED:
            if user_id not in {session.tutor_id, session.learner_id}:
                raise PermissionDenied("Only session participants can cancel this session.")
            if session.status not in [S.PENDING, S.ACCEPTED] or session.started_at:
                raise ValidationError({"detail": "This session can no longer be cancelled."})
        elif new_status == S.COMPLETED:
            if user_id not in {session.tutor_id, session.learner_id}:
                raise PermissionDenied("Only session participants can complete this session.")
            if session.status != S.ACCEPTED:
                raise ValidationError({"detail": "Only an accepted session can be completed."})
            if not session.started_at:
                raise ValidationError({"detail": "The session has not been started yet. The tutor must press Start session first."})
            half_time = earliest_end_time(session)
            now = timezone.now()
            if half_time and now < half_time:
                remaining = max(1, math.ceil((half_time - now).total_seconds() / 60))
                half_mins = (session.duration_minutes or 60) // 2
                raise ValidationError({
                    "detail": f"You can end the session after half its duration ({half_mins} min). Please wait {remaining} more min."
                })
        else:
            raise ValidationError({"detail": "Invalid status transition."})

        session.status = new_status
        session.save(update_fields=["status", "updated_at"])
        try:
            actor_name = getattr(request.user, "full_name", None) or request.user.email
            other_user = session.learner if user_id == session.tutor_id else session.tutor
            if new_status == TutoringSession.Status.ACCEPTED:
                create_user_notification(
                    recipient=session.learner,
                    title="Tutoring Request Accepted ✅",
                    message=f"{actor_name} accepted your {session.subject_or_skill} tutoring request.",
                    priority="high",
                    sender=request.user,
                    category="sessions",
                    action_url="/(app)/tutoring/sessions/mine",
                )
            elif new_status == TutoringSession.Status.DECLINED:
                create_user_notification(
                    recipient=session.learner,
                    title="Tutoring Request Declined",
                    message=f"{actor_name} declined your {session.subject_or_skill} tutoring request.",
                    priority="normal",
                    sender=request.user,
                    category="sessions",
                    action_url="/(app)/tutoring/sessions/mine",
                )
            elif new_status == TutoringSession.Status.CANCELLED:
                create_user_notification(
                    recipient=other_user,
                    title="Tutoring Session Cancelled",
                    message=f"{actor_name} cancelled the {session.subject_or_skill} tutoring session.",
                    priority="high",
                    sender=request.user,
                    category="sessions",
                    action_url="/(app)/tutoring/sessions/mine",
                )
            elif new_status == TutoringSession.Status.COMPLETED:
                create_user_notification(
                    recipient=session.learner,
                    title="Tutoring Session Completed",
                    message=f"Your {session.subject_or_skill} session with {actor_name} is complete. Tap to leave a rating!",
                    priority="normal",
                    sender=request.user,
                    category="sessions",
                    action_url="/(app)/tutoring/sessions/mine",
                )
        except Exception:
            pass
        return Response(TutoringSessionSerializer(session).data)


class SessionReviewCreateView(generics.CreateAPIView):
    serializer_class = SessionReviewSerializer
    permission_classes = [permissions.IsAuthenticated]

    def perform_create(self, serializer):
        session_id = self.request.data.get("session")
        session = get_object_or_404(
            TutoringSession.objects.select_related("tutor", "learner"),
            pk=session_id,
        )

        if session.learner_id != self.request.user.id:
            raise PermissionDenied("Only the learner can submit a review for this session.")
        if session.status != TutoringSession.Status.COMPLETED:
            raise ValidationError({"detail": "Reviews can only be submitted for completed sessions."})
        if hasattr(session, "review"):
            raise ValidationError({"detail": "This session has already been reviewed."})

        with transaction.atomic():
            review = serializer.save(
                session=session,
                reviewer=self.request.user,
                tutor=session.tutor,
            )

            # Recalculate average rating & total reviews for tutor
            tutor_profile = TutorProfile.objects.filter(user=session.tutor).first()
            if tutor_profile:
                stats = SessionReview.objects.filter(tutor=session.tutor).aggregate(
                    avg_rating=Avg("rating"),
                    total_count=Count("id"),
                )
                tutor_profile.average_rating = Decimal(str(round(stats["avg_rating"] or 0, 2)))
                tutor_profile.total_reviews = stats["total_count"] or 0
                tutor_profile.save(update_fields=["average_rating", "total_reviews", "updated_at"])


class CollaborationRequestListCreateView(generics.ListCreateAPIView):
    serializer_class = CollaborationRequestSerializer
    permission_classes = [permissions.IsAuthenticated]
    filter_backends = [DjangoFilterBackend, filters.SearchFilter, filters.OrderingFilter]
    filterset_fields = ["status", "category"]
    search_fields = ["title", "description", "required_skills"]
    ordering_fields = ["created_at"]
    ordering = ["-created_at"]

    def get_queryset(self):
        return CollaborationRequest.objects.select_related("creator").all()

    def perform_create(self, serializer):
        serializer.save(creator=self.request.user)


class CollaborationRequestDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = CollaborationRequestSerializer
    permission_classes = [permissions.IsAuthenticated]
    queryset = CollaborationRequest.objects.select_related("creator").all()

    def check_object_permissions(self, request, obj):
        super().check_object_permissions(request, obj)
        if request.method in ["PUT", "PATCH", "DELETE"] and obj.creator_id != request.user.id:
            raise PermissionDenied("You can only edit or delete your own collaboration requests.")


class TutoringChatMessageListView(generics.ListCreateAPIView):
    serializer_class = TutoringChatMessageSerializer
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [parsers.MultiPartParser, parsers.FormParser, parsers.JSONParser]

    def get_session(self):
        auto_complete_expired_sessions()
        session = get_object_or_404(
            TutoringSession.objects.select_related("tutor", "learner"),
            pk=self.kwargs["session_id"],
        )
        if self.request.user.id not in {session.tutor_id, session.learner_id}:
            raise PermissionDenied("You are not a participant in this tutoring session.")
        if session.status not in [TutoringSession.Status.ACCEPTED, TutoringSession.Status.COMPLETED]:
            raise PermissionDenied("Live chat is available once a session is accepted.")
        return session

    def get_queryset(self):
        session = self.get_session()
        return TutoringChatMessage.objects.select_related("sender").filter(session=session)

    def perform_create(self, serializer):
        session = self.get_session()
        if session.status == TutoringSession.Status.COMPLETED:
            raise ValidationError({"detail": "This tutoring session has been completed. Messaging is closed."})
        if session.status != TutoringSession.Status.ACCEPTED:
            raise PermissionDenied("Messaging is only available for active accepted sessions.")

        body = self.request.data.get("body", "")
        if isinstance(body, str):
            body = body.strip()
        image = self.request.FILES.get("image")
        if not body and not image:
            raise ValidationError({"detail": "Message must contain text or an image."})

        message = serializer.save(
            session=session,
            sender=self.request.user,
            body=body,
            image=image,
        )

        try:
            recipient = session.learner if self.request.user.id == session.tutor_id else session.tutor
            sender_name = getattr(self.request.user, "full_name", None) or self.request.user.email
            preview = body[:80] if body else "Sent an image"
            create_user_notification(
                recipient=recipient,
                title=f"New Tutoring Message ({session.subject_or_skill})",
                message=f"{sender_name}: {preview}",
                priority="high",
                sender=self.request.user,
                category="sessions",
                action_url=f"/(app)/tutoring/chat/{session.id}",
            )
        except Exception:
            pass

        channel_layer = get_channel_layer()
        if channel_layer:
            group_name = f"tutoring_chat_{session.id}"
            image_url = message.image.url if message.image else None
            async_to_sync(channel_layer.group_send)(
                group_name,
                {
                    "type": "chat.message",
                    "message": {
                        "id": message.id,
                        "session": session.id,
                        "sender_id": message.sender_id,
                        "sender_name": message.sender.display_name,
                        "body": message.body,
                        "image": image_url,
                        "created_at": message.created_at.isoformat(),
                    },
                },
            )


class TutoringNotificationSummaryView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        auto_complete_expired_sessions()
        user = request.user
        has_active_tutor_profile = TutorProfile.objects.filter(user=user).exists()

        pending_requests_count = (
            TutoringSession.objects.filter(
                tutor=user,
                status=TutoringSession.Status.PENDING,
            ).count()
            if has_active_tutor_profile
            else 0
        )

        upcoming_confirmed_count = TutoringSession.objects.filter(
            Q(tutor=user) | Q(learner=user),
            status=TutoringSession.Status.ACCEPTED,
        ).count()

        # Check for unreviewed completed session for the learner
        unreviewed_session = (
            TutoringSession.objects.select_related("tutor", "learner", "review")
            .filter(
                learner=user,
                status=TutoringSession.Status.COMPLETED,
                review__isnull=True,
            )
            .order_by("-scheduled_at")
            .first()
        )
        unreviewed_session_data = (
            TutoringSessionSerializer(unreviewed_session).data
            if unreviewed_session
            else None
        )

        return Response({
            "pending_requests_count": pending_requests_count,
            "upcoming_confirmed_count": upcoming_confirmed_count,
            "has_active_tutor_profile": has_active_tutor_profile,
            "unreviewed_session": unreviewed_session_data,
        })


class AcademicCourseListView(generics.ListAPIView):
    serializer_class = AcademicCourseSerializer
    permission_classes = [permissions.AllowAny]
    filter_backends = [DjangoFilterBackend, filters.SearchFilter, filters.OrderingFilter]
    filterset_fields = {
        "department": ["exact"],
        "department__name": ["exact", "icontains"],
        "department__short_name": ["exact", "iexact"],
        "is_active": ["exact"],
    }
    search_fields = ["code", "title", "department__name", "department__short_name"]
    ordering_fields = ["code", "title", "department__name"]
    ordering = ["department__name", "code"]
    pagination_class = None

    def get_queryset(self):
        return AcademicCourse.objects.filter(is_active=True).select_related("department")


class SkillTopicListView(generics.ListAPIView):
    serializer_class = SkillTopicSerializer
    permission_classes = [permissions.AllowAny]
    filter_backends = [DjangoFilterBackend, filters.SearchFilter, filters.OrderingFilter]
    filterset_fields = {
        "category": ["exact", "icontains"],
        "is_active": ["exact"],
    }
    search_fields = ["name", "category"]
    ordering_fields = ["name", "category"]
    ordering = ["category", "name"]
    pagination_class = None

    def get_queryset(self):
        return SkillTopic.objects.filter(is_active=True)

