"""Alumni / graduation eligibility rules for LGU student accounts.

Degree durations:
- BS (4 years): e.g. SP23 -> valid through SP27 (expires starting FA27).
- MS, ADP, POST ADP, MPHIL (2 years): e.g. SP26 -> valid through SP28 (expires starting FA28).

Academic calendar:
- Spring (SP): Jan 1 - Jun 30  (half = 0)
- Fall   (FA): Jul 1 - Dec 31  (half = 1)

Admins can extend a student's access by setting `user.active_until_session`
(e.g. "FA27") when a student is covering an extra/failed subject. Only one extension exists at a time:
- a semester extension is stored as "FA27" / "SP27";
- a summer extension is stored as "SU27" and lasts until 31 August of that year.
"""
from __future__ import annotations

import re
from datetime import date
from django.utils import timezone

# Matches SP23, FA21, FALL24, SPRING23, SP-23, FA_22, etc.
_SESSION_RE = re.compile(r"\b(SPRING|FALL|SP|FA)[-_\s]?(\d{2,4})\b", re.IGNORECASE)
_YEAR_ONLY_RE = re.compile(r"\b(20\d{2})\b")

# Two-year degree indicators (checked against email, roll_no, dept_name, enrollment_year).
_TWO_YEAR_RE = re.compile(
    r"(post[-_\s]?adp|\badp[a-z0-9]*\b|m\.?phil|\bms[a-z]{1,6}\b|\bms[-_\s])",
    re.IGNORECASE,
)

ALUMNI_LOGIN_ERROR = (
    "Your degree programme has ended, so your access has been removed. "
    "If you are enrolling for an extra semester, please contact the admin."
)


def _normalize_year(raw: str) -> int:
    yr = int(raw)
    return 2000 + yr if yr < 100 else yr


def parse_session(text: str | None) -> tuple[int, int] | None:
    """Parse a session string into (year, half) where half=0 is Spring (SP) and half=1 is Fall (FA)."""
    if not text:
        return None
    m = _SESSION_RE.search(str(text))
    if m:
        term = m.group(1).upper()
        year = _normalize_year(m.group(2))
        half = 0 if term.startswith("SP") else 1
        return (year, half)
    m_yr = _YEAR_ONLY_RE.search(str(text))
    if m_yr:
        return (int(m_yr.group(1)), 0)
    return None


def format_session(session: tuple[int, int] | None) -> str:
    if not session:
        return ""
    year, half = session
    prefix = "SP" if half == 0 else "FA"
    return f"{prefix}{year % 100:02d}"


def session_ordinal(session: tuple[int, int]) -> int:
    return session[0] * 2 + session[1]


