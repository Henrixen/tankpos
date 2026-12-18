import React, { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { C, OP_COLORS } from "./constants";
import { daysBetween, isOpenPPT, normaliseQty } from "./utils";
import { supabase } from "./supabaseclient";

function OpeningBreakdown({vessels, filteredVessels, bucketFilters=new Set(), onBucketFilter,externalTable="positions_external"}){
  // Four forward-opening bars. Each bar is the current 7-report average;
  // the small arrow marks the equivalent 7-report average around 30 days ago.
  const [historyRows,setHistoryRows]=React.useState([]);
  const [loadingHistory,setLoadingHistory]=React.useState(false);
  const [activeSeg,setActiveSeg]=React.useState(new Set(FW_SEGMENTS.map(s=>s.key)));

  const [historyRequested,setHistoryRequested]=React.useState(false);
  const [historyError,setHistoryError]=React.useState("");
  React.useEffect(()=>{
    if(!historyRequested)return;
    let alive=true;
    (async()=>{
      setLoadingHistory(true);
      setHistoryError("");
      const since=new Date();
      since.setHours(0,0,0,0);
      since.setDate(since.getDate()-45);
      const PAGE=1000;
      let all=[],from=0,done=false;
      while(!done&&alive){
        const {data,error}=await supabase.from(externalTable)
          .select("vessel_name,dwt,open_date,"+(externalTable==="positions_external_copy"?"last_update_spotship:file_date":"last_update_spotship"))
          .gte(externalTable==="positions_external_copy"?"file_date":"last_update_spotship",since.toISOString())
          .not("open_date","is",null)
          .not(externalTable==="positions_external_copy"?"file_date":"last_update_spotship","is",null)
          .order(externalTable==="positions_external_copy"?"file_date":"last_update_spotship",{ascending:false})
          .range(from,from+PAGE-1);
        if(error){if(alive){setHistoryError(error.message||"History unavailable");setLoadingHistory(false);}return;}
        all=all.concat(data||[]);
        if(!data||data.length<PAGE)done=true;else from+=PAGE;
        if(from>80000)done=true;
      }
      if(alive){setHistoryRows(all);setLoadingHistory(false);}
    })();
    return()=>{alive=false;};
  },[historyRequested,externalTable]);

  const bucketDefs=[
    {label:"Open today/tomorrow",sublabel:"PPT",col:"#2ecc71",test:d=>d<=1},
    {label:"2-4 days",sublabel:"2-4d",col:"#f5a623",test:d=>d>=2&&d<=4},
    {label:"4-8 days",sublabel:"4-8d",col:"#e8603c",test:d=>d>=5&&d<=8},
    {label:">8 days",sublabel:">8d",col:"#58a6ff",test:d=>d>8},
  ];

  const comparison=React.useMemo(()=>{
    // Current bars count today's filtered vessels directly; historical arrows
    // retain their existing seven-report comparison logic.
    const current=[0,0,0,0];
    const unique=new Set();
    for(const v of filteredVessels||vessels||[]){
      const name=String(v.vessel||"").trim().toUpperCase();
      if(!name||unique.has(name))continue;
      unique.add(name);
      if(String(v.openPort||"").toUpperCase()==="EMPLOYED")continue;
      const dwt=Number(String(v.dwt||"").replace(/\s/g,""))||0;
      const seg=FW_SEGMENTS.find(s=>dwt>=s.dwt[0]&&dwt<=s.dwt[1]);
      if(!seg||!activeSeg.has(seg.key))continue;
      const days=daysBetween(v.date);
      if(days===null||!Number.isFinite(days)||days<0)continue;
      const idx=bucketDefs.findIndex(b=>b.test(days));
      if(idx>=0)current[idx]++;
    }
    const byDay={};
    const filteredNames=Array.isArray(filteredVessels)
      ?new Set(filteredVessels.map(v=>String(v.vessel||"").toUpperCase())):null;
    for(const r of historyRows){
      if(filteredNames&&!filteredNames.has(String(r.vessel_name||"").toUpperCase()))continue;
      const report=new Date(r.last_update_spotship),open=new Date(r.open_date);
      if(isNaN(report)||isNaN(open)||!r.vessel_name)continue;
      const dwt=Number(r.dwt)||0;
      const seg=FW_SEGMENTS.find(s=>dwt>=s.dwt[0]&&dwt<=s.dwt[1]);
      if(!seg||!activeSeg.has(seg.key))continue;
      const day=String(r.last_update_spotship).slice(0,10);
      const key=String(r.vessel_name).toUpperCase();
      if(!byDay[day])byDay[day]={};
      const prev=byDay[day][key];
      if(!prev||new Date(prev.last_update_spotship)<report)byDay[day][key]=r;
    }
    const dates=Object.keys(byDay).sort();
    const latestDate=dates.length?new Date(dates[dates.length-1]+"T12:00:00"):new Date();
    const target=new Date(latestDate);target.setDate(target.getDate()-30);
    const old7=dates.filter(d=>new Date(d+"T12:00:00")<=target).slice(-7);
    const countsFor=day=>{
      const counts=[0,0,0,0];
      const report=new Date(day+"T00:00:00");
      for(const r of Object.values(byDay[day]||{})){
        const d=Math.round((new Date(r.open_date)-report)/86400000);
        if(!isFinite(d)||d<0)continue;
        const i=bucketDefs.findIndex(b=>b.test(d));
        if(i>=0)counts[i]++;
      }
      return counts;
    };
    const old=old7.length?old7.reduce((s,d)=>{countsFor(d).forEach((n,i)=>s[i]+=n);return s;},[0,0,0,0]).map(n=>Math.round(n/old7.length)):[0,0,0,0];
    const shortDate=d=>new Date(d+"T12:00:00").toLocaleDateString("en-GB",{day:"2-digit",month:"short"});
    return {current,old,currentLabel:"Live filtered positions",oldLabel:old7.length?shortDate(old7[0])+"–"+shortDate(old7[old7.length-1]):"—"};
  },[historyRows,activeSeg,filteredVessels,vessels]);

  const maxCount=Math.max(1,...(comparison?[...comparison.current,...comparison.old]:[1]));

  return(
    <div style={{background:C.bg2,border:"1px solid "+C.bd2,borderRadius:7,padding:"8px 14px 12px",flex:1,boxSizing:"border-box",display:"flex",flexDirection:"column",minHeight:220,height:"100%",overflow:"hidden"}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"flex-end",gap:6,flexWrap:"nowrap",marginBottom:4,minHeight:23,overflow:"hidden"}}>
        {FW_SEGMENTS.map(s=>{
          const on=activeSeg.has(s.key);
          return <button key={s.key} onClick={()=>setActiveSeg(prev=>{const n=new Set(prev);n.has(s.key)?n.delete(s.key):n.add(s.key);return n;})}
            style={{fontSize:10,fontWeight:700,padding:"2px 7px",flex:"0 0 auto",borderRadius:4,cursor:"pointer",fontFamily:"inherit",border:"1px solid "+(on?s.color:"rgba(88,166,255,0.15)"),background:on?s.color+"22":"transparent",color:on?s.color:"rgba(140,170,210,0.35)"}}>{s.label}</button>;
        })}
      </div>
      {!comparison?(
        <div style={{flex:1,display:"flex",alignItems:"center",justifyContent:"center",fontSize:11,color:C.faint}}>No historical positions available</div>
      ):(
        <div style={{display:"flex",gap:12,flex:1,minHeight:0,padding:"0 10px"}}>
          {bucketDefs.map((b,i)=>{
            const cur=comparison.current[i],old=comparison.old[i];
            const PLOT_MAX=82; // reserve headroom so values/markers never collide with segment controls
            const curH=cur?Math.max(5,(cur/maxCount)*PLOT_MAX):0;
            const oldH=old?Math.max(3,(old/maxCount)*PLOT_MAX):0;
            const active=bucketFilters.has(b.sublabel);
            const axisLabel = b.sublabel==="PPT" ? "PPT" : b.sublabel==="2-4d" ? "2-4 days" : b.sublabel==="4-8d" ? "4-8 days" : ">8 days";
            return <div key={b.sublabel} onClick={()=>onBucketFilter&&onBucketFilter(b.sublabel)}
              style={{flex:1,minWidth:0,display:"flex",flexDirection:"column",alignItems:"center",cursor:"pointer",borderRadius:6,padding:"2px 7px 0",outline:active?"2px solid "+b.col:"2px solid transparent"}}>
              <div style={{width:"100%",flex:1,minHeight:110,position:"relative"}}>
                {/* Current bar and old-period marker share the SAME full chart scale. */}
                <div style={{position:"absolute",left:"50%",bottom:0,transform:"translateX(-50%)",width:"78%",maxWidth:74,height:curH+"%",minHeight:cur?5:0,background:b.col,borderRadius:"4px 4px 2px 2px",boxShadow:cur?"0 0 8px "+b.col+"55":"none"}} />
                {cur>0&&<div style={{position:"absolute",left:"50%",bottom:`calc(${curH}% + 5px)`,transform:"translateX(-50%)",fontSize:11,fontWeight:800,color:b.col}}>{cur}</div>}
                {old>0&&<div title={"30 days ago: "+old} style={{position:"absolute",left:"calc(50% + min(39%, 40px))",bottom:`calc(${oldH}% - 6px)`,display:"flex",alignItems:"center",whiteSpace:"nowrap",fontSize:10,fontWeight:700,color:"rgba(190,205,225,0.78)"}}>
                  <span style={{fontSize:12,lineHeight:1,marginRight:2}}>◀</span>{old}
                </div>}
              </div>
              <div style={{fontSize:12,color:b.col,fontWeight:700,textAlign:"center",marginTop:3}}>{axisLabel}</div>
            </div>;
          })}
        </div>
      )}
      {comparison&&<div style={{fontSize:8.5,color:"rgba(150,180,220,0.62)",whiteSpace:"nowrap",marginTop:2,lineHeight:"11px",minHeight:11,textAlign:"center",width:"100%"}}>
        <span style={{color:"#58a6ff",fontWeight:700}}>■</span> Current {comparison.currentLabel}
        <span style={{marginLeft:9,color:"rgba(190,205,225,0.78)",fontWeight:700}}>◀</span> 30d ago {comparison.oldLabel}
      </div>}
    </div>
  );
}

