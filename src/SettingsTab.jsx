import {formatCargoList,formatCargoText,SMART_CARGO_TEXT,SMART_TEXT_FIELDS} from "./cargoCopyFormatting";
import React, { useState, useEffect, createContext, useContext } from "react";
import { C } from "./constants";
import mapboxgl from "mapbox-gl";
import {SEA_REGION_KEY,readMaritimeRegions,normalizeMaritimeRegions,defaultMaritimeRegions} from "./maritimeRegions";
import { supabase } from "./supabaseclient";
import UserManager from "./UserManager";
import TagManagement from "./TagManagement";
import { CARGO_EXPORT_KEY, CARGO_EXPORT_DEFAULT, CARGO_EXPORT_SECOND_KEY, CARGO_EXPORT_SECOND_DEFAULT, CARGO_EXPORT_FIELDS, readCargoExportFormat, readCargoExportSecondFormat, formatCargoExportRow, CARGO_WA_KEY, CARGO_WA_DEFAULT, readCargoWhatsAppFormat, formatCargoWhatsAppRow, POSITION_WA_KEY, POSITION_WA_DEFAULT, POSITION_WA_FIELDS, readPositionWhatsAppFormat, formatPositionWhatsAppRow } from "./cargoExportConfig";

const INTERUKC_KEY = "signal_interukc_config";
const DEFAULT_CONFIG = {
  dwtMin: 15, dwtMax: 21,
  owners: ["Stenersen","Furetank","Carl F","Maersk","Harren","Navix","Donso","Relet"],
  reletsFrom: ["Exxon","Shell","Circle K","Essar","Total","CSS SA"],
};

const SettingsCategoryContext=createContext("general");
const SETTINGS_CATEGORIES=[["general","General"],["users","Users / Login"],["positions","Positions"],["cargoes","Cargoes"],["fixing","Fixing"],["tags","Tags"]];
const SETTINGS_SCOPES={"Navigation / Menu":["general"],"Users / Login":["users"],"Tag Management":["tags","positions","cargoes"],"Cargoes / Copy Format":["cargoes"],"Cargoes / WhatsApp Format":["cargoes"],"Positions / WhatsApp Format":["positions"],"Fixing":["fixing"],"Inter UKC Pool":["positions","cargoes"],"Cargo Filter Groups":["cargoes"],"Region Filter Groups":["positions"],"Maritime Map Regions":["positions"]};

// Shared section card wrapper — matches Tag Management styling
function SectionCard({title,subtitle,children}){
  const category=useContext(SettingsCategoryContext);
  const visible=(SETTINGS_SCOPES[title]||["general"]).includes(category);
  return(
    <div style={{background:C.bg3,border:"1px solid "+C.bd2,borderRadius:8,padding:"14px 16px",width:"100%",boxSizing:"border-box",position:"relative",minWidth:0,overflowX:"auto",display:visible?"block":"none"}}>
      <div style={{borderBottom:"1px solid rgba(58,130,246,0.14)",paddingBottom:10,marginBottom:12}}>
        <div style={{fontSize:12,fontWeight:700,color:"rgba(120,160,220,0.7)",textTransform:"uppercase",letterSpacing:"0.09em",marginBottom:4}}>{title}</div>
        {subtitle&&<div style={{fontSize:12,color:"rgba(180,200,230,0.45)"}}>{subtitle}</div>}
      </div>
      {children}
    </div>
  );
}

// Pill-style chip with delete, matching Tag Management row aesthetic
function Chip({label,onDelete}){
  return(
    <div style={{display:"flex",alignItems:"center",gap:2,background:C.bg2,border:"1px solid "+C.bd2,borderRadius:6,padding:"4px 8px"}}>
      <span style={{fontSize:12,color:"rgba(160,200,255,0.85)",fontWeight:600}}>{label}</span>
      {onDelete&&<button onClick={onDelete} style={{background:"none",border:"none",color:"rgba(255,107,107,0.5)",fontSize:11,cursor:"pointer",padding:"0 2px",lineHeight:1}}>✕</button>}
    </div>
  );
}

const inp={background:"rgba(10,18,34,0.95)",border:"1px solid "+C.bd2,borderRadius:5,color:"#cde",fontFamily:"inherit",fontSize:12,padding:"5px 8px",outline:"none",width:"100%",boxSizing:"border-box"};
const sel={...inp,colorScheme:"dark"};

function InterUKCEditor(){
  const [cfg,setCfg]=useState(()=>{
    try{return JSON.parse(localStorage.getItem(INTERUKC_KEY)||"null")||DEFAULT_CONFIG;}
    catch{return DEFAULT_CONFIG;}
  });
  const [status,setStatus]=useState("Loading shared settings…");
  const saveSeq=React.useRef(0);
  useEffect(()=>{
    let alive=true;
    supabase.from("tag_settings").select("value").eq("key",INTERUKC_KEY).maybeSingle().then(({data,error})=>{
      if(!alive)return;
      if(error){setStatus("Cloud load failed — showing local settings");return;}
      if(data?.value&&typeof data.value==="object"){
        const next={...DEFAULT_CONFIG,...data.value};
        setCfg(next);localStorage.setItem(INTERUKC_KEY,JSON.stringify(next));
        window.dispatchEvent(new CustomEvent("signal-interukc-updated",{detail:next}));
      }
      setStatus(data?.value?"Shared via Supabase":"Defaults — save an edit to share");
    });
    return()=>{alive=false};
  },[]);
  async function save(next){
    const clean={...DEFAULT_CONFIG,...next};
    const seq=++saveSeq.current;
    setCfg(clean);localStorage.setItem(INTERUKC_KEY,JSON.stringify(clean));
    window.dispatchEvent(new CustomEvent("signal-interukc-updated",{detail:clean}));
    setStatus("Saving…");
    const {error}=await supabase.from("tag_settings").upsert({key:INTERUKC_KEY,value:clean,updated_at:new Date().toISOString()},{onConflict:"key"});
    if(seq===saveSeq.current)setStatus(error?"Cloud save failed — local copy retained":"Saved to Supabase ✓");
  }
  return(
    <div style={{display:"flex",flexDirection:"column",gap:12}}>
      <div style={{display:"flex",gap:12,alignItems:"flex-end",flexWrap:"wrap"}}>
        <div style={{flex:"0 0 110px"}}><div style={{fontSize:11,color:C.faint,marginBottom:4}}>DWT min (k)</div><input type="number" value={cfg.dwtMin} onChange={e=>save({...cfg,dwtMin:Number(e.target.value)})} style={inp}/></div>
        <div style={{flex:"0 0 110px"}}><div style={{fontSize:11,color:C.faint,marginBottom:4}}>DWT max (k)</div><input type="number" value={cfg.dwtMax} onChange={e=>save({...cfg,dwtMax:Number(e.target.value)})} style={inp}/></div>
        <button onClick={()=>{if(window.confirm("Reset Inter UKC pool to defaults? This will overwrite the shared operator/relet lists."))save(DEFAULT_CONFIG);}} style={{fontSize:11,fontWeight:600,padding:"5px 12px",borderRadius:5,border:"1px solid rgba(255,107,107,0.3)",background:"transparent",color:"rgba(255,107,107,0.6)",cursor:"pointer",fontFamily:"inherit"}}>Reset defaults</button>
      </div>
      {[["owners","Operators / Owners (contains match)","operator"],["reletsFrom","Relets from (contains match)","company"]].map(([field,label,ph])=>(
        <div key={field}>
          <div style={{fontSize:11,color:C.faint,marginBottom:6}}>{label}</div>
          <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:8}}>{(cfg[field]||[]).map(name=><Chip key={name} label={name} onDelete={()=>{if(window.confirm(`Remove "${name}" from this list?`))save({...cfg,[field]:cfg[field].filter(x=>x!==name)});}}/>)}</div>
          <input placeholder={`Add ${ph}…`} style={inp} onKeyDown={e=>{if(e.key==="Enter"&&e.target.value.trim()){const name=e.target.value.trim();if(!(cfg[field]||[]).some(x=>x.toLowerCase()===name.toLowerCase()))save({...cfg,[field]:[...(cfg[field]||[]),name]});e.target.value="";}}}/>
        </div>
      ))}
      <div style={{fontSize:10,color:status.startsWith("Cloud")?"#ff9999":C.faint}}>{status}</div>
    </div>
  );
}

const FIXING_SEGMENTS_KEY = "signal_fixing_segments";
const FIXING_TRADES_KEY = "signal_fixing_trades";
const DEFAULT_FIXING_SEGMENTS = ["Sub 10k","City","Inter","J19","Flexi","Handy","MR","Parcel"];
const DEFAULT_FIXING_TRADELANES = ["UKC","Med","EU Feast","AG","TA West","Ex US","Asia"];

