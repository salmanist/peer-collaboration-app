from django.urls import path

from .views import AskView, ChatbotHistoryView

urlpatterns = [
    path("ask/", AskView.as_view(), name="chatbot-ask"),
    path("history/", ChatbotHistoryView.as_view(), name="chatbot-history"),
]