function FixingWindow({vessels, fileDate, opFilter, onOpFilter}){
  const openVessels = vessels.filter(v => v.date && v.openPort && v.openPort !== "EMPLOYED");
  if(!openVessels.length) return null;

  const withDays = openVessels
  .map(v => ({
    ...v,
    days: daysBetween(v.date, v.fileDate)
  }))
  .filter(v => v.days !== null);

  if(!withDays.length) return null;

  const mean=arr=>arr.length?arr.reduce((a,b)=>a+b,0)/arr.length:0;
  const avgR=arr=>arr.length?Math.round(mean(arr)):null;
  const allAvg=avgR(withDays.map(v=>v.days));

  const normFWOp=s=>(s||"Unknown").trim();
  const byOp={};
  for(const v of withDays){const op=normFWOp(v.operator);if(!byOp[op])byOp[op]=[];byOp[op].push(v.days);}

  const rows=Object.entries(byOp)
    .sort((a,b)=>avgR(b[1])-avgR(a[1])) // Sort desc by fixing window
    .map(([op,daysArr],i)=>({op,days:avgR(daysArr),count:daysArr.length,col:OP_COLORS[i%OP_COLORS.length]}));

  // Scale: min = min(0, lowestDays), max = maxDays
  // fill = days/maxDays clamped [0,1]
  // Average shown as reference line
  const allDays=[...(allAvg!=null?[allAvg]:[]),...rows.map(r=>r.days).filter(d=>d!=null)];
  const maxDays=allDays.length?Math.max(0,...allDays):30;
  const minDays=Math.min(0,...allDays);  // can be negative (past prompt)
  const range=maxDays-minDays||1;
  const toPct=d=>Math.max(0,Math.min(1,(d-minDays)/range));
  const avgPct=allAvg!=null?toPct(allAvg):0.5;

  // Avg excluding vessels with fixing window > 60 days
  const filteredForAvg = withDays.filter(v => v.days !== null && v.days <= 60);
  const avgExcl60 = filteredForAvg.length ? Math.round(filteredForAvg.reduce((a,b)=>a+b.days,0)/filteredForAvg.length) : null;

  return(
    <div style={{background:C.bg2,border:"1px solid "+C.bd,borderRadius:7,padding:"8px 12px 10px",marginBottom:10}}>
      <div style={{display:"flex",alignItems:"center",marginBottom:10}}>
        <div style={{fontSize:12,fontWeight:700,color:C.faint,textTransform:"uppercase",letterSpacing:"0.07em",flex:1}}>⏱ Fixing Window - Open Fleet by Operator</div>
        {avgExcl60!=null&&(
          <div style={{fontSize:11,color:"rgba(160,200,255,0.5)",fontWeight:600}}>
            Avg <span style={{color:"#58a6ff",fontWeight:700}}>{avgExcl60>=0?"+":""}{avgExcl60}d</span>
            <span style={{fontSize:9,color:"rgba(120,160,200,0.35)",marginLeft:4}}>excl. &gt;60d</span>
          </div>
        )}
      </div>
      {/* Chart area with themed scrollbar */}
      <div style={{position:"relative",marginBottom:6,maxHeight:220,overflowY:"auto",overflowX:"hidden",scrollbarWidth:"thin",scrollbarColor:C.bd2+" transparent"}}>
        {rows.map((r,i)=>{
          const pct=toPct(r.days);
          return(
            <div key={r.op} onClick={()=>onOpFilter&&onOpFilter(r.op)} style={{display:"flex",alignItems:"center",gap:8,marginBottom:5,cursor:onOpFilter?"pointer":"default",borderRadius:4,padding:"1px 4px 1px 0",background:opFilter===r.op?"rgba(79,195,247,0.08)":"transparent",outline:opFilter===r.op?"1px solid rgba(79,195,247,0.3)":"none"}}>
              <div style={{minWidth:140,maxWidth:140,fontSize:12,color:opFilter===r.op?C.blue:C.dim,fontWeight:opFilter===r.op?700:400,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",textAlign:"right",paddingRight:4}}>{r.op}</div>
              <div style={{flex:1,position:"relative",height:18,background:C.bg3,borderRadius:3}}>
                {/* Filled bar from left up to pct */}
                <div style={{position:"absolute",left:0,top:0,height:"100%",width:(pct*100)+"%",background:r.col+"44",borderRadius:3,transition:"width 0.4s"}}/>
                {/* Bright right edge line */}
                <div style={{position:"absolute",left:"calc("+( pct*100)+"% - 2px)",top:0,height:"100%",width:3,background:r.col,borderRadius:1,boxShadow:"0 0 6px "+r.col}}/>
                {/* Fleet average reference line */}
                <div style={{position:"absolute",left:(avgPct*100)+"%",top:0,height:"100%",width:1,background:"rgba(79,195,247,0.35)"}}/>
              </div>
              <div style={{minWidth:38,textAlign:"right",fontSize:12,fontWeight:700,color:r.col}}>{r.days!=null?(r.days>=0?"+":"")+r.days+"d":"—"}</div>
              <div style={{minWidth:22,textAlign:"right",fontSize:12,color:C.faint}}>{r.count}v</div>
            </div>
          );
        })}
        {/* Fleet avg row */}
        <div style={{display:"flex",alignItems:"center",gap:8,marginTop:8,paddingTop:8,borderTop:"1px solid "+C.bd2}}>
          <div style={{minWidth:140,maxWidth:140,fontSize:12,color:C.tx,fontWeight:700,textAlign:"right",paddingRight:4}}>Fleet avg</div>
          <div style={{flex:1,position:"relative",height:18,background:C.bg3,borderRadius:3}}>
            <div style={{position:"absolute",left:0,top:0,height:"100%",width:(avgPct*100)+"%",background:"rgba(79,195,247,0.12)",borderRadius:3}}/>
            <div style={{position:"absolute",left:"calc("+(avgPct*100)+"% - 1px)",top:0,height:"100%",width:2,background:"rgba(79,195,247,0.7)"}}/>
          </div>
          <div style={{minWidth:38,textAlign:"right",fontSize:12,fontWeight:700,color:C.tx}}>{allAvg!=null?(allAvg>=0?"+":"")+allAvg+"d":"—"}</div>
          <div style={{minWidth:22,textAlign:"right",fontSize:12,color:C.faint}}>{withDays.length}v</div>
        </div>
      </div>

    </div>
  );
}


// ─── Export Panel ─────────────────────────────────────────────────────────────

function ExportPanel({vessels, cargoes, mode, selCargoes, selVessels, allFilteredCargoes, onExportAll}) {
  // mode = "pos" | "cargo"
  const [copied, setCopied] = useState(false);
  const [csvCopied, setCsvCopied] = useState(false);
  const [exportCopied, setExportCopied] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [selRows, setSelRows] = useState(null);

  function fmtDate(){ return new Date().toLocaleDateString("en-GB",{day:"2-digit",month:"short",year:"numeric"}); }

  // Format positions for copy — grouped by operator
  function posToText(rows){
    if(!rows.length) return "";
    const byOp={};
    rows.forEach(v=>{
      const op=v.operator||"Unknown";
      if(!byOp[op]) byOp[op]=[];
      byOp[op].push(v);
    });
    const lines=["|| Positions ||",""];
    Object.entries(byOp).sort(([a],[b])=>a.localeCompare(b)).forEach(([op,vs])=>{
      lines.push("*"+op+"*");
      vs.forEach(v=>{
        const parts=[v.vessel,v.openPort,v.date];
        if(v.comment) parts.push(v.comment);
        lines.push(parts.filter(Boolean).join(" – "));
      });
      lines.push("");
    });
    return lines.join("\n").trim();
  }

  // Copy format: Charterer / Vessel / Qty Cargo / Load to Disch / 2-4 May / USD 440k ls|RNR
  function cargoToText(rows){
    const UPPER=new Set(["ARA","USG","USGC","UKC","UKG","MED","GIB","SPORE","WAF","MEG","AG","CPP","DPP","LNG","LPG","ULSD","HVO","UCO","FAME","LSFO","HSFO","MGO","ARAG","NOLA","LOOP"]);
    const tc=s=>!s?"":s.toLowerCase().split(" ").map(w=>{if(!w)return w;const up=w.toUpperCase();if(UPPER.has(up))return up;return w[0].toUpperCase()+w.slice(1);}).join(" ");
    const tcCargo=s=>!s?"":s.toLowerCase().split(" ").map(w=>w?w[0].toUpperCase()+w.slice(1):"").join(" ");
    const fmtQty=q=>{const n=normaliseQty(q)||"";return n.replace(/(\d)\.(\d)/g,"$1,$2");};
    const fmtLaycan=(from,to)=>{
      if(!from&&!to)return "";
      if(from&&to){
        const m1=from.match(/^(\d{1,2})\s+([A-Za-z]{3})/);
        const m2=to.match(/^(\d{1,2})\s+([A-Za-z]{3})/);
        if(m1&&m2&&m1[2].toLowerCase()===m2[2].toLowerCase())
          return parseInt(m1[1])+"-"+parseInt(m2[1])+" "+m1[2];
        if(m1&&m2) return parseInt(m1[1])+" "+m1[2]+" - "+parseInt(m2[1])+" "+m2[2];
        return from+" - "+to;
      }
      const s=from||to;
      const m=s.match(/^(\d{1,2})\s+([A-Za-z]{3})/);
      return m?parseInt(m[1])+" "+m[2]:s;
    };
    const fmtFreight=f=>{
      const s=String(f||"").trim();
      if(!s||s.toUpperCase()==="RNR")return "RNR";
      // Already formatted
      if(/^(USD|EUR)\s/i.test(s))return s;
      // Detect currency prefix
      const eurMatch=s.match(/^EUR\s*(.+)/i);
      const cur=eurMatch?"EUR":"USD";
      const raw=eurMatch?eurMatch[1]:s;
      // Detect explicit pmt/PMT/per mt suffix
      if(/pmt|per\s*mt|per\s*ton/i.test(raw)){
        const num=raw.replace(/pmt|per\s*mt|per\s*ton/gi,"").trim().replace(/[,\s]/g,"");
        return cur+" "+num+" pmt";
      }
      // Extract numeric value
      const num=parseFloat(raw.replace(/[^0-9.]/g,""));
      if(isNaN(num))return cur+" "+raw;
      // Less than 1000 = per metric ton rate (e.g. 27, 86, 125)
      if(num<1000){
        return cur+" "+num+" pmt";
      }
      // 1000+ = lump sum — format as k
      const k=Math.round(num/1000);
      return cur+" "+k+"k ls";
    };
    const sorted=[...rows].sort((a,b)=>{
      const aHas=!!(a.freight&&String(a.freight).trim()&&String(a.freight).trim().toUpperCase()!=="RNR");
      const bHas=!!(b.freight&&String(b.freight).trim()&&String(b.freight).trim().toUpperCase()!=="RNR");
      return aHas===bHas?0:aHas?-1:1;
    });
    return sorted.map(c=>{
      const charterer=tc(c.charterer||"")||"CNR";
      const vessel=tc(c.vessel||"");
      const qty=fmtQty(c.qty);
      const cargo=tcCargo(c.cargo||"");
      const load=tc(c.load||"");
      const disch=tc(c.disch||"");
      const laycan=fmtLaycan(c.from,c.to);
      const freight=fmtFreight(c.freight);
      const segs=[charterer];
      if(vessel) segs.push(vessel);
      if(qty||cargo) segs.push([qty,cargo].filter(Boolean).join(" "));
      if(load||disch) segs.push(load&&disch?load+" to "+disch:load||disch);
      if(laycan) segs.push(laycan);
      // Only include freight if it has an actual value (not RNR, not empty)
      if(freight && freight.toUpperCase() !== "RNR") segs.push(freight);
      return segs.join(" / ");
    }).join("\n");
  }

  // Excel / CSV export using blob download
  function exportExcel(rows, type){
    let csvRows;
    if(type==="pos"){
      csvRows = [
        ["Vessel","Operator","Built","DWT","LOA","Beam","CBM","Open Date","Open Port","Comment","Fuel","Ice Class"],
        ...rows.map(v=>[
          (v.vessel||"").toUpperCase(),(v.operator||"").toUpperCase(),v.built||"",v.dwt||"",v.loa||"",v.beam||"",v.cbm||"",
          v.date||"",(v.openPort||"").toUpperCase(),v.comment||"",v.spec?.fuel||"",v.spec?.iceClass||""
        ])
      ];
    } else {
      csvRows = [
        ["Vessel","Charterer","Cargo","Qty","Load Port","Disch Port","Laycan","Freight","Status"],
        ...rows.map(c=>[
          c.vessel||"",c.charterer||"",c.cargo||"",c.qty||"",
          c.load||"",c.disch||"",c.from&&c.to?c.from+" - "+c.to:c.from||c.to||"",c.freight||"",c.status||""
        ])
      ];
    }
    // CSV with proper escaping
    const csv = csvRows.map(row=>row.map(cell=>{
      const s=String(cell).replace(/"/g,"\"\"");
      return s.includes(",")||s.includes("\n")||s.includes('"') ? `"${s}"` : s;
    }).join(",")).join("\n");

    const bom = "\uFEFF"; // UTF-8 BOM for Excel
    const blob = new Blob([bom+csv], {type:"text/csv;charset=utf-8;"});
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href=url; a.download=`tankpos_${type}_${new Date().toISOString().slice(0,10)}.csv`;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(url);
  }

  const rows = mode==="pos" ? vessels : cargoes;
  const btnStyle = {fontSize:11,fontWeight:600,padding:"3px 10px",borderRadius:4,
    border:"1px solid rgba(120,160,220,0.3)",background:"rgba(15,25,50,0.85)",
    color:"#9fc3f5",cursor:"pointer",display:"flex",alignItems:"center",
    gap:4,whiteSpace:"nowrap",fontFamily:"inherit"};

  function copyText(){
    const selC = selCargoes&&selCargoes.size>0 ? selCargoes : null;
    const selV2 = selVessels&&selVessels.size>0 ? selVessels : null;
    const activeRows = mode==="cargo"&&selC ? rows.filter(c=>selC.has(c.id)) : mode==="pos"&&selV2 ? rows.filter(v=>selV2.has(v.vessel)) : rows;
    const txt = mode==="pos" ? posToText(activeRows) : cargoToText(activeRows);
    if(!txt) return;
    // execCommand approach — most reliable including mobile/iPad
    const ta = document.createElement("textarea");
    ta.value = txt;
    ta.setAttribute("readonly","");
    ta.style.cssText = "position:fixed;top:0;left:0;width:2px;height:2px;padding:0;border:none;outline:none;background:transparent;";
    document.body.appendChild(ta);
    ta.focus(); ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch(e){}
    document.body.removeChild(ta);
    if(ok){ setCopied(true); setTimeout(()=>setCopied(false),2500); return; }
    // Fallback to clipboard API
    if(navigator.clipboard?.writeText){
      navigator.clipboard.writeText(txt)
        .then(()=>{ setCopied(true); setTimeout(()=>setCopied(false),2500); })
        .catch(()=>{ setCopied(true); setTimeout(()=>setCopied(false),2500); }); // show feedback anyway
      return;
    }
    setCopied(true); setTimeout(()=>setCopied(false),2500);
  }

  if(!rows.length) return null;
  return(
    <div style={{display:"flex",gap:5,alignItems:"center",flexWrap:"wrap"}}>
      <button style={{...btnStyle,borderColor:copied?"rgba(67,233,123,0.5)":undefined,color:copied?"#43e97b":"#9fc3f5"}}
        onClick={copyText} title="Copy fixtures">
        {copied?"✓ Copied!":(mode==="cargo"&&selCargoes&&selCargoes.size>0?"Copy ("+selCargoes.size+")":mode==="pos"&&selVessels&&selVessels.size>0?"Copy ("+selVessels.size+")":"Copy all")}
      </button>
      <button style={{...btnStyle,borderColor:csvCopied?"rgba(67,233,123,0.5)":undefined,color:csvCopied?"#43e97b":"#9fc3f5"}}
        onClick={()=>{
          const activeRows=mode==="cargo"&&selCargoes&&selCargoes.size>0?rows.filter(c=>selCargoes.has(c.id)):rows;
          // Build CSV string same as exportExcel but copy instead of download
          let csvRows;
          if(mode==="pos"){
            csvRows=[["Vessel","Operator","Built","DWT","LOA","Beam","CBM","Open Date","Open Port","Comment","Fuel","Ice Class"],...activeRows.map(v=>[(v.vessel||"").toUpperCase(),(v.operator||"").toUpperCase(),v.built||"",v.dwt||"",v.loa||"",v.beam||"",v.cbm||"",v.date||"",(v.openPort||"").toUpperCase(),v.comment||"",v.spec?.fuel||"",v.spec?.iceClass||""])];
          } else {
            csvRows=[["Vessel","Charterer","Cargo","Qty","Load Port","Disch Port","Laycan","Freight","Status"],...activeRows.map(c=>[c.vessel||"",c.charterer||"",c.cargo||"",c.qty||"",c.load||"",c.disch||"",c.from&&c.to?c.from+" - "+c.to:c.from||c.to||"",c.freight||"",c.status||""])];
          }
          const csv=csvRows.map(row=>row.map(cell=>{const s=String(cell).replace(/"/g,'""');return s.includes(",")||s.includes("\n")||s.includes('"')?`"${s}"`:s;}).join(",")).join("\n");
          if(navigator.clipboard) navigator.clipboard.writeText(csv).catch(()=>{});
          else{const ta=document.createElement("textarea");ta.value=csv;ta.style.cssText="position:fixed;opacity:0;";document.body.appendChild(ta);ta.select();document.execCommand("copy");document.body.removeChild(ta);}
          setCsvCopied(true);setTimeout(()=>setCsvCopied(false),2500);
        }}
        title="Copy as CSV (paste to Excel)">
        {csvCopied?"✓ CSV Copied!":"Copy CSV"}
      </button>
            {mode==="cargo"&&(onExportAll||allFilteredCargoes)&&(
        <button style={{...btnStyle,borderColor:exportCopied?"rgba(67,233,123,0.5)":undefined,color:exportCopied?"#43e97b":exporting?"rgba(250,184,74,0.8)":"#9fc3f5"}}
          onClick={async()=>{
            setExporting(true);
            let exportRows=allFilteredCargoes||cargoes;
            if(onExportAll){try{exportRows=await onExportAll();}catch(e){console.error(e);}}
            const csvRows=[["Vessel","Charterer","Cargo","Qty","Load","Disch","From","To","Freight","Status","Tag","Updated"],...exportRows.map(c=>[c.vessel||"",c.charterer||"",c.cargo||"",c.qty||"",c.load||"",c.disch||"",c.from||"",c.to||"",c.freight||"",c.status||"",c.tag||"",c.updated||""])];
            const csv=csvRows.map(row=>row.map(cell=>{const s=String(cell).replace(/"/g,'""');return s.includes(",")||s.includes("\n")||s.includes('"')?`"${s}"`:s;}).join(",")).join("\n");
            if(navigator.clipboard) navigator.clipboard.writeText(csv).catch(()=>{});
            else{const ta=document.createElement("textarea");ta.value=csv;ta.style.cssText="position:fixed;opacity:0;";document.body.appendChild(ta);ta.select();document.execCommand("copy");document.body.removeChild(ta);}
            setExporting(false);setExportCopied(true);setTimeout(()=>setExportCopied(false),2500);
          }}
          title="Export all matching cargoes from database">
          {exporting?"⟳ Fetching…":exportCopied?"✓ Copied!":"Export all"}
        </button>
      )}
    </div>
  );
}

// ─── Desktop Positions Table ──────────────────────────────────────────────────

// ─── TCE Calculator ───────────────────────────────────────────────────────────

// ─── Fixing Window Historic Chart ─────────────────────────────────────────────

const FW_SEGMENTS = [
  { key:"sub10",  label:"Sub 10k",  color:"#58a6ff", dwt:[0,       10000] },
  { key:"city",   label:"City",     color:"#4ade80", dwt:[10001,   14500] },
  { key:"inter",  label:"Inter",    color:"#f778ba", dwt:[16000,   21000] },
  { key:"flexi",  label:"Flexi",    color:"#ea9a00", dwt:[22001,   28000] },
  { key:"handy",  label:"Handy",    color:"#a78bfa", dwt:[28001,   39000] },
  { key:"mr",     label:"MR",       color:"#22d3ee", dwt:[39001,   60000] },
];

function weekStart(dateStr) {
  const d = new Date(dateStr);
  if (isNaN(d)) return null;
  const day = d.getDay();                       // 0=Sun..6=Sat
  const back = day === 0 ? 6 : day - 1;         // days back to Monday
  const mon = new Date(d.getTime() - back * 86400000);
  return mon.toISOString().slice(0, 10);
}

function fmtWeek(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

function mean(arr) {
  const v = arr.filter(x => x !== null && x !== undefined && isFinite(x));
  return v.length ? v.reduce((a,b) => a+b, 0) / v.length : null;
}

// Keep fixing-window history in memory across Positions tab unmount/remount.
// Keyed by lookback so switching Cargoes <-> Positions does not refetch Supabase.
const FW_HISTORY_CACHE = new Map();

function FixingWindowChart({ vessels = [], tagFilter, filterActive = false, fillHeight = false, externalTable="positions_external" }) {
  const initialCachedRows = FW_HISTORY_CACHE.get(externalTable+":"+14);
  const [rows, setRows] = React.useState(() => initialCachedRows || []);
  const [loading, setLoading] = React.useState(() => !initialCachedRows);
  const [activeSeg, setActiveSeg] = React.useState(new Set(FW_SEGMENTS.map(s => s.key)));
  const [hover, setHover] = React.useState(null);          // {x,y,week,items:[{seg,val}]}
  const [brush, setBrush] = React.useState(null);          // {x0,x1} pixel drag
  const [range, setRange] = React.useState(null);          // {from,to} committed week range
  const [showList, setShowList] = React.useState(false);
  const [excluded, setExcluded] = React.useState(new Set()); // vessel names to drop
  const [lookback, setLookback] = React.useState(14);        // days of history (default 2 weeks)
  const [listSort, setListSort] = React.useState({ key: "vessel", dir: 1 }); // vessel list sort
  const wrapRef = useRef(null);
  const [W, setW] = React.useState(760);
  const [H, setH] = React.useState(200);
  const PAD = { top: 8, right: 16, bottom: 24, left: 40 };

  // Responsive width. Normal/collapsed mode uses a fixed chart height so an
  // expanded parent height can never leak into the collapsed panel. Only expanded
  // mode follows the available parent height.
  useEffect(() => {
    if (!wrapRef.current) return;
    const wrap = wrapRef.current;
    const parent = wrap.parentElement;
    let resizeTimer = null;
    const applySize = () => {
      setW(Math.max(360, wrap.getBoundingClientRect().width));
      if (!fillHeight) {
        setH(196);
        return;
      }
      if (parent) {
        const parentH = parent.getBoundingClientRect().height;
        setH(Math.max(220, Math.floor(parentH - 58)));
      }
    };
    const resize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(applySize, 80);
    };
    applySize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    if (fillHeight && parent) ro.observe(parent);
    return () => { clearTimeout(resizeTimer); ro.disconnect(); };
  }, [fillHeight]);

  // Fetch fixing-window history only when this lookback has not already been
  // loaded during the current app session. The module-level cache survives
  // Positions tab unmount/remount, so Cargoes -> Positions does not refetch.
  useEffect(() => {
    let alive = true;

    const cached = FW_HISTORY_CACHE.get(externalTable+":"+lookback);
    if (cached) {
      setRows(cached);
      setLoading(false);
      return () => { alive = false; };
    }

    (async () => {
      setLoading(true);
      const since = new Date();
      since.setDate(since.getDate() - lookback);
      // positions_external is large (60k+). Supabase caps at 1000/req by default,
      // so paginate ordered by most-recent until we've covered the window.
      const PAGE = 1000;
      let all = [], from = 0, done = false;
      while (!done && alive) {
        const { data, error } = await supabase
          .from(externalTable)
          .select("vessel_name,operator,dwt,open_date,segment,tag,"+(externalTable==="positions_external_copy"?"last_update_spotship:file_date":"last_update_spotship"))
          .gte(externalTable==="positions_external_copy"?"file_date":"last_update_spotship", since.toISOString())
          .not("open_date", "is", null)
          .not("dwt", "is", null)
          .not(externalTable==="positions_external_copy"?"file_date":"last_update_spotship", "is", null)
          .order(externalTable==="positions_external_copy"?"file_date":"last_update_spotship", { ascending: false })
          .range(from, from + PAGE - 1);
        if (error) {
          console.error("FixingWindowChart fetch error:", error);
          if (alive) setLoading(false);
          return;
        }
        all = all.concat(data || []);
        if (!data || data.length < PAGE) done = true;
        else from += PAGE;
        if (from > 80000) done = true; // safety cap
      }
      if (!alive) return;
      FW_HISTORY_CACHE.set(externalTable+":"+lookback, all);
      setRows(all);
      setLoading(false);
    })();

    return () => { alive = false; };
  }, [lookback,externalTable]);

  // DWT lookup from in-memory vessels (fallback) + a set of currently-visible vessel names
  // (so search / tag filtering in the table flows through to the chart)
  const dwtMap = {};
  const visibleNames = new Set();
  (vessels || []).forEach(v => {
    if (v.vessel) {
      visibleNames.add(v.vessel.toUpperCase());
      if (v.dwt) dwtMap[v.vessel.toUpperCase()] = Number(v.dwt);
    }
  });
  const useVisibleFilter = filterActive && (vessels || []).length > 0;

  // Per-row fixing-window computation → keep the raw enriched rows so we can both
  // build the chart AND list the vessels behind it.
  const enriched = [];
  const tagFiltered = tagFilter ? rows.filter(r => r.tag === tagFilter) : rows;
  for (const r of tagFiltered) {
    const nm = (r.vessel_name || "").toUpperCase();
    if (useVisibleFilter && !visibleNames.has(nm)) continue;   // respect table search/tags
    const reportMs = new Date(r.last_update_spotship).getTime();
    const openMs = new Date(r.open_date).getTime();
    if (isNaN(reportMs) || isNaN(openMs)) continue;
    const fw = Math.round((openMs - reportMs) / 86400000);
    if (fw < 0 || fw > 180) continue;                          // forward-only, drop negatives & junk
    const dwt = r.dwt ? Number(r.dwt) : (dwtMap[nm] || null);
    if (!dwt || dwt < 500) continue;
    const seg = FW_SEGMENTS.find(s => dwt >= s.dwt[0] && dwt <= s.dwt[1]);
    if (!seg) continue;
    const wk = weekStart(r.last_update_spotship);
    if (!wk) continue;
    enriched.push({
      vessel: r.vessel_name, operator: r.operator || "", dwt, fw, seg: seg.key,
      week: wk, openDate: r.open_date, updated: r.last_update_spotship,
    });
  }

  // Build weekly averages, honouring committed date range
  const weekMap = {};
  for (const e of enriched) {
    if (excluded.has(e.vessel.toUpperCase())) continue;       // chart excludes deselected
    if (range && (e.week < range.from || e.week > range.to)) continue;
    (weekMap[e.week] = weekMap[e.week] || {});
    (weekMap[e.week][e.seg] = weekMap[e.week][e.seg] || []).push(e.fw);
  }
  const weeks = Object.keys(weekMap).sort();
  const thisMonday = weekStart(new Date().toISOString());
  const chartData = weeks.map((wk, i) => ({
    week: wk,
    label: wk === thisMonday ? "Now" : fmtWeek(wk),
    isLive: wk === thisMonday,
    ...Object.fromEntries(FW_SEGMENTS.map(s => [s.key, mean(weekMap[wk][s.key] || [])])),
  }));

  // vessel count + avg behind the current view
  const inView = enriched.filter(e => activeSeg.has(e.seg) && !excluded.has(e.vessel.toUpperCase()) && (!range || (e.week >= range.from && e.week <= range.to)));
  const vesselCount = new Set(inView.map(e => e.vessel.toUpperCase())).size;
  const avgFW = inView.length ? Math.round(inView.reduce((a, b) => a + b.fw, 0) / inView.length) : null;

  // Scales
  const cW = W - PAD.left - PAD.right;
  const cH = H - PAD.top - PAD.bottom;
  const activeVals = chartData.flatMap(d => FW_SEGMENTS.filter(s => activeSeg.has(s.key)).map(s => d[s.key])).filter(v => v != null);
  const yMin = 0;                                              // never negative
  const yMax = Math.max(15, Math.ceil(Math.max(0, ...activeVals)));
  const yRange = yMax - yMin || 1;
  const xOf = i => chartData.length === 1 ? PAD.left + cW / 2 : PAD.left + (i / (chartData.length - 1)) * cW;
  const yOf = v => PAD.top + cH - ((v - yMin) / yRange) * cH;
  const iFromX = px => {
    if (chartData.length <= 1) return 0;
    const t = (px - PAD.left) / cW;
    return Math.max(0, Math.min(chartData.length - 1, Math.round(t * (chartData.length - 1))));
  };

  // pointer handlers for hover + brush
  const svgX = e => {
    const rect = e.currentTarget.getBoundingClientRect();
    return (e.clientX - rect.left) * (W / rect.width);
  };
  const onMove = e => {
    const px = svgX(e);
    if (brush) { setBrush(b => ({ ...b, x1: px })); return; }
    if (!chartData.length) return;
    const i = iFromX(px);
    const d = chartData[i];
    const items = FW_SEGMENTS.filter(s => activeSeg.has(s.key) && d[s.key] != null)
      .map(s => ({ seg: s, val: d[s.key] }));
    setHover({ x: xOf(i), i, week: d.label, items });
  };
  const onDown = e => { const px = svgX(e); setBrush({ x0: px, x1: px }); setHover(null); };
  const onUp = () => {
    if (brush) {
      const lo = Math.min(brush.x0, brush.x1), hi = Math.max(brush.x0, brush.x1);
      if (hi - lo > 8 && chartData.length) {
        const i0 = iFromX(lo), i1 = iFromX(hi);
        setRange({ from: chartData[i0].week, to: chartData[i1].week });
      }
      setBrush(null);
    }
  };

  const linePath = seg => {
    let d = "", started = false;
    chartData.forEach((row, i) => {
      const v = row[seg.key];
      if (v == null) return;            // skip missing weeks but keep the line going
      const X = xOf(i), Y = yOf(v);
      d += (started ? "L" : "M") + X.toFixed(1) + "," + Y.toFixed(1) + " ";
      started = true;
    });
    return d.trim();
  };

  const AX = "rgba(210,225,245,0.85)";   // brighter axis text

  return (
    <div ref={wrapRef} style={{ background: C.bg2, border: "1px solid " + C.bd, borderRadius: 7, padding: "6px 12px 4px", marginBottom: 4, position: "relative" }}>
      {/* Keep the top row exclusively for segment controls so they never get pushed out. */}
      <div style={{ display:"flex", alignItems:"center", justifyContent:"flex-end", gap:4, marginBottom:1, minHeight:22, whiteSpace:"nowrap", overflow:"hidden" }}>
        <div style={{display:"flex",gap:4,alignItems:"center",flexWrap:"nowrap"}}>
          {FW_SEGMENTS.map(s=>{const on=activeSeg.has(s.key);return <button key={s.key} onClick={(e)=>setActiveSeg(prev=>{if(e.shiftKey){const n=new Set(prev);n.has(s.key)?n.delete(s.key):n.add(s.key);return n.size?n:new Set([s.key]);}return prev.size===1&&prev.has(s.key)?new Set(FW_SEGMENTS.map(x=>x.key)):new Set([s.key]);})} style={{fontSize:10,fontWeight:700,padding:"2px 7px",borderRadius:4,cursor:"pointer",fontFamily:"inherit",border:"1px solid "+(on?s.color:"rgba(88,166,255,0.15)"),background:on?s.color+"22":"transparent",color:on?s.color:"rgba(140,170,210,0.35)",flex:"0 0 auto"}}>{s.label}</button>})}
          <button onClick={()=>setShowList(v=>!v)} style={{fontSize:10,fontWeight:700,padding:"2px 8px",borderRadius:4,cursor:"pointer",fontFamily:"inherit",border:"1px solid rgba(88,166,255,0.25)",background:showList?"rgba(88,166,255,0.12)":"transparent",color:"#79c0ff",flex:"0 0 auto"}}>{showList?"Hide vessels":`Vessels (${vesselCount})`}</button>
        </div>
      </div>
      {loading ? (
        <div style={{ height: H, display: "flex", alignItems: "center", justifyContent: "center", color: C.faint, fontSize: 12 }}>Loading…</div>
      ) : chartData.length === 0 ? (
        <div style={{ height: H, display: "flex", alignItems: "center", justifyContent: "center", color: C.faint, fontSize: 12 }}>No data in range</div>
      ) : (
        <svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} style={{ display: "block", userSelect: "none", cursor: brush ? "ew-resize" : "crosshair" }}
          onMouseMove={onMove} onMouseLeave={() => { setHover(null); }} onMouseDown={onDown} onMouseUp={onUp}>
          {/* gridlines + y labels */}
          {Array.from({ length: 6 }).map((_, i) => {
            const v = yMin + (yRange * i / 5), y = yOf(v);
            return (
              <g key={i}>
                <line x1={PAD.left} y1={y} x2={PAD.left + cW} y2={y} stroke="rgba(58,100,180,0.18)" strokeWidth="1" />
                <text x={PAD.left - 5} y={y + 3} fill={AX} fontSize="10" textAnchor="end">{Math.round(v)}d</text>
              </g>
            );
          })}
          {/* x labels */}
          {chartData.map((d, i) => {
            const show = chartData.length <= 9 || i % Math.ceil(chartData.length / 9) === 0;
            return show ? <text key={i} x={xOf(i)} y={PAD.top + cH + 16} fill={AX} fontSize="10" textAnchor="middle">{d.label}</text> : null;
          })}
          {/* active brush only — committed range no longer shaded (clean zoom view) */}
          {brush && <rect x={Math.min(brush.x0, brush.x1)} y={PAD.top} width={Math.abs(brush.x1 - brush.x0)} height={cH} fill="rgba(88,166,255,0.15)" stroke="rgba(88,166,255,0.4)" />}
          {/* segment lines + dots */}
          {FW_SEGMENTS.filter(s => activeSeg.has(s.key)).map(seg => (
            <g key={seg.key}>
              <path d={linePath(seg)} fill="none" stroke={seg.color} strokeWidth="2" strokeLinejoin="round" />
              {chartData.map((d, i) => d[seg.key] == null ? null : (
                <circle key={i} cx={xOf(i)} cy={yOf(d[seg.key])}
                  r={d.isLive ? 4 : (hover && hover.i === i ? 4 : 2.5)}
                  fill={seg.color}
                  stroke={d.isLive ? "#fff" : "none"} strokeWidth={d.isLive ? 1.5 : 0} />
              ))}
            </g>
          ))}
          {/* hover guide line */}
          {hover && <line x1={hover.x} y1={PAD.top} x2={hover.x} y2={PAD.top + cH} stroke="rgba(120,160,220,0.35)" strokeWidth="1" strokeDasharray="3,3" />}
        </svg>
      )}

      {/* hover tooltip */}
      {hover && hover.items.length > 0 && (
        <div style={{ position: "relative" }}>
          <div style={{ position: "absolute", left: Math.min(Math.max(hover.x, 60), W - 120), top: -H + 6, transform: "translateX(-50%)", background: "#0a1628", border: "1px solid " + C.bd, borderRadius: 6, padding: "6px 8px", pointerEvents: "none", zIndex: 5, boxShadow: "0 6px 20px rgba(0,0,0,0.5)" }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: C.tx, marginBottom: 3 }}>{hover.week}</div>
            {hover.items.map(it => (
              <div key={it.seg.key} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 10 }}>
                <span style={{ width: 8, height: 8, borderRadius: 2, background: it.seg.color }} />
                <span style={{ color: "rgba(180,210,240,0.8)", flex: 1 }}>{it.seg.label}</span>
                <span style={{ color: it.seg.color, fontWeight: 700 }}>{it.val.toFixed(1)}d</span>
              </div>
            ))}
          </div>
        </div>
      )}


      {/* vessel list — fixed overlay anchored below chart (escapes overflow:hidden clipping) */}
            <div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:7,minHeight:20,marginTop:-3,whiteSpace:"nowrap",overflow:"hidden"}}>
        {tagFilter && <span style={{fontSize:10,padding:"1px 6px",borderRadius:4,border:"1px solid rgba(88,166,255,0.3)",color:"#79c0ff",background:"rgba(88,166,255,0.1)"}}>{tagFilter}</span>}
        {avgFW != null && <span style={{fontSize:10,color:"rgba(150,180,220,0.6)"}}>Avg <span style={{color:"#58a6ff",fontWeight:700}}>{avgFW}d</span></span>}
        <span style={{fontSize:10,color:"rgba(150,180,220,0.6)"}}>{vesselCount} vessels</span>
        <span style={{fontSize:10,color:"rgba(120,150,190,0.45)"}}>History:</span>
        <div style={{display:"flex",gap:3,alignItems:"center"}}>
          {[[14,"2w"],[28,"4w"],[56,"8w"],[84,"12w"]].map(([d,l])=>(
            <button key={d} onClick={()=>setLookback(d)} style={{fontSize:9,fontWeight:700,padding:"1px 6px",borderRadius:3,cursor:"pointer",fontFamily:"inherit",border:"1px solid "+(lookback===d?"#58a6ff":"rgba(88,166,255,0.15)"),background:lookback===d?"rgba(88,166,255,0.15)":"transparent",color:lookback===d?"#79c0ff":"rgba(140,170,210,0.5)"}}>{l}</button>
          ))}
        </div>
        {range&&<span style={{fontSize:10,color:"#79c0ff",cursor:"pointer"}} onClick={()=>setRange(null)}>{fmtWeek(range.from)}–{fmtWeek(range.to)} ✕</span>}
      </div>

{showList && (() => {
        const r = wrapRef.current ? wrapRef.current.getBoundingClientRect() : null;
        const left = r ? r.left : 20;
        const top = r ? r.bottom - 2 : 200;
        const width = r ? r.width : 360;
        if (typeof document === "undefined") return null;
        const popupTop = Math.min(top, Math.max(12, window.innerHeight - 360));
        return createPortal(
          <div style={{ position: "fixed", left, top:popupTop, width, zIndex: 10000, background: C.bg2, border: "1px solid " + C.bd, borderRadius: 8, boxShadow: "0 18px 55px rgba(0,0,0,0.75)", maxHeight: 340, overflowY: "auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "6px 10px", borderBottom: "1px solid " + C.bd, position: "sticky", top: 0, background: C.bg2 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: C.tx }}>{vesselCount} in chart{excluded.size > 0 ? ` · ${excluded.size} excluded` : ""}</span>
              <div style={{ display: "flex", gap: 6 }}>
                {excluded.size > 0 && <button onClick={() => setExcluded(new Set())} style={{ fontSize: 10, fontWeight: 700, padding: "2px 8px", borderRadius: 4, cursor: "pointer", fontFamily: "inherit", border: "1px solid rgba(88,166,255,0.25)", background: "transparent", color: "#79c0ff" }}>Clear all</button>}
                <button onClick={() => setShowList(false)} style={{ fontSize: 10, fontWeight: 700, padding: "2px 8px", borderRadius: 4, cursor: "pointer", fontFamily: "inherit", border: "1px solid rgba(88,166,255,0.25)", background: "transparent", color: "#79c0ff" }}>Hide vessels</button>
              </div>
            </div>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
              <thead>
                <tr style={{ position: "sticky", top: 33, background: "#0c1729" }}>
                  {[["",""],["operator","Owner"],["vessel","Vessel"],["dwt","DWT"],["openDate","Open"],["updated","Updated"]].map(([key, h], i) => (
                    <th key={i} onClick={() => key && setListSort(s => ({ key, dir: s.key === key ? -s.dir : 1 }))}
                      style={{ textAlign: i > 2 ? "right" : "left", padding: "5px 8px", fontSize: 9, color: AX, textTransform: "uppercase", letterSpacing: "0.05em", borderBottom: "1px solid " + C.bd, cursor: key ? "pointer" : "default", userSelect: "none" }}>
                      {h}{listSort.key === key && key ? (listSort.dir === 1 ? " ▲" : " ▼") : ""}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from(new Map(enriched
                  .filter(e => activeSeg.has(e.seg) && (!range || (e.week >= range.from && e.week <= range.to)))
                  .map(e => [e.vessel.toUpperCase(), e])).values())
                  .sort((a, b) => {
                    const k = listSort.key;
                    let av = a[k], bv = b[k];
                    if (k === "dwt") { av = Number(av) || 0; bv = Number(bv) || 0; return (av - bv) * listSort.dir; }
                    if (k === "openDate" || k === "updated") { return (new Date(av) - new Date(bv)) * listSort.dir; }
                    return String(av || "").localeCompare(String(bv || "")) * listSort.dir;
                  })
                  .map(e => {
                    const off = excluded.has(e.vessel.toUpperCase());
                    return (
                      <tr key={e.vessel} style={{ opacity: off ? 0.4 : 1, borderBottom: "1px solid rgba(58,100,180,0.08)" }}>
                        <td style={{ padding: "4px 8px" }}>
                          <input type="checkbox" checked={!off} onChange={() => setExcluded(prev => { const n = new Set(prev); const k = e.vessel.toUpperCase(); n.has(k) ? n.delete(k) : n.add(k); return n; })} />
                        </td>
                        <td style={{ padding: "4px 8px", color: "rgba(160,190,230,0.7)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 120 }}>{e.operator}</td>
                        <td style={{ padding: "4px 8px", color: C.tx, fontWeight: 600 }}>{e.vessel}</td>
                        <td style={{ padding: "4px 8px", textAlign: "right", color: "rgba(160,190,230,0.7)" }}>{Math.round(e.dwt).toLocaleString("en-US")}</td>
                        <td style={{ padding: "4px 8px", textAlign: "right", color: "rgba(160,190,230,0.7)" }}>{fmtWeek(e.openDate)}</td>
                        <td style={{ padding: "4px 8px", textAlign: "right", color: "rgba(160,190,230,0.7)" }}>{fmtWeek(e.updated)}</td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>,
          document.body
        );
      })()}
    </div>
  );
}

export { OpeningBreakdown, FixingWindow, FixingWindowChart, ExportPanel };