function loadStringList(key,defaults){
  try{
    const raw=JSON.parse(localStorage.getItem(key)||"null");
    return Array.isArray(raw)&&raw.length?raw:defaults;
  }catch{return defaults;}
}
function FixingListEditor({storageKey,defaults,placeholder}){
  const [items,setItems]=useState(()=>loadStringList(storageKey,defaults));
  const [draft,setDraft]=useState("");
  function save(next){
    const clean=[...new Set(next.map(x=>String(x||"").trim()).filter(Boolean))];
    setItems(clean);
    localStorage.setItem(storageKey,JSON.stringify(clean));
    window.dispatchEvent(new Event("signal-fixing-lists-changed"));
  }
  return <div>
    <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:8}}>
      {items.map((item,i)=><div key={item+"-"+i} style={{display:"flex",alignItems:"center",gap:3,background:C.bg2,border:"1px solid "+C.bd2,borderRadius:6,padding:"3px 5px"}}>
        <input value={item} onChange={e=>{const n=[...items];n[i]=e.target.value;setItems(n);}}
          onBlur={()=>save(items)} onKeyDown={e=>e.key==="Enter"&&e.currentTarget.blur()}
          style={{background:"transparent",border:"none",outline:"none",color:"rgba(180,210,250,.85)",fontFamily:"inherit",fontSize:11,fontWeight:600,width:Math.max(48,item.length*7+10)}}/>
        <button onClick={()=>save(items.filter((_,x)=>x!==i))} style={{background:"none",border:"none",color:"rgba(255,107,107,.45)",cursor:"pointer",padding:"0 2px",fontSize:10}}>×</button>
      </div>)}
    </div>
    <div style={{display:"flex",gap:6}}>
      <input value={draft} onChange={e=>setDraft(e.target.value)} placeholder={placeholder} style={inp}
        onKeyDown={e=>{if(e.key==="Enter"&&draft.trim()){save([...items,draft.trim()]);setDraft("");}}}/>
      <button onClick={()=>{if(draft.trim()){save([...items,draft.trim()]);setDraft("");}}}
        style={{fontSize:11,fontWeight:700,padding:"5px 10px",borderRadius:5,border:"1px solid rgba(88,166,255,.4)",background:"rgba(88,166,255,.12)",color:"#9ec5ff",cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap"}}>+ Add</button>
    </div>
  </div>;
}

const STORAGE_KEY = "signal_cargo_filter_groups";

const CATEGORIES = [
  { id:"grade",     label:"Grade",      field:"cargo",     hint:"Matches the cargo grade field" },
  { id:"load",      label:"Load Port",  field:"load",      hint:"Matches the load port field" },
  { id:"disch",     label:"Disch Port", field:"disch",     hint:"Matches the discharge port field" },
  { id:"charterer", label:"Charterer",  field:"charterer", hint:"Matches the charterer field" },
  { id:"laycan",    label:"Laycan",     field:"from",      hint:"Matches the laycan from field" },
  { id:"tag",       label:"Tag",        field:"tag",       hint:"Matches the tag field" },
];

function loadGroups() {
  try { const raw=localStorage.getItem(STORAGE_KEY); return raw?JSON.parse(raw):defaultGroups(); }
  catch { return defaultGroups(); }
}
function defaultGroups() {
  return [
    {id:"naphtha",  label:"Naphtha",  category:"grade", aliases:["Naphtha","NAPHTHA"]},
    {id:"gasoline", label:"Gasoline", category:"grade", aliases:["Gasoline","GASOLINE","Petrol"]},
    {id:"cpp",      label:"CPP",      category:"grade", aliases:["CPP","DPP","Jet","Kero","Kerosene","Gasoil","ULSD","HVO"]},
    {id:"benz",     label:"Benz",     category:"grade", aliases:["Benzene","BTX","Xylene","Toluene","Styrene","MX","PX"]},
    {id:"veg",      label:"Veg/Bio",  category:"grade", aliases:["UCO","FAME","Palm","Soya","Canola","HVO/SAF","HVO","SAF"]},
    {id:"hfo",      label:"HFO/Fuel", category:"grade", aliases:["HFO","HSFO","LSFO","MGO","Fuel Oil","Bunker"]},
  ];
}
function saveGroups(groups) { localStorage.setItem(STORAGE_KEY, JSON.stringify(groups)); }

// ─── Region Filter Groups — same pattern as Cargo Filter Groups above ────────
const REGION_STORAGE_KEY = "signal_region_filter_groups";
const REGION_CATEGORIES = [
  { id:"region", label:"Region", field:"openPort", hint:"Matches the vessel's open port field" },
];
function loadRegionGroups() {
  try { const raw=localStorage.getItem(REGION_STORAGE_KEY); return raw?JSON.parse(raw):defaultRegionGroups(); }
  catch { return defaultRegionGroups(); }
}
function defaultRegionGroups() {
  // Seeded directly from constants.js's REGION_MAP — your existing port
  // lists, pre-loaded so Settings opens already populated instead of empty.
  return [
    {id:"wcuk", label:"WCUK", category:"region", aliases:["Belfast","Cork","Dublin","Milford Haven","Liverpool","Clyde","Mersey","Tranmere","Glasgow","Avonmouth","Bristol","Swansea","Barrow","Stanlow","Clydebank","Fawley","Plymouth"]},
    {id:"ecuk", label:"ECUK", category:"region", aliases:["Thames","Humber","Immingham","Teesport","Tees","Teesside","Tyne","Sunderland","Middlesbrough","Grangemouth","Forth","Leith","Dundee","Medway","Wilton","Braefoot Bay","BB","Bbay"]},
    {id:"canal", label:"Canal", category:"region", aliases:["Rotterdam","ARA","Amsterdam","Antwerp","Ghent","Flushing","Le Havre","Dunkirk","Rouen","Hamburg","Brunsbuttel","Wilhelmshaven","Bremerhaven","Bremen","Zeebrugge","Brest","Calais","Dieppe"]},
    {id:"biscay", label:"Biscay", category:"region", aliases:["Bordeaux","BDX","Nantes","La Pallice","Bayonne","Bilbao","Santander","Le Verdon","Donges","Montoir","Gijon","Ferrol","Brest"]},
    {id:"skaw", label:"Skaw", category:"region", aliases:["Gothenburg","Goteborg","Oslo","Stavanger","Mongstad","Sture","Kalundborg","Fredericia","Copenhagen","Malmo","Helsingborg","Flensburg","Kiel","Aarhus","Esbjerg","Aalborg","Sarroch"]},
    {id:"baltic", label:"Baltic", category:"region", aliases:["Gdansk","Gdynia","Klaipeda","Ventspils","Riga","Tallinn","Helsinki","Naantali","Porvoo","Kotka","Stockholm","Nynashamn","Karlshamn","Lulea","Oulu","Baltiysk","Stettin","Szczecin"]},
    {id:"med", label:"Med", category:"region", aliases:["Gibraltar","Algeciras","Ceuta","Barcelona","Tarragona","Valencia","Cartagena","Alicante","Almeria","Malaga","Huelva","Cadiz","Sines","Leixoes","Setubal","Lisbon","Marseille","FOS","Lavera","Port Jerome","Genoa","Savona","Livorno","La Spezia","Trieste","Venice","Ravenna","Porto Marghera","Naples","Napoli","Augusta","Milazzo","Messina","Sicily","Palermo","Catania","Cagliari","Porto Torres","Civitavecchia","Brindisi","Taranto","Bari","Ancona","Split","Rijeka","Piraeus","Athens","Thessaloniki","Kavala","Alexandroupolis","Constanta","Odessa","Novorossiysk","Tuapse","Batumi","Trabzon","Samsun","Izmit","Aliaga","Izmir","Canakkale","Istanbul","Marmara","Bandirma","Mudanya","Derince","Gebze","N Spain","Spain Med","Adriatic","Wmed","W Med","Span MED","E Med","E.Med","Levant","Malta","Tunis","Tunisia","La Goulette","Bizerte","Sfax","Porto Empedocle"]},
  ];
}
function saveRegionGroups(groups) { localStorage.setItem(REGION_STORAGE_KEY, JSON.stringify(groups)); }

// Single filter-group row, styled like a Tag Management row
function GroupRow({g,editing,onStartEdit,onSaveEdit,onCancelEdit,onDelete,editLabel,setEditLabel,editAliases,setEditAliases,editCategory,setEditCategory,categories,defaultCategory}){
  const isEditing=editing===g.id;
  if(isEditing){
    return(
      <div style={{display:"flex",flexDirection:"column",gap:8,padding:"8px",background:C.bg2,borderRadius:6,border:"1px solid "+C.bd2}}>
        <div style={{display:"flex",gap:8}}>
          <div style={{flex:"0 0 160px"}}>
            <div style={{fontSize:11,color:C.faint,marginBottom:3}}>Label</div>
            <input value={editLabel} onChange={e=>setEditLabel(e.target.value)} style={inp} placeholder="Button label"/>
          </div>
          {categories.length>1&&(
            <div style={{flex:"0 0 160px"}}>
              <div style={{fontSize:11,color:C.faint,marginBottom:3}}>Category</div>
              <select value={editCategory} onChange={e=>setEditCategory(e.target.value)} style={sel}>
                {categories.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
          )}
        </div>
        <div>
          <div style={{fontSize:11,color:C.faint,marginBottom:3}}>Aliases (comma-separated)</div>
          <input value={editAliases} onChange={e=>setEditAliases(e.target.value)} style={inp} placeholder="e.g. ARA, Rotterdam, Amsterdam"/>
        </div>
        <div style={{display:"flex",gap:6}}>
          <button onClick={onSaveEdit} style={{fontSize:11,fontWeight:600,padding:"4px 10px",borderRadius:5,border:"1px solid rgba(110,231,183,0.4)",background:"rgba(110,231,183,0.12)",color:"#6ee7b7",cursor:"pointer",fontFamily:"inherit"}}>✓ Save</button>
          <button onClick={onCancelEdit} style={{fontSize:11,fontWeight:600,padding:"4px 10px",borderRadius:5,border:"1px solid "+C.bd2,background:"transparent",color:C.faint,cursor:"pointer",fontFamily:"inherit"}}>Cancel</button>
        </div>
      </div>
    );
  }
  return(
    <div style={{display:"flex",alignItems:"center",gap:8,padding:"5px 8px",background:C.bg2,borderRadius:6,border:"1px solid "+C.bd2}}>
      <span style={{width:120,flexShrink:0,fontSize:12,fontWeight:600,color:"rgba(210,225,245,0.85)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{g.label}</span>
      <div style={{width:1,height:18,background:C.bd2,flexShrink:0}}/>
      <div style={{flex:1,display:"flex",flexWrap:"wrap",gap:4}}>
        {[...g.aliases].sort((a,b)=>a.localeCompare(b)).map(a=>(
          <span key={a} style={{background:"rgba(88,166,255,0.10)",border:"1px solid rgba(88,166,255,0.2)",borderRadius:4,padding:"2px 7px",fontSize:11,color:"rgba(180,210,250,0.7)"}}>{a}</span>
        ))}
        {g.aliases.length===0&&<span style={{color:C.faint,fontStyle:"italic",fontSize:11}}>no aliases</span>}
      </div>
      <div style={{width:1,height:18,background:C.bd2,flexShrink:0}}/>
      <div style={{display:"flex",gap:10,flexShrink:0}}>
        <button onClick={onStartEdit} style={{background:"none",border:"none",color:"rgba(120,160,220,0.4)",fontSize:11,cursor:"pointer",padding:"0 4px"}} title="Edit">✎</button>
        <button onClick={onDelete} style={{background:"none",border:"none",color:"rgba(255,107,107,0.4)",fontSize:11,cursor:"pointer",padding:"0 4px"}} title="Delete">✕</button>
      </div>
    </div>
  );
}


const NAV_KEY="signal_navigation_config";
const NAV_CLOUD_KEY="navigation_config";
const DEFAULT_USER_TABS=["pos","cargo2","clients"];
// Cargoes and the former Quotes & Fixtures view share the cargo2 tab ID.
const UI_ZOOM_KEY="signal_ui_zoom";
const UI_ZOOM_CLOUD_KEY="ui_zoom";
const NAV_ITEMS=[
 ["pos","Positions","#58a6ff","⌖"],["poscopy","Positions 2","#43e97b","🚢"],["cargo2","Cargoes","#faa356","▤"],["fix","Fixing","#c792ea","✓"],["tcv","Time Charter","#fb923c","◷"],
 ["clients","Clients","#a8e6a3","♙"],["matrix","Matrix","#43e97b","▦"],["projects","Projects","#4fc3f7","◇"],["tce","TCE (under Freights | TCE)","#faa356","⚡"],
 ["dash","Dashboard","#43e97b","▥"],["notes","Notes","#f472b6","✎"],["reports","Reports","#6366f1","▧"],["map","Freights | TCE","#10b981","⌁"],
 ["cal","Calendar","#4fc3f7","□"],["settings","Settings","#94a3b8","⚙"],["vessels","Fleet DB","#38bdf8","▣"],["fleet","Fleet","#2dd4bf","◈"],["newbuilds","Newbuilds","#fbbf24","△"]
];
function navDefault(){return{mode:"classic",collapsed:false,order:NAV_ITEMS.map(x=>x[0]),hidden:[],groups:[
 {id:"market",label:"Market",tabs:["pos","poscopy","cargo2","fix","tcv","matrix"]},{id:"fleetg",label:"Fleet",tabs:["fleet","newbuilds","vessels"]},
 {id:"tools",label:"Tools",tabs:["projects","tce","map"]},{id:"reporting",label:"Reporting",tabs:["dash","reports"]},
 {id:"workspace",label:"Workspace",tabs:["clients","notes","cal","settings"]}]};}
function navNorm(x){
 const d=navDefault(),valid=new Set(NAV_ITEMS.map(x=>x[0]));
 const order=(Array.isArray(x?.order)?x.order:[]).filter(id=>valid.has(id));d.order.forEach(id=>{if(!order.includes(id))order.push(id)});
 if(!Array.isArray(x?.order)||!x.order.includes("poscopy")){order.splice(order.indexOf("poscopy"),1);order.splice(order.indexOf("pos")+1,0,"poscopy");}
 const groups=(Array.isArray(x?.groups)?x.groups:d.groups).map((g,i)=>({id:String(g.id||"g"+i),label:String(g.label||"Menu"),tabs:(g.tabs||[]).filter(id=>valid.has(id))}));
 if(!groups.some(g=>g.tabs.includes("poscopy"))){const group=groups.find(g=>g.tabs.includes("pos"));if(group)group.tabs.splice(group.tabs.indexOf("pos")+1,0,"poscopy");}
 const used=new Set(groups.flatMap(g=>g.tabs));const missing=order.filter(id=>!used.has(id));if(missing.length){if(!groups.length)groups.push({id:"other",label:"Other",tabs:[]});groups.at(-1).tabs.push(...missing);}
 return{mode:["classic","grouped","sidebar"].includes(x?.mode)?x.mode:"classic",collapsed:!!x?.collapsed,order,hidden:(x?.hidden||[]).filter(id=>valid.has(id)),groups};
}
function navLoad(){try{return navNorm(JSON.parse(localStorage.getItem(NAV_KEY)||"null"));}catch{return navDefault();}}



function UserAccessEditor(){
 const allowed=NAV_ITEMS.filter(([id])=>id!=="settings");
 const [users,setUsers]=useState([]),[selected,setSelected]=useState(""),[tabs,setTabs]=useState([]),[status,setStatus]=useState("");
 async function loadUsers(){
   const {data}=await supabase.from("app_users").select("id,name,initials,role,active").eq("active",true).order("name");
   const rows=(data||[]).filter(u=>u.role!=="admin"); setUsers(rows); setSelected(current=>rows.some(u=>u.id===current)?current:(rows[0]?.id||""));
 }
 useEffect(()=>{loadUsers();window.addEventListener("broker-users-updated",loadUsers);return()=>window.removeEventListener("broker-users-updated",loadUsers);},[]);
 useEffect(()=>{if(!selected)return;(async()=>{
   const {data}=await supabase.from("tag_settings").select("value").eq("key","user_tabs_"+selected).maybeSingle();
   const raw=data?.value, next=Array.isArray(raw)?raw:Array.isArray(raw?.tabs)?raw.tabs:null;
   setTabs((next||DEFAULT_USER_TABS).filter(id=>id!=="settings"));
 })();},[selected]);
 async function save(next){
   next=[...new Set(next)].filter(id=>id!=="settings"); setTabs(next); setStatus("Saving…");
   const {error}=await supabase.from("tag_settings").upsert({key:"user_tabs_"+selected,value:next,updated_at:new Date().toISOString()},{onConflict:"key"});
   setStatus(error?"Cloud save failed":"Saved");
   if(!error)window.dispatchEvent(new CustomEvent("user-access-updated",{detail:{userId:selected,tabs:next}}));
   setTimeout(()=>setStatus(""),1600);
 }
 const u=users.find(x=>x.id===selected);
 return <div>
   <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:10}}>
     <div style={{fontSize:11,fontWeight:700,color:C.faint,textTransform:"uppercase",letterSpacing:".06em"}}>User tab access</div>
     <select value={selected} onChange={e=>setSelected(e.target.value)} style={{...inp,width:"auto",minWidth:180,marginLeft:"auto"}}>
       {users.map(x=><option key={x.id} value={x.id}>{x.name} ({x.initials})</option>)}
     </select>
   </div>
   {u?<>
     <div style={{fontSize:10,color:C.faint,marginBottom:8}}>Choose exactly which tabs {u.name} can open. Settings is reserved for Admin.</div>
     <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(145px,1fr))",gap:7}}>
       {allowed.map(([id,label,,icon])=><label key={id} style={{display:"flex",alignItems:"center",gap:8,padding:"7px 9px",border:"1px solid "+(tabs.includes(id)?"#58a6ff55":C.bd2),borderRadius:6,background:tabs.includes(id)?"rgba(88,166,255,.08)":C.bg2,color:C.tx,fontSize:11,cursor:"pointer"}}>
         <input type="checkbox" checked={tabs.includes(id)} onChange={e=>save(e.target.checked?[...tabs,id]:tabs.filter(x=>x!==id))}/>
         <span>{icon}</span><span>{label}</span>
       </label>)}
     </div>
     <div style={{display:"flex",alignItems:"center",gap:10,marginTop:10}}><span style={{fontSize:10,color:C.faint}}>{status}</span></div>
   </>:<div style={{fontSize:10,color:C.faint}}>Add an active User to configure tab access.</div>}
 </div>
}

function AppScaleControl(){
  const [zoom,setZoom]=useState(()=>{
    try{return Number(localStorage.getItem(UI_ZOOM_KEY)||100)||100;}catch{return 100;}
  });
  const [status,setStatus]=useState("");

  async function choose(z){
    setZoom(z);
    document.body.style.zoom=z+"%";
    try{localStorage.setItem(UI_ZOOM_KEY,String(z));}catch{}
    try{window.dispatchEvent(new CustomEvent("ui-zoom-updated",{detail:z}));}catch{}
    setStatus("Saving…");
    const {error}=await supabase.from("tag_settings").upsert(
      {key:UI_ZOOM_CLOUD_KEY,value:z,updated_at:new Date().toISOString()},
      {onConflict:"key"}
    );
    setStatus(error?"Cloud save failed":"Saved");
    setTimeout(()=>setStatus(""),1600);
  }

  useEffect(()=>{
    (async()=>{
      try{
        const {data}=await supabase.from("tag_settings").select("value").eq("key",UI_ZOOM_CLOUD_KEY).maybeSingle();
        if(data?.value!=null){
          const z=Number(data.value);
          if([80,90,100,110,120].includes(z)){
            setZoom(z);document.body.style.zoom=z+"%";
            try{localStorage.setItem(UI_ZOOM_KEY,String(z));}catch{}
          }
        }
      }catch{}
    })();
  },[]);

  return <div style={{marginTop:14,paddingTop:12,borderTop:"1px solid "+C.bd2}}>
    <div style={{fontSize:11,fontWeight:700,color:C.faint,textTransform:"uppercase",letterSpacing:".06em",marginBottom:7}}>Standard app size</div>
    <div style={{display:"flex",gap:6,alignItems:"center",flexWrap:"wrap"}}>
      {[80,90,100,110,120].map(z=><button key={z} onClick={()=>choose(z)}
        style={{fontSize:11,fontWeight:700,padding:"5px 11px",borderRadius:5,cursor:"pointer",fontFamily:"inherit",
          border:"1px solid "+(zoom===z?"rgba(88,166,255,.65)":C.bd2),
          background:zoom===z?"rgba(88,166,255,.15)":C.bg2,
          color:zoom===z?"#9ec5ff":C.faint}}>
        {z}%
      </button>)}
      <span style={{fontSize:10,color:C.faint,marginLeft:4}}>{status}</span>
    </div>
    <div style={{fontSize:10,color:C.faint,marginTop:6}}>Saved as the default size and applied automatically on startup.</div>
  </div>;
}

function NavigationEditor(){
 const [cfg,setCfg]=useState(navLoad),[status,setStatus]=useState("");
 const meta=Object.fromEntries(NAV_ITEMS.map(([id,label,col,icon])=>[id,{label,icon}]));
 const [drag,setDrag]=useState(null);
 function dropTab(targetId,targetGroupId=null){
   if(!drag||drag.type!=="tab"||drag.id===targetId){setDrag(null);return;}
   if(cfg.mode==="grouped"){
     const gs=cfg.groups.map(g=>({...g,tabs:g.tabs.filter(x=>x!==drag.id)}));
     const tg=gs.find(g=>g.id===targetGroupId)||gs.find(g=>g.tabs.includes(targetId));
     if(!tg){setDrag(null);return;}
     const at=tg.tabs.indexOf(targetId);tg.tabs.splice(at<0?tg.tabs.length:at,0,drag.id);
     save({...cfg,groups:gs});
   }else{
     const a=cfg.order.filter(x=>x!==drag.id);const at=a.indexOf(targetId);a.splice(at<0?a.length:at,0,drag.id);save({...cfg,order:a});
   }
   setDrag(null);
 }
 function dropGroup(targetId){
   if(!drag||drag.type!=="group"||drag.id===targetId){setDrag(null);return;}
   const a=cfg.groups.filter(g=>g.id!==drag.id);const moving=cfg.groups.find(g=>g.id===drag.id);if(!moving){setDrag(null);return;}
   const at=a.findIndex(g=>g.id===targetId);a.splice(at<0?a.length:at,0,moving);save({...cfg,groups:a});setDrag(null);
 }
 useEffect(()=>{(async()=>{try{const {data}=await supabase.from("tag_settings").select("value").eq("key",NAV_CLOUD_KEY).maybeSingle();if(data?.value){const n=navNorm(data.value);setCfg(n);try{localStorage.setItem(NAV_KEY,JSON.stringify(n));}catch{}}}catch{}})()},[]);
 function save(n){n=navNorm(n);setCfg(n);try{localStorage.setItem(NAV_KEY,JSON.stringify(n));}catch{};window.dispatchEvent(new CustomEvent("navigation-config-updated",{detail:n}));setStatus("Saving…");supabase.from("tag_settings").upsert({key:NAV_CLOUD_KEY,value:n,updated_at:new Date().toISOString()},{onConflict:"key"}).then(({error})=>setStatus(error?"Cloud save failed":"Saved"))}
 function mv(a,id,dir){a=[...a];const i=a.indexOf(id),j=i+dir;if(i<0||j<0||j>=a.length)return a;[a[i],a[j]]=[a[j],a[i]];return a}
 function moveTab(id,dir){if(cfg.mode==="grouped"){const gs=cfg.groups.map(g=>({...g,tabs:[...g.tabs]})),g=gs.find(x=>x.tabs.includes(id));if(g){g.tabs=mv(g.tabs,id,dir);save({...cfg,groups:gs})}}else save({...cfg,order:mv(cfg.order,id,dir)})}
 function moveGroup(id,dir){const gs=[...cfg.groups],i=gs.findIndex(g=>g.id===id),j=i+dir;if(i>=0&&j>=0&&j<gs.length){[gs[i],gs[j]]=[gs[j],gs[i]];save({...cfg,groups:gs})}}
 function assign(id,gid){const gs=cfg.groups.map(g=>({...g,tabs:g.tabs.filter(x=>x!==id)}));gs.find(g=>g.id===gid)?.tabs.push(id);save({...cfg,groups:gs})}
 const btn={width:24,height:24,borderRadius:4,border:"1px solid "+C.bd2,background:"transparent",color:"#8fbaff",cursor:"pointer"};
 return <div style={{display:"flex",flexDirection:"column",gap:12}}>
  <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:8}}>
   {[["classic","Classic","Single top row"],["grouped","Grouped","Headings + submenu"],["sidebar","Sidebar","Vertical icon menu"]].map(([id,l,sub])=><button key={id} onClick={()=>save({...cfg,mode:id})} style={{padding:"10px",textAlign:"left",borderRadius:7,border:"1px solid "+(cfg.mode===id?"#58a6ff":C.bd2),background:cfg.mode===id?"rgba(88,166,255,.12)":C.bg2,color:C.tx,cursor:"pointer"}}><b>{l}</b><div style={{fontSize:10,color:C.faint,marginTop:3}}>{sub}</div></button>)}
  </div>
  {cfg.mode==="grouped"?<div style={{display:"flex",flexDirection:"column",gap:8}}>
   {cfg.groups.map((g,gi)=><div key={g.id} onDragOver={e=>e.preventDefault()} onDrop={()=>dropGroup(g.id)} style={{background:C.bg2,border:"1px solid "+(drag?.type==="group"&&drag.id===g.id?"#58a6ff":C.bd2),borderRadius:7,padding:8}}>
    <div style={{display:"flex",gap:6,alignItems:"center",marginBottom:5}}>
     <span draggable onDragStart={()=>setDrag({type:"group",id:g.id})} onDragEnd={()=>setDrag(null)} title="Drag menu heading" style={{fontSize:17,color:"rgba(140,180,230,.55)",cursor:"grab",userSelect:"none",letterSpacing:"-2px",width:24,textAlign:"center"}}>☰</span>
     <button style={btn} onClick={()=>moveGroup(g.id,-1)}>↑</button><button style={btn} onClick={()=>moveGroup(g.id,1)}>↓</button>
     <input value={g.label} onChange={e=>save({...cfg,groups:cfg.groups.map(x=>x.id===g.id?{...x,label:e.target.value}:x)})} style={{...inp,flex:1,fontWeight:700}}/>
     {cfg.groups.length>1&&<button style={{...btn,color:"#ff8080"}} onClick={()=>{if(confirm("Delete this menu heading?")){const rest=cfg.groups.filter(x=>x.id!==g.id).map(x=>({...x,tabs:[...x.tabs]}));rest[0].tabs.push(...g.tabs);save({...cfg,groups:rest})}}}>✕</button>}
    </div>
    {g.tabs.map((id,i)=><div key={id} onDragOver={e=>e.preventDefault()} onDrop={()=>dropTab(id,g.id)} style={{display:"flex",alignItems:"center",gap:7,padding:"4px 2px",borderTop:i?"1px solid rgba(58,130,246,.08)":"none",background:drag?.type==="tab"&&drag.id===id?"rgba(88,166,255,.08)":"transparent"}}>
     <span draggable onDragStart={()=>setDrag({type:"tab",id})} onDragEnd={()=>setDrag(null)} title="Drag to reorder" style={{fontSize:16,color:"rgba(140,180,230,.48)",cursor:"grab",userSelect:"none",letterSpacing:"-2px",width:22,textAlign:"center"}}>☰</span>
     <span style={{width:18,textAlign:"center"}}>{meta[id]?.icon}</span><span style={{fontSize:11,color:C.tx,flex:1}}>{meta[id]?.label}</span>
     <select value={g.id} onChange={e=>assign(id,e.target.value)} style={{...sel,width:120,padding:"3px"}}>{cfg.groups.map(x=><option key={x.id} value={x.id}>{x.label}</option>)}</select>
     <label style={{fontSize:10,color:C.faint}}><input type="checkbox" checked={!cfg.hidden.includes(id)} onChange={e=>save({...cfg,hidden:e.target.checked?cfg.hidden.filter(x=>x!==id):[...cfg.hidden,id]})}/> Show</label>
     <button style={btn} onClick={()=>moveTab(id,-1)}>↑</button><button style={btn} onClick={()=>moveTab(id,1)}>↓</button>
    </div>)}
   </div>)}
   <button onClick={()=>save({...cfg,groups:[...cfg.groups,{id:"g"+Date.now(),label:"New Menu",tabs:[]}]})} style={{alignSelf:"flex-start",padding:"5px 10px",borderRadius:5,border:"1px solid #58a6ff66",background:"#58a6ff18",color:"#9ec5ff",cursor:"pointer"}}>+ Add menu heading</button>
  </div>:<div style={{background:C.bg2,border:"1px solid "+C.bd2,borderRadius:7,padding:"4px 8px"}}>
   {cfg.order.map((id,i)=><div key={id} onDragOver={e=>e.preventDefault()} onDrop={()=>dropTab(id)} style={{display:"flex",alignItems:"center",gap:8,padding:"5px 2px",borderTop:i?"1px solid rgba(58,130,246,.08)":"none",background:drag?.type==="tab"&&drag.id===id?"rgba(88,166,255,.08)":"transparent"}}>
    <span draggable onDragStart={()=>setDrag({type:"tab",id})} onDragEnd={()=>setDrag(null)} title="Drag to reorder" style={{fontSize:16,color:"rgba(140,180,230,.48)",cursor:"grab",userSelect:"none",letterSpacing:"-2px",width:22,textAlign:"center"}}>☰</span>
    <span style={{width:20,textAlign:"center"}}>{meta[id]?.icon}</span><span style={{fontSize:11,color:C.tx,flex:1}}>{meta[id]?.label}</span>
    <label style={{fontSize:10,color:C.faint}}><input type="checkbox" checked={!cfg.hidden.includes(id)} onChange={e=>save({...cfg,hidden:e.target.checked?cfg.hidden.filter(x=>x!==id):[...cfg.hidden,id]})}/> Show</label>
    <button style={btn} onClick={()=>moveTab(id,-1)}>↑</button><button style={btn} onClick={()=>moveTab(id,1)}>↓</button>
   </div>)}
  </div>}
  <div style={{display:"flex",gap:10,alignItems:"center"}}><button onClick={()=>confirm("Reset navigation?")&&save(navDefault())} style={{fontSize:11,padding:"4px 10px",borderRadius:5,border:"1px solid #ff6b6b55",background:"transparent",color:"#ff8b8b",cursor:"pointer"}}>Reset defaults</button><span style={{fontSize:10,color:C.faint}}>{status}</span></div>
 </div>
}

