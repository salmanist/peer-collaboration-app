"""Online sessions run on Google Meet, Zoom or Discord only."""
from urllib.parse import urlsplit

HOSTS = ("meet.google.com", "discord.com", "discord.gg", "zoom.us")
MESSAGE = "Use a Google Meet, Zoom or Discord link (https)."


def clean_meeting_link(url):
    """Return the trimmed link, or None when it is not an https link on an allowed platform."""
    url = (url or "").strip()
    if not url or len(url) > 255:
        return None
    try:
        parts = urlsplit(url)
        host = (parts.hostname or "").lower()
    except ValueError:
        return None
    if parts.scheme != "https" or parts.username or parts.password:
        return None
    if host in HOSTS or host.endswith(".zoom.us") or host.endswith(".discord.com"):
        return url
    return None
