from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0012_adminaccount"),
    ]

    operations = [
        migrations.RemoveField(
            model_name="adminaccount",
            name="user",
        ),
        migrations.RenameField(
            model_name="adminaccount",
            old_name="password_hash",
            new_name="password",
        ),
        migrations.AddField(
            model_name="adminaccount",
            name="failed_logins",
            field=models.PositiveSmallIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="adminaccount",
            name="locked_until",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="adminaccount",
            name="session_version",
            field=models.PositiveIntegerField(default=0),
        ),
    ]