function WhatsAppExportEditor(){
  const [format,setFormat]=useState(readCargoWhatsAppFormat);
  const [saved,setSaved]=useState(false);
  function save(){localStorage.setItem(CARGO_WA_KEY,format);setSaved(true);setTimeout(()=>setSaved(false),1800);}
  return <div style={{display:"flex",flexDirection:"column",gap:8}}>
    <div style={{fontSize:11,color:C.faint}}>WhatsApp formatting: *bold* · _italic_ · ~strikethrough~ · `code` · - bullet · 1. numbered · &gt; quote. Use {'{charterer|CNR}'} to replace a missing charterer with CNR; likewise {'{freight|RNR}'}. Blank fields without a fallback are omitted.</div>
    <textarea value={format} onChange={e=>setFormat(e.target.value)} rows={5} style={{...inp,resize:"vertical",fontFamily:"monospace"}}/>
    <div style={{display:"flex",flexWrap:"wrap",gap:5}}>{CARGO_EXPORT_FIELDS.map(f=><button key={f} onClick={()=>setFormat(x=>x+"{"+f+"}")} style={{...inp,width:"auto",cursor:"pointer",padding:"3px 6px"}}>{'{'+f+'}'}</button>)}</div>
    <div style={{display:"flex",gap:8}}><button onClick={save} style={{...inp,width:"auto",cursor:"pointer",color:"#43e97b"}}>Save WhatsApp format</button><button onClick={()=>{setFormat(CARGO_WA_DEFAULT);localStorage.setItem(CARGO_WA_KEY,CARGO_WA_DEFAULT);}} style={{...inp,width:"auto",cursor:"pointer"}}>Reset</button>{saved&&<span style={{color:"#43e97b",fontSize:11}}>Saved</span>}</div>
    <div style={{fontSize:11,color:C.faint}}>Preview (sample):</div><pre style={{whiteSpace:"pre-wrap",fontSize:11,margin:0,color:C.tx}}>{format.replace(/\{([a-z_]+)(?:\|([^}]*))?\}/gi,(token,key,fallback)=>{const sample={charterer:"Seariver",vessel:"Golden Olive",qty:"15kt",cargo:"Gasoil",load:"Antwerp",disch:"Brest",from:"14 Oct",to:"14 Oct",freight:"USD 337,5K LS",comment:""};return sample[key.toLowerCase()]||fallback||"";})}</pre>
  </div>;
}

