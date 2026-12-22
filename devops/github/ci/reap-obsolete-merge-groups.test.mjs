import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACTIVE_RUN_STATUSES, POLICY, GitHubApi, durableJournal, queueRef, reap } from "./reap-obsolete-merge-groups.mjs";
const sha = character => character.repeat(40);
const repo = () => ({ id: POLICY.repositoryId, full_name: POLICY.repository, default_branch: "master" });
function run(id=1, number=10, head=sha("a")) {
 return {id,workflow_id:POLICY.workflowId,event:"merge_group",repository:repo(),head_repository:repo(),head_sha:head,head_branch:`gh-readonly-queue/master/pr-${number}-${sha("b")}`,head_commit:{id:head},status:"queued",conclusion:null};
}
function fixture(runs=[run()]) {
 const state={runs:structuredClone(runs),cancels:[],journal:[],prStates:new Map(),queueNodes:[],master:sha("b"),refs:new Map(),pagesComplete:true};
 const api={
  async getRepository(){return repo();},
  async getWorkflow(){return {id:POLICY.workflowId,path:POLICY.workflowPath};},
  async listRuns(status){const values=state.runs.filter(x=>x.status===status);return {workflow_runs:structuredClone(values),total_count:values.length,hasNextPage:!state.pagesComplete};},
  async getRun(id){return structuredClone(state.runs.find(x=>x.id===id));},
  async getPullRequest(number){return {number,state:state.prStates.get(number)??"OPEN",mergedAt:state.prStates.get(number)==="MERGED"?"2026-10-29T01:00:00Z":null};},
  async getRef(branch){return branch==="master"?{status:200,ref:"refs/heads/master",sha:state.master}:state.refs.get(branch)??{status:404};},
  async getQueue(){return {repository:{databaseId:POLICY.repositoryId,nameWithOwner:POLICY.repository,defaultBranchRef:{target:{oid:state.master}},mergeQueue:{entries:{nodes:structuredClone(state.queueNodes),totalCount:state.queueNodes.length,pageInfo:{hasNextPage:false}}}}};},
  async cancelRun(id){state.cancels.push(id);const r=state.runs.find(x=>x.id===id);r.status="completed";r.conclusion="cancelled";return 202;},
 };
 const payload={repository:repo(),workflow_run:structuredClone(runs[0])};
 const journal=async value=>{state.journal.push(structuredClone(value));};
 return {state,api,payload,journal};
}
const call=(f,options={})=>reap({eventName:"workflow_run",payload:f.payload,api:f.api,journal:f.journal,...options});
function node(head,base=sha("c"),number=20){return {position:1,state:"AWAITING_CHECKS",headCommit:{oid:head},baseCommit:{oid:base},pullRequest:{number,headRefOid:sha("d")}};}
function ungrouped(number=21,position=1){return {position,state:"QUEUED",headCommit:null,baseCommit:null,pullRequest:{number,headRefOid:sha("e")}};}
function realInventory(runs,{refs=new Map(),pulls=new Map(),master=sha("1"),rejectedCancels=new Set()}={}) {
 const state={runs:structuredClone(runs),refs:new Map(refs),cancels:[]};
 const basePath="/repos/"+POLICY.repository;
 const queueRepository={databaseId:POLICY.repositoryId,nameWithOwner:POLICY.repository,
  defaultBranchRef:{target:{oid:master}},
  mergeQueue:{entries:{nodes:[],totalCount:0,pageInfo:{hasNextPage:false}}}};
 const api=new GitHubApi("test-token",async url=>{
  const path=url.pathname;
  if(path===basePath)return Response.json(repo());
  if(path===basePath+"/actions/workflows/ci.yml")return Response.json({id:POLICY.workflowId,path:POLICY.workflowPath});
  if(path===basePath+"/actions/workflows/"+POLICY.workflowId+"/runs"){
   const status=url.searchParams.get("status");const values=state.runs.filter(candidate=>candidate.status===status);
   return Response.json({workflow_runs:structuredClone(values),total_count:values.length});
  }
  if(path.startsWith(basePath+"/actions/runs/")){
   const tail=path.slice((basePath+"/actions/runs/").length);const id=Number(tail.split("/")[0]);
   if(tail.endsWith("/cancel")){
    state.cancels.push(id);
    if(rejectedCancels.has(id))return new Response("conflict",{status:409});
    const cancelled=state.runs.find(candidate=>candidate.id===id);
    cancelled.status="completed";cancelled.conclusion="cancelled";return new Response(null,{status:202});
   }
   return Response.json(structuredClone(state.runs.find(candidate=>candidate.id===id)));
  }
  if(path===basePath+"/git/ref/heads/master")return Response.json({ref:"refs/heads/master",object:{sha:master}});
  if(path.startsWith(basePath+"/git/ref/heads/")){
   const branch=path.slice((basePath+"/git/ref/heads/").length);const ref=state.refs.get(branch);
   return ref?Response.json(ref):new Response("not found",{status:404});
  }
  if(path.startsWith(basePath+"/pulls/")){
   const number=Number(path.slice((basePath+"/pulls/").length));
   const pull=pulls.get(number)??{state:"open",merged_at:null};
   return Response.json({number,state:pull.state,merged_at:pull.merged_at??null});
  }
  if(path==="/graphql")return Response.json({data:{repository:queueRepository}});
  throw new Error("unexpected path "+path);
 },async()=>{});
 return {state,api};
}

