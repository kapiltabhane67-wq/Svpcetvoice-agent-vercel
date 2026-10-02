import test from 'node:test';
import assert from 'node:assert/strict';
import {createRevisionCache,revisionCachedRepository} from '../../server/knowledge/service/revisionCache.js';
import {knowledgeForConversation,knowledgeForVoiceTransport} from '../../client/src/voice/browserKnowledge.js';
import {LIVE_GENERATION_CONFIG,LIVE_INPUT_CONFIG} from '../../client/src/voice/liveConfig.js';
import {createKnowledgeService} from '../../server/knowledge/service/queryKnowledge.js';

function serviceFixture() {
  const state={revision:1,ready:true,date:'2026-09-12',fail:false,changeDuringRead:false,snapshots:0,reads:0,amount:90000};
  const database={query:async sql=>{
    if(state.fail)throw Error('Database unavailable');
    if(sql.includes('SELECT key,value')) {
      state.snapshots++;
      return Object.entries({active_academic_year:'2026-27',embedding_model:'gemini-embedding-2',embedding_dimension:'768',
        service_revision:String(state.revision),cache_ready:String(state.ready),database_date:state.date}).map(([key,value])=>({key,value}));
    }
    if(sql.includes('SELECT p.*')) {
      state.reads++;
      if(state.changeDuringRead)state.revision++;
      return [{fact_id:'fee',fact_type:'fee_component',field_key:'full_fee',topic_key:'fees',academic_year:'2026-27',
        programme_id:'mca',programme_name:'MCA',category_id:'open_oms',gender_scope:'all',domicile_scope:'all',minority_scope:'all',
        record_status:'current',confidence:1,conflict_status:'none',conflicts:[],
        typed_value:{component_code:'full_fee',amount:state.amount,currency_code:'INR'},
        evidence:[{evidenceId:'ev1',sourceId:'source1',sourceVersionId:'v1',sourceTitle:'Official source',sourceUrl:'https://example.edu/fees',
          page:1,academicYear:'2026-27',classification:'current',accessClass:'public',text:'Published fee',
          authority:[{topic:'fees',field:'full_fee',priority:10,outcome:'supports'}]}]}];
    }
    throw Error('Unexpected query in structured fee test');
  }};
  const service=createKnowledgeService({database,cache:createRevisionCache(),env:{KNOWLEDGE_DATABASE_URL:'test-database'},
    now:()=>new Date('2026-09-12T12:00:00Z'),traces:{record(){}}});
  return {state,query:()=>service({question:'MCA open category published full fee'})};
}

test('production cache path checks a fresh DB revision on every warm hit and invalidates changed facts',async()=>{
  const {state,query}=serviceFixture();
  const cold=await query();assert.equal(cold.status,'ok');assert.match(cold.canonicalAnswer,/90,000/);
  assert.equal(state.snapshots,2);assert.equal(state.reads,1);
  const warm=await query();assert.equal(warm.status,'ok');assert.equal(warm.timings.databaseRequests,1);
  assert.equal(state.snapshots,3);assert.equal(state.reads,1);
  state.revision++;state.amount=91000;
  const changed=await query();assert.equal(changed.status,'ok');assert.match(changed.canonicalAnswer,/91,000/);
  assert.equal(state.reads,2);
  state.fail=true;
  const unavailable=await query();assert.equal(unavailable.status,'service_unavailable');
  assert.equal(unavailable.canonicalAnswer,null);assert.deepEqual(unavailable.facts,[]);
});

test('missing page-revision migration disables caching instead of risking stale evidence',async()=>{
  const {state,query}=serviceFixture();state.ready=false;
  assert.equal((await query()).status,'ok');assert.equal((await query()).status,'ok');
  assert.equal(state.reads,2);assert.equal(state.snapshots,4);
});

test('a new database date invalidates cached time-sensitive evidence',async()=>{
  const {state,query}=serviceFixture();await query();state.date='2026-09-13';await query();
  assert.equal(state.reads,2);
});

test('a revision change during an uncached evidence read is rejected',async()=>{
  const {state,query}=serviceFixture();state.changeDuringRead=true;
  const result=await query();assert.equal(result.status,'service_unavailable');assert.equal(result.canonicalAnswer,null);
  assert.ok(result.warnings.some(w=>w.code==='KNOWLEDGE_CHANGED_RETRY'));
  state.changeDuringRead=false;
  assert.equal((await query()).status,'ok');assert.equal(state.reads,2);
});

