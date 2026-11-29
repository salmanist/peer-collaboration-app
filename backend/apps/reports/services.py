"""Admin decisions on reports: warnings, then the profile is disabled (not deleted) on the third upheld report."""
from django.db import transaction
from django.utils import timezone

from apps.notifications.models import create_user_notification
from django.db.models import F

from apps.ondemand.models import OnDemandRide, PeerRideRequest, RideProfile, reset_to_rider
from apps.rides.models import Ride, RideJoinRequest
from apps.peer_tutoring.cleanup import cancel_upcoming_tutor_sessions
from apps.peer_tutoring.models import TutorProfile, TutoringSession
from apps.printing.models import PrinterProfile, PrintRequest

from .eligibility import has_driver_profile
from .models import ProfileReport

MAX_STRIKES = 3
KIND_LABEL = {"tutor": "peer tutor", "printer": "printer", "driver": "driver", "student": "student", "lost_and_found": "lost & found user", "marketplace": "marketplace user"}
APPLY_URL = {"tutor": "/(app)/tutoring/setup", "printer": "/(app)/printing/printer", "driver": "/(app)/ondemand/drive", "student": "/(app)/home", "lost_and_found": "/(app)/lost-and-found", "marketplace": "/(app)/resources"}


def suspend_tutor(user, reason):
    """Same effect as the admin 'Disable' button: profile hidden, upcoming sessions cancelled, only an admin can lift it."""
    TutorProfile.objects.filter(user=user).update(
        is_active=False, admin_suspended=True, suspension_reason=reason, suspended_at=timezone.now()
    )
    cancel_upcoming_tutor_sessions(user, "their tutor profile was disabled")


def suspend_profile(kind, user, reason):
    """Printer / driver: same idea as a tutor disabling. The profile stays but cannot be used until an admin approves it again."""
    if kind == ProfileReport.Kind.PRINTER:
        # Hand accepted jobs back to the open pool.
        PrintRequest.objects.filter(printer=user, status=PrintRequest.Status.ACCEPTED).update(
            status=PrintRequest.Status.OPEN, printer=None, accepted_at=None
        )
        PrinterProfile.objects.filter(user=user).update(is_approved=False, is_suspended=True, suspension_reason=reason)
        return
    for ride in OnDemandRide.objects.select_related("rider").filter(driver=user, status__in=OnDemandRide.ACTIVE_STATUSES):
        ride.status = OnDemandRide.Status.CANCELLED
        ride.cancelled_by = "driver"
        ride.save(update_fields=["status", "cancelled_by"])
        create_user_notification(
            recipient=ride.rider,
            title="Your ride was cancelled",
            message="The driver is no longer available. Please request another ride.",
            priority="high",
            category="rides",
            action_url="/(app)/ondemand/ride",
        )
    RideProfile.objects.filter(user=user).update(
        is_approved=False, is_online=False, is_suspended=True, suspension_reason=reason
    )


