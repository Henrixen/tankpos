// Shared registry for sidebar and Settings navigation.
export const NAV_KEY="signal_navigation_config";
export const NAV_CLOUD_KEY="navigation_config";
export const NAV_ITEMS=[
 ["pos","Positions","#58a6ff","🚢"],["poscopy","Positions 2","#43e97b","🚢"],["cargo2","Cargoes","#faa356","🛢"],["fix","Fixing","#c792ea","◎"],["tcv","Time Charter","#fb923c","◷"],
 ["clients","Clients","#a8e6a3","♟"],["matrix","Matrix","#43e97b","⌗"],["projects","Projects","#4fc3f7","◇"],
 ["dash","Dashboard","#43e97b","▦"],["arb","Arb Market","#43e97b","⇄"],["notes","Notes","#f472b6","✎"],["reports","Reports","#6366f1","▤"],["map","Freights | TCE","#10b981","⌁"],
 ["cal","Calendar","#4fc3f7","◫"],["settings","Settings","#94a3b8","⚙"],["fleet","Fleet","#2dd4bf","⚓"],["newbuilds","Newbuilds","#fbbf24","△"]
];
export function navDefault(){return{mode:"classic",collapsed:false,order:NAV_ITEMS.map(x=>x[0]),hidden:[],groups:[
 {id:"market",label:"Market",tabs:["pos","poscopy","cargo2","fix","tcv","matrix","arb"]},{id:"fleetg",label:"Fleet",tabs:["fleet","newbuilds"]},
 {id:"tools",label:"Tools",tabs:["projects","map"]},{id:"reporting",label:"Reporting",tabs:["dash","reports"]},
 {id:"workspace",label:"Workspace",tabs:["clients","notes","cal","settings"]}]};}
export function navNorm(x){
 const d=navDefault(),valid=new Set(NAV_ITEMS.map(x=>x[0]));
 const order=(Array.isArray(x?.order)?x.order:[]).filter(id=>valid.has(id));d.order.forEach(id=>{if(!order.includes(id))order.push(id)});
 if(!Array.isArray(x?.order)||!x.order.includes("poscopy")){order.splice(order.indexOf("poscopy"),1);order.splice(order.indexOf("pos")+1,0,"poscopy");}
 const groups=(Array.isArray(x?.groups)?x.groups:d.groups).map((g,i)=>({id:String(g.id||"g"+i),label:String(g.label||"Menu"),tabs:(g.tabs||[]).filter(id=>valid.has(id))}));
 if(!groups.some(g=>g.tabs.includes("arb"))){const market=groups.find(g=>g.id==="market");if(market)market.tabs.push("arb");}
 if(!groups.some(g=>g.tabs.includes("poscopy"))){const group=groups.find(g=>g.tabs.includes("pos"));if(group)group.tabs.splice(group.tabs.indexOf("pos")+1,0,"poscopy");}
 const used=new Set(groups.flatMap(g=>g.tabs));const missing=order.filter(id=>!used.has(id));if(missing.length){if(!groups.length)groups.push({id:"other",label:"Other",tabs:[]});groups.at(-1).tabs.push(...missing);}
 return{mode:["classic","grouped","sidebar"].includes(x?.mode)?x.mode:"classic",collapsed:!!x?.collapsed,order,hidden:(x?.hidden||[]).filter(id=>valid.has(id)),groups};
}
export function navLoad(){try{return navNorm(JSON.parse(localStorage.getItem(NAV_KEY)||"null"));}catch{return navDefault();}}
