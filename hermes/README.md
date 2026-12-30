# Hermes pilot

Private local CLI or optional Discord front door to Qubicle, not another coding seat.

- Status: mode, seat activity and counts.
- Feed/inbox: timestamps, event categories and ask IDs. Raw text stays on the Mac.
- Answer: creates a short-lived local draft. Never answers an ask by itself.
- Tools: only Qubicle's four MCP tools. No shell, file/browser, Discord admin, cron or autonomous skill tools in the pilot.

## Prepare

Official stable source: [Hermes Agent v1.1.2](https://github.com/NousResearch/hermes-agent/releases/tag/v1.1.2), commit d8778557d325ba4ad5c7da02ec9717c7e7b72e66. The checkout belongs at ~/.qubicle/hermes-pilot/source.

The full official installer manages a broad dependency stack and shell launchers. This pilot instead uses the pinned source's managed Python environment (Anthropic, messaging and MCP extras) and its checkout-local launcher only. It doesn't edit shell startup files or install a login service.

In your own Mac Terminal:

    ~/qubicle/hermes/setup-hermes.sh --check
    ~/qubicle/hermes/setup-hermes.sh --prepare
    ~/qubicle/hermes/setup-hermes.sh --install-runtime
    ~/qubicle/hermes/setup-hermes.sh --smoke

If the pinned checkout is missing, get the [official release](https://github.com/NousResearch/hermes-agent/releases/tag/v1.1.2) first:

    mkdir -p ~/.qubicle/hermes-pilot
    git clone --depth 1 --branch v1.1.2 https://github.com/NousResearch/hermes-agent.git ~/.qubicle/hermes-pilot/source

The install uses its pinned package manager, downloads dependencies into the dedicated profile, and checks the source SHA. No provider calls or gateway start.

The smoke test uses the installed MCP client and disposable fixture state, no secrets or real Qubicle work. The private profile is ~/.qubicle/hermes-pilot/profile, not ordinary ~/.hermes.

## Connect locally first (recommended)

Discord and a new API key are not required. The existing runtime supports the official
[ChatGPT/Codex OAuth route](https://hermesagent.com/docs/integrations/providers).
The local CLI uses a separate profile and home, never imports Codex/Claude
credentials, uses only the Qubicle toolset, and has no metered API-key fallback.
It does not enable the Codex app-server tool runtime (which would introduce native
shell, plugins and other tools).

    ~/qubicle/hermes/setup-hermes.sh --smoke-local
    ~/qubicle/hermes/setup-hermes.sh --login-local
    ~/qubicle/hermes/setup-hermes.sh --chat-local

The first command is fixture-only; the second opens official OAuth. Confirm in your
ChatGPT account that this use is eligible and paid overage is disabled. Hermes's
provider documentation does not fully specify subscription quota accounting.
Do not import an existing CLI login or paste tokens. The provider may rotate or
invalidate prior grants when signing in again, so avoid risking an active seat's
session; use a distinct eligible account if needed. No inference is made during
login. The last command requires your explicit START LOCAL confirmation and
runs in the foreground, not a service. The model is GPT-6 Sol using the Codex
provider, not the metered API. If the plan refuses it, stop; do not switch to a
paid provider automatically. Live OAuth and inference have not been exercised.

The separate local profile is ~/.qubicle/hermes-pilot/local-codex. Normal
~/.hermes, ~/.codex and Qubicle seats remain untouched.

## Optional Discord gateway (metered Anthropic; Luis only)

1. Confirm the isolated runtime is ready (--check, --smoke). Keep provider spend limited (e.g. $20/month) before connecting.
2. Create a dedicated Discord bot in the developer portal. Enable Message Content intent. Give it access only to your private channel, minimal View Channel, Send Messages and Read Message History permissions, no server admin/cross-channel access. Copy your own numeric user ID and the channel ID.
3. Run ~/qubicle/hermes/setup-hermes.sh --configure. Enter the Anthropic API key and bot token at the hidden prompts, not in chat. Both IDs are required. To rotate all four values later, use --keys.
4. Review the profile. Run ~/qubicle/hermes/setup-hermes.sh --run and confirm the foreground launch. No login item. Mention the bot in your private channel. Verify rejected senders/channels and no extra tools before extending the pilot. The private channel, one-user allowlist and disabled DMs are intentional; the gateway's live enforcement has not been tested offline.

Provider calls transmit your prompts and the allowed metadata under your provider's data policy. Never paste work code, personal data or secrets into Hermes. No raw Qubicle feed/inbox messages are transmitted.

## Answer an ask

Hermes can draft an ID/reply but cannot authenticate an owner decision from an MCP tool call. It returns a draft ID, not a sent answer. Within 15 minutes, inspect and confirm from your Mac:

    node ~/qubicle/hermes/qubicle-mcp.mjs --approve DRAFT_ID

The CLI displays the exact local question and reply, checks that neither changed, and asks you to type APPROVE ASK_ID. A draft is claimed once; inspect the local inbox if delivery is uncertain. You can always use qb inbox and qb answer directly instead.

## Offline checks

    npm test
    python3 -B -m unittest discover -s hermes -p 'test_configure.py'

No model, real Discord, credentials, Qubicle task mutation or running-seat changes are needed for these checks. Skills, richer data export, automatic gateway startup and remote approvals are separate decisions after the pilot.
