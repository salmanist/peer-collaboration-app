from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.shortcuts import get_object_or_404
from django_filters.rest_framework import DjangoFilterBackend
from rest_framework import filters, generics, parsers, permissions
from rest_framework.exceptions import PermissionDenied, ValidationError
from django.db import transaction
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.notifications.models import create_user_notification
from .models import PublicResourceOffer, PublicResourceOfferChatMessage, PublicResourceRequest, ResourceChatMessage, ResourceInterestRequest, ResourceListing
from .permissions import IsPublicResourceRequestOwner, IsResourceListingOwner
from .serializers import (
    PublicResourceRequestSerializer,
    PublicResourceRequestStatusSerializer,
    PublicResourceOfferSerializer,
    PublicResourceOfferChatMessageSerializer,
    ResourceChatMessageSerializer,
    ResourceInterestRequestSerializer,
    ResourceListingSerializer,
    ResourceListingStatusSerializer,
)


class ResourceListingListCreateView(generics.ListCreateAPIView):
    serializer_class = ResourceListingSerializer
    permission_classes = [permissions.IsAuthenticated]
    filter_backends = [
        DjangoFilterBackend,
        filters.SearchFilter,
        filters.OrderingFilter,
    ]
    filterset_fields = {
        "category": ["exact"],
        "condition": ["exact"],
        "exchange_type": ["exact"],
        "status": ["exact"],
        "course": ["exact", "icontains"],
    }
    search_fields = ["title", "description", "course"]
    ordering_fields = ["created_at", "title", "price"]
    ordering = ["-created_at"]

    def get_queryset(self):
        return ResourceListing.objects.select_related("owner").all()

    def get_serializer_context(self):
        context = super().get_serializer_context()
        request = self.request
        if request and request.user and request.user.is_authenticated:
            reqs = ResourceInterestRequest.objects.filter(
                requester=request.user
            ).values_list("resource_id", "id")
            context["user_interest_requests"] = dict(reqs)
        return context

    def perform_create(self, serializer):
        listing = serializer.save(owner=self.request.user)
        try:
            from accounts.models import User as AccountsUser
            from apps.notifications.email_delivery import send_module_alert_emails
            owner_name = getattr(self.request.user, "full_name", None) or self.request.user.email
            emails = list(
                AccountsUser.objects.filter(is_active=True, role="student")
                .exclude(pk=self.request.user.pk)
                .values_list("email", flat=True)
            )
            send_module_alert_emails(
                title=f"New Marketplace Item: {listing.title}",
                message=f"{owner_name} shared '{listing.title}' ({listing.get_exchange_type_display()}) on the Campus Marketplace.",
                category="resources",
                recipient_emails=emails,
            )
        except Exception:
            pass


class ResourceListingDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = ResourceListingSerializer
    permission_classes = [
        permissions.IsAuthenticated,
        IsResourceListingOwner,
    ]

    def get_queryset(self):
        return ResourceListing.objects.select_related("owner").all()

    def get_serializer_context(self):
        context = super().get_serializer_context()
        request = self.request
        if request and request.user and request.user.is_authenticated:
            reqs = ResourceInterestRequest.objects.filter(
                requester=request.user
            ).values_list("resource_id", "id")
            context["user_interest_requests"] = dict(reqs)
        return context


class MyResourceListingListView(generics.ListAPIView):
    serializer_class = ResourceListingSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return (
            ResourceListing.objects.select_related("owner")
            .filter(owner=self.request.user)
            .order_by("-created_at")
        )

    def get_serializer_context(self):
        context = super().get_serializer_context()
        request = self.request
        if request and request.user and request.user.is_authenticated:
            reqs = ResourceInterestRequest.objects.filter(
                requester=request.user
            ).values_list("resource_id", "id")
            context["user_interest_requests"] = dict(reqs)
        return context


class ResourceListingStatusUpdateView(generics.UpdateAPIView):
    serializer_class = ResourceListingStatusSerializer
    permission_classes = [
        permissions.IsAuthenticated,
        IsResourceListingOwner,
    ]

    def get_queryset(self):
        queryset = ResourceListing.objects.select_related("owner").all()
        exchange_type_in = self.request.query_params.get("exchange_type__in")
        if exchange_type_in:
            types = [t.strip() for t in exchange_type_in.split(",") if t.strip()]
            if types:
                queryset = queryset.filter(exchange_type__in=types)
        return queryset


