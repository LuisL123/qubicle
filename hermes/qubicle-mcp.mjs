#!/usr/bin/env node
// Narrow Hermes front door. Raw Qubicle messages stay on the Mac.
// The model may draft an answer; only Luis's interactive CLI can commit it.
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const ID = /^[a-z0-9]{4,12}$/;
const DRAFT = /^[a-f0-9]{32}$/;
const MAX_REPLY = 1000, MAX_FILE = 256 * 1024, TTL = 15 * 60 * 1000;
const allowedLevels = new Set(["info", "chat", "urgent", "digest", "mode", "answer", "decided", "question", "ask", "proposal"]);
const allowedSeats = new Set(["lead.orchestrator", "build.codex", "build.claude", "build.grunt", "review.codex"]);
const allowedActivity = new Set(["running", "idle", "working", "needs-input", "unknown", "stopped", "offline"]);
const iso = v => typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v) ? v : null;
const boundedCount = v => Number.isSafeInteger(v) && v >= 0 ? Math.min(v, 100000) : 0;
const hash = v => crypto.createHash("sha256").update(v).digest("hex");
const clean = v => String(v ?? "").replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
const privateEnv = () => ({ HOME: os.homedir(), PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin", OPENRIG_SESSION_NAME: "hermes" });

function readBounded(file, tail = false) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || (!tail && stat.size > MAX_FILE)) return null;
    const size = Math.min(stat.size, MAX_FILE), data = Buffer.alloc(size);
    const n = fs.readSync(fd, data, 0, size, tail ? stat.size - size : 0);
    return data.subarray(0, n).toString("utf8");
  } catch { return null; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}
function jsonRead(file) {
  const raw = readBounded(file);
  if (raw === null) return null;
  try { return { raw, value: JSON.parse(raw) }; } catch { return null; }
}
function safeDirectory(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077)) throw Error("Draft directory must be private (0700)");
}
function seatMetadata(rig) {
  const r = spawnSync(rig, ["ps", "--nodes", "--rig", "qubicle", "--json", "--fields",
    "logicalId,canonicalSessionName,agentActivity,pendingWorkCount,inProgressWorkCount"],
    { encoding: "utf8", timeout: 8000, maxBuffer: MAX_FILE, env: privateEnv() });
  if (r.status !== 0) return null;
  try {
    const rows = new Map();
    function walk(v) {
      if (!v || typeof v !== "object") return;
      if (allowedSeats.has(v.logicalId) && v.canonicalSessionName === v.logicalId.replace(".", "-") + "@qubicle") {
        const a = v.agentActivity?.state;
        rows.set(v.logicalId, { seat: v.logicalId, activity: allowedActivity.has(a) ? a : "unknown",
          queued: boundedCount(v.pendingWorkCount), inProgress: boundedCount(v.inProgressWorkCount) });
        return;
      }
      for (const value of Object.values(v)) walk(value);
    }
    walk(JSON.parse(r.stdout)); return [...rows.values()];
  } catch { return null; }
}

