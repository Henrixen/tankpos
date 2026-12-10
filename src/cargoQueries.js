// Tankpos cargo reads: no full history downloads at startup.
import {useCallback,useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {flushSync} from 'react-dom';
import {supabase} from './supabaseclient';
import {normaliseCargo as normaliseCargoBase} from './utils';
import {getBrokerSession,liveCanApply} from './BrokerWorkspace';

export const CARGO_PAGE_SIZE=200;
export const mapCargoRow=r=>({...r,...normaliseCargoBase(r),entered_by:r.entered_by??null,_brokerRaw:{...r}});
const pageCache=new Map();
let revision=0;
const changeListeners=new Set();
export function getCargoRevision(){return revision;}
export function subscribeCargoChanges(fn){changeListeners.add(fn);return()=>changeListeners.delete(fn);}
export function publishCargoChanges(events=null){
  ++revision;pageCache.clear();
  for(const fn of [...changeListeners]){try{fn(events,revision)}catch(e){console.error('Cargo refresh listener',e)}}
}
export function useCargoRevision(){return useSyncExternalStore(subscribeCargoChanges,getCargoRevision,getCargoRevision);}
const assertActive=signal=>{if(signal?.aborted)throw new DOMException('Request cancelled','AbortError');};
async function rpc(name,args,signal){
  assertActive(signal);
  let request=supabase.rpc(name,args);
  if(signal&&typeof request.abortSignal==='function')request=request.abortSignal(signal);
  const {data,error}=await request;
  assertActive(signal);
  if(error)throw new Error(`${name}: ${error.message||'Database request failed'}`);
  return data;
}

export async function fetchCargoPage(filter={},offset=0,limit=CARGO_PAGE_SIZE,{compact=false,signal,cache=false}={}){
  const user=getBrokerSession()?.user?.id;
  const key=cache&&user&&!compact&&offset===0&&limit===CARGO_PAGE_SIZE?JSON.stringify([user,revision,filter]):null;
  const saved=key&&pageCache.get(key);
  if(saved&&Date.now()-saved.at<60000){assertActive(signal);return saved.value;}
  const startRevision=revision;
  const result=await rpc('tankpos_cargo_page',{p_filter:filter,p_offset:offset,p_limit:limit,p_compact:compact},signal);
  if(!result||!Array.isArray(result.rows)||!Number.isFinite(Number(result.total)))throw new Error('Invalid cargo page response. Check the Step 3 SQL installation.');
  const value={rows:result.rows.map(mapCargoRow),total:Number(result.total)};
  if(key&&revision===startRevision){if(pageCache.size>=20)pageCache.delete(pageCache.keys().next().value);pageCache.set(key,{at:Date.now(),value});}
  return value;
}

// Only called for deliberate exports, advanced compact analysis or legacy
// history consumers (Matrix/AI). No automatic invocation during app login.
export async function fetchAllCargoes(filter={},options={}){
  const rows=new Map();let offset=0;
  for(;;){
    const result=await fetchCargoPage(filter,offset,1000,options);
    for(const row of result.rows)rows.set(String(row.id),row);
    offset+=result.rows.length;
    if(!result.rows.length||offset>=result.total||result.rows.length<1000)break;
  }
  return [...rows.values()];
}
export async function fetchCargoByIds(ids,{signal}={}){
  const wanted=[...new Set(ids.map(String))],rows=new Map();
  for(let i=0;i<wanted.length;i+=1000){
    const result=await rpc('tankpos_cargo_by_ids',{p_ids:wanted.slice(i,i+1000)},signal);
    if(!Array.isArray(result))throw new Error('Invalid cargo details response');
    for(const raw of result)rows.set(String(raw.id),mapCargoRow(raw));
  }
  return wanted.map(id=>rows.get(id)).filter(Boolean);
}
export async function fetchCargoFacets(includeVessels=false,signal){
  const value=await rpc('tankpos_cargo_facets',{p_include_vessels:includeVessels},signal);
  if(!value||!Number.isFinite(Number(value.total)))throw new Error('Invalid cargo facets response');
  return {...value,total:Number(value.total)};
}

// Existing filters use the browser's calendar for this/last week and current
// month. Send real ISO boundaries rather than guessing historical laycan years.
export function makeCargoFilter({section,hideIntermediate,terms,status,time,grade,tags,ex,toR,contributor,laycanStart,laycanEnd,sort,dir}){
  const f={section,hideIntermediate:!!hideIntermediate,terms:terms||[],status:status||'ALL',grade:grade||'',tags:tags||[],ex:ex||'',toR:toR||'',contributor:contributor||'',sort:sort||'added',dir:dir===1?1:-1};
  const now=new Date();
  if(time==='tw'||time==='lw'){
    const d=new Date(now.getFullYear(),now.getMonth(),now.getDate());d.setDate(d.getDate()-(d.getDay()+6)%7+(time==='lw'?-7:0));
    const end=new Date(d);end.setDate(end.getDate()+7);f.enteredStart=d.toISOString();f.enteredEnd=end.toISOString();
  }else if(time==='ytd')f.enteredStart=new Date(now.getFullYear(),0,1).toISOString();
  if(laycanStart||laycanEnd){
    const y=now.getFullYear(),m=now.getMonth(),last=new Date(y,m+1,0).getDate(),a=laycanStart?Number(laycanStart):1,b=laycanEnd?Number(laycanEnd):last;
    if(!Number.isInteger(a)||!Number.isInteger(b)||a<1||b>last||a>b)f.none=true;
    else{const fmt=d=>`${y}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;f.laycanStart=fmt(a);f.laycanEnd=fmt(b);}
  }
  return f;
}

const emptyResult=()=>({key:null,revision:-1,ids:[],candidateIds:null,total:0,offset:0,busy:false,error:''});
export function useCargoPages({filter,advancedKey='',buildAdvancedIds,enabled,onRows}){
  const change=useCargoRevision();
  const key=JSON.stringify([filter,advancedKey]);
  const [request,setRequest]=useState({key:null,pages:1});
  const target=(request.key===key?request.pages:1)*CARGO_PAGE_SIZE;
  useEffect(()=>{setRequest(old=>old.key===key?old:{key,pages:1});},[key]);
  const [retry,setRetry]=useState(0);
  const loaded=useRef(emptyResult());
  const [state,setState]=useState(emptyResult);
  const buildRef=useRef(buildAdvancedIds);buildRef.current=buildAdvancedIds;
  const rowsRef=useRef(onRows);rowsRef.current=onRows;
  // Invalidate a pending response immediately when the input changes, even
  // before React runs the previous effect cleanup.
  const latestRequest=useRef(null);latestRequest.current={key,target,change,enabled,retry};
  useEffect(()=>{
    if(!enabled)return;
    const prior=loaded.current,same=prior.key===key,valid=same&&prior.revision===change;
    if(valid&&(prior.offset>=target||prior.offset>=prior.total)){
      setState({...prior,busy:false,error:''});return;
    }
    const append=valid&&prior.offset>0;
    const controller=new AbortController();let active=true,timer;
    const stillCurrent=()=>{const latest=latestRequest.current;return active&&!controller.signal.aborted&&getCargoRevision()===change&&latest.enabled&&latest.key===key&&latest.target===target&&latest.change===change&&latest.retry===retry;};
    // Keep the last successful page visible until the new request finishes.
    setState({...prior,requestKey:key,busy:true,error:''});
    async function run(){
      if(!stillCurrent())return;
      // Realtime/catch-up revalidation never interrupts an active cell editor.
      // A new search/filter, on the other hand, must work while typing.
      if(same&&!valid&&!liveCanApply()){timer=setTimeout(run,250);return;}
      try{
        let ids=append?[...prior.ids]:[],offset=append?prior.offset:0,total=append?prior.total:0;
        let candidateIds=null,newRows=[];
        if(advancedKey){
          candidateIds=append&&prior.candidateIds?prior.candidateIds:buildRef.current(await fetchAllCargoes(filter,{compact:true,signal:controller.signal}));
          total=candidateIds.length;
          const nextIds=candidateIds.slice(offset,target);
          newRows=await fetchCargoByIds(nextIds,{signal:controller.signal});
          ids.push(...newRows.map(r=>String(r.id)));offset+=nextIds.length;
        }else{
          do{
            const size=Math.min(1000,target-offset);
            if(size<=0)break;
            const page=await fetchCargoPage(filter,offset,size,{signal:controller.signal,cache:!append&&offset===0&&size===CARGO_PAGE_SIZE});
            total=page.total;newRows.push(...page.rows);ids.push(...page.rows.map(r=>String(r.id)));offset+=page.rows.length;
            if(!page.rows.length||page.rows.length<size||offset>=total)break;
          }while(offset<target);
        }
        if(!stillCurrent())return;
        const next={key,revision:change,ids:[...new Set(ids)],candidateIds,total,offset,busy:false,error:''};
        // The parent owns the editable records and this hook owns their ordered IDs.
        // Commit both together: never paint new IDs against the previous rows
        // (or previous IDs against a newly replaced parent dataset).
        flushSync(()=>{
          if(!stillCurrent())return;
          rowsRef.current?.(newRows,append);
          loaded.current=next;setState(next);
        });
      }catch(error){if(stillCurrent())setState({...prior,requestKey:key,busy:false,error:error.message||String(error)});}
    }
    timer=setTimeout(run,same&&!valid?350:0);
    return()=>{active=false;clearTimeout(timer);controller.abort();};
  },[key,target,change,enabled,retry]);
  // A changed query must not clear the displayed IDs/count during render.
  const current=state.requestKey===key||(!state.requestKey&&state.key===key)?state:{...state,busy:!!enabled,error:''};
  const loadMore=()=>{if(current.key===key&&!current.busy&&!current.error&&current.offset<current.total)setRequest({key,pages:Math.ceil(target/CARGO_PAGE_SIZE)+1});};
  const retryLoad=()=>setRetry(v=>v+1);
  async function exportMatching(){
    if(advancedKey){
      const prior=loaded.current;
      const ids=prior.key===key&&prior.revision===getCargoRevision()&&prior.candidateIds?prior.candidateIds:buildRef.current(await fetchAllCargoes(filter,{compact:true}));
      const rows=await fetchCargoByIds(ids);
      if(rows.length!==ids.length)throw new Error('Matching cargoes changed during export. Please retry.');
      return rows;
    }
    return fetchAllCargoes(filter);
  }
  return {...current,loadMore,retryLoad,exportMatching,hasMore:current.offset<current.total};
}

// Optional full-history snapshot for existing consumers that truly need it.
// Live row events update an already loaded snapshot; reconnect only marks it
// stale, rather than downloading every cargo or every ID again automatically.
export function mergeCargoEvents(rows,events){
  const byId=new Map(rows.map(r=>[String(r.id),r]));
  for(const event of events||[]){
    const raw=event.eventType==='DELETE'?event.old:event.new;
    if(raw?.id==null)continue;
    const id=String(raw.id);
    if(event.eventType==='DELETE'){byId.delete(id);continue;}
    const previous=byId.get(id);
    const oldTime=Date.parse(previous?._brokerRaw?.changed||previous?._brokerRaw?.updated||0),newTime=Date.parse(raw.changed||raw.updated||0);
    if(previous&&Number.isFinite(oldTime)&&Number.isFinite(newTime)&&oldTime>newTime)continue;
    byId.set(id,mapCargoRow(raw));
  }
  return [...byId.values()];
}
export function useCargoHistorySnapshot(){
  const cache=useRef(null),flight=useRef(null),staleRef=useRef(false),active=useRef(true);
  const [state,setState]=useState({rows:null,busy:false,error:'',stale:false});
  useEffect(()=>{
    active.current=true;
    const off=subscribeCargoChanges(events=>{
      if(events===null){if(flight.current)flight.current.invalidated=true;if(cache.current!==null){staleRef.current=true;setState(s=>({...s,stale:true}));}return;}
      if(flight.current)flight.current.events.push(...events);
      if(cache.current!==null){cache.current=mergeCargoEvents(cache.current,events);setState(s=>({...s,rows:cache.current}));}
    });
    return()=>{active.current=false;off();flight.current?.controller.abort();flight.current=null;};
  },[]);
  const load=useCallback(async(force=false)=>{
    if(flight.current)return flight.current.promise;
    if(!force&&cache.current!==null&&!staleRef.current)return cache.current;
    const job={events:[],invalidated:false,controller:new AbortController(),promise:null};
    flight.current=job;setState(s=>({...s,busy:true,error:''}));
    const user=getBrokerSession()?.user?.id;
    job.promise=(async()=>{
      try{
        const rows=await fetchAllCargoes({sort:'added',dir:-1},{signal:job.controller.signal});
        if(!active.current||job.controller.signal.aborted||getBrokerSession()?.user?.id!==user)return null;
        cache.current=mergeCargoEvents(rows,job.events);staleRef.current=job.invalidated;
        setState({rows:cache.current,busy:false,error:'',stale:staleRef.current});return cache.current;
      }catch(e){if(active.current&&!job.controller.signal.aborted)setState(s=>({...s,busy:false,error:e.message||String(e)}));return null;}
      finally{if(flight.current===job)flight.current=null;}
    })();
    return job.promise;
  },[]);
  return {...state,load};
}