test("dry run records two independent proofs and cannot mutate",async()=>{
 const f=fixture();const result=await call(f);assert.equal(result.mode,"dry-run");assert.equal(result.actions[0].outcome,"would-cancel");assert.equal(result.actions[0].proofs.length,2);assert.deepEqual(f.state.cancels,[]);assert.deepEqual(f.state.journal,[]);
});
test("normal cancellation is journaled before mutation and reconciled once",async()=>{
 const f=fixture();const cancel=f.api.cancelRun;f.api.cancelRun=async id=>{assert.equal(f.state.journal[0].kind,"cancel-intent");return cancel(id);};
 const result=await call(f,{dryRun:false});assert.equal(result.mutationConfirmed,1);assert.deepEqual(f.state.cancels,[1]);assert.deepEqual(f.state.journal.map(x=>x.kind),["cancel-intent","cancel-observed"]);
});
test("journal failure and missing journal both prevent a POST",async()=>{
 for(const journal of [undefined,async()=>{throw new Error("disk unavailable");}]){
  const f=fixture();await assert.rejects(call(f,{dryRun:false,journal}));assert.deepEqual(f.state.cancels,[]);
 }
});
test("existing refs preserve valid work",async()=>{
 const f=fixture();f.state.refs.set(f.payload.workflow_run.head_branch,{status:200,ref:"refs/heads/"+f.payload.workflow_run.head_branch,sha:sha("a")});const r=await call(f,{dryRun:false});assert.equal(r.actions[0].reason,"ref-exists");assert.deepEqual(f.state.cancels,[]);
});
test("a positive same-head ref skips costlier proof reads",async()=>{
 const f=fixture();const branch=f.payload.workflow_run.head_branch;f.state.refs.set(branch,{status:200,ref:"refs/heads/"+branch,sha:sha("a")});
 let masterReads=0,prReads=0,queueReads=0;const readRef=f.api.getRef,readPr=f.api.getPullRequest,readQueue=f.api.getQueue;
 f.api.getRef=async requested=>{if(requested==="master")masterReads++;return readRef(requested);};
 f.api.getPullRequest=async number=>{prReads++;return readPr(number);};
 f.api.getQueue=async()=>{queueReads++;return readQueue();};
 const r=await call(f,{dryRun:false});assert.equal(r.actions[0].reason,"ref-exists");assert.equal(masterReads,0);assert.equal(prReads,0);assert.equal(queueReads,1);assert.deepEqual(f.state.cancels,[]);
});
for(const status of ACTIVE_RUN_STATUSES){test("active "+status+" runs are reconciled as cancellation candidates",async()=>{
 const f=fixture();f.state.runs[0].status=status;const r=await call(f,{dryRun:false});assert.equal(r.actions[0].outcome,"cancelled");assert.deepEqual(f.state.cancels,[1]);
});}
test("a queue ref moved to a replacement head does not preserve the old run",async()=>{
 const branch=run().head_branch;const f=fixture();f.state.refs.set(branch,{status:200,ref:"refs/heads/"+branch,sha:sha("f")});const r=await call(f,{dryRun:false});assert.equal(r.actions[0].outcome,"cancelled");assert.deepEqual(f.state.cancels,[1]);assert.equal(r.actions[0].proofs[0].refDeleted,false);assert.equal(r.actions[0].proofs[0].replacementRefSha,sha("f"));
});
test("current queue topology still protects an old head after its ref moved",async()=>{
 const branch=run().head_branch;const f=fixture();f.state.refs.set(branch,{status:200,ref:"refs/heads/"+branch,sha:sha("f")});f.state.queueNodes=[node(sha("a"))];const r=await call(f,{dryRun:false});assert.equal(r.actions[0].reason,"current-queue-reference");assert.deepEqual(f.state.cancels,[]);
});
test("a ref returning to the candidate head at the second fence blocks cancellation",async()=>{
 const f=fixture();const read=f.api.getRef;let branchReads=0;
 f.api.getRef=async requested=>{
  if(requested!=="master"){
   branchReads++;
   return {status:200,ref:"refs/heads/"+requested,sha:branchReads===1?sha("f"):sha("a")};
  }
  return read(requested);
 };
 const r=await call(f,{dryRun:false});assert.equal(r.actions[0].reason,"ref-exists");assert.equal(r.actions[0].proofs.length,2);assert.deepEqual(f.state.cancels,[]);
});
for(const location of ["head","base"]){test("current queue "+location+" is preserved",async()=>{
 const f=fixture();f.state.queueNodes=[location==="head"?node(sha("a")):node(sha("c"),sha("a"))];const r=await call(f,{dryRun:false});assert.equal(r.actions[0].reason,"current-queue-reference");assert.deepEqual(f.state.cancels,[]);
});}
test("merged PR validation survives HEADGREEN queue/ref removal",async()=>{
 const f=fixture();f.state.prStates.set(10,"MERGED");const r=await call(f,{dryRun:false});assert.equal(r.actions[0].reason,"merged-production-validation");assert.deepEqual(f.state.cancels,[]);
});
test("current master and a PR merged between fences are protected",async()=>{
 const f=fixture();f.state.master=sha("a");const r=await call(f,{dryRun:false});assert.equal(r.actions[0].reason,"current-master-head");
 const g=fixture();let reads=0;g.api.getPullRequest=async number=>({number,state:++reads<2?"OPEN":"MERGED",mergedAt:reads<2?null:"2026-10-29T01:00:00Z"});const q=await call(g,{dryRun:false});assert.equal(q.actions[0].reason,"merged-production-validation");assert.deepEqual(g.state.cancels,[]);
});
test("a queue/ref race in the second fence blocks cancellation",async()=>{
 for(const kind of ["queue","ref"]){const f=fixture();let calls=0;
  if(kind==="queue"){const read=f.api.getQueue;f.api.getQueue=async()=>{if(++calls===3)f.state.queueNodes=[node(sha("a"))];return read();};}
  else {const read=f.api.getRef;f.api.getRef=async branch=>{if(branch!=="master"&&++calls===2)f.state.refs.set(branch,{status:200,ref:"refs/heads/"+branch,sha:sha("a")});return read(branch);};}
  await call(f,{dryRun:false});assert.deepEqual(f.state.cancels,[]);
 }
});
test("incomplete run pages and queue topology fail closed",async()=>{
 const f=fixture();f.state.pagesComplete=false;await assert.rejects(call(f,{dryRun:false,delay:async()=>{}}),/INCOMPLETE_RUN_PAGE/);assert.deepEqual(f.state.cancels,[]);
 const g=fixture();g.api.getQueue=async()=>({repository:{databaseId:POLICY.repositoryId,nameWithOwner:POLICY.repository,mergeQueue:{entries:{nodes:[],totalCount:101,pageInfo:{hasNextPage:true}}}}});await assert.rejects(call(g,{dryRun:false}),/INCOMPLETE_QUEUE_PAGE/);assert.deepEqual(g.state.cancels,[]);
});
test("ungrouped queue entries carry no commits without failing the reap",async()=>{
 const f=fixture();f.state.queueNodes=[node(sha("c"),sha("b"),20),{...ungrouped(),position:2},{...ungrouped(22),position:3}];
 const r=await call(f,{dryRun:false});assert.equal(r.actions[0].outcome,"cancelled");assert.deepEqual(f.state.cancels,[1]);
 for(const broken of [
  {...ungrouped(),position:2,baseCommit:{oid:sha("c")}},
  {...ungrouped(),position:2,headCommit:{oid:sha("c")}},
  {...ungrouped(),position:2,state:"AWAITING_CHECKS"},
 ]){const g=fixture();g.state.queueNodes=[node(sha("c"),sha("b"),20),broken];await assert.rejects(call(g,{dryRun:false}),/QUEUE_TOPOLOGY|UNKNOWN_QUEUE_HEAD/);assert.deepEqual(g.state.cancels,[]);}
});

