"""Who may report whom: only a student who actually used the service, once per profile (or once per item/live chat for Marketplace & Lost & Found)."""
from django.contrib.auth import get_user_model
from django.db.models import Q

from apps.ondemand.models import OnDemandRide, PeerRideRequest, RideProfile
from apps.rides.models import Ride, RideJoinRequest
from apps.peer_tutoring.models import TutorProfile, TutoringSession
from apps.lost_and_found.models import ItemClaim, LostAndFoundItem
from apps.printing.models import PrinterProfile, PrintRequest
from apps.resource_sharing.models import (
    PublicResourceOffer,
    PublicResourceRequest,
    ResourceInterestRequest,
    ResourceListing,
)

from .models import ProfileReport

Kind = ProfileReport.Kind


def profile_exists(kind, user):
    if kind in (Kind.STUDENT, Kind.LOST_AND_FOUND, Kind.MARKETPLACE):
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
    if kind == Kind.LOST_AND_FOUND:
        return ItemClaim.objects.filter(
            Q(claimant=reporter, item__poster=target) | Q(claimant=target, item__poster=reporter),
            status=ItemClaim.Status.ACCEPTED,
            **newer,
        ).exists()
    if kind == Kind.MARKETPLACE:
        return (
            ResourceInterestRequest.objects.filter(
                Q(requester=reporter, resource__owner=target) | Q(requester=target, resource__owner=reporter),
                status__in=[ResourceInterestRequest.Status.ACCEPTED, ResourceInterestRequest.Status.COMPLETED],
                **newer,
            ).exists()
            or PublicResourceOffer.objects.filter(
                Q(offerer=reporter, public_request__requester=target) | Q(offerer=target, public_request__requester=reporter),
                status__in=[PublicResourceOffer.Status.ACCEPTED, PublicResourceOffer.Status.COMPLETED],
                **newer,
            ).exists()
        )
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


def resolve_item_context(kind, reporter, target, raw_key):
    """For Marketplace & Lost & Found: verify a live chat exists for the specific item and return canonical key."""
    raw_key = (raw_key or "").strip()
    if not raw_key or ":" not in raw_key:
        return None
    prefix, raw_id = raw_key.split(":", 1)
    try:
        obj_id = int(raw_id)
    except (TypeError, ValueError):
        return None

    if kind == Kind.LOST_AND_FOUND:
        pair_q = Q(claimant=reporter, item__poster=target) | Q(claimant=target, item__poster=reporter)
        if prefix == "claim":
            claim = ItemClaim.objects.filter(pair_q, pk=obj_id, status=ItemClaim.Status.ACCEPTED).first()
            return f"lf_item:{claim.item_id}" if claim else None
        if prefix == "lf_item":
            exists = ItemClaim.objects.filter(pair_q, item_id=obj_id, status=ItemClaim.Status.ACCEPTED).exists()
            return f"lf_item:{obj_id}" if exists else None
        return None

    if kind == Kind.MARKETPLACE:
        if prefix == "resource_request":
            pair_q = Q(requester=reporter, resource__owner=target) | Q(requester=target, resource__owner=reporter)
            req = ResourceInterestRequest.objects.filter(
                pair_q,
                pk=obj_id,
                status__in=[ResourceInterestRequest.Status.ACCEPTED, ResourceInterestRequest.Status.COMPLETED],
            ).first()
            return f"resource:{req.resource_id}" if req else None
        if prefix == "resource":
            pair_q = Q(requester=reporter, resource__owner=target) | Q(requester=target, resource__owner=reporter)
            exists = ResourceInterestRequest.objects.filter(
                pair_q,
                resource_id=obj_id,
                status__in=[ResourceInterestRequest.Status.ACCEPTED, ResourceInterestRequest.Status.COMPLETED],
            ).exists()
            return f"resource:{obj_id}" if exists else None
        if prefix == "public_offer":
            pair_q = Q(offerer=reporter, public_request__requester=target) | Q(offerer=target, public_request__requester=reporter)
            offer = PublicResourceOffer.objects.filter(
                pair_q,
                pk=obj_id,
                status__in=[PublicResourceOffer.Status.ACCEPTED, PublicResourceOffer.Status.COMPLETED],
            ).first()
            return f"public_request:{offer.public_request_id}" if offer else None
        if prefix == "public_request":
            pair_q = Q(offerer=reporter, public_request__requester=target) | Q(offerer=target, public_request__requester=reporter)
            exists = PublicResourceOffer.objects.filter(
                pair_q,
                public_request_id=obj_id,
                status__in=[PublicResourceOffer.Status.ACCEPTED, PublicResourceOffer.Status.COMPLETED],
            ).exists()
            return f"public_request:{obj_id}" if exists else None
        return None

    return None


def report_eligibility_details(reporter, kind, target, context_key=""):
    """Returns (ok, reason_if_not, already_reported, canonical_context_key)."""
    if kind not in Kind.values:
        return False, "Unknown profile type.", False, ""
    if target is None or reporter.pk == target.pk:
        return False, "You can't report yourself.", False, ""
    if not profile_exists(kind, target):
        msg = "This account is no longer available." if kind == Kind.STUDENT else "This student no longer has that profile."
        return False, msg, False, ""

    # Per-item / per-live-chat reporting for Marketplace and Lost & Found
    if kind in (Kind.LOST_AND_FOUND, Kind.MARKETPLACE) and (context_key or "").strip():
        canonical = resolve_item_context(kind, reporter, target, context_key)
        if not canonical:
            return False, "You can only report a user after a request or claim is accepted and live chat is created.", False, ""
        already = ProfileReport.objects.filter(
            reporter=reporter, target_user=target, kind=kind, context_key=canonical
        ).exists()
        if already:
            return False, "You already reported this person for this item.", True, canonical
        return True, "", False, canonical

    last = ProfileReport.objects.filter(reporter=reporter, target_user=target, kind=kind).first()  # newest first
    if not used_service(kind, reporter, target, after=last.created_at if last else None):
        if last:
            return False, "You already reported this person for your latest session. A new session lets you report again.", True, ""
        if kind in (Kind.LOST_AND_FOUND, Kind.MARKETPLACE):
            return False, "You can only report a user after a request or claim is accepted and live chat is created.", False, ""
        msg = "Only someone who finished a service with this student can report them." if kind == Kind.STUDENT else "Only students who have used this service can report it."
        return False, msg, False, ""
    return True, "", False, ""


def can_report(reporter, kind, target, context_key=""):
    """Returns (ok, reason_if_not)."""
    ok, reason, _, _ = report_eligibility_details(reporter, kind, target, context_key=context_key)
    return ok, reason