function PositionsWhatsAppEditor(){
  const [format,setFormat]=useState(readPositionWhatsAppFormat);
  const [saved,setSaved]=useState(false);
  const sample={vessel:"STOC BALTIC",operator:"Stoc",openPort:"ARA",date:"17 Oct",dwt:"6800",built:"2009",coating:"Epoxy",comment:"",tag:""};
  return <div style={{display:"flex",flexDirection:"column",gap:8}}>
    <div style={{fontSize:11,color:C.faint}}>WhatsApp: *bold* · _italic_ · ~strikethrough~ · `code` · - bullet · &gt; quote. Use {'{openPort|TBN}'} for a missing open port. Empty fields without a fallback become blank.</div>
    <textarea value={format} onChange={e=>setFormat(e.target.value)} rows={5} style={{...inp,resize:"vertical",fontFamily:"monospace"}}/>
    <div style={{display:"flex",flexWrap:"wrap",gap:5}}>{POSITION_WA_FIELDS.map(f=><button key={f} onClick={()=>setFormat(x=>x+"{"+f+"}")} style={{...inp,width:"auto",cursor:"pointer",padding:"3px 6px"}}>{'{'+f+'}'}</button>)}</div>
    <div style={{display:"flex",gap:8}}><button onClick={()=>{localStorage.setItem(POSITION_WA_KEY,format);setSaved(true);setTimeout(()=>setSaved(false),1800);}} style={{...inp,width:"auto",cursor:"pointer",color:"#43e97b"}}>Save Positions WA format</button><button onClick={()=>{setFormat(POSITION_WA_DEFAULT);localStorage.setItem(POSITION_WA_KEY,POSITION_WA_DEFAULT);}} style={{...inp,width:"auto",cursor:"pointer"}}>Reset</button>{saved&&<span style={{color:"#43e97b",fontSize:11}}>Saved</span>}</div>
    <div style={{fontSize:11,color:C.faint}}>Preview (sample):</div><pre style={{whiteSpace:"pre-wrap",fontSize:11,margin:0,color:C.tx}}>{formatPositionWhatsAppRow(sample,format)}</pre>
  </div>;
}

