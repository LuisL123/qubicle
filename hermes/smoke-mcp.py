"""Use Hermes's installed MCP SDK against disposable state; no network."""
import asyncio
import importlib.metadata as metadata
import json
from pathlib import Path
import shutil
import sys
import tempfile
import anthropic  # verify the installed provider extra
import discord  # verify the gateway extra
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from hermes_cli.config import load_config_readonly
from tools.toolsets import _get_platform_tools


async def probe(home, bridge):
    p = Path(home)
    (p / "inbox").mkdir()
    (p / "state.json").write_text('{"mode":"active"}')
    fixture = p / "inbox" / "abcd12.json"
    fixture.write_text('{"id":"abcd12","status":"open","question":"private fixture","kind":"ask"}')
    server = StdioServerParameters(
        command=shutil.which("node"), args=[str(Path(bridge).resolve())],
        env={"QUBICLE_HOME":home, "QUBICLE_HERMES_DRAFTS":str(p/"drafts"), "QUBICLE_RIG_PATH":"/nonexistent-fixture-rig"},
    )
    async with stdio_client(server) as (r, w):
        async with ClientSession(r, w) as session:
            init = await session.initialize()
            tools = await session.list_tools()
            assert {t.name for t in tools.tools} == {"qubicle_status", "qubicle_feed", "qubicle_inbox", "qubicle_answer"}
            assert json.loads((await session.call_tool("qubicle_status",arguments={})).content[0].text)["openAsks"] == 1
            assert json.loads((await session.call_tool("qubicle_answer",arguments={"id":"abcd12","reply":"yes"})).content[0].text)["delivered"] is False
            assert json.loads(fixture.read_text())["status"] == "open"
            print("MCP", init.protocol_version, "four tools, status and undelivered draft verified")


cfg = load_config_readonly()
assert set(cfg["mcp_servers"]) == {"qubicle"}
assert set(_get_platform_tools(cfg, "discord")) == {"qubicle"}
assert set(_get_platform_tools(cfg, "cli")) == {"qubicle"}
assert set(cfg["mcp_servers"]["qubicle"]["tools"]["include"]) == {"qubicle_status","qubicle_feed","qubicle_inbox","qubicle_answer"}
print("Hermes configuration: only Qubicle toolset on Discord and CLI")
print("Anthropic", metadata.version("anthropic"), "Discord", metadata.version("discord.py"), "MCP SDK", metadata.version("mcp"))
with tempfile.TemporaryDirectory() as home:
    asyncio.run(probe(home, sys.argv[1]))