def disable_student_account(user, reason):
    """The account cannot sign in until an admin re-enables it; nothing is deleted. Open requests are withdrawn."""
    user.is_active = False
    user.disabled_reason = reason
    user.session_version += 1  # every device is signed out
    user.save(update_fields=["is_active", "disabled_reason", "session_version"])

    for session in TutoringSession.objects.select_related("tutor").filter(
        learner=user, status__in=[TutoringSession.Status.PENDING, TutoringSession.Status.ACCEPTED]
    ):
        session.status = TutoringSession.Status.CANCELLED
        session.save(update_fields=["status", "updated_at"])
        create_user_notification(
            recipient=session.tutor,
            title="Tutoring session cancelled",
            message=f"{user.full_name} is no longer available, so the {session.subject_or_skill} session was cancelled.",
            priority="high",
            category="sessions",
            action_url="/(app)/tutoring/sessions/mine",
        )
    PrintRequest.objects.filter(
        requester=user, status__in=[PrintRequest.Status.OPEN, PrintRequest.Status.ACCEPTED]
    ).update(status=PrintRequest.Status.CANCELLED)
    for ride in OnDemandRide.objects.select_related("driver").filter(rider=user, status__in=OnDemandRide.ACTIVE_STATUSES):
        ride.status = OnDemandRide.Status.CANCELLED
        ride.cancelled_by = "rider"
        ride.save(update_fields=["status", "cancelled_by"])
        if ride.driver:
            create_user_notification(
                recipient=ride.driver,
                title="Ride cancelled",
                message="The rider is no longer available.",
                priority="high",
                category="rides",
                action_url="/(app)/ondemand/drive",
            )
    Ride.objects.filter(offerer=user, status=Ride.Status.OPEN).update(status=Ride.Status.CANCELLED)
    for join in RideJoinRequest.objects.filter(requester=user, ride__status=Ride.Status.OPEN):
        if join.status == RideJoinRequest.Status.ACCEPTED:
            Ride.objects.filter(pk=join.ride_id).update(seats_available=F("seats_available") + 1)
        join.delete()
    PeerRideRequest.objects.filter(
        poster=user, status__in=[PeerRideRequest.Status.OPEN, PeerRideRequest.Status.ACCEPTED]
    ).update(status=PeerRideRequest.Status.CANCELLED)


@transaction.atomic
def decide_report(report, action, note, admin):
    """action: 'uphold' | 'dismiss'. Returns a short result string."""
    if report.status != ProfileReport.Status.PENDING:
        raise ValueError("This report was already reviewed.")
    report.admin_note = note
    from accounts.models import User as AccountsUser
    report.reviewed_by = admin if isinstance(admin, AccountsUser) else None
    report.reviewed_at = timezone.now()
    label = KIND_LABEL[report.kind]

    if action == "dismiss":
        report.status = ProfileReport.Status.DISMISSED
        report.save()
        if report.reporter:
            create_user_notification(
                recipient=report.reporter,
                title="Report reviewed",
                message=f"An admin reviewed your report about a {label} and did not find enough evidence to act. {note}".strip(),
                category="general",
            )
        return "dismissed"

    report.status = ProfileReport.Status.UPHELD
    report.save()
    target = report.target_user
    strikes = ProfileReport.objects.filter(
        target_user=target, kind=report.kind, status=ProfileReport.Status.UPHELD, counted=True
    )
    count = strikes.count()
    reason = report.get_reason_display()

    account_level = report.kind in (
        ProfileReport.Kind.STUDENT,
        ProfileReport.Kind.LOST_AND_FOUND,
        ProfileReport.Kind.MARKETPLACE,
    ) or (
        report.kind == ProfileReport.Kind.DRIVER and not has_driver_profile(target)
    )
    what = "account" if account_level else f"{label} profile"
    if count < MAX_STRIKES:
        create_user_notification(
            recipient=target,
            title=f"Warning {count}/{MAX_STRIKES} for your {what}",
            message=(
                f"A report against your {what} was confirmed by an admin (reason: {reason}). "
                f"{note} At {MAX_STRIKES} confirmed reports your {what} will be disabled."
            ).strip(),
            priority="high",
            category="general",
            action_url=APPLY_URL[report.kind],
        )
        return f"warning {count}/{MAX_STRIKES}"

    strikes.update(counted=False)  # a lifted disabling starts again from zero
    reason_text = f"{MAX_STRIKES} confirmed reports of misconduct."
    if account_level:
        disable_student_account(target, reason_text)
        return "disabled"  # the student is signed out, so there is nobody to notify
    if report.kind == ProfileReport.Kind.TUTOR:
        suspend_tutor(target, reason_text)
    else:
        suspend_profile(report.kind, target, reason_text)
    create_user_notification(
        recipient=target,
        title=f"Your {label} profile was disabled",
        message=f"Your {label} profile was disabled after {MAX_STRIKES} confirmed reports. An administrator can re-enable it.",
        priority="urgent",
        category="general",
        action_url=APPLY_URL[report.kind],
        requires_ack=True,
    )
    return "disabled"