class PublicResourceRequestListCreateView(generics.ListCreateAPIView):
    serializer_class = PublicResourceRequestSerializer
    permission_classes = [permissions.IsAuthenticated]
    filter_backends = [DjangoFilterBackend, filters.SearchFilter, filters.OrderingFilter]
    filterset_fields = {
        "category": ["exact"],
        "desired_exchange_type": ["exact"],
        "status": ["exact"],
        "course": ["exact", "icontains"],
    }
    search_fields = ["title", "description", "course"]
    ordering_fields = ["created_at", "title"]
    ordering = ["-created_at"]

    def get_queryset(self):
        return PublicResourceRequest.objects.select_related("requester").all()

    def perform_create(self, serializer):
        req_item = serializer.save(requester=self.request.user)
        try:
            from accounts.models import User as AccountsUser
            from apps.notifications.email_delivery import send_module_alert_emails
            req_name = getattr(self.request.user, "full_name", None) or self.request.user.email
            emails = list(
                AccountsUser.objects.filter(is_active=True, role="student")
                .exclude(pk=self.request.user.pk)
                .values_list("email", flat=True)
            )
            send_module_alert_emails(
                title=f"Item Requested in Marketplace: {req_item.title}",
                message=f"{req_name} is looking for '{req_item.title}'. Open the Marketplace in Fello if you can offer it.",
                category="resources",
                recipient_emails=emails,
            )
        except Exception:
            pass


class MyPublicResourceRequestListView(generics.ListAPIView):
    serializer_class = PublicResourceRequestSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return (
            PublicResourceRequest.objects.select_related("requester")
            .filter(requester=self.request.user)
            .order_by("-created_at")
        )


class PublicResourceRequestDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = PublicResourceRequestSerializer
    permission_classes = [permissions.IsAuthenticated, IsPublicResourceRequestOwner]

    def get_queryset(self):
        return PublicResourceRequest.objects.select_related("requester").all()


class PublicResourceRequestStatusUpdateView(generics.UpdateAPIView):
    serializer_class = PublicResourceRequestStatusSerializer
    permission_classes = [permissions.IsAuthenticated, IsPublicResourceRequestOwner]

    def get_queryset(self):
        return PublicResourceRequest.objects.select_related("requester").all()


class PublicResourceOfferCreateView(generics.CreateAPIView):
    serializer_class = PublicResourceOfferSerializer
    permission_classes = [permissions.IsAuthenticated]

    def perform_create(self, serializer):
        public_request = get_object_or_404(
            PublicResourceRequest.objects.select_related("requester"),
            pk=self.kwargs["public_request_id"],
        )
        if public_request.requester_id == self.request.user.id:
            raise ValidationError({"detail": "You cannot send an offer for your own request."})
        if public_request.status != PublicResourceRequest.Status.OPEN:
            raise ValidationError({"detail": "Only open resource requests can receive offers."})
        offer = serializer.save(public_request=public_request, offerer=self.request.user)
        try:
            offerer_name = getattr(self.request.user, "full_name", None) or self.request.user.email
            create_user_notification(
                recipient=public_request.requester,
                title="New Resource Offer Received",
                message=f"{offerer_name} offered an item for your Marketplace request '{public_request.title}'.",
                priority="high",
                sender=self.request.user,
                category="resources",
                action_url="/(app)/resources/requests",
            )
            create_user_notification(
                recipient=self.request.user,
                title="Marketplace Offer Sent",
                message=f"Your offer for '{public_request.title}' has been sent. You will be notified when they respond.",
                priority="normal",
                sender=self.request.user,
                category="resources",
                action_url="/(app)/resources/requests",
            )
        except Exception:
            pass


class IncomingPublicResourceOfferListView(generics.ListAPIView):
    serializer_class = PublicResourceOfferSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return (
            PublicResourceOffer.objects.select_related("public_request", "offerer")
            .filter(public_request__requester=self.request.user)
            .order_by("-created_at")
        )