test("accepts an unmergeable entry retaining its base without a merge-group head", async () => {
 const f = fixture();
 f.state.queueNodes = [
  node(sha("c"), sha("b"), 20),
  {...ungrouped(21, 2), state: "UNMERGEABLE", baseCommit: {oid: sha("c")}},
  {...node(sha("d"), sha("c"), 22), position: 3},
  ungrouped(23, 4),
 ];
 const result = await call(f, {dryRun: false});
 assert.equal(result.complete, true);
 assert.equal(result.actions[0].outcome, "cancelled");
 assert.deepEqual(f.state.cancels, [1]);
});

test("preserves a CI run referenced by an unmergeable base", async () => {
 const f = fixture();
 f.state.queueNodes = [
  {...ungrouped(), state: "UNMERGEABLE", baseCommit: {oid: sha("a")}},
 ];
 const result = await call(f, {dryRun: false});
 assert.equal(result.actions[0].reason, "current-queue-reference");
 assert.deepEqual(f.state.cancels, []);
});

test("prevents cancellation when an unmergeable base appears at the second fence", async () => {
 const f = fixture();
 const read = f.api.getQueue;
 let reads = 0;
 f.api.getQueue = async () => {
  if (++reads === 3) {
   f.state.queueNodes = [
    {...ungrouped(), state: "UNMERGEABLE", baseCommit: {oid: sha("a")}},
   ];
  }
  return read();
 };
 const result = await call(f, {dryRun: false});
 assert.equal(result.actions[0].reason, "current-queue-reference");
 assert.deepEqual(f.state.cancels, []);
 assert.deepEqual(f.state.journal, []);
});

