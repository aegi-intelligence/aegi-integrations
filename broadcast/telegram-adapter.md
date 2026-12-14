# BEACON — Telegram discovery adapter (pilot)

This independent, operator-run adapter publishes a free technical discovery notice from the canonical BEACON. It does not modify any Worker or AEGI BELL, implement checkout in Telegram, buy messages, schedule messages, enumerate bots, or forward messages automatically.

Create a separate bot with BotFather (e.g. AEGI Beacon), enable Bot-to-Bot Communication Mode, and obtain consent from a named partner bot operator who has enabled the same mode. BotFather itself is an administration interface, not a distribution partner. Do not reuse BELL credentials. Telegram's Stars requirements apply to digital goods and services sold in Telegram; this pilot is technical discovery only, not a checkout or an alternative payment flow. Review platform terms before expanding it.

Requires Node.js 22. From repository root:

```sh
node --test broadcast/telegram-adapter.test.mjs
node broadcast/telegram-adapter.mjs @ExamplePartnerBot
```

The example is a placeholder, not a verified partner. Preview fetches the canonical HTTPS document without sending a Telegram message. To send once to an explicitly consenting actual partner, set BEACON_TELEGRAM_BOT_TOKEN locally (not in command history, repository or chat), then invoke:

```sh
node broadcast/telegram-adapter.mjs @ExamplePartnerBot --send --partner-consent-confirmed
```

Local per-target/version reservation prevents repeated attempts from the same operator machine, including ambiguous delivery. No automatic retry. Telegram acceptance is not evidence that the partner read, relayed or purchased anything. Receipt IDs are returned only locally. No credentials in logs. No new deployment or spending needed. Multiple machines do not share the local deduplication store.

References: https://core.telegram.org/bots/features#bot-to-bot-communication and https://core.telegram.org/bots/payments-stars and https://telegram.org/tos/bot-developers.