def from_ordinal(ordinal: int) -> tuple[int, int]:
    return (ordinal // 2, ordinal % 2)


def add_semesters(session: tuple[int, int], semesters: int) -> tuple[int, int]:
    return from_ordinal(session_ordinal(session) + semesters)


_SUMMER_RE = re.compile(r"^\s*(?:SUMMER|SU)[-_\s]?(\d{2,4})\s*$", re.IGNORECASE)


def parse_summer(text: str | None) -> int | None:
    """Year of a summer extension such as "SU27", else None."""
    m = _SUMMER_RE.match(str(text or ""))
    return _normalize_year(m.group(1)) if m else None


def summer_end(year: int) -> date:
    return date(year, 8, 31)


def format_summer(year: int) -> str:
    return f"SU{year % 100:02d}"


def next_summer_session(today: date | None = None) -> str:
    """The next summer that has not ended yet, e.g. "SU27" in December 2026."""
    d = today or timezone.localdate()
    return format_summer(d.year if d <= summer_end(d.year) else d.year + 1)


def session_end_date(text: str | None) -> date | None:
    """Last day of an SPxx, FAxx or SUxx session (None if unreadable)."""
    summer = parse_summer(text)
    if summer:
        return summer_end(summer)
    session = parse_session(text)
    if not session:
        return None
    year, half = session
    return date(year, 6, 30) if half == 0 else date(year, 12, 31)


def current_session(today: date | None = None) -> tuple[int, int]:
    d = today or timezone.localdate()
    return (d.year, 0 if d.month <= 6 else 1)


def detect_degree_years(email: str = "", roll_no: str = "", dept_name: str = "", enrollment_year: str = "") -> tuple[int, str]:
    """Return (duration_years, label): 2 for MS/ADP/POST ADP/MPHIL, 4 for BS (default)."""
    local_part = (email or "").split("@")[0]
    haystack = f" {local_part} {roll_no} {dept_name} {enrollment_year} "
    if _TWO_YEAR_RE.search(haystack):
        return (2, "MS/ADP/MPhil (2 yr)")
    return (4, "BS (4 yr)")


def extract_enrollment_session(email: str = "", enrollment_year: str = "", roll_no: str = "") -> tuple[int, int] | None:
    """Prefer roster enrollment_year, then email prefix, then roll_no."""
    return parse_session(enrollment_year) or parse_session(email) or parse_session(roll_no)


def get_student_graduation_info(user, today: date | None = None) -> dict:
    """Compute enrollment session, degree type, valid-until session, and alumni status for a User."""
    if getattr(user, "role", None) == "admin":
        return {
            "enrollment_session": "",
            "degree_type": "Admin",
            "degree_years": 0,
            "base_expiry_session": "",
            "valid_until_session": "",
            "active_until_session": "",
            "is_alumni": False,
        }

    roster = user.roster_entry
    enroll_raw = (roster.enrollment_year if roster else "") or ""
    roll_raw = (roster.roll_no if roster else "") or ""
    dept_raw = (roster.dept_name if roster else "") or ""

    enroll_sess = extract_enrollment_session(user.email, enroll_raw, roll_raw)
    years, degree_label = detect_degree_years(user.email, roll_raw, dept_raw, enroll_raw)
    override_raw = getattr(user, "active_until_session", "")
    summer_year = parse_summer(override_raw)
    override_sess = None if summer_year else parse_session(override_raw)

    base_expiry = add_semesters(enroll_sess, years * 2) if enroll_sess else None
    effective_expiry = base_expiry
    if override_sess and (effective_expiry is None or session_ordinal(override_sess) > session_ordinal(effective_expiry)):
        effective_expiry = override_sess

    cur = current_session(today)
    is_alumni = bool(effective_expiry and session_ordinal(cur) > session_ordinal(effective_expiry))
    valid_until = format_session(effective_expiry)
    # A summer extension only matters if it ends later than the student's normal access.
    if summer_year and effective_expiry and summer_end(summer_year) > session_end_date(valid_until):
        valid_until = format_summer(summer_year)
        is_alumni = (today or timezone.localdate()) > summer_end(summer_year)

    return {
        "enrollment_session": format_session(enroll_sess),
        "degree_type": degree_label,
        "degree_years": years,
        "base_expiry_session": format_session(base_expiry),
        "valid_until_session": valid_until,
        "active_until_session": format_summer(summer_year) if summer_year else format_session(override_sess),
        "is_alumni": is_alumni,
    }


def is_roster_entry_alumni(roster_entry, today: date | None = None) -> tuple[bool, str]:
    """Check if an unregistered StudentRoster entry has already graduated."""
    enroll_sess = extract_enrollment_session(
        roster_entry.email,
        roster_entry.enrollment_year or "",
        roster_entry.roll_no or "",
    )
    if not enroll_sess:
        return (False, "")
    years, _ = detect_degree_years(
        roster_entry.email,
        roster_entry.roll_no or "",
        roster_entry.dept_name or "",
        roster_entry.enrollment_year or "",
    )
    expiry = add_semesters(enroll_sess, years * 2)
    cur = current_session(today)
    return (session_ordinal(cur) > session_ordinal(expiry), format_session(expiry))


def next_extension_session(user, today: date | None = None) -> str:
    """Compute the next semester when an admin extends a student's status by +1 semester.

    - If the student is already past graduation (alumni), extend to at least the current semester
      (so they can log in immediately for this semester).
    - If they are still active (e.g. valid through SP27), extend by +1 semester (to FA27).
    """
    info = get_student_graduation_info(user, today)
    cur = current_session(today)
    # A summer extension is replaced by the semester one, so count from the normal end session.
    summer = parse_summer(info["valid_until_session"])
    valid = parse_session(info["base_expiry_session"] if summer else info["valid_until_session"])
    if not valid or session_ordinal(valid) < session_ordinal(cur):
        return format_session(cur)
    return format_session(add_semesters(valid, 1))
