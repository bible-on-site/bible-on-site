import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACTIVE_RUN_STATUSES, ACQUISITION_ANNOTATION, POLICY, GitHubApi, durableJournal, queueRef, reap, recoverAcquisitionCancellations, watchQueuedXcodeAcquisition } from "./reap-obsolete-merge-groups.mjs";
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

function recoveryRun({event="merge_group",number=10,head=sha("a"),attempt=1,conclusion="failure"}={}) {
 const headBranch=event==="merge_group"?`gh-readonly-queue/master/pr-${number}-${sha("b")}`:"feature/recovery";
 return {id:900,workflow_id:POLICY.workflowId,event,repository:repo(),head_repository:repo(),head_sha:head,
  head_branch:headBranch,head_commit:{id:head},status:"completed",conclusion,run_attempt:attempt,
  created_at:"2026-12-22T14:24:24Z"};
}
function recoveryJob(id,name="Job",overrides={}) {
 return {id,name,status:"completed",conclusion:"success",labels:["ubuntu-latest"],runner_id:1000+id,
  runner_name:"GitHub Actions "+id,steps:[{name:"step",conclusion:"success"}],run_attempt:1,
  created_at:"2026-12-22T14:24:24Z",started_at:"2026-12-22T14:24:24Z",completed_at:"2026-12-22T14:24:34Z",
  check_run_url:`https://api.github.com/repos/${POLICY.repository}/check-runs/${id}`,...overrides};
}
function acquisitionJob(id,attempt=1,name="App iOS Swift scaffold CI",overrides={}) {
 return recoveryJob(id,name,{conclusion:"cancelled",labels:["xcode-27"],runner_id:0,runner_name:"",steps:[],run_attempt:attempt,
  created_at:"2026-12-22T14:25:38Z",started_at:"2026-12-22T14:25:38Z",completed_at:"2026-12-22T14:40:40Z",...overrides});
}
function reusableShardAcquisitionJob(id,shard,attempt=1,overrides={}) {
 return acquisitionJob(id,attempt,
  `App Mobile E2E / Appium iOS shard ${shard} / iOS prebuilt-run shard ${shard}`,
  {labels:[],created_at:"2026-12-25T05:46:08Z",started_at:"2026-12-25T05:46:08Z",
   completed_at:"2026-12-25T06:02:29Z",...overrides});
}
function instantCascadeJob(id,name,overrides={}) {
 return recoveryJob(id,name,{conclusion:"cancelled",runner_id:null,runner_name:null,steps:[],
  created_at:"2026-12-25T06:02:29Z",started_at:"2026-12-25T06:02:29Z",completed_at:"2026-12-25T06:02:29Z",...overrides});
}
function crossModuleJob(id,attempt=1) {
 return recoveryJob(id,"Cross Module CI",{conclusion:"failure",run_attempt:attempt,
  steps:[{name:"Check Prerequisites",conclusion:"failure"}]});
}
function recoveryFixture({event="merge_group",number=10,head=sha("a"),attempt=1,conclusion="failure",jobs,pullHead=sha("d"),queueNodes}={}) {
 const trigger=recoveryRun({event,number,head,attempt,conclusion});
 const leaf=acquisitionJob(902,attempt);
 const state={run:trigger,jobs:jobs??[recoveryJob(901,"Setup", {run_attempt:attempt}),leaf,crossModuleJob(903,attempt)],
  annotations:new Map([[leaf.id,[{annotation_level:"failure",message:ACQUISITION_ANNOTATION}]]]),
  reruns:[],journal:[],refs:new Map(),master:sha("1"),
  queueNodes:queueNodes??(event==="merge_group"?[node(head,sha("c"),number)]:[]),
  pull:event==="merge_group"?{number,state:"OPEN",mergedAt:null,headSha:pullHead}:{number:42,state:"OPEN",mergedAt:null,headSha:head},
  commitPulls:[{number:42,state:"OPEN",mergedAt:null,headSha:head}]};
 const api={
  async getRepository(){return repo();},
  async getWorkflow(){return {id:POLICY.workflowId,path:POLICY.workflowPath};},
  async getRun(id){assert.equal(id,state.run.id);return structuredClone(state.run);},
  async listJobs(id,page=1){assert.equal(id,state.run.id);const start=(page-1)*POLICY.maxPage;const values=state.jobs.slice(start,start+POLICY.maxPage);
   return {jobs:structuredClone(values),total_count:state.jobs.length,hasNextPage:start+POLICY.maxPage<state.jobs.length};},
  async getCheckRunAnnotations(id){return structuredClone(state.annotations.get(id)??[]);},
  async getPullRequest(requested){return structuredClone({...state.pull,number:requested});},
  async getRef(branch){return branch==="master"?{status:200,ref:"refs/heads/master",sha:state.master}:state.refs.get(branch)??{status:404};},
  async getQueue(){return {repository:{databaseId:POLICY.repositoryId,nameWithOwner:POLICY.repository,defaultBranchRef:{target:{oid:state.master}},mergeQueue:{entries:{nodes:structuredClone(state.queueNodes),totalCount:state.queueNodes.length,pageInfo:{hasNextPage:false}}}}};},
  async listPullRequestsForCommit(requested){assert.equal(requested,head);return structuredClone(state.commitPulls);},
  async rerunWorkflow(id){assert.equal(id,state.run.id);state.reruns.push(id);state.run.status="queued";state.run.conclusion=null;state.run.run_attempt++;return 201;},
 };
 const payload={repository:repo(),workflow_run:structuredClone(trigger)};
 const journal=async value=>{state.journal.push(structuredClone(value));};
 return {state,api,payload,journal};
}
const recoverCall=(f,options={})=>recoverAcquisitionCancellations({payload:f.payload,api:f.api,journal:f.journal,...options});

const addedToQueue = (createdAt = "2026-12-22T14:18:28Z") =>
 ({__typename: "AddedToMergeQueueEvent", createdAt});
const removedFromQueue = (reason = "failed_checks", createdAt = "2026-12-22T14:41:12Z") =>
 ({__typename: "RemovedFromMergeQueueEvent", reason, createdAt});
function dequeuedFixture(options = {}) {
 const f = recoveryFixture({...options, queueNodes: []});
 const {state, api} = f;
 const {number, headSha} = state.pull;
 state.timeline = {id: "PR_node", number, state: "OPEN", isDraft: false, headRefOid: headSha,
  timelineItems: {pageInfo: {hasPreviousPage: false}, nodes: [addedToQueue(), removedFromQueue()]}};
 state.history = [structuredClone(state.run)];
 state.enqueues = [];
 const queue = api.getQueue;
 api.getQueue = async options => {
  assert.equal(options?.essential, state.enqueues.length ? true : undefined);
  return queue();
 };
 api.getPullRequestTimeline = async requested => {
  assert.equal(requested, number);
  return structuredClone(state.timeline);
 };
 api.listMergeGroupRunsSince = async since => {
  assert.equal(since, state.timeline.timelineItems.nodes.at(-2).createdAt);
  return structuredClone(state.history);
 };
 api.enqueuePullRequest = async (...args) => {
  assert.equal(state.journal.at(-1)?.kind, "reenqueue-intent");
  state.enqueues.push(args);
  state.queueNodes = [{...ungrouped(number), pullRequest: {number, headRefOid: headSha}}];
 };
 return f;
}

