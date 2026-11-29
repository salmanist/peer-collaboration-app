"""One-line audit trail: audit(request, "action", target=obj, key=value)."""
from .models import AuditLog, User


def client_ip(request):
    if request is None:
        return None
    return request.META.get("REMOTE_ADDR") or None


def audit(request, action, actor=None, target=None, **metadata):
    actor = actor or (getattr(request, "user", None) if request is not None else None)
    if actor is not None and not getattr(actor, "is_authenticated", False):
        actor = None
    return AuditLog.objects.create(
        actor=actor if isinstance(actor, User) else None,
        actor_email=(getattr(actor, "email", "") or metadata.pop("email", ""))[:254],
        action=action,
        target_type=type(target).__name__ if target is not None else "",
        target_id=str(getattr(target, "pk", "") or "") if target is not None else "",
        ip_address=client_ip(request),
        user_agent=(request.META.get("HTTP_USER_AGENT", "") if request is not None else "")[:300],
        metadata=metadata,
    )
