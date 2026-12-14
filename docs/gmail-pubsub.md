# Gmail notifications through Pub/Sub StreamingPull

Vira receives Gmail mailbox-change hints over one outbound gRPC StreamingPull
connection. It synchronizes the existing durable Gmail history cursor and
acknowledges an event only after synchronization has been persisted. It still
asks for consent before downloading or reading the notified email body.

## First-time setup on the Pi

1. Build the application with `npm run build`.
2. In the **same Google Cloud project as the Desktop OAuth client used for
   Gmail**, enable the Cloud Pub/Sub API. The project ID is the `project_id`
   inside the local Gmail client JSON. You can open
   `https://console.cloud.google.com/apis/library/pubsub.googleapis.com` and
   select that project. Google Cloud may require billing to be configured.
3. Run `node scripts/setup-gmail-pubsub.cjs` from the project root. Sign in using
   a Google account that can create Pub/Sub resources and update topic IAM.
   The script requests the Pub/Sub scope in a **separate grant**. It does not
   overwrite the Gmail read/send refresh token.
4. If your browser runs on another computer, forward port 8766 to the Pi before
   opening the script's login link, for example:
   `ssh -L 8766:127.0.0.1:8766 your-user@your-pi`.
5. Restart the existing bot session after setup succeeds. Do not start a second
   chatbot instance alongside it.

The setup script defaults to topic `vira-gmail` and subscription `vira-gmail-pi`
in that project. It creates missing resources, preserves existing topic IAM
bindings and etags, grants `roles/pubsub.publisher` to
`gmail-api-push@system.gserviceaccount.com`, validates the pull subscription,
registers Gmail watch and writes the completed configuration to the local
`.env`. It rejects an existing subscription attached to another topic, a push
endpoint or a subscription filter instead of overwriting it.

The Google account used for Pub/Sub setup needs suitable IAM roles in the
project (for example Pub/Sub Admin for resource creation and topic IAM updates).
OAuth scope alone does not grant project permissions. Runtime consumption only
needs Pub/Sub Subscriber on the dedicated subscription. Existing deployments
may instead provide their own service-account/ADC credentials and preconfigured
resources using the settings below.

## Settings

```dotenv
GMAIL_NOTIFICATIONS_ENABLED=true
GMAIL_NOTIFICATION_TRANSPORT=pubsub
GMAIL_PUBSUB_TOPIC=projects/YOUR_PROJECT/topics/vira-gmail
GMAIL_PUBSUB_SUBSCRIPTION=projects/YOUR_PROJECT/subscriptions/vira-gmail-pi
GMAIL_PUBSUB_CREDENTIALS_FILE=./data/memory/gmail-pubsub-credentials.json
GMAIL_FALLBACK_POLL_INTERVAL_SEC=300
GMAIL_POLL_INTERVAL_SEC=30
GMAIL_REPLY_TIMEOUT_SEC=10
```

`GMAIL_PUBSUB_CREDENTIALS_FILE` is optional when standard Google Application
Default Credentials are configured. Otherwise the runtime also checks the
private `MEMORY_DIR/gmail-pubsub-credentials.json` file produced by setup.
Keep credential JSON files local and excluded from Git. `GMAIL_PUBSUB_OAUTH_PORT`
can change the setup callback port (default 8766).

Use `GMAIL_NOTIFICATION_TRANSPORT=poll` to return to periodic checks only.

## Recovery and behavior

- On startup, establish the mailbox account and sync the durable cursor before
  starting push delivery. A watch response never replaces the history cursor.
- Renew Gmail watch on startup, at least daily and before its expiration. The
  existing Gmail read-only grant is sufficient for `users.watch`.
- When push is healthy, synchronize periodically every five minutes by default
  to recover delayed/missing events. When push fails or is not configured,
  return to the 30-second checks and retry push setup/reconnection with backoff.
- If multiple events arrive during synchronization, complete another pass before
  acknowledging them. Duplicate/out-of-order delivery uses the same durable
  pending/seen IDs. Malformed or unrelated-account events are discarded without
  fetching email bodies.
- Gmail can encode the event `historyId` as a safe JSON integer or a decimal
  string; both forms are accepted as sync hints.
- Events contain mailbox metadata only. Do not log event payloads or email
  addresses. Email content still bypasses the LLM, personal memory and saved
  chat transcripts. Notices wait until the robot is idle, and the microphone
  opens only after the consent question finishes playing.
- Shutdown closes the subscription and Pub/Sub client and aborts Gmail requests.
  Standard Google gRPC authentication and proxy handling are used by the
  Pub/Sub SDK; the Gmail HTTPS requests use the project's proxy-aware fetch.

## Verification

After building:

```sh
node --test test/gmail-pubsub.cjs test/gmail-pubsub-setup.cjs \
  test/gmail-notifications.cjs test/gmail-notification-flow.cjs \
  test/gmail-read.cjs test/gmail-send.cjs test/text-input.cjs \
  test/web-text-input.cjs test/auto-listening.cjs
```

Live verification requires Cloud Pub/Sub setup and user consent to be completed.
A successful local build or mock test does not prove the cloud watch is active.

The notice fetches only the `From` metadata header and announces its display
name (for example Facebook or OpenAI), falling back to the sender address when
no name is provided. The subject, snippet and message body are not fetched for
this notice. If the header lookup fails, Vira uses the generic new-mail prompt.