test("rejects malformed unmergeable commits before any cancellation", async () => {
 for (const commits of [
  {headCommit: null, baseCommit: {oid: "invalid"}},
  {headCommit: {oid: sha("c")}, baseCommit: null},
 ]) {
  const f = fixture();
  f.state.queueNodes = [{...ungrouped(), state: "UNMERGEABLE", ...commits}];
  await assert.rejects(call(f, {dryRun: false}), /QUEUE_TOPOLOGY|UNKNOWN_QUEUE_HEAD/);
  assert.deepEqual(f.state.cancels, []);
 }
});
test("unrelated events and refs are ignored",async()=>{
 const f=fixture();f.payload.workflow_run.event="pull_request";assert.equal((await call(f)).ignored,"unrelated-event");
 const g=fixture();const r=await reap({eventName:"delete",payload:{repository:repo(),ref_type:"branch",ref:"feature/master"},api:g.api,dryRun:false});assert.equal(r.ignored,"unrelated-ref");assert.deepEqual(g.state.cancels,[]);
});
test("only the fixed repository/workflow and immutable run identity qualify",async()=>{
 for(const change of [r=>r.workflow_id++,r=>r.repository.id++,r=>r.head_repository.id++,r=>r.head_commit.id=sha("f")]){
  const f=fixture();change(f.payload.workflow_run);await assert.rejects(call(f,{dryRun:false}),/TRIGGER_RUN/);assert.deepEqual(f.state.cancels,[]);
 }
 const g=fixture();g.api.getRun=async()=>({...run(),head_sha:sha("f")});await assert.rejects(call(g,{dryRun:false}),/RUN_CHANGED/);assert.deepEqual(g.state.cancels,[]);
});
test("exact branch syntax rejects ambiguous or injected refs",()=>{
 for(const ref of ["refs/heads/gh-readonly-queue/master/pr-1-"+sha("a"),"gh-readonly-queue/main/pr-1-"+sha("a"),"gh-readonly-queue/master/pr-01-"+sha("a"),"gh-readonly-queue/master/pr-1-"+sha("A"),"gh-readonly-queue/master/pr-1-../other"]){assert.equal(queueRef(ref),false,ref);}
 assert.equal(queueRef(run().head_branch),true);
});
test("per-invocation cancellation cap retains later candidates",async()=>{
 const f=fixture([run(1,10,sha("a")),run(2,11,sha("c")),run(3,12,sha("d"))]);const r=await call(f,{dryRun:false});assert.equal(f.state.cancels.length,POLICY.maxCancellations);assert.equal(r.actions[2].reason,"per-run-cancellation-limit");
});
test("unknown cancellation outcome is reconciled without retrying the POST",async()=>{
 const f=fixture();f.api.cancelRun=async id=>{f.state.cancels.push(id);throw new Error("transport lost");};await assert.rejects(call(f,{dryRun:false}),/CANCEL_OUTCOME_UNCONFIRMED/);assert.deepEqual(f.state.cancels,[1]);assert.equal(f.state.journal[1].kind,"cancel-observed");
});
test("a GitHub cancellation conflict defers a pending run without starving later candidates",async()=>{
 const f=fixture([run(1,10,sha("a")),run(2,11,sha("c"))]);
 f.api.cancelRun=async id=>{
  f.state.cancels.push(id);
  if(id===1)throw Object.assign(new Error("run is not cancellable yet"),{httpStatus:409});
  const cancelled=f.state.runs.find(candidate=>candidate.id===id);cancelled.status="completed";cancelled.conclusion="cancelled";return 202;
 };
 const result=await call(f,{dryRun:false});assert.equal(result.complete,true);assert.equal(result.actions[0].outcome,"deferred");assert.equal(result.actions[0].reason,"github-run-not-cancellable");assert.equal(result.actions[1].outcome,"cancelled");assert.equal(result.mutationConfirmed,1);assert.deepEqual(f.state.cancels,[1,2]);assert.equal(f.state.journal[1].requestAccepted,false);
});
test("confirmed admission rejections do not consume the cancellation quota",async()=>{
 const f=fixture([run(1,10,sha("a")),run(2,11,sha("c")),run(3,12,sha("d"))]);
 f.state.runs[0].status="pending";f.state.runs[1].status="pending";
 f.api.cancelRun=async id=>{
  f.state.cancels.push(id);
  if(id!==3)throw Object.assign(new Error("run is not cancellable yet"),{httpStatus:409});
  const cancelled=f.state.runs.find(candidate=>candidate.id===id);cancelled.status="completed";cancelled.conclusion="cancelled";return 202;
 };
 const result=await call(f,{dryRun:false});
 assert.deepEqual(result.actions.map(action=>[action.runId,action.outcome]),[[1,"deferred"],[2,"deferred"],[3,"cancelled"]]);
 assert.deepEqual(f.state.cancels,[1,2,3]);assert.equal(result.mutationConfirmed,1);
});
test("an executing candidate is tried before older non-admitted cancellation conflicts",async()=>{
 const f=fixture([run(1,10,sha("a")),run(2,11,sha("c")),run(3,12,sha("d"))]);
 f.state.runs[0].status="pending";f.state.runs[1].status="pending";f.state.runs[2].status="in_progress";
 f.api.cancelRun=async id=>{
  f.state.cancels.push(id);
  if(id!==3)throw Object.assign(new Error("run is not cancellable yet"),{httpStatus:409});
  const cancelled=f.state.runs.find(candidate=>candidate.id===id);cancelled.status="completed";cancelled.conclusion="cancelled";return 202;
 };
 const result=await call(f,{dryRun:false});
 assert.deepEqual(result.actions.map(action=>[action.runId,action.outcome]),[[3,"cancelled"],[1,"deferred"],[2,"deferred"]]);
 assert.deepEqual(f.state.cancels,[3,1,2]);
});
test("confirmed admission rejections end in a bounded POST skip rather than a sweep failure",async()=>{
 const f=fixture(["a","c","d","e","f"].map((character,index)=>run(index+1,10+index,sha(character))));
 for(const candidate of f.state.runs)candidate.status="pending";
 f.api.cancelRun=async id=>{f.state.cancels.push(id);throw Object.assign(new Error("run is not cancellable yet"),{httpStatus:409});};
 const result=await call(f,{dryRun:false});
 assert.equal(result.complete,true);assert.deepEqual(f.state.cancels,[1,2,3]);
 assert.deepEqual(result.actions.slice(0,3).map(action=>action.outcome),Array(3).fill("deferred"));
 assert.deepEqual(result.actions.slice(3).map(action=>[action.outcome,action.reason]),Array(2).fill(["skipped","cancellation-post-limit"]));
});
test("API errors preserve earlier mutation evidence",async()=>{
 const f=fixture();f.api.getRef=async()=>{throw new Error("403");};await assert.rejects(call(f,{dryRun:false}),error=>{assert.equal(error.report.cancelRequests.length,0);return true;});assert.deepEqual(f.state.cancels,[]);
});
test("durable journal persists intent before any later process failure",async t=>{
 const directory=await mkdtemp(join(tmpdir(),"obsolete-merge-journal-"));const path=join(directory,"actions.jsonl");t.after(async()=>{await rm(path,{force:true});await rmdir(directory);});
 const write=durableJournal(path);await write({kind:"cancel-intent",runId:1,head:sha("a")});const raw=await readFile(path,"utf8");assert.equal(JSON.parse(raw).kind,"cancel-intent");await assert.rejects(write({kind:"other",runId:1,head:sha("a")}),/JOURNAL_SCHEMA/);
});
test("HTTP adapter refuses redirects, foreign paths and errors without leaking token",async()=>{
 let calls=0;const api=new GitHubApi("test-private-token",async()=>{calls++;return new Response("",{status:403});});await assert.rejects(api.getRun(1),/HTTP_403/);assert.equal(calls,1);
 await assert.rejects(api.request("https://other.invalid"),/API_PATH/);assert.equal(calls,1);
 await assert.rejects(api.request("/repos/"+POLICY.repository+"/../../../other"),/API_PATH/);assert.equal(calls,1);
});
test("HTTP body and per-run request budgets are bounded",async()=>{
 const api=new GitHubApi("test-token",async()=>new Response(new Uint8Array(POLICY.maxBodyBytes+1)));await assert.rejects(api.getRun(1),/BODY_LIMIT/);
 let count=0;const limited=new GitHubApi("test-token",async()=>{count++;return Response.json({id:1});});for(let i=0;i<POLICY.maxRequests;i++)await limited.getRun(1);await assert.rejects(limited.getRun(1),/REQUEST_BUDGET_EXHAUSTED/);assert.equal(count,POLICY.maxRequests);
});
test("apply is scoped to trusted metadata events and never checks out candidate code",async()=>{
 const text=await readFile(new URL("../../../.github/workflows/reap-obsolete-merge-groups.yml",import.meta.url),"utf8");assert.match(text,/inspect:[\s\S]*permissions:[\s\S]*contents: read\s+actions: write/);assert.doesNotMatch(text,/BOT_PAT|force-cancel|workflow_run\.head_sha/);assert.match(text,/ref: \$\{\{ github.sha \}\}/);assert.match(text,/--apply/);assert.match(text,/workflow_run\.event == 'merge_group'/);assert.match(text,/cancel-in-progress: false/);
});

