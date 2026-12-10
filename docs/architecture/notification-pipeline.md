# Notification pipeline

**Status:** Proposed; provider integrations not yet verified.

![Delivery workflow](../assets/notifications.svg)

Persist notification intent and delivery attempts. Recheck opt-in, channel availability and user preferences before sending. Use a unique delivery key per notification/channel/destination or equivalent job/user/channel policy. Separate durable notification creation from transient queue work.

Adapters: Telegram, Web Push, email (Resend or Nodemailer), in-app and Socket.IO. In-app history is durable; Socket.IO is a best-effort real-time signal. Do not rely on socket delivery for persistence.

Retry transient network errors, 429 and selected 5xx responses with bounded exponential backoff. Disable invalid subscriptions where appropriate; do not endlessly retry permanent failures. External providers may accept a message before a timeout, so exactly-once delivery is not guaranteed; use provider idempotency where supported and reconcile ambiguous outcomes.

Messages include title, company, location, work mode, match explanation and trusted application URL. Sanitize content, respect channel limits and avoid exposing personal information. Test disabled channels, retries, duplicate events and permanent failures.
