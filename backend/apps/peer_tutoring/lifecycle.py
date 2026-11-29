"""Session lifecycle rules: start window, expiry of sessions that never happened, and pre-session reminders."""
from datetime import timedelta

from django.utils import timezone

from apps.notifications.models import create_user_notification

from .models import TutoringSession

START_EARLY = timedelta(minutes=15)      # the tutor may press Start this long before the scheduled time
GRACE = timedelta(minutes=30)            # ...and until this long after the scheduled end
REMINDER_LEAD = timedelta(minutes=30)    # both people are reminded this long before the start


def session_end(session):
    return session.scheduled_at + timedelta(minutes=session.duration_minutes or 60)


def earliest_end_time(session):
    """A started session can only be ended once at least half of its duration has elapsed."""
    if not session.started_at:
        return None
    half_minutes = (session.duration_minutes or 60) / 2
    return session.started_at + timedelta(minutes=half_minutes)


def start_window(session):
    return session.scheduled_at - START_EARLY, session_end(session) + GRACE


def _notify(user, title, message, session, sender=None):
    try:
        create_user_notification(
            recipient=user, title=title, message=message, priority="high", sender=sender,
            category="sessions", action_url=f"/(app)/tutoring/sessions/mine",
        )
    except Exception:
        pass


def auto_complete_expired_sessions():
    """Past the end + grace period: a started session completes; anything else did not take place and expires."""
    now = timezone.now()
    candidates = TutoringSession.objects.select_related("tutor", "learner").filter(
        status__in=[TutoringSession.Status.ACCEPTED, TutoringSession.Status.PENDING],
        scheduled_at__lte=now,
    )
    for s in candidates:
        if now < session_end(s) + GRACE:
            continue
        if s.status == TutoringSession.Status.ACCEPTED and s.started_at:
            s.status = TutoringSession.Status.COMPLETED
            s.save(update_fields=["status", "updated_at"])
            continue
        was_pending = s.status == TutoringSession.Status.PENDING
        s.status = TutoringSession.Status.EXPIRED
        s.save(update_fields=["status", "updated_at"])
        if was_pending:
            _notify(s.learner, "Tutoring request expired",
                    f"{s.tutor.full_name} did not answer your {s.subject_or_skill} request before the session time. You can book another slot.", s)
            _notify(s.tutor, "Tutoring request expired",
                    f"A {s.subject_or_skill} request from {s.learner.full_name} expired because it was not answered in time.", s)
        else:
            for person in (s.learner, s.tutor):
                _notify(person, "Tutoring session was not held",
                        f"The {s.subject_or_skill} session was never started, so it was closed without a review.", s)
    send_session_reminders(now)


def send_session_reminders(now=None):
    """Once per accepted session: remind both people shortly before it begins."""
    now = now or timezone.now()
    due = TutoringSession.objects.select_related("tutor", "learner").filter(
        status=TutoringSession.Status.ACCEPTED,
        started_at__isnull=True,
        reminder_sent_at__isnull=True,
        scheduled_at__gt=now,
        scheduled_at__lte=now + REMINDER_LEAD,
    )
    for s in due:
        # Claim the reminder first so two simultaneous polls cannot both send it.
        claimed = TutoringSession.objects.filter(pk=s.pk, reminder_sent_at__isnull=True).update(reminder_sent_at=now)
        if not claimed:
            continue
        when = timezone.localtime(s.scheduled_at).strftime("%I:%M %p").lstrip("0")
        _notify(s.learner, "Your tutoring session starts soon",
                f"{s.subject_or_skill} with {s.tutor.full_name} at {when} ({s.get_meeting_mode_display()}: {s.meeting_link or s.location_or_link}).", s)
        _notify(s.tutor, "Your tutoring session starts soon",
                f"{s.subject_or_skill} with {s.learner.full_name} at {when}. Tap Start session when you begin.", s)
