from types import SimpleNamespace

from django.db import migrations, models


def mark_existing_alumni(apps, schema_editor):
    """Students already expired today are not emailed: record their expiry as already notified."""
    from accounts.alumni import get_student_graduation_info

    User = apps.get_model("accounts", "User")
    Roster = apps.get_model("accounts", "StudentRoster")
    # Historical models have no properties such as dept_name, so wrap the roster rows too.
    rosters = {
        r.email.strip().lower(): SimpleNamespace(
            enrollment_year=r.enrollment_year, roll_no=r.roll_no, dept_name=r.dept.name if r.dept else ""
        )
        for r in Roster.objects.select_related("dept")
    }
    for user in User.objects.filter(role="student"):
        stand_in = SimpleNamespace(
            role=user.role,
            email=user.email,
            active_until_session=user.active_until_session,
            roster_entry=rosters.get(user.email.strip().lower()),
        )
        info = get_student_graduation_info(stand_in)
        if info["is_alumni"]:
            User.objects.filter(pk=user.pk).update(alumni_notified_for=info["valid_until_session"])


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0013_standalone_adminaccount"),
    ]

    operations = [
        migrations.AddField(
            model_name="user",
            name="alumni_notified_for",
            field=models.CharField(blank=True, default="", max_length=16),
        ),
        migrations.RunPython(mark_existing_alumni, migrations.RunPython.noop),
    ]
