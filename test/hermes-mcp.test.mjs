import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createPilot, invoke, respond, tools } from "../hermes/qubicle-mcp.mjs";
import { fileURLToPath } from "node:url";

const SECRET = "private-source-code-and-token-never-export";
const timestamp = "2026-12-30T12:00:00Z";
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),"qb-hermes-"));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const drafts = path.join(home,"drafts");
  fs.mkdirSync(path.join(home,"inbox"));
  fs.writeFileSync(path.join(home,"state.json"), JSON.stringify({mode:"away",secret:SECRET}));
  const askPath = path.join(home,"inbox","abcd12.json");
  function setAsk(over={}) { fs.writeFileSync(askPath,JSON.stringify({id:"abcd12",status:"open",kind:"proposal",created:timestamp,question:SECRET,options:[SECRET],...over})); }
  setAsk();
  fs.writeFileSync(path.join(home,"feed.jsonl"),[JSON.stringify({ts:timestamp,level:"info",text:SECRET,file:"/private"}),"malformed",JSON.stringify({ts:SECRET,level:"urgent",text:SECRET}),JSON.stringify({ts:timestamp,level:SECRET})].join("\n"));
  let time=10000;
  const pilot=createPilot({home,drafts,clock:()=>time,getSeats:()=>[{seat:"build.codex",activity:"idle",queued:1,inProgress:0}]});
  return {home,drafts,askPath,setAsk,pilot,advance:ms=>{time+=ms}};
}
test("Hermes metadata: status, feed and inbox never export free text",t=>{
  const f=fixture(t);
  const s=invoke(f.pilot,"qubicle_status");
  assert.equal(s.mode,"away"); assert.equal(s.openAsks,1);
  const feed=invoke(f.pilot,"qubicle_feed",{n:50});
  assert.deepEqual(feed.events,[{at:timestamp,level:"info"}]);
  const inbox=invoke(f.pilot,"qubicle_inbox");
  assert.deepEqual(inbox.asks,[{id:"abcd12",kind:"proposal",created:timestamp}]);
  assert.ok(!JSON.stringify([s,feed,inbox]).includes(SECRET));
});
test("Hermes answer drafts do not mutate asks; claim is exact, single-use and time-limited",t=>{
  const f=fixture(t), before=fs.readFileSync(f.askPath,"utf8");
  const d=invoke(f.pilot,"qubicle_answer",{id:"abcd12",reply:"go ahead"});
  assert.equal(d.delivered,false); assert.match(d.draft,/^[a-f0-9]{32}$/);
  assert.equal(fs.readFileSync(f.askPath,"utf8"),before);
  const file=path.join(f.drafts,d.draft+".json");
  assert.equal(fs.statSync(file).mode & 0o777,0o600);
  assert.equal(fs.statSync(f.drafts).mode & 0o777,0o700);
  const pending=f.pilot.pending(d.draft);
  assert.equal(pending.record.reply,"go ahead");
  assert.throws(()=>f.pilot.claim(d.draft,"wrong"),/changed/);
  assert.equal(f.pilot.claim(d.draft,pending.digest).id,"abcd12");
  assert.throws(()=>f.pilot.claim(d.draft,pending.digest),/missing, used or expired/);
  assert.equal(fs.readFileSync(f.askPath,"utf8"),before);
  const expired=f.pilot.draft("abcd12","yes");
  f.advance(15*60*1000);
  assert.throws(()=>f.pilot.pending(expired.draft),/expired/);
});
test("Hermes refuses stale asks, invalid args, symlinks, and arbitrary methods",t=>{
  const f=fixture(t), d=f.pilot.draft("abcd12","yes");
  f.setAsk({question:"different"});
  assert.throws(()=>f.pilot.pending(d.draft),/changed or closed/);
  assert.throws(()=>invoke(f.pilot,"qubicle_answer",{id:"../aaa",reply:"yes"}),/Invalid/);
  assert.throws(()=>invoke(f.pilot,"qubicle_answer",{id:"abcd12",reply:"yes",confirm:true}),/Expected/);
  assert.throws(()=>invoke(f.pilot,"qubicle_answer",{id:"abcd12",reply:"yes\nbad"}),/Invalid/);
  assert.throws(()=>invoke(f.pilot,"qubicle_feed",{n:"50"}),/integer/);
  assert.throws(()=>invoke(f.pilot,"qubicle_status",{cmd:"anything"}),/No arguments/);
  fs.symlinkSync(f.askPath,path.join(f.home,"inbox","zzzz12.json"));
  assert.equal(invoke(f.pilot,"qubicle_inbox").asks.length,1);
  assert.throws(()=>f.pilot.draft("zzzz12","yes"),/unavailable/);
  assert.throws(()=>invoke(f.pilot,"constructor"),/Unknown tool/);
});
test("MCP JSON-RPC validates, negotiates, announces exactly four tools and flags refused calls",t=>{
  const f=fixture(t), call=(method,params)=>respond(f.pilot,JSON.stringify({jsonrpc:"2.0",id:42,method,params}));
  assert.equal(call("initialize",{protocolVersion:"2025-06-18"}).result.protocolVersion,"2025-06-18");
  assert.equal(call("initialize",{protocolVersion:"not-supported"}).result.protocolVersion,"2025-11-25");
  assert.equal(call("tools/list").result.tools.length,4);
  assert.deepEqual(call("tools/list").result.tools.map(x=>x.name),tools.map(x=>x.name));
  assert.equal(call("tools/call",{name:"constructor"}).error.code,-32602);
  assert.equal(call("tools/call",{name:"qubicle_answer",arguments:{id:"abcd12"}}).result.isError,true);
  assert.equal(respond(f.pilot,"bad").error.code,-32700);
  assert.equal(respond(f.pilot,"null").error.code,-32600);
  assert.equal(respond(f.pilot,JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized"})),null);
});
test("MCP actual stdio round trip; noninteractive approval fails closed",t=>{
  const f=fixture(t), script=fileURLToPath(new URL("../hermes/qubicle-mcp.mjs",import.meta.url));
  const env={...process.env,QUBICLE_HOME:f.home,QUBICLE_HERMES_DRAFTS:f.drafts,QUBICLE_RIG_PATH:"/nonexistent-rig"};
  const request=(id,method,params)=>JSON.stringify({jsonrpc:"2.0",id,method,params});
  const proc=spawnSync(process.execPath,[script],{env,encoding:"utf8",input:[
    request(1,"initialize",{protocolVersion:"2025-06-18"}),request(2,"tools/list"),
    request(3,"tools/call",{name:"qubicle_status"}),request(4,"tools/call",{name:"qubicle_answer",arguments:{id:"abcd12",reply:"yes"}}),""
  ].join("\n"),timeout:10000});
  assert.equal(proc.status,0,proc.stderr);
  const rows=proc.stdout.trim().split("\n").map(JSON.parse);
  assert.equal(rows.length,4); assert.equal(rows[1].result.tools.length,4);
  assert.equal(JSON.parse(rows[2].result.content[0].text).seats,null);
  const draft=JSON.parse(rows[3].result.content[0].text).draft;
  const refused=spawnSync(process.execPath,[script,"--approve",draft],{env,encoding:"utf8",input:"APPROVE abcd12\n",timeout:10000});
  assert.equal(refused.status,1); assert.match(refused.stderr,/interactive local terminal/);
  assert.equal(JSON.parse(fs.readFileSync(f.askPath)).status,"open");
});
