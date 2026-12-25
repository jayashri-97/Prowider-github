import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * PostgreSQL-backed Server-Sent Events stream.
 * Works reliably across multiple server instances and serverless deployments (e.g., Vercel)
 * where in-memory EventEmitters are not shared between processes.
 * Closes gracefully after ~25s so EventSource auto-reconnects cleanly with Last-Event-ID.
 */
export async function GET(req: NextRequest) {
  const encoder = new TextEncoder();
  const lastEventIdHeader =
    req.headers.get("last-event-id") ?? req.nextUrl.searchParams.get("lastEventId") ?? "0";

  let cursor = BigInt(0);
  try {
    cursor = BigInt(lastEventIdHeader);
  } catch {
    cursor = BigInt(0);
  }

  let closed = false;
  req.signal.addEventListener("abort", () => {
    closed = true;
  });

  const stream = new ReadableStream({
    async start(controller) {
      const send = (chunk: string) => {
        if (!closed) {
          controller.enqueue(encoder.encode(chunk));
        }
      };

      // If client started with 0, jump to latest ID so we don't replay old history
      if (cursor === BigInt(0)) {
        try {
          const latest = await prisma.realtimeEvent.findFirst({
            orderBy: { id: "desc" },
            select: { id: true },
          });
          cursor = latest?.id ?? BigInt(0);
        } catch {
          cursor = BigInt(0);
        }
      }

      send(`event: connected\ndata: ${JSON.stringify({ lastEventId: cursor.toString() })}\n\n`);

      const startedAt = Date.now();
      const maxDurationMs = 25_000;
      const pollIntervalMs = 1_500;

      while (!closed && Date.now() - startedAt < maxDurationMs) {
        await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
        if (closed) break;

        try {
          const events = await prisma.realtimeEvent.findMany({
            where: { id: { gt: cursor } },
            orderBy: { id: "asc" },
            take: 25,
          });

          if (events.length > 0) {
            for (const ev of events) {
              cursor = ev.id;
              const payload = {
                id: ev.id.toString(),
                eventType: ev.eventType,
                summary: ev.summary,
                metadata: ev.metadata,
                createdAt: ev.createdAt.toISOString(),
              };
              send(`id: ${ev.id.toString()}\nevent: update\ndata: ${JSON.stringify(payload)}\n\n`);
            }
          } else {
            // Keep-alive comment so proxies do not terminate idle stream
            send(`: ping ${Date.now()}\n\n`);
          }
        } catch {
          send(`event: error\ndata: ${JSON.stringify({ message: "Temporary stream query error" })}\n\n`);
          break;
        }
      }

      if (!closed) {
        send("retry: 1500\n\n");
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
