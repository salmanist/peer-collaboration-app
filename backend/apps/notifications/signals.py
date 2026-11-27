from django.db import transaction
from django.db.models.signals import post_save
from django.dispatch import receiver

from .models import CampusNotification
from .realtime import push_new


@receiver(post_save, sender=CampusNotification)
def notification_created(sender, instance, created, **kwargs):
    if created and instance.is_active:
        transaction.on_commit(lambda: push_new(instance))
