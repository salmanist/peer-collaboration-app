from django.utils import timezone

from apps.notifications.models import create_user_notification

from .models import TutoringSession


def cancel_upcoming_tutor_sessions(user, reason=""):
    """Cancel the tutor's pending/accepted future sessions and tell each learner why."""
    upcoming = TutoringSession.objects.select_related("learner").filter(
        tutor=user,
        status__in=[TutoringSession.Status.PENDING, TutoringSession.Status.ACCEPTED],
        scheduled_at__gt=timezone.now(),
    )
    for session in upcoming:
        session.status = TutoringSession.Status.CANCELLED
        session.save(update_fields=["status", "updated_at"])
        create_user_notification(
            recipient=session.learner,
            title="Tutoring session cancelled",
            message=f"{user.full_name} is no longer available as a tutor, so your {session.subject_or_skill} session was cancelled.",
            priority="high",
            sender=user,
            category="sessions",
            action_url="/(app)/tutoring/sessions/mine",
        )
