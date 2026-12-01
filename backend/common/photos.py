from rest_framework import serializers

MAX_PHOTO_BYTES = 5 * 1024 * 1024
PHOTO_EXTENSIONS = (".jpg", ".jpeg", ".png", ".webp")


def validate_profile_photo(photo):
    """Size and type rules for profile pictures. DRF's ImageField has already checked it really is an image."""
    if not photo.name.lower().endswith(PHOTO_EXTENSIONS):
        raise serializers.ValidationError("Only JPG, PNG or WebP images are allowed.")
    if photo.size > MAX_PHOTO_BYTES:
        raise serializers.ValidationError("The photo must be 5MB or smaller.")


def profile_photo_field(**kwargs):
    return serializers.ImageField(validators=[validate_profile_photo], **kwargs)


def photo_url(profile, request=None):
    if profile is None or not profile.photo:
        return None
    url = profile.photo.url
    return request.build_absolute_uri(url) if request else url