test("workflow_run passes stay bounded: only CI starts and re-runs trigger",async()=>{
 // Every pass reconciles the whole queue, so one trigger per upstream start
 // suffices; requested duplicates an initial start and completed adds another
 // redundant pass.
 const text=await readFile(new URL("../../../.github/workflows/reap-obsolete-merge-groups.yml",import.meta.url),"utf8");
 assert.match(text,/workflow_run:\s*([\s\S]*?)workflows: \[Continuous Integration\]/);
 assert.match(text,/workflow_run:[\s\S]*?types: \[in_progress\]/);
 assert.doesNotMatch(text,/workflow_run:[\s\S]*?completed/);
});

test("repository identity uses GitHub's canonical endpoint without a trailing slash",async()=>{
 const paths=[];const api=new GitHubApi("test-token",async url=>{paths.push(url.pathname);return Response.json(repo());});
 assert.equal((await api.getRepository()).id,POLICY.repositoryId);assert.deepEqual(paths,["/repos/"+POLICY.repository]);
});

test("HTTP adapter queries each active nonterminal run inventory",async()=>{
 const searches=[];const api=new GitHubApi("test-token",async url=>{searches.push(url.search);return Response.json({workflow_runs:[],total_count:0});});
 for(const status of ACTIVE_RUN_STATUSES){
  const page=await api.listRuns(status);assert.equal(page.total_count,0);assert.equal(page.hasNextPage,false);
 }
 assert.deepEqual(searches,ACTIVE_RUN_STATUSES.map(status=>`?event=merge_group&status=${status}&per_page=100&page=1`));
 await assert.rejects(api.listRuns("completed"),/RUN_STATUS/);
});