class MyPublicResourceOfferListView(generics.ListAPIView):
    serializer_class = PublicResourceOfferSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return (
            PublicResourceOffer.objects.select_related("public_request", "offerer")
            .filter(offerer=self.request.user)
            .order_by("-created_at")
        )


class PublicResourceOfferStatusUpdateView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def patch(self, request, pk):
        requested_status = request.data.get("status")
        with transaction.atomic():
            offer = get_object_or_404(
                PublicResourceOffer.objects.select_for_update().select_related("public_request", "offerer"),
                pk=pk,
            )
            is_requester = offer.public_request.requester_id == request.user.id
            is_offerer = offer.offerer_id == request.user.id

            if is_requester and offer.status == PublicResourceOffer.Status.PENDING:
                allowed_statuses = {
                    PublicResourceOffer.Status.ACCEPTED,
                    PublicResourceOffer.Status.DECLINED,
                }
            elif is_offerer and offer.status == PublicResourceOffer.Status.PENDING:
                allowed_statuses = {PublicResourceOffer.Status.CANCELLED}
            elif (is_requester or is_offerer) and offer.status == PublicResourceOffer.Status.ACCEPTED:
                allowed_statuses = {PublicResourceOffer.Status.COMPLETED}
            else:
                allowed_statuses = set()

            if requested_status not in allowed_statuses:
                raise ValidationError({"detail": "This offer cannot be updated in that way."})

            offer.status = requested_status
            offer.save(update_fields=["status", "updated_at"])

            if requested_status == PublicResourceOffer.Status.ACCEPTED:
                public_request = offer.public_request
                public_request.status = PublicResourceRequest.Status.FULFILLED
                public_request.save(update_fields=["status", "updated_at"])
                PublicResourceOffer.objects.filter(
                    public_request=public_request,
                    status=PublicResourceOffer.Status.PENDING,
                ).exclude(pk=offer.pk).update(status=PublicResourceOffer.Status.DECLINED)

        return Response(PublicResourceOfferSerializer(offer).data)


class PublicResourceOfferChatMessageListView(generics.ListCreateAPIView):
    serializer_class = PublicResourceOfferChatMessageSerializer
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [parsers.MultiPartParser, parsers.FormParser, parsers.JSONParser]

    def get_offer(self):
        offer = get_object_or_404(
            PublicResourceOffer.objects.select_related("public_request"),
            pk=self.kwargs["offer_id"],
        )
        is_participant = self.request.user.id in {
            offer.offerer_id,
            offer.public_request.requester_id,
        }
        if not is_participant or offer.status not in {PublicResourceOffer.Status.ACCEPTED, PublicResourceOffer.Status.COMPLETED}:
            raise PermissionDenied("This chat is not available to you.")
        return offer

    def get_queryset(self):
        offer = self.get_offer()
        return PublicResourceOfferChatMessage.objects.select_related("sender").filter(
            public_offer=offer
        )

    def list(self, request, *args, **kwargs):
        offer = self.get_offer()
        res = super().list(request, *args, **kwargs)
        if isinstance(res.data, dict):
            res.data["partner_id"] = offer.public_request.requester_id if request.user.id == offer.offerer_id else offer.offerer_id
            res.data["is_completed"] = offer.status == PublicResourceOffer.Status.COMPLETED
        return res

    def perform_create(self, serializer):
        offer = self.get_offer()
        if offer.status == PublicResourceOffer.Status.COMPLETED:
            raise ValidationError({"detail": "This handover has been completed. Messaging is closed."})
        body = self.request.data.get("body", "")
        if isinstance(body, str):
            body = body.strip()
        image = self.request.FILES.get("image")
        if not body and not image:
            raise ValidationError({"detail": "Message must contain text or an image."})

        message = serializer.save(
            public_offer=offer,
            sender=self.request.user,
            body=body,
            image=image,
        )

        channel_layer = get_channel_layer()
        if channel_layer:
            group_name = f"public_offer_chat_{offer.id}"
            image_url = None
            if message.image:
                image_url = message.image.url
            async_to_sync(channel_layer.group_send)(
                group_name,
                {
                    "type": "chat.message",
                    "message": {
                        "id": message.id,
                        "public_offer": offer.id,
                        "sender_id": message.sender_id,
                        "sender_name": message.sender.full_name,
                        "body": message.body,
                        "image": image_url,
                        "created_at": message.created_at.isoformat(),
                    },
                },
            )



