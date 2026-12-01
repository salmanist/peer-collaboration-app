"""Moderation for the library, print center, and shared rides."""
import os
from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.library.models import LibraryProject, Note
from apps.printing.models import PrinterProfile, PrintRating, PrintRequest
from apps.rides.models import Ride, RideJoinRequest
from apps.ondemand.models import OnDemandRide, PeerRideRequest, RideProfile
from common.notifications import notify
from common.photos import photo_url
from .admin_views import IsPlatformAdmin


# Explicit allowlist: never resolve a model or writable field from client input.
KINDS = {
    "library": {"projects": (LibraryProject, "author", "title"), "notes": (Note, "author", "title")},
    "printing": {"requests": (PrintRequest, "requester", None), "printers": (PrinterProfile, "user", None),
                 "ratings": (PrintRating, "rater", "comment")},
    "rides": {"rides": (Ride, "offerer", "departure"), "requests": (RideJoinRequest, "requester", None),
              "on_demand": (OnDemandRide, "rider", "pickup_label"), "profiles": (RideProfile, "user", "plate_number")},
}


def actions_for(item):
    if isinstance(item, OnDemandRide):
        return ["cancel"] if item.status in OnDemandRide.ACTIVE_STATUSES else ["delete"]
    if isinstance(item, RideProfile):
        return (["revoke"] if item.is_approved else ["approve"]) + ["delete"] if item.role == "driver" else ["delete"]
    if isinstance(item, PrinterProfile):
        return (["revoke"] if item.is_approved else ["approve"]) + ["delete"]
    if isinstance(item, (LibraryProject, Note)):
        return [s for s in LibraryProject.Status.values if s != item.status] + ["delete"]
    if isinstance(item, PrintRequest):
        return (["cancel"] if item.status in ("open", "accepted") else []) + ["delete"]
    if isinstance(item, Ride):
        return ["cancel"] if item.status in ("open", "in_progress") else ["delete"]
    if isinstance(item, RideJoinRequest):
        return ["decline"] if item.status in ("pending", "accepted") and item.ride.status == "open" else []
    return ["delete"]


def serialize_item(item, owner_field, request=None, extra=None):
    owner = getattr(item, owner_field)
    title = getattr(item, "title", None)
    details = getattr(item, "description", "") or getattr(item, "abstract", "")
    state = getattr(item, "status", "")
    if isinstance(item, RideProfile):
        title = f"{item.get_role_display()}: {owner.email}"
        state = "disabled" if item.is_suspended else "approved" if item.is_approved else "pending" if item.role == "driver" else "rider"
        details = f"{item.vehicle_make} {item.vehicle_model} · {item.plate_number}"
    elif isinstance(item, OnDemandRide):
        title = f"{item.pickup_label} → {item.drop_label}"
        details = f"Rs {item.fare} · {item.distance_km} km · Driver: {item.driver.email if item.driver else 'Unassigned'}"
    elif isinstance(item, PeerRideRequest):
        title = f"{item.pickup_label} → {item.drop_label}"
        details = f"{item.get_kind_display()} · Responder: {item.responder.email if item.responder else 'None'}"
    elif isinstance(item, PrintRequest):
        title = f"Print request #{item.pk}"
        details = f"{item.copies} copies · {'Color' if item.is_color else 'Black & white'}"
        if item.printer:
            details += f" · Printer: {item.printer.email}"
        elif item.target_printer:
            details += f" · Sent to: {item.target_printer.email}"
        details += f" · Pages: {item.page_range or 'All'}"
    elif isinstance(item, PrinterProfile):
        title = f"Printer: {owner.email}"
        state = "disabled" if item.is_suspended else "approved" if item.is_approved else "pending"
        details = f"{item.location_note} · Color: {item.supports_color} · Double-sided: {item.supports_double_sided}"
    elif isinstance(item, PrintRating):
        title = f"{item.score}/5 · Print #{item.request_id}"
        details = f"Printer: {item.printer.email} · {item.comment}"
    elif isinstance(item, Ride):
        title = f"{item.departure} → {item.destination}"
        details = f"{item.departure_date} {item.departure_time} · {item.seats_available}/{item.seats_total} seats available"
    elif isinstance(item, RideJoinRequest):
        title = f"{item.ride.departure} → {item.ride.destination}"
        details = f"Join request · Driver: {item.ride.offerer.email}"
    files = []
    if isinstance(item, (LibraryProject, Note)):
        for f in item.files.all():
            if f.file:
                url = f.file.url
                if request is not None:
                    url = request.build_absolute_uri(url)
                files.append({"name": os.path.basename(f.file.name) or "Document", "url": url})
    elif isinstance(item, PrintRequest) and item.document:
        url = item.document.url
        if request is not None:
            url = request.build_absolute_uri(url)
        files.append({"name": os.path.basename(item.document.name) or "Print Document", "url": url})
    data = {"id": item.pk, "title": title, "description": details, "status": state,
            "owner_email": owner.email, "created_at": item.created_at, "actions": actions_for(item), "files": files}
    if isinstance(item, (RideProfile, PrinterProfile)):
        data["photo"] = photo_url(item, request)
    data.update(extra or {})
    return data


