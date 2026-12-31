import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const QB = fileURLToPath(new URL("../bin/qb.mjs", import.meta.url));
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "qb-delivery-"));
  t.after(() => fs.rmSync(root, {recursive:true,force:true}));
  const home=path.join(root,"home"), bin=path.join(root,"bin"), file=path.join(home,"inbox","abc123.json");
  fs.mkdirSync(path.dirname(file),{recursive:true}); fs.mkdirSync(bin);
  const write=(name,v)=>fs.writeFileSync(path.join(root,name),String(v));
  write("behavior","prompt"); write("identity","node1"); write("calls","");
  fs.writeFileSync(file,JSON.stringify({id:"abc123",kind:"ask",from:"build-codex@qubicle",question:"fixture",options:[],project:null,status:"open",created:new Date().toISOString()}));
  fs.writeFileSync(path.join(home,"state.json"),'{"mode":"away"}');
  fs.writeFileSync(path.join(bin,"rig"), `#!${process.execPath}
const fs=require("node:fs"),p=process.env.FIXTURE_ROOT;
if(process.argv[2]==="ps") {
 console.log(JSON.stringify({entries:[{canonicalSessionName:"build-codex@qubicle",rigId:"rig1",identityVerdict:{verdict:"verified",nodeId:fs.readFileSync(p+"/identity","utf8"),evidence:{observedPid:${process.pid}}}}]})); process.exit(0);
}
if(process.argv[2]!=="send") process.exit(99);
fs.appendFileSync(p+"/calls","send\\n");
const behavior=fs.readFileSync(p+"/behavior","utf8");
if(behavior==="prompt"){console.error("interactive prompt");process.exit(1)}
if(behavior==="ambiguous"){console.error("unconfirmed");process.exit(1)}
`,{mode:0o700});
  const call=(...args)=>execFileSync(process.execPath,[QB,...args],{encoding:"utf8",env:{...process.env,PATH:bin+":"+process.env.PATH,QUBICLE_HOME:home,FIXTURE_ROOT:root}});
  const read=()=>JSON.parse(fs.readFileSync(file,"utf8"));
  const due=()=>{const a=read();a.delivery.nextAttempt="2000-01-01T00:00:00Z";fs.writeFileSync(file,JSON.stringify(a));};
  return {write,read,call,due,file,home,calls:()=>fs.readFileSync(path.join(root,"calls"),"utf8").trim().split("\n").filter(Boolean).length};
}
test("qb answer persists across commands; known refusal backs off and retry delivers once",t=>{
 const f=fixture(t);
 assert.match(f.call("answer","abc123","approved"),/answer saved; delivery pending/);
 assert.equal(f.read().status,"answered"); assert.equal(f.read().delivery.attempts,1);
 assert.match(f.call("deliver","--dry"),/pending/); f.call("deliver"); assert.equal(f.calls(),1);
 f.due(); f.write("behavior","ok"); f.call("deliver"); assert.equal(f.read().delivery.state,"sent");
 f.call("deliver"); assert.equal(f.calls(),2);
 assert.throws(()=>f.call("answer","abc123","again"),/already answered/);
});
test("ambiguous send never automatically replays",t=>{
 const f=fixture(t);f.write("behavior","ambiguous");f.call("answer","abc123","approved");
 assert.equal(f.read().delivery.state,"uncertain"); f.due(); f.call("deliver"); f.call("deliver","abc123"); assert.equal(f.calls(),1);
});
test("changed seat identity blocks automatic retry even for known refusal",t=>{
 const f=fixture(t);f.call("answer","abc123","approved"); f.due();f.write("identity","node2");f.call("deliver");
 assert.equal(f.read().delivery.state,"scope-changed");assert.equal(f.calls(),1);
});
test("changed locked goal blocks automatic retry",t=>{
 const f=fixture(t); const goal=path.join(f.home,"GOAL.md"); fs.writeFileSync(goal,"old");
 fs.writeFileSync(path.join(f.home,"goals.json"),JSON.stringify({test:{file:goal}}));
 f.call("answer","abc123","approved"); f.due();fs.writeFileSync(goal,"new");f.call("deliver");
 assert.equal(f.read().delivery.state,"scope-changed");assert.equal(f.calls(),1);
});
test("retry exhaustion is bounded; dry run never sends",t=>{
 const f=fixture(t);f.call("answer","abc123","approved");const a=f.read();a.delivery.attempts=11;fs.writeFileSync(f.file,JSON.stringify(a));f.due();
 f.call("deliver","--dry"); assert.equal(f.calls(),1); f.call("deliver"); assert.equal(f.read().delivery.state,"exhausted");
 f.due();f.call("deliver");assert.equal(f.calls(),2);
});