class ResourceInterestRequestCreateView(generics.CreateAPIView):
    serializer_class = ResourceInterestRequestSerializer
    permission_classes = [permissions.IsAuthenticated]

    def perform_create(self, serializer):
        resource = get_object_or_404(
            ResourceListing.objects.select_related("owner"),
            pk=self.kwargs["resource_id"],
        )

        if resource.owner_id == self.request.user.id:
            raise ValidationError(
                {"detail": "You cannot request your own resource listing."}
            )

        if resource.status != ResourceListing.Status.ACTIVE:
            raise ValidationError(
                {"detail": "Only active resource listings can receive requests."}
            )

        if ResourceInterestRequest.objects.filter(
            resource=resource,
            requester=self.request.user,
        ).exists():
            raise ValidationError(
                {"detail": "You have already requested this resource listing."}
            )

        interest_request = serializer.save(
            resource=resource,
            requester=self.request.user,
        )
        try:
            requester_name = getattr(self.request.user, "full_name", None) or self.request.user.email
            create_user_notification(
                recipient=resource.owner,
                title="Item Interest Request",
                message=f"{requester_name} requested your Marketplace listing '{resource.title}'.",
                priority="high",
                sender=self.request.user,
                category="resources",
                action_url="/(app)/resources/requests",
            )
            create_user_notification(
                recipient=self.request.user,
                title="Marketplace Request Sent",
                message=f"Your interest request for '{resource.title}' was sent to the owner.",
                priority="normal",
                sender=self.request.user,
                category="resources",
                action_url="/(app)/resources/requests",
            )
        except Exception:
            pass


class IncomingResourceInterestRequestListView(generics.ListAPIView):
    serializer_class = ResourceInterestRequestSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return (
            ResourceInterestRequest.objects.select_related("resource", "requester")
            .filter(resource__owner=self.request.user)
            .order_by("-created_at")
        )


class MyResourceInterestRequestListView(generics.ListAPIView):
    serializer_class = ResourceInterestRequestSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return (
            ResourceInterestRequest.objects.select_related("resource", "requester")
            .filter(requester=self.request.user)
            .order_by("-created_at")
        )


class ResourceInterestRequestStatusUpdateView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def patch(self, request, pk):
        requested_status = request.data.get("status")

        with transaction.atomic():
            interest_request = get_object_or_404(
                ResourceInterestRequest.objects.select_for_update().select_related("resource", "requester"),
                pk=pk,
            )
            resource = interest_request.resource
            is_owner = resource.owner_id == request.user.id
            is_requester = interest_request.requester_id == request.user.id

            if is_owner and interest_request.status == ResourceInterestRequest.Status.PENDING:
                allowed_statuses = {
                    ResourceInterestRequest.Status.ACCEPTED,
                    ResourceInterestRequest.Status.DECLINED,
                }
            elif is_owner and interest_request.status == ResourceInterestRequest.Status.ACCEPTED:
                allowed_statuses = {ResourceInterestRequest.Status.COMPLETED}
            elif is_requester and interest_request.status in {
                ResourceInterestRequest.Status.PENDING,
                ResourceInterestRequest.Status.ACCEPTED,
            }:
                allowed_statuses = {ResourceInterestRequest.Status.CANCELLED, ResourceInterestRequest.Status.COMPLETED} if interest_request.status == ResourceInterestRequest.Status.ACCEPTED else {ResourceInterestRequest.Status.CANCELLED}
            else:
                allowed_statuses = set()

            if requested_status not in allowed_statuses:
                raise ValidationError({"detail": "This request cannot be updated in that way."})

            interest_request.status = requested_status
            interest_request.save(update_fields=["status", "updated_at"])

            if requested_status == ResourceInterestRequest.Status.ACCEPTED:
                resource.status = ResourceListing.Status.RESERVED
                resource.save(update_fields=["status", "updated_at"])
                ResourceInterestRequest.objects.filter(
                    resource=resource,
                    status=ResourceInterestRequest.Status.PENDING,
                ).exclude(pk=interest_request.pk).update(
                    status=ResourceInterestRequest.Status.DECLINED,
                )
            elif requested_status == ResourceInterestRequest.Status.COMPLETED:
                resource.status = ResourceListing.Status.UNAVAILABLE
                resource.save(update_fields=["status", "updated_at"])
            elif requested_status == ResourceInterestRequest.Status.CANCELLED and resource.status == ResourceListing.Status.RESERVED:
                resource.status = ResourceListing.Status.ACTIVE
                resource.save(update_fields=["status", "updated_at"])

        return Response(ResourceInterestRequestSerializer(interest_request).data)