function CargoExportEditor(){
 const [secondFormat,setSecondFormat]=useState(readCargoExportSecondFormat);
 const [secondStatus,setSecondStatus]=useState("");
 const [format,setFormat]=useState(readCargoExportFormat);
 const [status,setStatus]=useState("");
 const addField=(field)=>setFormat(v=>v+"{"+field+"}");
 const [loadingTemplates,setLoadingTemplates]=useState(true);
 useEffect(()=>{
   let active=true;
   (async()=>{
     try {
       const {data,error}=await supabase.from("dashboard").select("key,value").in("key",["cargo-copy-list-template","cargo-copy-text-template"]);
       if(error)throw error;
       if(!active)return;
       const templates=Object.fromEntries((data||[]).map(x=>[x.key,x.value]));
       const list=templates["cargo-copy-list-template"];
       const text=templates["cargo-copy-text-template"];
       if(typeof list==="string") {setFormat(list);localStorage.setItem(CARGO_EXPORT_KEY,list);}
       if(typeof text==="string") {setSecondFormat(text);localStorage.setItem(CARGO_EXPORT_SECOND_KEY,text);}
       window.dispatchEvent(new Event("steem:cargo-export-templates-updated"));
     }catch(e){if(active)setStatus("Could not load Supabase formats; local copies shown");console.error("Cargo export format load failed",e);}
     finally{if(active)setLoadingTemplates(false);}
   })();
   return()=>{active=false};
 },[]);
 const saveTemplate=async(key,storageKey,value,setMessage)=>{
   setMessage("Saving to Supabase…");
   try{
     const {error}=await supabase.from("dashboard").upsert({key,value},{onConflict:"key"});
     if(error)throw error;
     localStorage.setItem(storageKey,value);
     window.dispatchEvent(new Event("steem:cargo-export-templates-updated"));
     setMessage("Saved to Supabase ✓");
   }catch(e){setMessage("Supabase save failed — not saved");console.error("Cargo export format save failed",e);}
 };
 const save=()=>saveTemplate("cargo-copy-list-template",CARGO_EXPORT_KEY,format,setStatus);
 return <div style={{display:"flex",flexDirection:"column",gap:9}}>
  <div style={{fontSize:11,color:C.faint}}>Copy List and Copy Text are stored separately in Supabase. Use {"{field|fallback}"} (e.g. {"{charterer|CNR}"}, {"{vessel|TBN}"}, {"{freight|RNR}"}) to show fallback text when a cell is empty. Click a field to insert its placeholder. Empty pipe-separated groups are omitted from Copy List.</div>
  {loadingTemplates&&<div style={{fontSize:10,color:C.faint}}>Loading saved templates from Supabase…</div>}
  <div style={{fontSize:11,fontWeight:700,color:C.blue}}>Copy List</div>
  <div style={{display:"flex",flexWrap:"wrap",gap:5}}>{CARGO_EXPORT_FIELDS.map(f=><button key={f} onClick={()=>addField(f)} style={{...inp,width:"auto",cursor:"pointer",color:"#9ec5ff",fontSize:10,padding:"4px 7px"}}>+ {f}</button>)}</div>
  <textarea rows={3} value={format} onChange={e=>{setFormat(e.target.value);setStatus("");}} style={{...inp,resize:"vertical",lineHeight:1.6}}/>
  <div style={{fontSize:10,color:C.faint}}>Preview</div>
  <div style={{...inp,whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{formatCargoList({charterer:"Seariver",vessel:"Golden Olive",qty:"15kt",cargo:"Gasoil",load:"Antwerp",disch:"Brest",from:"14 Oct",to:"14 Oct",freight:"USD 337,5K LS",comment:""},format)}</div>
  <div style={{display:"flex",alignItems:"center",gap:8}}><button onClick={save} style={{...inp,width:"auto",cursor:"pointer",color:"#6ee7b7"}}>Save format</button><button onClick={()=>{setFormat(CARGO_EXPORT_DEFAULT);setStatus("Click Save format to apply default");}} style={{...inp,width:"auto",cursor:"pointer"}}>Reset default</button><span style={{fontSize:10,color:C.faint}}>{status}</span></div>
  <div style={{fontSize:11,color:C.blue,fontWeight:700,marginTop:8}}>Copy Text — independent format</div>
  <div style={{fontSize:10,color:C.faint}}>Customize the Copy Text button separately; actual newlines in the template are preserved. Reset format 2 for automatic quoted/fixed wording and optional route, rate and laycan fields.</div>
  <div style={{display:"flex",flexWrap:"wrap",gap:5}}>{[...CARGO_EXPORT_FIELDS,...SMART_TEXT_FIELDS].map(f=><button key={f} onClick={()=>setSecondFormat(v=>v+"{"+f+"}")} style={{...inp,width:"auto",cursor:"pointer",color:"#9ec5ff",fontSize:10,padding:"4px 7px"}}>+ {f}</button>)}</div>
  <textarea rows={3} value={secondFormat} onChange={e=>{setSecondFormat(e.target.value);setSecondStatus("");}} style={{...inp,resize:"vertical",lineHeight:1.6}}/>
  <div style={{fontSize:10,color:C.faint}}>Preview — format 2</div>
  <div style={{...inp,whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{formatCargoText({status:"FIXED",charterer:"Seariver",vessel:"Golden Olive",qty:"15kt",cargo:"ULSD",load:"Port Jerome",disch:"ARA",from:"08 Oct",to:"09 Oct",freight:"USD 337,5K LS"},secondFormat)}</div>
  <div style={{display:"flex",alignItems:"center",gap:8}}><button onClick={()=>saveTemplate("cargo-copy-text-template",CARGO_EXPORT_SECOND_KEY,secondFormat,setSecondStatus)} style={{...inp,width:"auto",cursor:"pointer",color:"#6ee7b7"}}>Save Copy Text</button><button onClick={()=>{setSecondFormat(SMART_CARGO_TEXT);setSecondStatus("Click Save Copy Text to apply default");}} style={{...inp,width:"auto",cursor:"pointer"}}>Reset format 2</button><span style={{fontSize:10,color:C.faint}}>{secondStatus}</span></div>
  <div style={{fontSize:10,color:C.faint}}>Copy CSV retains its standard comma-separated format.</div>
 </div>;
}


function MaritimeRegionEditor(){
 const [regions,setRegions]=useState(readMaritimeRegions);
 const [active,setActive]=useState(regions[0]?.id||"");
 const [status,setStatus]=useState("Loading shared regions…");
 const [drawing,setDrawing]=useState(false);
 const mapEl=React.useRef(null),mapRef=React.useRef(null),drawRef=React.useRef(false),activeRef=React.useRef(active);
 drawRef.current=drawing;activeRef.current=active;
 useEffect(()=>{
  let alive=true;
  supabase.from("tag_settings").select("value").eq("key",SEA_REGION_KEY).maybeSingle().then(({data,error})=>{
   if(!alive)return;
   if(error){setStatus("Cloud load failed; local regions shown");return;}
   if(Array.isArray(data?.value)){
    const next=normalizeMaritimeRegions(data.value);setRegions(next);
    localStorage.setItem(SEA_REGION_KEY,JSON.stringify(next));
    setStatus("Shared regions loaded");
   }else setStatus("Default regions; save to share");
  });
  return()=>{alive=false};
 },[]);
 const region=regions.find(r=>r.id===active)||regions[0];
 function change(id,patch){setRegions(rs=>rs.map(r=>r.id===id?{...r,...patch}:r));}
 async function save(){
  const clean=normalizeMaritimeRegions(regions);
  if(clean.length!==regions.length){setStatus("Invalid polygon: at least 3 valid coordinate pairs required");return;}
  setStatus("Saving…");
  const {error}=await supabase.from("tag_settings").upsert({key:SEA_REGION_KEY,value:clean,updated_at:new Date().toISOString()},{onConflict:"key"});
  if(error){setStatus("Cloud save failed: "+error.message);return;}
  localStorage.setItem(SEA_REGION_KEY,JSON.stringify(clean));
  window.dispatchEvent(new CustomEvent("signal-maritime-regions-updated",{detail:clean}));
  setStatus("Saved to Supabase ✓ — Positions map updated");
 }
 useEffect(()=>{
  if(!mapEl.current||mapRef.current)return;
  mapboxgl.accessToken="pk.eyJ1IjoiaGhlbnJpa3NlbiIsImEiOiJjbXBhcWMyczMwMDVnMnNzaHd6emI4ampuIn0.u98OZhtN61S6IK23gV6ZYg";
  const map=new mapboxgl.Map({container:mapEl.current,style:"mapbox://styles/mapbox/dark-v11",center:[10,51],zoom:2.5});
  mapRef.current=map;map.addControl(new mapboxgl.NavigationControl({showCompass:false}),"top-right");
  map.on("load",()=>{
   map.addSource("edit-maritime",{type:"geojson",data:{type:"FeatureCollection",features:[]}});
   map.addLayer({id:"edit-maritime-fill",type:"fill",source:"edit-maritime",paint:{"fill-color":["get","color"],"fill-opacity":0.25}});
   map.addLayer({id:"edit-maritime-lines",type:"line",source:"edit-maritime",paint:{"line-color":["get","color"],"line-width":2}});
  });
  map.on("click",e=>{
   if(!drawRef.current)return;
   const lng=Math.round(e.lngLat.lng*10000)/10000,lat=Math.round(e.lngLat.lat*10000)/10000;
   setRegions(rs=>rs.map(r=>{
    if(r.id!==activeRef.current)return r;
    const pts=r.coords.slice();if(pts.length>1&&pts[0][0]===pts.at(-1)[0]&&pts[0][1]===pts.at(-1)[1])pts.pop();
    pts.push([lng,lat]);return {...r,coords:pts.length>=3?[...pts,pts[0]]:pts,center:[lng,lat]};
   }));
  });
  return()=>{map.remove();mapRef.current=null};
 },[]);
 useEffect(()=>{
  const map=mapRef.current;if(!map?.getSource("edit-maritime"))return;
  map.getSource("edit-maritime").setData({type:"FeatureCollection",features:regions.filter(r=>r.coords.length>=4).map(r=>({type:"Feature",properties:{color:r.color||"#58a6ff"},geometry:{type:"Polygon",coordinates:[r.coords]}}))});
 },[regions]);
 return <div style={{display:"flex",flexDirection:"column",gap:10}}>
  <div style={{fontSize:11,color:C.faint}}>Draw maritime boundaries by clicking map coordinates, or edit longitude/latitude pairs. These are editable broker zones, not official maritime limits. Filtering still uses Open Port aliases, not AIS.</div>
  <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>{regions.map(r=><button key={r.id} onClick={()=>setActive(r.id)} style={{...inp,width:"auto",cursor:"pointer",borderColor:active===r.id?"#58a6ff":C.bd2}}>{r.label}</button>)}</div>
  <div ref={mapEl} style={{height:360,width:"100%",borderRadius:7,border:"1px solid "+C.bd2}}/>
  {region&&<>
   <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
    <label style={{fontSize:11,color:C.faint}}>Name <input value={region.label} onChange={e=>change(region.id,{label:e.target.value})} style={{...inp,width:130}}/></label>
    <label style={{fontSize:11,color:C.faint}}>Colour <input type="color" value={region.color||"#58a6ff"} onChange={e=>change(region.id,{color:e.target.value})}/></label>
    <button onClick={()=>setDrawing(x=>!x)} style={{...inp,width:"auto",cursor:"pointer",color:drawing?"#ffcf76":"#9ec5ff"}}>{drawing?"Stop drawing":"Draw on map"}</button>
    <button onClick={()=>change(region.id,{coords:region.coords.slice(0,-2).length>=3?[...region.coords.slice(0,-2),region.coords[0]]:region.coords.slice(0,-2)})} style={{...inp,width:"auto",cursor:"pointer"}}>Undo point</button>
    <button onClick={()=>change(region.id,{coords:[]})} style={{...inp,width:"auto",cursor:"pointer"}}>Clear polygon</button>
   </div>
   <label style={{fontSize:11,color:C.faint}}>Polygon coordinates — one longitude, latitude pair per line (first point closes automatically)
    <textarea rows={5} style={{...inp,fontFamily:"monospace",resize:"vertical"}} value={region.coords.map(p=>p.join(", ")).join("\n")} onChange={e=>{const coords=e.target.value.split("\n").map(line=>line.split(",").map(Number)).filter(p=>p.length===2&&p.every(Number.isFinite));change(region.id,{coords});}}/>
   </label>
   <label style={{fontSize:11,color:C.faint}}>Open Port aliases (comma-separated)
    <textarea rows={3} style={{...inp,resize:"vertical"}} value={(region.aliases||[]).join(", ")} onChange={e=>change(region.id,{aliases:e.target.value.split(",").map(x=>x.trim()).filter(Boolean)})}/>
   </label>
  </>}
  <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
   <button onClick={()=>{const id="REGION_"+Date.now();setRegions(rs=>[...rs,{id,label:"New Region",coords:[],center:[10,50],aliases:[],color:"#58a6ff"}]);setActive(id);setDrawing(true);}} style={{...inp,width:"auto",cursor:"pointer"}}>+ New region</button>
   <button onClick={()=>{if(region&&window.confirm("Delete "+region.label+"?")){setRegions(rs=>rs.filter(r=>r.id!==region.id));setActive(regions.find(r=>r.id!==region.id)?.id||"");}}} style={{...inp,width:"auto",cursor:"pointer",color:"#ff9ba6"}}>Delete region</button>
   <button onClick={save} style={{...inp,width:"auto",cursor:"pointer",color:"#6ee7b7"}}>Save regions to Supabase</button>
   <button onClick={()=>{if(window.confirm("Restore default maritime polygons? Save afterwards to share.")){setRegions(defaultMaritimeRegions());setActive("NWE");}}} style={{...inp,width:"auto",cursor:"pointer"}}>Reset defaults</button>
   <span style={{fontSize:10,color:C.faint}}>{status}</span>
  </div>
 </div>;
}

export default function SettingsTab() {
  const [settingsCategory,setSettingsCategory]=useState("general");
  const [groups, setGroups] = useState(loadGroups);
  useEffect(()=>{ saveGroups(groups); },[groups]);
  const [editing, setEditing] = useState(null);
  const [editLabel, setEditLabel] = useState("");
  const [editAliases, setEditAliases] = useState("");
  const [editCategory, setEditCategory] = useState("grade");
  const [newLabel, setNewLabel] = useState("");
  const [newAliases, setNewAliases] = useState("");
  const [newCategory, setNewCategory] = useState("grade");

  function startEdit(g){setEditing(g.id);setEditLabel(g.label);setEditAliases(g.aliases.join(", "));setEditCategory(g.category||"grade");}
  function saveEdit(){
    setGroups(prev=>prev.map(g=>g.id===editing?{...g,label:editLabel.trim(),category:editCategory,aliases:editAliases.split(",").map(s=>s.trim()).filter(Boolean)}:g));
    setEditing(null);
  }
  function del(id,label){
    if(window.confirm(`Delete filter group "${label}"?`)) setGroups(prev=>prev.filter(g=>g.id!==id));
  }
  function addGroup(){
    if(!newLabel.trim())return;
    setGroups(prev=>[...prev,{id:"grp_"+Date.now(),label:newLabel.trim(),category:newCategory,aliases:newAliases.split(",").map(s=>s.trim()).filter(Boolean)}]);
    setNewLabel("");setNewAliases("");setNewCategory("grade");
  }

  const usedCats=[...new Set(groups.map(g=>g.category||"grade"))];
  const cats=CATEGORIES.filter(c=>usedCats.includes(c.id));

  // Region groups — same add/edit/delete pattern as cargo groups
  const [regionGroups, setRegionGroups] = useState(loadRegionGroups);
  useEffect(()=>{ saveRegionGroups(regionGroups); },[regionGroups]);
  const [regionEditing, setRegionEditing] = useState(null);
  const [regionEditLabel, setRegionEditLabel] = useState("");
  const [regionEditAliases, setRegionEditAliases] = useState("");
  const [regionNewLabel, setRegionNewLabel] = useState("");
  const [regionNewAliases, setRegionNewAliases] = useState("");

  function startRegionEdit(g){setRegionEditing(g.id);setRegionEditLabel(g.label);setRegionEditAliases(g.aliases.join(", "));}
  function saveRegionEdit(){
    setRegionGroups(prev=>prev.map(g=>g.id===regionEditing?{...g,label:regionEditLabel.trim(),aliases:regionEditAliases.split(",").map(s=>s.trim()).filter(Boolean)}:g));
    setRegionEditing(null);
  }
  function delRegion(id,label){
    if(window.confirm(`Delete region "${label}"?`)) setRegionGroups(prev=>prev.filter(g=>g.id!==id));
  }
  function addRegionGroup(){
    if(!regionNewLabel.trim())return;
    setRegionGroups(prev=>[...prev,{id:"rgn_"+Date.now(),label:regionNewLabel.trim(),category:"region",aliases:regionNewAliases.split(",").map(s=>s.trim()).filter(Boolean)}]);
    setRegionNewLabel("");setRegionNewAliases("");
  }

  return(
    <SettingsCategoryContext.Provider value={settingsCategory}>
    <div style={{display:"flex",flexDirection:"column",gap:14,minWidth:0,width:"100%",fontFamily:"Inter,sans-serif",paddingBottom:20}}>
      <div role="tablist" aria-label="Settings categories" style={{display:"flex",flexWrap:"wrap",gap:8,padding:"10px 0",borderBottom:"1px solid "+C.bd2}}>
        {SETTINGS_CATEGORIES.map(([id,label])=><button key={id} role="tab" aria-selected={settingsCategory===id} onClick={()=>setSettingsCategory(id)} style={{padding:"8px 16px",borderRadius:5,border:"1px solid "+(settingsCategory===id?"#86efac":C.bd2),background:settingsCategory===id?"rgba(134,239,172,.16)":C.bg3,color:settingsCategory===id?"#bbf7d0":C.tx,fontFamily:"inherit",fontSize:12,fontWeight:700,cursor:"pointer"}}>{label}</button>)}
      </div>
      {(settingsCategory==="positions"||settingsCategory==="cargoes")&&<div style={{color:C.faint,fontSize:12}}>Tag Management and Inter UKC Pool are shared settings. Changes apply wherever those settings are used.</div>}
      <div role="tabpanel" style={{display:"grid",gridTemplateColumns:settingsCategory==="users"?"minmax(0,1fr)":"repeat(auto-fit,minmax(min(100%,520px),1fr))",gap:16,alignItems:"start",minWidth:0}}>

      <div style={{display:"contents"}}>
        <SectionCard title="Navigation / Menu" subtitle="Choose menu style, order existing tabs, visibility and grouped headings."><NavigationEditor/><AppScaleControl/></SectionCard>
        <SectionCard title="Users / Login" subtitle="Add colleagues with separate PINs. Admin has full access; each User can have individual tab access.">
          <UserManager/>
          <div style={{marginTop:14,paddingTop:14,borderTop:"1px solid "+C.bd2}}>
            <UserAccessEditor/>
          </div>
        </SectionCard>
      </div>

      <div style={{display:"contents"}}>
        <SectionCard title="Tag Management">
          <TagManagement/>
        </SectionCard>

        <SectionCard title="Cargoes / Copy Format" subtitle="Choose fields, order and separators for copied cargo lines."><CargoExportEditor/></SectionCard>
        <SectionCard title="Cargoes / WhatsApp Format" subtitle="Used by Copy to WA in Cargoes."><WhatsAppExportEditor/></SectionCard>
        <SectionCard title="Positions / WhatsApp Format" subtitle="Used by Copy to WA in Positions."><PositionsWhatsAppEditor/></SectionCard>

        <SectionCard title="Fixing">
          <div style={{display:"flex",flexDirection:"column",gap:16}}>
            <div>
              <div style={{fontSize:11,fontWeight:700,color:C.faint,textTransform:"uppercase",letterSpacing:"0.06em",marginBottom:7}}>Segments</div>
              <FixingListEditor storageKey={FIXING_SEGMENTS_KEY} defaults={DEFAULT_FIXING_SEGMENTS} placeholder="Add segment…"/>
            </div>
            <div style={{paddingTop:12,borderTop:"1px solid "+C.bd2}}>
              <div style={{fontSize:11,fontWeight:700,color:C.faint,textTransform:"uppercase",letterSpacing:"0.06em",marginBottom:7}}>Tradelanes</div>
              <FixingListEditor storageKey={FIXING_TRADES_KEY} defaults={DEFAULT_FIXING_TRADELANES} placeholder="Add tradelane…"/>
            </div>
          </div>
        </SectionCard>

        <SectionCard title="Inter UKC Pool" subtitle="Operators and DWT range used by the Inter UKC filter.">
          <InterUKCEditor/>
        </SectionCard>

        <SectionCard title="Cargo Filter Groups" subtitle="Each group creates a filter button in the Cargoes panel. Pick a category to control which field is matched against your aliases.">
          <div style={{display:"flex",flexDirection:"column",gap:14}}>
            {cats.map(cat=>(
              <div key={cat.id}>
                <div style={{fontSize:11,fontWeight:700,color:C.faint,textTransform:"uppercase",letterSpacing:"0.06em",marginBottom:6}}>
                  {cat.label} <span style={{fontWeight:400,color:"rgba(120,160,220,0.3)",textTransform:"none"}}>— {cat.hint}</span>
                </div>
                <div style={{display:"flex",flexDirection:"column",gap:6}}>
                  {groups.filter(g=>(g.category||"grade")===cat.id).map(g=>(
                    <GroupRow key={g.id} g={g}
                      editing={editing}
                      onStartEdit={()=>startEdit(g)}
                      onSaveEdit={saveEdit}
                      onCancelEdit={()=>setEditing(null)}
                      onDelete={()=>del(g.id,g.label)}
                      editLabel={editLabel} setEditLabel={setEditLabel}
                      editAliases={editAliases} setEditAliases={setEditAliases}
                      editCategory={editCategory} setEditCategory={setEditCategory}
                      categories={CATEGORIES}
                    />
                  ))}
                </div>
              </div>
            ))}

            {/* Add new group */}
            <div style={{display:"flex",flexDirection:"column",gap:8,padding:"8px",background:C.bg2,borderRadius:6,border:"1px solid "+C.bd2}}>
              <div style={{fontSize:11,fontWeight:700,color:C.faint,textTransform:"uppercase",letterSpacing:"0.06em"}}>+ Add new filter group</div>
              <div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"flex-end"}}>
                <div style={{flex:"0 0 140px"}}>
                  <div style={{fontSize:11,color:C.faint,marginBottom:3}}>Category</div>
                  <select value={newCategory} onChange={e=>setNewCategory(e.target.value)} style={sel}>
                    {CATEGORIES.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
                  </select>
                </div>
                <div style={{flex:"0 0 150px"}}>
                  <div style={{fontSize:11,color:C.faint,marginBottom:3}}>Button label</div>
                  <input value={newLabel} onChange={e=>setNewLabel(e.target.value)} style={inp} placeholder="e.g. UKC Ports"/>
                </div>
                <div style={{flex:1,minWidth:200}}>
                  <div style={{fontSize:11,color:C.faint,marginBottom:3}}>Aliases (comma-separated)</div>
                  <input value={newAliases} onChange={e=>setNewAliases(e.target.value)} style={inp} placeholder="e.g. ARA, Rotterdam, Amsterdam"
                    onKeyDown={e=>e.key==="Enter"&&addGroup()}/>
                </div>
                <button onClick={addGroup} style={{fontSize:12,fontWeight:600,padding:"6px 14px",borderRadius:5,border:"1px solid rgba(88,166,255,0.5)",background:"rgba(88,166,255,0.15)",color:"#9ec5ff",cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap"}}>Add group</button>
              </div>
            </div>

            {/* Reset + preview */}
            <div style={{display:"flex",gap:10,alignItems:"center",flexWrap:"wrap",paddingTop:8,borderTop:"1px solid "+C.bd2}}>
              <button onClick={()=>{if(window.confirm("Reset all cargo filter groups to defaults? This removes any custom groups you added.")) setGroups(defaultGroups());}}
                style={{fontSize:11,fontWeight:600,padding:"4px 12px",borderRadius:5,border:"1px solid rgba(255,107,107,0.3)",background:"transparent",color:"rgba(255,107,107,0.6)",cursor:"pointer",fontFamily:"inherit"}}>Reset to defaults</button>
              <span style={{fontSize:11,color:C.faint}}>Preview:</span>
              {groups.map(g=>(
                <span key={g.id} style={{fontSize:11,fontWeight:600,padding:"3px 10px",borderRadius:5,border:"1px solid rgba(88,166,255,0.3)",background:"rgba(88,166,255,0.1)",color:"#c8deff",fontFamily:"inherit"}}>{g.label}</span>
              ))}
            </div>
          </div>
        </SectionCard>

        <SectionCard title="Maritime Map Regions" subtitle="Edit Mapbox polygons, names, colours and Open Port aliases; shared through Supabase."><MaritimeRegionEditor/></SectionCard>
        <SectionCard title="Region Filter Groups" subtitle="Each group creates a Region filter button in the Positions report. Aliases are matched against the vessel's open port.">
          <div style={{display:"flex",flexDirection:"column",gap:14}}>
            <div>
              <div style={{display:"flex",flexDirection:"column",gap:6}}>
                {regionGroups.map(g=>(
                  <GroupRow key={g.id} g={g}
                    editing={regionEditing}
                    onStartEdit={()=>startRegionEdit(g)}
                    onSaveEdit={saveRegionEdit}
                    onCancelEdit={()=>setRegionEditing(null)}
                    onDelete={()=>delRegion(g.id,g.label)}
                    editLabel={regionEditLabel} setEditLabel={setRegionEditLabel}
                    editAliases={regionEditAliases} setEditAliases={setRegionEditAliases}
                    editCategory="region" setEditCategory={()=>{}}
                    categories={REGION_CATEGORIES}
                  />
                ))}
              </div>
            </div>

            {/* Add new region */}
            <div style={{display:"flex",flexDirection:"column",gap:8,padding:"8px",background:C.bg2,borderRadius:6,border:"1px solid "+C.bd2}}>
              <div style={{fontSize:11,fontWeight:700,color:C.faint,textTransform:"uppercase",letterSpacing:"0.06em"}}>+ Add new region</div>
              <div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"flex-end"}}>
                <div style={{flex:"0 0 150px"}}>
                  <div style={{fontSize:11,color:C.faint,marginBottom:3}}>Region label</div>
                  <input value={regionNewLabel} onChange={e=>setRegionNewLabel(e.target.value)} style={inp} placeholder="e.g. WC US"/>
                </div>
                <div style={{flex:1,minWidth:200}}>
                  <div style={{fontSize:11,color:C.faint,marginBottom:3}}>Aliases (comma-separated port names/keywords)</div>
                  <input value={regionNewAliases} onChange={e=>setRegionNewAliases(e.target.value)} style={inp} placeholder="e.g. Los Angeles, Long Beach, Oakland"
                    onKeyDown={e=>e.key==="Enter"&&addRegionGroup()}/>
                </div>
                <button onClick={addRegionGroup} style={{fontSize:12,fontWeight:600,padding:"6px 14px",borderRadius:5,border:"1px solid rgba(88,166,255,0.5)",background:"rgba(88,166,255,0.15)",color:"#9ec5ff",cursor:"pointer",fontFamily:"inherit",whiteSpace:"nowrap"}}>Add region</button>
              </div>
            </div>

            <div style={{display:"flex",gap:10,alignItems:"center",flexWrap:"wrap",paddingTop:8,borderTop:"1px solid "+C.bd2}}>
              <button onClick={()=>{if(window.confirm("Reset all region groups to defaults? This removes any custom regions/aliases you added.")) setRegionGroups(defaultRegionGroups());}}
                style={{fontSize:11,fontWeight:600,padding:"4px 12px",borderRadius:5,border:"1px solid rgba(255,107,107,0.3)",background:"transparent",color:"rgba(255,107,107,0.6)",cursor:"pointer",fontFamily:"inherit"}}>Reset to defaults</button>
              <span style={{fontSize:11,color:C.faint}}>Preview:</span>
              {regionGroups.map(g=>(
                <span key={g.id} style={{fontSize:11,fontWeight:600,padding:"3px 10px",borderRadius:5,border:"1px solid rgba(88,166,255,0.3)",background:"rgba(88,166,255,0.1)",color:"#c8deff",fontFamily:"inherit"}}>{g.label}</span>
              ))}
            </div>
            <div style={{fontSize:10,color:C.faint,fontStyle:"italic"}}>
              Note: like Cargo Filter Groups, this is stored on this device only (not synced via Supabase) — set it up again on other devices if you use more than one.
            </div>
          </div>
        </SectionCard>
      </div>
      </div>
    </div>
    </SettingsCategoryContext.Provider>
  );
}
