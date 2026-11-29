from datetime import timedelta

from django.conf import settings
from django.utils import timezone
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from .models import ChatbotQuery
from .serializers import AskSerializer
from .services import search_chunks, write_answer

NOT_FOUND_ANSWER = "I could not find that in the documents."
CHAT_RETENTION_DAYS = 7


def _prune_expired_history(user):
    cutoff = timezone.now() - timedelta(days=CHAT_RETENTION_DAYS)
    ChatbotQuery.objects.filter(user=user, created_at__lt=cutoff).delete()


class AskThrottle(UserRateThrottle):
    rate = "10/min"  # protects the free Gemini quota


class AskView(APIView):
    permission_classes = [permissions.IsAuthenticated]
    throttle_classes = [AskThrottle]

    def post(self, request):
        serializer = AskSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        question = serializer.validated_data["question"]

        try:
            chunks = search_chunks(question, settings.CHATBOT_CONTEXT_CHUNKS)
            relevant = [c for c in chunks if c.keyword_hit or 1 - c.distance >= settings.CHATBOT_MIN_SIMILARITY]
            answer = write_answer(question, relevant) if relevant else NOT_FOUND_ANSWER
        except Exception:  # Gemini error, timeout or both models failing
            return Response({"detail": "The assistant is busy. Please try again shortly."}, status=status.HTTP_503_SERVICE_UNAVAILABLE)

        was_answered = bool(relevant) and answer != NOT_FOUND_ANSWER
        _prune_expired_history(request.user)
        ChatbotQuery.objects.create(user=request.user, question=question, answer=answer, was_answered=was_answered)
        sources = [
            {"document": c.document.title, "page": c.page_number, "similarity": round(1 - c.distance, 4)}
            for c in relevant
        ] if was_answered else []
        return Response({"answer": answer, "was_answered": was_answered, "sources": sources})


class ChatbotHistoryView(APIView):
    """Returns the user's chatbot conversation from the last 7 days (auto-deleting older entries)."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        _prune_expired_history(request.user)
        rows = ChatbotQuery.objects.filter(user=request.user).order_by("created_at")
        items = [
            {
                "id": row.id,
                "question": row.question,
                "answer": row.answer,
                "was_answered": row.was_answered,
                "created_at": row.created_at.isoformat(),
            }
            for row in rows
        ]
        return Response({"items": items, "retention_days": CHAT_RETENTION_DAYS})

    def delete(self, request):
        ChatbotQuery.objects.filter(user=request.user).delete()
        return Response({"status": "cleared"})
