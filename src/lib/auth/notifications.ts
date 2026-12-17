import type { AuthDeps } from "@/lib/auth/handler-kit";

/**
 * Reliable delivery of the notification outbox (notification_events).
 *
 * The outbox row is written IN THE SAME TRANSACTION as the realm-projected
 * status change, request message and assignment, so a confirmed on-chain
 * transition can never lose its student notification. Each row:
 *   - is keyed by an idempotency key derived from request + audit sequence +
 *     kind (a duplicate projection cannot create a second row);
 *   - stores the id of the exact immutable staff action and released message
 *     that caused it (never a private note);
 *   - moves PENDING → DELIVERING (claimed) → DELIVERED, or DELIVERING → FAILED
 *     with a retry delay.
 *
 * A failed delivery is retried on a later flush. A late transaction triggers
 * a flush by the projection path itself (src/lib/auth/request-sync.ts).
 */
export interface OutboxEvent {
  id: number;
  kind: string;
  request_id: string;
  recipient_address: string | null;
  department_id: string | null;
  chain_seq: number | null;
  staff_action_id: string | null;
  message_id: string | null;
  message_body: string | null;
  delivery_attempts: number;
  created_at: Date;
}

export interface NotificationChannel {
  /** Delivers one event. Throwing/returning a rejected promise marks it FAILED for retry. */
  deliver(event: OutboxEvent): Promise<void>;
}

/**
 * The in-app channel: staff and students read notification_events through the
 * existing portal queries, so delivery is recording that the event is live.
 * Email/push channels can be added by passing a different channel to flushOutbox.
 */
export const inAppChannel: NotificationChannel = {
  async deliver() {},
};

export interface FlushResult {
  claimed: number;
  delivered: number;
  failed: number;
  /** Ids delivered in this pass (useful for assertions/logs). */
  deliveredIds: number[];
  failedIds: number[];
}

/**
 * Claims and delivers a batch. Safe to run concurrently: cf_notifications_claim
 * uses FOR UPDATE SKIP LOCKED and a lease, and a mark-delivered on an
 * already-delivered row is a no-op. A failed event is marked FAILED and is
 * picked up by a later flush once its retry delay passes.
 */
export async function flushOutbox(
  deps: Pick<AuthDeps, "store">,
  channel: NotificationChannel = inAppChannel,
  options: { limit?: number; leaseSeconds?: number; retryAfterSeconds?: number } = {},
): Promise<FlushResult> {
  const events = await deps.store.notificationsClaim(options.limit ?? 20, options.leaseSeconds ?? 60);
  const result: FlushResult = { claimed: events.length, delivered: 0, failed: 0, deliveredIds: [], failedIds: [] };
  for (const raw of events) {
    const event: OutboxEvent = {
      id: raw.id, kind: raw.kind, request_id: raw.request_id,
      recipient_address: raw.recipient_address, department_id: raw.department_id,
      chain_seq: raw.chain_seq, staff_action_id: raw.staff_action_id,
      message_id: raw.message_id, message_body: raw.message_body,
      delivery_attempts: raw.delivery_attempts, created_at: raw.created_at,
    };
    try {
      await channel.deliver(event);
      const done = await deps.store.notificationMarkDelivered(event.id);
      if (done.ok) {
        result.delivered += 1;
        result.deliveredIds.push(event.id);
      }
    } catch (error) {
      result.failed += 1;
      result.failedIds.push(event.id);
      await deps.store
        .notificationMarkFailed(event.id, error instanceof Error ? error.message : "delivery failed", options.retryAfterSeconds ?? 30)
        .catch(() => undefined);
    }
  }
  return result;
}
