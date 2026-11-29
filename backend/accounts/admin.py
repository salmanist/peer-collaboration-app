from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from .models import AdminAccount, EmailVerification, StudentRoster, User


@admin.register(User)
class AccountAdmin(UserAdmin):
    model = User
    ordering = ["email"]
    list_display = ["email", "full_name", "department", "role", "is_email_verified", "is_active", "created_at"]
    list_filter = ["role", "is_active", "is_email_verified"]
    search_fields = ["email"]
    fieldsets = (
        (None, {"fields": ("email", "password")}),
        ("Role & Permissions", {"fields": ("role", "is_email_verified", "is_active", "is_staff", "is_superuser", "groups", "user_permissions")}),
        ("Dates", {"fields": ("last_login",)}),
    )
    add_fieldsets = (
        (None, {
            "classes": ("wide",),
            "fields": ("email", "password1", "password2", "is_active", "is_staff"),
        }),
    )
    readonly_fields = ["last_login"]


@admin.register(EmailVerification)
class EmailVerificationAdmin(admin.ModelAdmin):
    list_display = ["user", "code", "expires_at", "created_at"]
    search_fields = ["user__email"]


@admin.register(StudentRoster)
class StudentRosterAdmin(admin.ModelAdmin):
    list_display = ["email", "full_name", "dept", "enrollment_year", "phone_number", "imported_at"]
    search_fields = ["email", "full_name", "dept__name", "dept__short_name"]


from .models import AuditLog  # noqa: E402


@admin.register(AuditLog)
class AuditLogAdmin(admin.ModelAdmin):
    """Read-only: nobody can add, edit or delete audit entries."""

    list_display = ["created_at", "action", "actor_email", "target_type", "target_id", "ip_address"]
    list_filter = ["action"]
    search_fields = ["actor_email", "action"]

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(AdminAccount)
class AdminAccountAdmin(admin.ModelAdmin):
    list_display = ["email", "full_name", "is_active", "password_updated_at", "updated_at"]
    search_fields = ["email", "full_name"]
