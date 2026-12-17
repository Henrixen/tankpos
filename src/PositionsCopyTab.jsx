import React, { useEffect, useMemo, useRef, useState, Suspense } from "react";
import { C } from "./constants";
import { supabase } from "./supabaseclient";
import { mapBrokerPosition } from "./brokerData";
import { classifyRegion, isOpenPPT, toTCase } from "./utils";

const AISMap = React.lazy(() => import("./AISMap"));
const TABLE = "positions_external_copy";
const PAGE_SIZE = 100;
const BATCH_SIZE = 500;
const CACHE_MS = 60 * 60 * 1000;
const cache = new Map();
const text = value => Array.isArray(value) ? value.join(", ") : String(value ?? "");
const keyOf = value => text(value).trim().toUpperCase();
const dateMs = value => { const t = Date.parse(value); return Number.isFinite(t) ? t : -Infinity; };
const flagOf = r => r.flag || r.flag_name || r.flag_state || "";
const size = value => {
  const s = text(value).trim().replace(/\s/g, "").replace(/,/g, "");
  if (!s) return null;
  const hit = s.match(/^(\d+(?:\.\d+)?)k$/i);
  const n = hit ? Number(hit[1]) * 1000 : Number(s);
  return Number.isFinite(n) ? n : null;
};
const fullSize = value => size(value) == null ? text(value) : Math.round(size(value)).toLocaleString("en-GB").replace(/,/g, " ");
const fmtDate = value => {
  if (!value || !Number.isFinite(dateMs(value))) return text(value);
  return new Date(value).toLocaleString("en-GB", {day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"UTC"}) + " UTC";
};
const coating = v => ({ "STAINLESS STEEL":"STST", "STAINLESS":"STST", "MARINELINE":"ML" }[keyOf(v)] || text(v));
const getIdentity = r => /^\d{7}$/.test(text(r.imo_no).trim()) ? "imo:"+text(r.imo_no).trim() : keyOf(r.vessel_name || r.vessel) ? "name:"+keyOf(r.vessel_name || r.vessel) : "";
function toPosition(r) {
  const v = mapBrokerPosition({...r, vessel_name:r.vessel_name || r.vessel, operator:r.operator || r.commercial_operator, port_name:r.port_name || r.open_port, details:r.details ?? r.comment, build_year:r.build_year ?? r.built, overall_length:r.overall_length ?? r.loa});
  return {
    ...v, _brokerSource:r, key:getIdentity(r), vessel:v.vessel || text(r.vessel_name),
    flag:flagOf(r), coating:coating(v.coating),
    region:classifyRegion(text(v.openPort)) || "",
    fileDate:r.file_date || null,
    updatedAt:r.file_date || null,
    entered_by:null,
  };
}
function latestPositions(rows) {
  const unique = new Map();
  for (const r of rows) {
    const key = getIdentity(r);
    if (!key) continue;
    const prev = unique.get(key);
    if (!prev || dateMs(r.file_date) > dateMs(prev.file_date) ||
        (dateMs(r.file_date) === dateMs(prev.file_date) && keyOf(r.most_recent) === "YES" && keyOf(prev.most_recent) !== "YES")) {
      unique.set(key,r);
    }
  }
  return [...unique.values()].map(toPosition);
}
async function readFeed(mode, signal) {
  const rows = [];
  for(let start=0;;start+=BATCH_SIZE){
    let query = supabase.from(TABLE).select("*");
    if(mode==="marked") query = query.eq("most_recent","Yes");
    const {data,error} = await query.order("file_date",{ascending:false,nullsFirst:false})
      .order("id",{ascending:false}).range(start,start+BATCH_SIZE-1).abortSignal(signal);
    if(error) throw error;
    if(!Array.isArray(data)) throw new Error("No valid feed response.");
    rows.push(...data);
    if(data.length < BATCH_SIZE) break;
  }
  return {rows:latestPositions(rows), count:rows.length, loadedAt:Date.now()};
}
const columns = [
  ["operator","Operator",140],["vessel","Vessel",145],["ais","",25],["built","Built",58],
  ["dwt","DWT",78],["cbm","CBM",78],["coating","Coating",76],["loa","LOA",59],
  ["beam","Beam",56],["flag","Flag",75],["date","Date",80],["openPort","Open Port",145],
  ["comment","Comment",230],["fileDate","Updated (UTC)",142],["tag","Tag",80],
];
const initialFilters = {operator:"",superRegion:"",segment:"",coating:"",region:"",flag:"",tag:"",minDwt:"",maxDwt:"",minBuilt:"",maxBuilt:"",from:"",to:""};
const panel = {background:C.bg2,border:"1px solid "+C.bd,borderRadius:6,padding:10,minWidth:0};
const control = {background:C.bg3,border:"1px solid "+C.bd,color:C.tx,borderRadius:4,padding:"6px 8px",fontSize:11,fontFamily:"inherit",minWidth:0};
const button = {...control,cursor:"pointer",whiteSpace:"nowrap"};
const labelStyle = {display:"flex",flexDirection:"column",gap:4,fontSize:10,color:C.dim, minWidth:110,flex:"1 1 110px"};
const compact = {fontSize:11,color:C.faint};
const dataCell = {padding:"5px 8px",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis",borderBottom:"1px solid rgba(255,255,255,.035)",fontSize:11};
function openDateIso(v) {
  const raw = text(v._brokerSource?.open_date).trim();
  const iso = raw.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  return iso || (Number.isFinite(dateMs(raw)) && /\d{4}/.test(raw) ? new Date(raw).toISOString().slice(0,10) : "");
}
function compare(a,b,key){
  if(["dwt","cbm","built","loa","beam"].includes(key)){
    const x=size(a[key]), y=size(b[key]);
    if(x!=null && y!=null) return x-y;
  }
  if(key==="fileDate") return (dateMs(a[key])===dateMs(b[key]) ? 0 : dateMs(a[key])>dateMs(b[key]) ? 1 : -1);
  if(key==="date") return openDateIso(a).localeCompare(openDateIso(b));
  return text(a[key]).localeCompare(text(b[key]),undefined,{numeric:true,sensitivity:"base"});
}
export default function PositionsCopyTab({mobile=false}){
  const [mode,setMode] = useState("marked");
  const [result,setResult] = useState(()=>cache.get("marked") || null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [refresh,setRefresh] = useState(0);
  const bypass = useRef(false);
  const [search,setSearch] = useState("");
  const [filters,setFilters] = useState(initialFilters);
  const [sort,setSort] = useState({key:"fileDate",dir:-1});
  const [page,setPage] = useState(1);
  const [selected,setSelected] = useState(null);
  const [aisNames,setAisNames] = useState(new Set());
  const [copyStatus,setCopyStatus] = useState("");

  useEffect(()=>{
    let alive=true; const controller=new AbortController();
    const hit=cache.get(mode);
    const force=bypass.current; bypass.current=false;
    setError("");
    setResult(hit || null);
    if(!force && hit && Date.now()-hit.loadedAt < CACHE_MS){setBusy(false);return ()=>controller.abort();}
    setBusy(true);
    readFeed(mode,controller.signal).then(value=>{
      if(!alive)return;
      cache.set(mode,value);setResult(value);setBusy(false);
    }).catch(e=>{if(alive){setError(e?.message || "Unable to read external positions.");setBusy(false);}});
    return ()=>{alive=false;controller.abort();};
  },[mode,refresh]);

  const vessels = result?.rows || [];
  const options = useMemo(()=>Object.fromEntries(["operator","superRegion","segment","coating","region","flag","tag"].map(k=>[
    k,[...new Set(vessels.map(v=>text(v[k]).trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b))
  ])),[vessels]);
  const filtered=useMemo(()=>{
    const terms=search.toLowerCase().split(/[+,]/).map(s=>s.trim()).filter(Boolean);
    return vessels.filter(v=>{
      const haystack=[v.vessel,v.imoNo,v.operator,v.openPort,v.comment,v.date,v.dwt,v.cbm,v.coating,v.flag,v.superRegion,v.segment,v.region,v.tag].map(text).join(" ").toLowerCase();
      if(!terms.every(t=>haystack.includes(t)))return false;
      for(const k of ["operator","superRegion","segment","coating","region","flag","tag"])if(filters[k] && text(v[k]).trim()!==filters[k])return false;
      const dwt=size(v.dwt),built=size(v.built);
      if(filters.minDwt!=="" && (dwt==null || dwt<Number(filters.minDwt)))return false;
      if(filters.maxDwt!=="" && (dwt==null || dwt>Number(filters.maxDwt)))return false;
      if(filters.minBuilt!=="" && (built==null || built<Number(filters.minBuilt)))return false;
      if(filters.maxBuilt!=="" && (built==null || built>Number(filters.maxBuilt)))return false;
      const iso=openDateIso(v);
      if(filters.from && (!iso || iso<filters.from))return false;
      if(filters.to && (!iso || iso>filters.to))return false;
      return true;
    }).sort((a,b)=>sort.dir*compare(a,b,sort.key));
  },[vessels,search,filters,sort]);
  const pageCount=Math.max(1,Math.ceil(filtered.length/PAGE_SIZE));
  const safePage=Math.min(page,pageCount);
  const current=filtered.slice((safePage-1)*PAGE_SIZE,safePage*PAGE_SIZE);
  const activeVessel=vessels.find(v=>v.key===selected);
  const setFilter=(key,value)=>{setFilters(prev=>({...prev,[key]:value}));setPage(1);};
  const reset=()=>{setSearch("");setFilters({...initialFilters});setPage(1);};
  const selectMode=e=>{setMode(e.target.value);setPage(1);setSelected(null);setFilters({...initialFilters});setSearch("");setResult(cache.get(e.target.value)||null);};
  const newest=vessels.reduce((a,v)=>dateMs(v.fileDate)>dateMs(a)?v.fileDate:a,null);
  const sortBy=key=>{setSort(s=>({key,dir:s.key===key?-s.dir:1}));setPage(1);};
  const val=(v,k)=>k==="vessel"?toTCase(v.vessel):k==="fileDate"?fmtDate(v.fileDate):["dwt","cbm"].includes(k)?fullSize(v[k]):text(v[k]);
  async function copyRows(){
    const cols=columns.filter(([k])=>k!=="ais");
    const clean=s=>text(s).replace(/[\t\r\n]/g," ");
    const contents=[cols.map(([,label])=>label).join("\t"),...filtered.map(v=>cols.map(([k])=>clean(val(v,k))).join("\t"))].join("\n");
    try{await navigator.clipboard.writeText(contents);setCopyStatus("Copied "+filtered.length+" positions");}
    catch{setCopyStatus("Clipboard unavailable");}
  }
  return <div style={{display:"flex",flexDirection:"column",gap:10,fontFamily:"inherit"}}>
    <div style={{...panel,display:"flex",flexWrap:"wrap",alignItems:"center",gap:9}}>
      <strong style={{color:"#43e97b",fontSize:13}}>Positions 2</strong>
      <span style={{...compact,color:"#9fc3f5"}}>IT feed · Read only</span>
      <span style={compact}>Latest file: {newest?fmtDate(newest):"—"}</span>
      <span style={{flex:1}}/>
      <label style={{...compact,display:"flex",alignItems:"center",gap:6}}>Feed view
        <select value={mode} onChange={selectMode} disabled={busy} style={control}>
          <option value="marked">Most recent (IT flag)</option>
          <option value="all">Latest per vessel (all records)</option>
        </select>
      </label>
      <button style={{...button,color:"#43e97b"}} disabled={busy} onClick={()=>{bypass.current=true;setRefresh(n=>n+1);}}>{busy?"Loading…":"↻ Refresh"}</button>
    </div>
    {mode==="marked"&&<div style={{...compact,padding:"0 2px"}}>Only rows marked Most Recent = Yes by IT. Use Latest per vessel if the feed flag omits vessels.</div>}
    {error&&<div role="alert" style={{...panel,color:"#ff8181",fontSize:12}}>Could not read {TABLE}: {error}{result?" — showing the last successful result.":""}</div>}
    <div style={{display:"flex",gap:10,flexDirection:mobile?"column":"row",alignItems:"stretch"}}>
      <div style={{...panel,flex:1,display:"flex",flexDirection:"column",gap:10}}>
        <div style={{display:"flex",alignItems:"center",gap:8}}>
          <input aria-label="Search positions" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}} placeholder="Search vessel, IMO, operator, port, cargo…" style={{...control,flex:1}}/>
          <button style={button} onClick={reset}>Clear filters</button>
        </div>
        <div style={{display:"flex",flexWrap:"wrap",gap:7}}>
          {[["operator","Operator"],["superRegion","Super region"],["region","Region"],["segment","Segment"],["coating","Coating"],["flag","Flag"],["tag","Tag"]].map(([k,label])=>
            <label key={k} style={labelStyle}>{label}<select style={control} value={filters[k]} onChange={e=>setFilter(k,e.target.value)}>
              <option value="">All</option>{options[k].map(o=><option key={o} value={o}>{o}</option>)}
            </select></label>
          )}
          {[["minDwt","DWT min"],["maxDwt","DWT max"],["minBuilt","Built from"],["maxBuilt","Built to"]].map(([k,label])=><label key={k} style={labelStyle}>{label}<input type="number" min="0" style={control} value={filters[k]} onChange={e=>setFilter(k,e.target.value)}/></label>)}
          {[["from","Open from"],["to","Open to"]].map(([k,label])=><label key={k} style={labelStyle}>{label}<input type="date" style={control} value={filters[k]} onChange={e=>setFilter(k,e.target.value)}/></label>)}
        </div>
        <div style={{...compact,display:"flex",gap:10,flexWrap:"wrap",alignItems:"center"}}>
          <span>{filtered.length.toLocaleString("en-GB")} / {vessels.length.toLocaleString("en-GB")} vessels</span>
          <span>{result?result.count.toLocaleString("en-GB")+" feed records read":"No feed loaded"}</span>
          {result&&<span>Fetched {fmtDate(result.loadedAt?new Date(result.loadedAt).toISOString():null)}</span>}
        </div>
      </div>
      {activeVessel&&<div style={{...panel,flex:"1 1 380px",minWidth:0,height:300,display:"flex",flexDirection:"column",gap:6}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",fontSize:12,color:"#79c0ff"}}>
          <strong>{toTCase(activeVessel.vessel)} · IMO {activeVessel.imoNo||"—"}</strong>
          <button style={button} onClick={()=>setSelected(null)}>Close</button>
        </div>
        <div style={{flex:1,minHeight:0,overflow:"hidden"}}>
          <Suspense fallback={<span style={compact}>Loading AIS map…</span>}><AISMap selectedVessels={[activeVessel]} vessels={[activeVessel]} onAisVesselsChange={setAisNames}/></Suspense>
        </div>
      </div>}
    </div>
    <div style={{...panel,padding:0,overflow:"hidden"}}>
      <div style={{padding:"8px 10px",display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
        <strong style={{fontSize:12,color:C.blue}}>Vessel positions</strong>
        <span style={compact}>{busy?"Refreshing feed…":activeVessel?"Selected: "+toTCase(activeVessel.vessel):"Click a vessel for AIS"}</span>
        <span style={{flex:1}}/>
        <button style={button} disabled={!filtered.length} onClick={copyRows}>Copy filtered</button>
        {copyStatus&&<span role="status" style={compact}>{copyStatus}</span>}
      </div>
      <div style={{overflowX:"auto"}}>
        <table style={{width:"100%",minWidth:1450,borderCollapse:"collapse",tableLayout:"fixed",fontFamily:"inherit"}}>
          <colgroup>{columns.map(([k,,w])=><col key={k} style={{width:w}}/>)}</colgroup>
          <thead><tr>{columns.map(([k,label])=><th key={k} style={{...dataCell,textAlign:"left",background:C.bg3,color:C.dim,cursor:k==="ais"?"default":"pointer"}}>
            {k==="ais"?"AIS":<button style={{background:"transparent",border:0,padding:0,color:"inherit",fontSize:11,fontWeight:700,cursor:"pointer"}} onClick={()=>sortBy(k)}>{label}{sort.key===k?(sort.dir>0?" ↑":" ↓"):""}</button>}
          </th>)}</tr></thead>
          <tbody>{current.map((v,i)=><tr key={v.key} onClick={()=>setSelected(k=>k===v.key?null:v.key)} style={{cursor:"pointer",background:selected===v.key?"#203b59":i%2?"#111d2e":"#0d1727"}}>
            {columns.map(([k])=>k==="ais"?<td key={k} style={{...dataCell,textAlign:"center"}}><span title={aisNames.has(keyOf(v.vessel))?"AIS loaded":"AIS not loaded"} style={{display:"inline-block",width:6,height:6,borderRadius:"50%",background:aisNames.has(keyOf(v.vessel))?"#43e97b":"rgba(120,160,220,.2)"}}/></td>:
              <td key={k} title={k==="vessel"?v.vessel+" · IMO "+(v.imoNo||"—"):val(v,k)} style={{...dataCell,color:k==="vessel"||k==="date"?isOpenPPT(v.date)?"#a8e6a3":"#79c0ff":k==="openPort"?"#79c0ff":C.dim,fontWeight:k==="vessel"?700:400}}>
                {k==="vessel"?<button onClick={e=>{e.stopPropagation();setSelected(x=>x===v.key?null:v.key);}} style={{background:"transparent",border:0,padding:0,color:"inherit",font:"inherit",cursor:"pointer",textAlign:"left"}}>{val(v,k)}</button>:val(v,k)}
              </td>)}
          </tr>)}
          {!current.length&&<tr><td colSpan={columns.length} style={{padding:18,textAlign:"center",color:C.faint,fontSize:12}}>{busy?"Loading IT feed…":error&&!result?"No data loaded.": "No matching positions."}</td></tr>}</tbody>
        </table>
      </div>
      <div style={{padding:9,display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,flexWrap:"wrap"}}>
        <span style={compact}>{filtered.length?(safePage-1)*PAGE_SIZE+1:0}–{Math.min(safePage*PAGE_SIZE,filtered.length)} of {filtered.length}</span>
        <div style={{display:"flex",gap:7,alignItems:"center"}}>
          <button style={button} disabled={safePage<=1} onClick={()=>setPage(1)}>First</button>
          <button style={button} disabled={safePage<=1} onClick={()=>setPage(safePage-1)}>‹ Prev</button>
          <span style={compact}>{safePage} / {pageCount}</span>
          <button style={button} disabled={safePage>=pageCount} onClick={()=>setPage(safePage+1)}>Next ›</button>
          <button style={button} disabled={safePage>=pageCount} onClick={()=>setPage(pageCount)}>Last</button>
        </div>
      </div>
    </div>
  </div>;
}
