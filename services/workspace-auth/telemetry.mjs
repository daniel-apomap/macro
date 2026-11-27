import {
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  propagation,
  trace,
} from '@opentelemetry/api';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BatchSpanProcessor,
  NodeTracerProvider,
} from '@opentelemetry/sdk-trace-node';

const tracer = trace.getTracer('workspace-auth');

export function startTelemetry(endpoint) {
  if (!endpoint) return;
  const url = URL.parse(endpoint);
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error('Expected a collector URL in WORKSPACE_OTLP_TRACES_URL');
  }
  const provider = new NodeTracerProvider({
    resource: resourceFromAttributes({ 'service.name': 'workspace-auth' }),
    spanProcessors: [
      new BatchSpanProcessor(new OTLPTraceExporter({ url: url.href })),
    ],
  });
  provider.register();
  return provider;
}

export function routeSpan(req, route, run) {
  const parent = propagation.extract(ROOT_CONTEXT, {
    traceparent: req.headers.get('traceparent') ?? undefined,
    tracestate: req.headers.get('tracestate') ?? undefined,
  });
  return tracer.startActiveSpan(
    `${req.method} ${route}`,
    {
      kind: SpanKind.SERVER,
      attributes: { 'http.request.method': req.method, 'http.route': route },
    },
    parent,
    async (span) => {
      try {
        const response = await run(span);
        span.setAttribute('http.response.status_code', response.status);
        if (response.status >= 500)
          span.setStatus({ code: SpanStatusCode.ERROR });
        return response;
      } catch (error) {
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw error;
      } finally {
        span.end();
      }
    },
  );
}

export function phase(name, run) {
  return tracer.startActiveSpan(name, async (span) => {
    try {
      return await run(span);
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw error;
    } finally {
      span.end();
    }
  });
}

export function tagTeam(id) {
  trace.getActiveSpan()?.setAttribute('team.id', id);
}
