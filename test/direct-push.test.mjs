import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const QB = path.join(ROOT, "bin/qb.mjs");
const GIT = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
const REPO = "LuisL123/qubicle", REV = "review-codex@qubicle";
const call = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }).trim();

function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qb-direct-"));
  const parent = path.join(ROOT, "work/wt/LuisL123__qubicle");
  fs.mkdirSync(parent, { recursive: true });
  const wt = fs.mkdtempSync(path.join(parent, "test-"));
  const remote = path.join(tmp, "remote.git"), shims = path.join(tmp, "bin");
  t.after(() => { fs.rmSync(wt, { recursive: true, force: true }); fs.rmSync(tmp, { recursive: true, force: true }); });
  fs.mkdirSync(shims);
  const git = (...a) => call(GIT, a, { cwd: wt });
  git("init", "--quiet", "--initial-branch=main");
  call(GIT, ["init", "--bare", "--quiet", "--initial-branch=main", remote]);
  git("config", "user.name", "Qubicle Test"); git("config", "user.email", "qb@example.invalid");
  git("remote", "add", "origin", remote);
  function commit(file, value) {
    fs.writeFileSync(path.join(wt, file), value); git("add", "--", file);
    git("commit", "--quiet", "-m", "test commit");
    return git("rev-parse", "HEAD");
  }
  const first = commit("README.md", "base\n");
  git("push", "--quiet", "origin", "HEAD:refs/heads/main");
  const remoteTip = () => call(GIT, ["--git-dir", remote, "rev-parse", "refs/heads/main"]);
  // All actual Git operations use a local bare repo. Only remote identity and
  // GitHub API responses are simulated; no network or user repo is touched.
  fs.writeFileSync(path.join(shims, "git"), '#!/bin/sh\nif [ "$1" = remote ] && [ "$2" = get-url ]; then printf "%s\\n" "${QB_REMOTE_URL:-https://github.com/LuisL123/qubicle.git}"; else exec "$QB_REAL_GIT" "$@"; fi\n', { mode: 0o755 });
  fs.writeFileSync(path.join(shims, "gh"), '#!' + process.execPath + '\n' + [
    'const args=process.argv.slice(2), env=process.env, out=x=>console.log(typeof x==="string"?x:JSON.stringify(x));',
    'const p=args[1];',
    'if(args[0]==="repo"&&p==="view") out({nameWithOwner:"LuisL123/qubicle",defaultBranchRef:{name:"main"},viewerPermission:"ADMIN"});',
    'else if(args[0]==="api"&&p==="user") out("LuisL123");',
    'else if(args[0]==="api"&&p.endsWith("/contributors")) { if(env.QB_NO_CONTRIBUTORS) process.exit(1); out("LuisL123"); }',
    'else if(args[0]==="api"&&p.endsWith("/rules/branches/main")) out(env.QB_REQUIRE_PR ? [{type:"pull_request"}] : []);',
    'else if(args[0]==="api"&&p.endsWith("/branches/main")) out({name:"main",protected:!!env.QB_REQUIRE_PR,commit:{sha:require("child_process").execFileSync(env.QB_REAL_GIT,["--git-dir",env.QB_REMOTE_DIR,"rev-parse","refs/heads/main"],{encoding:"utf8"}).trim()}});',
    'else { console.error("unexpected gh invocation "+args.join(" ")); process.exit(1); }'
  ].join("\n") + "\n", { mode: 0o755 });
  const run = (args, extra = {}) => call(process.execPath, [QB, ...args], { cwd: wt, env: { ...process.env, PATH: shims + path.delimiter + process.env.PATH, QUBICLE_HOME: path.join(tmp, "state"), OPENRIG_SESSION_NAME: REV, QB_REAL_GIT: GIT, QB_REMOTE_DIR: remote, ...extra } });
  const approve = (sha, extra) => run(["approve-commit", REPO, sha, "--tests", "fixture tests"], extra);
  const push = (sha, extra) => run(["push", REPO, sha], extra);
  const refusal = (f, regex) => assert.throws(f, (e) => { assert.equal(e.status, 1); assert.match(e.stderr, regex); return true; });
  return { run, approve, push, refusal, commit, git, remoteTip, first };
}
test("qb direct push delivers only the locally approved commit using a real fast-forward", (t) => {
  const f = fixture(t);
  const sha = f.commit("README.md", "reviewed\n");
  f.refusal(() => f.push(sha), /independent review/);
  f.refusal(() => f.approve(sha, { OPENRIG_SESSION_NAME: "build-claude@qubicle" }), /only review-codex/);
  assert.equal(f.remoteTip(), f.first);
  assert.match(f.approve(sha), /approved/);
  f.refusal(() => f.push(sha, { OPENRIG_SESSION_NAME: "lead-orchestrator@qubicle" }), /only review-codex/);
  f.refusal(() => f.push(sha, { QB_REQUIRE_PR: "1" }), /requires a pull request/);
  assert.equal(f.remoteTip(), f.first);
  assert.match(f.push(sha), /pushed https:\/\/github.com\/LuisL123\/qubicle\/commit\//);
  assert.equal(f.remoteTip(), sha);
});
test("qb direct push rejects shared repos, unverified ownership, wrong origin and protected file history", (t) => {
  const f = fixture(t);
  const sha = f.commit("README.md", "reviewed\n");
  f.refusal(() => f.run(["push", "LuisL123/easyshare", sha]), /shared repo/);
  f.refusal(() => f.approve(sha, { QB_NO_CONTRIBUTORS: "1" }), /could not verify contributors/);
  f.refusal(() => f.approve(sha, { QB_REMOTE_URL: "https://github.com/LuisL123/another.git" }), /origin does not match/);
  f.commit("CULTURE.md", "changed protected file\n");
  f.git("revert", "--no-edit", "HEAD");
  f.refusal(() => f.approve(f.git("rev-parse", "HEAD")), /touches protected files/);
  assert.equal(f.remoteTip(), f.first);
});
test("qb direct push refuses stale base and re-review is required", (t) => {
  const f = fixture(t);
  const mid = f.commit("README.md", "intermediate\n");
  const sha = f.commit("README.md", "reviewed\n");
  f.approve(sha);
  f.git("push", "--quiet", "origin", mid + ":refs/heads/main");
  f.refusal(() => f.push(sha), /target moved or differs/);
  assert.equal(f.remoteTip(), mid);
  f.approve(sha);
  f.push(sha);
  assert.equal(f.remoteTip(), sha);
});
