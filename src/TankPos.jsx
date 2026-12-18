// CACHE_BUSTER_030
import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { supabase } from "./supabaseclient";
import { isMobile } from "./constants";
import { enrichV, mergeVessels, toISODate } from "./utils";
import {mapCargoRow as normaliseCargo,publishCargoChanges} from "./cargoQueries";
import { saveV, saveSnapshot, loadHistory } from "./supabaseHelpers";
import { v4 as uuidv4 } from 'uuid';
import DesktopApp from "./DesktopApp";


import {useBrokerLiveData,getBrokerSession,brokerRpc,beginBrokerWrite,chooseBrokerConflict,applyWhenIdle} from "./BrokerWorkspace";
import {mapBrokerPosition as mapPositionBase,applyBrokerOverride as applyOverrideBase} from "./brokerData";
import {dedupePositions,positionEditor,selectPositionOverrides} from "./PositionHistory";
// A blank field in a position report does not mean the vessel lost its coating.
const firstCoating=(...values)=>{
  for(const v of values){
    if(typeof v!=="string")continue;
    const t=v.trim();
    if(t&&!/^(?:null|undefined|n\/?a|—|-)$/i.test(t))return t;
  }
  return "";
};
const rowCoating=r=>firstCoating(
  String(r?.source||"").toLowerCase()==="manual"?r?.coating:null,
  r?.coating_type_2,r?.coating,r?.coated,r?.coating_type,
  r?.spec?.coated,r?.spec?.coating
);
const positionName=v=>String(v?._positionName||v?.vessel_name||v?.vessel||"").trim().toUpperCase();
const positionImo=v=>String(v?.imoNo||v?.imo_no||"").trim();
function coatingIndex(rows){
  const imo=new Map(),name=new Map();
  for(const r of rows||[]){
    if(!firstCoating(r?.coating,r?.spec?.coated,r?.spec?.coating,rowCoating(r)))continue;
    const id=positionImo(r),n=positionName(r);
    if(id)imo.set(id,r);
    if(n)name.set(n,r);
  }
  return v=>imo.get(positionImo(v))||name.get(positionName(v));
}
function resolvePositionCoating(v,manual,previous,masterMap=window.vesselDB||{}){
  const master=masterMap[positionName(v).toLowerCase()]||masterMap[String(v.vessel||"").trim().toLowerCase()];
  const coating=firstCoating(v.coating,v.spec?.coated,rowCoating(v._brokerSource),
    rowCoating(manual),manual?.spec?.coated,manual?.spec?.coating,
    master?.coating_type_2,master?.coating,master?.coated,master?.coating_type,
    // Do not resurrect a deliberately removed override from an older local row.
    previous?._brokerOverrides?.coating?null:previous?.coating,
    previous?._brokerOverrides?.coating?null:previous?.spec?.coated);
  if(!coating)return v;
  return {...v,coating,spec:{...(v.spec||{}),coated:coating}};
}
// Attribution follows position changes, not persistent tags or specification edits.
const mapBrokerPosition=r=>{
  const v=mapPositionBase(r),coating=rowCoating(r);
  return {...v,coating,spec:{...(v.spec||{}),coated:coating||null},entered_by:String(r.source||"").toLowerCase()==="manual"?(r.entered_by||null):null};
};
// Each positional override has its own clock. A comment edit must never revive an old date or port.
const applyBrokerOverride=(v,o)=>{
  const source=v._brokerSource||{};
  const baseTime=source.updated_at||v._brokerSourceUpdatedAt||source.file_date||v.fileDate||v.updatedAt||"";
  const baseMs=Date.parse(baseTime);
  const original=v._brokerSource?mapBrokerPosition(source):null;
  const base=original?{...v,date:original.date,openPort:original.openPort,comment:original.comment}:v;
  const fields=[["open_date","open_date_updated_at"],["open_port","open_port_updated_at"],["comment","comment_updated_at"]];
  const visible=o?{...o}:o;
  let latestTime=null,latestMs=-Infinity;
  if(visible){
    if(!firstCoating(visible.coating))visible.coating=undefined;
    for(const [field,clock] of fields){
      const time=o[clock],ms=Date.parse(time);
      const current=Number.isFinite(ms)&&(!Number.isFinite(baseMs)||ms>=baseMs);
      if(!current)visible[field]=undefined;
      else if(ms>latestMs){latestMs=ms;latestTime=time;}
    }
  }
  const merged=applyOverrideBase(base,visible);
  if(o)merged._brokerOverrides={...o};
  const coating=firstCoating(merged.coating,v.coating,v.spec?.coated,rowCoating(source));
  if(coating){merged.coating=coating;merged.spec={...(merged.spec||{}),coated:coating};}
  const baseActor=String(source.source||v.source||"").toLowerCase()==="manual"?(source.entered_by||null):null;
  return {...merged,_positionName:v._positionName||source.vessel_name||v.vessel,vessel:o?.display_name||v.vessel,subTags:Array.isArray(o?.sub_tags)?o.sub_tags:[],updatedAt:latestTime||baseTime,entered_by:latestTime?(o?.entered_by||baseActor):baseActor};
};
const applyCopyOverride=applyBrokerOverride;
// Identity is tab-local. Never trust parser metadata or shared localStorage.
function requireCargoSession(){
  const session=getBrokerSession();
  const initials=String(session?.user?.initials||"").trim().toUpperCase();
  if(!session?.token||!initials)throw new Error("Please log in again before saving cargoes.");
  return {session,initials};
}

// One display format for manual, parsed and external position dates.
function positionDateDisplay(value){
  if(value==null||value==="")return value;
  const text=String(value).trim();
  const months=["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
  const iso=text.match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/);
  if(iso){const month=Number(iso[2]),day=Number(iso[3]);if(month>=1&&month<=12&&day>=1&&day<=31)return `${day} ${months[month-1]}`;}
  const named=text.match(/^(\d{1,2})[\s-]+(JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUN(?:E)?|JUL(?:Y)?|AUG(?:UST)?|SEP(?:TEMBER)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?)(?:[\s-]+(\d{4}))?$/i);
  if(named&&Number(named[1])>=1&&Number(named[1])<=31)return `${Number(named[1])} ${named[2].slice(0,3).toUpperCase()}${named[3]?" "+named[3]:""}`;
  if(/^ppt$/i.test(text))return "PPT";
  return value;
}