export function createPilot({ home, drafts, rig = "rig", getSeats = () => seatMetadata(rig), clock = Date.now }) {
  function ask(id) {
    if (!ID.test(id)) return null;
    const a = jsonRead(path.join(home, "inbox", id + ".json"));
    return a?.value?.id === id && a.value.status === "open" ? a : null;
  }
  function inbox() {
    let names;
    try { names = fs.readdirSync(path.join(home, "inbox")); } catch { return null; }
    return names.filter(n => ID.test(n.replace(/\.json$/, "")) && n.endsWith(".json")).slice(0, 2000)
      .map(n => ask(n.slice(0, -5))?.value).filter(Boolean)
      .map(a => ({ id: a.id, kind: a.kind === "proposal" ? "proposal" : "ask", created: iso(a.created) }))
      .sort((a,b) => (a.created || "").localeCompare(b.created || ""));
  }
  function status() {
    const mode = jsonRead(path.join(home,"state.json"))?.value?.mode;
    const asks = inbox();
    return { mode: ["active","away"].includes(mode) ? mode : "unknown",
      openAsks: asks === null ? null : asks.length, seats: getSeats(), note: "Metadata only; raw Qubicle data remains local." };
  }
  function feed(n) {
    const raw = readBounded(path.join(home, "feed.jsonl"), true);
    if (raw === null) return { events: null, note: "Feed unavailable." };
    const events = raw.split("\n").flatMap(line => {
      try {
        const row = JSON.parse(line), at = iso(row.ts);
        return at && allowedLevels.has(row.level) ? [{ at, level: row.level }] : [];
      } catch { return []; }
    }).slice(-n);
    return { events, note: "Only timestamps and event categories; use local qb feed for text." };
  }
  function draft(id, reply) {
    if (!ID.test(id) || typeof reply !== "string" || !reply.trim() || reply.length > MAX_REPLY || /[\x00-\x1f\x7f-\x9f]/.test(reply)) throw Error("Invalid ask ID or reply");
    const a = ask(id);
    if (!a) throw Error("Ask unavailable or no longer open");
    safeDirectory(drafts);
    if (fs.readdirSync(drafts).length >= 200) throw Error("Draft directory full; review local drafts before creating another");
    const key = crypto.randomBytes(16).toString("hex");
    const record = { key, id, reply: reply.trim(), askHash: hash(a.raw), expires: clock() + TTL };
    fs.writeFileSync(path.join(drafts, key + ".json"), JSON.stringify(record) + "\n", { mode: 0o600, flag: "wx" });
    return { draft: key, delivered: false, note: "Local draft only. Luis must review and approve from his Mac within 15 minutes." };
  }
  function pending(key) {
    if (!DRAFT.test(key)) throw Error("Invalid draft ID");
    safeDirectory(drafts);
    const p = path.join(drafts, key + ".json");
    const r = jsonRead(p), d = r?.value;
    if (!d || d.key !== key || !ID.test(d.id) || typeof d.reply !== "string" || !d.reply.trim() ||
        d.reply.length > MAX_REPLY || /[\x00-\x1f\x7f-\x9f]/.test(d.reply) ||
        !Number.isFinite(d.expires) || clock() >= d.expires) throw Error("Draft missing, used or expired");
    const a = ask(d.id);
    if (!a || hash(a.raw) !== d.askHash) throw Error("Ask changed or closed; request a new draft");
    return { p, record: d, digest: hash(r.raw), question: clean(a.value.question) };
  }
  function claim(key, expectedDigest) {
    const d = pending(key);
    if (d.digest !== expectedDigest) throw Error("Draft changed; review again");
    // One atomic claim; do not retry an uncertain answer.
    fs.renameSync(d.p, path.join(drafts, key + ".claimed"));
    return d.record;
  }
  return { status, inbox, feed, draft, pending, claim };
}

