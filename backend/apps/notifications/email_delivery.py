"""Non-blocking SMTP email delivery for CampusNotification events and module alerts."""
import html
import logging
import threading

from django.conf import settings
from django.core.mail import EmailMultiAlternatives

logger = logging.getLogger(__name__)

CATEGORY_LABELS = {
    "sessions": "Peer Tutoring",
    "lost_and_found": "Lost & Found",
    "resources": "Marketplace",
    "marketplace": "Marketplace",
    "printing": "Print Center",
    "rides": "Ride Sharing",
    "library": "Digital Library",
    "events": "Campus Announcement",
    "admin": "Admin Center",
    "general": "Fello Campus",
}

CHAT_PREFIXES = (
    "new message on",
    "new tutoring message",
    "new message",
    "new chat message",
)


def _should_skip_email(title: str) -> bool:
    low = (title or "").strip().lower()
    return any(low.startswith(p) for p in CHAT_PREFIXES)


def _build_html_body(greeting: str, category_label: str, title: str, message: str) -> str:
    safe_greeting = html.escape(greeting)
    safe_cat = html.escape(category_label)
    safe_title = html.escape(title)
    safe_msg = html.escape(message).replace("\n", "<br>")
    return f"""
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#f4f6f5; padding:24px;">
      <div style="max-width:560px; margin:0 auto; background:#ffffff; border-radius:14px; overflow:hidden; border:1px solid #e2e8f0;">
        <div style="background:#0C4A38; padding:18px 24px;">
          <span style="color:#D4A017; font-size:12px; font-weight:700; letter-spacing:0.8px; text-transform:uppercase;">Fello &middot; {safe_cat}</span>
          <h2 style="color:#ffffff; margin:6px 0 0; font-size:18px; line-height:1.3;">{safe_title}</h2>
        </div>
        <div style="padding:22px 24px; color:#1e293b; font-size:14px; line-height:1.6;">
          <p style="margin:0 0 12px;">{safe_greeting}</p>
          <p style="margin:0 0 18px;">{safe_msg}</p>
          <p style="margin:0; font-size:12px; color:#64748b;">Open the Fello app to view full details or respond.</p>
        </div>
        <div style="background:#f8fafc; padding:12px 24px; border-top:1px solid #e2e8f0; font-size:11px; color:#94a3b8;">
          LGU Academic Peer Collaboration &amp; Networking System
        </div>
      </div>
    </div>
    """


def _send_email_worker(subject: str, text_body: str, html_body: str, to_emails: list[str], bcc_emails: list[str]):
    try:
        from_email = getattr(settings, "DEFAULT_FROM_EMAIL", None)
        if to_emails:
            msg = EmailMultiAlternatives(subject, text_body, from_email, to_emails)
            msg.attach_alternative(html_body, "text/html")
            msg.send(fail_silently=True)
        elif bcc_emails:
            # Batch BCC in chunks of 50 so student emails stay private and SMTP limits are respected.
            for i in range(0, len(bcc_emails), 50):
                chunk = bcc_emails[i : i + 50]
                msg = EmailMultiAlternatives(subject, text_body, from_email, [from_email] if from_email else [], bcc=chunk)
                msg.attach_alternative(html_body, "text/html")
                msg.send(fail_silently=True)
    except Exception:
        logger.exception("Failed to send notification email: %s", subject)


def dispatch_email_async(subject: str, text_body: str, html_body: str, to_emails=None, bcc_emails=None):
    to_list = [e for e in (to_emails or []) if e]
    bcc_list = [e for e in (bcc_emails or []) if e]
    if not to_list and not bcc_list:
        return
    threading.Thread(
        target=_send_email_worker,
        args=(subject, text_body, html_body, to_list, bcc_list),
        daemon=True,
    ).start()


def send_module_alert_emails(title: str, message: str, category: str, recipient_emails: list[str]):
    """Send a clean branded SMTP alert to a list of student/printer/driver emails in the background."""
    emails = sorted({e.strip().lower() for e in recipient_emails if e and "@" in e})
    if not emails:
        return
    cat_label = CATEGORY_LABELS.get(category, "Fello Campus")
    subject = f"[Fello - {cat_label}] {title}"
    greeting = "Hello LGU Student,"
    text_body = f"{greeting}\n\n{title}\n\n{message}\n\nOpen the Fello app to view details."
    html_body = _build_html_body(greeting, cat_label, title, message)
    if len(emails) == 1:
        dispatch_email_async(subject, text_body, html_body, to_emails=emails)
    else:
        dispatch_email_async(subject, text_body, html_body, bcc_emails=emails)


def send_notification_email(notification):
    """Automatically mirror a CampusNotification to SMTP email in a background thread."""
    if not notification or not notification.is_active:
        return
    if _should_skip_email(notification.title):
        return

    cat_label = CATEGORY_LABELS.get(notification.category, "Fello Campus")
    subject = f"[Fello - {cat_label}] {notification.title}"

    # 1. Targeted student notification
    if notification.target_user_id and notification.target_user:
        email = getattr(notification.target_user, "email", "")
        if not email:
            return
        name = getattr(notification.target_user, "display_name", None) or getattr(notification.target_user, "full_name", None) or "Student"
        greeting = f"Hello {name},"
        text_body = f"{greeting}\n\n{notification.title}\n\n{notification.message}\n\nOpen the Fello app to view details."
        html_body = _build_html_body(greeting, cat_label, notification.title, notification.message)
        dispatch_email_async(subject, text_body, html_body, to_emails=[email])
        return

    # 2. Admin-only alert
    if notification.category == "admin" or (notification.action_url or "").startswith("/(app)/admin"):
        from accounts.models import AdminAccount

        admin_emails = list(AdminAccount.objects.filter(is_active=True).values_list("email", flat=True))
        if not admin_emails:
            return
        greeting = "Hello Admin,"
        text_body = f"{greeting}\n\n{notification.title}\n\n{notification.message}\n\nOpen Admin Center to review."
        html_body = _build_html_body(greeting, "Admin Center", notification.title, notification.message)
        dispatch_email_async(subject, text_body, html_body, bcc_emails=admin_emails)
        return

    # 3. Campus-wide broadcast from admin -> BCC all active students
    from accounts.models import User as AccountsUser

    student_emails = list(AccountsUser.objects.filter(is_active=True, role="student").values_list("email", flat=True))
    if not student_emails:
        return
    greeting = "Hello LGU Student,"
    text_body = f"{greeting}\n\n{notification.title}\n\n{notification.message}\n\nOpen the Fello app to view details."
    html_body = _build_html_body(greeting, cat_label, notification.title, notification.message)
    dispatch_email_async(subject, text_body, html_body, bcc_emails=student_emails)
