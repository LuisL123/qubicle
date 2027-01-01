import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { staleDigests, isDigestOutput } from "../bin/lib.mjs";

const QB = fileURLToPath(new URL("../bin/qb.mjs", import.meta.url));
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "qb-pulse-"));
  t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  const home=path.join(root,"home"), bin=path.join(root,"bin"), dir=path.join(home,"digests");
  fs.mkdirSync(dir,{recursive:true}); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(home,"state.json"),'{"mode":"away"}');
  fs.writeFileSync(path.join(root,"calls"),"");
  fs.writeFileSync(path.join(bin,"rig"), `#!${process.execPath}
const fs=require("node:fs"), p=process.env.FIXTURE_ROOT;
if(process.argv[2]==="send"){fs.appendFileSync(p+"/calls",JSON.stringify(process.argv.slice(2))+"\\n");process.exit(0)}
if(process.argv[2]==="ps"){console.log('{"entries":[]}');process.exit(0)}
process.exit(99)
`,{mode:0o700});
  fs.writeFileSync(path.join(bin,"tmux"),"#!/bin/sh\nprintf 'fixture\\t1\\tnode\\n'\n",{mode:0o700});
  const call=(...args)=>execFileSync(process.execPath,[QB,...args],{encoding:"utf8",env:{...process.env,PATH:bin+":"+process.env.PATH,QUBICLE_HOME:home,FIXTURE_ROOT:root,OPENRIG_SESSION_NAME:"lead-orchestrator@qubicle"}});
  const today=new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
  // Prevent a real schedule catch-up during fixture ticks.
  for(const kind of ["morning","evening"]) fs.writeFileSync(path.join(dir,`.${today}T0000-${kind}.prompt.md`),"fixture");
  const age=(file,mins)=>{const date=new Date(Date.now()-mins*60000);fs.utimesSync(path.join(dir,file),date,date);};
  return {call,dir,home,age,calls:()=>fs.readFileSync(path.join(root,"calls"),"utf8").trim().split("\n").filter(Boolean).map(JSON.parse)};
}

test("checked quiet pulse creates exact receipt, no feed, no retry, no last-context pollution", t=>{
  const f=fixture(t), real="2020-01-01T0900-morning.md";
  fs.writeFileSync(path.join(f.dir,real),"real digest");
  fs.writeFileSync(path.join(f.dir,"2020-01-02T1200-pulse.noop"),"NOOP");
  f.call("digest","pulse");
  const prompt=fs.readdirSync(f.dir).find(n=>n.endsWith("pulse.prompt.md"));
  const id=prompt.slice(1,-10);
  const content=fs.readFileSync(path.join(f.dir,prompt),"utf8");
  assert.ok(content.includes("qb pulse-noop "+id));
  assert.ok(content.includes("last digest ("+path.join(f.dir,real)+")"));
  f.call("pulse-noop",id); f.call("pulse-noop",id);
  assert.equal(fs.readFileSync(path.join(f.dir,id+".noop"),"utf8"),"NOOP\n");
  assert.ok(!fs.existsSync(path.join(f.dir,id+".md")));
  assert.ok(!fs.existsSync(path.join(f.home,"feed.jsonl")));
  f.age(prompt,45); f.call("tick");
  assert.equal(f.calls().length,1);
  assert.ok(!fs.existsSync(path.join(f.home,"feed.jsonl")));
  assert.throws(()=>f.call("pulse-noop","2020-01-01T0900-morning"));
  assert.throws(()=>f.call("pulse-noop","2020-01-05T1200-pulse"));
});

test("genuinely missing pulse retries once, with no subsequent pulse alert",t=>{
  const f=fixture(t);
  f.call("digest","pulse");
  const prompt=fs.readdirSync(f.dir).find(n=>n.endsWith("pulse.prompt.md"));
  const id=prompt.slice(1,-10);
  f.age(prompt,45); f.call("tick"); f.call("tick");
  assert.equal(f.calls().length,2);
  const file=path.join(f.home,"digest-retries.json"), state=JSON.parse(fs.readFileSync(file));
  state[id].resent=new Date(Date.now()-31*60000).toISOString();fs.writeFileSync(file,JSON.stringify(state));
  f.call("tick"); f.call("tick");
  assert.equal(f.calls().length,2);
  assert.ok(!fs.existsSync(path.join(f.home,"feed.jsonl")));
});

test("exact noop never suppresses missing morning/evening or neighboring pulse",()=>{
  const day="2026-10-05T", bases=[day+"0900-morning",day+"1900-evening",day+"1449-pulse",day+"1450-pulse"];
  const prompts=bases.map(b=>({name:"."+b+".prompt.md",ageMin:45}));
  const files=[bases[0]+".noop",bases[1]+".noop",bases[2]+".noop"];
  assert.deepEqual(staleDigests(prompts,files),[bases[0],bases[1],bases[3]]);
  assert.equal(isDigestOutput("."+bases[0]+".prompt.md"),false);
  assert.equal(isDigestOutput(bases[2]+".noop"),false);
  assert.equal(isDigestOutput(bases[3]+".md"),true);
  assert.deepEqual(staleDigests(prompts,[bases[0]+".md",bases[1]+".md",bases[2]+".noop",bases[3]+".md"]),[]);
});
