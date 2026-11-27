"""Who may report whom: only a student who actually used the service, once per profile."""
from django.contrib.auth import get_user_model
from django.db.models import Q

from apps.ondemand.models import OnDemandRide, PeerRideRequest, RideProfile
from apps.rides.models import Ride, RideJoinRequest
from apps.peer_tutoring.models import TutorProfile, TutoringSession
from apps.printing.models import PrinterProfile, PrintRequest

from .models import ProfileReport

Kind = ProfileReport.Kind


def profile_exists(kind, user):
    if kind == Kind.STUDENT:
        return get_user_model().objects.filter(pk=user.pk, is_active=True, role="student").exists()
    if kind == Kind.TUTOR:
        return TutorProfile.objects.filter(user=user).exists()
    if kind == Kind.PRINTER:
        return PrinterProfile.objects.filter(user=user).exists()
    # Ride Now drivers have a profile; scheduled-ride offerers and lift givers are plain students.
    return (
        RideProfile.objects.filter(user=user, role=RideProfile.Role.DRIVER).exists()
        or get_user_model().objects.filter(pk=user.pk, is_active=True, role="student").exists()
    )


def has_driver_profile(user):
    return RideProfile.objects.filter(user=user, role=RideProfile.Role.DRIVER).exists()


def served_student(provider, student, after=None):
    """Finished interactions where `provider` served `student`: [(source, id, created_at)] newest first."""
    newer = {"created_at__gt": after} if after else {}
    found = []
    found += [("tutoring", o.id, o.created_at) for o in TutoringSession.objects.filter(
        tutor=provider, learner=student, status=TutoringSession.Status.COMPLETED, **newer)]
    found += [("printing", o.id, o.created_at) for o in PrintRequest.objects.filter(
        printer=provider, requester=student, status=PrintRequest.Status.DONE, **newer)]
    found += [("ride", o.id, o.created_at) for o in OnDemandRide.objects.filter(
        driver=provider, rider=student, status=OnDemandRide.Status.COMPLETED, **newer)]
    found += [("scheduled_ride", o.id, o.created_at) for o in Ride.objects.filter(
        offerer=provider, status=Ride.Status.COMPLETED,
        join_requests__requester=student, join_requests__status=RideJoinRequest.Status.ACCEPTED, **newer).distinct()]
    giver = Q(kind="offering", poster=provider, responder=student) | Q(kind="need_ride", responder=provider, poster=student)
    found += [("peer_lift", o.id, o.created_at) for o in PeerRideRequest.objects.filter(
        giver, status=PeerRideRequest.Status.COMPLETED, **newer)]
    return sorted(found, key=lambda x: x[2], reverse=True)


def used_service(kind, reporter, target, after=None):
    """after: only count interactions created after this time (a fresh session allows a fresh report)."""
    if kind == Kind.STUDENT:
        return bool(served_student(reporter, target, after))
    newer = {"created_at__gt": after} if after else {}
    if kind == Kind.TUTOR:
        return TutoringSession.objects.filter(
            learner=reporter,
            tutor=target,
            status__in=[TutoringSession.Status.ACCEPTED, TutoringSession.Status.COMPLETED],
            **newer,
        ).exists()
    if kind == Kind.PRINTER:
        return PrintRequest.objects.filter(
            requester=reporter, printer=target, status__in=[PrintRequest.Status.ACCEPTED, PrintRequest.Status.DONE], **newer
        ).exists()
    if OnDemandRide.objects.filter(
        rider=reporter,
        driver=target,
        status__in=[
            OnDemandRide.Status.ACCEPTED,
            OnDemandRide.Status.ARRIVED,
            OnDemandRide.Status.IN_PROGRESS,
            OnDemandRide.Status.COMPLETED,
        ],
        **newer,
    ).exists():
        return True
    if Ride.objects.filter(
        offerer=target, status=Ride.Status.COMPLETED,
        join_requests__requester=reporter, join_requests__status=RideJoinRequest.Status.ACCEPTED, **newer,
    ).exists():
        return True
    giver = Q(kind="offering", poster=target, responder=reporter) | Q(kind="need_ride", responder=target, poster=reporter)
    return PeerRideRequest.objects.filter(giver, status=PeerRideRequest.Status.COMPLETED, **newer).exists()


def can_report(reporter, kind, target):
    """Returns (ok, reason_if_not)."""
    if kind not in Kind.values:
        return False, "Unknown profile type."
    if target is None or reporter.pk == target.pk:
        return False, "You can't report yourself."
    if not profile_exists(kind, target):
        return False, "This account is no longer available." if kind == Kind.STUDENT else "This student no longer has that profile."
    last = ProfileReport.objects.filter(reporter=reporter, target_user=target, kind=kind).first()  # newest first
    if not used_service(kind, reporter, target, after=last.created_at if last else None):
        if last:
            return False, "You already reported this person for your latest session. A new session lets you report again."
        return False, "Only someone who finished a service with this student can report them." if kind == Kind.STUDENT else "Only students who have used this service can report it."
    return True, ""
