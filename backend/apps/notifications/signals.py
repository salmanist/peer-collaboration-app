from django.db import transaction
from django.db.models.signals import post_save
from django.dispatch import receiver

from .email_delivery import send_notification_email
from .models import CampusNotification
from .realtime import push_new


@receiver(post_save, sender=CampusNotification)
def notification_created(sender, instance, created, **kwargs):
    if created and instance.is_active:
        def _after_commit():
            push_new(instance)
            send_notification_email(instance)

        transaction.on_commit(_after_commit)