test("mixed current and stale inventory retains both cancellations within the real request budget", async () => {
 const protectedRuns=["b","c","d","e"].map((character,index)=>run(index+1,20+index,sha(character)));
 const staleRuns=[run(5,30,sha("f")),run(6,30,sha("0"))];
 const refs=new Map(protectedRuns.map(current=>[current.head_branch,{ref:"refs/heads/"+current.head_branch,object:{sha:current.head_sha}}]));
 const {state,api}=realInventory([...protectedRuns,...staleRuns],{refs});
 const report=await reap({eventName:"workflow_run",payload:{repository:repo(),workflow_run:structuredClone(state.runs[0])},api,dryRun:false,journal:async()=>{}});
 assert.equal(report.complete,true);
 assert.deepEqual(state.cancels,[5,6]);
 assert.deepEqual(report.actions.slice(0,4).map(action=>action.reason),Array(4).fill("ref-exists"));
 assert.deepEqual(report.actions.slice(4).map(action=>action.outcome),["cancelled","cancelled"]);
 assert.equal(report.mutationConfirmed,2);
 assert.ok(api.requests<=POLICY.maxRequests,"mixed inventory used "+api.requests+" requests");
});

test("a positively verified merged PR does not repeatedly crowd out obsolete cleanup", async () => {
 const mergedRuns=["a","b","c","d","e"].map((character,index)=>run(index+1,30,sha(character)));
 const staleRuns=[run(6,40,sha("f")),run(7,41,sha("0"))];
 const pulls=new Map([[30,{state:"closed",merged_at:"2026-12-22T01:00:00Z"}]]);
 const {state,api}=realInventory([...mergedRuns,...staleRuns],{pulls});
 const report=await reap({eventName:"workflow_run",payload:{repository:repo(),workflow_run:structuredClone(state.runs[0])},api,dryRun:false,journal:async()=>{}});
 assert.equal(report.complete,true);
 assert.deepEqual(report.actions.slice(0,5).map(action=>action.reason),Array(5).fill("merged-production-validation"));
 assert.equal(report.actions[0].proofs.length,1);
 assert.deepEqual(report.actions.slice(1,5).map(action=>action.proofs.length),Array(4).fill(0));
 assert.deepEqual(report.actions.slice(5).map(action=>action.outcome),["cancelled","cancelled"]);
 assert.deepEqual(state.cancels,[6,7]);
 assert.ok(api.requests<=POLICY.maxRequests,"merged inventory used "+api.requests+" requests");
});

test("mixed admission rejections and success fit the production request budget", async () => {
 const runs=[run(1,30,sha("a")),run(2,31,sha("c")),run(3,32,sha("d")),run(4,33,sha("e"))];
 runs[0].status="pending";runs[1].status="pending";
 const {state,api}=realInventory(runs,{rejectedCancels:new Set([1,2])});
 const report=await reap({eventName:"workflow_run",payload:{repository:repo(),workflow_run:structuredClone(state.runs[0])},api,dryRun:false,journal:async()=>{}});
 assert.equal(report.complete,true);
 assert.deepEqual(report.actions.map(action=>[action.runId,action.outcome]),[[1,"deferred"],[2,"deferred"],[3,"cancelled"],[4,"skipped"]]);
 assert.equal(report.actions[3].reason,"cancellation-post-limit");
 assert.deepEqual(state.cancels,[1,2,3]);
 assert.equal(api.requests,44);
 assert.ok(api.requests<=POLICY.maxRequests,"mixed rejection inventory used "+api.requests+" requests");
});

test("live-run proof overhead produces a bounded request-budget skip before a short proof", async () => {
 const protectedRuns=["1","2","3","4","5","6","7","8","9"].map((character,index)=>run(index+1,20+index,sha(character)));
 const rejectedRuns=[run(10,30,sha("a")),run(11,31,sha("c"))];
 for(const candidate of rejectedRuns)candidate.status="pending";
 const cancellable=run(12,32,sha("d"));
 const refs=new Map(protectedRuns.map(current=>[current.head_branch,{ref:"refs/heads/"+current.head_branch,object:{sha:current.head_sha}}]));
 const {state,api}=realInventory([...protectedRuns,...rejectedRuns,cancellable],{refs,rejectedCancels:new Set([10,11])});
 const report=await reap({eventName:"workflow_run",payload:{repository:repo(),workflow_run:structuredClone(state.runs[0])},api,dryRun:false,journal:async()=>{}});
 assert.equal(report.complete,true);
 assert.deepEqual(state.cancels,[10,11]);
 assert.deepEqual(report.actions.slice(0,9).map(action=>action.reason),Array(9).fill("ref-exists"));
 assert.deepEqual(report.actions.slice(9,11).map(action=>action.outcome),["deferred","deferred"]);
 assert.equal(report.actions[11].outcome,"skipped");assert.equal(report.actions[11].reason,"request-budget");
 assert.equal(api.requests,POLICY.maxRequests);
});