// Present stainless coatings consistently as STST; preserve existing database records.
const normalisePositionCoating = value => /^(?:STAINLESS(?:\s+STEEL)?|STST)$/i.test(String(value || "").trim()) ? "STST" : value;

// ─── Root ─────────────────────────────────────────────────────────────────────
export default function TankPos(){

  const [vesselDB, setVesselDB] = useState({});
  const [vesselDBLoaded, setVesselDBLoaded] = useState(false);
  const [vesselDBLoading, setVesselDBLoading] = useState(false);
  const [vessels,setVessels]=useState([]);
  const [positionsReady,setPositionsReady]=useState(false);
  const [copyVessels,setCopyVessels]=useState([]);
  const copyVesselsRef=useRef([]);
  const [copyPositionsReady,setCopyPositionsReady]=useState(false);
  const [copyFileDate,setCopyFileDate]=useState(null);
  const [copyBusy,setCopyBusy]=useState(false);
  const [copyError,setCopyError]=useState("");
  const copyLoadedAt=useRef(0),copyInFlight=useRef(null),copyGeneration=useRef(0);
  const copyActiveRef=useRef(false),copyRefreshTimer=useRef(null);
  const setCopyActive=useCallback(active=>{copyActiveRef.current=active;},[]);
  const invalidateCopyPositions=useCallback(()=>{copyLoadedAt.current=0;copyGeneration.current++;},[]);
  const setCopyRows=useCallback(update=>{
    const next=typeof update==="function"?update(copyVesselsRef.current):update;
    copyVesselsRef.current=next;setCopyVessels(next);
  },[]);
  const [cargoes,setCargoes]=useState([]);
  const [cargoTotal,setCargoTotal]=useState(0);
  const hasMore=false; // Legacy hidden Cargoes tab; active tab owns server pagination.
  const vesselsRef=useRef([]);
  const cargoesRef=useRef([]);
  cargoesRef.current=cargoes;
  const initialRead=useRef(Promise.resolve());
  const positionRefreshVersion=useRef(new Map());
  const positionSyncSince=useRef(new Date(Date.now()-60000).toISOString());
  const saveQueueRef=useRef(new Map());
  const ownPositionAcks=useRef(new Map()),ownCargoAcks=useRef(new Map());
  useEffect(()=>{vesselsRef.current=vessels;},[vessels]);
  const [mobile,setMobile]=useState(()=>isMobile());
  const [externalPositionsFileDate,setExternalPositionsFileDate]=useState(null);
  const [fileDate, setFileDate] = useState(() => new Date().toISOString().slice(0,10));

  async function loadVesselDB(){
    if(vesselDBLoaded||vesselDBLoading) return;
    setVesselDBLoading(true);
    let allRows = [];
    let from = 0;
    const pageSize = 1000;
    while(true){
      const {data, error} = await supabase.from("vessels_db").select("*").range(from, from+pageSize-1);
      if(error || !data || data.length === 0) break;
      allRows = [...allRows, ...data];
      if(data.length < pageSize) break;
      from += pageSize;
    }
    const map = {};
    allRows.forEach(r => { if(r.vessel) map[r.vessel.toLowerCase().trim()] = r; });
    // Fill missing coating from vessel master without replacing manual values.
    // The vessel master can expose coating under several column names.
    setVessels(prev=>prev.map(v=>resolvePositionCoating(v,null,null,map)));
    setCopyRows(prev=>prev.map(v=>resolvePositionCoating(v,null,null,map)));
    setVesselDB(map);
    window.vesselDB = map;
    setVesselDBLoaded(true);
    setVesselDBLoading(false);
    console.log("vesselDB loaded on demand:", allRows.length);
  }

  // CargoesMaster requests its first page only after the Cargoes tab opens.
  // Position loading is unchanged in this step.
  function onCargoSearch(){} // legacy hidden caller
  useEffect(()=>{
    initialRead.current=fetchPositions();
  },[]);

  // Auto-load vesselDB on startup
  useEffect(() => {
    loadVesselDB();
  }, []);

  useEffect(()=>{const fn=()=>setMobile(isMobile());window.addEventListener("resize",fn);return()=>window.removeEventListener("resize",fn);},[]);

  // Store only the currently requested cargo page(s) for optimistic edits.
  // Other modules fetch their own history on demand through cargoQueries.
  const onCargoRows=useCallback((rows,append=false)=>{
    const previous=new Map(cargoesRef.current.map(c=>[String(c.id),c]));
    const next=new Map(append?previous:[]);
    for(const row of rows){
      const id=String(row.id),old=previous.get(id);
      const pending=old&&[...cargoCellQueueRef.current.keys()].some(k=>k.startsWith(id+":"));
      const oldTime=Date.parse(old?._brokerRaw?.changed||old?._brokerRaw?.updated||0);
      const newTime=Date.parse(row._brokerRaw?.changed||row._brokerRaw?.updated||0);
      // A search response must never undo a more recent confirmed or pending edit.
      next.set(id,old&&(pending||(Number.isFinite(oldTime)&&Number.isFinite(newTime)&&oldTime>newTime))?old:row);
    }
    const result=[...next.values()];cargoesRef.current=result;setCargoes(result);
  },[]);

  async function fetchPositions(){
  // The positions_latest view can fail transiently during startup (for example
  // while the database is waking up). Retry here rather than requiring a full
  // browser refresh and another dashboard login.
  let data=null, error=null;
  for(let attempt=1;attempt<=4;attempt++){
    try {
      const result=await supabase.from("positions_latest").select("*").limit(10000);
      data=result.data;
      error=result.error;
    } catch(e){error=e;data=null;}
    if(!error && Array.isArray(data)) break;
    console.warn("fetchPositions attempt",attempt,"failed:",
      error?.message||String(error),"code:",error?.code,
      "details:",error?.details,"hint:",error?.hint);
    if(attempt<4) await new Promise(resolve=>setTimeout(resolve,750*attempt));
  }
  if(error || !Array.isArray(data)){
    console.error("fetchPositions failed after retries:",{
      message:error?.message,code:error?.code,details:error?.details,hint:error?.hint
    });
    return;
  }
  console.log("fetchPositions:",data.length,"rows");
  setVessels(prev => {
    const previous=coatingIndex(prev);
    return dedupePositions((data||[]).map(row=>{
      const incoming=mapBrokerPosition(row);
      return resolvePositionCoating(incoming,null,previous(incoming));
    }));
  });

  // Restore vessel-specific manual overrides, including tags and coating.
  // The positions_latest feed does not necessarily carry these fields.
  try {
    const [{data:overrides,error:overrideError},{data:manualCoatings,error:manualError}]=await Promise.all([
      supabase.from("vessel_overrides").select("id,updated_at,position_updated_at,open_date_updated_at,open_port_updated_at,comment_updated_at,display_name,sub_tags,entered_by,imo_no,vessel_name,operator,note,coating,ice_class,fuel,loa,beam,cbm,dwt,built,last_cargo,tag,tags,open_date,open_port,comment"),
      supabase.from("positions").select("vessel_name,imo_no,coating,spec").limit(1000)
    ]);
    if(manualError)console.warn("Manual coating fallback:",manualError);
    const manual=coatingIndex(manualCoatings);
    // Use raw view fields first, then saved manual spec; avoid a master fallback masking a saved coating.
    setVessels(prev=>prev.map(v=>resolvePositionCoating({...v,coating:rowCoating(v._brokerSource),spec:{...(v.spec||{}),coated:rowCoating(v._brokerSource)||null}},manual(v),v)));
    if (overrideError) console.warn("vessel_overrides load:", overrideError);
    if (overrides?.length) {
      const byImo = {}, byName = {};
      selectPositionOverrides(overrides).forEach(o => {
        if (o.imo_no != null) byImo[String(o.imo_no)] = o;
        if (o.vessel_name) byName[String(o.vessel_name).trim().toUpperCase()] = o;
      });
      setVessels(prev => prev.map(v => {
        const o = (v.imoNo && byImo[v.imoNo]) || byName[String(v._positionName||v.vessel).toUpperCase()];
        if (!o) return v;
        return applyBrokerOverride(v,o);
      }));
    }
  } catch(e) { console.error("vessel_overrides load:",e); }
  setPositionsReady(true);
}
  // Positions 2 is loaded only on demand. The external feed is never written to.
  // The IT feed currently lacks updated_at/last_update_spotship; file_date is authoritative.
  const loadCopyPositions=useCallback((force=false)=>{
    if(copyInFlight.current){
      const pending=copyInFlight.current;
      return (force||!copyLoadedAt.current)?pending.then(()=>loadCopyPositions(force)):pending;
    }
    if(!force&&Date.now()-copyLoadedAt.current<10*60*1000)return Promise.resolve();
    const generation=copyGeneration.current;
    const load=async()=>{
      setCopyBusy(true);setCopyError("");
      try{
        const readAll=async(table,columns,orderField,tieField)=>{
          const rows=[];
          for(let start=0;;start+=500){
            const {data,error}=await supabase.from(table).select(columns)
              .order(orderField,{ascending:true,nullsFirst:false}).order(tieField,{ascending:true,nullsFirst:false}).range(start,start+499);
            if(error)throw error;
            rows.push(...(data||[]));
            if(!data||data.length<500)break;
          }
          return rows;
        };
        const [combined,manual,overrides,latest]=await Promise.all([
          readAll("positions_latest_copy","*","imo_no","vessel_name"),
          readAll("positions","vessel_name,imo_no,coating,spec","vessel_name","id"),
          readAll("vessel_overrides","*","updated_at","id"),
          supabase.from("positions_external_copy").select("file_date").order("file_date",{ascending:false,nullsFirst:false}).limit(1),
        ]);
        if(latest.error)throw latest.error;
        if(!latest.data?.length)throw new Error("No rows returned from positions_external_copy. Check table SELECT access / RLS.");
        const byImo=new Map(),byName=new Map();
        selectPositionOverrides(overrides).forEach(o=>{
          if(o.imo_no!=null)byImo.set(String(o.imo_no),o);
          if(o.vessel_name)byName.set(String(o.vessel_name).trim().toUpperCase(),o);
        });
        const manualCoating=coatingIndex(manual),previousCoating=coatingIndex(copyVesselsRef.current);
        const next=dedupePositions(combined.filter(r=>r.vessel_name).map(mapBrokerPosition)).map(v=>{
          const base=resolvePositionCoating(v,manualCoating(v),previousCoating(v));
          const o=(v.imoNo&&byImo.get(v.imoNo))||byName.get(String(v._positionName||v.vessel||"").trim().toUpperCase());
          return applyCopyOverride(base,o);
        });
        if(copyGeneration.current!==generation)return;
        setCopyRows(next);setCopyPositionsReady(true);
        setCopyFileDate(latest.data[0]?.file_date||null);
        copyLoadedAt.current=Date.now();
      }catch(e){console.error("Positions 2 feed:",e);setCopyError(e?.message||String(e));}
      finally{setCopyBusy(false);copyInFlight.current=null;}
    };
    copyInFlight.current=load();return copyInFlight.current;
  },[setCopyRows]);
  const scheduleCopyRefresh=useCallback(()=>{
    if(!copyActiveRef.current)return;
    clearTimeout(copyRefreshTimer.current);
    copyRefreshTimer.current=setTimeout(()=>{if(copyActiveRef.current)loadCopyPositions(true);},800);
  },[loadCopyPositions]);
  useEffect(()=>()=>clearTimeout(copyRefreshTimer.current),[]);
  async function loadMoreCargoes(){
    // Retained only for the disabled legacy Cargoes tab.
    return;
  }

  const renameV=useCallback(async(oldName,newName,copy=false)=>{const next=String(newName||"").trim().toUpperCase();if(next&&next!==oldName)await updateV(oldName,"displayName",next,copy);},[]);

  // Persist ALL manual vessel edits independently of the external positions feed.
  // Serialize edits per vessel so rapid field changes cannot create duplicate rows.
  const updateV = useCallback(async (name, field, value, copy=false) => {
    const targetRef=copy?copyVesselsRef:vesselsRef;
    const setTarget=copy?setCopyRows:setVessels;
    const vessel = targetRef.current.find(v => v.vessel === name);
    if (!vessel) { alert(`Cannot save ${name}: vessel not found`); return; }
    const actor=positionEditor(getBrokerSession()?.user?.initials);
    const now = new Date().toISOString();
    const positionEdit=["date","openPort","comment"].includes(field);
    const cleanValue = field === "comment" ? String(value ?? "").trim() : value === "" || value === undefined ? null : (field === "coating" ? normalisePositionCoating(value) : value);
    setTarget(prev => {
      const next = prev.map(v => v.vessel !== name ? v : field.includes(".")
        ? {...v, entered_by:positionEdit?(actor||v.entered_by):v.entered_by, ...(positionEdit?{updatedAt:now}:{}), [field.split(".")[0]]:{...(v[field.split(".")[0]]||{}),[field.split(".")[1]]:cleanValue}}
        : {...v, entered_by:positionEdit?(actor||v.entered_by):v.entered_by, ...(positionEdit?{updatedAt:now}:{}), [field]:cleanValue, ...(field === "operator" ? {operatorManual:true} : {})});
      if(!copy)saveV(next);
      return next;
    });

    const fields = {
      subTags:"sub_tags",displayName:"display_name",operator:"operator", tag:"tag", tags:"tags", notes:"note",
      coating:"coating", loa:"loa", beam:"beam", cbm:"cbm",
      dwt:"dwt", built:"built", comment:"comment", openPort:"open_port",
      date:"open_date", "spec.iceClass":"ice_class", "spec.fuel":"fuel",
      "spec.lastCargo":"last_cargo"
    };
    const dbField = fields[field];
    if (!dbField) {
      console.error("No persistent override mapping for",field);
      alert(`The ${field} field cannot be saved yet. Please report this.`);
      return;
    }
    let dbValue = cleanValue;
    if (field === "date" && cleanValue != null) {
      const raw = String(cleanValue).trim();
      const iso = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
      if (iso) dbValue = iso;
      else {
        const m = raw.match(/^(\d{1,2})\s+([a-z]{3})(?:\s+(\d{4}))?$/i);
        const months = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
        const month = m ? months.indexOf(m[2].toLowerCase()) : -1;
        if (month < 0) { alert(`Invalid date: ${raw}. Change not saved.`); return; }
        const year = m[3] ? Number(m[3]) : Number(String(vessel.fileDate || now).slice(0,4));
        const d = new Date(Date.UTC(year,month,Number(m[1])));
        dbValue = d.toISOString().slice(0,10);
      }
    }
    const key = vessel.imoNo ? `imo:${vessel.imoNo}` : `name:${name}`;
    const queued=saveQueueRef.current.has(key);
    const prior = saveQueueRef.current.get(key) || Promise.resolve();
    const task = prior.catch(()=>{}).then(async () => {
      const currentSession=getBrokerSession();if(!currentSession)throw new Error("Please log in again before saving.");
      const endWrite=beginBrokerWrite();
      try{
        let expected=(queued&&ownPositionAcks.current.has(key+":"+dbField)?ownPositionAcks.current.get(key+":"+dbField):vessel._brokerOverrides?.[dbField])??null;
        let result=await brokerRpc("broker_position_patch",{p_token:currentSession.token,p_name:vessel._positionName||name,p_imo:vessel.imoNo||null,p_field:dbField,p_value:dbValue,p_expected:expected});
        while(result?.conflict){
          const overwrite=await chooseBrokerConflict({record:name,field,mine:value,theirs:result.current});
          if(!overwrite){
            ownPositionAcks.current.set(key+":"+dbField,result.current??null);
            const source=mapBrokerPosition(vessel._brokerSource||{});
            setTarget(prev=>prev.map(v=>{
              if(v.vessel!==name)return v;
              const restored=(copy?applyCopyOverride:applyBrokerOverride)({...v,...(field.includes('.')?{spec:{...v.spec,[field.split('.')[1]]:source.spec?.[field.split('.')[1]]}}:{[field]:source[field]})},result.row||{});
              return restored;
            }));
            return;
          }
          expected=result.current;
          result=await brokerRpc("broker_position_patch",{p_token:currentSession.token,p_name:vessel._positionName||name,p_imo:vessel.imoNo||null,p_field:dbField,p_value:dbValue,p_expected:expected});
        }
        ownPositionAcks.current.set(key+":"+dbField,result.row?.[dbField]??null);
        const savedRows=dedupePositions(targetRef.current.map(v=>v.vessel===name?(copy?applyCopyOverride:applyBrokerOverride)(v,result.row||{}):v));targetRef.current=savedRows;setTarget(savedRows);invalidateCopyPositions();
        window.dispatchEvent(new CustomEvent("position-saved",{detail:{name,imo:vessel.imoNo}}));
      }finally{endWrite();}
      console.info("Vessel amendment saved",name,field,dbValue);
    });
    saveQueueRef.current.set(key,task);
    try { await task; }
    catch (e) {
      console.error("CRITICAL: vessel amendment NOT saved",name,field,e);
      alert(`SAVE FAILED for ${name} / ${field}: ${e.message || e}. Do not refresh; copy your changes before leaving.`);
      throw e;
    } finally { if (saveQueueRef.current.get(key) === task) saveQueueRef.current.delete(key); }
  }, []);

  // Cargo edits: optimistic rendering, serialized writes per cell, and safe rollback.
  // Supabase remains authoritative, but the editor never waits for the network to paint.
  const cargoCellQueueRef=useRef(new Map());
  const cargoCellVersionRef=useRef(new Map());
  const updateC=useCallback((id,field,value,sourceRow=null)=>{
    if(["entered_by","added","id"].includes(field))return Promise.resolve(false);
    let currentSession;
    try{currentSession=requireCargoSession().session;}catch(error){alert(error.message);return Promise.resolve(false);}
    const key=String(id)+":"+field;
    // Clearing a cell is an intentional edit. Nullable typed columns need SQL NULL,
    // not an empty string (which Postgres rejects for dates / constrained fields).
    const cleared=value===null||value===undefined||String(value).trim()==="";
    const dbValue=(field==="from"||field==="to")?(cleared?null:toISODate(value))
      :(cleared&&["intelligence","p_and_c"].includes(field)?null:(cleared?"":value));
    const displayValue=(field==="from"||field==="to")?(() => {
      if(!dbValue)return "";
      const dt=new Date(dbValue+"T12:00:00");
      return dt.toLocaleDateString("en-GB",{day:"2-digit",month:"short"});
    })():value;
    const baseRow=cargoesRef.current.find(c=>String(c.id)===String(id))||sourceRow;
    if(!baseRow?._brokerRaw){alert("Cargo is no longer loaded. Search for it again before editing.");return Promise.resolve(false);}
    const previous=baseRow?.[field];
    const version=(cargoCellVersionRef.current.get(key)||0)+1;
    cargoCellVersionRef.current.set(key,version);
    setCargoes(prev=>prev.map(c=>{
      if(String(c.id)!==String(id))return c;
      return {...c,[field]:displayValue};
    }));
    const queued=cargoCellQueueRef.current.has(key);
    const preceding=cargoCellQueueRef.current.get(key)||Promise.resolve();
    const task=preceding.catch(()=>{}).then(async()=>{
      const endWrite=beginBrokerWrite();
      try{
        if(getBrokerSession()?.token!==currentSession.token)throw new Error("Broker session changed. Please retry the edit.");
        let expected=(queued&&ownCargoAcks.current.has(key)?ownCargoAcks.current.get(key):baseRow?._brokerRaw?.[field])??null;
        let result=await brokerRpc("broker_cargo_patch",{p_token:currentSession.token,p_id:String(id),p_field:field,p_value:dbValue,p_expected:expected});
        while(result?.conflict){
          const overwrite=await chooseBrokerConflict({record:baseRow?.vessel||baseRow?.charterer||String(id),field,mine:value,theirs:result.current});
          if(!overwrite){ownCargoAcks.current.set(key,result.current??null);setCargoes(prev=>prev.map(c=>String(c.id)===String(id)?normaliseCargo(result.row):c));publishCargoChanges(result.row?.id!=null?[{eventType:"UPDATE",new:result.row}]:null);return false;}
          expected=result.current;
          result=await brokerRpc("broker_cargo_patch",{p_token:currentSession.token,p_id:String(id),p_field:field,p_value:dbValue,p_expected:expected});
        }
        ownCargoAcks.current.set(key,result.row?.[field]??null);
        setCargoes(prev=>prev.map(c=>String(c.id)===String(id)?{...c,_brokerRaw:result.row}:c));
        publishCargoChanges(result.row?.id!=null?[{eventType:"UPDATE",new:result.row}]:null);
      }catch(error){
        if(cargoCellVersionRef.current.get(key)===version)setCargoes(prev=>prev.map(c=>String(c.id)===String(id)&&c[field]===displayValue?{...c,[field]:previous}:c));
        alert(`Cargo NOT saved (${field}): ${error.message}`);throw error;
      }finally{endWrite();}
      return true;
    });
    cargoCellQueueRef.current.set(key,task);
    task.finally(()=>{if(cargoCellQueueRef.current.get(key)===task)cargoCellQueueRef.current.delete(key);}).catch(()=>{});
    return task;
  },[cargoes]);

  const addVessels = useCallback(async (parsed) => {
    const vdb = window.vesselDB || vesselDB;
    const nowIso = new Date().toISOString();
    let r = { added: 0, updated: 0, total: 0 };

    function extractCoating(text){
      if(!text) return "";
      const t=text.toLowerCase();
      if(t.includes("phenolic")) return "Phenolic";
      if(t.includes("epoxy")) return "Epoxy";
      if(t.includes("zinc silicate")||t.includes("zinc sil")) return "Zinc Silicate";
      if(t.includes("marineline")||t.includes("marine line")) return "Marineline";
      if(t.includes("interline")) return "Interline";
      if(t.includes("uncoated")) return "Uncoated";
      if(t.includes("coated")) return "Coated";
      return "";
    }

    const names = parsed.map(v => String(v.vessel || "").trim()).filter(Boolean);
    const {data: existingRows, error: existingError} = await supabase.from("positions")
      .select("*").in("vessel_name", names);
    if(existingError) {
      console.error("Cannot safely import positions without checking existing rows",existingError);
      throw existingError;
    }
    const existingByName = new Map((existingRows||[]).map(row => [String(row.vessel_name).trim().toUpperCase(),row]));
    const rows = parsed.map(v => {
      const base = enrichV(v, vdb);
      const master = vdb[String(v.vessel || "").toLowerCase().trim()];
      const ev = {...base, coating:firstCoating(v.coating,v.spec?.coated,v.spec?.coating,base.coating,master?.coating_type_2,master?.coating,master?.coated,master?.coating_type)};
      
      // Spec data is already in v.spec from ParsePanel OR look it up in vesselDB
      const vesselKey = ev.vessel?.toUpperCase();
      const dbVessel = vdb[vesselKey?.toLowerCase()];
      
      // Priority: use spec from parsed object first, then fallback to vesselDB
      const spec = {
        ...(dbVessel ? {
          iceClass: dbVessel.ice_class,
          lastCargo: dbVessel.last_cargo,
          segment: dbVessel.segment,
        } : {}),
        ...(v.spec || {}),
      };
      
      console.log("Saving to DB - vessel:", ev.vessel, "spec:", spec);
      
      const previous = existingByName.get(String(ev.vessel||"").trim().toUpperCase());
      const keep = (next, old) => next === null || next === undefined || next === "" ? (old ?? null) : next;
      const coating=firstCoating(v.coating,v.spec?.coated,v.spec?.coating,extractCoating(ev.comment||""),rowCoating(previous),ev.coating,dbVessel?.coating_type_2,dbVessel?.coating,dbVessel?.coated);
      return {
  ...(previous || {}),
  id: previous?.id || uuidv4(),
  vessel_name: ev.vessel,
  imo_no: ev.imoNo || ev.imo_no || previous?.imo_no || null,
  operator: keep(ev.operator, previous?.operator),
  port_name: ev.openPort || null,
  open_date: ev.date || null,
  dwt: keep(ev.dwt, previous?.dwt),
  build_year: keep(ev.built, previous?.build_year),
  overall_length: keep(ev.loa, previous?.overall_length),
  beam: keep(ev.beam, previous?.beam),
  cbm: keep(ev.cbm, previous?.cbm),
  coating: coating||null,
  details: keep(ev.comment, previous?.details),
  file_date: nowIso,
  updated_at_manual: previous?.updated_at_manual || nowIso,
  updated_at: nowIso,
  spec: {...(previous?.spec || {}), ...Object.fromEntries(Object.entries(spec).filter(([,val]) => val !== null && val !== undefined && val !== "")), ...(coating?{coated:coating}:{})},
};
    });

    const session = getBrokerSession();
    if (!session?.token) throw new Error("Please log in again before importing positions.");
    const result = await brokerRpc("broker_position_import", {p_token:session.token,p_rows:rows});
    const saved = (result.rows || []).map(row=>({...row,source:"manual"}));
    invalidateCopyPositions();
    const before = vesselsRef.current;
    const parsedCoatings=coatingIndex(rows);
    const next = mergeVessels(before, saved.map(row => ({...resolvePositionCoating(mapBrokerPosition(row),parsedCoatings(row),null,vdb), operatorManual:row.operatorManual, entered_by:row.entered_by})), vdb);
    const byName = new Map(saved.map(row=>[String(row.vessel_name).trim().toUpperCase(),row]));
    const final = next.map(v=>{const row=byName.get(String(v._positionName||v.vessel).trim().toUpperCase());return row?applyBrokerOverride({...v,operator:row.operator,entered_by:row.entered_by,operatorManual:row.operatorManual,source:"manual",_brokerSource:row,_brokerSourceUpdatedAt:row.updated_at},v._brokerOverrides):v;});
    vesselsRef.current=final;
    setVessels(final);
    saveV(final);
    setTimeout(()=>saveSnapshot(final),100);
    r={added:result.added,updated:result.updated,total:final.length};
    return r;
  }, [vesselDB, saveV, saveSnapshot]);

  // Bridge Fleet's batch import to the existing Positions save handler.
  useEffect(() => {
    window.steemAddFleetPositions = addVessels;
    return () => { if (window.steemAddFleetPositions === addVessels) delete window.steemAddFleetPositions; };
  }, [addVessels]);

  const addCargoes=useCallback(async(parsed)=>{
    const {initials}=requireCargoSession();
    const importTime=new Date().toISOString();
    const stamped=parsed.map((f,i)=>{
      // Preserve the report date supplied by the parser. Both history filters and
      // the Updated column use added first; the actual import/audit time is separate.
      const reportDate=f.added||f.updated||importTime;
      const added=new Date(reportDate);
      const updated=new Date(f.updated||reportDate);
      if(!Number.isFinite(added.getTime())||!Number.isFinite(updated.getTime()))
        throw new Error("Invalid report date for cargo "+(f.charterer||f.vessel||i+1));
      return {
        ...f,
        entered_by:initials,
        id:f.id||("c_"+Date.now()+"_"+i+"_"+Math.random().toString(36).slice(2,6)),
        added:added.toISOString(),
        updated:updated.toISOString(),
      };
    });
    if(!stamped.length)return 0;
    const rows=stamped.map(c=>({...c,intelligence:c.intelligence||null,from:toISODate(c.from),to:toISODate(c.to)}));
    const {data,error}=await supabase.from("cargoes").insert(rows).select("*");
    if(error||!data?.length){
      const message=error?.message||"Supabase did not confirm any saved cargo rows.";
      console.error("Cargo import NOT saved",error,rows);
      alert("Cargo import NOT saved: "+message);
      throw error||new Error(message);
    }
    const saved=data.map(normaliseCargo);
    setCargoes(prev=>{
      const byId=new Map(prev.map(c=>[String(c.id),c]));
      for(const c of saved)byId.set(String(c.id),c);
      return [...byId.values()];
    });
    publishCargoChanges(data.map(row=>({eventType:"INSERT",new:row})));
    return saved.length;
  },[cargoes]);

  const addV=useCallback(async(v)=>{
    const imo = String(v.imoNo || v.imo_no || "").trim();
    if(imo && !/^\d{7}$/.test(imo)) { alert("IMO number must contain 7 digits."); return; }
    const vessel = String(v.vessel || "").trim();
    if(!vessel) return;
    const localV = enrichV({...v,imoNo:imo || null},vesselDB);
    setVessels(prev=>{
      const idx=prev.findIndex(x=>x.vessel?.toLowerCase()===vessel.toLowerCase());
      const next=idx>=0?prev.map((x,i)=>i===idx?{...x,...localV}:x):[...prev,localV];
      saveV(next);return next;
    });
    const now = new Date().toISOString();
    const row = {
      vessel_name:vessel,
      imo_no:imo || null,
      operator:v.operator || null,
      port_name:v.openPort || null,
      open_date:v.date || null,
      dwt:v.dwt || null,
      coating:v.coating || null,
      details:v.comment || null,
      updated_at:now,
      updated_at_manual:now
    };
    const {error}=await supabase.from("positions").upsert([row],{onConflict:"vessel_name"});
    if(error) console.error("Add vessel error:",error);
    else invalidateCopyPositions();
  },[vesselDB]);
  const addC=useCallback(async(c)=>{
    const {initials}=requireCargoSession();
    const row={...c,
      entered_by:initials,
      id:c.id||("c_"+Date.now()+"_"+Math.random().toString(36).slice(2,6)),
      updated:c.updated||new Date().toISOString(),
      intelligence:c.intelligence||null,
      from:toISODate(c.from),to:toISODate(c.to)
    };
    const {data,error}=await supabase.from("cargoes").insert([row]).select("*");
    if(error||!data?.length){
      const message=error?.message||"Supabase did not confirm the new cargo.";
      console.error("New cargo NOT saved",error,row);
      alert("Cargo NOT saved: "+message);
      throw error||new Error(message);
    }
    const saved=normaliseCargo(data[0]);
    setCargoes(prev=>[saved,...prev.filter(x=>String(x.id)!==String(saved.id))]);
    publishCargoChanges([{eventType:"INSERT",new:data[0]}]);
    if(saved.status==="FIXED"&&saved.vessel&&saved.disch){setVessels(prev=>{const next=prev.map(v=>v.vessel?.toLowerCase()!==saved.vessel.toLowerCase()?v:{...v,openPort:saved.disch});saveV(next);return next;});}
    return saved;
  },[]);
  const delV = useCallback(async(name)=>{
  invalidateCopyPositions();
  setVessels(prev=>{
    const next = name==="__ALL__" ? [] : prev.filter(v => v.vessel !== name);
    saveV(next);
    return next;
  });

  if(name==="__ALL__"){
    const { error } = await supabase
      .from("positions")
      .delete()
      .neq("vessel_name", "__none__");
    if(error) console.error("delV all error:", error);
  } else {
    const { error } = await supabase
      .from("positions")
      .delete()
      .ilike("vessel_name", name);
    if(error) console.error("delV error:", error, name);
  }
},[]);
  const delC=useCallback(async(id)=>{
    // Confirm the deletion first. Preserve the existing delete handler contract.
    const all=id==="__ALLCARGO__";
    const request=supabase.from("cargoes").delete();
    const {error}=await (all?request.neq("id","__none__"):request.eq("id",id));
    if(error)throw new Error(error.message||"Cargo deletion failed");
    setCargoes(prev=>all?[]:prev.filter(c=>String(c.id)!==String(id)));
    publishCargoChanges(all?null:[{eventType:"DELETE",old:{id}}]);
    return true;
  },[]);

  async function liveCargoEvents(events){
    await applyWhenIdle(()=>{
      const next=new Map(cargoesRef.current.map(c=>[String(c.id),c]));
      for(const event of events){
        const row=event.eventType==='DELETE'?event.old:event.new,key=String(row?.id);
        if(event.eventType==='DELETE')next.delete(key);
        else if(row?.id!=null&&next.has(key)){
          const old=next.get(key),a=Date.parse(old._brokerRaw?.changed||old._brokerRaw?.updated||0),b=Date.parse(row.changed||row.updated||0);
          if(!(Number.isFinite(a)&&Number.isFinite(b)&&a>b))next.set(key,normaliseCargo(row));
        }
      }
      const rows=[...next.values()];cargoesRef.current=rows;setCargoes(rows);
      // Unknown/new rows are not appended blindly. Only the active page is
      // revalidated, which also handles changes that enter/leave its filters.
      publishCargoChanges(events);
    });
  }
  async function livePositions(identities){
    invalidateCopyPositions();
    scheduleCopyRefresh();
    const version=Symbol('position-refresh');
    const identityKeys=x=>[x.name&&'name:'+String(x.name).toUpperCase(),x.imo!=null&&'imo:'+String(x.imo)].filter(Boolean);
    const keys=identities.flatMap(identityKeys);keys.forEach(k=>positionRefreshVersion.current.set(k,version));
    const currentIdentity=x=>identityKeys(x).every(k=>!keys.includes(k)||positionRefreshVersion.current.get(k)===version);
    const direct=identities.filter(x=>x.overrideEvent&&vesselsRef.current.some(v=>(x.imo!=null&&String(x.imo)===v.imoNo)||String(x.name).toUpperCase()===String(v._positionName||v.vessel).toUpperCase()));
    if(direct.length)await applyWhenIdle(()=>{
      const next=vesselsRef.current.map(v=>{
        const event=direct.find(x=>(x.imo!=null&&String(x.imo)===v.imoNo)||String(x.name).toUpperCase()===String(v._positionName||v.vessel).toUpperCase())?.overrideEvent;
        if(!event||!currentIdentity({name:v._positionName||v.vessel,imo:v.imoNo}))return v;
        const source=v._brokerSource?mapBrokerPosition(v._brokerSource):v;
        const base=resolvePositionCoating({...source,flag:v.flag},null,v);
        return applyBrokerOverride(base,event.eventType==='DELETE'?null:event.new);
      });vesselsRef.current=dedupePositions(next);setVessels(vesselsRef.current);
    });
    identities=identities.filter(x=>!direct.includes(x));if(!identities.length)return;
    const names=[...new Set(identities.filter(x=>x.imo==null||x.imo==='').map(x=>x.name).filter(Boolean))];
    const imos=[...new Set(identities.map(x=>x.imo!=null?String(x.imo):null).filter(Boolean))];
    const base=[],overrides=[],manualCoatings=[];
    for(let offset=0;offset<Math.max(names.length,imos.length);offset+=50){
      for(const [column,values]of [['vessel_name',names.slice(offset,offset+50)],['imo_no',imos.slice(offset,offset+50)]]){
        if(!values.length)continue;
        const [{data,error},{data:manual,error:manualError},{data:coatings,error:coatingError}]=await Promise.all([
          supabase.from('positions_latest').select('*').in(column,values).limit(1000),
          supabase.from('vessel_overrides').select('*').in(column,values).limit(1000),
          supabase.from('positions').select('vessel_name,imo_no,coating,spec').in(column,values).limit(1000)
        ]);
        if(error||manualError)throw new Error('Position refresh: '+(error||manualError).message);base.push(...(data||[]));overrides.push(...(manual||[]));
        if(coatingError)console.warn("Live manual coating fallback:",coatingError);
        else manualCoatings.push(...(coatings||[]));
      }
    }
    const key=v=>v.imoNo?'imo:'+v.imoNo:'name:'+String(v._positionName||v.vessel||'').toUpperCase();
    const byImo=new Map(),byName=new Map();
    selectPositionOverrides(overrides).forEach(o=>{if(o.imo_no!=null)byImo.set(String(o.imo_no),o);if(o.vessel_name)byName.set(String(o.vessel_name).toUpperCase(),o);});
    const manual=coatingIndex(manualCoatings),previous=coatingIndex(vesselsRef.current);
    const mapped=new Map(dedupePositions(base.map(mapBrokerPosition)).map(v=>{
      const enriched=resolvePositionCoating(v,manual(v),previous(v));
      return [key(v),applyBrokerOverride(enriched,(v.imoNo&&byImo.get(v.imoNo))||byName.get(String(v._positionName||v.vessel).toUpperCase()))];
    }));
    await applyWhenIdle(()=>{
      const matching=v=>identities.some(x=>(x.imo!=null&&String(x.imo)===v.imoNo)||(x.name&&String(x.name).toUpperCase()===String(v._positionName||v.vessel).toUpperCase()));
      const next=[];
      for(const v of vesselsRef.current){if(!matching(v)||!currentIdentity({name:v._positionName||v.vessel,imo:v.imoNo})){next.push(v);mapped.delete(key(v));continue;}const replacement=mapped.get(key(v));if(replacement){next.push(replacement);mapped.delete(key(v));}}
      next.push(...[...mapped.values()].filter(v=>currentIdentity({name:v._positionName||v.vessel,imo:v.imoNo})));vesselsRef.current=dedupePositions(next);setVessels(vesselsRef.current);
    });
  }
  async function brokerReconcile(){
    await initialRead.current;
    // No full cargo metadata scan on login, tab visibility or reconnect.
    // Active Cargoes pages revalidate; optional legacy snapshots become stale.
    publishCargoChanges();
    const catchupStarted=new Date().toISOString();
    const changed=async(table,column)=>{
      const all=[];for(let offset=0;;offset+=500){
        const {data,error}=await supabase.from(table).select('vessel_name,'+column).gte(column,positionSyncSince.current).order(column,{ascending:true}).order('vessel_name',{ascending:true}).range(offset,offset+499);
        if(error)throw new Error(table+' catch-up: '+error.message);
        all.push(...(data||[]));if(!data||data.length<500)break;
      }return all;
    };
    // Query changed base records, never repeatedly sort/page the unified view.
    const [manual,external,om]=await Promise.all([changed('positions','updated_at'),changed('positions_external','last_update_spotship'),changed('vessel_overrides','updated_at')]);
    const changes=new Map();
    for(const row of [...manual,...external,...om])if(row.vessel_name)changes.set(row.vessel_name,{name:row.vessel_name});
    if(changes.size)await livePositions([...changes.values()]);
    positionSyncSince.current=new Date(Date.parse(catchupStarted)-60000).toISOString();
  }

  useBrokerLiveData(liveCargoEvents,livePositions,brokerReconcile);

  useEffect(()=>{const refresh=()=>fetchPositions();window.addEventListener("position-subtags-seeded",refresh);return()=>window.removeEventListener("position-subtags-seeded",refresh);},[]);

  const copyUpdateV=useCallback((name,field,value)=>updateV(name,field,value,true),[updateV]);
  const copyRenameV=useCallback((oldName,newName)=>renameV(oldName,newName,true),[renameV]);
  const copyAddVessels=useCallback(async parsed=>{const r=await addVessels(parsed);await loadCopyPositions(true);return {...r,total:copyVesselsRef.current.length};},[addVessels,loadCopyPositions]);
  const copyAddV=useCallback(async v=>{await addV(v);await loadCopyPositions(true);},[addV,loadCopyPositions]);
  const copyDelV=useCallback(async name=>{await delV(name);await loadCopyPositions(true);},[delV,loadCopyPositions]);
  const displayCopyVessels=useMemo(()=>copyVessels.map(v=>({...v,date:positionDateDisplay(v.date),coating:normalisePositionCoating(v.coating)})),[copyVessels]);
  const displayVessels=useMemo(()=>vessels.map(v=>{const date=positionDateDisplay(v.date);const coating=normalisePositionCoating(v.coating);return date===v.date&&coating===v.coating?v:{...v,date,coating};}),[vessels]);
  const props={externalPositionsFileDate,positionsReady,vessels:displayVessels,copyVessels:displayCopyVessels,copyPositionsReady,copyFileDate,copyBusy,copyError,onLoadCopyPositions:loadCopyPositions,onCopyActiveChange:setCopyActive,onCopyUpdateV:copyUpdateV,onCopyRenameV:copyRenameV,onCopyAddVessels:copyAddVessels,onCopyAddV:copyAddV,onCopyDelV:copyDelV,cargoes,cargoTotal,onCargoRows,onCargoTotal:setCargoTotal,onUpdateV:updateV,onRenameV:renameV,onUpdateC:updateC,onAddVessels:addVessels,onAddCargoes:addCargoes,onAddV:addV,onAddC:addC,onDelV:delV,onDelC:delC,hasMore,onLoadMore:loadMoreCargoes,onCargoSearch,vesselDBLoaded,vesselDBLoading,onLoadVesselDB:loadVesselDB};
  return <DesktopApp {...props}/>;
}