class ResourceChatMessageListView(generics.ListCreateAPIView):
    serializer_class = ResourceChatMessageSerializer
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [parsers.MultiPartParser, parsers.FormParser, parsers.JSONParser]

    def get_interest_request(self):
        interest_request = get_object_or_404(
            ResourceInterestRequest.objects.select_related("resource"),
            pk=self.kwargs["request_id"],
        )
        is_participant = self.request.user.id in {
            interest_request.requester_id,
            interest_request.resource.owner_id,
        }
        if not is_participant or interest_request.status not in {
            ResourceInterestRequest.Status.ACCEPTED,
            ResourceInterestRequest.Status.COMPLETED,
        }:
            raise PermissionDenied("This chat is not available to you.")
        return interest_request

    def get_queryset(self):
        interest_request = self.get_interest_request()
        return ResourceChatMessage.objects.select_related("sender").filter(
            interest_request=interest_request
        )

    def list(self, request, *args, **kwargs):
        ir = self.get_interest_request()
        res = super().list(request, *args, **kwargs)
        if isinstance(res.data, dict):
            res.data["partner_id"] = ir.resource.owner_id if request.user.id == ir.requester_id else ir.requester_id
            res.data["is_completed"] = ir.status == ResourceInterestRequest.Status.COMPLETED
        return res

    def perform_create(self, serializer):
        interest_request = self.get_interest_request()
        if interest_request.status == ResourceInterestRequest.Status.COMPLETED:
            raise ValidationError({"detail": "This handover has been completed. Messaging is closed."})
        body = self.request.data.get("body", "")
        if isinstance(body, str):
            body = body.strip()
        image = self.request.FILES.get("image")
        if not body and not image:
            raise ValidationError({"detail": "Message must contain text or an image."})

        message = serializer.save(
            interest_request=interest_request,
            sender=self.request.user,
            body=body,
            image=image,
        )

        channel_layer = get_channel_layer()
        if channel_layer:
            group_name = f"resource_chat_{interest_request.id}"
            image_url = None
            if message.image:
                image_url = message.image.url
            async_to_sync(channel_layer.group_send)(
                group_name,
                {
                    "type": "chat.message",
                    "message": {
                        "id": message.id,
                        "interest_request": interest_request.id,
                        "sender_id": message.sender_id,
                        "sender_name": message.sender.full_name,
                        "body": message.body,
                        "image": image_url,
                        "created_at": message.created_at.isoformat(),
                    },
                },
            )



class ResourceNotificationSummaryView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        since_resources = request.query_params.get("since_resources")
        since_interest = request.query_params.get("since_interest")

        has_new_resources = False
        if since_resources:
            has_new_resources = ResourceListing.objects.filter(
                status=ResourceListing.Status.ACTIVE,
                created_at__gt=since_resources,
            ).exclude(owner=request.user).exists()

        has_new_interest = False
        if since_interest:
            has_new_interest = ResourceInterestRequest.objects.filter(
                resource__owner=request.user,
                created_at__gt=since_interest,
            ).exists()
        else:
            has_new_interest = ResourceInterestRequest.objects.filter(
                resource__owner=request.user,
                status=ResourceInterestRequest.Status.PENDING,
            ).exists()

        pending_requests_count = ResourceInterestRequest.objects.filter(
            resource__owner=request.user,
            status=ResourceInterestRequest.Status.PENDING,
        ).count()

        return Response({
            "has_new_resources": has_new_resources,
            "has_new_interest": has_new_interest,
            "pending_requests_count": pending_requests_count,
        })