test('cache bounds memory, expires, and isolates returned objects',()=>{
  let time=0;const c=createRevisionCache({maxEntries:2,maxBytes:1000,ttlMs:10,now:()=>time});
  c.set('a',[{n:1}]);c.get('a')[0].n=2;assert.equal(c.get('a')[0].n,1);
  c.set('b',[]);c.set('c',[]);assert.equal(c.get('a'),undefined);
  time=11;assert.equal(c.get('b'),undefined);
  c.set('large','x'.repeat(1100));assert.equal(c.get('large'),undefined);
});
test('fresh revision, database namespace and SQL scope control reuse; no stale fallback on failure',async()=>{
  const cache=createRevisionCache();let calls=0;let fail=false;
  const repository={facts:async()=>{calls++;if(fail)throw Error('unavailable');return [{n:calls}];},conflicts:async()=>[]};
  const wrap=(generation='r1',namespace='db1')=>revisionCachedRepository(repository,{cache,namespace,snapshot:{generation}});
  const plan={types:['fee_component']},context={program:'mca',academicYear:'2026-27'};
  await wrap().facts(plan,context);const warm=wrap();await warm.facts(plan,{...context,qualification:'bca',category:'open'});
  assert.equal(calls,1);assert.equal(warm.cacheStats.hits,1);
  await wrap('r2').facts(plan,context);assert.equal(calls,2);
  await wrap('r2','db2').facts(plan,context);assert.equal(calls,3);
  await wrap('r2','db2').facts(plan,{...context,program:'btech'});assert.equal(calls,4);
  fail=true;await assert.rejects(wrap('r3').facts(plan,context));
});
test('conflict results are cached by fresh revision, never omitted',async()=>{
  const cache=createRevisionCache();let calls=0;
  const repo={conflicts:async()=>{calls++;return [{state:'conflict'}];}};
  const wrap=()=>revisionCachedRepository(repo,{cache,namespace:'db',snapshot:{generation:'r1'}});
  assert.equal((await wrap().conflicts(['fees'],'2026-27'))[0].state,'conflict');
  await wrap().conflicts(['fees'],'2026-27');assert.equal(calls,1);
});
test('compact voice package preserves approved facts, caveats and source attribution without duplicate rows',()=>{
  const source={sourceTitle:'College PDF',sourceVersionId:'v1',page:1};
  const full=knowledgeForConversation({status:'ok',canonicalAnswer:'Full fee ₹90,000, not total payable.',facts:[{assertionId:'a',value:{amount:90000}}],
    evidence:[source,source],updatedContext:{program:'mca',branch:null}});
  const compact=knowledgeForVoiceTransport(full);
  assert.equal(compact.approvedAnswer,full.approvedAnswer);assert.equal(compact.rules,full.rules);
  assert.equal(compact.sources.length,1);
  assert.equal(compact.facts,undefined);assert.equal(compact.suggestedReply,undefined);
  assert.ok(JSON.stringify(compact).length<JSON.stringify(full).length);
});

test('eligibility retains complete typed conditions and the unresolved qualification assessment',()=>{
  const full=knowledgeForConversation({status:'ok',canonicalAnswer:'Published criteria, not a personal decision.',
    facts:[{assertionId:'a',value:{text_value:'B.Sc. with HSC Mathematics'}}],updatedContext:{program:'btech',lastIntent:'eligibility'},
    qualificationAssessment:{qualification:'bca',decision:'not_determined',referenceQualifications:['B.Sc. with HSC Mathematics'],text:'BCA is not confirmed by these records.'}});
  const transported=knowledgeForVoiceTransport(full);
  assert.deepEqual(transported.facts,full.facts);assert.deepEqual(transported.qualificationAssessment,full.qualificationAssessment);
  assert.equal(transported.rules,full.rules);
});
test('fast voice configuration retains automatic VAD and evidence-independent speech',()=>{
  assert.equal(LIVE_GENERATION_CONFIG.thinkingConfig.thinkingLevel,'minimal');
  assert.equal(LIVE_INPUT_CONFIG.automaticActivityDetection.disabled,false);
  assert.equal(LIVE_INPUT_CONFIG.automaticActivityDetection.silenceDurationMs,500);
  assert.equal(LIVE_INPUT_CONFIG.automaticActivityDetection.startOfSpeechSensitivity,'START_SENSITIVITY_LOW');
});
test('long conversations use context compression and end after 30 minutes with a one-minute notice',async()=>{
  const {LIVE_CONTEXT_COMPRESSION,LIVE_SESSION_LIMITS}=await import('../../client/src/voice/liveConfig.js');
  assert.deepEqual(LIVE_CONTEXT_COMPRESSION,{slidingWindow:{}});
  assert.equal(LIVE_SESSION_LIMITS.maxMs,30*60*1000);
  assert.equal(LIVE_SESSION_LIMITS.maxMs-LIVE_SESSION_LIMITS.wrapUpMs,60*1000);
});
