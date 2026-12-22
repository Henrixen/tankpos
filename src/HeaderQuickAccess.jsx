import React,{useEffect,useRef,useState} from 'react';
import {supabase} from './supabaseclient';

const blue='#8fc9ff';
const FullFleet=React.lazy(()=>import('./FleetTab'));
const field={width:'100%',boxSizing:'border-box',background:'#081425',border:'1px solid #29425e',borderRadius:5,color:'#e0eeff',fontFamily:'inherit',fontSize:12,padding:'6px 8px'};
const btn={...field,width:'auto',cursor:'pointer',whiteSpace:'nowrap',color:blue};
const INTERUKC_KEY='signal_interukc_config';
const INTERUKC_DEFAULT={dwtMin:15,dwtMax:21,owners:['Stenersen','Furetank','Carl F','Maersk','Harren','Navix','Donso','Relet'],reletsFrom:['Exxon','Shell','Circle K','Essar','Total','CSS SA']};
const readInter=()=>{try{return {...INTERUKC_DEFAULT,...JSON.parse(localStorage.getItem(INTERUKC_KEY)||'null')}}catch{return INTERUKC_DEFAULT}};
const matchInter=(value,names)=>names.some(n=>n&&String(value||'').toLowerCase().includes(String(n).toLowerCase()));
const fmt=n=>n==null||n===''?'—':Number.isFinite(Number(n))?Number(n).toLocaleString('en-US').replace(/,/g,' '):String(n);
const upper=value=>String(value??'').trim().toUpperCase();
const MONTHS=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
function dateLabel(value){
 const text=String(value??'').trim();
 const iso=text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/i);
 if(iso&&MONTHS[Number(iso[2])-1]&&Number(iso[3])>=1&&Number(iso[3])<=31)return Number(iso[3])+' '+MONTHS[Number(iso[2])-1];
 const named=text.match(/^(\d{1,2})[\s/-]+([a-z]{3,9})(?:[\s,/-]+\d{2,4})?$/i);
 if(named&&MONTHS.includes(named[2].slice(0,3).toUpperCase()))return Number(named[1])+' '+named[2].slice(0,3).toUpperCase();
 const numeric=text.match(/^(\d{1,2})[/.](\d{1,2})(?:[/.]\d{2,4})?$/);
 if(numeric&&MONTHS[Number(numeric[2])-1]&&Number(numeric[1])>=1&&Number(numeric[1])<=31)return Number(numeric[1])+' '+MONTHS[Number(numeric[2])-1];
 return upper(text);
}
const quickCols=[['VESSEL',126],['IMO',67],['DWT',60],['BUILT',48],['CBM',64],['COATING',77],['OPERATOR',142],['OWNER',132],['INTER UKC',90],['PORT',91],['DATE',68],['COMMENT',null]];
const cellStyle={padding:'5px 5px',borderBottom:'1px solid #20344d',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis',fontSize:11,fontFamily:'inherit',fontWeight:500};
const vesselKey=v=>String(v||'').trim().toUpperCase().replace(/[^A-Z0-9]/g,'');
const isOperator=(r,cfg)=>matchInter(r.operator,cfg.owners)||matchInter(r.owner,cfg.owners);
const isRelet=(r,cfg)=>matchInter(r.operator,cfg.reletsFrom)||matchInter(r.owner,cfg.reletsFrom);
export default function HeaderQuickAccess({showFleet=true,showWorklist=true}){
 const [fullFleet,setFullFleet]=useState(false);
 const [selectedCompany,setSelectedCompany]=useState(null);
 const [poolSaveStatus,setPoolSaveStatus]=useState('');
 const [addingRow,setAddingRow]=useState(null);
 const [interMode,setInterMode]=useState(false),[interCfg,setInterCfg]=useState(readInter);
 const [open,setOpen]=useState(null),[query,setQuery]=useState(''),[rows,setRows]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{let alive=true;const sync=()=>{supabase.from('tag_settings').select('value').eq('key',INTERUKC_KEY).maybeSingle().then(({data,error})=>{if(!alive||error)return;if(data?.value){const cfg={...INTERUKC_DEFAULT,...data.value};setInterCfg(cfg);localStorage.setItem(INTERUKC_KEY,JSON.stringify(cfg))}})};sync();const local=e=>setInterCfg({...INTERUKC_DEFAULT,...e.detail});window.addEventListener('signal-interukc-updated',local);return()=>{alive=false;window.removeEventListener('signal-interukc-updated',local)}},[open]);
 const [work,setWork]=useState(''),[workLoaded,setWorkLoaded]=useState(false),[workStatus,setWorkStatus]=useState('');
 const root=useRef(null),editor=useRef(null),saveTimer=useRef(null);
 useEffect(()=>{const outside=e=>{if(root.current&&!root.current.contains(e.target))setOpen(null)};const esc=e=>{if(e.key==='Escape')setOpen(null)};document.addEventListener('pointerdown',outside);document.addEventListener('keydown',esc);return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',esc);clearTimeout(saveTimer.current)}},[]);
 useEffect(()=>{if(open!=='fleet'||fullFleet)return;let alive=true;const t=setTimeout(async()=>{
  setBusy(true);setError('');try{
   const q=query.trim().replace(/[%_,()]/g,' ').trim();
   const columns='vessel,imo,dwt,built,cbm,coating,operator,owner,flag,ice_class';
   let result=[];
   if(interMode){
    const names=[...(interCfg.owners||[]),...(interCfg.reletsFrom||[])].map(x=>String(x).trim()).filter(Boolean);
    if(names.length){
     const min=Number(interCfg.dwtMin)*1000,max=Number(interCfg.dwtMax)*1000;
     // Do not filter by stale fleet-db operator before overlaying live positions.
     let req=supabase.from('vessels_db').select(columns).gte('dwt',min).lte('dwt',max).order('vessel').limit(3000);
     const {data,error}=await req;if(error)throw error;
     result=data||[];
    }
   }else{
    let req=supabase.from('vessels_db').select(columns).order('vessel').limit(80);
    if(q)req=/^\d+$/.test(q)?req.eq('imo',q):req.or(`vessel.ilike.%${q}%,operator.ilike.%${q}%,owner.ilike.%${q}%`);
    const {data,error}=await req;if(error)throw error;result=data||[];
   }
   // Fetch only matching positions and overrides, using IMO first and name fallback.
   const latest=new Map(),latestIMO=new Map(),manual=new Map(),manualIMO=new Map();
   const remember=(map,key,row)=>{if(!key)return;const old=map.get(key);if(!old||String(row.updated_at||'')>String(old.updated_at||''))map.set(key,row);};
   for(let i=0;i<result.length;i+=80){
     const batch=result.slice(i,i+80);
     const names=[...new Set(batch.map(r=>r.vessel).filter(Boolean))];
     const imos=[...new Set(batch.map(r=>String(r.imo||'')).filter(v=>/^\d{7}$/.test(v)))];
     const requests=[];
     for(const [column,values] of [['imo_no',imos],['vessel_name',names]]){
       if(!values.length)continue;
       requests.push(supabase.from('positions_latest').select('vessel_name,imo_no,operator,updated_at,port_name,open_date,details').in(column,values).then(({data,error})=>{if(error)throw error;for(const r of data||[]){remember(latest,vesselKey(r.vessel_name),r);remember(latestIMO,String(r.imo_no||''),r);}}));
       requests.push(supabase.from('vessel_overrides').select('vessel_name,imo_no,operator,updated_at,open_port,open_date,comment').in(column,values).then(({data,error})=>{if(error)throw error;for(const r of data||[]){remember(manual,vesselKey(r.vessel_name),r);remember(manualIMO,String(r.imo_no||''),r);}}));
     }
     await Promise.all(requests);
     if(!alive)return;
   }

   result=result.map(r=>{
     const key=vesselKey(r.vessel),imo=String(r.imo||'');
     const live=latestIMO.get(imo)||latest.get(key);
     const override=manualIMO.get(imo)||manual.get(key);
     const operator=override?.operator??live?.operator;
     return {...r,operator:operator?.trim()||r.operator,operatorSource:operator?.trim()?'positions':'fleet',openPort:live?(override?.open_port??live.port_name??''):'',openDate:live?(override?.open_date??live.open_date??''):'',positionComment:live?(override?.comment??live.details??''):''};
   });
   if(interMode){
     result=result.filter(r=>isOperator(r,interCfg)||isRelet(r,interCfg));
   }
   if(q)result=result.filter(r=>[r.vessel,r.imo,r.operator,r.owner].some(v=>String(v||'').toLowerCase().includes(q.toLowerCase())));
   result=result.slice(0,500);
   if(alive)setRows(result);
  }catch(e){if(alive)setError(e.message)}finally{if(alive)setBusy(false)}
 },200);return()=>{alive=false;clearTimeout(t)}},[open,query,interMode,interCfg,fullFleet]);
 useEffect(()=>{if(open!=='work'||workLoaded)return;let alive=true;supabase.from('dashboard').select('value').eq('key','worklist').maybeSingle().then(({data,error})=>{if(!alive)return;if(error)setWorkStatus(error.message);else{const html=data?.value||localStorage.getItem('signal_worklist')||'';setWork(html);if(editor.current)editor.current.innerHTML=html;setWorkLoaded(true)}});return()=>{alive=false}},[open,workLoaded]);
 async function saveWork(){const value=editor.current?.innerHTML||'';try{const {error}=await supabase.from('dashboard').upsert({key:'worklist',value},{onConflict:'key'});if(error)throw error;localStorage.setItem('signal_worklist',value);setWorkStatus('Saved')}catch(e){setWorkStatus('Save failed: '+e.message)}}
 const columns=quickCols.filter(([label])=>!interMode||label!=='INTER UKC');
 useEffect(()=>setAddingRow(null),[query,rows,interMode,fullFleet]);
 const filteredRows=interMode&&selectedCompany?rows.filter(r=>matchInter(r.operator,[selectedCompany.name])||matchInter(r.owner,[selectedCompany.name])):rows;
 const displayRows=interMode?[...filteredRows].sort((a,b)=>Number(isOperator(b,interCfg))-Number(isOperator(a,interCfg))||String(a.operator||'').localeCompare(String(b.operator||''))||String(a.vessel||'').localeCompare(String(b.vessel||''))):rows;
 async function addCompany(name,field){
  name=String(name||'').trim();if(!name)return;
  const current=[...(interCfg[field]||[])];
  if(current.some(x=>x.toLowerCase()===name.toLowerCase())){setPoolSaveStatus('Already in '+(field==='owners'?'Operators':'Relets'));return;}
  const next={...interCfg,[field]:[...current,name]};
  setPoolSaveStatus('Saving '+name+'…');
  try{
   // Fetch latest shared config first, to avoid overwriting changes made by another user.
   const {data,error:readError}=await supabase.from('tag_settings').select('value').eq('key',INTERUKC_KEY).maybeSingle();
   if(readError)throw readError;
   const latest={...INTERUKC_DEFAULT,...(data?.value||interCfg)};
   const names=[...(latest[field]||[])];
   if(!names.some(x=>String(x).toLowerCase()===name.toLowerCase()))names.push(name);
   const updated={...latest,[field]:names};
   const {error}=await supabase.from('tag_settings').upsert({key:INTERUKC_KEY,value:updated,updated_at:new Date().toISOString()},{onConflict:'key'});
   if(error)throw error;
   setInterCfg(updated);localStorage.setItem(INTERUKC_KEY,JSON.stringify(updated));
   window.dispatchEvent(new CustomEvent('signal-interukc-updated',{detail:updated}));
   setPoolSaveStatus(name+' added to '+(field==='owners'?'Operators':'Relets')+' ✓');setAddingRow(null);
  }catch(e){setPoolSaveStatus('Save failed: '+e.message)}
 }
 const pop={position:'absolute',top:'calc(100% + 11px)',right:0,zIndex:9999,width:'min(740px,85vw)',maxHeight:'min(75vh,650px)',overflow:'auto',background:'#091629',border:'1px solid #345477',borderRadius:8,boxShadow:'0 15px 45px #000b',padding:14,color:'#dcecff'};
 return <div ref={root} style={{display:'flex',alignItems:'center',gap:7,position:'relative',minWidth:0,height:'100%'}}>
 {showFleet&&<div style={{display:'flex',alignItems:'center',gap:5,minWidth:0}}><span style={{fontSize:10,fontWeight:800,color:blue,letterSpacing:'.07em',whiteSpace:'nowrap'}}>FLEET</span><input aria-label="Quick fleet search" value={query} onFocus={()=>setOpen('fleet')} onChange={e=>{setQuery(e.target.value);setOpen('fleet')}} placeholder="Vessel / IMO / Operator / Owner…" style={{...field,width:145,minWidth:80}}/><button title="Open fleet database" style={btn} onClick={()=>setOpen(o=>o==='fleet'?null:'fleet')}>▾</button></div>}
 {showWorklist&&<button style={{...btn,fontSize:10,fontWeight:800,letterSpacing:'.05em'}} onClick={()=>setOpen(o=>o==='work'?null:'work')}>WORKLIST ▾</button>}
 {open==='fleet'&&showFleet&&<div style={{...pop,width:'min(1250px,calc(100vw - 32px))',maxHeight:'80vh',boxSizing:'border-box'}}><div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:10}}><b style={{color:blue,fontSize:13}}>Fleet database · quick lookup</b><div style={{display:'flex',gap:6}}><button style={{...btn,background:interMode?'rgba(88,166,255,.22)':btn.background,borderColor:interMode?'#58a6ff':'#29425e'}} onClick={()=>{setInterMode(v=>!v);setSelectedCompany(null);setAddingRow(null);setFullFleet(false)}}>INTER UKC {interMode?'✓':'▾'}</button><button style={btn} onClick={()=>{setFullFleet(v=>!v);setInterMode(false);setSelectedCompany(null);setAddingRow(null)}}>{fullFleet?'Quick lookup':'Full Fleet / Filters'}</button><button style={btn} onClick={()=>setOpen(null)}>✕</button></div></div>{fullFleet?<React.Suspense fallback={<div>Loading Fleet…</div>}><FullFleet/></React.Suspense>:<><input autoFocus placeholder="Search vessel, IMO, operator or owner" value={query} onChange={e=>setQuery(e.target.value)} style={{...field,marginBottom:10}}/>{interMode&&<div style={{background:'#0c1d32',border:'1px solid #29425e',borderRadius:6,padding:10,marginBottom:10,fontSize:11}}>
 <div style={{display:'flex',gap:16,flexWrap:'wrap',marginBottom:6}}><b style={{color:blue}}>INTER UKC POOL</b><span style={{color:'#91a9c5'}}>{interCfg.dwtMin}–{interCfg.dwtMax}k DWT · sorted by operator</span></div>
 <div style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:12}}>{[['Operators',interCfg.owners],['Relets',interCfg.reletsFrom]].map(([label,names])=><div key={label}><b style={{color:'#cde6ff'}}>{label}</b><div style={{display:'flex',flexWrap:'wrap',gap:4,marginTop:6}}>{[...(names||[])].sort((a,b)=>a.localeCompare(b)).map(n=><button type="button" key={n} title={'Show vessels for '+n} onClick={()=>setSelectedCompany(prev=>prev?.name===n&&prev?.label===label?null:{name:n,label})} style={{...btn,padding:'3px 7px',background:selectedCompany?.name===n&&selectedCompany?.label===label?'#245b8d':'#142c48',border:'1px solid '+(selectedCompany?.name===n&&selectedCompany?.label===label?'#8fc9ff':'#2b4d70'),borderRadius:4,color:'#bcd9f5'}}>{upper(n)}</button>)}</div></div>)}</div>
 {selectedCompany&&<div style={{fontSize:11,marginTop:8,color:blue}}>Showing {selectedCompany.label}: {selectedCompany.name} <button type="button" style={{...btn,marginLeft:8}} onClick={()=>setSelectedCompany(null)}>Clear company filter ✕</button></div>}</div>}{poolSaveStatus&&<div role="status" style={{fontSize:11,marginBottom:8,color:poolSaveStatus.startsWith('Save failed')?'#ff9999':'#9cdbbd'}}>{poolSaveStatus}</div>}{busy&&<span aria-live="polite" style={{position:'absolute',right:20,top:76,fontSize:10,color:'#91a9c5',pointerEvents:'none',background:'#091629',padding:'2px 5px',borderRadius:3}}>Searching…</span>}{error&&<div style={{fontSize:11,color:'#ff9999'}}>{error}</div>}<div style={{overflowX:'auto'}}><table style={{width:'100%',minWidth:interMode?990:1080,tableLayout:'fixed',borderCollapse:'collapse',fontSize:11,fontFamily:'inherit'}}><colgroup>{columns.map(([label,w])=><col key={label} style={w?{width:w}:undefined}/>)}</colgroup><thead><tr>{columns.map(([label])=><th key={label} style={{textAlign:'left',padding:'7px 5px',whiteSpace:'nowrap',borderBottom:'1px solid #345477',color:blue,fontSize:10}}>{label}</th>)}</tr></thead><tbody>{displayRows.map((r,i)=><React.Fragment key={`${r.imo}-${i}`}>{interMode&&(i===0||isOperator(r,interCfg)!==isOperator(displayRows[i-1],interCfg))&&<tr><td colSpan={columns.length} style={{padding:'9px 7px',background:'#102640',color:blue,fontWeight:700}}>{isOperator(r,interCfg)?'OPERATORS':'RELETS'}</td></tr>}<tr>{[upper(r.vessel),r.imo,fmt(r.dwt),r.built,fmt(r.cbm),upper(r.coating),upper(r.operator),upper(r.owner)].map((v,j)=><td key={j} title={String(v??'')} style={cellStyle}>{v||'—'}</td>)}{!interMode&&<td style={{padding:5,borderBottom:'1px solid #20344d',whiteSpace:'nowrap'}}>{addingRow===i?<div style={{display:'flex',flexDirection:'column',gap:4}}><button style={btn} onClick={()=>addCompany(r.operator||r.owner,'owners')} disabled={!String(r.operator||r.owner||'').trim()}>+ Operator</button><button style={btn} onClick={()=>addCompany(r.owner||r.operator,'reletsFrom')} disabled={!String(r.owner||r.operator||'').trim()}>+ Relet</button><button style={btn} onClick={()=>setAddingRow(null)}>✕</button></div>:<button style={{...btn,padding:'3px 6px'}} title="Add this vessel's operator or owner to shared INTER UKC pool" onClick={()=>setAddingRow(i)}>+ Add</button>}</td>}{[r.openPort,r.openDate,r.positionComment].map((v,j)=><td key={j} title={String(v??'')} style={cellStyle}>{j===1?dateLabel(v):upper(v)}</td>)}</tr></React.Fragment>)}</tbody></table></div>{!busy&&displayRows.length===0&&<div style={{padding:10,fontSize:11}}>No matching vessels</div>}{!interMode&&rows.length===80&&<div style={{fontSize:10,marginTop:8,color:'#91a9c5'}}>Showing first 80 matches. Refine your search for more.</div>}</>}</div>}
 {open==='work'&&showWorklist&&<div style={{...pop,width:'min(470px,85vw)'}}><div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:9}}><b style={{color:blue,fontSize:13}}>Worklist</b><button style={btn} onClick={()=>setOpen(null)}>✕</button></div><div ref={editor} contentEditable suppressContentEditableWarning onInput={()=>{setWorkStatus('Unsaved');clearTimeout(saveTimer.current);saveTimer.current=setTimeout(saveWork,900)}} onBlur={saveWork} data-placeholder="Tasks, reminders, to-do…" style={{minHeight:200,maxHeight:450,overflowY:'auto',whiteSpace:'pre-wrap',outline:'none',background:'#081425',border:'1px solid #29425e',borderRadius:5,padding:12,fontSize:12,color:'#fff'}}/><div style={{fontSize:10,color:'#91a9c5',marginTop:7}}>{workStatus||'Synced with Notes worklist via Supabase'}</div></div>}
 </div>;
}