function watchRun({event="push",number=10,head=sha("a"),attempt=1,status="queued"}={}) {
 const headBranch=event==="merge_group"?`gh-readonly-queue/master/pr-${number}-${sha("b")}`
  :event==="pull_request"?"feature/watch":"master";
 return {id:800,workflow_id:POLICY.workflowId,event,repository:repo(),head_repository:repo(),
  head_sha:head,head_branch:headBranch,head_commit:{id:head},status,conclusion:null,
  run_attempt:attempt,created_at:"2026-12-28T07:30:00Z"};
}
function watchJob(id,run,overrides={}) {
 return {id,run_id:run.id,run_attempt:run.run_attempt,
  name:"App Mobile E2E / Appium iOS shard 1 / iOS prebuilt-run shard 1",
  status:"queued",conclusion:null,labels:["xcode-27"],runner_id:0,runner_name:"",steps:[],
  created_at:"2026-12-28T08:00:00Z",started_at:"2026-12-28T08:00:00Z",completed_at:null,
  check_run_url:`https://api.github.com/repos/${POLICY.repository}/check-runs/${id}`,
  head_sha:run.head_sha,head_branch:run.head_branch,...overrides};
}
function watchFixture({event="push",number=10,head=sha("a"),memberStatus="in_progress",jobOverrides={},runOverrides={},acquiredAt="2026-12-28T08:00:00Z"}={}) {
 const trigger=watchRun({event,number,head,...runOverrides});
 const leaf=watchJob(701,trigger,jobOverrides);
 const member={run_id:trigger.id,run_name:"Continuous Integration",job_id:leaf.id,
  job_name:leaf.name,status:memberStatus};
 const pullHead=event==="merge_group"?sha("d"):head;
 const state={run:trigger,job:leaf,master:event==="merge_group"?sha("1"):head,journal:[],jobReads:0,cancels:[],reruns:[],
  queueNodes:event==="merge_group"?[node(head,sha("c"),number)]:[],
  pull:{number:event==="merge_group"?number:42,state:"OPEN",mergedAt:null,headSha:pullHead},
  commitPulls:[{number:42,state:"OPEN",mergedAt:null,headSha:head}],
  timeline:{id:"PR_node",number,state:"OPEN",isDraft:false,headRefOid:pullHead,
   timelineItems:{pageInfo:{hasPreviousPage:false},nodes:[
    addedToQueue("2026-12-28T07:00:00Z"),removedFromQueue("failed_checks","2026-12-28T07:45:00Z")]}},
  history:[structuredClone(trigger)],
  inventoryJobs:[leaf,recoveryJob(702,"Website CI")],
  group:{group_name:POLICY.xcodeFleetConcurrencyGroup,total_count:1,group_members:[member]},
  groups:{total_count:1,concurrency_groups:[{group_name:POLICY.xcodeFleetConcurrencyGroup,
   group_url:"https://api.github.com/repos/"+POLICY.repository+"/actions/concurrency_groups/xcode27-fleet",
   last_acquired_at:acquiredAt}]}};
 const api={
  async getRepository(){return repo();},
  async getWorkflow(){return {id:POLICY.workflowId,path:POLICY.workflowPath};},
  async getConcurrencyGroup(name){assert.equal(name,POLICY.xcodeFleetConcurrencyGroup);return structuredClone(state.group);},
  async listConcurrencyGroups(){return {...structuredClone(state.groups),hasNextPage:false};},
  async getJob(id){state.jobReads++;assert.equal(id,leaf.id);return structuredClone(state.job);},
  async getRun(id){assert.equal(id,trigger.id);return structuredClone(state.run);},
  async listJobs(runId,page){assert.equal(runId,trigger.id);assert.equal(page,1);
   return {jobs:structuredClone(state.inventoryJobs),total_count:state.inventoryJobs.length,hasNextPage:false};},
  async getRef(branch){return branch==="master"?{status:200,ref:"refs/heads/master",sha:state.master}:{status:404};},
  async getPullRequest(requested){return structuredClone({...state.pull,number:requested});},
  async getQueue(){return {repository:{databaseId:POLICY.repositoryId,nameWithOwner:POLICY.repository,defaultBranchRef:{target:{oid:state.master}},mergeQueue:{entries:{nodes:structuredClone(state.queueNodes),totalCount:state.queueNodes.length,pageInfo:{hasNextPage:false}}}}};},
  async listPullRequestsForCommit(requested){assert.equal(requested,head);return structuredClone(state.commitPulls);},
  async getPullRequestTimeline(requested){assert.equal(requested,number);return structuredClone(state.timeline);},
  async listMergeGroupRunsSince(){return structuredClone(state.history);},
  async cancelRun(id){state.cancels.push(id);throw new Error("watchdog must not cancel");},
  async rerunWorkflow(id){state.reruns.push(id);throw new Error("watchdog must not rerun");},
 };
 const payload={repository:repo()};
 const journal=async value=>{state.journal.push(structuredClone(value));};
 return {state,api,payload,journal};
}
const watchNow=()=>Date.parse("2026-12-28T14:30:00Z");
const watchCall=(f,options={})=>watchQueuedXcodeAcquisition({payload:f.payload,api:f.api,journal:f.journal,now:watchNow,...options});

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
})
test("schedule and dispatch sweeps reconcile the same global inventory",async()=>{
 for(const eventName of ["schedule","workflow_dispatch"]){
  const f=fixture();
  const result=await reap({eventName,payload:{repository:repo()},api:f.api,dryRun:false,journal:f.journal});
  assert.equal(result.mutationConfirmed,1);
  assert.deepEqual(f.state.cancels,[1]);
 }
});
;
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
 const observation={kind:"queued-acquisition-observed",runId:800,head:sha("a"),attempt:1,jobId:701,
  name:"App Mobile E2E / Appium iOS shard 1 / iOS prebuilt-run shard 1",
  waitMs:POLICY.minQueuedAcquisitionEvidenceMs,acquisitionStartedAt:"2026-12-28T08:00:00Z",
  jobStartedAt:"2026-12-28T08:00:00Z",event:"push",proof:"current-master-head",
  activeJobCount:1,successfulJobCount:1};
 await write(observation);
 assert.deepEqual((await readFile(path,"utf8")).trim().split("\n").map(line=>JSON.parse(line).kind),
  ["cancel-intent","queued-acquisition-observed"]);
 await assert.rejects(write({...observation,waitMs:POLICY.minQueuedAcquisitionEvidenceMs-1}),/JOURNAL_SCHEMA/);
 await assert.rejects(write({...observation,proof:"dequeued-merge-group"}),/JOURNAL_SCHEMA/);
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
 const text=await readFile(new URL("../../../.github/workflows/reap-obsolete-merge-groups.yml",import.meta.url),"utf8");assert.match(text,/inspect:[\s\S]*permissions:[\s\S]*contents: read\s+actions: write/);assert.doesNotMatch(text,/BOT_PAT|force-cancel|workflow_run\.head_sha/);assert.match(text,/ref: \$\{\{ github.sha \}\}/);assert.match(text,/--apply/);assert.match(text,/cancel-in-progress: false/);
});

