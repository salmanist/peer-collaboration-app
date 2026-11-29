from django.conf import settings
from django.contrib.auth.password_validation import validate_password
from rest_framework import serializers

from .models import PersonalProfile, StudentRoster, User


class PersonalProfileSerializer(serializers.ModelSerializer):
    skills = serializers.ListField(child=serializers.CharField(max_length=100), required=False)
    gender = serializers.CharField(max_length=10, required=False, allow_blank=True)

    class Meta:
        model = PersonalProfile
        fields = ["bio", "skills", "gender"]

    def to_internal_value(self, data):
        if set(data.keys()) - set(self.fields):
            raise serializers.ValidationError({"detail": "University and account details cannot be edited here."})
        return super().to_internal_value(data)


class RegisterSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, validators=[validate_password])

    class Meta:
        model = User
        fields = ["email", "password"]

    def validate_email(self, email):
        email = email.lower()
        from .models import AdminAccount
        if User.objects.filter(email=email, role=User.Role.ADMIN).exists() or AdminAccount.objects.filter(email=email).exists():
            raise serializers.ValidationError("This email can't be used for registration.")
        if not email.endswith("@" + settings.LGU_EMAIL_DOMAIN):
            raise serializers.ValidationError(
                f"Registration is only open to @{settings.LGU_EMAIL_DOMAIN} email addresses."
            )
        roster = StudentRoster.objects.filter(email=email).select_related("dept").first()
        if not roster:
            raise serializers.ValidationError(
                "This email isn't on the official LGU student roster. Contact your department if this is a mistake."
            )
        from .alumni import is_roster_entry_alumni

        alumni, expired_at = is_roster_entry_alumni(roster)
        if alumni:
            raise serializers.ValidationError(
                f"This email belongs to a graduated (Alumni) session (valid until {expired_at}) and cannot register. If you are covering an extra subject, please contact Student Affairs."
            )
        if User.objects.filter(email=email).exists():
            raise serializers.ValidationError("An account with this email already exists.")
        return email

    def create(self, validated_data):
        return User.objects.create_user(
            email=validated_data["email"],
            password=validated_data["password"],
        )


class VerifyEmailSerializer(serializers.Serializer):
    email = serializers.EmailField()
    code = serializers.CharField(max_length=6)


class ForgotPasswordSerializer(serializers.Serializer):
    email = serializers.EmailField()


class ResendCodeSerializer(serializers.Serializer):
    email = serializers.EmailField()
    channel = serializers.ChoiceField(choices=["email", "sms"], default="email")


class ResetPasswordSerializer(serializers.Serializer):
    email = serializers.EmailField()
    code = serializers.CharField(max_length=6)
    # Omitted = "just check the code" (step 1 of the reset flow); the code is only consumed with a password.
    new_password = serializers.CharField(min_length=6, required=False)


class UserSerializer(serializers.ModelSerializer):
    bio = serializers.SerializerMethodField()
    phone_number = serializers.CharField(read_only=True)
    skills = serializers.SerializerMethodField()

    def get_bio(self, obj):
        return getattr(getattr(obj, "personal_profile", None), "bio", "")

    def get_skills(self, obj):
        return getattr(getattr(obj, "personal_profile", None), "skills", [])
    full_name = serializers.CharField(read_only=True)
    display_name = serializers.CharField(read_only=True)
    roll_number = serializers.CharField(read_only=True)
    roll_no = serializers.CharField(read_only=True)
    department = serializers.CharField(read_only=True)
    dept_name = serializers.CharField(read_only=True)
    dept_id = serializers.IntegerField(read_only=True)
    enrollment_year = serializers.CharField(read_only=True)
    gender = serializers.CharField(read_only=True)

    class Meta:
        model = User
        fields = [
            "bio", "phone_number", "skills",
            "id",
            "email",
            "full_name",
            "display_name",
            "roll_number",
            "roll_no",
            "department",
            "dept_name",
            "dept_id",
            "enrollment_year",
            "gender",
            "role",
            "is_email_verified",
            "created_at",
        ]
        read_only_fields = [
            "id",
            "email",
            "full_name",
            "display_name",
            "roll_number",
            "roll_no",
            "department",
            "dept_name",
            "dept_id",
            "enrollment_year",
            "gender",
            "role",
            "is_email_verified",
            "created_at",
        ]
