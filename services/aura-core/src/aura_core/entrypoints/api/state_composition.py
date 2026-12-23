"""Composition-owned adapters and telemetry wiring for the API state."""

from collections.abc import Sequence

from aura_core.domains.interaction.agents.public import (
    ToolGrant,
    ToolGrantPolicy,
    ToolGrantResolver,
    ToolPolicySnapshot,
)
from aura_core.domains.interaction.personas.public import (
    PersonaPreviewError,
    PersonaPreviewPort,
    PersonaPreviewResult,
    PersonaPreviewTrace,
)
from aura_core.platform.auth import Settings
from aura_core.platform.telemetry import MetadataMetrics, make_telemetry_exporter
from aura_core.runtime.models.gateway import ModelGateway, ModelPreviewFailure
from aura_core.runtime.models.ports import ProviderTraceContext
from aura_core.runtime.tools import ToolRegistry


def make_api_metrics(settings: Settings, *, testing: bool) -> MetadataMetrics:
    """Build the metadata metrics sink, exporting over OTLP outside tests."""

    return MetadataMetrics(
        exporter=(
            None
            if testing
            else make_telemetry_exporter(
                enabled=settings.telemetry_otlp_enabled,
                endpoint=settings.telemetry_otlp_endpoint,
                credential=settings.telemetry_otlp_credential or None,
                queue_capacity=settings.telemetry_otlp_queue_capacity,
                max_attempts=settings.telemetry_otlp_max_attempts,
                timeout_seconds=settings.telemetry_otlp_timeout_seconds,
                deployment_id=settings.telemetry_deployment_id,
                git_commit=settings.telemetry_git_commit,
                environment=settings.environment,
                host_id=settings.telemetry_host_id,
                service_role=settings.role,
                image_version=settings.telemetry_image_version,
                configuration_version=settings.telemetry_configuration_version,
            )
        )
    )


class _ToolRegistryGrantResolver(ToolGrantResolver):
    """Resolve client grant identifiers from the composition-owned registry."""

    def __init__(self, registry: ToolRegistry) -> None:
        self.registry = registry

    def resolve(self, grants: Sequence[ToolGrant]) -> ToolPolicySnapshot:
        if len(set(grants)) != len(grants):
            raise ValueError("tool grants must be unique")
        resolved: list[ToolGrantPolicy] = []
        for grant in grants:
            descriptor = self.registry.get(grant.tool_id, grant.tool_version)
            if descriptor is None:
                raise ValueError("tool grant is not registered")
            resolved.append(
                ToolGrantPolicy(
                    grant=grant,
                    permission_scope=descriptor.permission_scope,
                    confirmation=descriptor.confirmation,
                    timeout_ms=descriptor.timeout_ms,
                    retry_limit=descriptor.retry_limit,
                )
            )
        return ToolPolicySnapshot(
            grants=tuple(resolved),
            permission_scopes=frozenset(item.permission_scope for item in resolved),
            max_calls_per_run=1 if resolved else 0,
            timeout_ms=max((item.timeout_ms for item in resolved), default=30_000),
            retry_limit=max((item.retry_limit for item in resolved), default=0),
        )


class _GatewayPersonaPreviewPort(PersonaPreviewPort):
    def __init__(self, gateway: ModelGateway) -> None:
        self.gateway = gateway

    async def preview(
        self,
        model_id: str,
        system_prompt: str,
        prompt: str,
        *,
        trace: PersonaPreviewTrace,
    ) -> PersonaPreviewResult:
        try:
            result = await self.gateway.preview_with_metadata(
                model_id,
                system_prompt,
                prompt,
                context=ProviderTraceContext(trace_id=trace.trace_id, span_id=trace.span_id),
            )
        except ModelPreviewFailure as exc:
            provider = exc.provider
            if provider is None and exc.error_class in {"provider", "timeout", "unknown"}:
                provider = "unknown"
            raise PersonaPreviewError(exc.error_class, provider=provider) from exc
        return PersonaPreviewResult(result.content, result.provider)
