import os

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import Q

from accounts.audit import audit
from accounts.models import User


class Command(BaseCommand):
    help = (
        "Create/refresh the single administrator account (password from ADMIN_PASSWORD in .env) and "
        "demote every other account that holds admin power back to a plain student."
    )

    def add_arguments(self, parser):
        parser.add_argument("--email", default=os.environ.get("ADMIN_EMAIL", "admin@lgu.edu.pk"))

    @transaction.atomic
    def handle(self, *args, **opts):
        email = opts["email"].strip().lower()
        password = os.environ.get("ADMIN_PASSWORD", "")
        if not password:
            raise CommandError("Set ADMIN_PASSWORD in the backend .env first (never pass it on the command line).")
        try:
            validate_password(password)
        except ValidationError as exc:
            raise CommandError("ADMIN_PASSWORD is too weak: " + " ".join(exc.messages))

        demoted = User.objects.filter(
            Q(role=User.Role.ADMIN) | Q(is_staff=True) | Q(is_superuser=True)
        ).exclude(email__iexact=email)
        for user in demoted:
            user.role, user.is_staff, user.is_superuser = User.Role.STUDENT, False, False
            user.session_version += 1  # their old admin tokens stop working immediately
            user.save()
            audit(None, "role_demoted", actor=None, target=user, email=user.email)
            self.stdout.write(f"Demoted to student: {user.email}")

        admin, created = User.objects.get_or_create(email=email)
        admin.role, admin.is_staff, admin.is_active, admin.is_email_verified = User.Role.ADMIN, True, True, True
        admin.is_superuser = False  # app admin only; Django's /admin/ superuser power is not needed
        admin.set_password(password)
        admin.session_version += 1
        admin.failed_logins, admin.locked_until = 0, None
        admin.save()
        audit(None, "admin_account_created" if created else "admin_password_set", actor=None, target=admin, email=email)
        self.stdout.write(self.style.SUCCESS(f"{'Created' if created else 'Updated'} administrator {email}."))
