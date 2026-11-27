"""0003 was state-only, so a database built from scratch still has the old accounts_user columns
(full_name NOT NULL, department, enrollment_year) that the live Neon DB no longer has, and lacks the roster
columns it added. Both statements are no-ops on the live DB and make fresh/test databases match the models."""

from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [("accounts", "0008_rbac_session_audit")]

    operations = [
        migrations.RunSQL(
            sql="ALTER TABLE accounts_user DROP COLUMN IF EXISTS full_name, "
            "DROP COLUMN IF EXISTS department, DROP COLUMN IF EXISTS enrollment_year;"
            "ALTER TABLE accounts_studentroster "
            "ADD COLUMN IF NOT EXISTS dept_id bigint NULL REFERENCES common_department(id) DEFERRABLE INITIALLY DEFERRED, "
            "ADD COLUMN IF NOT EXISTS enrollment_year varchar(50) NOT NULL DEFAULT '', "
            "ADD COLUMN IF NOT EXISTS full_name varchar(150) NOT NULL DEFAULT '', "
            "ADD COLUMN IF NOT EXISTS gender varchar(6) NOT NULL DEFAULT 'other', "
            "ADD COLUMN IF NOT EXISTS phone_number varchar(20) NOT NULL DEFAULT '', "
            "ADD COLUMN IF NOT EXISTS roll_no varchar(50) NOT NULL DEFAULT '';",
            reverse_sql=migrations.RunSQL.noop,
        )
    ]
