from django.urls import path
from .admin_module_views import AdminModuleView

from .admin_views import (
    AdminAuditLogView,
    AdminChangePasswordView,
    AdminCatalogView,
    AdminLostFoundView,
    AdminMarketplaceView,
    AdminOverviewView,
    AdminReportsView,
    AdminPendingSummaryView,
    AdminTutoringView,
    AdminUsersView,
)

urlpatterns = [
    path("modules/<str:module>/", AdminModuleView.as_view(), name="admin-module"),
    path("overview/", AdminOverviewView.as_view(), name="admin-overview"),
    path("pending-summary/", AdminPendingSummaryView.as_view(), name="admin-pending-summary"),
    path("marketplace/", AdminMarketplaceView.as_view(), name="admin-marketplace"),
    path("lost-and-found/", AdminLostFoundView.as_view(), name="admin-lost-found"),
    path("reports/", AdminReportsView.as_view(), name="admin-reports"),
    path("tutoring/", AdminTutoringView.as_view(), name="admin-tutoring"),
    path("audit-log/", AdminAuditLogView.as_view(), name="admin-audit-log"),
    path("users/", AdminUsersView.as_view(), name="admin-users"),
    path("catalog/", AdminCatalogView.as_view(), name="admin-catalog"),
    path("change-password/", AdminChangePasswordView.as_view(), name="admin-change-password"),
]
