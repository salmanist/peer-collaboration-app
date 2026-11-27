from django.urls import path

from .views import ReportCreateView, ReportEligibilityView, StudentReviewView, ProviderReviewView

urlpatterns = [
    path("", ReportCreateView.as_view(), name="report-create"),
    path("student-reviews/", StudentReviewView.as_view(), name="student-review"),
    path("provider-reviews/", ProviderReviewView.as_view(), name="provider-review"),
    path("eligibility/", ReportEligibilityView.as_view(), name="report-eligibility"),
]