export const tools = [
  { name: "qubicle_status", description: "Qubicle mode, pending ask count and seat activity. No raw logs.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "qubicle_feed", description: "Recent event categories and timestamps. Raw messages are intentionally local.", inputSchema: { type: "object", properties: { n: { type: "integer", minimum: 1, maximum: 50, default: 20 } }, additionalProperties: false } },
  { name: "qubicle_inbox", description: "Open ask IDs and metadata. Luis reviews the full question locally.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "qubicle_answer", description: "Draft ONE answer after Luis explicitly supplies the ask ID and reply. Does not answer or approve; Luis must confirm on the Mac.", inputSchema: { type: "object", required: ["id","reply"], properties: { id: { type: "string", pattern: "^[a-z0-9]{4,12}$" }, reply: { type: "string", minLength: 1, maxLength: MAX_REPLY } }, additionalProperties: false } },
];
function validObject(a) { return a && typeof a === "object" && !Array.isArray(a); }
export function invoke(pilot, name, args = {}) {
  if (!validObject(args)) throw Error("Arguments must be an object");
  const keys = Object.keys(args);
  if (name === "qubicle_status" || name === "qubicle_inbox") {
    if (keys.length) throw Error("No arguments accepted");
    return name === "qubicle_status" ? pilot.status() : { asks: pilot.inbox(), note: "Full ask text remains local." };
  }
  if (name === "qubicle_feed") {
    if (keys.some(k => k !== "n") || (args.n !== undefined && (!Number.isInteger(args.n) || args.n < 1 || args.n > 50))) throw Error("n must be an integer from 1 to 50");
    return pilot.feed(args.n ?? 20);
  }
  if (name === "qubicle_answer") {
    if (keys.length !== 2 || !Object.hasOwn(args,"id") || !Object.hasOwn(args,"reply") || typeof args.id !== "string") throw Error("Expected id and reply strings only");
    return pilot.draft(args.id,args.reply);
  }
  throw Error("Unknown tool");
}
const SUPPORTED = new Set(["2024-11-05","2025-03-26","2025-06-18","2025-11-25"]);
export function respond(pilot, line) {
  const error = (id, code, message) => ({ jsonrpc:"2.0", id, error:{code,message} });
  let req;
  if (line.length > MAX_FILE) return error(null,-32600,"Request too large");
  try { req = JSON.parse(line); } catch { return error(null,-32700,"Parse error"); }
  if (!validObject(req) || req.jsonrpc !== "2.0" || typeof req.method !== "string") return error(null,-32600,"Invalid request");
  if (!Object.hasOwn(req,"id")) return null;
  if (typeof req.id !== "string" && typeof req.id !== "number" && req.id !== null) return error(null,-32600,"Invalid id");
  const ok = result => ({jsonrpc:"2.0",id:req.id,result});
  if (req.method === "initialize") {
    const version = req.params?.protocolVersion;
    return ok({ protocolVersion: SUPPORTED.has(version) ? version : "2025-11-25", capabilities:{tools:{}}, serverInfo:{name:"qubicle",version:"2.0.0"} });
  }
  if (req.method === "ping") return ok({});
  if (req.method === "tools/list") return ok({tools});
  if (req.method === "tools/call") {
    if (!tools.some(t => t.name === req.params?.name)) return error(req.id,-32602,"Unknown tool");
    try { return ok({ content:[{type:"text",text:JSON.stringify(invoke(pilot,req.params.name,Object.hasOwn(req.params,"arguments") ? req.params.arguments : {}))}] }); }
    catch (e) { return ok({isError:true,content:[{type:"text",text:e.message === "Ask unavailable or no longer open" ? e.message : "Refused: invalid arguments or local state unavailable."}]}); }
  }
  return error(req.id,-32601,"Method not found");
}

async function main() {
  const home = process.env.QUBICLE_HOME || path.join(os.homedir(),".qubicle");
  const drafts = process.env.QUBICLE_HERMES_DRAFTS || path.join(home,"hermes-pilot","drafts");
  const pilot = createPilot({home,drafts,rig:process.env.QUBICLE_RIG_PATH || "rig"});
  const [arg,key] = process.argv.slice(2);
  if (arg === "--approve") {
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error("Approval requires Luis's interactive local terminal");
    const d = pilot.pending(key || "");
    console.log("Ask: " + d.question + "\nReply: " + clean(d.record.reply));
    const rl = readline.createInterface({input:process.stdin,output:process.stdout});
    const proposed = await new Promise(resolve => rl.question("Type APPROVE " + d.record.id + " to send this exact reply: ",resolve));
    rl.close();
    if (proposed !== "APPROVE " + d.record.id) throw Error("Not approved");
    const answer = pilot.claim(key,d.digest);
    const qb = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../bin/qb.mjs");
    // The trusted owner invokes this CLI, never the model. Never retry after claim.
    try {
      const result = execFileSync(process.execPath,[qb,"answer",answer.id,answer.reply + " (via Hermes; locally approved)"],{
        encoding:"utf8",timeout:30000,env:{...privateEnv(),QUBICLE_HOME:home}
      });
      console.log(result.trim());
    } catch { throw Error("Send failed or uncertain; inspect the local Qubicle inbox before any manual retry"); }
    return;
  }
  if (arg) throw Error("Unknown argument");
  const rl = readline.createInterface({input:process.stdin});
  rl.on("line",line => { const msg=respond(pilot,line); if(msg) process.stdout.write(JSON.stringify(msg)+"\n"); });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e=>{console.error(e.message);process.exitCode=1;});