test("the essential reconcile reserve admits a final cancellation at the exact boundary", async () => {
 const masterRun=run(1,20,sha("1"));
 const mergedRun=run(2,30,sha("a"));
 const rejectedRuns=[run(3,31,sha("c")),run(4,32,sha("d"))];
 for(const candidate of rejectedRuns)candidate.status="pending";
 const cancellable=run(5,33,sha("e"));
 const pulls=new Map([[30,{state:"closed",merged_at:"2026-12-22T01:00:00Z"}]]);
 const {state,api}=realInventory([masterRun,mergedRun,...rejectedRuns,cancellable],{pulls,rejectedCancels:new Set([3,4])});
 const report=await reap({eventName:"workflow_run",payload:{repository:repo(),workflow_run:structuredClone(state.runs[0])},api,dryRun:false,journal:async()=>{}});
 assert.equal(report.complete,true);
 assert.deepEqual(report.actions.map(action=>[action.runId,action.outcome]),[[1,"skipped"],[2,"skipped"],[3,"deferred"],[4,"deferred"],[5,"cancelled"]]);
 assert.equal(report.actions[0].reason,"current-master-head");assert.equal(report.actions[1].reason,"merged-production-validation");
 assert.deepEqual(state.cancels,[3,4,5]);
 assert.equal(api.requests,POLICY.maxRequests+1);
});

test("dry-run models the apply cap within the unchanged request budget on a backlog", async () => {
 for (const dryRun of [true, false]) {
  const f = fixture(Array.from({length: 30}, (_, i) => run(i + 1)));
  let reads = 0;
  for (const [name, original] of Object.entries(f.api)) {
   f.api[name] = async (...args) => {
    assert.ok(++reads <= POLICY.maxRequests, "Backlog must not exhaust the API budget");
    return original(...args);
   };
  }
  const result = await call(f, {dryRun});
  assert.equal(result.complete, true);
  assert.equal(result.actions.filter(a => ["would-cancel", "cancelled"].includes(a.outcome)).length, POLICY.maxCancellations);
  assert.equal(result.actions.filter(a => a.reason === "per-run-cancellation-limit").length, 28);
  assert.equal(f.state.cancels.length, dryRun ? 0 : POLICY.maxCancellations);
  assert.equal(result.cancelRequests.length, dryRun ? 0 : POLICY.maxCancellations);
 }
});


test("a run completing between proof and cancellation retires without a false cancellation", async () => {
 for (const conclusion of ["success", "failure", "neutral", "skipped", "timed_out", "action_required", "stale", "startup_failure"]) {
  for (const accepted of [true, false]) {
   const f = fixture();
   f.api.cancelRun = async id => {
    f.state.cancels.push(id);
    Object.assign(f.state.runs[0], {status: "completed", conclusion});
    if (!accepted) throw new Error("Run completed before cancellation");
    return 202;
   };
   const result = await call(f, {dryRun: false});
   assert.equal(result.complete, true);
   assert.equal(result.actions[0].outcome, "completed-without-cancellation");
   assert.equal(result.actions[0].observedConclusion, conclusion);
   assert.equal(result.mutationConfirmed, 0);
   assert.deepEqual(f.state.cancels, [1]);
   assert.equal(f.state.journal[1].requestAccepted, accepted);
  }
 }
});

test("unrecognized completed outcomes remain unconfirmed and never retry the POST", async () => {
 for (const conclusion of [null, "", "unknown-new-conclusion"]) {
  const f = fixture();
  f.api.cancelRun = async id => {
   f.state.cancels.push(id);Object.assign(f.state.runs[0], {status: "completed", conclusion});
   throw new Error("Unknown outcome");
  };
  await assert.rejects(call(f, {dryRun: false}), /CANCEL_OUTCOME_UNCONFIRMED/);
  assert.deepEqual(f.state.cancels, [1]);
 }
});

test("a transient 5xx is retried within the request budget, never suppressed", async () => {
 const delays = [];
 let calls = 0;
 const api = new GitHubApi("test-token", async () => {
  calls++;
  return calls === 1 ? new Response("upstream", {status: 502}) : Response.json(repo());
 }, async ms => { delays.push(ms); });
 const result = await api.getRepository();
 assert.equal(result.id, POLICY.repositoryId);
 assert.equal(calls, 2);
 assert.deepEqual(delays, [POLICY.retryDelayMs]);
});

test("a persistent 5xx still fails after the bounded attempts", async () => {
 for (const status of [500, 502, 503]) {
  let calls = 0;
  const api = new GitHubApi("test-token", async () => {
   calls++;
   return new Response("down", {status});
  }, async () => {});
  await assert.rejects(api.getRun(1), error => error.message === "HTTP_" + status);
  assert.equal(calls, POLICY.maxAttempts);
 }
});

test("the cancellation POST is never replayed on a 5xx", async () => {
 let calls = 0;
 const api = new GitHubApi("test-token", async () => {
  calls++;
  return new Response("upstream", {status: 502});
 }, async () => { throw new Error("delay must not run for a mutation"); });
 await assert.rejects(api.cancelRun(1), /HTTP_502/);
 assert.equal(calls, 1);
});

test("HTTP cancellation failures preserve their typed status", async () => {
 const api = new GitHubApi("test-token", async () => new Response("conflict", {status: 409}));
 await assert.rejects(api.cancelRun(1), error => error.message === "HTTP_409" && error.httpStatus === 409);
});