test("workflow_run passes stay bounded to CI completions",async()=>{
 // Completions are the first point at which GitHub accepts a rerun, and the
 // only point recovery can act on. Starts are excluded: every reconciliation
 // they triggered is global-state work that the bounded sweep covers with
 // fresher state, and at fleet saturation they spawned hundreds of redundant
 // passes per hour that queued twenty deep and executed staler than the
 // sweep they were meant to beat. Requested remains a duplicate start.
 const text=await readFile(new URL("../../../.github/workflows/reap-obsolete-merge-groups.yml",import.meta.url),"utf8");
 assert.match(text,/workflow_run:\s*([\s\S]*?)workflows: \[Continuous Integration\]/);
 assert.match(text,/workflow_run:[\s\S]*?types: \[completed\]/);
 assert.doesNotMatch(text,/types: \[in_progress/);
 assert.doesNotMatch(text,/github\.event\.action == 'in_progress'/);
 assert.match(text,/inspect:[\s\S]*?REAPER_OPERATION: reap/);
 assert.match(text,/inspect:[\s\S]*?contains\(fromJSON\('\["schedule", "workflow_dispatch"\]'\), github\.event_name\)/);
 assert.match(text,/merged:[\s\S]*?contains\(fromJSON\('\["schedule", "workflow_dispatch"\]'\), github\.event_name\)/);
 assert.match(text,/recover:[\s\S]*?github\.event\.action == 'completed'/);
 assert.match(text,/recover:[\s\S]*?\["merge_group", "pull_request", "push", "workflow_dispatch"\]/);
 assert.match(text,/recover:[\s\S]*?permissions:\s+contents: write\s+actions: write\s+pull-requests: write/);
 assert.match(text,/recover:[\s\S]*?group: xcode-acquisition-recovery-\$\{\{ github\.event\.workflow_run\.id \}\}/);
 assert.doesNotMatch(text,/xcode-acquisition-recovery-control/);
 assert.doesNotMatch(text,/workflow_run:[\s\S]*?requested/);
});;

test("queued acquisition watchdog uses bounded schedule/manual triggers and read-only permissions", async () => {
 // workflow_run starts/completions cannot exist for an acquisition that never
 // reaches completion; the bounded sweep is therefore required rather than redundant.
 const text = await readFile(new URL("../../../.github/workflows/reap-obsolete-merge-groups.yml", import.meta.url), "utf8");
 assert.match(text, /schedule:\s*\n\s*- cron: "\*\/10 \* \* \* \*"/);
 assert.match(text, /^  workflow_dispatch:$/m);
 assert.match(text, /watch:[\s\S]*?contains\(fromJSON\('\["schedule", "workflow_dispatch"\]'\), github\.event_name\)/);
 assert.match(text, /watch:[\s\S]*?permissions:\s+contents: read\s+actions: read/);
 assert.match(text, /watch:[\s\S]*?group: xcode-queued-acquisition-watchdog/);
 assert.match(text, /watch:[\s\S]*?Detect runnerless xcode acquisition without mutating validation/);
 const section = text.match(/^  watch:\n[\s\S]*?(?=^  merged:)/m)?.[0];
 assert.ok(section, "watch job section exists");
 assert.match(section, /github\.ref == 'refs\/heads\/master'/);
 assert.doesNotMatch(section, /actions: write/);
});

test("queued acquisition watchdog leaves a scheduler-pending job untouched", async () => {
 const f = watchFixture({memberStatus: "pending", jobOverrides: {
  status: "pending", runner_id: null, runner_name: null,
 }});
 const result = await watchCall(f);
 assert.equal(result.complete, true);
 assert.equal(result.ignored, "no-fleet-holder");
 assert.deepEqual(result.actions, [{runId: 800, jobId: 701,
  name: f.state.job.name, outcome: "skipped", reason: "concurrency-pending"}]);
 assert.equal(f.state.jobReads, 0);
 assert.deepEqual(f.state.journal, []);
 assert.deepEqual(f.state.cancels, []);
 assert.deepEqual(f.state.reruns, []);
});

test("queued acquisition watchdog leaves a short runnerless queued job untouched", async () => {
 const f = watchFixture({acquiredAt: "2026-12-28T14:19:00Z"});
 const result = await watchCall(f);
 const action = result.actions[0];
 assert.equal(action.outcome, "skipped");
 assert.equal(action.reason, "below-evidence-threshold");
 assert.equal(action.evaluation.waitMs, 11 * 60 * 1000);
 assert.equal(f.state.jobReads, 1);
 assert.deepEqual(f.state.journal, []);
 assert.deepEqual(f.state.cancels, []);
 assert.deepEqual(f.state.reruns, []);
});

test("queued acquisition watchdog detects long zero-step runnerless xcode acquisition", async () => {
 for (const runnerless of [
  {runner_id: 0, runner_name: ""},
  {runner_id: null, runner_name: null, labels: []},
 ]) {
  const f = watchFixture({jobOverrides: runnerless});
  const result = await watchCall(f);
  const action = result.actions[0];
  assert.equal(result.complete, true);
  assert.equal(result.detected, 1);
  assert.equal(action.outcome, "detected");
  assert.equal(action.waitMs, 6.5 * 60 * 60 * 1000);
  assert.deepEqual(action.jobInventory, {totalCount: 2, latestAttemptCount: 2,
   activeCount: 1, successfulCount: 1});
  assert.deepEqual(action.proof, {safe: true, kind: "current-master-head"});
  assert.equal(f.state.jobReads, 2);
  assert.deepEqual(f.state.journal, [{kind: "queued-acquisition-observed", runId: 800,
   head: sha("a"), attempt: 1, jobId: 701, name: f.state.job.name,
   waitMs: 6.5 * 60 * 60 * 1000, acquisitionStartedAt: "2026-12-28T08:00:00Z",
   jobStartedAt: "2026-12-28T08:00:00Z", event: "push", proof: "current-master-head",
   activeJobCount: 1, successfulJobCount: 1}]);
  assert.deepEqual(f.state.cancels, []);
  assert.deepEqual(f.state.reruns, []);
 }
});

test("queued acquisition watchdog leaves non-xcode, stepped, and active-runner jobs untouched", async () => {
 for (const [reason, jobOverrides] of [
  ["not-xcode-workload", {labels: ["ubuntu-latest"]}],
  ["runner-or-steps-present", {steps: [{name: "Checkout", conclusion: "success"}]}],
  ["runner-or-steps-present", {runner_id: 100045, runner_name: "GitHub Actions 100045"}],
  ["job-not-queued", {status: "in_progress", runner_id: 100045, runner_name: "GitHub Actions 100045",
   steps: [{name: "Checkout", conclusion: "success"}]}],
 ]) {
  const f = watchFixture({jobOverrides});
  const result = await watchCall(f);
  assert.equal(result.actions[0].outcome, "skipped");
  assert.equal(result.actions[0].reason, reason);
  assert.deepEqual(f.state.journal, []);
  assert.deepEqual(f.state.cancels, []);
  assert.deepEqual(f.state.reruns, []);
 }
});

test("queued watchdog never mutates and existing rerun and cancellation caps fail closed", async () => {
 const detected = watchFixture();
 const result = await watchCall(detected);
 assert.equal(result.actions[0].outcome, "detected");
 assert.equal(result.mutation, "disabled-no-safe-job-scoped-recovery");
 assert.deepEqual(detected.state.cancels, []);
 assert.deepEqual(detected.state.reruns, []);

 const rerunCapped = recoveryFixture({attempt: POLICY.maxAutomaticRunAttempt});
 assert.equal((await recoverCall(rerunCapped, {dryRun: false})).actions[0].reason, "attempt-cap");
 assert.deepEqual(rerunCapped.state.reruns, []);

 const cancelCapped = fixture([run(1, 10, sha("a")), run(2, 11, sha("c")), run(3, 12, sha("d"))]);
 await call(cancelCapped, {dryRun: false});
 assert.equal(cancelCapped.state.cancels.length, POLICY.maxCancellations);
});

test("queued acquisition watchdog requires an immutable current head", async () => {
 const push = watchFixture();
 push.state.master = sha("e");
 assert.equal((await watchCall(push)).actions[0].reason, "master-head-changed");
 assert.deepEqual(push.state.journal, []);

 const pull = watchFixture({event: "pull_request"});
 pull.state.pull.headSha = sha("e");
 assert.equal((await watchCall(pull)).actions[0].reason, "pr-head-changed");
 assert.deepEqual(pull.state.journal, []);

 const merge = watchFixture({event: "merge_group"});
 merge.state.pull.headSha = sha("e");
 assert.equal((await watchCall(merge)).actions[0].reason, "pr-head-changed");
 assert.deepEqual(merge.state.journal, []);
});

test("queued acquisition watchdog does not treat an ejected active merge group as current", async () => {
 const f = watchFixture({event: "merge_group"});
 f.state.queueNodes = [];
 const result = await watchCall(f);
 assert.equal(result.actions[0].outcome, "skipped");
 assert.equal(result.actions[0].reason, "superseded-or-dequeued");
 assert.deepEqual(f.state.journal, []);
 assert.deepEqual(f.state.cancels, []);
 assert.deepEqual(f.state.reruns, []);
});

test("queued acquisition watchdog freshness fence drops work that acquired a runner", async () => {
 const f = watchFixture();
 const first = f.api.getJob;
 let reads = 0;
 f.api.getJob = async id => {
  reads++;
  const job = await first(id);
  if (reads === 2) Object.assign(job, {status: "in_progress", runner_id: 100045,
   runner_name: "GitHub Actions 100045", steps: [{name: "Checkout", conclusion: "in_progress"}]});
  return job;
 };
 const result = await watchCall(f);
 assert.equal(result.actions[0].outcome, "skipped");
 assert.equal(result.actions[0].reason, "job-not-queued");
 assert.equal(reads, 2);
 assert.deepEqual(f.state.journal, []);
});

test("queued acquisition watchdog reproves the holder in a complete job inventory", async () => {
 const missing = watchFixture();
 missing.state.inventoryJobs = missing.state.inventoryJobs.filter(job => job.id !== 701);
 await assert.rejects(watchCall(missing), /WATCH_JOB_MISSING_FROM_INVENTORY/);
 assert.deepEqual(missing.state.journal, []);

 const changed = watchFixture();
 changed.state.inventoryJobs[0] = {...changed.state.inventoryJobs[0],
  status: "in_progress", runner_id: 100045, runner_name: "GitHub Actions 100045",
  steps: [{name: "Checkout", conclusion: "in_progress"}]};
 const changedResult = await watchCall(changed);
 assert.equal(changedResult.actions[0].outcome, "skipped");
 assert.equal(changedResult.actions[0].reason, "job-not-queued");
 assert.deepEqual(changed.state.journal, []);

 const truncated = watchFixture();
 const listJobs = truncated.api.listJobs;
 truncated.api.listJobs = async (...args) => ({...await listJobs(...args), hasNextPage: true});
 await assert.rejects(watchCall(truncated), /INCOMPLETE_JOB_PAGE/);
 assert.deepEqual(truncated.state.journal, []);
});

test("queued acquisition watchdog requires its durable journal and fleet holder cap", async () => {
 const missing = watchFixture();
 await assert.rejects(watchCall(missing, {journal: null}), /DURABLE_JOURNAL_REQUIRED/);
 assert.deepEqual(missing.state.cancels, []);
 assert.deepEqual(missing.state.reruns, []);

 const capped = watchFixture();
 const second = {...capped.state.group.group_members[0], job_id: 702};
 capped.state.group.group_members.push(second);
 capped.state.group.total_count = 2;
 await assert.rejects(watchCall(capped), /FLEET_HOLDER_LIMIT/);
 assert.equal(capped.state.jobReads, 0);
 assert.deepEqual(capped.state.journal, []);
});

test("queued acquisition watchdog fails closed on incomplete concurrency inventories", async () => {
 for (const spoil of [
  state => { state.groups.total_count = 2; },
  state => { state.groups.concurrency_groups[0].last_acquired_at = "not-a-date"; },
  state => { state.group.total_count = 2; },
  state => { state.group.group_members[0].status = "queued"; },
 ]) {
  const f = watchFixture();
  spoil(f.state);
  await assert.rejects(watchCall(f), /INCOMPLETE_CONCURRENCY_GROUP_PAGE|CONCURRENCY_GROUP_INVENTORY/);
  assert.equal(f.state.jobReads, 0);
  assert.deepEqual(f.state.journal, []);
  assert.deepEqual(f.state.cancels, []);
  assert.deepEqual(f.state.reruns, []);
 }
});

test("queued acquisition watchdog proves open pull-request and current merge-group heads", async () => {
 for (const [event, proof] of [
  ["pull_request", "open-pull-request"],
  ["merge_group", "current-merge-group"],
 ]) {
  const f = watchFixture({event});
  const result = await watchCall(f);
  assert.equal(result.actions[0].outcome, "detected");
  assert.equal(result.actions[0].proof.kind, proof);
  assert.equal(f.state.journal[0].proof, proof);
 }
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

test("acquisition-only merge-group failure reruns the whole workflow once with durable evidence", async () => {
 const f = recoveryFixture();
 const result = await recoverCall(f, {dryRun: false});
 assert.equal(result.complete, true);
 assert.equal(result.actions[0].outcome, "rerun-started");
 assert.equal(result.mutationConfirmed, 1);
 assert.deepEqual(f.state.reruns, [900]);
 assert.deepEqual(f.state.journal.map(entry => entry.kind), ["recovery-intent", "recovery-observed"]);
 assert.deepEqual(f.state.journal[0].jobIds, [902]);
 assert.deepEqual(f.state.journal[0].evidence, [
  {jobId: 902, name: "App iOS Swift scaffold CI", proof: "annotation",
   annotation: ACQUISITION_ANNOTATION, waitMs: 902_000},
 ]);
 assert.equal(f.state.journal[0].attempt, 1);
 assert.equal(f.state.journal[1].observedAttempt, 2);
});

test("acquisition recovery dry run performs every proof but no mutation", async () => {
 const f = recoveryFixture();
 const result = await recoverCall(f);
 assert.equal(result.actions[0].outcome, "would-rerun-workflow");
 assert.deepEqual(f.state.reruns, []);
 assert.deepEqual(f.state.journal, []);
});

test("dispatch and push acquisition cancellations recover while their ref head is current", async () => {
 for (const event of ["workflow_dispatch", "push"]) {
  const f = recoveryFixture({event});
  f.state.refs.set("feature/recovery", {status: 200, ref: "refs/heads/feature/recovery", sha: sha("a")});
  const result = await recoverCall(f, {dryRun: false});
  assert.equal(result.complete, true);
  assert.equal(result.actions[0].outcome, "rerun-started");
  assert.equal(result.mutationConfirmed, 1);
  assert.deepEqual(f.state.reruns, [900]);
  assert.equal(f.state.journal[0].proof, "current-ref-head");
 }
});

test("a moved or deleted ref blocks dispatch recovery", async () => {
 const moved = recoveryFixture({event: "workflow_dispatch"});
 moved.state.refs.set("feature/recovery", {status: 200, ref: "refs/heads/feature/recovery", sha: sha("f")});
 const movedResult = await recoverCall(moved, {dryRun: false});
 assert.equal(movedResult.actions[0].outcome, "skipped");
 assert.equal(movedResult.actions[0].reason, "ref-head-changed");
 assert.deepEqual(moved.state.reruns, []);
 assert.deepEqual(moved.state.journal, []);
 const deleted = recoveryFixture({event: "workflow_dispatch"});
 const deletedResult = await recoverCall(deleted, {dryRun: false});
 assert.equal(deletedResult.actions[0].outcome, "skipped");
 assert.equal(deletedResult.actions[0].reason, "ref-deleted");
 assert.deepEqual(deleted.state.reruns, []);
 assert.deepEqual(deleted.state.journal, []);
});

test("multiple independent acquisition leaves share one bounded full-run rerun mutation", async () => {
 const first = acquisitionJob(902, 1, "App Mobile E2E / Build shared iOS app / iOS build");
 const second = acquisitionJob(905, 1, "Validate iOS Distribution / Package iOS (IPA)");
 const f = recoveryFixture({jobs: [first, second, crossModuleJob(903)]});
 f.state.annotations.set(905, [{annotation_level: "failure", message: ACQUISITION_ANNOTATION}]);
 const result = await recoverCall(f, {dryRun: false});
 assert.equal(result.actions[0].outcome, "rerun-started");
 assert.deepEqual(f.state.reruns, [900]);
 assert.deepEqual(f.state.journal[0].jobIds, [902, 905]);

 const excessive = recoveryFixture({jobs: Array.from({length: POLICY.maxRecoveryLeaves + 1},
  (_, index) => acquisitionJob(2000 + index))});
 const skipped = await recoverCall(excessive, {dryRun: false});
 assert.equal(skipped.actions[0].reason, "leaf-limit");
 assert.deepEqual(excessive.state.reruns, []);
});

test("unannotated reusable xcode acquisition leaves and instantaneous cascades rerun from structural evidence", async () => {
 const shardTwo = reusableShardAcquisitionJob(902, 2);
 const shardOne = reusableShardAcquisitionJob(905, 1);
 const jobs = [
  recoveryJob(901, "Setup"),
  shardTwo,
  shardOne,
  instantCascadeJob(906, "App Mobile E2E / Merge complete iOS suite"),
  instantCascadeJob(907, "Cross Module CI"),
  instantCascadeJob(908, "Bump Versions", {
   created_at: "2026-12-25T06:02:30Z",
   started_at: "2026-12-25T06:02:30Z",
  }),
  instantCascadeJob(909, "Release Data", {
   created_at: "2026-12-25T06:02:30Z",
   started_at: "2026-12-25T06:02:30Z",
  }),
 ];
 const f = recoveryFixture({conclusion: "cancelled", jobs});
 f.state.annotations.clear();

 const result = await recoverCall(f, {dryRun: false});
 assert.equal(result.complete, true);
 assert.equal(result.actions[0].outcome, "rerun-started");
 assert.equal(result.mutationConfirmed, 1);
 assert.deepEqual(f.state.reruns, [900]);
 assert.deepEqual(f.state.journal[0].jobIds, [902, 905]);
 assert.deepEqual(f.state.journal[0].evidence, [
  {jobId: 902, name: shardTwo.name, proof: "structural-reusable-xcode",
   annotation: null, waitMs: 981_000},
  {jobId: 905, name: shardOne.name, proof: "structural-reusable-xcode",
   annotation: null, waitMs: 981_000},
 ]);
});

test("unannotated reusable structural evidence re-enqueues a checks-timed-out ejection", async () => {
 const f = dequeuedFixture({conclusion: "cancelled", jobs: [
  reusableShardAcquisitionJob(902, 2),
  reusableShardAcquisitionJob(905, 1),
  instantCascadeJob(906, "Cross Module CI"),
 ]});
 f.state.annotations.clear();
 f.state.timeline.timelineItems.nodes[1].reason = "checks_timed_out";

 const result = await recoverCall(f, {dryRun: false});
 assert.equal(result.actions[0].outcome, "reenqueued");
 assert.equal(result.mutationConfirmed, 1);
 assert.deepEqual(f.state.enqueues, [["PR_node", sha("d")]]);
 assert.deepEqual(f.state.reruns, []);
 assert.deepEqual(f.state.journal[0].jobIds, [902, 905]);
 assert.deepEqual(f.state.journal[0].evidence.map(entry => entry.proof),
  ["structural-reusable-xcode", "structural-reusable-xcode"]);
});

test("an unannotated one-shard build-and-run leg is structural acquisition evidence", async () => {
 const f = dequeuedFixture({conclusion: "cancelled", jobs: [
  acquisitionJob(905, 1, "App Mobile E2E / Appium iOS shard 1 / iOS build-and-run shard 1",
   {labels:[],created_at:"2026-12-25T05:46:08Z",started_at:"2026-12-25T05:46:08Z",completed_at:"2026-12-25T06:02:29Z"}),
  instantCascadeJob(906, "Cross Module CI"),
 ]});
 f.state.annotations.clear();
 f.state.timeline.timelineItems.nodes[1].reason = "checks_timed_out";

 const result = await recoverCall(f, {dryRun: false});
 assert.equal(result.actions[0].outcome, "reenqueued");
 assert.deepEqual(f.state.journal[0].evidence.map(entry => entry.proof), ["structural-reusable-xcode"]);
});

test("unannotated reusable inference requires xcode workload identity and acquisition-length waiting", async () => {
 for (const [reason, spoil] of [
  ["real-failure-present", leaf => {
   leaf.name = "App Mobile E2E / Appium Android shard 1 / Android build-and-run shard 1";
  }],
  ["real-failure-present", leaf => {
   leaf.name = "App Mobile E2E / Appium iOS shard 1 / iOS prebuilt-run shard 2";
  }],
  ["real-failure-present", leaf => { leaf.labels = ["ubuntu-latest"]; }],
  ["leaf-evidence-mismatch", leaf => { leaf.completed_at = "2026-12-25T05:55:00Z"; }],
  ["leaf-evidence-mismatch", leaf => { leaf.completed_at = "2026-12-25T06:05:00Z"; }],
  ["leaf-evidence-mismatch", leaf => { leaf.started_at = "not-a-date"; }],
 ]) {
  const leaf = reusableShardAcquisitionJob(902, 1);
  spoil(leaf);
  const f = recoveryFixture({conclusion: "cancelled", jobs: [leaf, instantCascadeJob(906, "Cross Module CI")]});
  f.state.annotations.clear();
  const result = await recoverCall(f, {dryRun: false});
  assert.equal(result.actions[0].outcome, "skipped");
  assert.equal(result.actions[0].reason, reason);
  assert.deepEqual(f.state.reruns, []);
 }
});

test("structural reusable inference includes only the bounded acquisition window", async () => {
 for (const [completedAt, expected] of [
  ["2026-12-25T06:01:08Z", "rerun-started"],
  ["2026-12-25T06:03:08Z", "rerun-started"],
  ["2026-12-25T06:01:07Z", "skipped"],
  ["2026-12-25T06:03:09Z", "skipped"],
 ]) {
  const leaf = reusableShardAcquisitionJob(902, 1, 1, {completed_at: completedAt});
  const f = recoveryFixture({conclusion: "cancelled", jobs: [leaf]});
  f.state.annotations.clear();
  const result = await recoverCall(f, {dryRun: false});
  assert.equal(result.actions[0].outcome, expected);
  assert.deepEqual(f.state.reruns, expected === "rerun-started" ? [900] : []);
  if (expected === "skipped") assert.equal(result.actions[0].reason, "leaf-evidence-mismatch");
 }
});

test("structural waiting starts when runner acquisition starts, not when a gated job materializes", async () => {
 const leaf = reusableShardAcquisitionJob(902, 1, 1, {
  created_at: "2026-12-25T04:00:37Z",
 });
 const f = recoveryFixture({conclusion: "cancelled", jobs: [leaf]});
 f.state.annotations.clear();
 const result = await recoverCall(f, {dryRun: false});
 assert.equal(result.actions[0].outcome, "rerun-started");
 assert.deepEqual(f.state.reruns, [900]);
 assert.equal(f.state.journal[0].evidence[0].waitMs, 981_000);
});

test("every trusted non-matrix reusable xcode workload identity can use structural evidence", async () => {
 for (const name of [
  "App Mobile E2E / Build shared iOS app / iOS build",
  "Package App / Package iOS (IPA)",
  "Validate iOS Distribution / Package iOS (IPA)",
 ]) {
  const leaf = acquisitionJob(902, 1, name, {labels: []});
  const f = recoveryFixture({conclusion: "cancelled", jobs: [leaf]});
  f.state.annotations.clear();
  const result = await recoverCall(f, {dryRun: false});
  assert.equal(result.actions[0].outcome, "rerun-started");
  assert.deepEqual(f.state.reruns, [900]);
  assert.equal(f.state.journal[0].evidence[0].proof, "structural-reusable-xcode");
 }
});

test("the exact acquisition annotation remains strong evidence outside the structural timing window", async () => {
 const leaf = reusableShardAcquisitionJob(902, 1, 1, {
  completed_at: "2026-12-25T05:48:08Z",
 });
 const f = recoveryFixture({conclusion: "cancelled", jobs: [leaf]});
 const result = await recoverCall(f, {dryRun: false});
 assert.equal(result.actions[0].outcome, "rerun-started");
 assert.deepEqual(f.state.reruns, [900]);
 assert.deepEqual(f.state.journal[0].evidence, [
  {jobId: 902, name: leaf.name, proof: "annotation",
   annotation: ACQUISITION_ANNOTATION, waitMs: 120_000},
 ]);
});

test("zero-step cascade cancellations require an instantaneous never-started shape and cannot qualify alone", async () => {
 const onlyCascades = recoveryFixture({conclusion: "cancelled", jobs: [instantCascadeJob(906, "Cross Module CI")]});
 onlyCascades.state.annotations.clear();
 assert.equal((await recoverCall(onlyCascades, {dryRun: false})).actions[0].reason, "no-acquisition-leaf");
 assert.deepEqual(onlyCascades.state.reruns, []);

 for (const spoil of [
  job => { job.completed_at = "2026-12-25T06:02:32Z"; },
  job => { job.started_at = "2026-12-25T06:02:28Z"; },
  job => { job.runner_id = 100042; job.runner_name = "GitHub Actions 100042"; },
 ]) {
  const cascade = instantCascadeJob(906, "Cross Module CI");
  spoil(cascade);
  const f = recoveryFixture({conclusion: "cancelled", jobs: [reusableShardAcquisitionJob(902, 1), cascade]});
  f.state.annotations.clear();
  const result = await recoverCall(f, {dryRun: false});
  assert.equal(result.actions[0].outcome, "skipped");
  assert.equal(result.actions[0].reason, "real-failure-present");
  assert.deepEqual(f.state.reruns, []);
 }
});

test("the acquisition leaf requires the exact zero-step hosted-runner signature", async () => {
 for (const spoil of [
  leaf => { leaf.runner_id = 100042; },
  leaf => { leaf.runner_name = "GitHub Actions 100042"; },
  leaf => { leaf.steps = [{name: "checkout", conclusion: "success"}]; },
  leaf => { leaf.labels = ["xcode-27", "macos"]; },
  leaf => { leaf.conclusion = "failure"; },
 ]) {
  const leaf = acquisitionJob(902);
  spoil(leaf);
  const f = recoveryFixture({jobs: [leaf, crossModuleJob(903)]});
  const result = await recoverCall(f, {dryRun: false});
  assert.equal(result.actions[0].reason, "real-failure-present");
  assert.deepEqual(f.state.reruns, []);
 }
 const missing = recoveryFixture();
 missing.state.annotations.set(902, []);
 const result = await recoverCall(missing, {dryRun: false});
 assert.equal(result.actions[0].reason, "leaf-evidence-mismatch");
 assert.deepEqual(missing.state.reruns, []);
});

test("a real build/test failure or unrecognized aggregate blocks recovery", async () => {
 for (const extra of [
  recoveryJob(904, "Website CI", {conclusion: "failure"}),
  recoveryJob(904, "Reusable aggregate", {conclusion: "failure"}),
 ]) {
  const f = recoveryFixture({jobs: [acquisitionJob(902), crossModuleJob(903), extra]});
  const result = await recoverCall(f, {dryRun: false});
  assert.equal(result.actions[0].reason, "real-failure-present");
  assert.deepEqual(f.state.reruns, []);
 }
 for (const spoil of [
  aggregate => { aggregate.steps = [{name: "Publish Cross Module Coverage To Codacy", conclusion: "failure"}]; },
  aggregate => { aggregate.steps = [{name: "Checkout", conclusion: "success"}]; },
 ]) {
  const aggregate = crossModuleJob(903);
  spoil(aggregate);
  const f = recoveryFixture({jobs: [acquisitionJob(902), aggregate]});
  const result = await recoverCall(f, {dryRun: false});
  assert.equal(result.actions[0].reason, "real-failure-present");
  assert.deepEqual(f.state.reruns, []);
 }
});

test("acquisition recovery stops at the immutable attempt cap", async () => {
 const f = recoveryFixture({attempt: POLICY.maxAutomaticRunAttempt});
 const result = await recoverCall(f, {dryRun: false});
 assert.equal(result.actions[0].outcome, "skipped");
 assert.equal(result.actions[0].reason, "attempt-cap");
 assert.deepEqual(f.state.reruns, []);
});

test("superseded merge groups and manual dequeues are never recovered", async () => {
 for (const setup of [
  f => {
   const branch = f.payload.workflow_run.head_branch;
   f.state.refs.set(branch, {status: 200, ref: "refs/heads/" + branch, sha: sha("f")});
  },
  f => {
   const branch = f.payload.workflow_run.head_branch;
   f.state.refs.set(branch, {status: 200, ref: "refs/heads/" + branch, sha: sha("a")});
   f.state.queueNodes = [node(sha("f"), sha("c"), 10)];
  },
 ]) {
  const f = recoveryFixture();
  setup(f);
  const result = await recoverCall(f, {dryRun: false});
  assert.equal(result.actions[0].reason, "superseded-or-dequeued");
  assert.deepEqual(f.state.reruns, []);
 }
 const manual = dequeuedFixture();
 manual.state.timeline.timelineItems.nodes[1].reason = "manual";
 const result = await recoverCall(manual, {dryRun: false});
 assert.equal(result.actions[0].reason, "not-automatic-check-ejection");
 assert.deepEqual(manual.state.enqueues, []);
});

test("a failed-checks ejection is proved in dry run and re-enqueued with durable evidence in apply", async t => {
 const f = dequeuedFixture();
 const plan = await recoverCall(f);
 assert.equal(plan.complete, true);
 assert.equal(plan.actions[0].outcome, "would-reenqueue-pull-request");
 assert.deepEqual(plan.actions[0].proof, {safe: true, kind: "dequeued-merge-group",
  prNumber: 10, prNodeId: "PR_node", prHeadSha: sha("d")});
 assert.deepEqual(f.state.enqueues, []);
 assert.deepEqual(f.state.journal, []);

 const directory = await mkdtemp(join(tmpdir(), "reenqueue-journal-"));
 const path = join(directory, "actions.jsonl");
 t.after(async () => { await rm(directory, {recursive: true}); });
 const write = durableJournal(path);
 const result = await recoverCall(f, {dryRun: false, journal: async value => {
  await write(value);
  await f.journal(value);
 }});
 assert.equal(result.complete, true);
 assert.equal(result.actions[0].outcome, "reenqueued");
 assert.equal(result.mutationConfirmed, 1);
 assert.deepEqual(f.state.enqueues, [["PR_node", sha("d")]]);
 assert.deepEqual(f.state.reruns, []);
 const identity = {runId: 900, head: sha("a"), attempt: 1, prNumber: 10, prHeadSha: sha("d")};
 const annotationEvidence = [{jobId: 902, name: "App iOS Swift scaffold CI", proof: "annotation",
  annotation: ACQUISITION_ANNOTATION, waitMs: 902_000}];
 assert.deepEqual((await readFile(path, "utf8")).trim().split("\n").map(line => JSON.parse(line)), [
  {kind: "reenqueue-intent", ...identity, jobIds: [902],
   evidence: annotationEvidence, proof: "dequeued-merge-group"},
  {kind: "reenqueue-observed", ...identity, observedHead: sha("d"), requestAccepted: true},
 ]);
 await assert.rejects(write({kind: "reenqueue-observed", ...identity, requestAccepted: true}), /JOURNAL_SCHEMA/);
 await assert.rejects(write({kind: "reenqueue-intent", ...identity, prHeadSha: null,
  jobIds: [902], evidence: annotationEvidence, proof: "dequeued-merge-group"}), /JOURNAL_SCHEMA/);
 const structuralEvidence = [{jobId: 902, name: "App Mobile E2E / Appium iOS shard 1 / iOS prebuilt-run shard 1",
  proof: "structural-reusable-xcode", annotation: null, waitMs: 981_000}];
 await write({kind: "recovery-intent", runId: 900, head: sha("a"), attempt: 1,
  jobIds: [902], evidence: structuralEvidence, proof: "current-merge-group"});
 await assert.rejects(write({kind: "recovery-intent", runId: 900, head: sha("a"), attempt: 1,
  jobIds: [902], evidence: [{...structuralEvidence[0], annotation: ACQUISITION_ANNOTATION}],
  proof: "current-merge-group"}), /JOURNAL_SCHEMA/);
 await assert.rejects(write({kind: "recovery-intent", runId: 900, head: sha("a"), attempt: 1,
  jobIds: [902], evidence: [{...structuralEvidence[0], waitMs: 1_000}],
  proof: "current-merge-group"}), /JOURNAL_SCHEMA/);
 await assert.rejects(write({kind: "recovery-intent", runId: 900, head: sha("a"), attempt: 1,
  jobIds: [902], evidence: [{...structuralEvidence[0], name: "App Mobile E2E / Appium Android shard 1 / Android build-and-run shard 1"}],
  proof: "current-merge-group"}), /JOURNAL_SCHEMA/);
});

test("a failed-checks ejection can be re-enqueued while its old queue ref still exists", async () => {
 const f = dequeuedFixture();
 const {head_branch: branch, head_sha: head} = f.state.run;
 f.state.refs.set(branch, {status: 200, ref: "refs/heads/" + branch, sha: head});

 const result = await recoverCall(f, {dryRun: false});
 assert.equal(result.actions[0].outcome, "reenqueued");
 assert.deepEqual(f.state.enqueues, [["PR_node", sha("d")]]);
 assert.deepEqual(f.state.reruns, []);
});

test("a dequeued run cannot re-enqueue a closed, merged, drafted, changed, or already queued PR", async () => {
 for (const [reason, change] of [
  ["pr-not-open", f => { f.state.pull.state = "CLOSED"; }],
  ["pr-not-open", f => { f.state.pull.state = "MERGED"; f.state.pull.mergedAt = f.state.run.created_at; }],
  ["pr-not-open", f => { f.state.timeline.state = "CLOSED"; }],
  ["pr-draft", f => { f.state.timeline.isDraft = true; }],
  ["pr-head-changed", f => { f.state.timeline.headRefOid = sha("e"); }],
  ["superseded-or-dequeued", f => { f.state.queueNodes = [ungrouped(10)]; }],
 ]) {
  const f = dequeuedFixture();
  change(f);
  const result = await recoverCall(f, {dryRun: false});
  assert.equal(result.actions[0].reason, reason);
  assert.deepEqual(f.state.enqueues, []);
  assert.deepEqual(f.state.journal, []);
 }
});

test("re-enqueue requires an adjacent add and automatic check removal bracketing the run creation", async () => {
 const commit = {__typename: "PullRequestCommit", commit: {oid: sha("d")}};
 const forcePush = {__typename: "HeadRefForcePushedEvent", afterCommit: {oid: sha("d")}};
 for (const nodes of [
  [],
  [removedFromQueue()],
  [addedToQueue(), commit, removedFromQueue()],
  [addedToQueue(), forcePush, removedFromQueue()],
  [addedToQueue(), removedFromQueue(), commit],
  [addedToQueue(), removedFromQueue(), forcePush],
  [addedToQueue(), removedFromQueue(), addedToQueue("2026-12-22T14:52:00Z")],
  [addedToQueue("2026-12-22T14:24:25Z"), removedFromQueue()],
  [addedToQueue(), removedFromQueue("failed_checks", "2026-12-22T14:24:23Z")],
  [addedToQueue(), removedFromQueue("failed_checks", "not-a-date")],
 ]) {
  const f = dequeuedFixture();
  f.state.timeline.timelineItems.nodes = nodes;
  const result = await recoverCall(f, {dryRun: false});
  assert.equal(result.actions[0].reason, "not-automatic-check-ejection");
  assert.deepEqual(f.state.enqueues, []);
 }
});

test("re-enqueue cap counts automatic check ejections since the last head change", async () => {
 for (const reason of ["failed_checks", "checks_timed_out"]) {
  const previous = [addedToQueue("2026-12-22T13:48:51Z"),
   removedFromQueue(reason, "2026-12-22T14:18:15Z")];
  const f = dequeuedFixture();
  f.state.timeline.timelineItems.nodes.unshift(...previous);
  assert.equal((await recoverCall(f, {dryRun: false})).actions[0].reason, "reenqueue-cap");
  assert.deepEqual(f.state.enqueues, []);

  for (const boundary of ["PullRequestCommit", "HeadRefForcePushedEvent"]) {
   const nextHead = dequeuedFixture();
   nextHead.state.timeline.timelineItems.nodes.unshift(...previous, {__typename: boundary});
   assert.equal((await recoverCall(nextHead)).actions[0].outcome, "would-reenqueue-pull-request");
  }
 }
 const manual = dequeuedFixture();
 manual.state.timeline.timelineItems.nodes.unshift(addedToQueue("2026-12-22T13:48:51Z"),
  removedFromQueue("manual", "2026-12-22T14:18:15Z"));
 assert.equal((await recoverCall(manual)).actions[0].outcome, "would-reenqueue-pull-request");
});

test("a newer run supersedes re-enqueue only for the same PR", async () => {
 const f = dequeuedFixture();
 f.state.history.push({...recoveryRun({number: 100}), id: 901});
 assert.equal((await recoverCall(f)).actions[0].outcome, "would-reenqueue-pull-request");
 f.state.history.push({...recoveryRun({head: sha("f")}), id: 902});
 assert.equal((await recoverCall(f, {dryRun: false})).actions[0].reason, "superseded-by-newer-merge-group-run");
 assert.deepEqual(f.state.enqueues, []);
 f.state.history = [];
 await assert.rejects(recoverCall(f, {dryRun: false}), /RECOVERY_RUN_NOT_LISTED/);
});

test("invalid or changed immutable recovery identity cannot re-enqueue", async () => {
 const f = dequeuedFixture();
 f.payload.workflow_run.created_at = "December 22";
 await assert.rejects(recoverCall(f, {dryRun: false}), /TRIGGER_RUN/);
 f.payload.workflow_run.created_at = "2026-12-22T14:24:23Z";
 await assert.rejects(recoverCall(f, {dryRun: false}), /RUN_CHANGED/);
 f.payload.workflow_run.created_at = f.state.run.created_at;
 f.state.timeline.number = 100;
 await assert.rejects(recoverCall(f, {dryRun: false}), /PR_TIMELINE_IDENTITY/);
 f.state.timeline.number = 10;
 f.state.timeline.id = "";
 await assert.rejects(recoverCall(f, {dryRun: false}), /PR_TIMELINE_IDENTITY/);
 assert.deepEqual(f.state.enqueues, []);
});

test("re-enqueue is never attempted without a durable journal or acquisition-only evidence", async () => {
 const qualified = dequeuedFixture();
 await assert.rejects(recoverCall(qualified, {dryRun: false, journal: null}), /DURABLE_JOURNAL_REQUIRED/);
 assert.deepEqual(qualified.state.enqueues, []);
 for (const f of [
  dequeuedFixture({jobs: [acquisitionJob(902), recoveryJob(904, "Website CI", {conclusion: "failure"})]}),
  dequeuedFixture({jobs: [{...acquisitionJob(902), labels: ["macos-latest"]}]}),
  dequeuedFixture(),
 ]) {
  f.state.annotations.set(902, [{annotation_level: "failure", message: "Other failure"}]);
  f.api.getPullRequestTimeline = async () => { assert.fail("must not reach identity proof"); };
  assert.equal((await recoverCall(f, {dryRun: false})).actions[0].outcome, "skipped");
  assert.deepEqual(f.state.enqueues, []);
 }
});

test("re-enqueue rejection is deferred only after confirming absence; uncertain POSTs are never replayed", async () => {
 for (const error of [{code: "ENQUEUE_GRAPHQL_ERRORS"}, ...[403, 409, 422].map(httpStatus => ({httpStatus}))]) {
  const f = dequeuedFixture();
  f.api.enqueuePullRequest = async (...args) => {
   f.state.enqueues.push(args);
   throw Object.assign(new Error("rejected"), error);
  };
  const result = await recoverCall(f, {dryRun: false});
  assert.equal(result.complete, true);
  assert.equal(result.mutationConfirmed, 0);
  assert.equal(result.actions[0].outcome, "deferred");
  assert.equal(result.actions[0].reason, "github-reenqueue-rejected");
  assert.equal(f.state.journal.at(-1).requestAccepted, false);
  assert.equal(f.state.journal.at(-1).observedHead, null);
  assert.equal(f.state.enqueues.length, 1);
 }
 for (const observed of [null, sha("e"), sha("d")]) {
  const f = dequeuedFixture();
  f.api.enqueuePullRequest = async (...args) => {
   f.state.enqueues.push(args);
   if (observed) f.state.queueNodes = [{...ungrouped(10), pullRequest: {number: 10, headRefOid: observed}}];
   if (observed !== sha("e")) throw new Error("transport lost");
  };
  if (observed === sha("d")) {
   assert.equal((await recoverCall(f, {dryRun: false})).actions[0].outcome, "reenqueued");
  } else {
   await assert.rejects(recoverCall(f, {dryRun: false}), /REENQUEUE_OUTCOME_UNCONFIRMED/);
  }
  assert.equal(f.state.enqueues.length, 1);
  assert.equal(f.state.journal.at(-1).observedHead, observed);
 }
});

test("a merge group is not recovered after its pull request head changes", async () => {
 const f = recoveryFixture({pullHead: sha("e")});
 const result = await recoverCall(f, {dryRun: false});
 assert.equal(result.actions[0].reason, "pr-head-changed");
 assert.deepEqual(f.state.reruns, []);
});

test("merged production validation may recover while its exact head is master", async () => {
 const head = sha("a");
 const f = recoveryFixture({head, queueNodes: []});
 f.state.master = head;
 f.state.pull.state = "MERGED";
 f.state.pull.mergedAt = "2026-12-23T01:00:00Z";
 const result = await recoverCall(f, {dryRun: false});
 assert.equal(result.actions[0].proof.kind, "merged-production-validation");
 assert.equal(result.actions[0].outcome, "rerun-started");
 assert.deepEqual(f.state.reruns, [900]);
});

test("an open pull-request run recovers only while its head is unchanged", async () => {
 const f = recoveryFixture({event: "pull_request"});
 const result = await recoverCall(f, {dryRun: false});
 assert.equal(result.actions[0].proof.kind, "open-pull-request");
 assert.equal(result.actions[0].outcome, "rerun-started");
 assert.deepEqual(f.state.reruns, [900]);

 const changed = recoveryFixture({event: "pull_request"});
 changed.state.pull.headSha = sha("e");
 const blocked = await recoverCall(changed, {dryRun: false});
 assert.equal(blocked.actions[0].reason, "pr-head-changed");
 assert.deepEqual(changed.state.reruns, []);
});

test("job inventory evaluates only the latest attempt and paginates all attempts", async () => {
 const carried = Array.from({length: 101}, (_, index) => recoveryJob(1000 + index, "Carried job " + index, {run_attempt: 2}));
 const jobs = [acquisitionJob(901, 1), ...carried, acquisitionJob(902, 2), crossModuleJob(903, 2)];
 const f = recoveryFixture({attempt: 2, jobs});
 const result = await recoverCall(f, {dryRun: false});
 assert.equal(result.actions[0].outcome, "rerun-started");
 assert.deepEqual(f.state.journal[0].jobIds, [902]);
 assert.deepEqual(f.state.reruns, [900]);
});

test("incomplete job inventory fails closed before a full-run rerun POST", async () => {
 const f = recoveryFixture();
 const list = f.api.listJobs;
 f.api.listJobs = async (id, page) => ({...await list(id, page), total_count: POLICY.maxPage + 1});
 await assert.rejects(recoverCall(f, {dryRun: false}), /INCOMPLETE_JOB_PAGE/);
 assert.deepEqual(f.state.reruns, []);

 const changed = recoveryFixture();
 changed.api.listJobs = async (id, page) => ({
  jobs: Array.from({length: 100}, (_, index) => recoveryJob(page * 1000 + index, "Job " + index)),
  total_count: page === 1 ? 200 : 201,
  hasNextPage: true,
 });
 await assert.rejects(recoverCall(changed, {dryRun: false}), /JOB_INVENTORY_CHANGED/);
 assert.deepEqual(changed.state.reruns, []);
});

test("a cancelled run with a structurally empty job inventory skips without mutating", async () => {
 const f = recoveryFixture({conclusion: "cancelled", jobs: []});
 const result = await recoverCall(f, {dryRun: false});
 assert.equal(result.complete, true);
 assert.equal(result.mutationConfirmed, 0);
 assert.equal(result.actions[0].outcome, "skipped");
 assert.equal(result.actions[0].reason, "empty-job-inventory");
 assert.deepEqual(f.state.reruns, []);
 assert.deepEqual(f.state.journal, []);
});

test("a non-empty inventory missing the latest attempt still fails closed", async () => {
 const jobs = [acquisitionJob(901, 1), crossModuleJob(903, 1)];
 const f = recoveryFixture({attempt: 2, conclusion: "cancelled", jobs});
 await assert.rejects(recoverCall(f, {dryRun: false}), /LATEST_JOB_ATTEMPT_MISSING/);
 assert.deepEqual(f.state.reruns, []);
 assert.deepEqual(f.state.journal, []);
});

test("a confirmed rerun rejection is journaled without retrying the POST", async () => {
 const f = recoveryFixture();
 f.api.rerunWorkflow = async id => {
  f.state.reruns.push(id);
  throw Object.assign(new Error("already running"), {httpStatus: 403});
 };
 const result = await recoverCall(f, {dryRun: false});
 assert.equal(result.actions[0].outcome, "deferred");
 assert.equal(result.actions[0].reason, "github-rerun-rejected");
 assert.deepEqual(f.state.reruns, [900]);
 assert.equal(f.state.journal[1].requestAccepted, false);
});

test("an uncertain rerun outcome never replays the POST", async () => {
 const f = recoveryFixture();
 f.api.rerunWorkflow = async id => {
  f.state.reruns.push(id);
  throw new Error("transport lost");
 };
 await assert.rejects(recoverCall(f, {dryRun: false}), /RERUN_OUTCOME_UNCONFIRMED/);
 assert.deepEqual(f.state.reruns, [900]);
 assert.equal(f.state.journal[1].kind, "recovery-observed");
});

test("successful and still-active runs are not recovery candidates", async () => {
 for (const [status, conclusion, ignored] of [
  ["completed", "success", "non-recoverable-conclusion"],
  ["in_progress", "failure", "run-not-completed"],
 ]) {
  const f = recoveryFixture();
  f.payload.workflow_run.status = status;
  f.payload.workflow_run.conclusion = conclusion;
  f.state.run.status = status;
  f.state.run.conclusion = conclusion;
  const result = await recoverCall(f, {dryRun: false});
  assert.equal(result.ignored, ignored);
  assert.deepEqual(f.state.reruns, []);
 }
});

test("HTTP watchdog endpoints use exact job and bounded concurrency inventories", async () => {
 const trigger = watchRun();
 const job = watchJob(701, trigger);
 const detail = {group_name: POLICY.xcodeFleetConcurrencyGroup, total_count: 1,
  group_members: [{run_id: trigger.id, run_name: "Continuous Integration", job_id: job.id,
   job_name: job.name, status: "in_progress"}]};
 const groups = {total_count: 1, concurrency_groups: [{group_name: POLICY.xcodeFleetConcurrencyGroup,
  group_url: "https://api.github.com/repos/"+POLICY.repository+"/actions/concurrency_groups/xcode27-fleet",
  last_acquired_at: "2026-12-28T08:00:00Z"}]};
 const paths = [];
 const api = new GitHubApi("test-token", async url => {
  paths.push(url.pathname + url.search);
  if (url.pathname.endsWith("/actions/jobs/701")) return Response.json(job);
  if (url.pathname.endsWith("/actions/concurrency_groups/xcode27-fleet")) return Response.json(detail);
  if (url.pathname.endsWith("/actions/concurrency_groups")) return Response.json(groups);
  throw new Error("unexpected path " + url.pathname);
 }, async () => {});
 assert.deepEqual(await api.getJob(701), JSON.parse(JSON.stringify(job)));
 assert.deepEqual(await api.getConcurrencyGroup(POLICY.xcodeFleetConcurrencyGroup),
  JSON.parse(JSON.stringify(detail)));
 assert.deepEqual(await api.listConcurrencyGroups(), {...groups, hasNextPage: false});
 assert.deepEqual(paths, [
  "/repos/" + POLICY.repository + "/actions/jobs/701",
  "/repos/" + POLICY.repository + "/actions/concurrency_groups/xcode27-fleet",
  "/repos/" + POLICY.repository + "/actions/concurrency_groups?per_page=100",
 ]);
 await assert.rejects(api.getJob(0), /JOB_ID/);
 await assert.rejects(api.getConcurrencyGroup("other"), /CONCURRENCY_GROUP_INPUT/);
});

test("HTTP recovery endpoints use complete bounded inventories and the exact full-run rerun mutation", async () => {
 const paths = [];
 const api = new GitHubApi("test-token", async url => {
  paths.push(url.pathname + url.search);
  if (url.pathname.endsWith("/jobs")) return Response.json({jobs: [], total_count: 0});
  if (url.pathname.endsWith("/annotations")) return Response.json([]);
  if (url.pathname.endsWith("/rerun")) return new Response(null, {status: 201});
  throw new Error("unexpected path " + url.pathname);
 }, async () => {});
 assert.deepEqual(await api.listJobs(900, 2), {jobs: [], total_count: 0, hasNextPage: false});
 assert.deepEqual(await api.getCheckRunAnnotations(902), []);
 assert.equal(await api.rerunWorkflow(900), 201);
 assert.deepEqual(paths, [
  "/repos/" + POLICY.repository + "/actions/runs/900/jobs?filter=all&per_page=100&page=2",
  "/repos/" + POLICY.repository + "/check-runs/902/annotations?per_page=100&page=1",
  "/repos/" + POLICY.repository + "/actions/runs/900/rerun",
 ]);
});

test("HTTP re-enqueue uses a scoped history, GraphQL variables and the essential queue read", async () => {
 const f = dequeuedFixture();
 const requests = [];
 const api = new GitHubApi("test-token", async (url, {method, body}) => {
  const data = body === undefined ? null : JSON.parse(body);
  requests.push({path: url.pathname + url.search, method, data});
  if (method === "GET") return Response.json({workflow_runs: f.state.history, total_count: 1});
  if (data.query.includes("timelineItems")) {
   return Response.json({data: {repository: {pullRequest: f.state.timeline}}});
  }
  if (data.query.includes("enqueuePullRequest")) {
   return Response.json({data: {enqueuePullRequest: {mergeQueueEntry: {id: "queue_entry", state: "QUEUED", position: 1}}}});
  }
  return Response.json({data: await f.api.getQueue()});
 });
 assert.deepEqual(await api.getPullRequestTimeline(10), f.state.timeline);
 assert.deepEqual(await api.listMergeGroupRunsSince(addedToQueue().createdAt), f.state.history);
 await api.enqueuePullRequest("PR_node", sha("d"));
 api.requests = POLICY.maxRequests;
 assert.deepEqual(await api.getQueue({essential: true}), await f.api.getQueue());
 assert.deepEqual(requests.map(({path, method}) => [method, path]), [
  ["POST", "/graphql"],
  ["GET", "/repos/" + POLICY.repository + "/actions/workflows/" + POLICY.workflowId
   + "/runs?event=merge_group&created=%3E%3D2026-12-22T14%3A18%3A28Z&per_page=100&page=1"],
  ["POST", "/graphql"],
  ["POST", "/graphql"],
 ]);
 assert.deepEqual(requests[0].data.variables, {number: 10});
 assert.match(requests[0].data.query, /timelineItems\(last:100,itemTypes:\[ADDED_TO_MERGE_QUEUE_EVENT,REMOVED_FROM_MERGE_QUEUE_EVENT,HEAD_REF_FORCE_PUSHED_EVENT,PULL_REQUEST_COMMIT\]/);
 assert.match(requests[2].data.query, /enqueuePullRequest\(input: \{ pullRequestId: \$pullRequestId, expectedHeadOid: \$expectedHeadOid \}/);
 assert.deepEqual(requests[2].data.variables, {pullRequestId: "PR_node", expectedHeadOid: sha("d")});
});

test("HTTP timeline and history inventories fail closed when truncated, missing or malformed", async () => {
 const f = dequeuedFixture();
 const {timeline, history} = f.state;
 const read = (data, headers) => new GitHubApi("test-token", async () =>
  Response.json(data, {headers}));
 for (const data of [
  {errors: [{message: "denied"}], data: {repository: {pullRequest: timeline}}},
  {data: {repository: {pullRequest: null}}},
 ]) {
  const transport = read(data);
  f.api.getPullRequestTimeline = number => transport.getPullRequestTimeline(number);
  await assert.rejects(recoverCall(f, {dryRun: false}), /PR_TIMELINE/);
 }
 const truncated = {...timeline, timelineItems: {...timeline.timelineItems, pageInfo: {hasPreviousPage: true}}};
 const truncation = read({data: {repository: {pullRequest: truncated}}});
 f.api.getPullRequestTimeline = number => truncation.getPullRequestTimeline(number);
 await assert.rejects(recoverCall(f, {dryRun: false}), /INCOMPLETE_PR_TIMELINE/);
 const complete = read({data: {repository: {pullRequest: timeline}}});
 f.api.getPullRequestTimeline = number => complete.getPullRequestTimeline(number);
 for (const [data, headers, error] of [
  [{workflow_runs: history, total_count: 1}, {link: '<https://api.github.com/x?page=2>; rel="next"'}, /INCOMPLETE_RUN_PAGE/],
  [{workflow_runs: history, total_count: 2}, undefined, /INCOMPLETE_RUN_PAGE/],
  [{workflow_runs: [{}], total_count: 1}, undefined, /RUN_HISTORY/],
 ]) {
  const transport = read(data, headers);
  f.api.listMergeGroupRunsSince = since => transport.listMergeGroupRunsSince(since);
  await assert.rejects(recoverCall(f, {dryRun: false}), error);
 }
 assert.deepEqual(f.state.enqueues, []);
});

test("HTTP enqueue does not replay the POST on GraphQL or server errors", async () => {
 for (const [status, data, error] of [
  [200, {errors: [{message: "head changed"}]}, /ENQUEUE_GRAPHQL_ERRORS/],
  [200, {data: {enqueuePullRequest: null}}, /ENQUEUE_NOT_ACCEPTED/],
  [500, null, /HTTP_500/],
 ]) {
  const api = new GitHubApi("test-token", async () => Response.json(data, {status}));
  await assert.rejects(api.enqueuePullRequest("PR_node", sha("d")), error);
  assert.equal(api.requests, 1);
 }
});

test("pagination detects only a next link, not previous-page links", async () => {
 for (const [link, expected] of [
  ['<https://api.github.com/x?page=3>; rel="next"', true],
  ['<https://api.github.com/x?page=1>; rel="prev"', false],
 ]) {
  const api = new GitHubApi("test-token", async () => new Response(JSON.stringify({jobs: [], total_count: 0}), {
   status: 200, headers: {link, "content-type": "application/json"},
  }), async () => {});
  assert.equal((await api.listJobs(900)).hasNextPage, expected);
 }
});
