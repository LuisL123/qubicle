#!/usr/bin/env python3
"""Prepare the dedicated Hermes pilot profile without dependencies or network."""
import argparse
import getpass
import json
import os
from pathlib import Path
import re
import stat
import sys
import tempfile

TOOLS = ["qubicle_status", "qubicle_feed", "qubicle_inbox", "qubicle_answer"]
KEYS = ["ANTHROPIC_API_KEY", "DISCORD_BOT_TOKEN", "DISCORD_ALLOWED_USERS", "DISCORD_ALLOWED_CHANNELS"]
POLICY = {
    "DISCORD_ALLOW_ALL_USERS": "false",
    "GATEWAY_ALLOW_ALL_USERS": "false",
    "DISCORD_ALLOWED_ROLES": "",
    "DISCORD_REQUIRE_MENTION": "true",
    "DISCORD_REACTIONS": "false",
    "DISCORD_AUTO_THREAD": "false",
    "DISCORD_ALLOW_MENTION_EVERYONE": "false",
    "DISCORD_ALLOW_MENTION_ROLES": "false",
    "DISCORD_ALLOW_MENTION_USERS": "false",
    "DISCORD_ALLOW_MENTION_REPLIED_USER": "false",
    "DISCORD_MISSED_MESSAGE_BACKFILL": "false",
    "DISCORD_COMMAND_SYNC_POLICY": "off",
}


def config(node, bridge, qb_home, rig, drafts):
    # JSON is valid YAML. A fresh dedicated profile avoids merging unknown
    # plugin/tool settings or writing to the owner's general ~/.hermes.
    return {
        "model": {"provider": "anthropic", "default": "claude-sonnet-5-5"},
        "agent": {"max_turns": 8},
        "platform_toolsets": {"discord": ["qubicle"], "cli": ["qubicle"]},
        "terminal": {
            "backend": "docker", "docker_mount_cwd_to_workspace": False,
            "docker_volumes": [], "docker_forward_env": [], "docker_network": False,
            "container_cpu": 1, "container_memory": 2048, "container_persistent": False,
        },
        "approvals": {"mode": "manual", "timeout": 300, "cron_mode": "deny",
                      "single_query_mode": "deny", "unattended_mode": "deny"},
        "security": {"redact_secrets": True},
        "skills": {"write_approval": True},
        "discord": {"dm_policy": "disabled", "group_policy": "allowlist",
                    "unauthorized_dm_behavior": "ignore", "require_mention": True,
                    "auto_thread": False, "history_backfill": False, "reactions": False,
                    "missed_message_backfill": {"enabled": False},
                    "allow_mentions": {"everyone": False, "roles": False, "users": False, "replied_user": False}},
        "mcp_servers": {"qubicle": {
            "command": str(node), "args": [str(bridge)], "timeout": 60,
            "env": {"QUBICLE_HOME": str(qb_home), "QUBICLE_HERMES_DRAFTS": str(drafts), "QUBICLE_RIG_PATH": str(rig)},
            "tools": {"include": TOOLS, "resources": False, "prompts": False},
            "supports_parallel_tool_calls": False,
        }},
    }


def local_config(node, bridge, qb_home, rig, drafts):
    payload = config(node, bridge, qb_home, rig, drafts)
    payload.update({
        "model": {"provider": "openai-codex", "default": "gpt-6-sol", "openai_runtime": "auto"},
        "auth": {"adopt_external_logins": False, "codex_login_flow": "browser"},
        "fallback_providers": [],
        "platform_toolsets": {"cli": ["qubicle"], "discord": ["qubicle"]},
        "memory": {"memory_enabled": False, "user_profile_enabled": False, "write_approval": True},
        "skills": {"write_approval": True, "project_discovery": False, "external_dirs": [], "auto_load": [], "inline_shell": False},
        "auxiliary": {"free_only": True, "background_review": {"enabled": False}},
        "plugins": {"auto_update_check_hours": 0, "auto_apply": False},
    })
    return payload


def local_ready(path, payload, soul):
    # Refuse API keys, externally sourced credentials and altered policy.
    private_dir(path)
    for name, expected in (("config.yaml", json.dumps(payload, indent=2) + "\n"), ("SOUL.md", soul)):
        p = path / name
        if p.is_symlink() or not p.is_file() or p.read_text() != expected:
            raise ValueError("Local pilot policy changed; inspect instead of launching.")
    for name in (".env", "auth.json"):
        p = path / name
        if p.is_symlink() or (p.exists() and (not p.is_file() or p.stat().st_mode & 0o077)):
            raise ValueError("Local pilot credentials must be private regular files.")
    if (path / ".env").exists() and (path / ".env").read_text().strip():
        raise ValueError("Local pilot is OAuth only; remove unexpected .env settings.")
    private_dir(path / "home")
    private_dir(path / "home" / ".codex")
    if any((path / "home" / ".codex").iterdir()):
        raise ValueError("Unexpected standalone Codex state in the isolated home.")


def private_dir(path):
    path.mkdir(parents=True, mode=0o700, exist_ok=True)
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_mode & 0o077:
        raise ValueError("Pilot directory must be private (0700); inspect its permissions.")


