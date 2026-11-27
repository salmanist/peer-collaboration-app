"""Both sides' ratings of one finished service, with role labels (never "student")."""
from apps.peer_tutoring.models import SessionReview
from apps.printing.models import PrintRating

from .models import ProviderReview, StudentReview

LABELS = {
    "tutoring": ("Rating by tutor", "Rating by learner"),
    "printing": ("Rating by printer", "Rating by customer"),
    "ride": ("Rating by driver", "Rating by passenger"),
    "scheduled_ride": ("Rating by driver", "Rating by passenger"),
    "peer_lift": ("Rating by driver", "Rating by passenger"),
}
RIDE_SOURCES = ("ride", "scheduled_ride", "peer_lift")


def _entry(label, rating, comment, who=""):
    return {"label": label, "rating": rating, "comment": comment or "", "who": who}


def ratings_map(source, ids, viewer=None):
    """{id: [entries]} for finished services. viewer: hide other passengers' entries on a shared scheduled ride."""
    ids = list(ids)
    by_provider, by_customer = LABELS[source]
    out = {i: [] for i in ids}
    if not ids:
        return out
    provider_side = StudentReview.objects.filter(source=source, source_id__in=ids).select_related("reviewer", "student")
    for r in provider_side:
        if viewer is None or viewer.pk in (r.reviewer_id, r.student_id):
            out[r.source_id].append(_entry(by_provider, r.rating, r.comment, r.student.full_name if source in RIDE_SOURCES else ""))
    if source == "tutoring":
        for r in SessionReview.objects.filter(session_id__in=ids):
            out[r.session_id].append(_entry(by_customer, r.rating, r.comment))
    elif source == "printing":
        for r in PrintRating.objects.filter(request_id__in=ids):
            out[r.request_id].append(_entry(by_customer, r.score, r.comment))
    else:
        for r in ProviderReview.objects.filter(source=source, source_id__in=ids).select_related("reviewer"):
            if viewer is None or viewer.pk in (r.reviewer_id, r.provider_id):
                out[r.source_id].append(_entry(by_customer, r.rating, r.comment, r.reviewer.full_name))
    return out
