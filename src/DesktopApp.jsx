// A plain query is a phrase; + and comma require every term across row values.
function brokerSearchTerms(query){return String(query??"").normalize("NFKC").toLowerCase().split(/[+,]/).map(s=>s.trim().replace(/^["'](.*)["']$/, "$1").replace(/\s+/g," ")).filter(Boolean);}
function brokerMatchesSearch(row,terms){
 if(!terms.length)return true;
 const values=[];const collect=v=>{if(v==null)return;if(typeof v==="object"){Object.values(v).forEach(collect);return;}values.push(String(v).normalize("NFKC").toLowerCase().replace(/\s+/g," "));};collect(row);
 return terms.every(term=>values.some(value=>value.includes(term)));
}
import React, { useState, useEffect, useCallback, useRef, useMemo, Suspense } from "react";
import mapboxgl from "mapbox-gl";
import {SEA_REGION_KEY,readMaritimeRegions,normalizeMaritimeRegions,maritimePortMatches} from "./maritimeRegions";
import "mapbox-gl/dist/mapbox-gl.css";
import { C, OP_COLORS, isMobile } from "./constants";
import { toTCase, fmtN, isOpenPPT, classifyRegion, daysBetween, normaliseQty, fmtDateShort, fmtFreight, calcVoyage, calcEuEts } from "./utils";
import { loadHistory } from "./supabaseHelpers";
import { supabase } from "./supabaseclient";
import {fetchAllCargoes,useCargoHistorySnapshot,useCargoRevision} from "./cargoQueries";
import {PositionSubTags,matchLegacyInterUKC,useSeedPositionSubTags} from "./PositionSubTags";
import {PositionHistory,positionEditor,positionIMO} from "./PositionHistory";
import {brokerLogin,useBrokerActivity,useWorkspacePreferences,BrokerActivity,BrokerConflictDialog,personalCacheGet,personalCacheSet,personalCacheRemove} from "./BrokerWorkspace";

// Every component lazy-loaded to fully break circular dependency chains
const EC             = React.lazy(()=>import("./EC"));
const ParsePanel     = React.lazy(()=>import("./ParsePanel"));
const AskAIStrip     = React.lazy(()=>import("./AIAsk").then(m=>({default:m.AskAIStrip})));
const RateMatrix     = React.lazy(()=>import("./RateMatrix").then(m=>({default:m.RateMatrix})));
const RateMatrixCard = React.lazy(()=>import("./RateMatrix").then(m=>({default:m.RateMatrixCard})));
const RateMatrixBunkerInput = React.lazy(()=>import("./RateMatrix").then(m=>({default:m.RateMatrixBunkerInput})));
const FixingTab      = React.lazy(()=>import("./FixingTab"));
const TimeCharterTab = React.lazy(()=>import("./TimeCharterTab"));
const ProjectsTab    = React.lazy(()=>import("./ProjectsTab"));
const TCECalculator  = React.lazy(()=>import("./TCECalculator").then(m=>({default:m.TCECalculator})));
const Dashboard      = React.lazy(()=>import("./Dashboard"));
const ArbMarket      = React.lazy(()=>import("./ArbMarket"));
const OpeningBreakdown = React.lazy(()=>import("./PositionsHelpers").then(m=>({default:m.OpeningBreakdown})));
const FixingWindow   = React.lazy(()=>import("./PositionsHelpers").then(m=>({default:m.FixingWindow})));
const FixingWindowChart = React.lazy(()=>import("./PositionsHelpers").then(m=>({default:m.FixingWindowChart})));
const ExportPanel    = React.lazy(()=>import("./PositionsHelpers").then(m=>({default:m.ExportPanel})));
const IntelVault     = React.lazy(()=>import("./IntelVault"));
const IntelVaultStrip = React.lazy(()=>import("./IntelVault").then(m=>({default:m.IntelVaultStrip})));
const AISMap = React.lazy(()=>import("./AISMap"));

const MatrixTable    = React.lazy(()=>import("./components/ui/MatrixTable"));
const VoyageMatrix   = React.lazy(()=>import("./VoyageMatrix"));
const NotesTab       = React.lazy(()=>import("./NotesTab"));
const CalendarTab    = React.lazy(()=>import("./CalendarTab"));
const SettingsTab    = React.lazy(()=>import("./SettingsTab"));
const ReportsTab     = React.lazy(()=>import("./ReportsTab"));
const FreightMapTab  = React.lazy(()=>import("./FreightMapTab"));
const FreightsTCEHub = React.lazy(()=>import("./FreightsTCEHub"));
const HeaderQuickAccess = React.lazy(()=>import("./HeaderQuickAccess"));
const VesselPopout   = React.lazy(()=>import("./VesselPopout"));
const ClientsTab     = React.lazy(()=>import("./ClientsTab"));
const VesselUploader = React.lazy(()=>import("./VesselUploader"));
const NewbuildsTab   = React.lazy(()=>import("./NewbuildsTab"));
const FleetTab       = React.lazy(()=>import("./FleetTab"));
const OutsidersTab   = React.lazy(()=>import("./OutsidersTab"));
const CargoesTab     = React.lazy(()=>import("./Cargoes"));
const CargoesMaster = React.lazy(()=>import("./CargoesMaster"));

const TabFallback = ()=>null;

const CARGO_INTEL_REGIONS=[
  "ECI","ECSAM-NEB","Med","MED-BSEA","NEA","NWE-BALTIC","RSEA","SEA",
  "USAC-GLAKES","USG-CARIBS","WAF-SAF","WC AMERICAS","WCI-AG"
];


function CargoRegionCell({ value, onSave }) {
  const [editing,setEditing]=React.useState(false);
  const [draft,setDraft]=React.useState("");
  const [active,setActive]=React.useState(0);
  const wrapRef=React.useRef(null);
  const inputRef=React.useRef(null);

  const matches=React.useMemo(()=>{
    const q=(draft||"").trim().toLowerCase();
    if(!q)return CARGO_INTEL_REGIONS;
    const starts=CARGO_INTEL_REGIONS.filter(r=>r.toLowerCase().startsWith(q));
    const contains=CARGO_INTEL_REGIONS.filter(r=>!r.toLowerCase().startsWith(q)&&r.toLowerCase().includes(q));
    return [...starts,...contains];
  },[draft]);

  function begin(e){
    e?.stopPropagation?.();
    setDraft(value||"");
    setActive(0);
    setEditing(true);
    setTimeout(()=>{inputRef.current?.focus();inputRef.current?.select?.();},0);
  }
  function choose(v){
    onSave(v||null);
    setDraft(v||"");
    setEditing(false);
  }
  function commitTyped(){
    const raw=(draft||"").trim();
    if(!raw){choose("");return;}
    const exact=CARGO_INTEL_REGIONS.find(r=>r.toLowerCase()===raw.toLowerCase());
    const prefix=CARGO_INTEL_REGIONS.find(r=>r.toLowerCase().startsWith(raw.toLowerCase()));
    if(exact||prefix) choose(exact||prefix);
    else { setDraft(value||""); setEditing(false); }
  }

  return (
    <td
      ref={wrapRef}
      onClick={!editing?begin:e=>e.stopPropagation()}
      style={{padding:"0 6px",height:34,position:"relative",verticalAlign:"middle",
        color:C.tx,fontSize:12,fontWeight:700,whiteSpace:"nowrap",cursor:"text",borderLeft:"none",borderRight:"none"}}
      title={value||"Click to set region"}
    >
      {!editing ? (
        <span style={{color:value?C.tx:C.faint,fontWeight:700,fontSize:12,textTransform:"uppercase"}}>
          {value||""}
        </span>
      ) : (
        <>
          <input
            ref={inputRef}
            value={draft}
            onChange={e=>{setDraft(e.target.value);setActive(0);}}
            onKeyDown={e=>{
              e.stopPropagation();
              if(e.key==="ArrowDown"){e.preventDefault();setActive(a=>Math.min(a+1,Math.max(0,matches.length-1)));return;}
              if(e.key==="ArrowUp"){e.preventDefault();setActive(a=>Math.max(0,a-1));return;}
              if(e.key==="Enter"||e.key==="Tab"){
                e.preventDefault();
                const raw=(draft||"").trim();
                const exact=CARGO_INTEL_REGIONS.find(r=>r.toLowerCase()===raw.toLowerCase());
                const prefix=CARGO_INTEL_REGIONS.find(r=>r.toLowerCase().startsWith(raw.toLowerCase()));
                choose(exact||matches[active]||prefix||"");
                return;
              }
              if(e.key==="Escape"){e.preventDefault();setDraft(value||"");setEditing(false);}
            }}
            onBlur={()=>setTimeout(()=>{
              if(!wrapRef.current?.contains(document.activeElement))commitTyped();
            },120)}
            style={{width:"100%",height:26,boxSizing:"border-box",background:"#071223",
              border:"1px solid "+C.bd,borderRadius:4,outline:"none",color:C.tx,
              fontFamily:"inherit",fontSize:12,fontWeight:700,padding:"0 6px",textTransform:"uppercase"}}
          />
          {matches.length>0&&(
            <div style={{position:"absolute",left:3,top:"calc(100% - 2px)",zIndex:1000,minWidth:150,
              maxHeight:210,overflowY:"auto",background:"#071223",border:"1px solid "+C.bd,
              borderRadius:5,boxShadow:"0 10px 28px rgba(0,0,0,.55)",padding:"3px"}}>
              {matches.map((r,idx)=>(
                <div key={r}
                  onMouseDown={e=>{e.preventDefault();e.stopPropagation();choose(r);}}
                  style={{padding:"5px 8px",borderRadius:3,cursor:"pointer",fontSize:11,fontWeight:700,
                    color:idx===active?"#ffffff":C.tx,
                    background:idx===active?"rgba(88,166,255,.18)":"transparent",
                    textTransform:"uppercase",whiteSpace:"nowrap"}}>
                  {r}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </td>
  );
}

const NAV_KEY="signal_navigation_config";
const NAV_CLOUD_KEY="navigation_config";
const NAV_ITEMS=[
 ["pos","Positions","#58a6ff","🚢"],["poscopy","Positions 2","#43e97b","🚢"],["cargo2","Cargoes","#faa356","🛢"],["fix","Fixing","#c792ea","◎"],["tcv","Time Charter","#fb923c","◷"],
 ["clients","Clients","#a8e6a3","♟"],["matrix","Matrix","#43e97b","⌗"],["projects","Projects","#4fc3f7","◇"],["tce","TCE","#faa356","∑"],
 ["dash","Dashboard","#43e97b","▦"],["arb","Arb Market","#43e97b","⇄"],["notes","Notes","#f472b6","✎"],["reports","Reports","#6366f1","▤"],["map","Freights | TCE","#10b981","⌁"],
 ["cal","Calendar","#4fc3f7","◫"],["settings","Settings","#94a3b8","⚙"],["vessels","Fleet DB","#38bdf8","▣"],["fleet","Fleet","#2dd4bf","⚓"],["newbuilds","Newbuilds","#fbbf24","△"]
];
function navDefault(){return{mode:"classic",collapsed:false,order:NAV_ITEMS.map(x=>x[0]),hidden:[],groups:[
 {id:"market",label:"Market",tabs:["pos","poscopy","cargo2","fix","tcv","matrix","arb"]},{id:"fleetg",label:"Fleet",tabs:["fleet","newbuilds","vessels"]},
 {id:"tools",label:"Tools",tabs:["projects","tce","map"]},{id:"reporting",label:"Reporting",tabs:["dash","reports"]},
 {id:"workspace",label:"Workspace",tabs:["clients","notes","cal","settings"]}]};}
function navNorm(x){
 const d=navDefault(),valid=new Set(NAV_ITEMS.map(x=>x[0]));
 const order=(Array.isArray(x?.order)?x.order:[]).filter(id=>valid.has(id));d.order.forEach(id=>{if(!order.includes(id))order.push(id)});
 if(!Array.isArray(x?.order)||!x.order.includes("poscopy")){order.splice(order.indexOf("poscopy"),1);order.splice(order.indexOf("pos")+1,0,"poscopy");}
 const groups=(Array.isArray(x?.groups)?x.groups:d.groups).map((g,i)=>({id:String(g.id||"g"+i),label:String(g.label||"Menu"),tabs:(g.tabs||[]).filter(id=>valid.has(id))}));
 if(!groups.some(g=>g.tabs.includes("arb"))){const market=groups.find(g=>g.id==="market");if(market)market.tabs.push("arb");}
 if(!groups.some(g=>g.tabs.includes("poscopy"))){const group=groups.find(g=>g.tabs.includes("pos"));if(group)group.tabs.splice(group.tabs.indexOf("pos")+1,0,"poscopy");}
 const used=new Set(groups.flatMap(g=>g.tabs));const missing=order.filter(id=>!used.has(id));if(missing.length){if(!groups.length)groups.push({id:"other",label:"Other",tabs:[]});groups.at(-1).tabs.push(...missing);}
 return{mode:["classic","grouped","sidebar"].includes(x?.mode)?x.mode:"classic",collapsed:!!x?.collapsed,order,hidden:(x?.hidden||[]).filter(id=>valid.has(id)),groups};
}
function navLoad(){try{return navNorm(JSON.parse(localStorage.getItem(NAV_KEY)||"null"));}catch{return navDefault();}}




// PanelEC — div-based click-to-edit cell for the vessel popout (EC is <td>-only, breaks in flex)
function PanelEC({value,color,placeholder,onSave,displayValue}){
  const [editing,setEditing]=React.useState(false);
  const [draft,setDraft]=React.useState("");
  const ref=React.useRef(null);
  function start(){setDraft(value||"");setEditing(true);setTimeout(()=>{ref.current?.focus();ref.current?.select?.();},15);}
  function commit(){setEditing(false);const t=(draft||"").trim();if(t!==(value||""))onSave?.(t);}
  if(editing)return(
    <input ref={ref} value={draft} onChange={e=>setDraft(e.target.value)} onBlur={commit}
      onKeyDown={e=>{e.stopPropagation();if(e.key==="Enter"){e.preventDefault();commit();}if(e.key==="Escape"){e.preventDefault();setEditing(false);}}}
      placeholder={placeholder||""}
      style={{width:140,background:"#0f1d33",border:"1px solid #2a4a7f",borderRadius:4,color:"#e6edf7",fontSize:12,padding:"2px 6px",outline:"none",fontFamily:"inherit",textAlign:"right"}}/>
  );
  return(
    <span onClick={start} title="Click to edit"
      style={{fontSize:12,color:value?(color||"#e6edf7"):"#4a5a78",cursor:"text",textAlign:"right",maxWidth:150,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
      {displayValue ?? (value||placeholder||"—")}
    </span>
  );
}

// TagCell helpers
const PRESET_TAGS=["AG","CPP","DPP","EX ASIA","MED","PARCEL","TA","UKC","WAF","OUTSIDER EUROPE","SPACE ASIA-EUROPE"];

// DWT display: always full number with space thousands (e.g. 15 212), handling
// raw numbers (15212) and feed "8K"/"26K" strings alike.
function fmtDwtFull(raw){
  if(raw==null||raw==="")return "";
  let n;
  if(typeof raw==="number")n=raw;
  else{
    const s=String(raw).trim().toUpperCase().replace(/\s/g,"");
    if(/^\d+(\.\d+)?K$/.test(s))n=parseFloat(s)*1000;
    else n=parseFloat(s.replace(/[^\d.]/g,""));
  }
  if(!isFinite(n)||n<=0)return String(raw);
  return Math.round(n).toLocaleString("en-US").replace(/,/g," ");
}

// Coating display map — keep full value in DB, show short code in UI
const COATING_DISPLAY={"STAINLESS STEEL":"STST","MARINELINE":"ML","EPOXY":"EPOXY","ZINC":"ZINC"};
function fmtCoating(c){if(!c)return "";const k=String(c).trim().toUpperCase();return COATING_DISPLAY[k]||c;}
function getTagList(){try{const c=JSON.parse(localStorage.getItem("signal_custom_tags")||"[]");return[...new Set([...PRESET_TAGS,...c].map(t=>(t||"").toUpperCase()))].sort();}catch{return PRESET_TAGS.slice();}}
function addCustomTag(t){try{t=(t||"").toUpperCase();const c=JSON.parse(localStorage.getItem("signal_custom_tags")||"[]");if(!c.includes(t)){const next=[...c,t];localStorage.setItem("signal_custom_tags",JSON.stringify(next));pushTagKey("custom_tags",next).catch(e=>console.error("tag push failed:",e));notifyTagsUpdated();}}catch{}}
function getTagScopes(){try{return JSON.parse(localStorage.getItem("signal_tag_scopes")||"{}");}catch{return{};}}
function setTagScope(t,scope){try{const s=getTagScopes();if(scope==="both")delete s[t];else s[t]=scope;localStorage.setItem("signal_tag_scopes",JSON.stringify(s));pushTagKey("tag_scopes",s).catch(e=>console.error("tag push failed:",e));notifyTagsUpdated();}catch{}}
function getTagScope(t){return getTagScopes()[t]||"both";}
function getTagListFor(view){ // view: "cargo" | "position"
  const all=getTagList();
  const scopes=getTagScopes();
  return all.filter(t=>{const s=scopes[t]||"both";return s==="both"||s===view;});
}
function removeCustomTag(t){try{const c=JSON.parse(localStorage.getItem("signal_custom_tags")||"[]");const next=c.filter(x=>x!==t);localStorage.setItem("signal_custom_tags",JSON.stringify(next));pushTagKey("custom_tags",next).catch(e=>console.error("tag push failed:",e));notifyTagsUpdated();}catch{}}
function getTagColors(){try{return JSON.parse(localStorage.getItem("signal_tag_colors")||"{}");} catch{return {};}}
function setTagColor(t,col){try{const c=getTagColors();c[t]=col;localStorage.setItem("signal_tag_colors",JSON.stringify(c));pushTagKey("tag_colors",c).catch(e=>console.error("tag push failed:",e));notifyTagsUpdated();}catch{}}
function removeTagColor(t){try{const c=getTagColors();delete c[t];localStorage.setItem("signal_tag_colors",JSON.stringify(c));pushTagKey("tag_colors",c).catch(e=>console.error("tag push failed:",e));notifyTagsUpdated();}catch{}}
function getTagColor(t){const c=getTagColors();return c[t]||null;}

// ─── Tag catalog sync (Supabase) ───────────────────────────────────────────
// Tags/colors/scopes were previously localStorage-only, so they diverged
// between devices (e.g. a tag colored on one machine showed as uncolored on
// another). localStorage stays as the fast synchronous read cache that all
// the code above uses, but every mutation now also writes through to
// Supabase, and `pullTagsFromCloud` (called once on app load) pulls the
// shared state down and overwrites the local cache so devices converge.
const TAG_SETTINGS_TABLE="tag_settings";
function notifyTagsUpdated(){ try{ window.dispatchEvent(new Event("tags-updated")); }catch{} }
async function pushTagKey(key,value){
  const { error } = await supabase.from(TAG_SETTINGS_TABLE).upsert({key,value,updated_at:new Date().toISOString()},{onConflict:"key"});
  if(error){ console.error("pushTagKey error:",error); throw error; }
}
async function pullTagsFromCloud(){
  try{
    const {data,error}=await supabase.from(TAG_SETTINGS_TABLE).select("key,value");
    if(error||!data) return;
    const byKey={}; data.forEach(r=>{byKey[r.key]=r.value;});
    if(byKey.custom_tags) localStorage.setItem("signal_custom_tags",JSON.stringify(byKey.custom_tags));
    if(byKey.tag_colors)  localStorage.setItem("signal_tag_colors",JSON.stringify(byKey.tag_colors));
    if(byKey.tag_scopes)  localStorage.setItem("signal_tag_scopes",JSON.stringify(byKey.tag_scopes));
    notifyTagsUpdated();
  }catch(e){ console.error("pullTagsFromCloud error:",e); }
}

// TagCell — proper component so useState works in renderRow
const TAG_PALETTE=["#ef4444","#f97316","#eab308","#22c55e","#14b8a6","#3b82f6","#8b5cf6","#ec4899","#f43f5e","#06b6d4"];
function TagCell({cargoId,tag,onUpdateC}){
  const [open,setOpen]=useState(false);
  const [editMode,setEditMode]=useState(null);
  const [colorPick,setColorPick]=useState(null); // tag name being color-edited
  const btnRef=React.useRef(null);
  const [pos,setPos]=useState({top:0,left:0});
  const [tagList,setTagList]=useState(()=>getTagListFor("cargo"));
  const [tagColors,setTagColors]=useState(getTagColors);

  useEffect(()=>{
    const h=()=>{setTagList(getTagListFor("cargo"));setTagColors(getTagColors());};
    window.addEventListener("tags-updated",h);
    return ()=>window.removeEventListener("tags-updated",h);
  },[]);

  function openPick(e){
    e.stopPropagation();
    setTagList(getTagListFor("cargo"));
    setTagColors(getTagColors());
    if(btnRef.current){
      const r=btnRef.current.getBoundingClientRect();
      const rawZoom=parseFloat(getComputedStyle(document.body).zoom||document.body.style.zoom||"1");
      const zoom=Number.isFinite(rawZoom)&&rawZoom>0?rawZoom:1;
      const popWVisual=160*zoom;
      const popHVisual=Math.min(360,72+getTagListFor("cargo").length*27)*zoom;
      const marginVisual=12;

      // Same behaviour as the Positions tag picker: open beside the clicked cell,
      // then clamp to the visible viewport. This stays attached at every app zoom.
      let leftVisual=r.left-popWVisual-6;
      if(leftVisual<marginVisual) leftVisual=r.right+6;
      leftVisual=Math.max(marginVisual,Math.min(leftVisual,window.innerWidth-popWVisual-marginVisual));

      let topVisual=r.top-8;
      topVisual=Math.max(marginVisual,Math.min(topVisual,window.innerHeight-popHVisual-marginVisual));

      setPos({top:topVisual/zoom,left:leftVisual/zoom});
    }
    setOpen(v=>!v);
    setEditMode(null); setColorPick(null);
  }
  function pick(t){onUpdateC(cargoId,"tag",t);setOpen(false);}
  function addNew(val){const t=val.trim();if(!t)return;addCustomTag(t);onUpdateC(cargoId,"tag",t);setTagList(getTagListFor("cargo"));setOpen(false);}
  function delTag(t,e){e.stopPropagation();removeCustomTag(t);setTagList(getTagListFor("cargo"));if(tag===t)onUpdateC(cargoId,"tag","");}
  function renameTag(o,nw){if(!nw.trim()||nw===o)return;removeCustomTag(o);addCustomTag(nw.trim());setTagList(getTagListFor("cargo"));if(tag===o)onUpdateC(cargoId,"tag",nw.trim());setEditMode(null);}
  const cur=tag||"";
  const curCol=cur?getTagColor(cur):null;
  return(
    <td style={{padding:"2px 4px",verticalAlign:"middle",borderBottom:"1px solid rgba(255,255,255,0.035)"}} onClick={e=>e.stopPropagation()}>
      <button ref={btnRef} onClick={openPick}
        style={{background:curCol?curCol+"22":cur?"rgba(88,166,255,0.15)":"transparent",
          border:"1px solid "+(curCol||( cur?"rgba(88,166,255,0.4)":"rgba(88,166,255,0.12)")),
          borderRadius:3,color:curCol||( cur?"#79c0ff":"rgba(120,160,220,0.25)"),
          fontSize:10,fontWeight:cur?700:400,padding:"1px 5px",cursor:"pointer",
          fontFamily:"inherit",whiteSpace:"nowrap",maxWidth:76,overflow:"hidden",textOverflow:"ellipsis"}}>
        {cur||"＋"}
      </button>
      {open&&(
        <>
          <div style={{position:"fixed",inset:0,zIndex:9990}} onClick={()=>setOpen(false)}/>
          <div style={{position:"fixed",top:pos.top,left:pos.left,zIndex:9999,background:"#0a1628",
            border:"1px solid rgba(88,166,255,0.3)",borderRadius:7,padding:"6px",
            boxShadow:"0 8px 28px rgba(0,0,0,0.7)",display:"flex",flexDirection:"column",gap:2,minWidth:150}}>
            {cur&&<button onClick={()=>{onUpdateC(cargoId,"tag","");setOpen(false);}}
              style={{fontSize:10,padding:"2px 6px",borderRadius:3,border:"1px solid rgba(255,107,107,0.3)",
                background:"transparent",color:"rgba(255,107,107,0.6)",cursor:"pointer",
                fontFamily:"inherit",textAlign:"left",marginBottom:2}}>✕ clear</button>}
            {tagList.map(t=>{
              const tCol=tagColors[t]||null;
              return(
                <button key={t} onClick={()=>pick(t)}
                  style={{fontSize:11,padding:"3px 8px",borderRadius:3,textAlign:"left",cursor:"pointer",fontFamily:"inherit",
                    border:"1px solid "+(cur===t?(tCol||"rgba(88,166,255,0.5)"):(tCol?tCol+"55":"rgba(88,166,255,0.12)")),
                    background:cur===t?(tCol?tCol+"33":"rgba(88,166,255,0.2)"):"transparent",
                    color:cur===t?(tCol||"#79c0ff"):(tCol||"rgba(160,200,255,0.7)"),
                    fontWeight:cur===t?700:400}}>
                  {tCol&&<span style={{display:"inline-block",width:7,height:7,borderRadius:"50%",background:tCol,marginRight:5,verticalAlign:"middle"}}/>}
                  {t}
                </button>
              );
            })}
            <input placeholder="New tag + Enter"
              onKeyDown={e=>{if(e.key==="Enter"&&e.target.value.trim()){addNew(e.target.value);e.target.value="";}if(e.key==="Escape")setOpen(false);}}
              style={{fontSize:10,padding:"3px 5px",borderRadius:3,border:"1px solid rgba(88,166,255,0.2)",background:"rgba(8,16,32,0.9)",color:"#cde",fontFamily:"inherit",outline:"none",marginTop:4}}/>
            <div style={{fontSize:9,color:"rgba(88,166,255,0.3)",marginTop:3,textAlign:"center",cursor:"pointer"}}
              onClick={()=>setOpen(false)}>
              Manage tags in Settings →
            </div>
          </div>
        </>
      )}
    </td>
  );
}

function TagCellV({vesselName,tag,onUpdateV}){
  const [open,setOpen]=useState(false);
  const [tagList,setTagList]=useState(()=>getTagListFor("position"));
  const [tagColors,setTagColors]=useState(getTagColors);
  const btnRef=React.useRef(null);
  const [pos,setPos]=useState({top:0,left:0});

  useEffect(()=>{
    const h=()=>{setTagList(getTagListFor("position"));setTagColors(getTagColors());};
    window.addEventListener("tags-updated",h);
    return ()=>window.removeEventListener("tags-updated",h);
  },[]);

  function openPick(e){
    e.stopPropagation();
    setTagList(getTagListFor("position"));
    setTagColors(getTagColors());
    if(btnRef.current){
      const r=btnRef.current.getBoundingClientRect();

      // The app's "Font size" control uses CSS `zoom` on <body>.
      // Fixed-position coordinates are then evaluated in the zoomed body
      // coordinate system, while getBoundingClientRect() is in visual pixels.
      // Convert visual coordinates back into the body's CSS coordinate space.
      const rawZoom=parseFloat(
        getComputedStyle(document.body).zoom ||
        document.body.style.zoom ||
        "1"
      );
      const zoom=Number.isFinite(rawZoom)&&rawZoom>0 ? rawZoom : 1;

      const popWVisual=190*zoom;
      // Estimate the real menu height from the tag count and keep it inside
      // the visible viewport, even when the clicked row is near the bottom.
      const estimatedCssH=Math.min(420,96+getTagListFor("position").length*31);
      const marginVisual=12;
      const popHVisual=Math.min(estimatedCssH*zoom,window.innerHeight-marginVisual*2);

      const viewportW=window.innerWidth;
      const viewportH=window.innerHeight;

      // Prefer opening immediately to the LEFT of the clicked +/tag button.
      // If there is not enough room, open to its right.
      let leftVisual=r.left-popWVisual-6;
      if(leftVisual<marginVisual){
        leftVisual=r.right+6;
      }
      leftVisual=Math.max(
        marginVisual,
        Math.min(leftVisual,viewportW-popWVisual-marginVisual)
      );

      // Keep the top close to the clicked row and clamp vertically.
      let topVisual=r.top-8;
      topVisual=Math.max(
        marginVisual,
        Math.min(topVisual,viewportH-popHVisual-marginVisual)
      );

      setPos({
        top:topVisual/zoom,
        left:leftVisual/zoom
      });
    }
    setOpen(v=>!v);
  }
  function pick(t){onUpdateV(vesselName,"tag",t);setOpen(false);}
  function addNew(val){
    const t=val.trim();
    if(!t)return;
    addCustomTag(t);
    onUpdateV(vesselName,"tag",t);
    setTagList(getTagListFor("position"));
    setOpen(false);
  }

  const cur=tag||"";
  const curCol=cur?getTagColor(cur):null;

  return(
    <td style={{padding:"2px 4px",verticalAlign:"middle",textAlign:"center",borderBottom:"1px solid rgba(255,255,255,0.035)"}} onClick={e=>e.stopPropagation()}>
      <button ref={btnRef} onClick={openPick}
        style={{
          background:curCol?curCol+"22":cur?"rgba(88,166,255,0.15)":"transparent",
          border:"1px solid "+(curCol||(cur?"rgba(88,166,255,0.4)":"rgba(88,166,255,0.12)")),
          borderRadius:3,color:curCol||(cur?"#79c0ff":"rgba(120,160,220,0.25)"),
          fontSize:10,fontWeight:cur?700:400,padding:"1px 5px",cursor:"pointer",
          fontFamily:"inherit",whiteSpace:"nowrap",maxWidth:76,overflow:"hidden",textOverflow:"ellipsis"
        }}>
        {cur?cur.toUpperCase():"＋"}
      </button>

      {open&&(
        <>
          <div style={{position:"fixed",inset:0,zIndex:19990}} onClick={()=>setOpen(false)}/>
          <div style={{
            position:"fixed",top:pos.top,left:pos.left,right:"auto",zIndex:19999,
            background:"#0a1628",border:"1px solid rgba(88,166,255,0.34)",borderRadius:7,
            padding:"6px",boxShadow:"0 10px 32px rgba(0,0,0,0.78)",
            display:"flex",flexDirection:"column",gap:3,width:190,
            maxWidth:"calc(100vw - 20px)",
            // Explicit zoom-aware px height prevents the popup extending below
            // the dashboard. If needed, the menu itself scrolls instead.
            maxHeight:`${Math.max(120,(window.innerHeight/((parseFloat(getComputedStyle(document.body).zoom||document.body.style.zoom||"1")||1))-pos.top-12))}px`,
            overflowY:"auto",overflowX:"hidden"
          }}>
            {cur&&(
              <button onClick={()=>{onUpdateV(vesselName,"tag","");setOpen(false);}}
                style={{fontSize:10.5,padding:"4px 7px",borderRadius:3,border:"1px solid rgba(255,107,107,0.3)",
                  background:"transparent",color:"rgba(255,107,107,0.65)",cursor:"pointer",
                  fontFamily:"inherit",textAlign:"left",marginBottom:2}}>✕ clear</button>
            )}
            {tagList.map(t=>{
              const tCol=tagColors[t]||null;
              return(
                <button key={t} onClick={()=>pick(t)}
                  style={{
                    fontSize:11.5,padding:"4px 7px",borderRadius:4,textAlign:"left",
                    cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap",
                    border:"1px solid "+(cur===t?(tCol||"rgba(88,166,255,0.5)"):(tCol?tCol+"55":"rgba(88,166,255,0.12)")),
                    background:cur===t?(tCol?tCol+"33":"rgba(88,166,255,0.2)"):"transparent",
                    color:cur===t?(tCol||"#79c0ff"):(tCol||"rgba(160,200,255,0.75)"),
                    fontWeight:cur===t?700:400
                  }}>
                  {tCol&&<span style={{display:"inline-block",width:6,height:6,borderRadius:"50%",background:tCol,marginRight:5,verticalAlign:"middle"}}/>}
                  {t}
                </button>
              );
            })}
            <input placeholder="New tag + Enter"
              onKeyDown={e=>{
                if(e.key==="Enter"&&e.target.value.trim()){addNew(e.target.value);e.target.value="";}
                if(e.key==="Escape")setOpen(false);
              }}
              style={{fontSize:11,padding:"5px 7px",borderRadius:3,border:"1px solid rgba(88,166,255,0.2)",
                background:"rgba(8,16,32,0.9)",color:"#cde",fontFamily:"inherit",outline:"none",marginTop:3}}/>
          </div>
        </>
      )}
    </td>
  );
}

// BunkerHeader — bunker input + refresh button for MGO ARA price
// Pre-initialize bunker state from localStorage so RateMatrixBunkerInput gets it on mount
if(!window._bunkerState){
  const stored=localStorage.getItem("signal_bunker_price");
  const p=stored?parseInt(stored):1100;
  window._bunkerState={val:p>0?p:1100,listeners:[]};
}

function BunkerHeader(){
  const [fetching,setFetching]=useState(false);
  const [lastPrice,setLastPrice]=useState(null);
  const [fetchErr,setFetchErr]=useState(null);

  // Load persisted bunker price on mount and push into RateMatrix state
  React.useEffect(()=>{
    const stored=localStorage.getItem("signal_bunker_price");
    if(stored){
      const p=parseInt(stored);
      if(p>0){
        if(!window._bunkerState) window._bunkerState={val:p,listeners:[]};
        window._bunkerState.val=p;
        window._bunkerState.listeners.forEach(cb=>cb(p));
      }
    }
  },[]);

  function pushPrice(price){
    setLastPrice(price);
    localStorage.setItem("signal_bunker_price",String(price));
    if(!window._bunkerState) window._bunkerState={val:price,listeners:[]};
    window._bunkerState.val=price;
    window._bunkerState.listeners.forEach(cb=>cb(price));
  }

  async function fetchMGO(){
    setFetching(true); setFetchErr(null);
    try{
      // Fetch via allorigins proxy to avoid CORS
      const url=encodeURIComponent("https://www.bunkerindex.com/rss/prices.php");
      const res=await fetch(`https://api.allorigins.win/get?url=${url}`);
      const data=await res.json();
      const xml=data.contents||"";
      // Parse titles from RSS XML
      const titles=[...xml.matchAll(/<title><!\[CDATA\[([^\]]+)\]\]><\/title>/g)].map(m=>m[1]);
      const json={items:titles.map(t=>({title:t}))};
      if(json?.items?.length){
        // Look for ARA MGO or VLSFO price in title
        for(const item of json.items){
          const t=(item.title||"").toLowerCase();
          if(t.includes("ams")||t.includes("ara")||t.includes("rotterdam")){
            // Extract number from title like "Rotterdam MGO: 1235"
            const nums=(item.title||"").match(/\d{3,4}/g);
            if(nums){
              const price=parseInt(nums[nums.length-1]);
              if(price>400&&price<3000){
                pushPrice(price);
                setFetching(false);
                return;
              }
            }
          }
        }
        // Try any item with a 4-digit number between 400-3000
        for(const item of json.items){
          const nums=(item.title||"").match(/\d{3,4}/g);
          if(nums){
            const price=parseInt(nums[0]);
            if(price>400&&price<3000){
              pushPrice(price);
              setFetching(false);
              return;
            }
          }
        }
      }
      setFetchErr("No price found in feed");
    }catch(e){setFetchErr(e.message?.slice(0,40)||"Error");}
    setFetching(false);
  }

  return(
    <div style={{display:"flex",alignItems:"center",gap:4}}>
      <span style={{fontSize:10,color:"rgba(120,160,220,0.5)",textTransform:"uppercase",letterSpacing:"0.06em"}}>Bunker</span>
      <Suspense fallback={null}><RateMatrixBunkerInput/></Suspense>
      <span style={{fontSize:10,color:"rgba(120,160,220,0.4)"}}>$/mt</span>
      <button onClick={fetchMGO} disabled={fetching} title="Fetch latest MGO ARA price"
        style={{fontSize:10,padding:"1px 6px",borderRadius:3,border:"1px solid rgba(88,166,255,0.25)",background:"rgba(88,166,255,0.08)",color:fetching?"rgba(120,160,220,0.4)":"rgba(88,166,255,0.7)",cursor:fetching?"default":"pointer",fontFamily:"inherit",flexShrink:0}}>
        {fetching?"⟳…":"⟳ MGO"}
      </button>
      {lastPrice&&<span style={{fontSize:10,color:"#43e97b",fontWeight:600}}>{lastPrice}</span>}
      {fetchErr&&<span style={{fontSize:9,color:"rgba(255,107,107,0.6)"}} title={fetchErr}>⚠</span>}
    </div>
  );
}

function TagManager(){
  const [tags,setTags]=React.useState(getTagList);
  const [colors,setColors]=React.useState(getTagColors);
  const [scopes,setScopes]=React.useState(getTagScopes);
  const [editTag,setEditTag]=React.useState(null);
  const [colorPick,setColorPick]=React.useState(null);
  const [syncStatus,setSyncStatus]=React.useState(null);
  function refresh(){setTags(getTagList());setColors(getTagColors());setScopes(getTagScopes());}
  React.useEffect(()=>{
    window.addEventListener("tags-updated",refresh);
    return ()=>window.removeEventListener("tags-updated",refresh);
  },[]);
  async function forceSyncToCloud(){
    setSyncStatus("Syncing…");
    try{
      await Promise.all([
        pushTagKey("custom_tags", JSON.parse(localStorage.getItem("signal_custom_tags")||"[]")),
        pushTagKey("tag_colors",  JSON.parse(localStorage.getItem("signal_tag_colors")||"{}")),
        pushTagKey("tag_scopes",  JSON.parse(localStorage.getItem("signal_tag_scopes")||"{}")),
      ]);
      setSyncStatus("Synced ✓");
    }catch(e){ setSyncStatus("Sync failed"); }
    setTimeout(()=>setSyncStatus(null),2500);
  }
  const isPreset=t=>PRESET_TAGS.includes(t);
  const scopeOpts=[{v:"both",label:"Both"},{v:"cargo",label:"Cargoes"},{v:"position",label:"Positions"}];
  return(
    <div style={{background:C.bg3,border:"1px solid "+C.bd2,borderRadius:8,padding:"14px 16px",maxWidth:680}}>
      <div style={{borderBottom:"1px solid rgba(58,130,246,0.14)",paddingBottom:10,marginBottom:12,display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:12}}>
        <div>
          <div style={{fontSize:12,fontWeight:700,color:"rgba(120,160,220,0.7)",textTransform:"uppercase",letterSpacing:"0.09em",marginBottom:4}}>Tag Management</div>
          <div style={{fontSize:12,color:"rgba(180,200,230,0.45)"}}>Set whether each tag applies to Cargoes, Positions, or Both.</div>
        </div>
        <div style={{display:"flex",alignItems:"center",gap:8,flexShrink:0}}>
          {syncStatus && <span style={{fontSize:11,color:syncStatus.includes("failed")?"#ff6b6b":"#4ade80",fontWeight:600,whiteSpace:"nowrap"}}>{syncStatus}</span>}
          <button onClick={forceSyncToCloud} title="Push tags/colors/scopes created before cloud sync existed up to Supabase"
            style={{fontSize:11,fontWeight:700,padding:"5px 10px",borderRadius:5,border:"1px solid rgba(88,166,255,0.35)",background:"rgba(88,166,255,0.1)",color:"#79c0ff",cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap"}}>
            ☁ Sync to cloud now
          </button>
        </div>
      </div>
      <div style={{display:"flex",flexDirection:"column",gap:6}}>
        {tags.map(t=>{
          const tCol=colors[t]||null;
          const scope=scopes[t]||"both";
          return(
            <div key={t} style={{display:"flex",alignItems:"center",gap:8,padding:"5px 8px",background:C.bg2,borderRadius:6,border:"1px solid "+C.bd2}}>
              <div style={{position:"relative"}}>
                <button onClick={()=>setColorPick(colorPick===t?null:t)}
                  style={{width:16,height:16,borderRadius:"50%",background:tCol||"rgba(88,166,255,0.2)",border:"2px solid "+(tCol||"rgba(88,166,255,0.3)"),cursor:"pointer",padding:0,flexShrink:0}} title="Set colour"/>
                {colorPick===t&&(
                  <>
                    <div style={{position:"fixed",inset:0,zIndex:9990}} onClick={()=>setColorPick(null)}/>
                    <div style={{position:"absolute",left:22,top:0,zIndex:9999,background:"#0a1628",border:"1px solid rgba(88,166,255,0.3)",borderRadius:7,padding:"8px",display:"flex",flexWrap:"wrap",gap:5,width:136,boxShadow:"0 4px 20px rgba(0,0,0,0.7)"}}>
                      {TAG_PALETTE.map(col=>(
                        <button key={col} onClick={()=>{setTagColor(t,col);setColorPick(null);refresh();}}
                          style={{width:22,height:22,borderRadius:"50%",background:col,border:tCol===col?"2.5px solid white":"2px solid transparent",cursor:"pointer",padding:0}}/>
                      ))}
                      {tCol&&<button onClick={()=>{removeTagColor(t);setColorPick(null);refresh();}}
                        style={{fontSize:9,padding:"2px 6px",borderRadius:4,border:"1px solid rgba(255,107,107,0.4)",background:"transparent",color:"rgba(255,107,107,0.6)",cursor:"pointer",fontFamily:"inherit",width:"100%"}}>reset colour</button>}
                    </div>
                  </>
                )}
              </div>
              {editTag===t?(
                <input autoFocus defaultValue={t}
                  style={{width:160,fontSize:12,padding:"2px 6px",borderRadius:4,border:"1px solid rgba(88,166,255,0.4)",background:"rgba(8,16,32,0.9)",color:"#cde",fontFamily:"inherit",outline:"none"}}
                  onBlur={e=>{if(e.target.value.trim()&&e.target.value!==t){removeCustomTag(t);addCustomTag(e.target.value.trim());}setEditTag(null);refresh();}}
                  onKeyDown={e=>{if(e.key==="Enter")e.target.blur();if(e.key==="Escape")setEditTag(null);}}/>
              ):(
                <span style={{width:160,fontSize:12,color:tCol||"rgba(160,200,255,0.7)",fontWeight:600,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}} onClick={()=>!isPreset(t)&&setEditTag(t)}>
                  {tCol&&<span style={{display:"inline-block",width:7,height:7,borderRadius:"50%",background:tCol,marginRight:6,verticalAlign:"middle"}}/>}
                  {t}{isPreset(t)&&<span style={{fontSize:9,color:C.faint,marginLeft:6}}>preset</span>}
                </span>
              )}
              <div style={{width:1,height:18,background:C.bd2,flexShrink:0}}/>
              <div style={{display:"flex",gap:2,background:"rgba(8,16,32,0.6)",borderRadius:5,padding:2}}>
                {scopeOpts.map(o=>(
                  <button key={o.v} onClick={()=>{setTagScope(t,o.v);refresh();}}
                    style={{fontSize:10,padding:"2px 7px",borderRadius:4,border:"none",cursor:"pointer",fontFamily:"inherit",
                      background:scope===o.v?"rgba(88,166,255,0.25)":"transparent",
                      color:scope===o.v?"#79c0ff":C.faint,fontWeight:scope===o.v?700:400}}>
                    {o.label}
                  </button>
                ))}
              </div>
              <div style={{width:1,height:18,background:C.bd2,flexShrink:0}}/>
              <div style={{width:44,display:"flex",flexShrink:0}}>
                {!isPreset(t)&&editTag!==t&&(
                  <>
                    <button onClick={()=>setEditTag(t)} style={{background:"none",border:"none",color:"rgba(120,160,220,0.4)",fontSize:11,cursor:"pointer",padding:"0 4px"}} title="Rename">✎</button>
                    <button onClick={()=>{if(window.confirm(`Delete tag "${t}"? This removes it from the tag list (existing items keep the tag text until changed).`)){removeCustomTag(t);refresh();}}} style={{background:"none",border:"none",color:"rgba(255,107,107,0.4)",fontSize:11,cursor:"pointer",padding:"0 4px"}} title="Delete">✕</button>
                  </>
                )}
              </div>
            </div>
          );
        })}
        <div style={{display:"flex",gap:6,marginTop:4}}>
          <input placeholder="Add new tag…" id="newTagInput"
            style={{flex:1,fontSize:12,padding:"5px 8px",borderRadius:5,border:"1px solid rgba(88,166,255,0.2)",background:"rgba(8,16,32,0.8)",color:"#cde",fontFamily:"inherit",outline:"none"}}
            onKeyDown={e=>{if(e.key==="Enter"&&e.target.value.trim()){addCustomTag(e.target.value.trim());e.target.value="";refresh();}}}/>
          <button onClick={()=>{const i=document.getElementById("newTagInput");if(i&&i.value.trim()){addCustomTag(i.value.trim());i.value="";refresh();}}}
            style={{fontSize:12,padding:"5px 12px",borderRadius:5,border:"1px solid rgba(88,166,255,0.3)",background:"rgba(88,166,255,0.1)",color:"#79c0ff",cursor:"pointer",fontFamily:"inherit"}}>+ Add</button>
        </div>
      </div>
    </div>
  );
}

const INP_INLINE={background:"rgba(8,16,32,0.85)",border:"1px solid rgba(88,166,255,0.25)",borderRadius:4,color:"rgba(200,220,255,0.9)",fontFamily:"Inter,sans-serif",fontSize:11,padding:"5px 8px",outline:"none",width:"100%",boxSizing:"border-box"};
const rangeInp={background:"rgba(8,16,32,0.85)",border:"1px solid rgba(88,166,255,0.2)",borderRadius:3,color:"rgba(200,220,255,0.9)",fontFamily:"inherit",fontSize:10,padding:"3px 6px",outline:"none",width:52,minWidth:0,boxSizing:"border-box",MozAppearance:"textfield"};

// Renders the cargo-count-by-month line chart sized to its actual container
// pixel dimensions (measured via ResizeObserver) rather than stretching a
// fixed viewBox with preserveAspectRatio="none" — that approach was causing
// visible vertical distortion (oval dots, squashed-looking text).
function CargoMonthChart({ counts, total }){
  const wrapRef = React.useRef(null);
  const [size, setSize] = React.useState({ w:520, h:180 });
  React.useEffect(()=>{
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(entries=>{
      const box = entries[0]?.contentRect;
      if (box && box.width>0 && box.height>0) setSize({ w: box.width, h: box.height });
    });
    ro.observe(el);
    return ()=>ro.disconnect();
  },[]);

  const MONTHS=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  if(!counts.length) return null;
  const W=Math.max(counts.length,2);
  const maxC=Math.max(1,...counts.map(b=>b.count));
  const SVG_W=size.w, SVG_H=size.h;
  const PAD={t:20,r:12,b:28,l:36};
  const iW=Math.max(1,SVG_W-PAD.l-PAD.r);
  const iH=Math.max(1,SVG_H-PAD.t-PAD.b);
  const pts=counts.map((bkt,i)=>({
    x:PAD.l+(W<=1?0:i*(iW/(W-1))),
    y:PAD.t+iH-(bkt.count/maxC)*iH,
    ...bkt
  }));
  const pathD=pts.map((p,i)=>(i===0?"M":"L")+p.x.toFixed(1)+","+p.y.toFixed(1)).join(" ");
  const areaD=pathD+" L"+pts[pts.length-1].x.toFixed(1)+","+(PAD.t+iH)+" L"+pts[0].x.toFixed(1)+","+(PAD.t+iH)+" Z";
  const lineLen=pts.reduce((a,p,i)=>i===0?0:a+Math.hypot(p.x-pts[i-1].x,p.y-pts[i-1].y),0);
  const step=Math.max(1,Math.ceil(W/8));
  const yearStarts=pts.filter((p,i)=>i>0&&p.year!==pts[i-1].year);
  const peakIdx=counts.reduce((mx,b,i)=>b.count>counts[mx].count?i:mx,0);

  return(
    <div style={{flex:1,background:C.bg3,border:"1px solid "+C.bd2,borderRadius:6,padding:"10px 12px 8px",display:"flex",flexDirection:"column",gap:4,minWidth:0,boxSizing:"border-box",height:260}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",flexShrink:0}}>
        <div style={{fontSize:10,fontWeight:700,color:C.faint,textTransform:"uppercase",letterSpacing:"0.09em"}}>Cargoes entered by month</div>
        <div style={{fontSize:11,color:"rgba(88,166,255,0.7)",fontWeight:700}}>{total.toLocaleString()} total</div>
      </div>
      <div ref={wrapRef} style={{flex:1,minHeight:0,width:"100%"}}>
        <svg width={SVG_W} height={SVG_H} viewBox={"0 0 "+SVG_W+" "+SVG_H} style={{display:"block",overflow:"visible"}}>
          <defs>
            <linearGradient id="cgGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#58a6ff" stopOpacity="0.3"/>
              <stop offset="100%" stopColor="#58a6ff" stopOpacity="0.02"/>
            </linearGradient>
            <style>{`
              @keyframes cgDraw{from{stroke-dashoffset:${lineLen.toFixed(0)}}to{stroke-dashoffset:0}}
              .cgLine{stroke-dasharray:${lineLen.toFixed(0)};stroke-dashoffset:${lineLen.toFixed(0)};animation:cgDraw 1.6s ease-out forwards;}
            `}</style>
          </defs>
          {[0,0.25,0.5,0.75,1].map(f=>(
            <g key={f}>
              <line x1={PAD.l} y1={PAD.t+iH*(1-f)} x2={PAD.l+iW} y2={PAD.t+iH*(1-f)} stroke="rgba(88,130,200,0.1)" strokeWidth="1" strokeDasharray={f===0?"0":"3,4"}/>
              <text x={PAD.l-5} y={PAD.t+iH*(1-f)+4} textAnchor="end" fontSize="10" fill="rgba(120,160,200,0.45)">{Math.round(maxC*f)}</text>
            </g>
          ))}
          {yearStarts.map(p=>(
            <g key={p.year}>
              <line x1={p.x} y1={PAD.t-4} x2={p.x} y2={PAD.t+iH+20} stroke="rgba(88,166,255,0.22)" strokeWidth="1.5" strokeDasharray="4,3"/>
              <text x={p.x+3} y={PAD.t-6} fontSize="10" fill="rgba(88,166,255,0.5)" fontWeight="700">{p.year}</text>
            </g>
          ))}
          <path d={areaD} fill="url(#cgGrad)"/>
          <path d={pathD} fill="none" stroke="#58a6ff" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" className="cgLine"/>
          {pts.map((p,i)=>{
            const showLabel=i===0||i===pts.length-1||i%step===0;
            return(
              <g key={i}>
                {p.count>0&&<circle cx={p.x} cy={p.y} r={i===peakIdx?4:2.5} fill={i===peakIdx?"#79c0ff":"#58a6ff"} stroke="#0c1729" strokeWidth="1.5"/>}
                {i===peakIdx&&(
                  <text x={p.x} y={p.y-9} textAnchor="middle" fontSize="10" fill="#79c0ff" fontWeight="700">{p.count}</text>
                )}
                {showLabel&&(
                  <text x={p.x} y={PAD.t+iH+16} textAnchor="middle" fontSize="10" fill="rgba(120,160,200,0.5)">{MONTHS[p.month]}</text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

// Stable filter column (module-level so children like RangeBox keep focus)
function COL({label,col,children}){
  return (
    <div style={{display:"flex",flexDirection:"column",minWidth:0,overflow:"hidden",height:"100%"}}>
      <div style={{fontSize:9,fontWeight:700,color:col,textTransform:"uppercase",letterSpacing:"0.1em",padding:"0 0 4px 0",borderBottom:"1px solid "+C.bd2,marginBottom:4,whiteSpace:"nowrap",flexShrink:0}}>{label}</div>
      <div style={{display:"flex",flexDirection:"column",gap:1,overflowY:"auto",flex:1,minHeight:0}}>{children}</div>
    </div>
  );
}

// One-time global CSS to hide scrollbars on rows using the hscroll-hide class,
// while overflow-x:auto still scrolls (native touch drag on iPad/mobile,
// custom mouse-drag below for desktop).
function HScrollStyle(){
  return <style>{`
    .hscroll-hide{scrollbar-width:none;-ms-overflow-style:none;}
    .hscroll-hide::-webkit-scrollbar{display:none;}
  `}</style>;
}

// Horizontal row with iPhone-style "grab and drag" scrolling for desktop mouse
// users; touch devices (iPad) get native momentum scroll for free since
// overflow-x:auto already supports it — no extra code needed for touch.
function HScrollRow({children,style}){
  const ref = React.useRef(null);
  const drag = React.useRef({active:false,startX:0,startScroll:0,moved:false});
  function onDown(e){
    const el=ref.current; if(!el) return;
    drag.current={active:true,startX:e.pageX,startScroll:el.scrollLeft,moved:false};
  }
  function onMove(e){
    if(!drag.current.active) return;
    const el=ref.current; if(!el) return;
    const dx=e.pageX-drag.current.startX;
    if(Math.abs(dx)>3) drag.current.moved=true;
    el.scrollLeft=drag.current.startScroll-dx;
  }
  function endDrag(){ drag.current.active=false; }
  return (
    <div
      ref={ref}
      className="hscroll-hide"
      onMouseDown={onDown}
      onMouseMove={onMove}
      onMouseUp={endDrag}
      onMouseLeave={endDrag}
      // Suppress click-through on chips right after a drag, so dragging
      // doesn't accidentally toggle whatever chip the cursor lands on.
      onClickCapture={e=>{ if(drag.current.moved){ e.stopPropagation(); e.preventDefault(); drag.current.moved=false; } }}
      style={{display:"flex",gap:8,overflowX:"auto",overflowY:"hidden",flex:1,minWidth:0,cursor:"grab",userSelect:"none",WebkitOverflowScrolling:"touch",...style}}
    >
      {children}
    </div>
  );
}

// One filter category as a full-width horizontal row: label on the left,
// chips scrolling horizontally on the right (drag or touch-swipe if they
// overflow the width — no visible scrollbar).
function FilterRow({label,col,children}){
  return (
    <div style={{display:"flex",alignItems:"center",gap:8,padding:"2px 2px",borderBottom:"1px solid "+C.bd2,minWidth:0}}>
      <div style={{width:74,flexShrink:0,fontSize:9,fontWeight:800,color:col,textTransform:"uppercase",letterSpacing:"0.04em"}}>{label}</div>
      <HScrollRow style={{gap:4}}>{children}</HScrollRow>
    </div>
  );
}

// Wrapping variant (no horizontal scroll) — for rows with few enough items
// that wrapping onto a second line reads better than side-scrolling, like
// DWT/Built which pair a short chip list with two small range inputs.
function FilterRowWrap({label,col,children}){
  return (
    <div style={{display:"flex",alignItems:"flex-start",gap:8,padding:"2px 2px",borderBottom:"1px solid "+C.bd2,minWidth:0}}>
      <div style={{width:74,flexShrink:0,fontSize:9,fontWeight:800,color:col,textTransform:"uppercase",letterSpacing:"0.04em",paddingTop:2}}>{label}</div>
      <div style={{display:"flex",flexWrap:"wrap",gap:4,flex:1,minWidth:0,rowGap:3}}>{children}</div>
    </div>
  );
}

// Two-tab panel wrapper (used for Fixing Window History/Open-Segments and
// AIS Map/Regional Snapshot) — frees up horizontal space by combining what
// used to be two separate side-by-side boxes into one.
// One-line tappable header that expands to full content below it — used to
// give mobile access to sections (Parse, Filters, Fixing Window, Map) that
// are normally laid out side-by-side on desktop but don't fit that way on a
// phone/iPad width.
function MobileCollapse({ title, color="#58a6ff", defaultOpen=false, children }){
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <div style={{ background:C.bg2, border:"1px solid "+C.bd, borderRadius:7, overflow:"hidden" }}>
      <button onClick={()=>setOpen(o=>!o)}
        style={{ width:"100%", display:"flex", alignItems:"center", justifyContent:"space-between",
          padding:"10px 12px", background:"transparent", border:"none", cursor:"pointer", fontFamily:"inherit",
          minHeight:44, boxSizing:"border-box" }}>
        <span style={{ fontSize:13, fontWeight:700, color }}>{title}</span>
        <span style={{ fontSize:12, color:C.faint }}>{open?"▾":"▸"}</span>
      </button>
      {open && <div style={{ padding:"0 10px 10px" }}>{children}</div>}
    </div>
  );
}

function TabbedPanel({tabs,active,onChange,height=460,children,extraHeader}){
  const fillParent = height==="100%";
  return (
    <div style={{
      ...(fillParent ? {position:"absolute",inset:0} : {height}),
      display:"flex",flexDirection:"column",background:C.bg2,border:"1px solid "+C.bd,borderRadius:7,overflow:"hidden"
    }}>
      <div style={{display:"flex",flexShrink:0,borderBottom:"1px solid "+C.bd2,alignItems:"center"}}>
        {tabs.map(t=>(
          <button key={t} onClick={()=>onChange(t)}
            style={{flex:1,padding:"7px 10px",fontSize:11,fontWeight:700,fontFamily:"inherit",cursor:"pointer",
              border:"none",borderBottom:"2px solid "+(active===t?C.blue:"transparent"),
              background:active===t?"rgba(88,166,255,0.08)":"transparent",
              color:active===t?C.blue:C.faint}}>
            {t}
          </button>
        ))}
        {extraHeader}
      </div>
      <div style={{flex:1,minHeight:0,position:"relative"}}>{children}</div>
    </div>
  );
}

// Stable range-input pair (module-level so it isn't remounted each render → no cursor jump)
function RangeBox({minVal,maxVal,minPh,maxPh,onMin,onMax,decimal=false}){
  return (
    <div style={{display:"flex",gap:3,marginTop:3}}>
      <input type="text" inputMode={decimal?"decimal":"numeric"} value={minVal} placeholder={minPh} onChange={e=>onMin(decimal?e.target.value.replace(/,/g,".").replace(/[^\d.]/g,"").replace(/(\..*)\./g,"$1"):e.target.value.replace(/[^\d]/g,""))} style={rangeInp}/>
      <input type="text" inputMode={decimal?"decimal":"numeric"} value={maxVal} placeholder={maxPh} onChange={e=>onMax(decimal?e.target.value.replace(/,/g,".").replace(/[^\d.]/g,"").replace(/(\..*)\./g,"$1"):e.target.value.replace(/[^\d]/g,""))} style={rangeInp}/>
    </div>
  );
}

function AddVesselInlineRow({onSave,onClose}){
  const now=new Date();
  const today=now.toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"});
  const [vals,setVals]=useState({vessel:"",openPort:"",date:today,operator:"",dwt:"",coating:"",comment:""});
  const firstRef=useRef(null);
  useEffect(()=>{firstRef.current?.focus();},[]);
  function upd(k,v){setVals(p=>({...p,[k]:v}));}
  async function save(){
    if(!vals.vessel.trim()||!vals.openPort.trim()) return;
    await onSave({vessel:vals.vessel.trim().toUpperCase(),openPort:vals.openPort.trim().toUpperCase(),date:vals.date||today,operator:vals.operator||null,dwt:vals.dwt?parseInt(vals.dwt):null,coating:vals.coating||null,comment:vals.comment||null,entered_by:localStorage.getItem("signal_user")||"H"});
    onClose();
  }
  const TC={borderBottom:"2px solid rgba(67,233,123,0.35)",padding:"2px 3px",background:"rgba(10,24,52,0.9)"};
  return(
    <table style={{width:"100%",borderCollapse:"collapse",background:"rgba(22,45,88,0.5)",borderTop:"2px solid rgba(67,233,123,0.4)"}}>
      <tbody>
        <tr>
          <td style={{...TC,width:32,textAlign:"center"}}><span style={{color:"#43e97b",fontSize:12,fontWeight:700}}>+</span></td>
          <td style={{...TC,width:140}}><input ref={firstRef} value={vals.operator} onChange={e=>upd("operator",e.target.value)} placeholder="Operator" onKeyDown={e=>{if(e.key==="Enter")save();if(e.key==="Escape")onClose();}} style={INP_INLINE}/></td>
          <td style={{...TC,width:140}}><input value={vals.vessel} onChange={e=>upd("vessel",e.target.value)} placeholder="Vessel *" onKeyDown={e=>{if(e.key==="Enter")save();if(e.key==="Escape")onClose();}} style={{...INP_INLINE,color:"#79c0ff",fontWeight:700}}/></td>
          <td style={{...TC,width:55}}><input value={vals.dwt} onChange={e=>upd("dwt",e.target.value)} placeholder="DWT" onKeyDown={e=>{if(e.key==="Enter")save();if(e.key==="Escape")onClose();}} style={INP_INLINE}/></td>
          <td style={{...TC,width:80}}><input value={vals.coating} onChange={e=>upd("coating",e.target.value)} placeholder="Coating" onKeyDown={e=>{if(e.key==="Enter")save();if(e.key==="Escape")onClose();}} style={INP_INLINE}/></td>
          <td style={{...TC,width:96}}><input value={vals.date} onChange={e=>upd("date",e.target.value)} onKeyDown={e=>{if(e.key==="Enter")save();if(e.key==="Escape")onClose();}} style={{...INP_INLINE,color:"#a8e6a3"}}/></td>
          <td style={{...TC,width:140}}><input value={vals.openPort} onChange={e=>upd("openPort",e.target.value)} placeholder="Open port *" onKeyDown={e=>{if(e.key==="Enter")save();if(e.key==="Escape")onClose();}} style={{...INP_INLINE,color:"#79c0ff"}}/></td>
          <td style={{...TC}}><input value={vals.comment} onChange={e=>upd("comment",e.target.value)} placeholder="Comment" onKeyDown={e=>{if(e.key==="Enter")save();if(e.key==="Escape")onClose();}} style={INP_INLINE}/></td>
          <td style={{...TC,width:86,textAlign:"center"}}>
            <button onClick={save} style={{fontSize:10,fontWeight:700,padding:"3px 8px",borderRadius:3,border:"1px solid rgba(67,233,123,0.5)",background:"rgba(67,233,123,0.12)",color:"#43e97b",cursor:"pointer",fontFamily:"inherit"}}>Save</button>
            {" "}
            <button onClick={onClose} style={{fontSize:10,padding:"3px 5px",borderRadius:3,border:"1px solid rgba(255,107,107,0.3)",background:"transparent",color:"rgba(255,107,107,0.5)",cursor:"pointer",fontFamily:"inherit"}}>✕</button>
          </td>
        </tr>
      </tbody>
    </table>
  );
}

function AddCargoInlineRow({onSave,onClose}){
  const now=new Date();
  const valsRef=useRef({charterer:"",cargo:"",qty:"",load:"",disch:"",from:"",to:"",freight:"",vessel:"",status:""});
  const firstRef=useRef(null);
  useEffect(()=>{firstRef.current?.focus();},[]);

  async function trySave(){
    const v=valsRef.current;
    if(!v.charterer?.trim()&&!v.cargo?.trim()) return; // empty row — just close
    if(v.charterer?.trim()||v.cargo?.trim()){
      await onSave({charterer:v.charterer?.trim()||"",cargo:v.cargo?.trim()||"",qty:v.qty||null,load:v.load||null,disch:v.disch||null,from:v.from||null,to:v.to||null,freight:v.freight||null,vessel:v.vessel||null,status:v.status?.toUpperCase()||null,updated:now.toISOString(),entered_by:localStorage.getItem("signal_user")||"H"});
    }
    onClose();
  }

  const TC={borderBottom:"1px solid rgba(250,163,86,0.25)",padding:"0",background:"rgba(35,20,5,0.85)"};
  const inp=(k,ph,w,extra)=>(
    <td key={k} style={{...TC,width:w||undefined}}>
      <input ref={k==="charterer"?firstRef:undefined}
        defaultValue=""
        placeholder={ph}
        onChange={e=>{valsRef.current[k]=e.target.value;}}
        onKeyDown={e=>{if(e.key==="Escape")onClose();}}
        onBlur={e=>{
          // Save when focus leaves the entire row (check if new focus is still in row)
          setTimeout(()=>{
            const active=document.activeElement;
            if(!active||!active.closest(".cargo-new-row")) trysave_ref.current?.();
          },80);
        }}
        style={{...INP_INLINE,...(extra||{})}}/>
    </td>
  );
  const tryave_ref=useRef(tryave);
  function tryave(){trySave();}
  const tryave_refObj=useRef(null);
  tryave_refObj.current=trySave;

  // Simpler: just save on blur with a delay check
  const rowRef=useRef(null);

  return(
    <table ref={rowRef} style={{width:"100%",borderCollapse:"collapse",borderBottom:"2px solid rgba(250,163,86,0.3)"}} className="cargo-new-row">
      <tbody>
        <tr style={{background:"rgba(40,22,4,0.9)"}}>
          <td style={{...TC,width:28,textAlign:"center",paddingLeft:4}}><span style={{color:"#faa356",fontSize:11}}>✦</span></td>
          <td style={{...TC,width:56}}><input defaultValue="" placeholder="Status" onChange={e=>{valsRef.current.status=e.target.value;}} onKeyDown={e=>{if(e.key==="Escape")onClose();}} style={INP_INLINE}/></td>
          <td style={{...TC,width:110}}><input defaultValue="" placeholder="Vessel" onChange={e=>{valsRef.current.vessel=e.target.value;}} onKeyDown={e=>{if(e.key==="Escape")onClose();}} style={INP_INLINE}/></td>
          <td style={{...TC,width:120}}><input ref={firstRef} defaultValue="" placeholder="Charterer" onChange={e=>{valsRef.current.charterer=e.target.value;}} onKeyDown={e=>{if(e.key==="Escape")onClose();}} style={{...INP_INLINE,fontWeight:700}}/></td>
          <td style={{...TC,width:60}}><input defaultValue="" placeholder="Qty" onChange={e=>{valsRef.current.qty=e.target.value;}} onKeyDown={e=>{if(e.key==="Escape")onClose();}} style={INP_INLINE}/></td>
          <td style={{...TC,width:80}}><input defaultValue="" placeholder="Cargo" onChange={e=>{valsRef.current.cargo=e.target.value;}} onKeyDown={e=>{if(e.key==="Escape")onClose();}} style={{...INP_INLINE,color:"#faa356"}}/></td>
          <td style={{...TC,width:100}}><input defaultValue="" placeholder="Load" onChange={e=>{valsRef.current.load=e.target.value;}} onKeyDown={e=>{if(e.key==="Escape")onClose();}} style={INP_INLINE}/></td>
          <td style={{...TC,width:100}}><input defaultValue="" placeholder="Disch" onChange={e=>{valsRef.current.disch=e.target.value;}} onKeyDown={e=>{if(e.key==="Escape")onClose();}} style={INP_INLINE}/></td>
          <td style={{...TC,width:78}}><input defaultValue="" placeholder="From" onChange={e=>{valsRef.current.from=e.target.value;}} onKeyDown={e=>{if(e.key==="Escape")onClose();}} style={INP_INLINE}/></td>
          <td style={{...TC,width:78}}><input defaultValue="" placeholder="To" onChange={e=>{valsRef.current.to=e.target.value;}} onKeyDown={e=>{if(e.key==="Escape")onClose();}} style={INP_INLINE}/></td>
          <td style={{...TC}}><input defaultValue="" placeholder="Freight" onChange={e=>{valsRef.current.freight=e.target.value;}} onKeyDown={e=>{if(e.key==="Escape")onClose();}} style={INP_INLINE}/></td>
          <td style={{...TC,width:26,textAlign:"center"}}>
            <button onMouseDown={e=>{e.preventDefault();trySave();}}
              style={{background:"none",border:"none",color:"#43e97b",cursor:"pointer",fontSize:11,padding:"2px 4px"}} title="Save (Enter)">✓</button>
          </td>
        </tr>
      </tbody>
    </table>
  );
}

function AddVesselModal({onSave,onClose}){
  const vals=useRef({});
  const fields=[
    {k:"vessel",label:"Vessel name",req:true},
    {k:"openPort",label:"Open port",req:true},
    {k:"date",label:"Open date (e.g. 15 Jun 2026)",req:false},
    {k:"operator",label:"Operator",req:false},
    {k:"dwt",label:"DWT",req:false,type:"number"},
    {k:"coating",label:"Coating (Epoxy / MarineLine / Stainless…)",req:false},
    {k:"comment",label:"Comment",req:false},
  ];
  async function save(){
    const v=vals.current;
    if(!v.vessel?.trim()||!v.openPort?.trim()){alert("Vessel name and open port are required.");return;}
    await onSave({vessel:v.vessel.trim(),openPort:v.openPort.trim(),date:v.date||null,operator:v.operator||null,dwt:v.dwt?parseInt(v.dwt):null,coating:v.coating||null,comment:v.comment||null});
    onClose();
  }
  const INP={width:"100%",background:"rgba(8,16,32,0.8)",border:"1px solid rgba(88,166,255,0.2)",borderRadius:5,color:"rgba(200,220,255,0.9)",fontFamily:"Inter,sans-serif",fontSize:12,padding:"7px 10px",outline:"none",boxSizing:"border-box"};
  return(
    <>
      <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.6)",zIndex:9998}} onClick={onClose}/>
      <div style={{position:"fixed",top:"50%",left:"50%",transform:"translate(-50%,-50%)",zIndex:9999,background:"#0a1628",border:"1px solid rgba(88,166,255,0.3)",borderRadius:10,padding:"20px 24px",width:420,maxWidth:"95vw",boxShadow:"0 12px 40px rgba(0,0,0,0.7)",fontFamily:"Inter,sans-serif"}}>
        <div style={{fontSize:14,fontWeight:700,color:"#79c0ff",marginBottom:16}}>+ Add Vessel</div>
        <div style={{display:"flex",flexDirection:"column",gap:10}}>
          {fields.map(({k,label,req,type})=>(
            <div key={k}>
              <div style={{fontSize:10,fontWeight:700,color:"rgba(120,160,220,0.5)",textTransform:"uppercase",letterSpacing:"0.07em",marginBottom:3}}>{label}{req&&<span style={{color:"#ef4444",marginLeft:3}}>*</span>}</div>
              <input type={type||"text"} onChange={e=>vals.current[k]=e.target.value} style={INP}/>
            </div>
          ))}
        </div>
        <div style={{display:"flex",gap:8,marginTop:18,justifyContent:"flex-end"}}>
          <button onClick={onClose} style={{fontSize:12,padding:"6px 16px",borderRadius:5,border:"1px solid rgba(58,130,246,0.2)",background:"transparent",color:"rgba(120,160,220,0.6)",cursor:"pointer",fontFamily:"inherit"}}>Cancel</button>
          <button onClick={save} style={{fontSize:12,fontWeight:700,padding:"6px 18px",borderRadius:5,border:"1px solid rgba(67,233,123,0.4)",background:"rgba(67,233,123,0.1)",color:"#43e97b",cursor:"pointer",fontFamily:"inherit"}}>Save Vessel</button>
        </div>
      </div>
    </>
  );
}

function AddCargoModal({onSave,onClose}){
  const vals=useRef({});
  const fields=[
    {k:"charterer",label:"Charterer",req:true},
    {k:"cargo",label:"Cargo / grade",req:true},
    {k:"qty",label:"Quantity (e.g. 15kt)",req:false},
    {k:"load",label:"Load port",req:false},
    {k:"disch",label:"Discharge port",req:false},
    {k:"from",label:"Laycan from (dd Mon yyyy)",req:false},
    {k:"to",label:"Laycan to (dd Mon yyyy)",req:false},
    {k:"freight",label:"Freight (e.g. USD 450k ls)",req:false},
    {k:"vessel",label:"Vessel (if fixed)",req:false},
    {k:"status",label:"Status (FIXED / SUBS / OPEN)",req:false},
    {k:"comment",label:"Comment",req:false},
  ];
  async function save(){
    const v=vals.current;
    if(!v.charterer?.trim()||!v.cargo?.trim()){alert("Charterer and cargo are required.");return;}
    await onSave({charterer:v.charterer.trim(),cargo:v.cargo.trim(),qty:v.qty||null,load:v.load||null,disch:v.disch||null,from:v.from||null,to:v.to||null,freight:v.freight||null,vessel:v.vessel||null,status:v.status?.toUpperCase()||null,comment:v.comment||null});
    onClose();
  }
  const INP={width:"100%",background:"rgba(8,16,32,0.8)",border:"1px solid rgba(88,166,255,0.2)",borderRadius:5,color:"rgba(200,220,255,0.9)",fontFamily:"Inter,sans-serif",fontSize:12,padding:"7px 10px",outline:"none",boxSizing:"border-box"};
  return(
    <>
      <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.6)",zIndex:9998}} onClick={onClose}/>
      <div style={{position:"fixed",top:"50%",left:"50%",transform:"translate(-50%,-50%)",zIndex:9999,background:"#0a1628",border:"1px solid rgba(88,166,255,0.3)",borderRadius:10,padding:"20px 24px",width:420,maxWidth:"95vw",maxHeight:"90vh",overflowY:"auto",boxShadow:"0 12px 40px rgba(0,0,0,0.7)",fontFamily:"Inter,sans-serif"}}>
        <div style={{fontSize:14,fontWeight:700,color:"#faa356",marginBottom:16}}>+ Add Cargo</div>
        <div style={{display:"flex",flexDirection:"column",gap:10}}>
          {fields.map(({k,label,req})=>(
            <div key={k}>
              <div style={{fontSize:10,fontWeight:700,color:"rgba(120,160,220,0.5)",textTransform:"uppercase",letterSpacing:"0.07em",marginBottom:3}}>{label}{req&&<span style={{color:"#ef4444",marginLeft:3}}>*</span>}</div>
              <input onChange={e=>vals.current[k]=e.target.value} style={INP}/>
            </div>
          ))}
        </div>
        <div style={{display:"flex",gap:8,marginTop:18,justifyContent:"flex-end"}}>
          <button onClick={onClose} style={{fontSize:12,padding:"6px 16px",borderRadius:5,border:"1px solid rgba(58,130,246,0.2)",background:"transparent",color:"rgba(120,160,220,0.6)",cursor:"pointer",fontFamily:"inherit"}}>Cancel</button>
          <button onClick={save} style={{fontSize:12,fontWeight:700,padding:"6px 18px",borderRadius:5,border:"1px solid rgba(250,163,86,0.4)",background:"rgba(250,163,86,0.1)",color:"#faa356",cursor:"pointer",fontFamily:"inherit"}}>Save Cargo</button>
        </div>
      </div>
    </>
  );
}

const CLIENT_POSITION_COLUMNS = [
  {key:"vessel",label:"Vessel",get:v=>v.vessel},
  {key:"dwt",label:"DWT",get:v=>v.dwt},
  {key:"cbm",label:"CBM",get:v=>v.cbm},
  {key:"openPort",label:"Port",get:v=>v.openPort},
  {key:"date",label:"Date",get:v=>v.date},
  {key:"comment",label:"Comment",get:v=>v.comment},
  {key:"operator",label:"Operator",get:v=>v.operator},
  {key:"built",label:"Built",get:v=>v.built},
  {key:"coating",label:"Coating",get:v=>v.coating},
  {key:"loa",label:"LOA",get:v=>v.loa},
  {key:"beam",label:"Beam",get:v=>v.beam},
  {key:"tag",label:"Tag",get:v=>v.tag},
];
function ClientPositionCopy({vessels,selVessels}){
  const selectedVessels = vessels.filter(v => selVessels.has(v.vessel));
  const [open,setOpen]=React.useState(false);
  const [keys,setKeys]=React.useState(["vessel","dwt","cbm","openPort","date","comment"]);
  const [done,setDone]=React.useState(false);
  const [fallback,setFallback]=React.useState("");
  const chosen=keys.map(k=>CLIENT_POSITION_COLUMNS.find(c=>c.key===k)).filter(Boolean);
  const esc=s=>String(s??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
  const value=(v,c)=>{
    const raw=String(c.get(v)??"").trim();
    if((c.key==="dwt"||c.key==="cbm") && raw){
      const compact=raw.replace(/[\s,]/g,"");
      if(/^\d+(?:\.0+)?$/.test(compact)) return Math.round(Number(compact)).toLocaleString("fr-FR").replace(/\u202f|\u00a0/g," ");
    }
    return raw.replace(/\s+/g," ");
  };
  function toggle(k){setKeys(old=>old.includes(k)?old.filter(x=>x!==k):CLIENT_POSITION_COLUMNS.filter(c=>old.includes(c.key)||c.key===k).map(c=>c.key));}
  async function copy(){
    if(!chosen.length||!selectedVessels.length)return;
    const text=[chosen.map(c=>c.label).join("\t"),...selectedVessels.map(v=>chosen.map(c=>value(v,c).replace(/\s+/g," ")).join("\t"))].join("\n");
    const html='<table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:12px;color:#1b2b3b"><thead><tr>'+chosen.map(c=>'<th bgcolor="#173454" style="background-color:#173454;color:#ffffff;border:1px solid #b8c8d8;padding:7px 10px;text-align:left"><span style="color:#ffffff"><font color="#ffffff">'+esc(c.label)+'</font></span></th>').join('')+'</tr></thead><tbody>'+selectedVessels.map((v,i)=>'<tr>'+chosen.map(c=>'<td style="border:1px solid #cbd5e1;padding:6px 10px;color:#000000;background:'+(i%2?'#f0f5fa':'#fff')+';white-space:nowrap;min-width:'+(c.key==='date'?'65px':'auto')+'">'+esc(value(v,c))+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
    try{
      if(navigator.clipboard?.write&&window.ClipboardItem){await navigator.clipboard.write([new ClipboardItem({'text/html':new Blob([html],{type:'text/html'}),'text/plain':new Blob([text],{type:'text/plain'})})]);}
      else if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);}
      else throw new Error('Clipboard unavailable');
      setDone(true);setTimeout(()=>setDone(false),2200);setOpen(false);
    }catch(e){setFallback(text);}
  }
  const buttonStyle={background:"rgba(58,130,246,.1)",border:"1px solid rgba(88,166,255,.3)",borderRadius:4,color:"#8cc8ff",fontSize:11,fontWeight:600,padding:"4px 10px",cursor:"pointer",fontFamily:"inherit"};
  return <>
    <button disabled={!selectedVessels.length} title={selectedVessels.length?`Copy ${selectedVessels.length} checked vessels`:"Tick vessels to enable email export"} onClick={()=>setOpen(true)} style={{...buttonStyle,whiteSpace:"nowrap",opacity:selectedVessels.length?1:.5}}>Copy for Email ({selectedVessels.length})</button>
    {open&&<div onMouseDown={e=>{if(e.target===e.currentTarget)setOpen(false)}} style={{position:"fixed",inset:0,zIndex:9998,background:"rgba(0,0,0,.7)",display:"flex",alignItems:"center",justifyContent:"center",padding:14}}>
      <div style={{width:500,maxWidth:"95vw",background:"#0c1729",border:"1px solid rgba(88,166,255,.35)",borderRadius:9,padding:18,boxShadow:"0 15px 50px #0009",color:"#d9e9ff"}}>
        <div style={{fontSize:15,fontWeight:700,marginBottom:5}}>Copy Positions for Email</div>
        <div style={{fontSize:11,color:"#8aa5c9",marginBottom:14}}>{selectedVessels.length} checked vessel{selectedVessels.length===1?"":"s"} only · Select columns to include (in displayed order)</div>
        <div style={{display:"grid",gridTemplateColumns:"repeat(3,minmax(0,1fr))",gap:7}}>{CLIENT_POSITION_COLUMNS.map(c=><label key={c.key} style={{display:"flex",gap:7,alignItems:"center",fontSize:12,cursor:"pointer",background:keys.includes(c.key)?"#172b47":"#101d30",padding:"7px 9px",borderRadius:4,border:"1px solid rgba(88,166,255,.18)"}}><input type="checkbox" checked={keys.includes(c.key)} onChange={()=>toggle(c.key)}/>{c.label}</label>)}</div>
        <div style={{fontSize:11,color:"#8aa5c9",marginTop:12}}>Columns: {chosen.map(c=>c.label).join(" | ")||"None selected"}</div>
        <div style={{display:"flex",justifyContent:"flex-end",gap:8,marginTop:17}}><button onClick={()=>setOpen(false)} style={buttonStyle}>Cancel</button><button disabled={!keys.length||!selectedVessels.length} onClick={copy} style={{...buttonStyle,background:"#194c83",color:"white",opacity:keys.length&&selectedVessels.length?1:.4}}>Copy table</button></div>
      </div>
    </div>}
    {fallback&&<div style={{position:"fixed",inset:0,zIndex:9999,background:"#000b",display:"flex",alignItems:"center",justifyContent:"center"}}><div style={{background:"#0c1729",padding:18,border:"1px solid #396ba0",borderRadius:8,width:550,maxWidth:"94vw"}}><div style={{fontSize:12,color:"#8cc8ff",marginBottom:8}}>Select all and copy (Ctrl+A, Ctrl+C)</div><textarea autoFocus readOnly onFocus={e=>e.target.select()} value={fallback} style={{width:"100%",height:240,boxSizing:"border-box",background:"#081222",color:"white"}}/><button onClick={()=>{setFallback("");setOpen(false)}} style={{...buttonStyle,marginTop:10}}>Close</button></div></div>}
    {done&&<span style={{fontSize:11,color:"#43e97b"}}>Copied!</span>}
  </>;
}

function CopyPositionsButton({filtV,fmtDateShort}){
  const [copied,setCopied]=React.useState(false);
  const [fallbackText,setFallbackText]=React.useState(null);
  function buildText(){
    if(!filtV.length) return "";
    const byOp={};
    filtV.forEach(v=>{const op=v.operator||"Unknown";if(!byOp[op])byOp[op]=[];byOp[op].push(v);});
    const lines=["|| Available tonnage ||",""];
    Object.entries(byOp).sort(([a],[b])=>a.localeCompare(b)).forEach(([op,vs])=>{
      lines.push("*"+op+"*");
      vs.forEach(v=>{
        const d=fmtDateShort?fmtDateShort(v.date):v.date;
        const p=[(v.vessel||"").toUpperCase(),(v.openPort||"").toUpperCase(),(d||"").toUpperCase()];
        lines.push(p.filter(Boolean).join(" – "));
      });
      lines.push("");
    });
    return lines.join("\n").trim();
  }
  function copyPositions(){
    const text=buildText();if(!text)return;
    const ta=document.createElement("textarea");
    ta.value=text;ta.setAttribute("readonly","");
    ta.style.cssText="position:fixed;top:0;left:0;width:2px;height:2px;padding:0;border:none;outline:none;background:transparent;";
    document.body.appendChild(ta);ta.focus();ta.select();
    let ok=false;try{ok=document.execCommand("copy");}catch(e){}
    document.body.removeChild(ta);
    if(ok){setCopied(true);setTimeout(()=>setCopied(false),2500);return;}
    if(navigator.clipboard?.writeText){navigator.clipboard.writeText(text).then(()=>{setCopied(true);setTimeout(()=>setCopied(false),2500);}).catch(()=>setFallbackText(text));return;}
    setFallbackText(text);
  }
  return(<>
    <button title="Copy positions" onClick={copyPositions} style={{fontSize:11,fontWeight:600,padding:"3px 10px",borderRadius:4,cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap",border:copied?"1px solid rgba(67,233,123,0.5)":"1px solid rgba(58,130,246,0.25)",background:copied?"rgba(67,233,123,0.1)":"rgba(58,130,246,0.08)",color:copied?"#43e97b":"#79c0ff"}}>
      {copied?"✓ Copied!":filtV.length>0?`Copy (${filtV.length})`:"Copy positions"}
    </button>
    {fallbackText&&(<>
      <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.6)",zIndex:9998}} onClick={()=>setFallbackText(null)}/>
      <div style={{position:"fixed",top:"50%",left:"50%",transform:"translate(-50%,-50%)",zIndex:9999,background:"#0a1628",border:"1px solid rgba(88,166,255,0.3)",borderRadius:10,padding:"20px",width:520,maxWidth:"95vw",boxShadow:"0 12px 40px rgba(0,0,0,0.7)"}}>
        <div style={{fontSize:12,fontWeight:700,color:"#79c0ff",marginBottom:8}}>Select all (Ctrl+A) → Copy (Ctrl+C)</div>
        <textarea readOnly autoFocus value={fallbackText} onFocus={e=>e.target.select()} style={{width:"100%",height:280,background:"rgba(8,16,32,0.9)",border:"1px solid rgba(88,166,255,0.2)",borderRadius:5,color:"rgba(200,220,255,0.9)",fontFamily:"monospace",fontSize:11,padding:"8px",resize:"none",outline:"none",boxSizing:"border-box"}}/>
        <div style={{display:"flex",justifyContent:"flex-end",marginTop:10}}>
          <button onClick={()=>setFallbackText(null)} style={{fontSize:12,padding:"5px 16px",borderRadius:5,border:"1px solid rgba(58,130,246,0.3)",background:"rgba(58,130,246,0.1)",color:"#79c0ff",cursor:"pointer",fontFamily:"inherit"}}>Close</button>
        </div>
      </div>
    </>)}
  </>);
}

function SettingsMenu({mobile,onToggleLayout,layoutOverride}){
  const [open,setOpen]=React.useState(false);
  const [menuPos,setMenuPos]=React.useState({top:60,right:8});
  const btnRef=React.useRef(null);

  function handleTap(e){
    e.preventDefault();
    e.stopPropagation();
    if(btnRef.current){
      const r=btnRef.current.getBoundingClientRect();
      setMenuPos({top:r.bottom+6, right:Math.max(6,window.innerWidth-r.right)});
    }
    setOpen(v=>!v);
  }

  return(
    <>
      <button ref={btnRef}
        onPointerUp={handleTap}
        style={{
          fontSize:16,lineHeight:1,cursor:"pointer",
          padding:mobile?"8px 10px":"4px 8px",
          borderRadius:6,
          border:"1px solid rgba(58,130,246,0.25)",
          background:"transparent",
          color:"rgba(140,190,255,0.7)",
          flexShrink:0,
          WebkitTapHighlightColor:"transparent",
          touchAction:"manipulation",
          userSelect:"none",
        }}>⚙</button>
      {open&&(
        <>
          <div style={{position:"fixed",inset:0,zIndex:9990}} onPointerUp={()=>setOpen(false)}/>
          <div style={{
            position:"fixed",top:menuPos.top,right:menuPos.right,
            zIndex:9999,width:230,maxWidth:"calc(100vw - 16px)",
            background:"#0a1628",border:"1px solid rgba(88,166,255,0.25)",
            borderRadius:10,padding:"14px 16px",
            boxShadow:"0 12px 40px rgba(0,0,0,0.8)",
            display:"flex",flexDirection:"column",gap:14,
          }}>
            {onToggleLayout&&(
              <div>
                <div style={{fontSize:10,color:"rgba(120,160,220,0.5)",textTransform:"uppercase",letterSpacing:"0.08em",marginBottom:7}}>Layout</div>
                <button
                  onPointerUp={e=>{e.stopPropagation();onToggleLayout();setOpen(false);}}
                  style={{fontSize:13,fontWeight:600,padding:"10px 12px",borderRadius:7,width:"100%",
                    border:"1px solid rgba(58,130,246,0.3)",background:"rgba(58,130,246,0.1)",
                    color:"rgba(160,200,255,0.9)",cursor:"pointer",fontFamily:"inherit",textAlign:"left",
                    WebkitTapHighlightColor:"transparent",touchAction:"manipulation"}}>
                  {mobile?"🖥  Switch to Desktop":"📱  Switch to Mobile"}
                  {layoutOverride&&<span style={{fontSize:9,opacity:0.45,marginLeft:8}}>override</span>}
                </button>
              </div>
            )}
            <div>
              <div style={{fontSize:10,color:"rgba(120,160,220,0.5)",textTransform:"uppercase",letterSpacing:"0.08em",marginBottom:7}}>Font size</div>
              <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
                {[80,90,100,110,120].map(z=>(
                  <button key={z}
                    onPointerUp={e=>{e.stopPropagation();document.body.style.zoom=z+"%";}}
                    style={{fontSize:13,padding:"6px 10px",borderRadius:6,
                      border:"1px solid rgba(58,130,246,0.2)",background:"rgba(14,28,58,0.8)",
                      color:"rgba(160,200,255,0.8)",cursor:"pointer",fontFamily:"inherit",
                      WebkitTapHighlightColor:"transparent",touchAction:"manipulation"}}>
                    {z}%
                  </button>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}

// Catches render errors in tab content so a crash in one tab (e.g. a
// component suspending unexpectedly) shows a recoverable message instead of
// taking the whole app down to a black screen.
class TabErrorBoundary extends React.Component {
  constructor(props){ super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error){ return { error }; }
  componentDidCatch(error, info){ console.error("Tab render error:", error, info); }
  render(){
    if (this.state.error) {
      return (
        <div style={{ padding:40, textAlign:"center", color:C.dim }}>
          <div style={{ fontSize:14, marginBottom:10 }}>⚠ Something went wrong rendering this tab.</div>
          <div style={{ fontSize:12, color:C.faint, marginBottom:16 }}>{String(this.state.error?.message||this.state.error)}</div>
          <button onClick={()=>this.setState({error:null})}
            style={{ fontSize:12, fontWeight:700, padding:"6px 16px", borderRadius:6, cursor:"pointer",
              border:"1px solid "+C.bd, background:C.bg2, color:C.tx, fontFamily:"inherit" }}>
            Try again
          </button>
          <span style={{ marginLeft:8, fontSize:12, color:C.faint }}>or reload the page if this keeps happening</span>
        </div>
      );
    }
    return this.props.children;
  }
}

function PositionControlsWrap({children,mobile}) { return mobile ? (
    <details style={{width:"100%",border:"1px solid "+C.bd,borderRadius:5,background:C.bg2,display:"block"}}>
      <summary style={{display:"block",padding:"7px 9px",cursor:"pointer",color:C.blue,fontWeight:700,listStyle:"none"}}>Position controls</summary>
      <div style={{display:"flex",gap:6,alignItems:"center",flexWrap:"wrap",padding:"0 8px 8px"}}>{children}</div>
    </details>
  ) : <>{children}</>; }

// Open-port region presets. Uses the Positions table only; AIS is not queried.
const OPEN_PORT_AREAS=[
  {id:"NWE",label:"NWE",x:111,y:65,w:91,h:64},
  {id:"BALTIC",label:"Baltic",x:242,y:32,w:103,h:71},
  {id:"BISCAY",label:"Biscay",x:69,y:158,w:102,h:55},
  {id:"WMED",label:"West Med",x:153,y:233,w:122,h:54},
  {id:"EMED",label:"East Med",x:306,y:230,w:127,h:58},
  {id:"SKAW",label:"Skaw",x:208,y:113,w:84,h:39},
  {id:"UKC",label:"UKC",x:78,y:108,w:89,h:40},
  {id:"BLACKSEA",label:"Black Sea",x:365,y:158,w:105,h:49},
];
function openPortInArea(v,area){
  const port=String(v.openPort||"").toUpperCase().trim();
  if(!port||port==="EMPLOYED")return false;
  const reg=String(classifyRegion(port)||"").toUpperCase();
  const has=(...names)=>names.some(n=>port.includes(n));
  if(area==="NWE")return ["WCUK","ECUK","CANAL","SKAW"].includes(reg)||has("ARA","ROTTERDAM","ANTWERP","AMSTERDAM","GHENT","TERNEUZEN","THAMES","TEES","HAMBURG","IMMINGHAM","LE HAVRE","DUNKIRK","NWE");
  if(area==="BALTIC")return reg==="BALTIC"||has("BALTIC","GDANSK","GDYNIA","RIGA","TALLINN","KLAIPEDA","STOCKHOLM","HELSINKI","GOTHENBURG","BROFJORDEN","STENUNGSUND");
  if(area==="BISCAY")return reg==="BISCAY"||has("BISCAY","BILBAO","GIJON","SANTANDER","BORDEAUX","LA PALLICE","NANTES","FERROL");
  if(area==="SKAW")return reg==="SKAW"||has("SKAW","SKAGEN","FREDERICIA","AARHUS","FREDERIKSHAVN");
  if(area==="UKC")return ["WCUK","ECUK","CANAL"].includes(reg)||has("UKC","ARA","ROTTERDAM","ANTWERP","THAMES","TEES","IMMINGHAM","GRANGEMOUTH");
  if(area==="WMED")return has("WEST MED","WMED","MARSEILLE","FOS","LAVERA","GENOA","SAVONA","LIVORNO","BARCELONA","TARRAGONA","VALENCIA","CARTAGENA","ALGECIRAS","GIBRALTAR","MALAGA","PALERMO","NAPLES","CAGLIARI");
  if(area==="EMED")return has("EAST MED","EMED","PIRAEUS","ELEFSIS","ISTANBUL","IZMIT","MERSIN","ISKENDERUN","ALEXANDRIA","HAIFA","LIMASSOL","TRIESTE","RIJEKA","VENICE");
  if(area==="BLACKSEA")return has("BLACK SEA","BLACKSEA","CONSTANTA","NOVOROSSIYSK","ODESSA","VARNA","BURGAS","SAMSUN","TUAPSE");
  return false;
}
// Uses the same Mapbox GL library and dark-v11 basemap as FreightMapTab.
// Polygons are maritime BROKING regions; classification is by open port, not AIS.
// Maritime polygons deliberately follow SEA corridors, not land-based country zones.
// These are visual selection zones; vessel membership comes from Open Port text.
// Clickable maritime zones: markers sit on water, with no polygons drawn across land.
// Open-port classifications below, not AIS coordinates, determine vessel membership.
// Approximate maritime area boundaries for visual selection. Not official Signal Ocean geometry.
// Vessel filtering continues to use Positions Open Port classification, never AIS.

function OpenPortAreaMap({selected,onToggle,areas}){
 const el=useRef(null),mapRef=useRef(null),toggleRef=useRef(onToggle),selectedRef=useRef(selected);
 const [mapError,setMapError]=useState("");
 toggleRef.current=onToggle;selectedRef.current=selected;
 useEffect(()=>{
   if(!el.current||mapRef.current)return;
   mapboxgl.accessToken="pk.eyJ1IjoiaGhlbnJpa3NlbiIsImEiOiJjbXBhcWMyczMwMDVnMnNzaHd6emI4ampuIn0.u98OZhtN61S6IK23gV6ZYg";
   let map;
   try{
     map=new mapboxgl.Map({container:el.current,style:"mapbox://styles/mapbox/dark-v11",
       center:[12,48],zoom:2.5,minZoom:2,maxZoom:9,projection:"mercator",renderWorldCopies:false,attributionControl:false});
     mapRef.current=map;
     map.addControl(new mapboxgl.NavigationControl({showCompass:false}),"top-right");
     map.on("error",e=>{if(e.error?.message)setMapError("Mapbox: "+e.error.message);});
     map.on("load",()=>{
       const features=areas.map(z=>({type:"Feature",properties:{id:z.id,label:z.label,color:z.color||"#58a6ff"},
         geometry:{type:"Polygon",coordinates:[z.coords]}}));
       map.addSource("position-sea-areas",{type:"geojson",data:{type:"FeatureCollection",features}});
       map.addLayer({id:"position-area-fill",type:"fill",source:"position-sea-areas",
         paint:{"fill-color":["coalesce",["get","color"],"#58a6ff"],"fill-opacity":0.16}});
       map.addLayer({id:"position-area-outline",type:"line",source:"position-sea-areas",
         paint:{"line-color":"#82a9ce","line-width":1.5,"line-opacity":0.9}});
       const labels=areas.map(z=>({type:"Feature",properties:{id:z.id,label:z.label},
         geometry:{type:"Point",coordinates:z.center}}));
       map.addSource("position-sea-labels",{type:"geojson",data:{type:"FeatureCollection",features:labels}});
       map.addLayer({id:"position-area-labels",type:"symbol",source:"position-sea-labels",
         layout:{"text-field":["get","label"],"text-size":11,"text-font":["DIN Pro Bold","Arial Unicode MS Bold"],"text-allow-overlap":true,"text-ignore-placement":true},
         paint:{"text-color":"#f0f7ff","text-halo-color":"#102033","text-halo-width":2}});
       const pick=e=>{
         const f=map.queryRenderedFeatures(e.point,{layers:["position-area-labels","position-area-fill"]});
         if(f?.[0]?.properties?.id)toggleRef.current(f[0].properties.id);
       };
       map.on("click",pick);
       map.on("mousemove",e=>{map.getCanvas().style.cursor=map.queryRenderedFeatures(e.point,{layers:["position-area-labels","position-area-fill"]}).length?"pointer":"";});
       const ids=[...selectedRef.current],active=["in",["get","id"],["literal",ids]];
       map.setPaintProperty("position-area-fill","fill-opacity",["case",active,0.52,0.16]);
       map.setPaintProperty("position-area-outline","line-width",["case",active,3,1.5]);
       map.resize();
     });
   }catch(e){setMapError(e.message||"Unable to initialize Mapbox");}
   return ()=>{mapRef.current=null;map?.remove();};
 },[]);
 useEffect(()=>{
   const map=mapRef.current;
   if(!map?.getSource("position-sea-areas"))return;
   const features=areas.map(z=>({type:"Feature",properties:{id:z.id,label:z.label,color:z.color||"#58a6ff"},geometry:{type:"Polygon",coordinates:[z.coords]}}));
   map.getSource("position-sea-areas").setData({type:"FeatureCollection",features});
   map.getSource("position-sea-labels")?.setData({type:"FeatureCollection",features:areas.map(z=>({type:"Feature",properties:{id:z.id,label:z.label},geometry:{type:"Point",coordinates:z.center}}))});
 },[areas]);
 useEffect(()=>{
   const map=mapRef.current;
   if(!map?.getLayer("position-area-fill"))return;
   const active=["in",["get","id"],["literal",[...selected]]];
   map.setPaintProperty("position-area-fill","fill-opacity",["case",active,0.52,0.16]);
   map.setPaintProperty("position-area-fill","fill-color",["case",active,"#488bd0",["coalesce",["get","color"],"#58a6ff"]]);
   map.setPaintProperty("position-area-outline","line-color",["case",active,"#b4dfff","#82a9ce"]);
   map.setPaintProperty("position-area-outline","line-width",["case",active,3,1.5]);
 },[selected]);
 return <div style={{position:"relative",width:"100%",height:305,borderRadius:7,overflow:"hidden",border:"1px solid #30445d"}}>
   <div ref={el} style={{width:"100%",height:"100%"}}/>
   {mapError&&<div style={{position:"absolute",bottom:4,left:4,right:4,background:"#331b24",color:"#ff9ba6",fontSize:10,padding:6}}>{mapError}</div>}
 </div>;
}

// Keep the visible date compact, but expose the precise report/update on hover.
function positionTimestampTooltip(v){
  const fmt=value=>{
    if(!value)return "";
    const d=new Date(value);
    if(!Number.isFinite(d.getTime()))return "";
    return new Intl.DateTimeFormat("en-GB",{
      day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",
      second:"2-digit",hourCycle:"h23",timeZone:"Europe/Oslo",timeZoneName:"short"
    }).format(d);
  };
  const updated=v.updatedAt||v._brokerSource?.updated_at;
  const report=v.fileDate||v._brokerSource?.file_date;
  const lines=[];
  if(fmt(updated))lines.push("Updated: "+fmt(updated));
  if(fmt(report)&&(!fmt(updated)||Date.parse(report)!==Date.parse(updated)))lines.push("Report timestamp: "+fmt(report));
  return lines.join("\n");
}

function DesktopApp({positionsReady:primaryPositionsReady,vessels:primaryVessels,cargoes,cargoTotal,onCargoRows,onCargoTotal,onUpdateV:primaryUpdateV,onRenameV:primaryRenameV,onUpdateC,onAddVessels:primaryAddVessels,onAddCargoes,onAddV:primaryAddV,onAddC,onDelV:primaryDelV,onDelC,hasMore,onLoadMore,onCargoSearch,vesselDBLoaded,vesselDBLoading,onLoadVesselDB,externalPositionsFileDate:primaryFileDate,copyVessels=[],copyPositionsReady=false,copyFileDate,copyBusy,copyError,onLoadCopyPositions,onCopyActiveChange,onCopyUpdateV,onCopyRenameV,onCopyAddVessels,onCopyAddV,onCopyDelV,offlineIndicator,mobile:mobileProp,onToggleLayout,layoutOverride}){
  const [maritimeAreas,setMaritimeAreas]=useState(readMaritimeRegions);
  useEffect(()=>{
    let alive=true;
    supabase.from("tag_settings").select("value").eq("key",SEA_REGION_KEY).maybeSingle().then(({data,error})=>{
      if(!alive||error||!Array.isArray(data?.value))return;
      const next=normalizeMaritimeRegions(data.value);
      setMaritimeAreas(next);localStorage.setItem(SEA_REGION_KEY,JSON.stringify(next));
    });
    const update=e=>setMaritimeAreas(normalizeMaritimeRegions(e.detail||readMaritimeRegions()));
    window.addEventListener("signal-maritime-regions-updated",update);
    return()=>{alive=false;window.removeEventListener("signal-maritime-regions-updated",update)};
  },[]);
  // ── PIN config ───────────────────────────────────────────────────────────
  const DEFAULT_USER_TABS = ["pos","cargo","clients"];

  const [unlocked, setUnlocked] = React.useState(false); // always ask on load
  const [userTabs,setUserTabs] = React.useState(DEFAULT_USER_TABS);
  const [quickAccess,setQuickAccess] = React.useState([]);
  const [pinInput, setPinInput] = React.useState("");
  const [pinError, setPinError] = React.useState(false);
  const [pinMessage,setPinMessage]=React.useState("");
  const [guestMode, setGuestMode] = React.useState(false); // true = restricted User (kept name to avoid unrelated navigation changes)
  const [currentAppUser,setCurrentAppUser] = React.useState(null);

  // Login-screen live feeds. Fail quietly so the PIN screen always remains usable.
  const [loginMarkets,setLoginMarkets]=React.useState({
    brent:null,mgoAra:null,mgoSingapore:null,mgoUsg:null,updatedAt:null
  });
  const [loginNews,setLoginNews]=React.useState([]);
  const [loginFeedLoading,setLoginFeedLoading]=React.useState(true);

  // Per-user tab access is loaded after that user's PIN is accepted.
  React.useEffect(()=>{
    const onUserAccess=e=>{if(currentAppUser?.id===e.detail?.userId&&Array.isArray(e.detail?.tabs))setUserTabs(e.detail.tabs.filter(id=>id!=="settings"));};
    window.addEventListener("user-access-updated",onUserAccess);
    const refreshQuick=e=>{if(String(currentAppUser?.id)===String(e.detail?.userId))setQuickAccess(e.detail?.quick||[])};
    window.addEventListener("quick-access-updated",refreshQuick);
    return()=>{window.removeEventListener("user-access-updated",onUserAccess);window.removeEventListener("quick-access-updated",refreshQuick)};
  },[currentAppUser?.id]);

  React.useEffect(()=>{
    if(unlocked)return;
    let alive=true;
    const loadLoginFeeds=async()=>{
      try{
        const [mktRes,newsRes]=await Promise.allSettled([
          Promise.all([
            fetch("/api/login-market",{cache:"no-store"}).then(r=>r.ok?r.json():null).catch(()=>null),
            fetch("/api/bunkers",{cache:"no-store"}).then(r=>r.ok?r.json():null).catch(()=>null)
          ]).then(([market,bunker])=>{
            const valid=v=>v!==null&&v!==undefined&&v!==""&&Number.isFinite(Number(v))&&Number(v)>0?Number(v):null;
            return {...(market||{}),mgoAra:valid(bunker?.ARA_MGO),mgoSingapore:valid(bunker?.SIN_MGO),mgoUsg:valid(bunker?.HOU_MGO),bunkerDate:bunker?.date||null};
          }),
          fetch("/api/login-news",{cache:"no-store"}).then(r=>r.ok?r.json():null)
        ]);
        if(!alive)return;
        const liveMarket=mktRes.status==="fulfilled"&&mktRes.value?mktRes.value:null;
        if(liveMarket)setLoginMarkets(v=>({...v,...liveMarket}));

        // Do not overwrite the live market response with a cached bunker price.
        // If the live feed cannot provide a port, display unavailable rather
        // than an old quote that looks current.

        // The API already returns newest-first news. Do not re-parse the display
        // date in the browser: locale-formatted RSS dates were being rejected,
        // leaving only the two placeholder cards on the start page.
        if(newsRes.status==="fulfilled"&&Array.isArray(newsRes.value?.items)){
          setLoginNews(newsRes.value.items.filter(n=>n&&n.title).slice(0,8));
        }
      }catch(_){}
      finally{if(alive)setLoginFeedLoading(false);}
    };
    loadLoginFeeds();
    const timer=setInterval(loadLoginFeeds,60*60*1000);
    return()=>{alive=false;clearInterval(timer);};
  },[unlocked]);

  // Pull the shared tag catalog (list/colors/scopes) down from Supabase once
  // on load, so tags created/colored on one device show correctly on others.
  useEffect(()=>{ pullTagsFromCloud(); },[]);

  // vesselDB was designed as an on-demand load via onLoadVesselDB, but nothing
  // in this component was actually calling it — meaning manually pasted/parsed
  // positions never got spec enrichment (DWT/built/coating/etc) because the
  // lookup table was always empty. Load it once on mount instead.
  // TankPos owns the vessel master startup load; do not issue a duplicate request here.



  // No sessionStorage — PIN required on every load/refresh/new tab

  useEffect(()=>{const update=e=>setCurrentAppUser(e.detail);window.addEventListener('broker-identity-updated',update);return()=>window.removeEventListener('broker-identity-updated',update);},[]);

  async function submitPin(p){
    try{
      setPinMessage("");
      const user=await brokerLogin(String(p));
      const isAdmin=user.role==="admin";
      let tabs=DEFAULT_USER_TABS;
      if(!isAdmin){
        const {data:access}=await supabase.from("tag_settings").select("value").eq("key","user_tabs_"+user.id).maybeSingle();
        const raw=access?.value, configured=Array.isArray(raw)?raw:Array.isArray(raw?.tabs)?raw.tabs:null;
        tabs=(configured||DEFAULT_USER_TABS).filter(id=>id!=="settings");
      }
      if(isAdmin)setQuickAccess(["ask_ai","intel_vault","fleet_quick","worklist"]);
      else {const {data:qaccess}=await supabase.from("tag_settings").select("value").eq("key","user_quick_access_"+user.id).maybeSingle();setQuickAccess(Array.isArray(qaccess?.value)?qaccess.value:[])}
      const {data:zoomPref}=await supabase.from("tag_settings").select("value").eq("key","user_default_zoom_"+user.id).maybeSingle();
      const savedZoom=Number(zoomPref?.value);
      document.body.style.zoom=[80,90,100,110,120].includes(savedZoom)?savedZoom+"%":"100%";
      localStorage.setItem("signal_user",String(user.initials||"").toUpperCase());
      setCurrentAppUser(user); setUserTabs(tabs); setGuestMode(!isAdmin); setUnlocked(true); setPinInput("");
    }catch(_){
      setPinMessage(String(_?.message||"Incorrect PIN"));setPinError(true); setPinInput(""); setTimeout(()=>setPinError(false),2500);
    }
  }

  React.useEffect(()=>{
    if(unlocked) return;
    function onKey(e){
      if(e.key>="0"&&e.key<="9"){
        setPinInput(p=>{
          const next=p+e.key;
          if(next.length===4) setTimeout(()=>submitPin(next),0);
          return next.length<=4?next:p;
        });
      } else if(e.key==="Backspace"){
        setPinInput(p=>p.slice(0,-1));
      }
    }
    window.addEventListener("keydown",onKey);
    return()=>window.removeEventListener("keydown",onKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[unlocked]);
  // ────────────────────────────────────────────────────────────────────────
  const [tab,setTab]=useState(()=>guestMode?"pos":"pos");
  const copyActive=tab==="poscopy"&&(!guestMode||userTabs.includes("poscopy"));
  const positionsActive=tab==="pos"||copyActive;
  const vessels=copyActive?copyVessels:primaryVessels;
  const positionsReady=copyActive?copyPositionsReady:primaryPositionsReady;
  const externalPositionsFileDate=copyActive?copyFileDate:primaryFileDate;
  const externalHistoryTable=copyActive?"positions_external_copy":"positions_external";
  const onUpdateV=copyActive?onCopyUpdateV:primaryUpdateV;
  const onRenameV=copyActive?onCopyRenameV:primaryRenameV;
  const onAddVessels=copyActive?onCopyAddVessels:primaryAddVessels;
  const onAddV=copyActive?onCopyAddV:primaryAddV;
  const onDelV=copyActive?onCopyDelV:primaryDelV;
  useEffect(()=>{const active=Boolean(unlocked&&copyActive);onCopyActiveChange?.(active);if(active)onLoadCopyPositions?.();return()=>onCopyActiveChange?.(false);},[unlocked,copyActive,onLoadCopyPositions,onCopyActiveChange]);
  // Legacy consumers needing the whole archive get an explicit, shared
  // in-memory snapshot, not the current paginated Cargoes results.
  const cargoHistory=useCargoHistorySnapshot();
  const [aiCargoOpen,setAiCargoOpen]=useState(false);
  const cargoHistoryButton={fontSize:11,fontWeight:700,padding:"5px 9px",border:"1px solid #34577b",background:"#10223b",color:"#b7d9fa",borderRadius:5,cursor:"pointer",fontFamily:"inherit"};
  useEffect(()=>{if(unlocked&&tab==="matrix")cargoHistory.load();},[unlocked,tab,cargoHistory.load]);
  // Mount expensive tabs on first visit, then retain their state when switching away.
  const [visitedHeavyTabs,setVisitedHeavyTabs]=useState(()=>new Set());
  useEffect(()=>{if(tab==="fix"||tab==="fleet")setVisitedHeavyTabs(prev=>prev.has(tab)?prev:new Set([...prev,tab]));},[tab]);
  const [dashboardFixingImport,setDashboardFixingImport]=useState(null);
  const handleImportFixingWindow=useCallback(payload=>{
    setCopyReportSelection(null);
    setDashboardFixingImport({...payload,requestId:`${Date.now()}-${Math.random().toString(36).slice(2)}`});
    React.startTransition(()=>setTab("reports"));
  },[]);
  // CargoesMaster dispatches this event from the “To Report” action.
  // Keep the actual cargo records (not only their IDs) for ReportsTab import.
  const [reportCargoes,setReportCargoes]=useState([]);
  const [copyReportSelection,setCopyReportSelection]=useState(null);
  useEffect(()=>{
    const receiveCargoes=e=>{
      const rows=Array.isArray(e.detail?.cargoes)?e.detail.cargoes:[];
      if(!rows.length)return;
      setCopyReportSelection(null);
      setReportCargoes(rows);
      React.startTransition(()=>setTab("reports"));
    };
    window.addEventListener("steem:send-cargoes-to-report",receiveCargoes);
    return()=>window.removeEventListener("steem:send-cargoes-to-report",receiveCargoes);
  },[]);

  const [search,setSearch]=useState("");
  const [filters,setFilters]=useState(new Set());
  const [posTagFilter,setPosTagFilter]=useState(new Set());
  // Independent, refresh-persistent preview shortlist: tag choices and starred vessels.
  const [previewTags,setPreviewTags]=useState(()=>{
    try{return new Set(JSON.parse(personalCacheGet("steem_positions_preview_tags")||"[]"));}catch{return new Set();}
  });
  const [previewManual,setPreviewManual]=useState(()=>{try{return new Set(JSON.parse(personalCacheGet("steem_positions_preview_manual")||"[]"));}catch{return new Set();}});
  const [previewTagMenu,setPreviewTagMenu]=useState(false);
  useEffect(()=>{try{personalCacheSet("steem_positions_preview_manual",JSON.stringify([...previewManual]));}catch{}},[previewManual]);
  const [confirmClearPreview,setConfirmClearPreview]=useState(false);
  const [previewSaved,setPreviewSaved]=useState(()=>{
    try{return JSON.parse(personalCacheGet("steem_positions_preview_saved")||"false");}catch{return false;}
  });
  useEffect(()=>{try{personalCacheSet("steem_positions_preview_tags",JSON.stringify([...previewTags]));}catch{}},[previewTags]);
  useEffect(()=>{try{personalCacheSet("steem_positions_preview_saved",JSON.stringify(previewSaved));}catch{}},[previewSaved]);

  const [coatingFilter,setCoatingFilter]=useState(new Set());
  const [dwtRange,setDwtRange]=useState({min:"",max:""});
  const [builtRange,setBuiltRange]=useState({min:"",max:""});
  const [loaRange,setLoaRange]=useState({min:"",max:""});
  const [beamRange,setBeamRange]=useState({min:"",max:""});
  const [openDateFilter,setOpenDateFilter]=useState({quick:"",from:"",to:""});

  // Open-date slider is forward-looking only: today -> latest future open position.
  const openDateBounds=useMemo(()=>{
    const vals=(vessels||[]).map(v=>daysBetween(v.date)).filter(d=>d!==null&&isFinite(d)&&d>=0);
    if(!vals.length) return {min:0,max:1};
    return {min:0,max:Math.max(1,...vals)};
  },[vessels]);
  const isoFromDayOffset=useCallback((offset)=>{
    const d=new Date(); d.setHours(12,0,0,0); d.setDate(d.getDate()+Number(offset||0));
    const day=String(d.getDate()).padStart(2,"0");
    const mon=d.toLocaleDateString("en-GB",{month:"short"});
    return `${day} ${mon}`;
  },[]);
  const openDateSliderFrom=openDateFilter.from?daysBetween(openDateFilter.from):openDateBounds.min;
  const openDateSliderTo=openDateFilter.to?daysBetween(openDateFilter.to):openDateBounds.max;
  const openDateLabel=(offset)=>{
    const d=new Date(); d.setHours(12,0,0,0); d.setDate(d.getDate()+Number(offset||0));
    return d.toLocaleDateString("en-GB",{day:"numeric",month:"short"});
  };
  const openDateRailRef=useRef(null);
  const openDateLowRef=useRef(null);
  const openDateHighRef=useRef(null);
  const openDateFillRef=useRef(null);
  const openDateLowLabelRef=useRef(null);
  const openDateHighLabelRef=useRef(null);
  const OpenDateRangeSlider=()=>{
    const lo=Math.min(openDateSliderFrom??openDateBounds.min,openDateSliderTo??openDateBounds.max);
    const hi=Math.max(openDateSliderFrom??openDateBounds.min,openDateSliderTo??openDateBounds.max);
    const span=Math.max(1,openDateBounds.max-openDateBounds.min);
    const leftPct=((lo-openDateBounds.min)/span)*100;
    const rightPct=((hi-openDateBounds.min)/span)*100;
    const dragHandle=(which,e)=>{
      e.preventDefault();
      const target=e.currentTarget;
      target.setPointerCapture?.(e.pointerId);
      let pending=which==="low"?lo:hi;
      const move=(ev)=>{
        const rect=openDateRailRef.current?.getBoundingClientRect();
        if(!rect||!rect.width)return;
        const pct=Math.max(0,Math.min(1,(ev.clientX-rect.left)/rect.width));
        let n=Math.round(openDateBounds.min+pct*span);
        if(which==="low") n=Math.min(n,hi); else n=Math.max(n,lo);
        pending=n;
        const p=((n-openDateBounds.min)/span)*100;
        if(which==="low"){
          if(openDateLowRef.current) openDateLowRef.current.style.left=p+"%";
          if(openDateLowLabelRef.current) openDateLowLabelRef.current.textContent=openDateLabel(n);
          if(openDateFillRef.current){openDateFillRef.current.style.left=p+"%";openDateFillRef.current.style.width=Math.max(0,rightPct-p)+"%";}
        }else{
          if(openDateHighRef.current) openDateHighRef.current.style.left=p+"%";
          if(openDateHighLabelRef.current) openDateHighLabelRef.current.textContent=openDateLabel(n);
          if(openDateFillRef.current) openDateFillRef.current.style.width=Math.max(0,p-leftPct)+"%";
        }
      };
      const up=()=>{
        window.removeEventListener("pointermove",move);window.removeEventListener("pointerup",up);
        const nextLo=which==="low"?pending:lo;
        const nextHi=which==="high"?pending:hi;
        setOpenDateFilter({quick:"",from:nextLo<=openDateBounds.min?"":isoFromDayOffset(nextLo),to:nextHi>=openDateBounds.max?"":isoFromDayOffset(nextHi)});
        setPosPage(1);
      };
      window.addEventListener("pointermove",move,{passive:false});
      window.addEventListener("pointerup",up,{once:true});
    };
    return <div style={{display:"flex",alignItems:"center",gap:6,minWidth:0,maxWidth:"100%",width:"100%",flex:"1 1 240px"}}>
      <span ref={openDateLowLabelRef} style={{fontSize:10,color:"#7dd3fc",minWidth:46,textAlign:"right",whiteSpace:"nowrap",marginRight:4}}>{openDateLabel(lo)}</span>
      <div ref={openDateRailRef} style={{position:"relative",height:20,flex:"1 1 120px",minWidth:70,touchAction:"none"}}>
        <div style={{position:"absolute",left:0,right:0,top:9,height:2,background:"rgba(88,166,255,.20)",borderRadius:2}}/>
        <div ref={openDateFillRef} style={{position:"absolute",left:`${leftPct}%`,width:`${Math.max(0,rightPct-leftPct)}%`,top:9,height:2,background:"#38bdf8",borderRadius:2}}/>
        <button ref={openDateLowRef} type="button" aria-label="Earliest open date" onPointerDown={e=>dragHandle("low",e)}
          style={{position:"absolute",left:`${leftPct}%`,top:2,transform:"translateX(-50%)",width:16,height:16,borderRadius:"50%",padding:0,background:C.bg2,border:"2px solid #7dd3fc",boxShadow:"0 0 0 2px rgba(56,189,248,.10)",cursor:"ew-resize",zIndex:3,touchAction:"none"}}/>
        <button ref={openDateHighRef} type="button" aria-label="Latest open date" onPointerDown={e=>dragHandle("high",e)}
          style={{position:"absolute",left:`${rightPct}%`,top:2,transform:"translateX(-50%)",width:16,height:16,borderRadius:"50%",padding:0,background:C.bg2,border:"2px solid #7dd3fc",boxShadow:"0 0 0 2px rgba(56,189,248,.10)",cursor:"ew-resize",zIndex:4,touchAction:"none"}}/>
      </div>
      <span ref={openDateHighLabelRef} style={{fontSize:10,color:"#7dd3fc",minWidth:46,whiteSpace:"nowrap",marginLeft:4}}>{openDateLabel(hi)}</span>
      {(openDateFilter.from||openDateFilter.to)&&<button onClick={()=>{setOpenDateFilter({quick:"",from:"",to:""});setPosPage(1);}} style={{background:"transparent",border:"1px solid rgba(255,107,107,.35)",color:C.red,borderRadius:4,fontSize:10,cursor:"pointer",padding:"2px 5px"}}>✕</button>}
    </div>;
  };
  const [sortK,setSortK]=useState("fileDate");
  const [sortD,setSortD]=useState(-1);
  const [sel,setSel]=useState(null);
  const [showVesselPopout,setShowVesselPopout]=useState(false);
  const [popoutVessel,setPopoutVessel]=useState(null);
  const [contextMenu,setContextMenu]=useState(null);
  const [opFilter,setOpFilter]=useState(null);
  const [updFilter,setUpdFilter]=useState(""); // "" | "today" | "week"
  const [bucketFilters,setBucketFilters]=useState(new Set()); // set of active bucket keys

  // Configurable navigation — declared after guestMode/GUEST_TABS/tab/bucketFilters
  // so all referenced bindings are initialized before these hooks evaluate.
  const [navConfig,setNavConfig]=useState(navLoad);
  const [mobileNavOpen,setMobileNavOpen]=useState(false);
  const mobileNavTouchX=useRef(null);
  useEffect(()=>{
    const h=e=>setNavConfig(navNorm(e.detail||navLoad()));
    window.addEventListener("navigation-config-updated",h);
    (async()=>{
      try{
        const {data}=await supabase.from("tag_settings").select("value").eq("key",NAV_CLOUD_KEY).maybeSingle();
        if(data?.value){
          const n=navNorm(data.value);
          setNavConfig(n);
          try{localStorage.setItem(NAV_KEY,JSON.stringify(n));}catch{}
        }
      }catch{}
    })();
    return()=>window.removeEventListener("navigation-config-updated",h);
  },[]);
  const navMeta=useMemo(()=>Object.fromEntries(NAV_ITEMS.map(([id,label,col,icon])=>[id,{label,col,icon}])),[]);
  const navIds=useMemo(()=>navConfig.order.filter(id=>id!=="tce"&&(!guestMode||userTabs.includes(id)||(id==="map"&&userTabs.includes("tce")))&&!navConfig.hidden.includes(id)),[navConfig,guestMode,userTabs]);
  const navCount=id=>id==="pos"?primaryVessels.length:id==="poscopy"?copyVessels.length:id==="cargo"?(cargoTotal||cargoes.length):0;
  const [freightHubTab,setFreightHubTab]=useState("tce");
  const goNav=id=>React.startTransition(()=>{setCopyReportSelection(null);if(id==="tce")setFreightHubTab("tce");setTab(id==="tce"?"map":id);setBucketFilters(new Set());setMobileNavOpen(false)});
 const [posFileDaysBack,setPosFileDaysBack]=useState(90);
const [posPage,setPosPage]=useState(1);
const POS_PAGE_SIZE=100;
const [superRegionFilter,setSuperRegionFilter]=useState(new Set());
const [segmentFilter,setSegmentFilter]=useState(new Set());
const [dwtFilter,setDwtFilter]=useState(new Set()); // multi-select Set
const [builtFilter,setBuiltFilter]=useState(new Set()); // multi-select Set
const [positionFilterView,setPositionFilterView]=useState("filters");
const [openPortAreas,setOpenPortAreas]=useState(new Set());
const [vesselAgeFilter,setVesselAgeFilter]=useState("");
  const [cSearch,setCSearch]=useState("");const [cFilter,setCFilter]=useState("ALL");const [cDateFilter,setCDateFilter]=useState("");
  const [cTimeFilter,setCTimeFilter]=useState("");
  const [cGradeFilter,setCGradeFilter]=useState("");
  const [cLaycanMonthFilter,setCLaycanMonthFilter]=useState("");
  const [cLaycanYearFilter,setCLaycanYearFilter]=useState("");
  const [cTagFilter,setCTagFilter]=useState("");
  const [cExRegionFilter,setCExRegionFilter]=useState("");
  const [cToRegionFilter,setCToRegionFilter]=useState("");
  const [pendingParseTag,setPendingParseTag]=useState("");
  const [customParseTag,setCustomParseTag]=useState("");

  function getWeekBounds(offset=0){
    const now=new Date();now.setHours(0,0,0,0);
    const dow=(now.getDay()+6)%7;
    const mon=new Date(now);mon.setDate(now.getDate()-dow+offset*7);
    const sun=new Date(mon);sun.setDate(mon.getDate()+6);
    return[mon,sun];
  }
  // Removed unused weekly/monthly count effects (26 requests on every login).
  // CargoesMaster loads the existing monthly aggregate RPC when its chart opens.
  function inRange(dateStr,from,to){if(!dateStr)return false;const d=new Date(dateStr);d.setHours(0,0,0,0);return d>=from&&d<=to;}
  const CARGO_COLUMN_KEYS=["select","status","vessel","charterer","qty","cargo","load","disch","from","to","freight","comment","tag","updated","badge","delete"];
  const QF_COLUMN_KEYS=["select","status","ex_region","to_region","p_and_c","intelligence","vessel","charterer","qty","cargo","load","disch","from","to","freight","comment","tag","source","updated","badge","delete"];
  const QF_DEFAULT_VISIBLE=["select","status","ex_region","to_region","p_and_c","intelligence","vessel","charterer","qty","cargo","load","disch","from","to","freight","comment","badge","delete"];
  function loadVisibleCols(key,defaults){
    try{const raw=JSON.parse(personalCacheGet(key)||"null");return new Set(Array.isArray(raw)&&raw.length?raw:defaults);}
    catch{return new Set(defaults);}
  }
  const [cargoVisibleCols,setCargoVisibleCols]=useState(()=>loadVisibleCols("signal_cargo_visible_columns",CARGO_COLUMN_KEYS));
  const [qfVisibleCols,setQfVisibleCols]=useState(()=>loadVisibleCols("signal_qf_visible_columns",QF_DEFAULT_VISIBLE));
  const [cargoColumnsOpen,setCargoColumnsOpen]=useState(false);
  const [cargoColumnsPos,setCargoColumnsPos]=useState({top:0,left:0});
  useEffect(()=>{try{personalCacheSet("signal_cargo_visible_columns",JSON.stringify([...cargoVisibleCols]));}catch{}},[cargoVisibleCols]);
  useEffect(()=>{try{personalCacheSet("signal_qf_visible_columns",JSON.stringify([...qfVisibleCols]));}catch{}},[qfVisibleCols]);
  const [cSortK,setCsortK]=useState("updated");
  const [selCargoes,setSelCargoes]=useState(()=>new Set());const [cSortD,setCsortD]=useState(-1);
  const [bulkCargoTagOpen,setBulkCargoTagOpen]=useState(false);
  const [bulkCargoTagPos,setBulkCargoTagPos]=useState({top:0,left:0});
  const bulkCargoTagBtnRef=React.useRef(null);
  const [selVessels,setSelVessels]=useState(()=>new Set());
  const [bulkPosTagOpen,setBulkPosTagOpen]=useState(false);
  const [bulkPosTagPos,setBulkPosTagPos]=useState({top:0,left:0});
  const bulkPosTagBtnRef=React.useRef(null);
  const [history,setHistory]=useState([]);
  useEffect(()=>{loadHistory().then(setHistory);},[primaryVessels]);
  const [intelItems,setIntelItems]=useState([]);
  const [pendingDel,setPendingDel]=useState(null);
  const [showAddVessel,setShowAddVessel]=useState(false);
  const [showAddCargo,setShowAddCargo]=useState(false);
  // "Save for later" vessel set — persists in localStorage per session
  const [savedVessels,setSavedVessels]=useState(()=>{
    try{return new Set(JSON.parse(personalCacheGet("signal_saved_vessels")||"[]"));}catch{return new Set();}
  });

  function persistSavedVessels(next){personalCacheSet("signal_saved_vessels",JSON.stringify([...next]));}

  function toggleSavedVessel(name){
    setSavedVessels(prev=>{
      const next=new Set(prev);
      next.has(name)?next.delete(name):next.add(name);
      persistSavedVessels(next);
      return next;
    });
  }

  function clearSavedVessels(){setSavedVessels(new Set());personalCacheRemove("signal_saved_vessels");}
  // Inter UKC config — loaded from localStorage (editable in Settings)
  const [showSavedOnly,setShowSavedOnly]=useState(false);
  const [fixingPanelTab,setFixingPanelTab]=useState("Open Segments");
  const [fixingExpanded,setFixingExpanded]=useState(false);
  useEffect(()=>{
    if(!fixingExpanded||fixingPanelTab!=="History") return;
    const id=requestAnimationFrame(()=>{
      const svg=document.querySelector(".fixing-history-fill svg");
      if(svg) svg.setAttribute("preserveAspectRatio","none");
    });
    return()=>cancelAnimationFrame(id);
  },[fixingExpanded,fixingPanelTab]);
  const [aisPanelTab,setAisPanelTab]=useState("Map");
  // Positions top-row widths (percent). Drag either divider to resize adjacent panels.
  const [positionsWidths,setPositionsWidths]=useState([32,34,34]);
  const [positionsRightCollapsed,setPositionsRightCollapsed]=useState(false);
  const positionsVisibleWidths=positionsRightCollapsed?[positionsWidths[0],positionsWidths[1]+positionsWidths[2],0]:positionsWidths;
  const positionsTopRef=useRef(null);
  const positionsDragRef=useRef(null);
  useEffect(()=>{
    const move=e=>{
      const drag=positionsDragRef.current;
      if(!drag||!positionsTopRef.current)return;
      const rect=positionsTopRef.current.getBoundingClientRect();
      const delta=(e.clientX-drag.startX)/rect.width*100;
      const widths=[...drag.widths];
      const i=drag.index;
      const change=Math.max(16-widths[i],Math.min(delta,widths[i+1]-16));
      widths[i]+=change;
      widths[i+1]-=change;
      if(drag.collapsed){const remaining=100-widths[0],ratio=drag.originalWidths[1]/(drag.originalWidths[1]+drag.originalWidths[2]);setPositionsWidths([widths[0],remaining*ratio,remaining*(1-ratio)]);}else setPositionsWidths(widths);
    };
    const up=()=>{positionsDragRef.current=null;document.body.style.cursor="";document.body.style.userSelect="";};
    window.addEventListener("pointermove",move);
    window.addEventListener("pointerup",up);
    return()=>{window.removeEventListener("pointermove",move);window.removeEventListener("pointerup",up);};
  },[]);
  const startPositionsResize=(index,e)=>{
    if(index===1&&positionsRightCollapsed)return;
    e.preventDefault();
    positionsDragRef.current={index,startX:e.clientX,widths:[...positionsVisibleWidths],originalWidths:[...positionsWidths],collapsed:positionsRightCollapsed};
    document.body.style.cursor="col-resize";
    document.body.style.userSelect="none";
  };
  const togglePositionsRight=()=>{positionsDragRef.current=null;document.body.style.cursor="";document.body.style.userSelect="";setPositionsRightCollapsed(p=>!p);};
  const positionsDivider=index=>(
    <div onPointerDown={e=>startPositionsResize(index,e)} onDoubleClick={index===1?togglePositionsRight:undefined}
      title={index===1?"Drag to resize · double-click to hide/show AIS and preview":"Drag to resize panels"}
      style={{width:index===1?18:8,flex:index===1?"0 0 18px":"0 0 8px",cursor:"col-resize",alignSelf:"stretch",display:"flex",flexDirection:"column",gap:8,alignItems:"center",justifyContent:"center",touchAction:"none"}}>
      {index===1&&<button type="button" aria-label={positionsRightCollapsed?"Expand AIS and preview":"Collapse AIS and preview"} aria-expanded={!positionsRightCollapsed} title={positionsRightCollapsed?"Show AIS / preview":"Hide AIS / preview and expand tags"} onPointerDown={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();togglePositionsRight();}} style={{width:18,height:28,padding:0,border:"1px solid #365476",borderRadius:3,background:C.bg3,color:C.blue,cursor:"pointer",fontSize:12}}>{positionsRightCollapsed?"◀":"▶"}</button>}
      <div style={{height:52,width:2,borderRadius:2,background:"#365476"}}/>
    </div>
  );

  const [posOutsiderView,setPosOutsiderView]=useState(false);
  const [outsiderSyncStatus,setOutsiderSyncStatus]=useState(null);
  function getInterUKCConfig(){
    try{return JSON.parse(localStorage.getItem("signal_interukc_config")||"null");}catch{return null;}
  }
  const defaultInterUKCConfig={
    dwtMin:15,dwtMax:21,
    owners:["Stenersen","Furetank","Carl F","Maersk","Harren","Navix","Donso","Relet"],
    reletsFrom:["Exxon","Shell","Circle K","Essar","Total","CSS SA"],
  };
  function applyInterUKCFilter(){
    const cfg=getInterUKCConfig()||defaultInterUKCConfig;
    setDwtFilter("15-20");
    setInterUKCActive(true);
    setShowSavedOnly(false);
    setPosPage(1);
  }
  const [interUKCActive,setInterUKCActive]=useState(false);
  const [posSubTags,setPosSubTags]=useState(new Set()),[previewSubTags,setPreviewSubTags]=useState(new Set());
  const availableSubTags=[...new Set(["Inter UKC",...vessels.flatMap(v=>v.subTags||[])])].sort();
  const previewMode=aisPanelTab==="Positions Preview";
  const activeSubTags=previewMode?previewSubTags:new Set([...posSubTags,...(interUKCActive?["Inter UKC"]:[])]);
  function toggleSubTag(tag){if(previewMode){setPreviewSubTags(prev=>{const n=new Set(prev);n.has(tag)?n.delete(tag):n.add(tag);return n;});}else{if(tag==="Inter UKC")setInterUKCActive(v=>!v);else setPosSubTags(prev=>{const n=new Set(prev);n.has(tag)?n.delete(tag):n.add(tag);return n;});setPosPage(1);}}
  function toggleSavedFilter(){if(previewMode)setPreviewSaved(v=>!v);else{setShowSavedOnly(v=>!v);setPosPage(1);}}
  function clearSubTagFilter(){if(previewMode)setPreviewSubTags(new Set());else{setInterUKCActive(false);setPosSubTags(new Set());setPosPage(1);}}

  const subTagSeed=useSeedPositionSubTags({vessels:primaryVessels,ready:primaryPositionsReady&&unlocked,config:getInterUKCConfig()||defaultInterUKCConfig});
  const [restoreMsg,setRestoreMsg]=useState("");
  const restoreRef=useRef(null); // {type:'vessel'|'cargo'|'all', id, label}
  // Use mobile state from TankPos (reactive, with manual override) — must be before colWidths
  const mobile = mobileProp !== undefined ? mobileProp : isMobile();

  // Mobile: hide the top header while scrolling down and slide it back in
  // as soon as the user scrolls up. Keep it visible near the top or while
  // the mobile navigation drawer is open.
  const [headerHidden,setHeaderHidden]=useState(false);
  const lastScrollY=useRef(0);
  useEffect(()=>{
    if(!mobile){ setHeaderHidden(false); return; }
    lastScrollY.current=window.scrollY||0;
    function onScroll(){
      const y=Math.max(0,window.scrollY||0);
      const delta=y-lastScrollY.current;
      if(mobileNavOpen || y<=18) setHeaderHidden(false);
      else if(delta>7 && y>70) setHeaderHidden(true);
      else if(delta<-5) setHeaderHidden(false);
      lastScrollY.current=y;
    }
    window.addEventListener("scroll",onScroll,{passive:true});
    return ()=>window.removeEventListener("scroll",onScroll);
  },[mobile,mobileNavOpen]);

  const [colWidthsV,setColWidthsV]=useState(()=>mobile?{
  Operator:null,Vessel:null,Built:null,DWT:null,Coating:null,LOA:null,Beam:null,Flag:null,CBM:null,Date:null,OpenPort:null,Comment:null,FileDate:null,Spec:null
  }:{
  Operator:150,Vessel:145,Built:60,DWT:72,Coating:78,LOA:62,Beam:56,Flag:100,CBM:78,Date:88,OpenPort:155,Comment:140,FileDate:88,Spec:72
  });
  const [colWidthsC,setColWidthsC]=useState(()=>mobile?{
  Status:55,Vessel:null,Charterer:null,Cargo:null,Qty:null,Load:null,Disch:null,LaycanStart:null,LaycanEnd:null,Freight:null,Comment:null,Updated:null
  }:{
  Status:68,Vessel:165,Charterer:165,Cargo:95,Qty:75,Load:148,Disch:148,LaycanStart:82,LaycanEnd:82,Freight:115,Comment:180,Updated:96
  });
  const [askAiExpanded,setAskAiExpanded]=useState(false);
  const [intelVaultExpanded,setIntelVaultExpanded]=useState(false);
  const [selectedAISVessels,setSelectedAISVessels]=useState([]);
  const [matrixExpanded,setMatrixExpanded]=useState(false);
  const [aisVesselSet,setAisVesselSet]=useState(new Set());
  const previousPositionSource=useRef(copyActive);
  React.useLayoutEffect(()=>{
    if(previousPositionSource.current===copyActive)return;
    previousPositionSource.current=copyActive;
    setSel(null);setSelVessels(new Set());setSelectedAISVessels([]);setAisVesselSet(new Set());
    setContextMenu(null);setPendingDel(null);setShowAddVessel(false);setShowVesselPopout(false);setPopoutVessel(null);
  },[copyActive]);
  
  // Dashboard / bunker-matrix theme styles
  const th2={
  padding:"7px 10px",
  color:"rgba(120,160,220,0.55)",
  fontWeight:700,
  fontSize:11,
  textTransform:"uppercase",
  letterSpacing:"0.08em",
  textAlign:"left",
  background:C.bg4,
  borderBottom:"1px solid rgba(58,130,246,0.14)",
  whiteSpace:"nowrap",
  verticalAlign:"middle"
};
  const td2={
  padding:"6px 10px",
  color:"#d9e8ff",
  fontWeight:500,
  fontSize:12,
  borderBottom:"1px solid rgba(255,255,255,0.035)",
  verticalAlign:"middle",
  whiteSpace:"nowrap",
};
  const tdNum = {...td2, textAlign:"right", fontVariantNumeric:"tabular-nums", textTransform:"uppercase"};
const tdCtr = {...td2, textAlign:"center", fontVariantNumeric:"tabular-nums", textTransform:"uppercase"};
const tdTxt = {...td2, textAlign:"left", textTransform:"uppercase"};
  const tableWrap={
    border:"1px solid "+C.bd,
    borderRadius:8,
    overflow:"auto",
    WebkitOverflowScrolling:"touch",
    width:"100%",
    display:"block",
    background:C.bg2,
    boxShadow:"inset 0 1px 0 rgba(88,166,255,0.06)",
  };
  const tableStyle={width:"max-content",minWidth:mobile?"1400px":"max-content",borderCollapse:"separate",borderSpacing:0,fontSize:mobile?10:11,tableLayout:mobile?"auto":"fixed",fontFamily:"sans-serif"};
  const rowBg=i=>i%2===0?"rgba(7,15,28,0.96)":"rgba(22,37,64,0.82)";
const cargoColumns = [
  { key: "select", label: "", align: "center", width: 28 },
  { key:"status",    sortKey:"Status",    label:"Status",    align:"left", width:colWidthsC.Status },
  { key:"vessel",    sortKey:"Vessel",    label:"Vessel",    align:"left", width:colWidthsC.Vessel },
  { key:"charterer", sortKey:"Charterer", label:"Charterer", align:"left", width:colWidthsC.Charterer },
  { key:"qty",       sortKey:"Qty",       label:"Qty",             align:"left", width:colWidthsC.Qty },
  { key:"cargo",     sortKey:"Cargo",     label:"Cargo",       align:"left", width:colWidthsC.Cargo },
  { key:"load",      sortKey:"Load",      label:"Load",          align:"left", width:colWidthsC.Load },
  { key:"disch",     sortKey:"Disch",     label:"Disch",       align:"left", width:colWidthsC.Disch },
  { key:"from",      sortKey:"LaycanStart",label:"From", align:"left", width:colWidthsC.LaycanStart },
  { key:"to",        sortKey:"LaycanEnd",  label:"To",   align:"left", width:colWidthsC.LaycanEnd },
  { key:"freight",   sortKey:"Freight",   label:"Freight",  align:"left", width:colWidthsC.Freight },
  { key:"comment",   sortKey:"Comment",   label:"Comment",  align:"left", width:colWidthsC.Comment },
  { key:"tag",       sortKey:"tag",       label:"Tag",            align:"left", width:80 },
  { key:"updated",   sortKey:"Updated",   label:"Updated", align:"left", width:colWidthsC.Updated },
  { key:"badge", label:"", align:"center", width:20 },
  { key: "delete", label: "", align: "center", width: 26 },
];
const quoteFixtureColumns = [
  { key: "select", label: "", align: "center", width: 28 },
  { key:"status", sortKey:"Status", label:"Status", align:"left", width:colWidthsC.Status },
  { key:"ex_region", sortKey:"ex_region", label:"Ex Region", align:"left", width:105 },
  { key:"to_region", sortKey:"to_region", label:"To Region", align:"left", width:105 },
  { key:"p_and_c", sortKey:"p_and_c", label:"P&C", align:"center", width:42 },
  { key:"intelligence", sortKey:"intelligence", label:"Intel", align:"center", width:58 },
  ...cargoColumns.slice(2,13),
  { key:"source", sortKey:"source", label:"Source", align:"left", width:120 },
  ...cargoColumns.slice(13),
];
  const th={background:C.bg2,color:C.dim,fontSize:12,fontWeight:700,textTransform:"uppercase",letterSpacing:"0.07em",padding:"6px 8px",borderBottom:"1px solid "+C.bd2,textAlign:"left",whiteSpace:"nowrap",cursor:"pointer",userSelect:"none"};
  const td={padding:"4px 7px",borderBottom:"1px solid "+C.bg2,verticalAlign:"middle",fontSize:12};
  // Vessels tagged "OUTSIDER" that currently have a known open date + port
  // get added/updated in the static outsider_vessels roster. Live position
  // tracking after that happens automatically via OutsidersTab's own IMO
  // join — this just needs to get the vessel identity in.
  function openBulkCargoTags(){
    if(!selCargoes.size)return;

    if(bulkCargoTagBtnRef.current){
      const r=bulkCargoTagBtnRef.current.getBoundingClientRect();

      // Match the zoom-aware positioning used by the Positions tag popup.
      const rawZoom=parseFloat(
        getComputedStyle(document.body).zoom ||
        document.body.style.zoom ||
        "1"
      );
      const zoom=Number.isFinite(rawZoom)&&rawZoom>0 ? rawZoom : 1;

      const popWVisual=190*zoom;
      const popHVisual=Math.min(360,58+getTagListFor("cargo").length*31)*zoom;
      const marginVisual=12;

      let leftVisual=r.left;
      if(leftVisual+popWVisual>window.innerWidth-marginVisual){
        leftVisual=r.right-popWVisual;
      }
      leftVisual=Math.max(
        marginVisual,
        Math.min(leftVisual,window.innerWidth-popWVisual-marginVisual)
      );

      let topVisual=r.bottom+5;
      if(topVisual+popHVisual>window.innerHeight-marginVisual){
        topVisual=Math.max(marginVisual,r.top-popHVisual-5);
      }

      setBulkCargoTagPos({
        top:topVisual/zoom,
        left:leftVisual/zoom
      });
    }

    setBulkCargoTagOpen(v=>!v);
  }

  async function applyTagToSelectedCargoes(tag){
    const ids=[...selCargoes];
    await Promise.all(ids.map(id=>Promise.resolve(onUpdateC(id,"tag",tag))));
    setBulkCargoTagOpen(false);
  }

  function openBulkPositionTags(){
    if(!selVessels.size)return;

    if(bulkPosTagBtnRef.current){
      const r=bulkPosTagBtnRef.current.getBoundingClientRect();

      // Use the exact same zoom-aware anchoring as the Cargo bulk-tag popup.
      const rawZoom=parseFloat(
        getComputedStyle(document.body).zoom ||
        document.body.style.zoom ||
        "1"
      );
      const zoom=Number.isFinite(rawZoom)&&rawZoom>0 ? rawZoom : 1;

      const popWVisual=190*zoom;
      const popHVisual=Math.min(360,58+getTagListFor("position").length*31)*zoom;
      const marginVisual=12;

      // Align directly under the + Tag button.
      let leftVisual=r.left;
      if(leftVisual+popWVisual>window.innerWidth-marginVisual){
        leftVisual=r.right-popWVisual;
      }
      leftVisual=Math.max(
        marginVisual,
        Math.min(leftVisual,window.innerWidth-popWVisual-marginVisual)
      );

      let topVisual=r.bottom+5;
      if(topVisual+popHVisual>window.innerHeight-marginVisual){
        topVisual=Math.max(marginVisual,r.top-popHVisual-5);
      }

      setBulkPosTagPos({
        top:topVisual/zoom,
        left:leftVisual/zoom
      });
    }

    setBulkPosTagOpen(v=>!v);
  }

  async function applyTagToSelectedVessels(tag){
    const names=[...selVessels];
    await Promise.all(names.map(name=>Promise.resolve(onUpdateV(name,"tag",tag))));
    setBulkPosTagOpen(false);
  }

  async function addSelectedToOutsiders(){
    const selected = vessels.filter(v=>selVessels.has(v.vessel));
    if(!selected.length) return;

    setOutsiderSyncStatus(`Adding ${selected.length} to Outsiders…`);
    let added=0, updated=0, failed=0;

    for(const v of selected){
      const imo = v.imoNo ? String(v.imoNo).trim() : null;
      const payload = {
        imo,
        vessel: v.vessel || null,
        dwt: v.dwt ? Math.round(Number(String(v.dwt).replace(/[^\d.]/g,""))) || null : null,
        built: v.built ? parseInt(v.built) || null : null,
        source_operator: v.operator || null,
        coating: v.coating || null,
        updated_at: new Date().toISOString(),
      };

      try{
        let existing=null;
        let findErr=null;

        // IMO is the primary identity. If somehow missing, fall back to the
        // vessel name so a manually entered position can still be followed.
        if(imo){
          const res=await supabase.from("outsider_vessels")
            .select("imo,vessel")
            .eq("imo",imo)
            .limit(1);
          existing=res.data?.[0]||null;
          findErr=res.error;
        } else {
          const res=await supabase.from("outsider_vessels")
            .select("imo,vessel")
            .ilike("vessel",v.vessel)
            .limit(1);
          existing=res.data?.[0]||null;
          findErr=res.error;
        }

        if(findErr) throw findErr;

        let error=null;
        if(existing){
          if(imo){
            ({error}=await supabase.from("outsider_vessels")
              .update(payload)
              .eq("imo",imo));
          } else {
            ({error}=await supabase.from("outsider_vessels")
              .update(payload)
              .is("imo",null)
              .ilike("vessel",v.vessel));
          }
          if(!error) updated++;
        } else {
          ({error}=await supabase.from("outsider_vessels").insert(payload));
          if(!error) added++;
        }

        if(error) throw error;

        // If this vessel previously existed only as a name-only row and we
        // now know its IMO, remove the obsolete name-only copy.
        if(imo){
          await supabase.from("outsider_vessels")
            .delete()
            .is("imo",null)
            .ilike("vessel",v.vessel);
        }
      }catch(e){
        failed++;
        console.error("Add to Outsiders failed:",v.vessel,e);
      }
    }

    if(failed){
      setOutsiderSyncStatus(`Outsiders: ${added} added, ${updated} already there/updated, ${failed} failed`);
    }else{
      setOutsiderSyncStatus(`✓ Outsiders: ${added} added, ${updated} already there/updated`);
    }
    setTimeout(()=>setOutsiderSyncStatus(null),4500);
  }

  async function syncOutsiderTaggedVessels(){
    const candidates = vessels.filter(v => (v.tag||"").trim().toUpperCase()==="OUTSIDER" && v.openPort && v.date);
    if(!candidates.length){ setOutsiderSyncStatus("No OUTSIDER-tagged vessels with a known date + port"); setTimeout(()=>setOutsiderSyncStatus(null),3000); return; }
    setOutsiderSyncStatus(`Syncing ${candidates.length}…`);
    const withImo = candidates.filter(v=>v.imoNo);
    const withoutImo = candidates.filter(v=>!v.imoNo);
    let failed = 0;
    if(withImo.length){
      for(const v of withImo){
        const payload={
          imo:String(v.imoNo), vessel:v.vessel, dwt:v.dwt||null, built:v.built||null,
          source_operator:v.operator||null, coating:v.coating||null,
          updated_at:new Date().toISOString(),
        };
        const {data:existing,error:findErr}=await supabase.from("outsider_vessels")
          .select("imo").eq("imo",String(v.imoNo)).limit(1);
        if(findErr){ console.error(findErr); failed++; continue; }
        const res=existing?.length
          ? await supabase.from("outsider_vessels").update(payload).eq("imo",String(v.imoNo))
          : await supabase.from("outsider_vessels").insert(payload);
        if(res.error){ console.error(res.error); failed++; }
      }
    }
    if(withoutImo.length){
      // No IMO to upsert against — check existing vessel names first so
      // re-running this doesn't pile up duplicate rows for the same ship.
      const { data: existing } = await supabase.from("outsider_vessels").select("vessel").is("imo",null);
      const existingNames = new Set((existing||[]).map(r=>(r.vessel||"").toUpperCase()));
      const fresh = withoutImo.filter(v=>!existingNames.has((v.vessel||"").toUpperCase()));
      if(fresh.length){
        const payload = fresh.map(v=>({
          vessel: v.vessel, dwt: v.dwt||null, built: v.built||null,
          source_operator: v.operator||null, coating: v.coating||null,
          updated_at: new Date().toISOString(),
        }));
        const { error } = await supabase.from("outsider_vessels").insert(payload);
        if(error){ console.error(error); failed += fresh.length; }
      }
    }
    setOutsiderSyncStatus(failed ? `Done, ${failed} failed — check console` : `✓ Synced ${candidates.length} vessel(s)`);
    setTimeout(()=>setOutsiderSyncStatus(null),4000);
  }

  const fb=on=>({
  fontSize:11,
  fontWeight:600,
  padding:"2px 7px",
  borderRadius:3,
  border:"1px solid "+(on ? C.blue : "rgba(120,160,220,0.35)"),
  background:on ? "rgba(88,166,255,.22)" : C.bg4,
  color:on ? "#d9ecff" : "#9fc3f5",
  cursor:"pointer",
  fontFamily:"inherit",
  whiteSpace:"nowrap",
  boxShadow:on ? "0 0 0 1px rgba(88,166,255,.18) inset" : "none"
});

  // Larger pill-style chip for the horizontal-row filter redesign
  const fbBig=(on,col)=>({
    fontSize:11,
    fontWeight:600,
    padding:"3px 9px",
    borderRadius:4,
    border:"1px solid "+(on ? col : "rgba(120,160,220,0.3)"),
    background:on ? col+"22" : "transparent",
    color:on ? col : "rgba(180,205,240,0.8)",
    cursor:"pointer",
    fontFamily:"inherit",
    whiteSpace:"nowrap",
    flexShrink:0,
  });

  // Tag component for vessel specs
  const Tag=({col,children})=><span style={{fontSize:11,fontWeight:600,padding:"2px 6px",borderRadius:3,background:col+"18",border:"1px solid "+col+"44",color:col}}>{children}</span>;

  function toggleFilter(f){setFilters(prev=>{const n=new Set(prev);n.has(f)?n.delete(f):n.add(f);return n;});}
  function srt(k){setSortD(sortK===k?sortD*-1:1);setSortK(k);}

  function focusCell(row, key){
  const el = document.querySelector(`[data-cell="${row}-${key}"]`);
  el?.click();
}

  // When a vessel name is manually corrected, immediately re-resolve that
  // vessel against the already-loaded vessels_db and refresh the visible
  // specs. Example: TRITON -> STEN TRITON. This deliberately does not
  // overwrite operator/comment/open position data from the pasted position.
  async function renameVesselAndRefreshSpecs(oldName, rawNewName){
    const newName=String(rawNewName||"").trim().toUpperCase();
    if(!newName||newName===String(oldName||"").trim().toUpperCase()) return;

    // Rename first so spec overrides are stored against the corrected vessel
    // name rather than the shortened/incorrect pasted name.
    if(onRenameV) await Promise.resolve(onRenameV(oldName,newName));
    setSel(prev=>prev===oldName?newName:prev);

    const db=(window.vesselDB||{});
    const d=db[newName.toLowerCase().trim()];
    if(!d||!onUpdateV) return;

    const specUpdates=[
      ["built",d.built],
      ["dwt",d.dwt],
      ["coating",d.coating],
      ["loa",d.loa],
      ["beam",d.beam],
      ["cbm",d.cbm],
      ["spec.iceClass",d.ice_class],
      ["spec.fuel",d.fuel],
    ].filter(([,value])=>value!==null&&value!==undefined&&String(value).trim()!=="");

    for(const [field,value] of specUpdates){
      await Promise.resolve(onUpdateV(newName,field,value));
    }
  }

  // Read flags directly because the parent vessel DB loader may omit this column.
  const [vesselFlags,setVesselFlags]=useState({});
  useEffect(()=>{
    let cancelled=false;
    (async()=>{
      const flags={};
      const pageSize=1000;
      for(let from=0;;from+=pageSize){
        const {data,error}=await supabase.from("vessels_db").select("vessel,flag").order("vessel").range(from,from+pageSize-1);
        if(error){console.error("Could not load vessel flags",error);return;}
        for(const row of data||[]){
          if(row.vessel) flags[String(row.vessel).trim().toLowerCase()]=String(row.flag||"").trim();
        }
        if(cancelled)return;
        if(!data||data.length<pageSize)break;
      }
      if(!cancelled)setVesselFlags(flags);
    })();
    return()=>{cancelled=true;};
  },[]);
  function vesselFlag(v){
    const key=String(v.vessel||"").trim().toLowerCase();
    return String(vesselFlags[key]??window.vesselDB?.[key]?.flag??v.flag??"").trim();
  }
  const euFlagAliases=new Set([
    "AT","AUT","AUSTRIA","BE","BEL","BELGIUM","BG","BGR","BULGARIA",
    "HR","HRV","CROATIA","CY","CYP","CYPRUS","CZ","CZE","CZECHIA","CZECH REPUBLIC",
    "DK","DNK","DENMARK","DANISH","DIS","DAS","DANISH INTERNATIONAL REGISTER",
    "EE","EST","ESTONIA","FI","FIN","FINLAND","FR","FRA","FRANCE","FRENCH","RIF","FIS","FRENCH INTERNATIONAL REGISTER",
    "DE","DEU","GER","GERMANY","GR","GRC","GRE","GREECE","HU","HUN","HUNGARY",
    "IE","IRL","IRELAND","IT","ITA","ITALY","LV","LVA","LATVIA","LT","LTU","LITHUANIA",
    "LU","LUX","LUXEMBOURG","MT","MLT","MALTA","MALTESE","NL","NLD","NED","NETHERLANDS","THE NETHERLANDS","DUTCH",
    "PL","POL","POLAND","PT","PRT","POR","PORTUGAL","MADEIRA","PORTUGAL (MADEIRA)",
    "RO","ROU","ROMANIA","SK","SVK","SLOVAKIA","SI","SVN","SLOVENIA",
    "ES","ESP","SPAIN","SE","SWE","SWEDEN","SWEDISH"
  ]);
  function isEUFlag(v){return euFlagAliases.has(vesselFlag(v).toUpperCase().replace(/\s+/g," ").trim());}
  const flagOptions=["EU Flag",...Array.from(new Set(
    vessels.filter(v=>!isEUFlag(v)).map(v=>vesselFlag(v).toUpperCase()).filter(Boolean)
  )).sort((a,b)=>a.localeCompare(b))];

  // Phrase search by default; explicit + or comma joins terms with AND.
  const tokens=brokerSearchTerms(search);
  function matchesSearch(v){return brokerMatchesSearch(v,tokens);}


const superRegionOptions=["ALL", ...Array.from(new Set(
  vessels.map(v=>String(v.superRegion||"").trim()).filter(Boolean)
)).sort((a,b)=>a.localeCompare(b))];

function daysAgoDate(days){
  const d=new Date();
  d.setHours(0,0,0,0);
  d.setDate(d.getDate()-days);
  return d;
}

function fmtShortDate(d){
  if(!d) return "";
  return d.toLocaleDateString("en-GB",{day:"2-digit",month:"short"});
}

const vesselsTodayUpdated=useMemo(()=>{
    const todayStart=new Date();
    todayStart.setHours(0,0,0,0);
    return new Set(vessels.filter(v=>{
      if(!v.updatedAt) return false;
      const d=new Date(v.updatedAt);
      return !isNaN(d) && d>=todayStart;
    }).map(v=>v.vessel));
  },[vessels]);

const filtV=useMemo(()=>{
  let list=vessels;

  if(filters.size>0){
    const selectedFlags=[...filters].filter(k=>k.startsWith("FLAG:"));
    const regionKeys=[...new Set(vessels.map(row=>String(row.region||classifyRegion(row.openPort||"")||"").trim()).filter(Boolean))];
    const selectedRegions=new Set(regionKeys.filter(r=>filters.has(r)));
    list=list.filter(v=>{
      // OR between selected flags; AND with the other filter groups.
      if(selectedFlags.length&&!selectedFlags.some(flag=>flag==="FLAG:EU Flag"?isEUFlag(v):flag==="FLAG:"+vesselFlag(v).toUpperCase())) return false;

      if(filters.has("NAP") && !(v.comment?.toLowerCase().includes("naph") || v.spec?.lastCargo?.toLowerCase().includes("naph"))) return false;

      if(!selectedRegions.size) return true;
      const reg=classifyRegion(v.openPort);
      const port=(v.openPort||"").toUpperCase();
      const asiaports=["SINGAPORE","MALAYSIA","THAILAND","VIETNAM","CHINA","JAPAN","KOREA","INDIA","PAKISTAN","INDONESIA","PHILIPPINES","TAIWAN","HONGKONG","HONG KONG","FUJAIRAH","UAE","BAHRAIN","KUWAIT","SAUDI","JEDDAH","YANBU","JUBAIL","OMAN","MUSCAT"];
      const isAsia=asiaports.some(p=>port.includes(p));
      if(selectedRegions.size){
        if(isAsia||!reg) return false;
        if(!selectedRegions.has(String(v.region||reg||"").trim())) return false;
      }
      return true;
    });
  }

  if(bucketFilters.size>0){
    list=list.filter(v=>{
      if(v.openPort==="EMPLOYED") return false;
      const d=daysBetween(v.date);
      const inPPT=d!==null && d>=0 && d<=1 && vesselsTodayUpdated.has(v.vessel);
      const in24=d!==null && d>=2 && d<=4;
      const in48=d!==null && d>=5 && d<=8;
      const in8p=d!==null && d>8;
      return (bucketFilters.has("PPT") && inPPT)
        || (bucketFilters.has("2-4d") && in24)
        || (bucketFilters.has("4-8d") && in48)
        || (bucketFilters.has(">8d") && in8p);
    });
  }

  const normOp=s=>(s||"Unknown").trim().toLowerCase();
  if(opFilter) list=list.filter(v=>normOp(v.operator)===normOp(opFilter));

  if(superRegionFilter.size>0){
    list=list.filter(v=>superRegionFilter.has(String(v.superRegion||"").trim()));
  }
  if(segmentFilter.size>0){
    list=list.filter(v=>segmentFilter.has(String(v.segment||"").trim()));
  }
  if(posTagFilter.size>0){
    // OR inside the TAG filter group:
    // BASF + LITFERT means BASF OR LITFERT.
    // Other filter groups are still combined with this group using AND.
    const selectedTags=new Set([...posTagFilter].map(t=>String(t||"").trim().toUpperCase()));
    list=list.filter(v=>{
      const raw=Array.isArray(v.tag)?v.tag.join("|"):String(v.tag||"");
      const vesselTags=raw
        .split(/[|,;]+/)
        .map(t=>t.trim().toUpperCase())
        .filter(Boolean);
      return vesselTags.some(t=>selectedTags.has(t));
    });
  }
  if(coatingFilter.size>0){
    const selectedCoatings=new Set([...coatingFilter].map(c=>String(c||"").trim().toUpperCase()));
    list=list.filter(v=>selectedCoatings.has(String(fmtCoating(v.coating)||"").trim().toUpperCase()));
  }
  // Open-date filter. Uses the same daysBetween parser already used by Positions,
  // so displayed dates such as "10 OCT" and ISO date inputs are compared consistently.
  if(openDateFilter.quick||openDateFilter.from||openDateFilter.to){
    const fromDays=openDateFilter.from?daysBetween(openDateFilter.from):null;
    const toDays=openDateFilter.to?daysBetween(openDateFilter.to):null;
    list=list.filter(v=>{
      if(v.openPort==="EMPLOYED") return false;
      const d=daysBetween(v.date);
      if(d===null||!isFinite(d)) return false;
      if(openDateFilter.quick==="ppt" && !(d>=0&&d<=1)) return false;
      if(fromDays!==null&&isFinite(fromDays)&&d<fromDays) return false;
      if(toDays!==null&&isFinite(toDays)&&d>toDays) return false;
      return true;
    });
  }

  // Custom DWT range (in tonnes). Handles "8K"/raw numbers.
  const parseDwt=(raw)=>{if(raw==null||raw==="")return null;if(typeof raw==="number")return raw;const s=String(raw).trim().toUpperCase().replace(/\s/g,"");if(/^\d+(\.\d+)?K$/.test(s))return parseFloat(s)*1000;const n=parseFloat(s.replace(/[^\d.]/g,""));return isFinite(n)?n:null;};
  if(dwtRange.min!==""||dwtRange.max!==""){
    const lo=dwtRange.min!==""?Number(dwtRange.min):-Infinity;
    const hi=dwtRange.max!==""?Number(dwtRange.max):Infinity;
    list=list.filter(v=>{const d=parseDwt(v.dwt);return d!=null&&d>=lo&&d<=hi;});
  }
  if(builtRange.min!==""||builtRange.max!==""){
    const lo=builtRange.min!==""?Number(builtRange.min):-Infinity;
    const hi=builtRange.max!==""?Number(builtRange.max):Infinity;
    list=list.filter(v=>{const b=parseInt(v.built);return isFinite(b)&&b>=lo&&b<=hi;});
  }

  for(const [field,range] of [["loa",loaRange],["beam",beamRange]]){
    if(range.min===""&&range.max==="")continue;
    const lo=range.min===""?-Infinity:Number(range.min),hi=range.max===""?Infinity:Number(range.max);
    list=list.filter(v=>{const raw=String(v[field]??"").trim().replace(",",".");const n=parseFloat(raw);return Number.isFinite(n)&&n>0&&n>=lo&&n<=hi;});
  }

  // Inter UKC filter
  if(interUKCActive||posSubTags.size){
    const cfg=getInterUKCConfig()||defaultInterUKCConfig;
    list=list.filter(v=>(interUKCActive&&(subTagSeed.initialized?(v.subTags||[]).includes("Inter UKC"):matchLegacyInterUKC(v,cfg)))||[...posSubTags].some(t=>(v.subTags||[]).includes(t)));
  }

  // Saved filter — OR with interUKC means: show if saved OR matches interUKC
  if(showSavedOnly){
    if(interUKCActive||posSubTags.size){
      // Already have interUKC results; add any saved vessels not yet in list
      const inList=new Set(list.map(v=>v.vessel));
      const extra=vessels.filter(v=>savedVessels.has(v.vessel)&&!inList.has(v.vessel));
      list=[...list,...extra];
    } else {
      list=list.filter(v=>savedVessels.has(v.vessel));
    }
  }

  if(openPortAreas.size>0){
    list=list.filter(v=>[...openPortAreas].some(id=>maritimePortMatches(v,maritimeAreas.find(a=>a.id===id))));
  }
  if(vesselAgeFilter){
    const year=new Date().getFullYear();
    list=list.filter(v=>{
      const built=Number(String(v.built||"").match(/(?:19|20)\d{2}/)?.[0]);
      if(!Number.isFinite(built)||!built)return false;
      const age=year-built;
      return vesselAgeFilter==="20+"?age>=20:age>=0&&age<=Number(vesselAgeFilter);
    });
  }

  if(dwtFilter.size>0){
    list=list.filter(v=>{
      const d=parseFloat(v.dwt)||0;
      const match=v=>{
        if(v==="<10") return d<10000;
        if(v==="10-15") return d>=10000&&d<15000;
        if(v==="15-20") return d>=15000&&d<20000;
        if(v==="20-30") return d>=20000&&d<30000;
        if(v==="30-40") return d>=30000&&d<40000;
        if(v===">40") return d>=40000;
        return false;
      };
      return [...dwtFilter].some(match);
    });
  }

  if(builtFilter.size>0){
    list=list.filter(v=>{
      const b=parseInt(v.built)||0;
      const match=val=>{
        if(val==="<2005") return b>0&&b<2005;
        if(val==="2005-10") return b>=2005&&b<2010;
        if(val==="2010-15") return b>=2010&&b<2015;
        if(val==="2015-20") return b>=2015&&b<2020;
        if(val===">2020") return b>=2020;
        return false;
      };
      return [...builtFilter].some(match);
    });
  }

  list=list.filter(matchesSearch);

   if(updFilter){
    const now=new Date();
    const todayStart=new Date(now);
    todayStart.setHours(0,0,0,0);

    const weekStart=new Date(now);
    weekStart.setHours(0,0,0,0);
    weekStart.setDate(weekStart.getDate()-((weekStart.getDay()+6)%7));

    list=list.filter(v=>{
      const ts=v.updatedAt||v.addedAt;
      if(!ts) return true; // keep vessels without timestamp
      const d=new Date(ts);
      if(isNaN(d)) return true;
      if(updFilter==="today") return d>=todayStart;
      if(updFilter==="week") return d>=weekStart;
      if(updFilter==="7d"){const x=new Date();x.setDate(x.getDate()-7);return d>=x;}
      if(updFilter==="14d"){const x=new Date();x.setDate(x.getDate()-14);return d>=x;}
      if(updFilter==="30d"){const x=new Date();x.setDate(x.getDate()-30);return d>=x;}
      return true;
    });
  }

  if(sortK){
    list=[...list].sort((a,b)=>{
      if(sortK==="date"){
        const MON=["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
        const toNum=s=>{
          if(!s) return 9999;
          const m=String(s).toLowerCase().match(/^(\d{1,2})\s+([a-z]{3})/);
          if(!m) return 9999;
          return MON.indexOf(m[2])*100 + parseInt(m[1]);
        };
        return (toNum(a.date)-toNum(b.date))*sortD;
      }

      const av=String((sortK==="flag"?vesselFlag(a):a[sortK])||"").toLowerCase();
      const bv=String((sortK==="flag"?vesselFlag(b):b[sortK])||"").toLowerCase();
      return av<bv ? -sortD : av>bv ? sortD : 0;
    });
  }

  return list;
},[
  vessels,
  vesselFlags,
  vesselDBLoaded,
  filters,
  search,
  sortK,
  sortD,
  opFilter,
  bucketFilters,
  updFilter,
  openDateFilter.quick,openDateFilter.from,openDateFilter.to,
  posFileDaysBack,
  superRegionFilter,
  segmentFilter,
  [...posTagFilter].join(),
  [...coatingFilter].join(),
  dwtRange.min,dwtRange.max,builtRange.min,builtRange.max,loaRange.min,loaRange.max,beamRange.min,beamRange.max,
  [...dwtFilter].join(),
  [...builtFilter].join(),
  [...openPortAreas].sort().join(),vesselAgeFilter,maritimeAreas,
  interUKCActive,
  [...posSubTags].join(),subTagSeed.initialized,
  showSavedOnly,
  savedVessels,
]);

  // One visible row per vessel. Duplicate vessel names were producing duplicate
  // React keys in MatrixTable, which could leave stale rows behind after searching.
  const displayPosRows=useMemo(()=>{
    const seen=new Set();
    return filtV.filter(v=>{
      const key=String(v.vessel||"").trim().toUpperCase();
      if(!key||seen.has(key))return false;
      seen.add(key);
      return true;
    });
  },[filtV]);

  // Resolve duplicate positions by freshness before applying independent preview tags.
  const [previewExcluded,setPreviewExcluded]=useState(()=>new Set());
  const [previewSort,setPreviewSort]=useState({key:"operator",dir:1});
  const [previewFormat,setPreviewFormat]=useState("table");
  const [previewCopied,setPreviewCopied]=useState("");
  const previewCopyTimer=useRef(null);
  useEffect(()=>()=>clearTimeout(previewCopyTimer.current),[]);
  const previewColumns=[["operator","Operator"],["vessel","Vessel"],["dwt","DWT"],["built","Blt"],["date","Date"],["openPort","Port"],["comment","Comment"],["updatedAt","Updated"]];
  useBrokerActivity(unlocked?(positionsActive?"positions":tab==="cargo"||tab==="cargo2"?"cargoes":""):"");
  const positionsClearVisible=previewMode
    ? Boolean(previewTags.size||previewSubTags.size||previewSaved)
    : Boolean(filters.size||posTagFilter.size||posSubTags.size||coatingFilter.size||bucketFilters.size||superRegionFilter.size||segmentFilter.size||dwtFilter.size||builtFilter.size||openPortAreas.size||vesselAgeFilter||interUKCActive||showSavedOnly||search||opFilter||updFilter||dwtRange.min||dwtRange.max||builtRange.min||builtRange.max||loaRange.min||loaRange.max||beamRange.min||beamRange.max||openDateFilter.quick||openDateFilter.from||openDateFilter.to);
  function clearPositionFilters(){
    if(previewMode){setPreviewTags(new Set());setPreviewSubTags(new Set());setPreviewSaved(false);return;}
    setFilters(new Set());setPosTagFilter(new Set());setPosSubTags(new Set());setCoatingFilter(new Set());
    setBucketFilters(new Set());setSuperRegionFilter(new Set());setSegmentFilter(new Set());
    setDwtFilter(new Set());setBuiltFilter(new Set());setOpenPortAreas(new Set());setVesselAgeFilter("");setDwtRange({min:"",max:""});setBuiltRange({min:"",max:""});setLoaRange({min:"",max:""});setBeamRange({min:"",max:""});
    setOpenDateFilter({quick:"",from:"",to:""});setUpdFilter("");setOpFilter(null);setSearch("");
    setInterUKCActive(false);setShowSavedOnly(false);setPosPage(1);
  }
  const positionsClearButton=(style={})=>positionsClearVisible?<button type="button" aria-label="Clear all position filters" title={previewMode?"Clear preview filters only":"Clear all position filters"} onClick={clearPositionFilters} style={{fontSize:11,fontWeight:700,padding:"3px 9px",borderRadius:4,border:"1px solid rgba(255,107,107,.5)",background:"#301c29",color:"#ff808b",cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap",...style}}>× Clear</button>:null;

  const brokerPositionDefaults=useRef({...{"search": "", "previewSaved": false, "dwtRange": {"min": "", "max": ""}, "builtRange": {"min": "", "max": ""}, "openDateFilter": {"quick": "", "from": "", "to": ""}, "opFilter": null, "updFilter": "", "sortK": "fileDate", "sortD": -1, "posFileDaysBack": 90, "showSavedOnly": false, "fixingPanelTab": "Open Segments", "fixingExpanded": false, "aisPanelTab": "Map", "positionsWidths": [32, 34, 34], "interUKCActive": false, "previewSort": {"key": "operator", "dir": 1}, "previewFormat": "table", "filters": [], "posTagFilter": [], "previewTags": [], "coatingFilter": [], "bucketFilters": [], "superRegionFilter": [], "segmentFilter": [], "dwtFilter": [], "builtFilter": [], "openPortAreas": [], "vesselAgeFilter": "", "savedVessels": []},loaRange:{min:"",max:""},beamRange:{min:"",max:""},colWidthsV,previewExcluded:[],previewManual:[],posSubTags:[],previewSubTags:[],cargoVisibleCols:[...CARGO_COLUMN_KEYS],qfVisibleCols:[...QF_DEFAULT_VISIBLE]});
  useWorkspacePreferences("positions",{posSubTags:[...posSubTags],previewSubTags:[...previewSubTags],filters:[...filters],posTagFilter:[...posTagFilter],previewTags:[...previewTags],coatingFilter:[...coatingFilter],bucketFilters:[...bucketFilters],superRegionFilter:[...superRegionFilter],segmentFilter:[...segmentFilter],dwtFilter:[...dwtFilter],builtFilter:[...builtFilter],openPortAreas:[...openPortAreas],vesselAgeFilter,savedVessels:[...savedVessels],previewExcluded:[...previewExcluded],previewManual:[...previewManual],cargoVisibleCols:[...cargoVisibleCols],qfVisibleCols:[...qfVisibleCols],search,previewSaved,dwtRange,builtRange,loaRange,beamRange,openDateFilter,opFilter,updFilter,sortK,sortD,posFileDaysBack,showSavedOnly,fixingPanelTab,fixingExpanded,aisPanelTab,positionsWidths,interUKCActive,colWidthsV,previewSort,previewFormat},p=>{
    setFilters(new Set(p.filters||[]));
    setPosTagFilter(new Set(p.posTagFilter||[]));
    setPosSubTags(new Set(p.posSubTags||[]));setPreviewSubTags(new Set(p.previewSubTags||[]));
    setPreviewTags(new Set(p.previewTags||[]));
    setCoatingFilter(new Set(p.coatingFilter||[]));
    setBucketFilters(new Set(p.bucketFilters||[]));
    setSuperRegionFilter(new Set(p.superRegionFilter||[]));
    setSegmentFilter(new Set(p.segmentFilter||[]));
    setDwtFilter(new Set(p.dwtFilter||[]));
    setBuiltFilter(new Set(p.builtFilter||[]));
    setOpenPortAreas(new Set(p.openPortAreas||[]));
    setVesselAgeFilter(p.vesselAgeFilter||"");
    setSavedVessels(new Set(p.savedVessels||[]));
    setPreviewExcluded(new Set(p.previewExcluded||[]));
    setPreviewManual(new Set(p.previewManual||[]));
    setCargoVisibleCols(new Set(p.cargoVisibleCols||CARGO_COLUMN_KEYS));
    setQfVisibleCols(new Set(p.qfVisibleCols||QF_DEFAULT_VISIBLE));
    setSearch(p.search);
    setPreviewSaved(p.previewSaved);
    setDwtRange(p.dwtRange);
    setBuiltRange(p.builtRange);
    setLoaRange(p.loaRange||{min:"",max:""});setBeamRange(p.beamRange||{min:"",max:""});
    setOpenDateFilter(p.openDateFilter);
    setOpFilter(p.opFilter);
    setUpdFilter(p.updFilter);
    setSortK(p.sortK);
    setSortD(p.sortD);
    setPosFileDaysBack(p.posFileDaysBack);
    setShowSavedOnly(p.showSavedOnly);
    setFixingPanelTab(p.fixingPanelTab);
    setFixingExpanded(p.fixingExpanded);
    setAisPanelTab(p.aisPanelTab);
    setPositionsWidths(p.positionsWidths);
    setInterUKCActive(p.interUKCActive);
    setColWidthsV(p.colWidthsV);
    setPreviewSort(p.previewSort);
    setPreviewFormat(p.previewFormat);
  },brokerPositionDefaults.current);
  const previewVessels=useMemo(()=>{
    const tags=new Set([...previewTags].map(t=>String(t).trim().toUpperCase()));
    const latest=new Map();
    const timestamp=value=>{const n=Date.parse(value||"");return Number.isFinite(n)?n:0;};
    const freshness=v=>timestamp(v.fileDate)||timestamp(v.updatedAt)||timestamp(v.addedAt);
    for(const v of vessels){
      const key=String(v.vessel||"").trim().toUpperCase();
      if(!key)continue;
      const previous=latest.get(key);
      if(!previous||freshness(v)>freshness(previous)||(freshness(v)===freshness(previous)&&timestamp(v.updatedAt)>timestamp(previous.updatedAt)))latest.set(key,v);
    }
    const rows=[...latest.values()].filter(v=>{
      if(previewExcluded.has(String(v.vessel).toUpperCase()))return false;
      const vesselTags=(Array.isArray(v.tag)?v.tag.join("|"):String(v.tag||""))
        .split(/[|,;]+/).map(t=>t.trim().toUpperCase());
      return vesselTags.some(t=>tags.has(t))||[...previewSubTags].some(t=>t==="Inter UKC"&&!subTagSeed.initialized?matchLegacyInterUKC(v,getInterUKCConfig()||defaultInterUKCConfig):(v.subTags||[]).includes(t))||(previewSaved&&savedVessels.has(v.vessel))||previewManual.has(String(v.vessel).toUpperCase());
    });
    const sortValue=v=>{
      const value=v[previewSort.key];
      if(previewSort.key==="dwt"||previewSort.key==="built")return Number(String(value||"").replace(/[^0-9.]/g,""))||0;
      if(previewSort.key==="date")return daysBetween(value)??Infinity;
      if(previewSort.key==="updatedAt")return timestamp(value);
      return String(value||"");
    };
    return rows.sort((a,b)=>{
      const av=sortValue(a),bv=sortValue(b);
      const result=typeof av==="number"?(av===bv?0:av<bv?-1:1):av.localeCompare(bv,undefined,{numeric:true,sensitivity:"base"});
      return result*previewSort.dir||String(a.vessel).localeCompare(String(b.vessel));
    });
  },[vessels,previewTags,previewSubTags,subTagSeed.initialized,previewSaved,savedVessels,previewSort,previewExcluded,previewManual]);
  function removePreviewVessel(v){
    setPreviewExcluded(prev=>new Set([...prev,String(v.vessel).toUpperCase()]));
  }
  function savePreviewCell(v,key,value){
    if(key==="vessel")return renameVesselAndRefreshSpecs(v.vessel,value);
    let next=String(value??"").trim();
    if(key==="date"){
      const months=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
      const numeric=next.match(/^(\d{1,2})[/-](\d{1,2})$/);
      const named=next.match(/^(\d{1,2})\s+([a-z]{3})/i);
      if(numeric&&+numeric[2]>=1&&+numeric[2]<=12)next=+numeric[1]+" "+months[+numeric[2]-1];
      else if(named){const month=months.find(m=>m.toLowerCase()===named[2].toLowerCase());if(month)next=+named[1]+" "+month;}
    }
    if(key==="dwt")next=next.replace(/\s+/g,"");
    if(key==="updatedAt"&&next){
      const year=(String(v.updatedAt||"").match(/^\d{4}/)||[String(new Date().getFullYear())])[0];
      const parsed=new Date(/^\d{1,2}\s+[a-z]{3}$/i.test(next)?next+" "+year:next);
      if(isNaN(parsed.getTime()))return;
      if(/^\d{1,2}\s+[a-z]{3}$/i.test(next))parsed.setHours(12,0,0,0);
      next=parsed.toISOString();
    }
    return onUpdateV(v.vessel,key,next);
  }

  const copyPreview=async(email=false)=>{
    const escapeHTML=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
    const cols=previewColumns.map(([,label])=>label.toUpperCase());
    const rows=previewVessels.map(v=>[v.operator||"",v.vessel||"",fmtDwtFull(v.dwt),v.built||"",fmtDateShort(v.date)||v.date||"",v.openPort||"",v.comment||"",fmtDateShort(v.updatedAt)||""]);
    let value,html;
    if(previewFormat==="short"){
      const groups=new Map();
      for(const v of previewVessels){
        const operator=String(v.operator||"Unknown").trim();
        if(!groups.has(operator))groups.set(operator,[]);
        groups.get(operator).push([v.vessel||"",v.cbm?fmtDwtFull(v.cbm)+" CBM":"", "open",fmtDateShort(v.date)||v.date||"TBA",v.openPort||"TBA"].filter(Boolean).join(" "));
      }
      value=[...groups].map(([op,lines])=>[op,...lines].join("\n")).join("\n\n");
      html=[...groups].map(([op,lines])=>"<div style='margin-bottom:14px'><strong>"+escapeHTML(op)+"</strong><br>"+lines.map(escapeHTML).join("<br>")+"</div>").join("");
    }else{
      value=email?rows.map(r=>r.join(" | ")).join("\n"):[cols,...rows].map(r=>r.join("\t")).join("\n");
      html="<table style='border-collapse:collapse;font-family:Arial;font-size:12px'><thead><tr>"+cols.map(c=>"<th style='text-align:left;padding:5px 8px'>"+escapeHTML(c)+"</th>").join("")+"</tr></thead><tbody>"+rows.map(r=>"<tr>"+r.map(c=>"<td style='padding:5px 8px'>"+escapeHTML(c)+"</td>").join("")+"</tr>").join("")+"</tbody></table>";
    }
    const fallback=()=>{
      const handler=e=>{e.preventDefault();e.clipboardData.setData("text/plain",value);e.clipboardData.setData("text/html",html);};
      const ta=document.createElement("textarea");ta.value=value;ta.style.cssText="position:fixed;opacity:0";document.body.appendChild(ta);ta.select();
      document.addEventListener("copy",handler);
      let ok=false;
      try{ok=document.execCommand("copy");}finally{document.removeEventListener("copy",handler);ta.remove();}
      if(!ok)throw new Error("Copy failed");
    };
    try{
      if((email||previewFormat==="short")&&navigator.clipboard?.write&&typeof ClipboardItem!=="undefined"){
        try{await navigator.clipboard.write([new ClipboardItem({"text/plain":new Blob([value],{type:"text/plain"}),"text/html":new Blob([html],{type:"text/html"})})]);}catch{fallback();}
      }else if(navigator.clipboard?.writeText){try{await navigator.clipboard.writeText(value);}catch{fallback();}}
      else fallback();
      setPreviewCopied(email?"email":"copy");
      clearTimeout(previewCopyTimer.current);
      previewCopyTimer.current=setTimeout(()=>setPreviewCopied(""),2500);
    }catch(error){console.error("Could not copy positions preview",error);}
  };

  const posColumns = [
  { 
    key: "select", 
    label: (
      <div 
        onClick={(e) => {
          e.stopPropagation();
          const allSelected = filtV.length > 0 && filtV.every(v => selVessels.has(v.vessel));
          if (allSelected) {
            setSelVessels(new Set());
          } else {
            setSelVessels(new Set(filtV.map(v => v.vessel)));
          }
        }}
        style={{ cursor: "pointer", userSelect: "none" }}
        title="Mark all / none"
      >
        <div style={{ fontSize: 11, color: filtV.length > 0 && filtV.every(v => selVessels.has(v.vessel)) ? "#4fc3f7" : C.faint }}>
          {filtV.length > 0 && filtV.every(v => selVessels.has(v.vessel)) ? "[✓]" : "[ ]"}
        </div>
        <div style={{ fontSize: 8, color: C.faint, marginTop: 1, whiteSpace:"nowrap" }}>ALL</div>
      </div>
    ), 
    align: "center", 
    width: 40 
  },
  { key: "operator",  sortKey:"operator",  label: "Operator",  width: colWidthsV.Operator },
  { key: "vessel",    sortKey:"vessel",    label: "Vessel",    width: colWidthsV.Vessel },
  { key: "ais",       label: "",           align:"center",     width: 18 },
  { key: "built",     sortKey:"built",     label: "Built",     align:"left", width: colWidthsV.Built },
  { key: "dwt",       sortKey:"dwt",       label: "DWT",           align:"left", width: colWidthsV.DWT },
  { key: "cbm",       sortKey:"cbm",       label: "CBM",           align:"left", width: colWidthsV.CBM },
  { key: "coating",   sortKey:"coating",   label: "Coating", width: colWidthsV.Coating },
  { key: "loa",       sortKey:"loa",       label: "LOA",           align:"left", width: colWidthsV.LOA },
  { key: "beam",      sortKey:"beam",      label: "Beam",        align:"left", width: colWidthsV.Beam },
  { key: "flag",      sortKey:"flag",      label: "Flag",        align:"left", width: colWidthsV.Flag },
  { key: "date",      sortKey:"date",      label: "Date",        align:"left", width: colWidthsV.Date },
  { key: "openPort",  sortKey:"openPort",  label: "Open Port", width: colWidthsV.OpenPort },
  { key: "comment",   sortKey:"comment",   label: "Comment",  width: colWidthsV.Comment },
  { key: "updatedAt", sortKey:"fileDate",  label: "Updated", align:"center", width: colWidthsV.FileDate },
  { key: "badge", label: "", align: "center", width: 32 },
  { key: "tag", label: "Tag", align: "center", width: 70 },
  { key: "delete", label: "", align: "center", width: 24 },
];

  // Mobile-specific columns: fixed (not user-resizable) widths so the sticky
  // offsets below are reliable, LOA/Beam/CBM dropped to save width — those
  // are the columns Haakon uses least for a quick scan on a phone.
  const MOBILE_SELECT_W = 24, MOBILE_OPERATOR_W = 84, MOBILE_VESSEL_W = 84;
  const posColumnsMobile = [
    posColumns[0], // select — compact, scrolls with the table
    { key:"operator", sortKey:"operator", label:"Op",      width:MOBILE_OPERATOR_W },
    { key:"vessel",   sortKey:"vessel",   label:"Vessel",  width:MOBILE_VESSEL_W },
    { key:"ais",      label:"",           align:"center",  width:14 },
    { key:"built",    sortKey:"built",    label:"Blt",     align:"left", width:36 },
    { key:"dwt",      sortKey:"dwt",      label:"DWT",     align:"left", width:48 },
    { key:"coating",  sortKey:"coating",  label:"Coat",    width:44 },
    { key:"date",     sortKey:"date",     label:"Date",    align:"left", width:44 },
    { key:"openPort", sortKey:"openPort", label:"Port",    width:80 },
    { key:"comment",  sortKey:"comment",  label:"Comment", width:90 },
    { key:"tag",      label:"Tag",        align:"center",  width:50 },
    { key:"delete",   label:"",           align:"center",  width:22 },
  ];

  // Reset page when filters change
  useEffect(()=>{setPosPage(1);},[vessels,filters,search,sortK,opFilter,bucketFilters,updFilter,openDateFilter.quick,openDateFilter.from,openDateFilter.to,posFileDaysBack,superRegionFilter]);

  const stats={total:vessels.length,ppt:filtV.filter(v=>isOpenPPT(v.date)).length,subs:filtV.filter(v=>v.openPort==="EMPLOYED").length};
  const vessels14d=useMemo(()=>{
    const cutoff=new Date();
    cutoff.setDate(cutoff.getDate()-14);
    cutoff.setHours(0,0,0,0);
    return vessels.filter(v=>{
      if(!v.updatedAt) return false;
      const d=new Date(v.updatedAt);
      return !isNaN(d) && d>=cutoff;
    });
  },[vessels]);
  React.useEffect(()=>{
    if(sel && !displayPosRows.some(v=>v.vessel===sel)){
      setSel(null);
      setSelectedAISVessels([]);
    }
  },[displayPosRows,sel]);

  const selV=sel?vessels.find(v=>v.vessel===sel):null;
  React.useEffect(()=>{
    if(!selV)return;
    const closeOnOutside=(e)=>{
      if(e.target.closest?.("[data-pos-vessel-panel]"))return;
      if(e.target.closest?.(".pos-table-wrap"))return;
      if(e.target.closest?.("[data-ais-panel]"))return;
      setSel(null);
      setSelectedAISVessels([]);
    };
    document.addEventListener("mousedown",closeOnOutside);
    return()=>document.removeEventListener("mousedown",closeOnOutside);
  },[selV]);

  // Vessel fixture history is queried by name only when its popout is open.
  const cargoHistoryRevision=useCargoRevision();
  const [fixtureHistory,setFixtureHistory]=useState({name:null,rows:[],busy:false,error:""});
  const [fixtureRetry,setFixtureRetry]=useState(0);
  useEffect(()=>{
    if(!unlocked||!positionsActive||!sel){setFixtureHistory({name:null,rows:[],busy:false,error:""});return;}
    const controller=new AbortController();let active=true;
    setFixtureHistory(prev=>({name:sel,rows:prev.name===sel?prev.rows:[],busy:true,error:""}));
    fetchAllCargoes({vesselExact:sel,sort:"added",dir:-1},{signal:controller.signal}).then(rows=>{
      if(active)setFixtureHistory({name:sel,rows,busy:false,error:""});
    }).catch(error=>{if(active&&!controller.signal.aborted)setFixtureHistory(prev=>({...prev,busy:false,error:error.message||String(error)}));});
    return()=>{active=false;controller.abort();};
  },[unlocked,tab,sel,cargoHistoryRevision,fixtureRetry]);
  const selFixes=fixtureHistory.name===sel?fixtureHistory.rows:[];
  const cTokens=brokerSearchTerms(cSearch);
  const filtC=useMemo(()=>{
    const now=new Date();
    const startOfWeek=(d)=>{const r=new Date(d);r.setHours(0,0,0,0);r.setDate(r.getDate()-r.getDay()+1);return r;};
    const thisWeekStart=startOfWeek(now);
    const lastWeekStart=new Date(thisWeekStart);lastWeekStart.setDate(lastWeekStart.getDate()-7);
    const lastWeekEnd=new Date(thisWeekStart);
    const ytdStart=new Date(now.getFullYear(),0,1);
    let list=cargoes.filter(c=>{
      if(tab==="cargo2"){
        if(cExRegionFilter && String(c.ex_region||"")!==cExRegionFilter)return false;
        if(cToRegionFilter && String(c.to_region||"")!==cToRegionFilter)return false;
      }
      if(cTimeFilter){
        const d=new Date(c.updated||0);
        if(cTimeFilter==="tw"&&(d<thisWeekStart||d>now))return false;
        if(cTimeFilter==="lw"&&(d<lastWeekStart||d>=lastWeekEnd))return false;
        if(cTimeFilter==="ytd"&&d<ytdStart)return false;
      }
      if(cFilter==="FIXED"&&c.status!=="FIXED")return false;
      if(cFilter==="SUBS"&&c.status!=="SUBS")return false;
      if(cFilter==="FAILED"&&c.status!=="FAILED")return false;
      
      if(cDateFilter){const hay=(c.from||" ")+" "+(c.to||"");if(!hay.toLowerCase().includes(cDateFilter.toLowerCase()))return false;}
      if(!cTokens.length)return true;
      return brokerMatchesSearch(c,cTokens);
    });
    if(cSortK){
      list=[...list].sort((a,b)=>{
        const colToField={Status:"status",Vessel:"vessel",Charterer:"charterer",Cargo:"cargo",Qty:"qty",Load:"load",Disch:"disch",LaycanStart:"from",LaycanEnd:"to",Freight:"freight",Comment:"comment",Updated:"updated"};
        const fld=colToField[cSortK]||cSortK;
        let av=a[fld]||"",bv=b[fld]||"";
        if(fld==="updated"){av=av?new Date(av).getTime():0;bv=bv?new Date(bv).getTime():0;return(av-bv)*cSortD;}
        return String(av).toLowerCase()<String(bv).toLowerCase()?-cSortD:String(av).toLowerCase()>String(bv).toLowerCase()?cSortD:0;
      });
    }
    if(cTagFilter) list=list.filter(c=>(c.tag||"").toLowerCase()===cTagFilter.toLowerCase());
    if(cGradeFilter){
      let allGroups=[];try{const raw=localStorage.getItem("signal_cargo_filter_groups");allGroups=raw?JSON.parse(raw):[];}catch{}
      const grp=allGroups.find(g=>g.id===cGradeFilter);
      if(grp){
        const fieldMap={grade:"cargo",load:"load",disch:"disch",charterer:"charterer",laycan:"from",tag:"tag"};
        const field=fieldMap[grp.category||"grade"]||"cargo";
        list=list.filter(c=>{const val=(c[field]||"").toLowerCase();return grp.aliases.some(a=>val.includes(a.toLowerCase()));});
      } else {
        list=list.filter(c=>(c.cargo||"").toLowerCase().includes(cGradeFilter.toLowerCase()));
      }
    }
    return list;
  },[cargoes,cFilter,cSearch,cDateFilter,cSortK,cSortD,cTimeFilter,cTagFilter,cGradeFilter,tab,cExRegionFilter,cToRegionFilter]);

  const FILTER_GROUPS=[
    {label:"Flag",items:flagOptions.map(flag=>["FLAG:"+flag,flag])},
    {label:"Region",items:[["WCUK","WCUK"],["ECUK","ECUK"],["CANAL","Canal"],["BISCAY","Biscay"],["SKAW","Skaw"],["BALTIC","Baltic"],["MED","Med"]]},
  ];

  return(
    <div style={{minHeight:"100vh",background:C.bg,color:C.tx,fontFamily:"Inter,sans-serif",fontSize:mobile?11:13}}>
      {/* Mobile globals */}
      {mobile&&<style>{`
        * { -webkit-tap-highlight-color: transparent; }
        ::-webkit-scrollbar { display: none; }
        html { overflow-x: hidden; }
      `}</style>}
      <BrokerConflictDialog/>
      {/* ── PIN overlay — modern market terminal / responsive ── */}
      {!unlocked&&(
        <div style={{
          position:"fixed",inset:0,zIndex:99999,overflowX:"hidden",overflowY:"auto",boxSizing:"border-box",maxWidth:"100vw",
          background:"radial-gradient(circle at 50% 32%,rgba(25,75,135,.18),transparent 36%),linear-gradient(180deg,rgba(2,10,22,.94),rgba(2,10,22,.985)),url('/login-tanker-bg.png') center/cover no-repeat",
          fontFamily:"Inter,system-ui,sans-serif",color:"#dcecff"
        }}>
          <div style={{position:"absolute",inset:0,pointerEvents:"none",opacity:.26,
            backgroundImage:"linear-gradient(rgba(88,166,255,.025) 1px,transparent 1px),linear-gradient(90deg,rgba(88,166,255,.025) 1px,transparent 1px)",
            backgroundSize:"42px 42px"}}/>

          <div style={{position:"relative",zIndex:2,width:mobile?"calc(100vw - 20px)":"min(1460px,calc(100vw - 32px))",maxWidth:"100%",boxSizing:"border-box",margin:"0 auto",padding:mobile?"12px 0 18px":"24px 0 28px"}}>
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:14,marginBottom:mobile?14:18}}>
              <div>
                {!mobile&&<div style={{fontSize:11,fontWeight:800,letterSpacing:".20em",color:"rgba(125,178,240,.48)",textTransform:"uppercase"}}>Tanker Intelligence Platform</div>}
                <div style={{display:"flex",alignItems:"baseline",gap:7,marginTop:4}}>
                  <span style={{fontSize:mobile?20:29,fontWeight:850,color:"#eef6ff"}}>Broker</span>
                  <span style={{fontSize:mobile?20:29,fontWeight:850,color:"#58a6ff"}}>Dashboard</span>
                </div>
              </div>
              {!mobile&&<div style={{fontSize:10,fontWeight:800,letterSpacing:".13em",color:"rgba(125,178,240,.42)",textTransform:"uppercase"}}>Live market terminal</div>}
            </div>

            {/* Market pulse — Brent + bunkers in requested order: Houston | ARA | Singapore */}
            <div style={{display:"grid",gridTemplateColumns:"repeat(4,minmax(0,1fr))",gap:8,marginBottom:mobile?12:16}}>
              {[
                ["BRENT",loginMarkets.brent,"USD/BBL"],
                [mobile?"MGO HOU":"MGO HOUSTON",loginMarkets.mgoUsg,"USD/MT"],
                ["MGO ARA",loginMarkets.mgoAra,"USD/MT"],
                ["MGO SPORE",loginMarkets.mgoSingapore,"USD/MT"]
              ].map(([label,val,unit])=><div key={label} style={{padding:mobile?"8px 6px":"16px 18px",border:"1px solid rgba(88,166,255,.11)",borderRadius:10,background:"linear-gradient(180deg,rgba(8,25,48,.76),rgba(4,16,33,.70))",backdropFilter:"blur(8px)"}}>
                <div style={{fontSize:mobile?9:10,fontWeight:850,letterSpacing:".12em",color:"rgba(125,178,240,.52)"}}>{label}</div>
                <div style={{fontSize:mobile?15:25,fontWeight:850,color:val!=null?"#eef6ff":"rgba(225,239,255,.30)",marginTop:3}}>
                  {val!=null?(typeof val==="number"?val.toLocaleString(undefined,{maximumFractionDigits:2}):val):"—"}
                </div>
                <div style={{fontSize:mobile?8:9,color:"rgba(125,178,240,.36)",marginTop:1}}>{unit}</div>
              </div>)}
            </div>

            {/* Desktop: news moves up beside access card. Mobile: access remains first. */}
            <div style={{
              display:"grid",
              gridTemplateColumns:mobile?"minmax(0,1fr)":"minmax(0,1.85fr) minmax(390px,.72fr)",
              gap:mobile?12:16,
              alignItems:"stretch",
              width:"100%",
              minWidth:0
            }}>
              {/* Enter Dashboard — first on mobile, right-hand access panel on desktop */}
              <div style={{
                order:mobile?1:2,
                display:"flex",
                justifyContent:"center",
                alignItems:"stretch",
                width:"100%",
                minWidth:0
              }}>
                <div style={{
                  width:"100%",maxWidth:"100%",boxSizing:"border-box",
                  border:"1px solid rgba(88,166,255,.18)",borderRadius:14,
                  padding:mobile?"14px 14px":"22px 26px",
                  background:"linear-gradient(180deg,rgba(9,24,46,.94),rgba(6,17,34,.96))",
                  boxShadow:"0 20px 60px rgba(0,0,0,.32)",
                  display:"flex",flexDirection:"column",justifyContent:"center"
                }}>
                  <div style={{textAlign:"center",marginBottom:mobile?10:16}}>
                    <div style={{fontSize:mobile?9:12,fontWeight:850,letterSpacing:".14em",color:"#58a6ff"}}>ENTER DASHBOARD</div>
                    <div style={{fontSize:mobile?14:22,fontWeight:800,color:"#eef6ff",marginTop:5}}>Enter your 4-digit access code</div>
                  </div>

                  <div aria-label={`${pinInput.length} of 4 PIN digits entered`} style={{display:"flex",gap:mobile?15:19,justifyContent:"center",alignItems:"center",marginBottom:mobile?18:23,minHeight:mobile?24:28}}>
                    {[0,1,2,3].map(i=><span key={i} style={{
                      width:mobile?16:18,height:mobile?16:18,borderRadius:"50%",boxSizing:"border-box",
                      background:pinError?"#ff6b6b":pinInput.length>i?"#79c0ff":"transparent",
                      border:"2px solid "+(pinError?"#ff6b6b":pinInput.length>i?"#79c0ff":"rgba(139,169,205,.65)"),
                      boxShadow:pinInput.length>i&&!pinError?"0 0 9px rgba(88,166,255,.25)":"none",
                      transition:"background .12s ease,border-color .12s ease,box-shadow .12s ease"
                    }}/>) }
                  </div>

                  <style>{`
                    .login-pin-key{transition:transform .08s ease,background .08s ease,border-color .08s ease,box-shadow .08s ease;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
                    .login-pin-key:active{transform:scale(.94);background:rgba(88,166,255,.24)!important;border-color:rgba(88,166,255,.72)!important;box-shadow:0 0 0 2px rgba(88,166,255,.10)}
                  `}</style>
                  <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:mobile?8:9,maxWidth:mobile?270:300,margin:"0 auto",width:"100%"}}>
                    {[1,2,3,4,5,6,7,8,9,"",0,"⌫"].map((d,i)=><button className="login-pin-key" key={i} disabled={d===""} onClick={()=>{
                      if(d==="⌫"){setPinInput(p=>p.slice(0,-1));return;}
                      if(d===""||typeof d!=="number")return;
                      const next=pinInput+String(d);setPinInput(next);if(next.length===4)submitPin(next);
                    }} style={{
                      height:mobile?46:58,borderRadius:9,
                      border:"1px solid "+(d===""?"transparent":"rgba(88,166,255,.19)"),
                      background:d===""?"transparent":"linear-gradient(180deg,rgba(17,39,73,.82),rgba(10,27,53,.86))",
                      color:d===""?"transparent":"rgba(198,225,255,.94)",
                      fontSize:mobile?18:21,fontWeight:800,cursor:d===""?"default":"pointer",
                      fontFamily:"inherit",visibility:d===""?"hidden":"visible"
                    }}>{d}</button>)}
                  </div>
                  <div style={{height:mobile?15:20,marginTop:6,textAlign:"center"}}>
                    {pinError&&<span style={{fontSize:mobile?10:12,fontWeight:750,color:"rgba(255,107,107,.95)"}}>{pinMessage||"Incorrect code"}</span>}
                  </div>
                </div>
              </div>

              {/* Shipping intelligence — moved up; desktop now shows two rows / 8 headlines */}
              <div style={{
                order:mobile?2:1,width:"100%",maxWidth:"100%",boxSizing:"border-box",overflow:"hidden",
                border:"1px solid rgba(88,166,255,.13)",borderRadius:14,
                background:"rgba(4,16,33,.72)",backdropFilter:"blur(10px)",
                padding:mobile?10:18,minWidth:0
              }}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,marginBottom:mobile?8:13}}>
                  <div>
                    <div style={{fontSize:mobile?9:11,fontWeight:850,letterSpacing:".14em",color:"#58a6ff"}}>SHIPPING INTELLIGENCE</div>
                    <div style={{fontSize:mobile?13:22,fontWeight:800,color:"#eef6ff",marginTop:3}}>Latest tanker & shipping headlines</div>
                  </div>
                  <div style={{fontSize:mobile?8:9,color:"rgba(175,205,240,.42)",whiteSpace:"nowrap"}}>{loginFeedLoading?"UPDATING":"LIVE · 10 MIN"}</div>
                </div>
                <div style={{
                  display:"grid",
                  gridTemplateColumns:mobile?"1fr":"repeat(2,minmax(0,1fr))",
                  gridTemplateRows:mobile?undefined:"repeat(4,minmax(0,1fr))",
                  gap:mobile?6:9,
                  maxHeight:mobile?126:"none",overflow:"hidden"
                }}>
                  {(loginNews.length?loginNews:[
                    {title:"Latest tanker and shipping headlines will appear here",source:"RSS feed"},
                    {title:"Feed refreshes automatically every 10 minutes",source:"Live"}
                  ]).slice(0,mobile?2:8).map((n,i)=><a key={i} href={n.link||undefined} target={n.link?"_blank":undefined} rel="noreferrer"
                    style={{
                      display:"flex",flexDirection:"column",justifyContent:"space-between",minWidth:0,
                      textDecoration:"none",color:"inherit",padding:mobile?9:13,borderRadius:9,
                      border:"1px solid rgba(88,166,255,.10)",
                      background:i===0?"linear-gradient(135deg,rgba(88,166,255,.12),rgba(4,16,33,.50))":"rgba(8,25,48,.46)",
                      boxSizing:"border-box",minHeight:mobile?0:76
                    }}>
                    <div style={{
                      fontSize:mobile?10.5:14,fontWeight:i===0?780:680,lineHeight:1.28,
                      color:"rgba(235,245,255,.94)",display:"-webkit-box",WebkitLineClamp:2,
                      WebkitBoxOrient:"vertical",overflow:"hidden"
                    }}>{n.title}</div>
                    <div style={{
                      fontSize:mobile?8:9,marginTop:7,color:"rgba(125,178,240,.52)",
                      whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"
                    }}>{n.source||"Shipping"}{n.published?"  ·  "+n.published:""}</div>
                  </a>)}
                </div>
              </div>
            </div>          </div>
        </div>
      )}
      {pendingDel&&(
        <div style={{position:"fixed",bottom:24,left:"50%",transform:"translateX(-50%)",
          background:C.bg2,border:"1px solid "+C.red,borderRadius:8,padding:"12px 20px",
          zIndex:9999,display:"flex",alignItems:"center",gap:12,boxShadow:"0 4px 24px rgba(0,0,0,0.5)",
          fontFamily:"sans-serif",fontSize:12,minWidth:300}}>
          <span style={{color:C.tx,flex:1}}>Delete <strong>{pendingDel.label}</strong>?</span>
          <button onClick={()=>{
            if(pendingDel.id==="__SELECTED__"){[...selVessels].forEach(v=>onDelV(v));setSelVessels(new Set());}
            else if(pendingDel.type==="clearsaved"){clearSavedVessels();}
            else if(pendingDel.type==="vessel"||pendingDel.type==="all") onDelV(pendingDel.id);
            else if(pendingDel.type==="cargo") onDelC(pendingDel.id);
            else if(pendingDel.type==="allcargo"){
              if(pendingDel.id==="__SELCARGO__"){[...selCargoes].forEach(id=>onDelC(id));setSelCargoes(new Set());}
              else onDelC("__ALLCARGO__");
            }
            setPendingDel(null);
          }} style={{background:C.red,border:"none",borderRadius:5,color:"#fff",padding:"5px 14px",cursor:"pointer",fontWeight:700,fontSize:12}}>Delete</button>
          <button onClick={()=>setPendingDel(null)} style={{background:C.bg3,border:"1px solid "+C.bd,borderRadius:5,color:C.tx,padding:"5px 14px",cursor:"pointer",fontSize:12}}>Cancel</button>
        </div>
      )}
      {headerHidden && (
        <div onClick={()=>setHeaderHidden(false)}
          style={{ position:"fixed", top:0, left:0, right:0, height:10, zIndex:201, cursor:"pointer",
            background:"rgba(58,130,246,0.15)", borderBottom:"1px solid rgba(58,130,246,0.25)" }}/>
      )}
      {/* ── APP HEADER ── */}
      <div style={{
        background:"linear-gradient(135deg, #070f1c 0%, #0c1a32 50%, #081426 100%)",
        borderBottom:"1px solid rgba(58,130,246,0.18)",
        position:"sticky",top:0,zIndex:200,
        transform: headerHidden ? "translateY(calc(-100% - 2px))" : "translateY(0)",
        opacity:headerHidden?0.96:1,
        transition:"transform 280ms cubic-bezier(.22,.61,.36,1), opacity 220ms ease",
        willChange:"transform",
      }}>
        {/* Top bar: brand + Ask AI + Intel Vault + utilities */}
        <div style={{display:"flex",alignItems:"center",gap:mobile?6:12,padding:mobile?"8px 12px 0":"10px 20px 0"}}>
          {mobile&&navConfig.mode==="sidebar"&&(
            <button onClick={()=>setMobileNavOpen(true)} aria-label="Open navigation" style={{
              width:38,height:38,flex:"0 0 38px",display:"flex",alignItems:"center",justifyContent:"center",
              marginBottom:8,borderRadius:8,border:"1px solid rgba(88,166,255,.24)",
              background:"rgba(11,27,50,.82)",color:"#9ec5ff",fontSize:22,lineHeight:1,
              cursor:"pointer",fontFamily:"inherit",WebkitTapHighlightColor:"transparent"
            }}>☰</button>
          )}
          <div style={{flexShrink:0,display:"flex",flexDirection:"column",gap:1,paddingBottom:mobile?8:10}}>
            {!mobile&&<div style={{fontSize:9,fontWeight:700,letterSpacing:"0.18em",textTransform:"uppercase",color:"rgba(120,180,255,0.45)"}}>Tanker Intel Platform</div>}
            <div style={{display:"flex",alignItems:"baseline",gap:mobile?4:6}}>
              <span style={{fontSize:mobile?14:18,fontWeight:800,color:"#e8f2ff",letterSpacing:"0.02em"}}>Broker</span>
              <span style={{fontSize:mobile?14:18,fontWeight:800,color:"#43e97b",letterSpacing:"0.02em"}}>Dashboard</span>
              {!mobile&&<span style={{fontSize:10,color:"rgba(140,190,255,0.35)",marginLeft:2}}>
                {new Date().toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"})}
              </span>}
              {guestMode&&(
                <span style={{fontSize:9,fontWeight:700,padding:"2px 7px",borderRadius:4,
                  background:"rgba(250,163,86,0.12)",border:"1px solid rgba(250,163,86,0.3)",
                  color:"rgba(250,163,86,0.8)",letterSpacing:"0.1em",textTransform:"uppercase",marginLeft:4}}>
                  User
                </span>
              )}
            </div>
            {/* Inline sync status */}
            {offlineIndicator&&!mobile&&(
              <div style={{fontSize:9,color:"rgba(100,140,200,0.4)",marginTop:2,letterSpacing:"0.04em"}}>
                {offlineIndicator}
              </div>
            )}
          </div>
          {!mobile&&<div style={{width:1,background:"rgba(58,130,246,0.15)",alignSelf:"stretch",margin:"0 4px"}}/>}
          {/* ASK AI — hidden on mobile (too small) */}
          {!mobile&&(!guestMode||quickAccess.includes("ask_ai"))&&(
            <div style={{flex:"0 1 27%",minWidth:0,position:"relative",paddingBottom:10}}>
              {!aiCargoOpen?<button style={{...cargoHistoryButton,width:"100%"}} disabled={!unlocked} title="Load cargo history only when you want to use Ask AI" onClick={()=>{setAiCargoOpen(true);cargoHistory.load();}}>ASK AI</button>:<>
                {cargoHistory.rows!==null?<Suspense fallback={null}><AskAIStrip vessels={vessels} cargoes={cargoHistory.rows} intelItems={intelItems}/></Suspense>:<div style={{fontSize:11,color:C.faint}}>{cargoHistory.busy?"Loading cargo history for Ask AI…":cargoHistory.error||"Cargo history not loaded"}</div>}
                <div style={{display:"flex",gap:5,alignItems:"center",fontSize:10,marginTop:3}}>
                  {cargoHistory.stale&&<span style={{color:C.amber}}>Cargo history may be stale after reconnect.</span>}
                  {cargoHistory.error&&cargoHistory.rows!==null&&<span style={{color:C.red}}>{cargoHistory.error}</span>}
                  {(cargoHistory.stale||cargoHistory.error||cargoHistory.rows===null)&&<button disabled={cargoHistory.busy} style={cargoHistoryButton} onClick={()=>cargoHistory.load(true)}>{cargoHistory.busy?"Loading…":"Refresh history"}</button>}
                  <button style={{...cargoHistoryButton,marginLeft:"auto",padding:"2px 6px"}} onClick={()=>setAiCargoOpen(false)}>Close</button>
                </div>
              </>}
            </div>
          )}
          {!mobile&&<div style={{width:1,background:"rgba(58,130,246,0.15)",alignSelf:"stretch",margin:"0 4px"}}/>}
          {/* INTEL VAULT — hidden on mobile */}
          {!mobile&&(!guestMode||quickAccess.includes("intel_vault"))&&(
            <div style={{flex:"0 1 29%",minWidth:0,paddingBottom:10}}
              onFocusCapture={e=>{e.currentTarget.style.zIndex="10";}}
              onBlurCapture={e=>{e.currentTarget.style.zIndex="";}}
            >
              <Suspense fallback={null}><IntelVaultStrip onVaultUpdate={setIntelItems}/></Suspense>
            </div>
          )}
          {!mobile&&(quickAccess.includes("fleet_quick")||quickAccess.includes("worklist"))&&<div style={{flex:"0 0 auto",minWidth:0,marginLeft:"auto",paddingBottom:10}}><Suspense fallback={null}><HeaderQuickAccess showFleet={quickAccess.includes("fleet_quick")} showWorklist={quickAccess.includes("worklist")}/></Suspense></div>}
          {!mobile&&<div style={{width:1,background:"rgba(58,130,246,0.15)",alignSelf:"stretch",margin:"0 4px"}}/>}          <div style={{display:"flex",gap:6,alignItems:"center",flexShrink:0,paddingBottom:10}}>
            {/* ⚙ Settings dropdown */}
            <SettingsMenu mobile={mobile} onToggleLayout={onToggleLayout} layoutOverride={layoutOverride}/>
          </div>
        </div>
        {/* Configurable navigation */}
        {navConfig.mode==="classic"&&<div style={{display:"flex",padding:mobile?"0 8px":"0 20px",overflowX:"auto",scrollbarWidth:"none"}}>
          {navIds.map(id=>{const m=navMeta[id],active=tab===id,count=navCount(id);return <button key={id} onClick={()=>goNav(id)} style={{display:"flex",alignItems:"center",gap:6,padding:mobile?"0 12px":"10px 16px",height:mobile?44:undefined,background:"transparent",border:"none",borderBottom:"2px solid "+(active?m.col:"transparent"),color:active?m.col:"rgba(120,155,210,.5)",cursor:"pointer",fontSize:12,fontWeight:active?700:500,textTransform:"uppercase",letterSpacing:".07em",whiteSpace:"nowrap"}}>{m.label}{count>0&&<span style={{fontSize:9}}>{count.toLocaleString()}</span>}</button>})}
        </div>}
        {navConfig.mode==="grouped"&&<div>
          <div style={{display:"flex",padding:"0 20px",height:34,alignItems:"end",gap:4}}>
            {navConfig.groups.filter(g=>g.tabs.some(id=>navIds.includes(id))).map(g=>{const active=g.tabs.includes(tab);return <button key={g.id} onClick={()=>{const id=g.tabs.find(x=>navIds.includes(x));if(id)goNav(id)}} style={{height:34,padding:"0 15px",border:"none",borderBottom:"2px solid "+(active?"#58a6ff":"transparent"),background:"transparent",color:active?"#9ec5ff":"rgba(120,155,210,.5)",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".08em",cursor:"pointer"}}>{g.label}</button>})}
          </div>
          {(()=>{const g=navConfig.groups.find(x=>x.tabs.includes(tab))||navConfig.groups[0];return g?<div style={{display:"flex",gap:3,padding:"5px 20px 7px",background:"rgba(7,15,29,.35)",overflowX:"auto"}}>{g.tabs.filter(id=>navIds.includes(id)).map(id=>{const m=navMeta[id],active=tab===id;return <button key={id} onClick={()=>goNav(id)} style={{display:"flex",gap:6,alignItems:"center",padding:"5px 10px",borderRadius:5,border:"1px solid "+(active?m.col+"66":"transparent"),background:active?m.col+"12":"transparent",color:active?m.col:"rgba(140,170,215,.55)",cursor:"pointer",fontSize:11}}><span>{m.icon}</span>{m.label}</button>})}</div>:null})()}
        </div>}
      </div>

      {/* Mobile sidebar navigation: animated overlay drawer.
          Swipe in from the left edge to open; swipe left inside to close. */}
      {mobile&&navConfig.mode==="sidebar"&&<>
        {!mobileNavOpen&&<div
          onTouchStart={e=>{mobileNavTouchX.current=e.touches?.[0]?.clientX??null}}
          onTouchEnd={e=>{const x0=mobileNavTouchX.current,x1=e.changedTouches?.[0]?.clientX;if(x0!=null&&x1!=null&&x1-x0>55)setMobileNavOpen(true);mobileNavTouchX.current=null}}
          style={{position:"fixed",left:0,top:0,bottom:0,width:20,zIndex:205,touchAction:"pan-y"}}
        />}

        <div
          onClick={()=>setMobileNavOpen(false)}
          aria-hidden={!mobileNavOpen}
          style={{
            position:"fixed",inset:0,zIndex:10000,
            background:"rgba(1,7,16,.68)",
            backdropFilter:"blur(3px)",WebkitBackdropFilter:"blur(3px)",
            opacity:mobileNavOpen?1:0,
            pointerEvents:mobileNavOpen?"auto":"none",
            transition:"opacity 220ms ease"
          }}
        >
          <aside
            onClick={e=>e.stopPropagation()}
            onTouchStart={e=>{mobileNavTouchX.current=e.touches?.[0]?.clientX??null}}
            onTouchEnd={e=>{const x0=mobileNavTouchX.current,x1=e.changedTouches?.[0]?.clientX;if(x0!=null&&x1!=null&&x0-x1>55)setMobileNavOpen(false);mobileNavTouchX.current=null}}
            style={{
              width:"min(82vw,300px)",height:"100%",overflowY:"auto",
              background:"linear-gradient(180deg,#07101e 0%,#0b1a30 55%,#081426 100%)",
              borderRight:"1px solid rgba(88,166,255,.28)",
              boxShadow:mobileNavOpen?"18px 0 50px rgba(0,0,0,.48)":"none",
              padding:"12px 10px 20px",boxSizing:"border-box",touchAction:"pan-y",
              transform:mobileNavOpen?"translate3d(0,0,0)":"translate3d(-105%,0,0)",
              transition:"transform 320ms cubic-bezier(.22,.61,.36,1), box-shadow 260ms ease",
              willChange:"transform"
            }}
          >
            <div style={{height:44,display:"flex",alignItems:"center",justifyContent:"space-between",padding:"0 8px 8px",borderBottom:"1px solid rgba(88,166,255,.13)",marginBottom:8}}>
              <div>
                <div style={{fontSize:9,fontWeight:800,letterSpacing:".16em",textTransform:"uppercase",color:"rgba(120,180,255,.45)"}}>Navigation</div>
                <div style={{fontSize:15,fontWeight:800,color:"#e8f2ff",marginTop:2}}>Broker <span style={{color:"#43e97b"}}>Dashboard</span></div>
              </div>
              <button onClick={()=>setMobileNavOpen(false)} aria-label="Close navigation" style={{width:34,height:34,borderRadius:7,border:"1px solid rgba(88,166,255,.18)",background:"rgba(88,166,255,.06)",color:"rgba(180,210,245,.8)",fontSize:20,cursor:"pointer"}}>×</button>
            </div>
            {navIds.map((id,i)=>{const m=navMeta[id],active=tab===id,count=navCount(id);return <button key={id} onClick={()=>goNav(id)} style={{
              width:"100%",height:46,display:"flex",alignItems:"center",gap:12,padding:"0 12px",
              margin:"3px 0",borderRadius:8,border:"1px solid "+(active?m.col+"66":"rgba(88,166,255,.05)"),
              borderLeft:"3px solid "+(active?m.col:"transparent"),background:active?m.col+"16":"transparent",
              color:active?m.col:"rgba(180,205,238,.78)",cursor:"pointer",fontFamily:"inherit",textAlign:"left",
              transform:mobileNavOpen?"translateX(0)":"translateX(-10px)",
              opacity:mobileNavOpen?1:0.55,
              transition:`transform 260ms cubic-bezier(.22,.61,.36,1) ${Math.min(i*18,180)}ms, opacity 220ms ease ${Math.min(i*18,180)}ms`
            }}>
              <span style={{width:24,textAlign:"center",fontSize:17,flexShrink:0}}>{m.icon}</span>
              <span style={{fontSize:13,fontWeight:active?800:650,flex:1}}>{m.label}</span>
              {count>0&&<span style={{fontSize:10,fontWeight:700,color:active?m.col:"rgba(130,165,210,.55)",background:"rgba(255,255,255,.035)",padding:"2px 6px",borderRadius:9}}>{count.toLocaleString()}</span>}
            </button>})}
          </aside>
        </div>
      </>}

      <div style={{display:"flex",minWidth:0}}>
        {navConfig.mode==="sidebar"&&!mobile&&<aside style={{
          width:navConfig.collapsed?58:218,
          flex:"0 0 auto",
          borderRight:"1px solid rgba(58,130,246,.18)",
          background:"linear-gradient(180deg,rgba(7,15,29,.94),rgba(7,15,29,.76))",
          padding:"10px 8px",
          minHeight:"calc(100vh - 92px)",
          boxShadow:"inset -1px 0 0 rgba(88,166,255,.04)"
        }}>
          <button onClick={()=>{const n={...navConfig,collapsed:!navConfig.collapsed};setNavConfig(n);try{localStorage.setItem(NAV_KEY,JSON.stringify(n))}catch{};supabase.from("tag_settings").upsert({key:NAV_CLOUD_KEY,value:n,updated_at:new Date().toISOString()},{onConflict:"key"}).then(()=>{})}} style={{
            width:"100%",height:30,border:"none",background:"transparent",
            color:"rgba(135,175,225,.6)",cursor:"pointer",
            textAlign:navConfig.collapsed?"center":"right",
            padding:"0 8px",fontSize:16,fontFamily:"inherit"
          }}>{navConfig.collapsed?"›":"‹"}</button>
          {navIds.map(id=>{const m=navMeta[id],active=tab===id;return <button key={id} title={navConfig.collapsed?m.label:""} onClick={()=>goNav(id)} style={{
            width:"100%",height:42,display:"flex",alignItems:"center",
            justifyContent:navConfig.collapsed?"center":"flex-start",
            gap:11,padding:navConfig.collapsed?0:"0 12px",
            margin:"3px 0",borderRadius:7,
            border:"1px solid "+(active?m.col+"66":"rgba(88,166,255,.05)"),
            borderLeft:"3px solid "+(active?m.col:"transparent"),
            background:active?m.col+"16":"transparent",
            color:active?m.col:"rgba(165,195,235,.72)",
            cursor:"pointer",fontFamily:"inherit",
            boxShadow:active?"inset 0 0 0 1px "+m.col+"10":"none"
          }}>
            <span style={{width:22,textAlign:"center",fontSize:15,opacity:active?1:.8,flexShrink:0}}>{m.icon}</span>
            {!navConfig.collapsed&&<span style={{
              fontSize:12.5,fontWeight:active?750:600,
              letterSpacing:".01em",whiteSpace:"nowrap"
            }}>{m.label}</span>}
          </button>})}
        </aside>}
        <div style={{padding:mobile?"8px 8px":"12px 8px",maxWidth:"none",margin:"0 auto",flex:1,minWidth:0,width:"100%",boxSizing:"border-box"}}>
      <TabErrorBoundary>

        {/* ── POSITIONS ── */}
        {positionsActive&&(
          <div key={externalHistoryTable} data-broker-scope="positions" style={{display:"flex",flexDirection:"column",gap:10}}>

            <div style={{display:"flex",gap:8,flexWrap:"wrap",position:"relative",alignItems:"center"}}>
              <button onClick={()=>setPosOutsiderView(false)}
                style={{ fontSize:12, fontWeight:700, padding:"6px 16px", borderRadius:6, cursor:"pointer", fontFamily:"inherit",
                  border:"1px solid "+(!posOutsiderView?"#58a6ff88":C.bd), background:!posOutsiderView?"#58a6ff22":"transparent",
                  color:!posOutsiderView?"#58a6ff":C.faint }}>
                Positions
              </button>
              <button onClick={()=>setPosOutsiderView(true)}
                style={{ fontSize:12, fontWeight:700, padding:"6px 16px", borderRadius:6, cursor:"pointer", fontFamily:"inherit",
                  border:"1px solid "+(posOutsiderView?"#f5a62388":C.bd), background:posOutsiderView?"#f5a62322":"transparent",
                  color:posOutsiderView?"#f5a623":C.faint }}>
                🌏 Outsiders
              </button>
              {!posOutsiderView&&!mobile&&<div style={{display:"flex",gap:6,alignItems:"center",position:"absolute",left:`calc(${positionsVisibleWidths[0]}% + 8px)`,top:0,flexShrink:0}}>
                {[["filters","☷ Filters"],["map","◈ Region map"]].map(([id,label])=><button key={id} onClick={()=>setPositionFilterView(id)}
                  style={{fontSize:11,fontWeight:700,padding:"6px 11px",borderRadius:6,cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap",
                    border:"1px solid "+(positionFilterView===id?"#58a6ff88":C.bd),
                    background:positionFilterView===id?"#58a6ff22":"transparent",
                    color:positionFilterView===id?"#79c0ff":C.faint}}>{label}</button>)}
              </div>}
              <BrokerActivity scope="positions"/>
              {copyActive&&(copyBusy||copyError||!copyPositionsReady)&&<span role="status" style={{fontSize:11,color:copyError?C.red:C.faint,marginLeft:"auto"}}>{copyError||"Loading IT positions…"}</span>}
              {copyActive&&<button onClick={()=>onLoadCopyPositions?.(true)} disabled={copyBusy} title="Refresh positions_external_copy" style={{fontSize:10,padding:"3px 7px",border:"1px solid "+C.bd,borderRadius:4,background:C.bg2,color:C.blue,cursor:"pointer"}}>↻</button>}
            </div>

            {posOutsiderView ? (
              <Suspense fallback={<div style={{fontSize:12,color:C.faint}}>Loading…</div>}><OutsidersTab/></Suspense>
            ) : (
            <>

            {/* ── Top row: Perfect grid (desktop) ── */}
            {!mobile && (
            <div ref={positionsTopRef} style={{display:"flex",gap:0,flexDirection:mobile?"column":"row",width:"100%"}}>
              
              {/* LEFT: Parse + Fixing (32%) */}
              <div
  style={{
    width: mobile ? "100%" : `calc(${positionsWidths[0]}% - 6px)`,
    minWidth: 0,
    height: mobile ? "auto" : 460,
    display: "flex",
    flexDirection: "column",
    gap: 10,
    overflow: "hidden",
    minHeight: 0
  }}
>
  {!fixingExpanded && (
  <div style={{ flex: "0 0 auto" }}>
    <ParsePanel
      vessels={vessels}
      onAddVessels={onAddVessels}
      onAddCargoes={onAddCargoes}
      lockedMode="pos"
      vesselDB={{}}
    />
  </div>
  )}

  <div style={{ flex: 1, minHeight: 0, overflow: "hidden", position:"relative" }}>
    <TabbedPanel tabs={["History","Open Segments"]} active={fixingPanelTab} onChange={setFixingPanelTab} height="100%"
      extraHeader={
        <button onClick={()=>setFixingExpanded(v=>!v)} title={fixingExpanded?"Collapse — show parse panel again":"Expand — fill space taken by parse panel"}
          style={{ padding:"0 10px", background:"transparent", border:"none", cursor:"pointer", color:fixingExpanded?C.blue:C.faint, fontSize:13, fontWeight:700 }}>
          {fixingExpanded?"▾":"▴"}
        </button>
      }>
      {fixingPanelTab==="History" ? (
        <>
          {/* CSS overrides: vivid opaque bar colours for FixingWindow */}
          <style>{`
            div[class*="fix"] div[style*="height"][style*="background"],
            div[class*="Fix"] div[style*="height"][style*="background"],
            div[class*="window"] div[style*="height"][style*="background"],
            div[class*="Window"] div[style*="height"][style*="background"] {
              filter: saturate(2) brightness(1.3) !important;
              opacity: 1 !important;
            }
          `}</style>
          <div className={fixingExpanded?"fixing-history-fill":""} style={{height:fixingExpanded?"100%":"auto"}}>
            {fixingExpanded&&<style>{`
              .fixing-history-fill > div { height:100% !important; box-sizing:border-box; margin-bottom:0 !important; display:flex !important; flex-direction:column !important; }
              .fixing-history-fill > div > svg { flex:1 1 auto !important; height:auto !important; min-height:0 !important; width:100% !important; }
            `}</style>}
            <Suspense fallback={null}><FixingWindowChart externalTable={externalHistoryTable}
              vessels={filtV}
              filterActive={filtV.length !== vessels.length}
              tagFilter={cTagFilter||null}
              fillHeight={fixingExpanded}
            /></Suspense>
          </div>
        </>
      ) : (
        <Suspense fallback={null}><OpeningBreakdown externalTable={externalHistoryTable}
          vessels={vessels14d}
          filteredVessels={filtV}
          bucketFilters={bucketFilters}
          onBucketFilter={k=>setBucketFilters(s=>{const n=new Set(s);n.has(k)?n.delete(k):n.add(k);return n;})}
          fillHeight={true}
        /></Suspense>
      )}
    </TabbedPanel>
  </div>
</div>
 
              {/* CENTER: Filters — redesigned as horizontal scrolling rows (frees up the box
                  that used to be split between this and the Regional Snapshot placeholder,
                  since Regional Snapshot is now a tab inside the AIS Map panel on the right) */}
              {positionsDivider(0)}
              {!mobile&&(
                <div style={{width:`calc(${positionsVisibleWidths[1]}% - 12px)`,minWidth:0,height:460,background:C.bg2,border:"1px solid "+C.bd,borderRadius:7,overflow:"visible",position:"relative",display:"flex",flexDirection:"column"}}>
                  <HScrollStyle/>
                  {(opFilter||bucketFilters.size>0)&&(
                    <div style={{flexShrink:0,padding:"8px 12px 0 12px",display:"flex",flexDirection:"column",gap:4}}>
                      {opFilter&&(
                        <div style={{display:"flex",alignItems:"center",gap:6,padding:"4px 8px",background:"rgba(79,195,247,0.08)",border:"1px solid rgba(79,195,247,0.25)",borderRadius:5}}>
                          <span style={{fontSize:12,color:C.blue,fontWeight:700}}>🔍 Filtered: {opFilter}</span>
                          <button onClick={()=>setOpFilter(null)} style={{background:"none",border:"none",color:C.faint,cursor:"pointer",fontSize:12,padding:"0 2px"}}>✕ Clear</button>
                        </div>
                      )}
                      {bucketFilters.size>0&&(
                        <div style={{fontSize:12,color:C.blue,cursor:"pointer"}} onClick={()=>setBucketFilters(new Set())}>
                          ✕ Clear segment filter ({[...bucketFilters].join(", ")})
                        </div>
                      )}
                    </div>
                  )}
                  <div style={{flex:1,minHeight:0,overflowY:"auto",padding:"2px 12px",display:"flex",flexDirection:"column",justifyContent:"flex-start",gap:5}}>
                    <div style={{display:"flex",alignItems:"center",gap:5,padding:"5px 0",borderBottom:"1px solid "+C.bd2,flexShrink:0}}>
                      <span style={{fontSize:11,fontWeight:700,color:C.blue}}>{positionFilterView==="map"?"Open-port regions":"Filter settings"}</span>
                      <span style={{marginLeft:"auto",fontSize:10,color:C.faint}}>{filtV.length} vessels</span>
                      <button type="button" disabled={!positionsClearVisible} onClick={clearPositionFilters} title={previewMode?"Clear preview filters":"Clear all position filters"} style={{...fbBig(false,C.red),fontSize:10,background:positionsClearVisible?"rgba(240,90,104,.18)":"rgba(240,90,104,.08)",border:"1px solid #a84350",color:"#ff6878",opacity:1,fontWeight:800,whiteSpace:"nowrap",cursor:positionsClearVisible?"pointer":"default"}}>× Clear filters</button>
                    </div>
                    {positionFilterView==="map"&&<div style={{display:"flex",flexDirection:"column",gap:8,padding:"6px 0"}}>
                      <OpenPortAreaMap areas={maritimeAreas} selected={openPortAreas} onToggle={id=>{setOpenPortAreas(prev=>{const next=new Set(prev);next.has(id)?next.delete(id):next.add(id);return next;});setPosPage(1);}}/>
                      <div style={{display:"flex",justifyContent:"space-between",gap:6,alignItems:"center",fontSize:10,color:C.faint}}>
                        <span>Click water regions · filters use Open Port, not AIS · {openPortAreas.size?`${openPortAreas.size} selected`:"All regions"}</span>
                        {openPortAreas.size>0&&<button onClick={()=>{setOpenPortAreas(new Set());setPosPage(1);}} style={{...fbBig(false,C.red),fontSize:10}}>Clear regions ×</button>}
                      </div>
                      <div style={{display:"flex",gap:4,flexWrap:"wrap"}}>{maritimeAreas.map(a=><button key={a.id} onClick={()=>{setOpenPortAreas(prev=>{const n=new Set(prev);n.has(a.id)?n.delete(a.id):n.add(a.id);return n;});setPosPage(1);}} style={{...fbBig(openPortAreas.has(a.id),C.blue),fontSize:10}}>{a.label}</button>)}</div>
                      <div style={{borderTop:"1px solid "+C.bd2,paddingTop:8,display:"flex",flexDirection:"column",gap:6}}>
                        <div style={{fontSize:10,fontWeight:700,color:C.blue}}>REGIONS <span style={{fontWeight:400,color:C.faint}}>· Positions table</span></div>
                        <div style={{display:"flex",gap:4,flexWrap:"wrap"}}>
                          {[...new Set(vessels.map(v=>String(v.region||classifyRegion(v.openPort||"")||"").trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b)).map(r=><button key={r}
                            onClick={()=>{setFilters(prev=>{const n=new Set(prev);n.has(r)?n.delete(r):n.add(r);return n;});setPosPage(1);}}
                            style={{...fbBig(filters.has(r),C.blue),fontSize:10}}>{r}</button>)}
                          {filters.size>0&&<button onClick={()=>{setFilters(new Set());setPosPage(1);}} style={{...fbBig(false,C.red),fontSize:10}}>Clear regions ×</button>}
                        </div>
                        <div style={{fontSize:10,fontWeight:700,color:C.purple}}>S. REGIONS <span style={{fontWeight:400,color:C.faint}}>· Super regions</span></div>
                        <div style={{display:"flex",gap:4,flexWrap:"wrap"}}>
                          {superRegionOptions.filter(r=>r!=="ALL").map(r=><button key={r}
                            onClick={()=>{setSuperRegionFilter(prev=>{const n=new Set(prev);n.has(r)?n.delete(r):n.add(r);return n;});setPosPage(1);}}
                            style={{...fbBig(superRegionFilter.has(r),C.purple),fontSize:10}}>{r}</button>)}
                          {superRegionFilter.size>0&&<button onClick={()=>{setSuperRegionFilter(new Set());setPosPage(1);}} style={{...fbBig(false,C.red),fontSize:10}}>Clear S. regions ×</button>}
                        </div>
                      </div>
                      <div style={{fontSize:10,fontWeight:700,color:C.blue}}>DWT</div>
                      <div style={{display:"flex",gap:4,flexWrap:"wrap"}}>{[["<10","<10k"],["10-15","10–15k"],["15-20","15–20k"],["20-30","20–30k"],["30-40","30–40k"],[">40",">40k"]].map(([v,l])=><button key={v} onClick={()=>{setDwtFilter(prev=>{const n=new Set(prev);n.has(v)?n.delete(v):n.add(v);return n;});setPosPage(1);}} style={{...fbBig(dwtFilter.has(v),C.blue),fontSize:10}}>{l}</button>)}</div>
                      <div style={{fontSize:10,fontWeight:700,color:C.blue}}>VESSEL AGE</div>
                      <div style={{display:"flex",gap:4,flexWrap:"wrap"}}>{[["","All"],["5","≤5y"],["10","≤10y"],["15","≤15y"],["20","≤20y"],["20+","20+y"]].map(([v,l])=><button key={v||"all"} onClick={()=>{setVesselAgeFilter(v);setPosPage(1);}} style={{...fbBig(vesselAgeFilter===v,C.blue),fontSize:10}}>{l}</button>)}</div>
                    </div>}
                    {positionFilterView==="filters"&&(()=>{
                      const Chip=({active,onClick,col,children})=>(
                        <button onClick={onClick} style={{...fbBig(active,col),textTransform:"uppercase"}}>{children}</button>
                      );
                      return (
                        <>
                          {/* Tags */}
                          <FilterRow label="Tags" col="#79c0ff">
                            {(()=>{const available=getTagListFor("position");return available.length?available.map(t=>(<Chip key={t} col="#79c0ff" active={previewMode?previewTags.has(t):posTagFilter.has(t)} onClick={()=>{if(aisPanelTab==="Positions Preview"){setPreviewTags(prev=>{const n=new Set(prev);n.has(t)?n.delete(t):n.add(t);return n;});}else{setPosTagFilter(prev=>{const n=new Set(prev);n.has(t)?n.delete(t):n.add(t);return n;});setPreviewTags(prev=>new Set([...prev,t]));setPosPage(1);}}}>{t.toUpperCase()}</Chip>)):<span style={{fontSize:11,color:"rgba(140,170,210,0.35)"}}>NONE</span>;})()}
                            {posTagFilter.size>0&&<Chip col={C.red} active={false} onClick={()=>{setPosTagFilter(new Set());setPosPage(1);}}>✕</Chip>}
                            {vessels.some(v=>(v.tag||"").trim().toUpperCase()==="OUTSIDER")&&(
                              <button onClick={syncOutsiderTaggedVessels} title="Adds/updates OUTSIDER-tagged vessels with a known date+port into the static Outsider list"
                                style={{ fontSize:11, fontWeight:700, padding:"4px 10px", borderRadius:5, cursor:"pointer", fontFamily:"inherit", whiteSpace:"nowrap",
                                  border:"1px solid rgba(245,166,35,0.5)", background:"rgba(245,166,35,0.12)", color:"#f5a623" }}>
                                🌏 Sync OUTSIDER tag → list
                              </button>
                            )}
                            {outsiderSyncStatus&&<span style={{ fontSize:11, color:C.faint }}>{outsiderSyncStatus}</span>}
                          </FilterRow>
                          <FilterRow label="Sub-tags" col="#4fc3f7">
                            {availableSubTags.map(t=><Chip key={t} col="#4fc3f7" active={activeSubTags.has(t)} onClick={()=>toggleSubTag(t)}>{t}</Chip>)}
                            <Chip col="#fbbf24" active={previewMode?previewSaved:showSavedOnly} onClick={toggleSavedFilter}><span style={{display:"flex",alignItems:"center",gap:6}}>Saved ({savedVessels.size}) ★{savedVessels.size>0&&<span onClick={e=>{e.stopPropagation();setPendingDel({type:"clearsaved",label:`all ${savedVessels.size} saved vessels`});}} style={{color:C.red,cursor:"pointer"}}>✕</span>}</span></Chip>
                            {activeSubTags.size>0&&<Chip col={C.red} active={false} onClick={clearSubTagFilter}>✕ Clear</Chip>}
                          </FilterRow>
                          {/* Coating */}
                          <FilterRow label="Coating" col="#2dd4bf">
                            {[...new Set(vessels.map(v=>String(fmtCoating(v.coating)||"").trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b)).map(c=>(
                              <Chip key={c} col="#2dd4bf" active={coatingFilter.has(c)} onClick={()=>{setCoatingFilter(prev=>{const n=new Set(prev);n.has(c)?n.delete(c):n.add(c);return n;});setPosPage(1);}}>{c}</Chip>
                            ))}
                            {coatingFilter.size>0&&<Chip col={C.red} active={false} onClick={()=>{setCoatingFilter(new Set());setPosPage(1);}}>✕</Chip>}
                          </FilterRow>
                          {/* Updated */}
                          <FilterRow label="Updated" col={C.blue}>
                            {[["","All"],["today","Today"],["week","This week"],["7d","7 days"],["14d","14 days"],["30d","30 days"]].map(([v,l])=>(<Chip key={v||"all"} col={C.blue} active={updFilter===v&&(v!==""||updFilter==="")} onClick={()=>setUpdFilter(v)}>{l}</Chip>))}
                          </FilterRow>
                          {/* Open Date */}
                          <FilterRow label="Open Date" col="#38bdf8">
                            <Chip col="#38bdf8" active={openDateFilter.quick==="ppt"} onClick={()=>{setOpenDateFilter(r=>({quick:r.quick==="ppt"?"":"ppt",from:"",to:""}));setPosPage(1);}}>Today/Tomorrow</Chip>
                            <OpenDateRangeSlider/>
                          </FilterRow>
                          {/* Region */}
                          <FilterRow label="Region" col="#7dd3fc">
                            {[["WCUK","WCUK"],["ECUK","ECUK"],["CANAL","Canal"],["BISCAY","Biscay"],["SKAW","Skaw"],["BALTIC","Baltic"],["MED","Med"]].map(([f,l])=>(<Chip key={f} col="#7dd3fc" active={filters.has(f)} onClick={()=>toggleFilter(f)}>{l}</Chip>))}
                          </FilterRow>
                          {/* S.Region */}
                          <FilterRow label="S.Region" col={C.purple}>
                            {superRegionOptions.filter(r=>r!=="ALL").map(r=>{
                              const toggle=e=>{
                                if(e.ctrlKey||e.metaKey){setSuperRegionFilter(prev=>{const n=new Set(prev);n.has(r)?n.delete(r):n.add(r);return n;});}
                                else{setSuperRegionFilter(prev=>prev.size===1&&prev.has(r)?new Set():new Set([r]));}
                              };
                              return <Chip key={r} col={C.purple} active={superRegionFilter.has(r)} onClick={toggle}>{r}</Chip>;
                            })}
                            {superRegionFilter.size>0&&<Chip col={C.red} active={false} onClick={()=>setSuperRegionFilter(new Set())}>✕</Chip>}
                          </FilterRow>
                          {/* Status */}
                          <FilterRow label="Flag" col={C.amber}>
                            <Chip col={C.amber} active={filters.has("FLAG:EU Flag")} onClick={()=>toggleFilter("FLAG:EU Flag")}>EU FLAG</Chip><select aria-label="Country flags" value="" onChange={e=>{if(e.target.value)toggleFilter("FLAG:"+e.target.value);}} style={{...fbBig(false,C.amber),background:C.bg2,color:C.tx,colorScheme:"dark",maxWidth:180}}><option value="" style={{background:C.bg2,color:C.tx}}>Flags ({[...filters].filter(f=>f.startsWith("FLAG:")&&f!=="FLAG:EU Flag").length}) ▾</option>{flagOptions.filter(f=>f!=="EU Flag").map(f=><option key={f} value={f} style={{background:C.bg2,color:C.tx}}>{filters.has("FLAG:"+f)?"✓ ":""}{f}</option>)}</select>
                            {[...filters].some(f=>f.startsWith("FLAG:"))&&<Chip col={C.red} active={false} onClick={()=>setFilters(prev=>new Set([...prev].filter(f=>!f.startsWith("FLAG:"))))}>✕ Clear</Chip>}
                          </FilterRow>
                          {/* Segment */}
                          <FilterRow label="Segment" col={C.green}>
                            {(()=>{const ORDER=["Sub 10k","City","Inter","J19","Flexi","Handy","MR"];return[...new Set(vessels.map(v=>v.segment).filter(Boolean))].sort((a,b)=>(ORDER.indexOf(a)===-1?99:ORDER.indexOf(a))-(ORDER.indexOf(b)===-1?99:ORDER.indexOf(b))).map(s=>(<Chip key={s} col={C.green} active={segmentFilter.has(s)} onClick={e=>{if(e.ctrlKey||e.metaKey){setSegmentFilter(prev=>{const n=new Set(prev);n.has(s)?n.delete(s):n.add(s);return n;});}else{setSegmentFilter(prev=>prev.size===1&&prev.has(s)?new Set():new Set([s]));setPosPage(1);}}}>{s}</Chip>));})()}
                            {segmentFilter.size>0&&<Chip col={C.red} active={false} onClick={()=>{setSegmentFilter(new Set());setPosPage(1);}}>✕</Chip>}
                          </FilterRow>
                          {/* DWT */}
                          <FilterRowWrap label="DWT" col="#f59e0b">
                            {[["<10","<10k"],["10-15","10-15k"],["15-20","15-20k"],["20-30","20-30k"],["30-40","30-40k"],[">40",">40k"]].map(([v,l])=>(<Chip key={v} col="#f59e0b" active={dwtFilter.has(v)} onClick={e=>{setDwtFilter(prev=>{const n=new Set(prev);n.has(v)?n.delete(v):n.add(v);return n;});setPosPage(1);}}>{l}</Chip>))}
                            <RangeBox minVal={dwtRange.min} maxVal={dwtRange.max} minPh="min" maxPh="max" onMin={v=>{setDwtRange(r=>({...r,min:v}));setPosPage(1);}} onMax={v=>{setDwtRange(r=>({...r,max:v}));setPosPage(1);}}/>
                            {(dwtFilter.size>0||dwtRange.min!==""||dwtRange.max!=="")&&<Chip col={C.red} active={false} onClick={()=>{setDwtFilter(new Set());setDwtRange({min:"",max:""});setPosPage(1);}}>✕</Chip>}
                          </FilterRowWrap>
                          <FilterRow label="Age" col="#94a3b8">
                            {[["","All"],["5","≤5y"],["10","≤10y"],["15","≤15y"],["20","≤20y"],["20+","20+y"]].map(([v,l])=><Chip key={v||"all"} col="#94a3b8" active={vesselAgeFilter===v} onClick={()=>{setVesselAgeFilter(v);setPosPage(1);}}>{l}</Chip>)}
                          </FilterRow>
                          {/* Built */}
                          <FilterRowWrap label="Built" col="#94a3b8">
                            {[["<2005","<2005"],["2005-10","2005-10"],["2010-15","2010-15"],["2015-20","2015-20"],[">2020",">2020"]].map(([v,l])=>(<Chip key={v} col="#94a3b8" active={builtFilter.has(v)} onClick={()=>{setBuiltFilter(prev=>{const n=new Set(prev);n.has(v)?n.delete(v):n.add(v);return n;});setPosPage(1);}}>{l}</Chip>))}
                            <RangeBox minVal={builtRange.min} maxVal={builtRange.max} minPh="from" maxPh="to" onMin={v=>{setBuiltRange(r=>({...r,min:v}));setPosPage(1);}} onMax={v=>{setBuiltRange(r=>({...r,max:v}));setPosPage(1);}}/>
                            {(builtFilter.size>0||builtRange.min!==""||builtRange.max!=="")&&<Chip col={C.red} active={false} onClick={()=>{setBuiltFilter(new Set());setBuiltRange({min:"",max:""});setPosPage(1);}}>✕</Chip>}
                          </FilterRowWrap>
                          <FilterRowWrap label="LOA" col="#94a3b8">
                            <RangeBox decimal minVal={loaRange.min} maxVal={loaRange.max} minPh="from" maxPh="to" onMin={v=>{setLoaRange(r=>({...r,min:v}));setPosPage(1);}} onMax={v=>{setLoaRange(r=>({...r,max:v}));setPosPage(1);}}/>
                            <span style={{color:C.faint,fontSize:10}}>m</span>
                            {(loaRange.min||loaRange.max)&&<Chip col={C.red} active={false} onClick={()=>setLoaRange({min:"",max:""})}>✕</Chip>}
                            <span style={{color:"#94a3b8",fontSize:10,fontWeight:700,marginLeft:12,whiteSpace:"nowrap"}}>BEAM</span>
                            <RangeBox decimal minVal={beamRange.min} maxVal={beamRange.max} minPh="from" maxPh="to" onMin={v=>{setBeamRange(r=>({...r,min:v}));setPosPage(1);}} onMax={v=>{setBeamRange(r=>({...r,max:v}));setPosPage(1);}}/>
                            <span style={{color:C.faint,fontSize:10}}>m</span>
                            {(beamRange.min||beamRange.max)&&<Chip col={C.red} active={false} onClick={()=>setBeamRange({min:"",max:""})}>✕</Chip>}
                          </FilterRowWrap>
                        </>
                      );
                    })()}
                  </div>
                </div>
              )}

              {/* RIGHT: AIS Map / Regional Snapshot / Positions Preview */}
              {positionsDivider(1)}
{!mobile&&(
  <div data-ais-panel="true" style={{display:positionsRightCollapsed?"none":undefined,width:`calc(${positionsVisibleWidths[2]}% - 12px)`,minWidth:0}}>
    <TabbedPanel tabs={["Map","Regional Snapshot","Positions Preview"]} active={aisPanelTab} onChange={setAisPanelTab} height={460}>
      {aisPanelTab==="Map" ? (
        !positionsRightCollapsed&&<Suspense fallback={null}><AISMap selectedVessels={selectedAISVessels} vessels={vessels} onAisVesselsChange={setAisVesselSet}/></Suspense>
      ) : aisPanelTab==="Positions Preview" ? (
        <div style={{height:"100%",overflow:"auto",background:C.bg2}}>
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:6,padding:"8px 9px",borderBottom:"1px solid "+C.bd,background:C.bg3}}>
            <div style={{minWidth:0}}>
              <div style={{fontSize:11,fontWeight:800,color:C.blue,letterSpacing:"0.04em"}}>POSITIONS PREVIEW <span style={{color:C.tx}}>({previewVessels.length})</span></div>
              <div style={{display:"flex",gap:4,flexWrap:"wrap",marginTop:5}}>
                {[...previewTags].map(t=><button key={t} title={`Remove ${t} from preview only`} onClick={()=>setPreviewTags(prev=>{const next=new Set(prev);next.delete(t);return next;})} style={{fontSize:9,fontWeight:700,padding:"3px 6px",border:"1px solid #376ca6",borderRadius:4,background:"#142c49",color:"#8dc5ff",cursor:"pointer",fontFamily:"inherit"}}>{String(t).toUpperCase()} <span style={{color:"#ff8b8b",marginLeft:3}}>×</span></button>)}
                {[...previewSubTags].map(t=><button key={"sub:"+t} title="Remove sub-tag from preview only" onClick={()=>setPreviewSubTags(prev=>{const n=new Set(prev);n.delete(t);return n;})} style={{fontSize:9,fontWeight:700,padding:"3px 6px",border:"1px solid #4b97b9",borderRadius:4,background:"#123448",color:"#9bdfff",cursor:"pointer"}}>{t} ×</button>)}
                {previewSaved&&<button title="Remove Saved ★ from preview only" onClick={()=>setPreviewSaved(false)} style={{fontSize:9,fontWeight:700,padding:"3px 6px",border:"1px solid #b58a35",borderRadius:4,background:"#302617",color:"#ffd17b",cursor:"pointer",fontFamily:"inherit"}}>SAVED ★ <span style={{color:"#ff8b8b",marginLeft:3}}>×</span></button>}
                {!previewTags.size&&!previewSubTags.size&&!previewSaved&&<span style={{fontSize:9,color:C.faint}}>Click a tag or Saved ★ to build the shortlist</span>}
              </div>
            </div>
            <div style={{display:"flex",gap:4,flexShrink:0}}>
              <div style={{position:"relative",display:"flex",alignItems:"center"}}><button onClick={()=>setPreviewTagMenu(v=>!v)} disabled={!previewVessels.length} style={{...fb(false),color:"#f5c451",borderColor:"rgba(245,196,81,.55)",background:"rgba(245,196,81,.10)"}}>+ Add Tag</button>{previewTagMenu&&<div style={{position:"absolute",right:0,top:"100%",marginTop:4,zIndex:30,width:170,maxHeight:260,overflowY:"auto",padding:5,border:"1px solid rgba(245,196,81,.45)",borderRadius:5,background:"#0a1628",boxShadow:"0 8px 25px #0009"}}><div style={{fontSize:10,color:C.faint,padding:5}}>Tag {previewVessels.length} preview positions</div>{getTagListFor("position").map(t=><button key={t} onClick={async()=>{setPreviewTagMenu(false);await Promise.all(previewVessels.map(v=>Promise.resolve(onUpdateV(v.vessel,"tag",t))));}} style={{display:"block",width:"100%",textAlign:"left",padding:"6px 8px",fontSize:11,color:"#f5c451",border:"none",background:"transparent",cursor:"pointer"}}>{String(t).toUpperCase()}</button>)}</div>}</div>
              {previewExcluded.size>0&&<button style={fb(false)} onClick={()=>setPreviewExcluded(new Set())}>Restore removed ({previewExcluded.size})</button>}
              <select aria-label="Preview export format" value={previewFormat} onChange={e=>setPreviewFormat(e.target.value)} style={{...fb(false),background:C.bg2}}><option value="table">Table</option><option value="short">Short list</option></select>
              <button disabled={!previewVessels.length} style={{...fb(false),...(previewCopied==="copy"?{color:C.green,borderColor:C.green}:{} )}} onClick={()=>copyPreview(false)}>{previewCopied==="copy"?"✓ Copied!":`Copy (${previewVessels.length})`}</button>
              <button disabled={!previewVessels.length} style={{...fb(false),...(previewCopied==="email"?{color:C.green,borderColor:C.green}:{} )}} onClick={()=>copyPreview(true)}>{previewCopied==="email"?"✓ Copied!":`Copy for email (${previewVessels.length})`}</button>
              
            </div>
          </div>
          <style>{`.preview-updated-cell span, .preview-updated-cell input { text-transform:none !important; }`}</style>
          <table style={{width:"100%",borderCollapse:"collapse",fontSize:11,textAlign:"left",whiteSpace:"nowrap"}}>
            <thead style={{position:"sticky",top:0,background:"#142034",zIndex:1}}>
              <tr>{previewColumns.map(([key,label])=><th key={key} onClick={()=>setPreviewSort(prev=>({key,dir:prev.key===key?-prev.dir:1}))} aria-sort={previewSort.key===key?(previewSort.dir===1?"ascending":"descending"):"none"} style={{padding:key==="operator"?"9px 7px 9px 15px":"9px 7px",width:key==="updatedAt"?72:undefined,fontSize:10,fontWeight:700,color:previewSort.key===key?C.blue:"#4977b4",letterSpacing:"0.06em",borderBottom:"1px solid "+C.bd,cursor:"pointer",userSelect:"none"}}>{label.toUpperCase()}{previewSort.key===key?(previewSort.dir===1?" ▲":" ▼"):""}</th>)}<th style={{width:22}} aria-label="Remove from shortlist"/></tr>
            </thead>
            <tbody>{previewVessels.map((v,i)=><tr data-broker-record={v.vessel} data-broker-label={v.vessel} key={String(v.vessel).toUpperCase()} style={{background:i%2===0?"#0e192b":"#111e31",borderBottom:"1px solid rgba(58,100,180,0.08)",height:29}}>
              {previewColumns.map(([key,label])=><EC
                key={key}
                value={key==="updatedAt"?fmtDateShort(v.updatedAt):key==="dwt"?fmtDwtFull(v.dwt):String(v[key]??"")}
                className={key==="updatedAt"?"preview-updated-cell":undefined}
                color={["vessel","date","openPort"].includes(key)?"#79c0ff":C.dim}
                bold={false}
                placeholder={label}
                onSave={value=>savePreviewCell(v,key,value)}
                style={{padding:key==="operator"?"0 1px 0 9px":"0 1px",fontFamily:"inherit",fontSize:12,fontWeight:400,color:C.dim,width:key==="updatedAt"?72:key==="comment"?"100%":undefined,minWidth:key==="comment"?120:key==="updatedAt"?72:60,maxWidth:key==="updatedAt"?72:undefined}}
              />)}
              <td style={{padding:"0 4px",textAlign:"center"}}><button title="Remove from your preview only" aria-label={`Remove ${v.vessel} from shortlist`} onClick={()=>removePreviewVessel(v)} style={{border:"none",background:"transparent",color:C.faint,fontSize:14,padding:"2px",cursor:"pointer"}}>×</button></td>
            </tr>)}</tbody>
          </table>
          {previewVessels.length===0&&<div style={{padding:20,textAlign:"center",fontSize:11,color:C.faint}}>No positions in preview. Click a tag or Saved ★ to add vessels.</div>}
          <div style={{display:"flex",justifyContent:"flex-end",padding:"9px",borderTop:"1px solid "+C.bd}}>
            <button disabled={!previewTags.size&&!previewSubTags.size&&!previewSaved} onClick={()=>setConfirmClearPreview(true)} style={{...fb(false),color:"#ff8b8b",borderColor:"rgba(255,107,107,0.45)",opacity:(!previewTags.size&&!previewSubTags.size&&!previewSaved)?0.4:1}}>Clear preview</button>
          </div>
          {confirmClearPreview&&<div style={{position:"fixed",bottom:24,left:"50%",transform:"translateX(-50%)",background:C.bg2,border:"1px solid "+C.red,borderRadius:8,padding:"12px 20px",zIndex:9999,display:"flex",alignItems:"center",gap:12,boxShadow:"0 4px 24px rgba(0,0,0,0.5)",fontFamily:"sans-serif",fontSize:12,minWidth:300}}>
            <span style={{color:C.tx,flex:1}}>Clear positions preview ({previewVessels.length})?</span>
            <button onClick={()=>{setPreviewTags(new Set());setPreviewSubTags(new Set());setPreviewSaved(false);setPreviewManual(new Set());setConfirmClearPreview(false);}} style={{background:C.red,border:"none",borderRadius:5,color:"#fff",padding:"5px 14px",cursor:"pointer",fontWeight:700,fontSize:12}}>Clear</button>
            <button onClick={()=>setConfirmClearPreview(false)} style={{background:C.bg3,border:"1px solid "+C.bd,borderRadius:5,color:C.tx,padding:"5px 14px",cursor:"pointer",fontSize:12}}>Cancel</button>
          </div>}
        </div>
      ) : (
        <div style={{width:"100%",height:"100%",display:"flex",alignItems:"center",justifyContent:"center"}}>
          <span style={{fontSize:11,color:C.faint,textAlign:"center",padding:"0 16px"}}>Regional Position Snapshot — coming here next</span>
        </div>
      )}
    </TabbedPanel>
  </div>
)}
 </div>
            )}

            {/* ── Mobile: same sections, collapsed into one-line tappable bars ── */}
            {mobile && (
              <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
                <MobileCollapse title="📋 Paste positions" color="#58a6ff">
                  <ParsePanel
                    vessels={vessels}
                    onAddVessels={onAddVessels}
                    onAddCargoes={onAddCargoes}
                    lockedMode="pos"
                    vesselDB={{}}
                  />
                </MobileCollapse>

                <MobileCollapse title="📈 Fixing Window / Segments" color="#c792ea">
                  <div style={{ height:340, position:"relative" }}>
                    <TabbedPanel tabs={["History","Open Segments"]} active={fixingPanelTab} onChange={setFixingPanelTab} height="100%">
                      {fixingPanelTab==="History" ? (
                        <>
                          <style>{`
                            div[class*="fix"] div[style*="height"][style*="background"],
                            div[class*="Fix"] div[style*="height"][style*="background"],
                            div[class*="window"] div[style*="height"][style*="background"],
                            div[class*="Window"] div[style*="height"][style*="background"] {
                              filter: saturate(2) brightness(1.3) !important;
                              opacity: 1 !important;
                            }
                          `}</style>
                          <Suspense fallback={null}><FixingWindowChart externalTable={externalHistoryTable}
                            vessels={filtV}
                            filterActive={filtV.length !== vessels.length}
                            tagFilter={cTagFilter||null}
                          /></Suspense>
                        </>
                      ) : (
                        <Suspense fallback={null}><OpeningBreakdown externalTable={externalHistoryTable}
                          vessels={vessels14d.filter(v=>vesselsTodayUpdated.has(v.vessel))}
                          filteredVessels={filtV.filter(v=>vesselsTodayUpdated.has(v.vessel))}
                          bucketFilters={bucketFilters}
                          onBucketFilter={k=>setBucketFilters(s=>{const n=new Set(s);n.has(k)?n.delete(k):n.add(k);return n;})}
                          fillHeight={true}
                        /></Suspense>
                      )}
                    </TabbedPanel>
                  </div>
                </MobileCollapse>

                <MobileCollapse title="🏷️ Tags & Filters" color="#f5a623">
                  {positionsClearButton({marginBottom:8})}
                  <HScrollStyle/>
                  {(opFilter||bucketFilters.size>0)&&(
                    <div style={{display:"flex",flexDirection:"column",gap:4,marginBottom:8}}>
                      {opFilter&&(
                        <div style={{display:"flex",alignItems:"center",gap:6,padding:"4px 8px",background:"rgba(79,195,247,0.08)",border:"1px solid rgba(79,195,247,0.25)",borderRadius:5}}>
                          <span style={{fontSize:12,color:C.blue,fontWeight:700}}>🔍 Filtered: {opFilter}</span>
                          <button onClick={()=>setOpFilter(null)} style={{background:"none",border:"none",color:C.faint,cursor:"pointer",fontSize:12,padding:"0 2px"}}>✕ Clear</button>
                        </div>
                      )}
                      {bucketFilters.size>0&&(
                        <div style={{fontSize:12,color:C.blue,cursor:"pointer"}} onClick={()=>setBucketFilters(new Set())}>
                          ✕ Clear segment filter ({[...bucketFilters].join(", ")})
                        </div>
                      )}
                    </div>
                  )}
                  {(()=>{
                    const B=({active,onClick,children})=>(
                      <button onClick={onClick} style={{...fb(active),padding:"6px 10px",fontSize:12}}>{children}</button>
                    );
                    return (
                      <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
                        <COL label="Tags" col="#79c0ff">
                          {(()=>{const available=getTagListFor("position");return available.length?available.map(t=>(<B key={t} active={posTagFilter.has(t)} onClick={()=>{setPosTagFilter(prev=>{const n=new Set(prev);n.has(t)?n.delete(t):n.add(t);return n;});setPosPage(1);}}>{t.toUpperCase()}</B>)):<span style={{fontSize:11,color:"rgba(140,170,210,0.35)"}}>NONE</span>;})()}
                          {posTagFilter.size>0&&<B active={false} onClick={()=>{setPosTagFilter(new Set());setPosPage(1);}}><span style={{color:C.red}}>✕</span></B>}
                        </COL>
                        <COL label="Sub-tags" col="#4fc3f7">
                          {availableSubTags.map(t=><B key={t} active={activeSubTags.has(t)} onClick={()=>toggleSubTag(t)}>{t}</B>)}
                          <B active={previewMode?previewSaved:showSavedOnly} onClick={toggleSavedFilter}>Saved ({savedVessels.size}) ★</B>
                        </COL>
                        <COL label="Coating" col="#2dd4bf">
                          {[...new Set(vessels.map(v=>String(fmtCoating(v.coating)||"").trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b)).map(c=>(
                            <B key={c} active={coatingFilter.has(c)} onClick={()=>{setCoatingFilter(prev=>{const n=new Set(prev);n.has(c)?n.delete(c):n.add(c);return n;});setPosPage(1);}}>{c}</B>
                          ))}
                          {coatingFilter.size>0&&<B active={false} onClick={()=>{setCoatingFilter(new Set());setPosPage(1);}}><span style={{color:C.red}}>✕</span></B>}
                        </COL>
                        <COL label="Open Date" col="#38bdf8">
                          <B active={openDateFilter.quick==="ppt"} onClick={()=>{setOpenDateFilter(r=>({quick:r.quick==="ppt"?"":"ppt",from:"",to:""}));setPosPage(1);}}>Today/Tomorrow</B>
                          <OpenDateRangeSlider/>
                        </COL>
                        <COL label="Flag" col={C.amber}>
                          <B active={filters.has("FLAG:EU Flag")} onClick={()=>toggleFilter("FLAG:EU Flag")}>EU FLAG</B><select aria-label="Country flags" value="" onChange={e=>{if(e.target.value)toggleFilter("FLAG:"+e.target.value);}} style={{...fbBig(false,C.amber),background:C.bg2,color:C.tx,colorScheme:"dark",maxWidth:180}}><option value="" style={{background:C.bg2,color:C.tx}}>Flags ({[...filters].filter(f=>f.startsWith("FLAG:")&&f!=="FLAG:EU Flag").length}) ▾</option>{flagOptions.filter(f=>f!=="EU Flag").map(f=><option key={f} value={f} style={{background:C.bg2,color:C.tx}}>{filters.has("FLAG:"+f)?"✓ ":""}{f}</option>)}</select>
                          {[...filters].some(f=>f.startsWith("FLAG:"))&&<B active={false} onClick={()=>setFilters(prev=>new Set([...prev].filter(f=>!f.startsWith("FLAG:"))))}><span style={{color:C.red}}>✕ Clear</span></B>}
                        </COL>
                        <COL label="Region" col="#7dd3fc">
                          {[["WCUK","WCUK"],["ECUK","ECUK"],["CANAL","Canal"],["BISCAY","Biscay"],["SKAW","Skaw"],["BALTIC","Baltic"],["MED","Med"]].map(([f,l])=>(<B key={f} active={filters.has(f)} onClick={()=>toggleFilter(f)}>{l}</B>))}
                        </COL>
                        <COL label="S.Region" col={C.purple}>
                          {superRegionOptions.filter(r=>r!=="ALL").map(r=>{
                            const toggle=()=>setSuperRegionFilter(prev=>prev.size===1&&prev.has(r)?new Set():new Set([r]));
                            return <B key={r} active={superRegionFilter.has(r)} onClick={toggle}>{r}</B>;
                          })}
                          {superRegionFilter.size>0&&<B active={false} onClick={()=>setSuperRegionFilter(new Set())}><span style={{color:C.red}}>✕</span></B>}
                        </COL>
                        <COL label="Segment" col={C.green}>
                          {(()=>{const ORDER=["Sub 10k","City","Inter","J19","Flexi","Handy","MR"];return[...new Set(vessels.map(v=>v.segment).filter(Boolean))].sort((a,b)=>(ORDER.indexOf(a)===-1?99:ORDER.indexOf(a))-(ORDER.indexOf(b)===-1?99:ORDER.indexOf(b))).map(s=>(<B key={s} active={segmentFilter.has(s)} onClick={()=>{setSegmentFilter(prev=>prev.size===1&&prev.has(s)?new Set():new Set([s]));setPosPage(1);}}>{s}</B>));})()}
                          {segmentFilter.size>0&&<B active={false} onClick={()=>{setSegmentFilter(new Set());setPosPage(1);}}><span style={{color:C.red}}>✕</span></B>}
                        </COL>
                        <COL label="DWT" col="#f59e0b">
                          {[["<10","<10k"],["10-15","10-15k"],["15-20","15-20k"],["20-30","20-30k"],["30-40","30-40k"],[">40",">40k"]].map(([v,l])=>(<B key={v} active={dwtFilter.has(v)} onClick={()=>{setDwtFilter(prev=>{const n=new Set(prev);n.has(v)?n.delete(v):n.add(v);return n;});setPosPage(1);}}>{l}</B>))}
                        </COL>
                        <COL label="Built" col="#94a3b8">
                          {[["<2005","<2005"],["2005-10","2005-10"],["2010-15","2010-15"],["2015-20","2015-20"],[">2020",">2020"]].map(([v,l])=>(<B key={v} active={builtFilter.has(v)} onClick={()=>{setBuiltFilter(prev=>{const n=new Set(prev);n.has(v)?n.delete(v):n.add(v);return n;});setPosPage(1);}}>{l}</B>))}
                        </COL>
                      </div>
                    );
                  })()}
                </MobileCollapse>

                <MobileCollapse title="🗺️ AIS Map" color="#4ade80">
                  <div style={{ height:340, position:"relative" }}>
                    <Suspense fallback={null}><AISMap selectedVessels={selectedAISVessels} vessels={vessels} onAisVesselsChange={setAisVesselSet}/></Suspense>
                  </div>
                </MobileCollapse>
              </div>
            )}
            {vessels.length > 0 && (
              <>
                {/* MOVED: Fleet count + Export + Search to same row */}
                <div style={{
                  display:"flex",alignItems:"center",gap:8,padding:"6px 10px",
                  background:C.bg3,border:"1px solid "+C.bd2,borderRadius:6,fontSize:12,
                  flexWrap:mobile?"wrap":"nowrap",minHeight:38,boxSizing:"border-box",
                  overflowX:mobile?"visible":"auto",overflowY:mobile?"visible":"hidden",scrollbarWidth:"thin",scrollbarColor:"#345577 #091321"
                }}>
                  {mobile&&<div style={{position:"relative",display:"flex",alignItems:"center",width:"100%"}}>
                    <input value={search} onChange={e=>setSearch(e.target.value)}
                      placeholder="Search phrase or nap+mong" title="Spaces match a phrase. Use + or comma to require all terms, e.g. med baltic or nap+mong."
                      style={{background:C.bg,border:"1px solid "+C.bd,borderRadius:5,color:C.tx,fontFamily:"inherit",fontSize:12,padding:"7px 30px 7px 10px",outline:"none",width:"100%",boxSizing:"border-box"}}/>
                    {search&&<button onClick={()=>setSearch("")} style={{position:"absolute",right:7,top:"50%",transform:"translateY(-50%)",background:C.bd,border:"none",borderRadius:"50%",width:16,height:16,cursor:"pointer",color:C.faint,fontSize:10,display:"flex",alignItems:"center",justifyContent:"center",padding:0}}>✕</button>}
                  </div>}
                  <PositionControlsWrap mobile={mobile}>

                  <Suspense fallback={null}><ExportPanel vessels={filtV} cargoes={cargoes} mode="pos" selVessels={selVessels}/></Suspense>
                  {/* Copy positions in formatted style */}
                  <CopyPositionsButton filtV={filtV} fmtDateShort={fmtDateShort}/>
                  <ClientPositionCopy vessels={filtV} selVessels={selVessels}/>
                  {selVessels.size>0&&(
                    <>
                      <button
                        onClick={()=>setPendingDel({type:"all",id:"__SELECTED__",label:selVessels.size+" vessel"+(selVessels.size!==1?"s":"")})}
                        style={{fontSize:11,fontWeight:700,padding:"3px 10px",borderRadius:4,border:"1px solid "+C.red+"55",background:"rgba(255,107,107,.12)",color:C.red,cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap"}}
                      >
                        🗑 Delete ({selVessels.size})
                      </button>
                      <button onClick={()=>{setFilters(new Set());setDwtFilter(new Set());setBuiltFilter(new Set());setOpenPortAreas(new Set());setVesselAgeFilter("");setDwtRange({min:"",max:""});setBuiltRange({min:"",max:""});setLoaRange({min:"",max:""});setBeamRange({min:"",max:""});setUpdFilter("");setSuperRegionFilter(new Set());setSegmentFilter(new Set());setPosTagFilter(new Set());setCoatingFilter(new Set());setInterUKCActive(false);setPosSubTags(new Set());setShowSavedOnly(false);setPosPage(1);setSearch("");setBucketFilters(new Set());setSelVessels(new Set());setOpFilter(null);}}
                        style={{fontSize:11,fontWeight:600,padding:"3px 9px",borderRadius:4,cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap",border:"1px solid "+C.bd,background:C.bg2,color:C.tx}}>
                        ✕ Clear all
                      </button>
                    </>
                  )}
                  {selVessels.size>0&&<button onClick={()=>{setPreviewManual(prev=>new Set([...prev,...[...selVessels].map(v=>String(v).toUpperCase())]));setPreviewExcluded(prev=>{const n=new Set(prev);selVessels.forEach(v=>n.delete(String(v).toUpperCase()));return n;});setAisPanelTab("Positions Preview");}} title="Add checked positions to Positions Preview" style={{fontSize:11,fontWeight:700,padding:"3px 10px",borderRadius:4,border:"1px solid rgba(67,233,123,.5)",background:"rgba(67,233,123,.12)",color:"#43e97b",cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap"}}>+ Add to Preview ({selVessels.size})</button>}
                  {/* Inline add vessel */}
                  <button onClick={()=>setShowAddVessel(v=>!v)}
                    style={{fontSize:11,fontWeight:700,padding:"3px 10px",borderRadius:4,cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap",
                      border:showAddVessel?"1px solid rgba(67,233,123,0.5)":"1px solid rgba(67,233,123,0.25)",
                      background:showAddVessel?"rgba(67,233,123,0.12)":"rgba(67,233,123,0.06)",color:"#43e97b"}}>
                    {showAddVessel?"✕ Cancel":"+ Add vessel"}
                  </button>
                  {selVessels.size>0&&(
                    <button ref={bulkPosTagBtnRef} onClick={openBulkPositionTags}
                      title="Add a tag to all selected vessels"
                      style={{fontSize:11,fontWeight:700,padding:"3px 10px",borderRadius:4,border:"1px solid rgba(88,166,255,0.48)",background:"rgba(88,166,255,.12)",color:"#79c0ff",cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap"}}>
                      + Tag ({selVessels.size})
                    </button>
                  )}
                  {selVessels.size>0&&(
                    <button onClick={addSelectedToOutsiders}
                      title="Keep selected vessel(s) permanently in the Outsiders roster"
                      style={{fontSize:11,fontWeight:700,padding:"3px 10px",borderRadius:4,border:"1px solid rgba(245,166,35,0.55)",background:"rgba(245,166,35,.12)",color:"#f5a623",cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap"}}>
                      + To Outsiders ({selVessels.size})
                    </button>
                  )}
                  {selVessels.size>0&&(
                    <button onClick={()=>React.startTransition(()=>{setCopyReportSelection(copyActive?{selected:filtV.filter(v=>selVessels.has(v.vessel)),all:vessels}:null);setTab("reports");})} style={{fontSize:11,fontWeight:600,padding:"3px 10px",borderRadius:4,border:"1px solid #6366f1",background:"rgba(99,102,241,.12)",color:"#6366f1",cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap"}}>
                      📋 To Report ({selVessels.size})
                    </button>
                  )}
                  {outsiderSyncStatus&&<span style={{fontSize:11,color:outsiderSyncStatus.startsWith("✓")?"#43e97b":C.faint,whiteSpace:"nowrap"}}>{outsiderSyncStatus}</span>}
                  <span title={`Latest file_date in ${externalHistoryTable} (Supabase), displayed in Oslo time`} style={{fontSize:10,color:"#83a9d2",whiteSpace:"nowrap"}}>External file: <span style={{color:externalPositionsFileDate?"#7dd3fc":C.faint,fontWeight:700}}>{externalPositionsFileDate?new Date(externalPositionsFileDate).toLocaleString("en-GB",{timeZone:"Europe/Oslo",day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",hour12:false}):"—"}</span></span>
                  <span style={{color:C.faint}}>Total <span style={{color:C.tx,fontWeight:700}}>{vessels.length}</span></span>
                  <span style={{color:C.faint}}>Showing <span style={{color:C.blue,fontWeight:700}}>{displayPosRows.length}</span></span>
                  <span style={{color:C.faint}}>Selected <span style={{color:"#4fc3f7",fontWeight:700}}>{selVessels.size}</span></span>
                  
                  {/* MOVED SEARCH FIELD HERE */}
                  <div style={{position:"relative",marginLeft:"auto",display:mobile?"none":"flex",alignItems:"center",gap:4,width:270,minWidth:270,maxWidth:270,flex:"0 0 270px"}}>
                    <input
                      value={search}
                      onChange={e=>setSearch(e.target.value)}
                      placeholder="Search phrase or nap+mong" title="Spaces match a phrase. Use + or comma to require all terms, e.g. med baltic or nap+mong."
                      style={{background:C.bg,border:"1px solid "+C.bd,borderRadius:5,color:C.tx,fontFamily:"inherit",fontSize:12,padding:"5px 28px 5px 10px",outline:"none",width:"100%",boxSizing:"border-box"}}
                    />
                    {search&&(
                      <button onClick={()=>setSearch("")} style={{position:"absolute",right:6,top:"50%",transform:"translateY(-50%)",background:C.bd,border:"none",borderRadius:"50%",width:16,height:16,cursor:"pointer",color:C.faint,fontSize:10,display:"flex",alignItems:"center",justifyContent:"center",padding:0,lineHeight:1}}>
                        ✕
                      </button>
                    )}
                  </div>
                  <span style={{fontSize:11,color:C.faint,whiteSpace:"nowrap",flexShrink:0}}>Sort</span>
                  <select value={sortK} onChange={e=>srt(e.target.value)}
                    style={{fontSize:11,background:C.bg2,border:"1px solid "+C.bd,borderRadius:4,color:C.tx,padding:"2px 6px",cursor:"pointer",fontFamily:"inherit",colorScheme:"dark",flexShrink:0}}>
                    <option value="operator">Operator</option>
                    <option value="vessel">Vessel</option>
                    <option value="built">Built</option>
                    <option value="dwt">DWT</option>
                    <option value="coating">Coating</option>
                    <option value="date">Date</option>
                    <option value="openPort">Open Port</option>
                    <option value="fileDate">Updated</option>
                  </select>
                  <button onClick={()=>setSortD(d=>d*-1)}
                    style={{fontSize:11,background:C.bg,border:"1px solid "+C.bd,borderRadius:4,color:C.tx,padding:"2px 6px",cursor:"pointer",fontFamily:"inherit",minWidth:28,flexShrink:0}}>
                    {sortD>0?"▲":"▼"}
                  </button>
                  </PositionControlsWrap>
                </div>

                {bulkPosTagOpen&&(
                  <>
                    <div style={{position:"fixed",inset:0,zIndex:19990}} onClick={()=>setBulkPosTagOpen(false)}/>
                    <div style={{
                      position:"fixed",top:bulkPosTagPos.top,left:bulkPosTagPos.left,zIndex:19999,
                      width:190,maxHeight:360,overflowY:"auto",overflowX:"hidden",
                      background:"#0a1628",border:"1px solid rgba(88,166,255,0.34)",borderRadius:7,
                      padding:6,boxShadow:"0 10px 32px rgba(0,0,0,0.78)",
                      display:"flex",flexDirection:"column",gap:3
                    }}>
                      <div style={{fontSize:9,fontWeight:800,color:C.faint,textTransform:"uppercase",letterSpacing:".07em",padding:"2px 3px 5px"}}>
                        Add {selVessels.size} selected to tag
                      </div>
                      {getTagListFor("position").map(t=>{
                        const col=getTagColor(t);
                        return(
                          <button key={t} onClick={()=>applyTagToSelectedVessels(t)}
                            style={{
                              fontSize:11,padding:"4px 8px",borderRadius:3,textAlign:"left",
                              cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap",
                              border:"1px solid "+(col?col+"55":"rgba(88,166,255,0.12)"),
                              background:"transparent",color:col||"rgba(160,200,255,0.75)"
                            }}>
                            {col&&<span style={{display:"inline-block",width:7,height:7,borderRadius:"50%",background:col,marginRight:5,verticalAlign:"middle"}}/>}
                            {String(t).toUpperCase()}
                          </button>
                        );
                      })}
                      <button onClick={()=>applyTagToSelectedVessels("")}
                        style={{fontSize:10,padding:"4px 8px",borderRadius:3,textAlign:"left",cursor:"pointer",fontFamily:"inherit",
                          border:"1px solid rgba(255,107,107,0.25)",background:"transparent",color:"rgba(255,107,107,0.62)",marginTop:2}}>
                        ✕ Clear tag
                      </button>
                    </div>
                  </>
                )}

                {/* Vessel Table + Side panel row */}
                <div ref={(el)=>{window.__posRow=el;}} style={{display:"flex",gap:10,alignItems:"flex-start",position:"relative"}}>
                {/* Vessel Table */}
                <div className="pos-table-wrap" style={{
                  width:"100%",flex:1,minWidth:0,overflowX:"auto",WebkitOverflowScrolling:"touch",
                  transition:"flex-basis .22s ease,width .22s ease"
                }}
                  onClick={e=>{
                    const th=e.target.closest("th");
                    if(!th) return;
                    // Find th index in header row, map to posColumns sortKey
                    const row=th.parentElement;
                    if(!row) return;
                    const idx=Array.from(row.children).indexOf(th);
                    const col=posColumns[idx];
                    if(col?.sortKey) srt(col.sortKey);
                  }}>
                    {showAddVessel&&<AddVesselInlineRow onSave={onAddV} onClose={()=>setShowAddVessel(false)}/>}
                  <div style={{...tableWrap,minWidth:mobile?"1400px":undefined}} className={"pos-hover-rows"+(mobile?" pos-table":"")}>
                    <style>{`
                      .pos-hover-rows tr:has(> td[data-pos-row]) {border-top:0!important;border-bottom:0!important;box-shadow:none;transition:none!important;}
                      .pos-hover-rows tr:has(> td[data-pos-row]) > td {border-top:0!important;border-bottom:0!important;background:transparent!important;transition:none!important;}
                      .pos-hover-rows tr:has(> td[data-pos-row="normal"]):nth-child(odd) {background:#0d1727!important;}
                      .pos-hover-rows tr:has(> td[data-pos-row="normal"]):nth-child(even) {background:#111d2e!important;}
                      .pos-hover-rows tr:has(> td[data-pos-row="selected"]) {background:#203b59!important;box-shadow:inset 3px 0 0 #58a6ff!important;}
                      .pos-hover-rows tr:has(> td[data-pos-row]):hover {background:#203650!important;}
                      .pos-hover-rows tr:has(> td[data-pos-row="selected"]):hover {background:#28496b!important;}
                    `}</style>
                    {mobile&&<style>{`
                      .pos-table td, .pos-table td>*{overflow:visible!important;text-overflow:unset!important;white-space:nowrap!important;max-width:none!important;}
                      .pos-table th, .pos-table td{position:static!important;left:auto!important;right:auto!important;box-shadow:none!important;}
                    `}</style>}
                    <MatrixTable
  key="positions"
  columns={mobile ? posColumnsMobile : posColumns}
  data={displayPosRows.slice(0, posPage * POS_PAGE_SIZE)}
  keyField="vessel"
  getRowProps={row=>({"data-broker-record":row.vessel,"data-broker-label":row.vessel,onClickCapture:e=>{if(!(e.ctrlKey||e.metaKey)||e.target.closest("button,input,select,textarea,[role=checkbox]"))return;e.preventDefault();e.stopPropagation();setSelVessels(prev=>{const n=new Set(prev);n.has(row.vessel)?n.delete(row.vessel):n.add(row.vessel);return n;});},style:selVessels.has(row.vessel)?{background:"rgba(58,130,246,.16)",boxShadow:"inset 3px 0 0 #58a6ff"}:undefined})}
  selectedKey={sel}
  getRowStyle={row=>selVessels.has(row.vessel)?"rgba(58,130,246,.16)":sel===row.vessel?"rgba(88,166,255,.14)":undefined}
  onRowClick={(row) => {
    const deselecting = sel === row.vessel;
    setSel(deselecting ? null : row.vessel);
    setSelectedAISVessels(deselecting ? [] : [row.vessel]);
  }}
  onRowContextMenu={(row, e) => {
    e.preventDefault();
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      vessel: row
    });
  }}
  renderRow={(v, td, i) => {
  const isSel = sel === v.vessel;
  const ppt = isOpenPPT(v.date);

  return (
    <>
      {/* SELECT */}
      <td
        data-pos-row={isSel||selVessels.has(v.vessel)?"selected":"normal"}
        style={{ ...tdCtr, width: 40, minWidth:40, maxWidth:40, padding: "0 2px" }}
        onClick={e => {
          e.stopPropagation();
          setSelVessels(p => {
            const n = new Set(p);
            n.has(v.vessel) ? n.delete(v.vessel) : n.add(v.vessel);
            return n;
          });
        }}
      >
        <span style={{ fontSize: mobile?13:12, color: selVessels.has(v.vessel) ? "#4fc3f7" : C.faint }}>
          {selVessels.has(v.vessel) ? "[✓]" : "[ ]"}
        </span>
      </td>

      {/* OPERATOR */}
      <EC
  value={v.operator}
  color="rgba(160,200,255,0.65)"
  placeholder="Operator"
  onSave={val=>onUpdateV(v.vessel,"operator",val)}
  data-cell={`${i}-operator`}
  onTab={() => focusCell(i, "vessel")}
  onShiftTab={() => focusCell(i-1, "comment")}
  onDown={() => focusCell(i+1, "operator")}
  onUp={() => focusCell(i-1, "operator")}
  style={mobile?{minWidth:MOBILE_OPERATOR_W,maxWidth:MOBILE_OPERATOR_W,whiteSpace:"nowrap"}:undefined}
/>

      {/* VESSEL */}
      <EC
        value={toTCase(v.vessel)}
        color={ppt ? "#a8e6a3" : "#79c0ff"}
        bold={true}
        placeholder="Vessel"
        onSave={val=>renameVesselAndRefreshSpecs(v.vessel,val)}
        data-cell={`${i}-vessel`}
        onTab={() => focusCell(i, "date")}
        onShiftTab={() => focusCell(i, "operator")}
        onDown={() => focusCell(i+1, "vessel")}
        onUp={() => focusCell(i-1, "vessel")}
        style={mobile?{minWidth:MOBILE_VESSEL_W,maxWidth:MOBILE_VESSEL_W,whiteSpace:"nowrap"}:undefined}
      />

      <td style={{padding:"2px 3px",textAlign:"center",verticalAlign:"middle",borderBottom:"1px solid rgba(255,255,255,0.035)"}} title={aisVesselSet.has((v.vessel||"").toUpperCase().trim())?"AIS data available":"AIS not loaded or no data returned"}>
        <span style={{display:"inline-block",width:6,height:6,borderRadius:"50%",
          background:aisVesselSet.has((v.vessel||"").toUpperCase().trim())?"#4ade80":"rgba(120,160,220,0.15)"}}/>
      </td>

      <td style={{ ...tdNum, textAlign:"left", color: C.dim }}>{v.built || ""}</td>
      <td style={{ ...tdNum, textAlign:"left", color: C.dim }}>{fmtDwtFull(v.dwt)}</td>
      {!mobile && <td style={{ ...tdNum, textAlign:"left", color: C.dim }}>{fmtDwtFull(v.cbm)}</td>}
      <td style={{ ...tdTxt, color: C.dim }} title={v.coating||v.spec?.coated||""}>{fmtCoating(v.coating||v.spec?.coated)}</td>
      {!mobile && <td style={{ ...tdNum, textAlign:"left", color: C.dim }}>{v.loa || ""}</td>}
      {!mobile && <td style={{ ...tdNum, textAlign:"left", color: C.dim }}>{v.beam || ""}</td>}
      {!mobile && <td style={{ ...tdTxt, textAlign:"left", color:C.dim }}>{vesselFlag(v)}</td>}

      {/* DATE */}
      <EC
  value={v.date}
  color={ppt ? "#a8e6a3" : "#79c0ff"}
  placeholder="Date"
  onSave={val => {
    const MON=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    let fmt=val.trim();
    const m1=fmt.match(/^(\d{1,2})[\/\-](\d{1,2})$/);
    if(m1){
      const mo=parseInt(m1[2])-1;
      if(mo>=0&&mo<12) fmt=parseInt(m1[1])+" "+MON[mo];
    } else {
      const m2=fmt.match(/^(\d{1,2})\s+([A-Za-z]{3})/i);
      if(m2){
        const mi=MON.findIndex(m=>m.toLowerCase()===m2[2].toLowerCase().slice(0,3));
        if(mi>=0) fmt=parseInt(m2[1])+" "+MON[mi];
      }
    }
    onUpdateV(v.vessel,"date",fmt);
  }}
  data-cell={`${i}-date`}
  onTab={() => focusCell(i, "port")}
  onShiftTab={() => focusCell(i, "vessel")}
  onDown={() => focusCell(i+1, "date")}
  onUp={() => focusCell(i-1, "date")}
/>
      {/* PORT */}
      <EC
  value={v.openPort}
  color={v.openPort==="EMPLOYED"?C.purple:"#79c0ff"}
  placeholder="Port"
  onSave={val=>onUpdateV(v.vessel,"openPort",val)}
  data-cell={`${i}-port`}
  onTab={() => focusCell(i, "comment")}
  onShiftTab={() => focusCell(i, "date")}
  onDown={() => focusCell(i+1, "port")}
  onUp={() => focusCell(i-1, "port")}
/>

      {/* COMMENT */}
      <EC
  value={v.comment}
  color={C.dim}
  placeholder="Comment"
  onSave={val=>onUpdateV(v.vessel,"comment",val)}
  data-cell={`${i}-comment`}
  onTab={() => focusCell(i+1, "vessel")}
  onShiftTab={() => focusCell(i, "port")}
  onDown={() => focusCell(i+1, "comment")}
  onUp={() => focusCell(i-1, "comment")}
/>

      {/* UPDATED */}
      {!mobile && (
        <td style={{ ...tdCtr, color: C.faint }} title={positionTimestampTooltip(v)}>
          {v.updatedAt ? new Date(v.updatedAt).toLocaleDateString("en-GB",{day:"2-digit",month:"short",year:"numeric"}) : ""}
        </td>
      )}

      {/* WHO ENTERED badge + SAVE star */}
      {!mobile && (
        <td style={{...tdCtr,width:32,padding:"0 2px"}} onClick={e=>e.stopPropagation()}>
          <div style={{display:"flex",alignItems:"center",gap:2}}>
          <button onClick={()=>toggleSavedVessel(v.vessel)}
            title={savedVessels.has(v.vessel)?"Remove from saved":"Save for later"}
            style={{background:"none",border:"none",cursor:"pointer",fontSize:15,padding:"1px",
              color:savedVessels.has(v.vessel)?"#fbbf24":"rgba(120,160,200,0.15)",lineHeight:1}}>
            {savedVessels.has(v.vessel)?"⭐":"☆"}
          </button>
          {positionEditor(v.entered_by)&&<span title={`Updated by ${positionEditor(v.entered_by)}${/^[HL]$/.test(v.entered_by||"")?" (legacy initials)":""}`} style={{display:"inline-flex",alignItems:"center",justifyContent:"center",minWidth:19,height:16,borderRadius:4,fontSize:9,fontWeight:700,background:"rgba(88,166,255,.2)",color:"#9bcaff"}}>{positionEditor(v.entered_by)}</span>}

          </div>
        </td>
      )}
      <TagCellV vesselName={v.vessel} tag={v.tag} onUpdateV={onUpdateV}/>
      {/* DELETE */}
      <td style={{ ...tdCtr, width: 24, minWidth: 24, maxWidth: 24, padding: "0 2px" }} onClick={e=>e.stopPropagation()}>
        <button
          onClick={(e)=>{
            e.stopPropagation();
            setPendingDel({type:"vessel",id:v.vessel,label:v.vessel});
          }}
          style={{background:"none",border:"none",color:C.red,cursor:"pointer",fontSize:10,padding:"0 2px",opacity:0.7}}
          title="Delete"
        >
          ✕
        </button>
      </td>
    </>
  );
}}
/>
                  </div>

                </div>{/* end pos-table-wrap */}

                  {/* Right-hand vessel detail drawer — stays inside the positions layout */}
                  {selV&&(
                    <div data-pos-vessel-panel style={{
                      width:310,flex:"0 0 310px",background:C.bg2,border:"1px solid "+C.bd,borderRadius:7,
                      overflow:"hidden",position:"sticky",top:112,zIndex:40,maxHeight:"calc(100vh - 128px)",
                      display:"flex",flexDirection:"column",boxShadow:"-12px 12px 34px rgba(0,0,0,0.40)",
                      animation:"posDrawerIn .24s cubic-bezier(.16,.8,.24,1)"
                    }}>
                      <style>{`
                        @keyframes posDrawerIn{
                          from{opacity:0;transform:translateX(24px) scale(.985)}
                          to{opacity:1;transform:translateX(0) scale(1)}
                        }
                      `}</style>
                      <div style={{padding:"8px 12px",background:C.bg,borderBottom:"1px solid "+C.bd2,display:"flex",justifyContent:"space-between",alignItems:"flex-start",flexShrink:0}}>
                        <div>
                          <div style={{display:"flex",alignItems:"center",gap:12}}><div style={{fontFamily:"sans-serif",fontWeight:800,fontSize:12,color:C.blue}}>{toTCase(selV.vessel)}</div>{positionIMO(selV)&&<span style={{fontSize:12,color:"#9ac8ee",whiteSpace:"nowrap"}}>IMO {positionIMO(selV)}</span>}</div>
                          <div style={{fontSize:12,color:"#9ac8ee"}}>{selV.operator||""}</div>
                        </div>
                        <button onClick={()=>{setSel(null);setSelectedAISVessels([]);}} style={{background:"none",border:"none",color:C.dim,fontSize:14,cursor:"pointer"}}>✕</button>
                      </div>

                      <div style={{padding:"8px 12px",overflowY:"auto",flex:1}}>
                        {[["Open Port","openPort",C.amber],["Date","date",C.blue],["Comment","comment",C.dim],["Operator","operator",C.purple],["Built","built",C.dim],["DWT","dwt",C.amber],["Coating","coating",C.green],["LOA","loa",C.dim],["Beam","beam",C.dim],["CBM","cbm",C.dim]].map(([l,f,col])=>(
                          <div key={f} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"3px 0",borderBottom:"1px solid "+C.bg,gap:4}}>
                            <span style={{fontSize:12,color:C.faint,minWidth:55,flexShrink:0}}>{l}</span>
                            <PanelEC value={selV[f]} displayValue={(f==="dwt"||f==="cbm")&&selV[f]!=null&&selV[f]!==""?fmtDwtFull(selV[f]):undefined} color="#9ac8ee" placeholder="—" onSave={v2=>onUpdateV(selV.vessel,f,v2)}/>
                          </div>
                        ))}

                        {[["Fuel","spec.fuel",C.purple],["Ice Class","spec.iceClass",C.blue],["Last Cargo","spec.lastCargo",C.dim]].map(([l,f,col])=>{
                          const val=f.startsWith("spec.")?(selV.spec||{})[f.split(".")[1]]:selV[f];
                          return(
                            <div key={f} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"3px 0",borderBottom:"1px solid "+C.bg,gap:4}}>
                              <span style={{fontSize:12,color:C.faint,minWidth:55,flexShrink:0}}>{l}</span>
                              <PanelEC value={val} color="#9ac8ee" placeholder="—" onSave={v2=>onUpdateV(selV.vessel,f,v2)}/>
                            </div>
                          );
                        })}

                        <PositionSubTags vessel={selV} vessels={vessels} onSave={tags=>onUpdateV(selV.vessel,"subTags",tags)} seedState={subTagSeed}/>
                        <div style={{fontSize:12,fontWeight:700,color:C.faint,textTransform:"uppercase",letterSpacing:"0.09em",padding:"6px 0 3px",borderBottom:"1px solid "+C.bd2,marginTop:4}}>Notes</div>
                        <textarea 
                          defaultValue={selV.notes||""}
                          key={selV.vessel}
                          onBlur={e => {
                            if (e.target.value !== (selV.notes||"")) {
                              onUpdateV(selV.vessel,"notes",e.target.value);
                            }
                          }}
                          placeholder="Add vessel notes…"
                          style={{
                            width:"100%",
                            minHeight:80,
                            background:C.bg3,
                            border:"1px solid "+C.bd,
                            borderRadius:4,
                            color:"#9ac8ee",
                            fontSize:12,
                            padding:"6px 8px",
                            fontFamily:"inherit",
                            resize:"vertical",
                            outline:"none",
                            marginTop:4
                          }}
                        />

                        <PositionHistory vessel={selV}/>

                        {fixtureHistory.name===sel&&fixtureHistory.busy&&<div style={{fontSize:11,color:C.faint}}>Loading vessel fixtures…</div>}
                        {fixtureHistory.name===sel&&fixtureHistory.error&&<div style={{fontSize:11,color:C.red}}>Fixture history: {fixtureHistory.error} <button style={cargoHistoryButton} onClick={()=>setFixtureRetry(n=>n+1)}>Retry</button></div>}
                        {selFixes.length > 0 && (
                          <>
                            <div style={{fontSize:12,fontWeight:700,color:C.faint,textTransform:"uppercase",letterSpacing:"0.09em",padding:"6px 0 3px",borderBottom:"1px solid "+C.bd2}}>
                              Fixtures ({selFixes.length})
                            </div>
                            {selFixes.map((f) => {
                              const col =
                                f.status === "FIXED" ? C.green :
                                f.status === "SUBS" ? C.purple :
                                f.status === "FAILED" ? C.red : C.blue;

                              return (
                                <div
                                  key={f.id}
                                  style={{
                                    background:C.bg,
                                    border:"1px solid "+col+"33",
                                    borderRadius:4,
                                    padding:"5px 8px",
                                    marginBottom:4,
                                    marginTop:3
                                  }}
                                >
                                  <div style={{fontFamily:"sans-serif",fontWeight:700,fontSize:12,color:col}}>
                                    {f.status}{f.from ? ` · ${f.from}` : ""}{f.to ? ` - ${f.to}` : ""}
                                  </div>
                                  <div style={{fontSize:12,fontWeight:600}}>
                                    {f.load || "?"} → {f.disch || "?"}
                                  </div>
                                  {f.freight && <div style={{fontSize:12,color:C.purple}}>{f.freight}</div>}
                                </div>
                              );
                            })}
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>{/* end vessel table + drawer row */}

                {displayPosRows.length > posPage * POS_PAGE_SIZE && (
                  <div style={{textAlign:"center",padding:"12px 0"}}>
                    <button
                      onClick={() => setPosPage(p => p + 1)}
                      style={{
                        background:"none",
                        border:"1px solid " + C.blue,
                        borderRadius:4,
                        padding:"5px 18px",
                        color:C.blue,
                        cursor:"pointer",
                        fontFamily:"inherit",
                        fontSize:12,
                        fontWeight:700
                      }}
                    >
                      Show more ({displayPosRows.length - posPage * POS_PAGE_SIZE} remaining)
                    </button>
                  </div>
                )}
              </>
            )}
            </>
            )}
          </div>
        )}
        {/* ── CARGOES — isolated component, restored independently ── */}
        {false&&tab==="cargo"&&(
          <Suspense fallback={<TabFallback/>}>
            <CargoesTab
              vessels={vessels} cargoes={cargoes} cargoTotal={cargoTotal}
              onUpdateC={onUpdateC} onAddCargoes={onAddCargoes} onAddC={onAddC}
              onDelC={onDelC} onAddVessels={onAddVessels} onCargoSearch={onCargoSearch}
            />
          </Suspense>
        )}

        {/* ── QUOTES & FIXTURES — isolated component ── */}
        {tab==="cargo2"&&(
          <Suspense fallback={<TabFallback/>}>
            <CargoesMaster
              vessels={vessels} cargoes={cargoes} cargoTotal={cargoTotal} onCargoRows={onCargoRows} onCargoTotal={onCargoTotal}
              onUpdateC={onUpdateC} onAddCargoes={onAddCargoes} onAddC={onAddC}
              onDelC={onDelC} onAddVessels={onAddVessels} onCargoSearch={onCargoSearch}
            />
          </Suspense>
        )}

        {/* ── FIXING ── */}
        {tab==="clients"&&(
          <div className="clients-full-width" style={{width:"100%",maxWidth:"none",minWidth:0,margin:0,boxSizing:"border-box"}}>
            <style>{`.clients-full-width > * { width:100% !important; max-width:none !important; margin-left:0 !important; margin-right:0 !important; box-sizing:border-box; }`}</style>
            <Suspense fallback={<TabFallback/>}><ClientsTab/></Suspense>
          </div>
        )}
        {(tab==="fix"||visitedHeavyTabs.has("fix"))&&(
        <div style={{overflowX:"auto",WebkitOverflowScrolling:"touch",display: tab==="fix" ? "block" : "none"}}>
          <Suspense fallback={<TabFallback/>}><FixingTab vessels={primaryVessels}/></Suspense>
        </div>
        )}

        {/* ── TIME CHARTER ── */}
{tab==="tcv"&&(
  <div style={{overflowX:"auto",WebkitOverflowScrolling:"touch"}}>
    <Suspense fallback={<TabFallback/>}>
      <TimeCharterTab/>
    </Suspense>
  </div>
)}

        {/* ── PROJECTS ── */}
        {tab==="projects"&&(
          <div style={{overflowX:mobile?"hidden":"visible"}}>
            <Suspense fallback={<TabFallback/>}><ProjectsTab/></Suspense>
          </div>
        )}

        {/* ── MATRIX — separate, lazy-loaded VoyageMatrix component ── */}
        {tab==="matrix"&&(<>
          {(cargoHistory.busy||cargoHistory.error||cargoHistory.stale||cargoHistory.rows===null)&&<div role="status" style={{display:"flex",alignItems:"center",gap:8,padding:8,marginBottom:6,background:C.bg2,border:"1px solid "+C.bd,borderRadius:6,fontSize:11,color:cargoHistory.error?C.red:C.faint}}>
            <span>{cargoHistory.busy?"Loading full cargo history for Matrix (on demand)…":cargoHistory.error|| (cargoHistory.stale?"Cargo history may be stale after reconnect.":"Cargo history has not loaded yet.")}</span>
            {!cargoHistory.busy&&<button style={cargoHistoryButton} onClick={()=>cargoHistory.load(true)}>Refresh history</button>}
          </div>}
          {cargoHistory.rows!==null&&<Suspense fallback={<TabFallback/>}><VoyageMatrix vessels={vessels} cargoes={cargoHistory.rows}/></Suspense>}
        </>)}

        {/* ── ARB MARKET ── */}
        {tab==="arb"&&(!guestMode||userTabs.includes("arb"))&&<Suspense fallback={<TabFallback/>}><ArbMarket/></Suspense>}

        {/* ── DASHBOARD ── */}
        {tab==="dash"&&(
          <Suspense fallback={<TabFallback/>}><Dashboard vessels={vessels} cargoes={cargoes} history={history||[]} onImportFixingWindow={handleImportFixingWindow}/></Suspense>
        )}
        {tab==="notes"&&(
          <div style={{flex:1,minHeight:0,display:"flex",flexDirection:"column"}}>
            <Suspense fallback={<TabFallback/>}><NotesTab/></Suspense>
          </div>
        )}
        {tab==="cal"&&<Suspense fallback={<TabFallback/>}><CalendarTab/></Suspense>}
        {tab==="vessels"&&(
          <Suspense fallback={<TabFallback/>}><VesselUploader/></Suspense>
        )}
        {(tab==="fleet"||visitedHeavyTabs.has("fleet"))&&(
        <div style={{display: tab==="fleet" ? "block" : "none"}}>
          <Suspense fallback={<TabFallback/>}><FleetTab/></Suspense>
        </div>
        )}
        {tab==="newbuilds"&&(
          <Suspense fallback={<TabFallback/>}><NewbuildsTab/></Suspense>
        )}
        {tab==="settings"&&(
          <div style={{display:"flex",flexDirection:"column",gap:16,padding:"0 0 20px"}}>
            <Suspense fallback={<TabFallback/>}><SettingsTab/></Suspense>
          </div>
        )}
        {tab==="reports"&&<div style={{margin:"-12px -20px",height:"calc(100vh - 48px)",overflow:"hidden",display:"flex"}}><Suspense fallback={<TabFallback/>}><ReportsTab selectedVessels={copyReportSelection?.selected||filtV.filter(v=>selVessels.has(v.vessel))} allVessels={copyReportSelection?.all||vessels} selectedCargoes={reportCargoes} dashboardFixingImport={dashboardFixingImport} onDashboardFixingImportHandled={()=>setDashboardFixingImport(null)}/></Suspense></div>}
        {(tab==="map"||tab==="tce")&&<Suspense fallback={<TabFallback/>}><FreightsTCEHub active={tab==="tce"?"tce":freightHubTab} onActive={setFreightHubTab} allowed={!guestMode?["tce","freights","map","assessment"]:[...(userTabs.some(x=>x.startsWith("freight:"))?["tce","freights","map","assessment"].filter(x=>userTabs.includes("freight:"+x)):[...(userTabs.includes("tce")?["tce"]:[]),...(userTabs.includes("map")?["freights","map","assessment"]:[])])]}/></Suspense>}
      </TabErrorBoundary>
      </div>

      </div>

      {/* Vessel Popout — also feeds the AIS map so clicking a vessel shows its route */}
      {showVesselPopout && popoutVessel && (
        <VesselPopout
          vessel={popoutVessel}
          onClose={() => {
            setShowVesselPopout(false);
            setPopoutVessel(null);
          }}
          onUpdate={() => {
            // Refresh vessels list to show updated tags
            if (onRefresh) onRefresh();
          }}
        />
      )}

      {/* Context Menu for Right-Click */}
      {contextMenu && (
        <div
          style={{
            position: "fixed",
            top: contextMenu.y,
            left: contextMenu.x,
            background: C.bg2,
            border: "1px solid " + C.bd,
            borderRadius: 6,
            boxShadow: "0 4px 16px rgba(0,0,0,0.3)",
            zIndex: 10000,
            minWidth: 180
          }}
          onMouseLeave={() => setContextMenu(null)}
        >
          <div
            onClick={() => {
              setPopoutVessel(contextMenu.vessel);
              setShowVesselPopout(true);
              setSelectedAISVessels([contextMenu.vessel]);
              setContextMenu(null);
            }}
            style={{
              padding: "10px 14px",
              fontSize: 13,
              color: C.tx,
              cursor: "pointer",
              borderBottom: "1px solid " + C.bd
            }}
            onMouseEnter={(e) => e.currentTarget.style.background = C.bg3}
            onMouseLeave={(e) => e.currentTarget.style.background = "transparent"}
          >
            📋 View Details & Notes
          </div>
          <div
            onClick={() => {
              // Quick copy vessel name
              navigator.clipboard.writeText(contextMenu.vessel.vessel);
              setContextMenu(null);
            }}
            style={{
              padding: "10px 14px",
              fontSize: 13,
              color: C.tx,
              cursor: "pointer"
            }}
            onMouseEnter={(e) => e.currentTarget.style.background = C.bg3}
            onMouseLeave={(e) => e.currentTarget.style.background = "transparent"}
          >
            📝 Copy Vessel Name
          </div>
        </div>
      )}



      {/* ── Add Vessel Modal ── */}


    </div>
  );
}

export default DesktopApp;