def atomic(path, data):
    if path.is_symlink():
        raise ValueError("Refusing a symlink in pilot profile.")
    fd, tmp = tempfile.mkstemp(prefix="." + path.name + ".", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(data); f.flush(); os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def prepare(path, payload, soul):
    private_dir(path)
    encoded = json.dumps(payload, indent=2) + "\n"
    for name, value in (("config.yaml", encoded), ("SOUL.md", soul)):
        target = path / name
        if target.is_symlink() or (target.exists() and target.read_text() != value):
            raise ValueError("Pilot " + name + " already differs; inspect instead of overwriting.")
    for name, value in (("config.yaml", encoded), ("SOUL.md", soul)):
        target = path / name
        if not target.exists():
            atomic(target, value)


def valid_values(values):
    if set(values) != set(KEYS):
        return False
    def token(s):
        return isinstance(s, str) and 16 <= len(s) <= 512 and re.fullmatch(r"[A-Za-z0-9._-]+", s)
    return bool(token(values[KEYS[0]]) and values[KEYS[0]].startswith("sk-ant-")
                and token(values[KEYS[1]]) and
                all(re.fullmatch(r"[0-9]{17,20}", values[key]) for key in KEYS[2:]))


def env_contents(values):
    if not valid_values(values):
        raise ValueError("Invalid or incomplete API key, bot token, user ID or channel ID.")
    return "".join(f"{key}={value}\n" for key, value in {**values, **POLICY}.items())


def ready(path):
    p = path / ".env"
    if p.is_symlink() or not p.is_file() or p.stat().st_mode & 0o077:
        return False
    if p.stat().st_size > 16384:
        return False
    values = {}
    for line in p.read_text().splitlines():
        if not line or line.startswith("#"):
            continue
        key, sep, value = line.partition("=")
        if not sep or key in values:
            return False
        values[key] = value
    return (valid_values({key: values.get(key, "") for key in KEYS})
            and set(values) == set(KEYS) | set(POLICY)
            and all(values.get(key) == value for key, value in POLICY.items()))


def credentials(path, rotate):
    if not sys.stdin.isatty() or not sys.stdout.isatty():
        raise ValueError("Enter credentials in your own local Terminal, not chat.")
    p = path / ".env"
    if p.exists() and not rotate:
        raise ValueError("An env file exists; use --keys to rotate all four values explicitly.")
    values = {
        KEYS[0]: getpass.getpass("Anthropic API key (hidden): "),
        KEYS[1]: getpass.getpass("Dedicated Discord bot token (hidden): "),
        KEYS[2]: input("Your Discord user ID: ").strip(),
        KEYS[3]: input("Private #hermes channel ID: ").strip(),
    }
    content = env_contents(values)  # validate everything before replacing anything
    atomic(p, content)
    print("Saved all four values in the private pilot profile. No gateway started.")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("action", choices=["prepare", "check", "credentials", "rotate", "ready", "local-prepare", "local-ready"])
    ap.add_argument("--profile", required=True, type=Path)
    ap.add_argument("--node", required=True, type=Path)
    ap.add_argument("--bridge", required=True, type=Path)
    ap.add_argument("--qb-home", required=True, type=Path)
    ap.add_argument("--rig", required=True, type=Path)
    ap.add_argument("--drafts", required=True, type=Path)
    ap.add_argument("--soul", required=True, type=Path)
    a = ap.parse_args()
    payload = config(a.node, a.bridge, a.qb_home, a.rig, a.drafts)
    if a.action in {"local-prepare", "local-ready"}:
        payload = local_config(a.node, a.bridge, a.qb_home, a.rig, a.drafts)
        soul = a.soul.read_text().replace("private Discord front door", "private local front door")
        if a.action == "local-prepare":
            prepare(a.profile, payload, soul)
        local_ready(a.profile, payload, soul)
        return
    if a.action == "check":
        print("Pilot profile:", "prepared" if (a.profile / "config.yaml").is_file() else "not prepared")
        print("Credentials:", "present and locally valid" if ready(a.profile) else "not configured")
        return
    if a.action == "ready":
        # Fail closed if config or policy differs, rather than enabling unknown tools.
        expected = json.dumps(payload, indent=2) + "\n"
        if (not ready(a.profile) or (a.profile / "config.yaml").is_symlink()
            or not (a.profile / "config.yaml").is_file()
            or (a.profile / "config.yaml").read_text() != expected
            or (a.profile / "SOUL.md").is_symlink()
            or not (a.profile / "SOUL.md").is_file()
            or (a.profile / "SOUL.md").read_text() != a.soul.read_text()):
            raise ValueError("Pilot not ready or policy changed. Review local configuration before launching.")
        print("Pilot configuration and credentials ready (no network checks).")
        return
    prepare(a.profile, payload, a.soul.read_text())
    if a.action in {"credentials", "rotate"}:
        credentials(a.profile, a.action == "rotate")
    else:
        print("Prepared private pilot config and SOUL; no credentials or gateway.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError) as e:
        print("Hermes pilot: " + str(e), file=sys.stderr)
        sys.exit(1)