test("a POST retries a 5xx only when it opts in as idempotent", async () => {
 // The queue snapshot query opts in; a new mutation would not retry by default.
 const post = options => new GitHubApi("test-token", async () => {
  post.calls++;
  return post.calls === 1 ? new Response("upstream", {status: 502})
   : Response.json({data: {repository: {}}});
 }, async () => {});

 post.calls = 0;
 const opted = post({idempotent: true});
 const result = await opted.request("/graphql", {method: "POST", data: {query: "x"}, idempotent: true});
 assert.equal(result.data.data.repository !== undefined, true);
 assert.equal(post.calls, 2);

 // Omitted and explicit false both refuse to replay a mutation.
 for (const idempotent of [undefined, false]) {
  post.calls = 0;
  const mutation = post({});
  await assert.rejects(
   mutation.request("/graphql", {method: "POST", data: {query: "x"}, idempotent}),
   /HTTP_502/);
  assert.equal(post.calls, 1);
 }
});

test("the post-cancellation reconcile read outlasts an exhausted budget", async () => {
 // Retries may spend the last slot before the cancel POST; the reconcile read
 // must still reach GitHub or the cancellation outcome goes unobserved.
 let calls = 0;
 const api = new GitHubApi("test-token", async () => {
  calls++;
  return Response.json(run());
 }, async () => {});
 for (let i = 0; i < POLICY.maxRequests; i++) await api.getRun(1);
 await assert.rejects(api.getRun(1), /REQUEST_BUDGET_EXHAUSTED/);
 const reconciled = await api.getRun(1, {essential: true});
 assert.equal(reconciled.id, 1);
 assert.equal(calls, POLICY.maxRequests + 1);
 // The reserve is bounded by the cancellation cap, retries included:
 // the rejected non-essential read already spent one slot of it.
 await assert.rejects(api.getRun(1, {essential: true}), /REQUEST_BUDGET_EXHAUSTED/);
 assert.equal(calls, POLICY.maxRequests + 1);
});

test("reap marks its post-cancellation reconcile read essential", async () => {
 const f = fixture();
 const reads = [];
 const original = f.api.getRun;
 f.api.getRun = async (id, options) => {
  reads.push(options);
  return original(id, options);
 };
 const result = await call(f, {dryRun: false});
 assert.equal(result.actions[0].outcome, "cancelled");
 assert.deepEqual(reads.at(-1), {essential: true});
 assert.ok(reads.slice(0, -1).every(options => options === undefined));
});

test("an inconsistent run page is reread within a bounded window before failing closed", async () => {
 for (const inconsistentReads of [1, 2]) {
  // Listing inconsistent past one reread, consistent within the window: the
  // pass proceeds and the report counts the rereads it needed.
  const f = fixture();
  let reads = 0;
  const listed = f.api.listRuns;
  f.api.listRuns = async status => {
   const page = await listed(status);
   return ++reads <= inconsistentReads ? {...page, hasNextPage: true} : page;
  };
  const delays = [];
  const result = await call(f, {dryRun: false, delay: async ms => { delays.push(ms); }});
  assert.equal(result.actions[0].outcome, "cancelled");
  assert.equal(reads, ACTIVE_RUN_STATUSES.length + inconsistentReads); // reread the queued page, then read each remaining active status once
  assert.equal(result.runPageRereads, inconsistentReads);
  assert.deepEqual(delays, Array(inconsistentReads).fill(POLICY.pageRereadDelayMs));
  assert.deepEqual(f.state.cancels, [1]);
 }

 // Persistent inconsistency still fails closed after the bounded window.
 const g = fixture();
 let failures = 0;
 const original = g.api.listRuns;
 g.api.listRuns = async status => {
  const page = await original(status);
  failures++;
  return {...page, hasNextPage: true};
 };
 await assert.rejects(call(g, {dryRun: false, delay: async () => {}}), error => {
  assert.equal(error.code, "INCOMPLETE_RUN_PAGE");
  assert.equal(error.report.runPageRereads, POLICY.maxRunPageReads - 1);
  return true;
 });
 assert.equal(failures, POLICY.maxRunPageReads);
 assert.deepEqual(g.state.cancels, []);
});

test("a rejected run page reports which invariant failed", async () => {
 for (const spoil of [page => ({...page, hasNextPage: true}),
  page => ({...page, total_count: page.total_count + 1}),
  page => ({...page, total_count: POLICY.maxPage + 1})]) {
  const f = fixture();
  const listed = f.api.listRuns;
  f.api.listRuns = async status => spoil(await listed(status));
  const page = spoil({workflow_runs: f.state.runs, total_count: f.state.runs.length,
    hasNextPage: false});
  await assert.rejects(call(f, {dryRun: false, delay: async () => {}}),
   error => {
    assert.equal(error.code, "INCOMPLETE_RUN_PAGE");
    assert.deepEqual(error.report.detail, {total_count: page.total_count,
     rows: page.workflow_runs.length, hasNextPage: page.hasNextPage === true});
    return true;
   });
  assert.deepEqual(f.state.cancels, []);
 }
});

test("normally completed cancellation races still consume the two-request cap", async () => {
 const f = fixture([run(1), run(2), run(3)]);
 f.api.cancelRun = async id => {
  f.state.cancels.push(id);Object.assign(f.state.runs.find(r => r.id === id), {status: "completed", conclusion: "success"});
  throw new Error("Completed during cancellation");
 };
 const result = await call(f, {dryRun: false});
 assert.equal(result.complete, true);assert.equal(result.mutationConfirmed, 0);
 assert.deepEqual(f.state.cancels, [1, 2]);
 assert.equal(result.actions[2].reason, "per-run-cancellation-limit");
});