RATING_SOURCE = {PrintRequest: ("printing", "done"), OnDemandRide: ("ride", "completed"), Ride: ("scheduled_ride", "completed"),
                 PeerRideRequest: ("peer_lift", "completed")}


def page_extras(items):
    """Per-row extras for one page: warning counts on printer/driver profiles, both ratings on finished services."""
    from apps.reports.models import warning_counts
    from apps.reports.ratings import ratings_map

    extras = {}
    if not items:
        return extras
    model = type(items[0])
    if model in (PrinterProfile, RideProfile):
        kind = "printer" if model is PrinterProfile else "driver"
        warns = warning_counts(kind, [i.user_id for i in items])
        for i in items:
            if model is PrinterProfile or i.role == "driver":
                extras[(model, i.pk)] = {"warnings": warns[i.user_id]["warnings"], "pending_reports": warns[i.user_id]["pending"]}
    elif model in RATING_SOURCE:
        source, done = RATING_SOURCE[model]
        ids = [i.pk for i in items if i.status == done]
        found = ratings_map(source, ids)
        for i in items:
            extras[(model, i.pk)] = {"ratings": found.get(i.pk, [])}
    return extras


class AdminModuleView(APIView):
    permission_classes = [IsPlatformAdmin]

    def config(self, request, module):
        kinds = KINDS.get(module)
        if not kinds:
            raise ValidationError({"detail": "Unknown module."})
        kind = request.query_params.get("kind", next(iter(kinds)))
        if kind not in kinds:
            raise ValidationError({"detail": "Unknown record type."})
        return kinds[kind]

    def history(self, request):
        """Read-only merge of shared rides and on-demand rides, newest first."""
        try:
            page = max(int(request.query_params.get("page", 1)), 1)
        except ValueError:
            page = 1
        size = 30
        query = request.query_params.get("search", "").strip()
        rows, total = [], 0
        sources = (
            (Ride, "offerer", "Shared ride", ("departure", "destination")),
            (OnDemandRide, "rider", "On-demand", ("pickup_label", "drop_label")),
            (PeerRideRequest, "poster", "Peer lift", ("pickup_label", "drop_label")),
        )
        group = request.query_params.get("group")  # scheduled rides vs real-time campus lifts
        if group == "scheduled":
            sources = sources[:1]
        elif group == "realtime":
            sources = sources[1:]
        for model, owner, label, fields in sources:
            qs = model.objects.select_related(owner).order_by("-created_at", "-pk")
            if model == OnDemandRide:
                qs = qs.select_related("driver")
            if model == PeerRideRequest:
                qs = qs.select_related("responder")
            if query:
                f = Q(**{f"{owner}__email__icontains": query})
                for name in fields:
                    f |= Q(**{f"{name}__icontains": query})
                if query.isdigit():
                    f |= Q(pk=int(query))
                qs = qs.filter(f)
            total += qs.count()
            chunk = list(qs[: page * size])
            extras = page_extras(chunk)
            for item in chunk:
                data = serialize_item(item, owner, request=request, extra=extras.get((model, item.pk)))
                data.update(title=f"{label}: {data['title']}", actions=[])
                rows.append(data)
        rows.sort(key=lambda r: r["created_at"], reverse=True)
        start = (page - 1) * size
        base = request.build_absolute_uri(request.path)
        return Response({
            "count": total,
            "next": f"{base}?page={page + 1}" if start + size < total else None,
            "previous": f"{base}?page={page - 1}" if page > 1 else None,
            "results": rows[start:start + size],
        })

    def get(self, request, module):
        if module == "rides" and request.query_params.get("kind") == "history":
            return self.history(request)
        model, owner, title_field = self.config(request, module)
        qs = model.objects.select_related(owner).order_by("-created_at", "-pk")
        if model == RideJoinRequest:
            qs = qs.select_related("ride__offerer")
        if model == PrintRequest:
            qs = qs.select_related("printer", "target_printer")
        if model == PrintRating:
            qs = qs.select_related("printer")
        if model == OnDemandRide:
            qs = qs.select_related("driver")
        if model in (LibraryProject, Note):
            qs = qs.prefetch_related("files")
        query = request.query_params.get("search", "").strip()
        if query:
            filters = Q(**{f"{owner}__email__icontains": query})
            if title_field:
                filters |= Q(**{f"{title_field}__icontains": query})
            if model == Ride:
                filters |= Q(destination__icontains=query)
            if model == RideJoinRequest:
                filters |= Q(ride__departure__icontains=query) | Q(ride__destination__icontains=query)
            if model == OnDemandRide:
                filters |= Q(drop_label__icontains=query)
            if query.isdigit():
                filters |= Q(pk=int(query))
            qs = qs.filter(filters)
        paginator = PageNumberPagination()
        paginator.page_size = 30
        page = paginator.paginate_queryset(qs, request)
        extras = page_extras(list(page))
        return paginator.get_paginated_response(
            [serialize_item(item, owner, request=request, extra=extras.get((model, item.pk))) for item in page]
        )

    @transaction.atomic
    def patch(self, request, module):
        model, owner, _ = self.config(request, module)
        item_id = request.data.get("id")
        if not isinstance(item_id, int) or isinstance(item_id, bool) or item_id < 1:
            raise ValidationError({"detail": "A valid record ID is required."})
        # Join acceptance locks the ride before its join request; keep the same order.
        if model == RideJoinRequest:
            candidate = get_object_or_404(model, pk=item_id)
            Ride.objects.select_for_update().get(pk=candidate.ride_id)
        item = get_object_or_404(model.objects.select_for_update(), pk=item_id)
        action = request.data.get("action")
        if action not in actions_for(item):
            raise ValidationError({"detail": "This action is not available for the current record state."})
        if isinstance(item, RideProfile) and action in ("delete", "revoke") and OnDemandRide.objects.filter(
            Q(driver=item.user) | Q(rider=item.user), status__in=OnDemandRide.ACTIVE_STATUSES
        ).exists():
            raise ValidationError({"detail": "Cancel this user's active on-demand rides before changing their profile."})
        if action == "delete":
            if isinstance(item, PrinterProfile) and PrintRequest.objects.filter(
                Q(printer=item.user) | Q(target_printer=item.user), status__in=["open", "accepted"]
            ).exists():
                raise ValidationError({"detail": "Cancel or release this printer's active requests before removing the profile."})
            item.delete()
            return Response({"message": "Record deleted."})
        if isinstance(item, RideProfile):
            item.is_approved = action == "approve"
            if not item.is_approved:
                item.is_online = False
            else:
                item.is_suspended, item.suspension_reason = False, ""  # approving also lifts a report disabling
            item.save(update_fields=["is_approved", "is_online", "is_suspended", "suspension_reason"])
            notify(item.user, f"Your on-demand driver approval was {'granted' if item.is_approved else 'revoked'} by an administrator.", target=item)
        elif isinstance(item, PrinterProfile):
            item.is_approved = action == "approve"
            if item.is_approved:
                item.is_suspended, item.suspension_reason = False, ""
            item.save(update_fields=["is_approved", "is_suspended", "suspension_reason"])
            notify(item.user, f"Your printer profile approval was {'granted' if item.is_approved else 'revoked'} by an administrator.", target=item)
        elif isinstance(item, (LibraryProject, Note)):
            item.status = action
            item.save(update_fields=["status"])
            label = "library project" if isinstance(item, LibraryProject) else "note"
            notify(item.author, f'Your {label} "{item.title}" was marked {action} by an administrator.', target=item)
        elif isinstance(item, (PrintRequest, Ride, OnDemandRide)):
            item.status = "cancelled"
            if isinstance(item, OnDemandRide):
                item.cancelled_by = "admin"
                item.save(update_fields=["status", "cancelled_by"])
            else:
                item.save(update_fields=["status"])
            recipients = {getattr(item, owner).pk: getattr(item, owner)}
            if isinstance(item, Ride):
                for join in item.join_requests.select_related("requester").filter(status__in=["pending", "accepted"]):
                    recipients[join.requester_id] = join.requester
            elif isinstance(item, PrintRequest):
                for person in (item.printer, item.target_printer):
                    if person:
                        recipients[person.pk] = person
            elif item.driver:
                recipients[item.driver_id] = item.driver
            for person in recipients.values():
                notify(person, f'{"Print request" if isinstance(item, PrintRequest) else "Ride"} #{item.pk} was cancelled by an administrator.', target=item)
        elif isinstance(item, RideJoinRequest):
            if item.status == "accepted":
                ride = item.ride
                ride.seats_available = min(ride.seats_total, ride.seats_available + 1)
                ride.save(update_fields=["seats_available"])
            item.status = "declined"
            item.save(update_fields=["status"])
            notify(item.requester, f"Your join request for ride #{item.ride_id} was declined by an administrator.", target=item)
        return Response({"message": "Record updated."})
