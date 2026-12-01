"""In-app + email notices for access ending (alumni) and access extended by an admin.

Emails ride on the normal notification pipeline: create_user_notification() -> post_save signal -> SMTP.
"""
from django.core.cache import cache
from django.db.models import Q

from .alumni import ALUMNI_LOGIN_ERROR, get_student_graduation_info, parse_summer, session_end_date
from .models import User, prime_roster_cache


def _notify(user, title, message):
    from apps.notifications.models import create_user_notification

    create_user_notification(recipient=user, title=title, message=message, priority="high", category="general")


def notify_if_newly_expired(user):
    """Tell a student their access ended - once per expiry session. Safe to call repeatedly."""
    if user.role != User.Role.STUDENT:
        return
    info = get_student_graduation_info(user)
    expiry = info["valid_until_session"]
    if not info["is_alumni"] or not expiry or expiry == user.alumni_notified_for:
        return
    # Claim first so two simultaneous requests cannot both send it.
    claimed = User.objects.filter(pk=user.pk).filter(~Q(alumni_notified_for=expiry)).update(alumni_notified_for=expiry)
    if claimed:
        user.alumni_notified_for = expiry
        _notify(user, "Your student access has ended", ALUMNI_LOGIN_ERROR)


def sweep_new_alumni():
    """At most once a day: notify every active student whose access has ended since the last notice."""
    # ponytail: walks all active students once a day; move to a scheduled command if this gets slow.
    if not cache.add("alumni_notice_sweep", "1", timeout=86400):
        return
    students = list(User.objects.filter(role=User.Role.STUDENT, is_active=True))
    prime_roster_cache(students)
    for student in students:
        notify_if_newly_expired(student)


def notify_access_extended(user, before_session, after_session):
    """Email the student when an admin moves their access end date later."""
    before, after = session_end_date(before_session), session_end_date(after_session)
    if not after or (before and after <= before):
        return
    summer = parse_summer(after_session)
    through = f"Summer {summer} (until {after.day} August {summer})" if summer else after_session
    _notify(
        user,
        "Your student access was extended",
        f"An administrator extended your student access through {through}. You can log in to Fello again.",
    )
