'use strict';
const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const readLocal=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}};
const saveLocal=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));}catch{}};
const FAVORITES='smarthome-light-favorites';
let favorites=readLocal(FAVORITES,[]);
if(!Array.isArray(favorites))favorites=[];
let prefs=readLocal('smarthome-wall-preferences',{});
if(!prefs||typeof prefs!=='object')prefs={};
let devices=[],connected=false,loading=false,layoutBusy=false,layoutReady=false,dragging=false,editLights=false,editClimate=false,lightRoom=prefs.lightRoom||'Oversikt',climateRoom=prefs.climateRoom||'Oversikt',mode=null;
const savePrefs=()=>saveLocal('smarthome-wall-preferences',prefs);
const find=id=>devices.find(d=>d.id===id);
const value=(d,k)=>d?.values?.[k];
const writable=(d,k)=>d?.available!==false&&d?.writable?.includes(k);
const decimal=(n,digits=1)=>Number.isFinite(n)?n.toLocaleString('nb-NO',{maximumFractionDigits:digits,minimumFractionDigits:digits}):'–';
const roomName=d=>d?.zoneName||'Andre rom';
const time=t=>new Intl.DateTimeFormat('nb-NO',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Oslo'}).format(new Date(t));
const calendar=new Intl.DateTimeFormat('nb-NO',{day:'numeric',month:'long',year:'numeric',timeZone:'Europe/Oslo'});
const clockWeekday=new Intl.DateTimeFormat('nb-NO',{weekday:'long',timeZone:'Europe/Oslo'});
function clock(){
  const now=new Date();
  $('clock').textContent=time(now);
  const date=calendar.format(now);
  if($('clock-date').textContent!==date){
    $('clock-date').textContent=date;
    $('clock-day').textContent=clockWeekday.format(now);
  }
}clock();setInterval(clock,1000);
function opt(select,items,placeholder='Velg…',selected=select.value){
  if(document.activeElement===select)return;
  select.replaceChildren(new Option(placeholder,''));
  for(const item of items)select.add(new Option(item.label,item.id));
  select.value=selected;
}
function makeButton(text,handler,label,disabled=false){
  const b=el('button',text);b.type='button';b.disabled=disabled;b.onclick=handler;if(label)b.setAttribute('aria-label',label);return b;
}
const authKey='smarthome-tab-auth-v1';
let dashboardToken='',dashboardUnlocked=false,authChecking=false;
try{dashboardToken=sessionStorage.getItem(authKey)||'';}catch{}
function storeToken(token){dashboardToken=token;try{sessionStorage.setItem(authKey,token);}catch{}}
function focusPin(){
  if(!$('pin-gate').hidden)$('pin-input').focus({preventScroll:true});
}
function lockDashboard(message=''){
  dashboardUnlocked=false;dashboardToken='';try{sessionStorage.removeItem(authKey);}catch{}
  $('app-main').hidden=true;$('pin-gate').hidden=false;setText('pin-status',message);$('pin-input').value='';focusPin();
}
async function validateAuth(){
  if(!dashboardToken||authChecking)return false;
  authChecking=true;
  try{
    const r=await fetch('/api/dashboard-auth',{headers:{'X-Smarthome-Session':dashboardToken},cache:'no-store'});
    if(r.status===401){lockDashboard('Tast PIN for å fortsette.');return false;}
    if(!r.ok)throw Error('Kunne ikke bekrefte sesjonen.');
    const data=await r.json();if(!data.token)throw Error('Ugyldig sesjon.');
    storeToken(data.token);return true;
  }catch(e){if(!dashboardUnlocked)setText('pin-status',e.message);return false;}
  finally{authChecking=false;}
}
async function request(url,options){
  const headers=new Headers(options?.headers||{});
  if(dashboardToken)headers.set('X-Smarthome-Session',dashboardToken);
  const r=await fetch(url,{cache:'no-store',...options,headers});
  let data;try{data=await r.json();}catch{throw Error('Tjenesten svarte ikke.');}
  if(r.status===401&&dashboardUnlocked)void validateAuth();
  if(!r.ok)throw Object.assign(Error(data.error||'Forespørsel feilet.'),{status:r.status});
  return data;
}
const post=(url,body)=>request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
function setText(id,text){$(id).textContent=text;}
function lightStatus(text){const node=$('light-status');node.textContent=text;node.hidden=!text;}
function grouping(list,items,callback,getRoom=roomName,room='Oversikt'){
  const groups=new Map();
  for(const item of items){const name=getRoom(item);if(room!=='Oversikt'&&room!==name)continue;if(!groups.has(name))groups.set(name,[]);groups.get(name).push(item);}
  for(const [name,rows] of groups){list.append(el('h3',name,'room-heading'));for(const item of rows)list.append(callback(item));}
  return groups.size;
}
function renderRoomTabs(id,names,selected,onChange){
  const list=$(id),rooms=['Oversikt',...new Set(names.filter(Boolean))];
  const signature=JSON.stringify([rooms,selected]);
  if(list.dataset.signature===signature)return;
  list.dataset.signature=signature;list.replaceChildren();
  for(const name of rooms){const b=makeButton(name==='Oversikt'?'Alle':name,()=>onChange(name),'Velg '+name);b.setAttribute('aria-pressed',name===selected);list.append(b);}
}
function sliderPaint(input,color){input.style.setProperty('--fill',color);input.style.setProperty('--level',input.value+'%');}
function bindSlider(input,paint,commit){
  input.onpointerdown=()=>{dragging=true;};
  input.onpointerup=()=>{dragging=false;};
  input.onpointercancel=()=>{dragging=false;};
  input.oninput=paint;
  input.onchange=()=>{dragging=false;commit(Number(input.value));};
}
// State commands are coalesced per capability and sent serially per device.
// Optimistic values survive an older polling response until the write is confirmed.
const commandQueues=new Map();
const optimistic=new Map();
let commandRevision=0,confirmTimer,commandErrorUntil=0;
const capabilityKey=(id,capability)=>id+'|'+capability;
const momentary=capability=>['speaker_next','speaker_prev'].includes(capability);
const controlParts=new Map();
function paintDevice(id){
  const d=find(id),parts=controlParts.get(id)||{};
  if(parts.light){
    const {power,slider,output}=parts.light,on=value(d,'onoff'),level=value(d,'dim');
    power.setAttribute('aria-pressed',on===true);
    if(slider&&Number.isFinite(level)){
      slider.value=Math.round(level*100);output.textContent=slider.value+' %';
      sliderPaint(slider,on?'#ffbf69':'#a7a4a4');
    }
  }
  if(parts.climate){
    const {target,minus,plus,min,max,step}=parts.climate,v=value(d,'target_temperature');
    target.textContent=decimal(v)+'°';
    const enabled=connected&&writable(d,'target_temperature')&&Number.isFinite(v);
    minus.disabled=!enabled||v-step<min-1e-8;plus.disabled=!enabled||v+step>max+1e-8;
  }
}
function scheduleConfirmation(delay=300){
  clearTimeout(confirmTimer);
  confirmTimer=setTimeout(()=>{if(loading||dragging){scheduleConfirmation(600);return;}void loadHomey();},delay);
}
function command(id,capability,v,lighting=false){
  if(!connected)return;
  const device=find(id);
  if(!device)return;
  const key=capabilityKey(id,capability),edge=momentary(capability)||/^Sonos Spilleliste\s*-/i.test(device.name);
  const revision=++commandRevision;
  if(!edge){
    const previous=optimistic.get(key);
    optimistic.set(key,{id,capability,value:v,revision,confirmed:previous?previous.confirmed:value(device,capability),ack:0});
    device.values[capability]=v;paintDevice(id);
  }
  let queue=commandQueues.get(id);
  if(!queue){queue={items:[],running:false,timer:null};commandQueues.set(id,queue);}
  // A rapid succession of setpoint/dimmer adjustments only needs its latest unsent value.
  const item={id,capability,value:v,lighting,key,revision,edge};
  if(!edge&&queue.items.at(-1)?.key===key&&!queue.items.at(-1).edge)queue.items[queue.items.length-1]=item;
  else queue.items.push(item);
  if(!queue.running){
    clearTimeout(queue.timer);
    queue.timer=setTimeout(()=>drainCommands(id,queue),edge?0:80);
  }
}
async function drainCommands(id,queue){
  if(queue.running)return;
  queue.running=true;
  try{
    while(queue.items.length){
      const item=queue.items.shift();
      try{
        await post(item.lighting?'/api/homey-light':'/api/homey-control',{id:item.id,capability:item.capability,value:item.value});
        const state=optimistic.get(item.key);
        if(!item.edge&&state){
          state.confirmed=item.value;
          if(state.revision===item.revision){state.ack=++commandRevision;state.confirmedAt=Date.now();}
        }
      }catch(e){
        const state=optimistic.get(item.key);
        if(!item.edge&&state?.revision===item.revision){
          const device=find(id);
          if(device?.values)device.values[item.capability]=state.confirmed;
          optimistic.delete(item.key);paintDevice(id);
        }
        commandErrorUntil=Date.now()+7000;lightStatus(e.message||'Kommando kunne ikke utføres.');
      }
    }
  }finally{queue.running=false;commandQueues.delete(id);scheduleConfirmation();}
}
function mergeCommandState(incoming,pollRevision){
  for(const [key,state] of optimistic){
    const device=incoming.find(d=>d.id===state.id);
    if(!device?.values){if(state.ack&&Date.now()-state.confirmedAt>3000)optimistic.delete(key);continue;}
    const reported=value(device,state.capability);
    if(state.ack&&pollRevision>=state.ack&&(reported===state.value||Date.now()-state.confirmedAt>3000)){
      optimistic.delete(key);continue;
    }
    device.values[state.capability]=state.value;
  }
  return incoming;
}
function lightCandidates(){return devices.filter(d=>d.deviceClass==='light'&&d.writable?.includes('onoff')).sort((a,b)=>a.name.localeCompare(b.name,'nb'));}
function favoriteRoom(f){return f.room==='Oversikt'?roomName(find(f.id)):f.room;}
function sizeLightList(){
  const list=$('lightList'),rows=list.querySelectorAll('.light');
  const fourth=rows[3];
  const limit=fourth&&rows.length>4&&list.clientWidth
    ? Math.ceil(fourth.getBoundingClientRect().bottom-list.getBoundingClientRect().top+list.scrollTop)
    : 0;
  list.style.maxBlockSize=limit?limit+'px':'';
}
window.addEventListener('resize',sizeLightList);
function renderLights(){
  const list=$('lightList'), scrollTop=list.scrollTop;list.replaceChildren();for(const parts of controlParts.values())delete parts.light;
  $('light-picker').hidden=!editLights;
  const eligible=lightCandidates().filter(d=>!favorites.some(f=>f.id===d.id));
  opt($('light-select'),eligible.map(d=>({id:d.id,label:roomName(d)+' · '+d.name})), 'Velg lys…');
  const names=favorites.map(favoriteRoom);
  if(lightRoom!=='Oversikt'&&!names.includes(lightRoom)&&connected)lightRoom='Oversikt';
  renderRoomTabs('light-rooms',names,lightRoom,name=>{lightRoom=name;prefs.lightRoom=name;savePrefs();renderLights();});
  const count=grouping(list,favorites,f=>{
    const d=find(f.id), name=d?.name||f.id,on=value(d,'onoff'),level=value(d,'dim');
    const item=el('div',undefined,'light');
    const label=el('div',undefined,'light-name');const lamp=icon(/downlight|spot/i.test(name)?'downlight':/spise|pendel|bord/i.test(name)?'lamp':'light-glow');lamp.classList.add('device-icon');label.append(lamp,el('span',name));
    const output=el('output',Number.isFinite(level)?Math.round(level*100)+' %':'');label.append(output);
    const power=makeButton('⏻',()=>command(f.id,'onoff',!value(find(f.id),'onoff'),true),'Av/på '+name,!connected||typeof on!=='boolean'||!writable(d,'onoff'));power.className='power-button';putIcon(power,'power');power.setAttribute('aria-pressed',on===true);
    item.append(label,power);
    const parts=controlParts.get(f.id)||{};parts.light={power,output};controlParts.set(f.id,parts);
    if(Number.isFinite(level)){
      const slider=el('input');slider.type='range';slider.min=0;slider.max=100;slider.value=Math.round(level*100);slider.className='fader light-vol';slider.disabled=!connected||!writable(d,'dim');slider.setAttribute('aria-label','Dimmenivå '+name);
      const paint=()=>{output.textContent=slider.value+' %';sliderPaint(slider,value(find(f.id),'onoff')?'#ffbf69':'#a7a4a4');};
      bindSlider(slider,paint,n=>command(f.id,'dim',n/100,true));paint();item.append(slider);parts.light.slider=slider;
    }
    if(editLights){const remove=makeButton('Fjern',()=>changeFavorite('remove',f),'Fjern '+name,layoutBusy);remove.className='remove';item.append(remove);}
    return item;
  },favoriteRoom,lightRoom);
  if(!count)list.append(el('small',connected?'Trykk ⚙ for å legge til lys.':'Koble til Homey for lysstyring.'));
  sizeLightList();list.scrollTop=scrollTop;
}
async function syncFavorites(){
  if(layoutBusy||dragging)return;
  layoutBusy=true;
  try{
    let data=await request('/api/dashboard-layout');
    if(data.favorites===null)data=await post('/api/dashboard-layout',{action:'init',favorites:favorites.filter(f=>find(f.id))});
    if(!Array.isArray(data.favorites))throw Error('Ugyldig oppsett.');
    const changed=JSON.stringify(favorites)!==JSON.stringify(data.favorites);
    favorites=data.favorites;saveLocal(FAVORITES,favorites);layoutReady=true;
    setText('layout-status','Oppsett synkronisert med Supabase');
    if(changed&&!dragging)renderLights();
  }catch(e){setText('layout-status',e.message+' · lokalt oppsett beholdt');}
  finally{layoutBusy=false;}
}
async function changeFavorite(action,f){
  if(layoutBusy){lightStatus('Vent på synkronisering…');return;}
  if(!layoutReady){favorites=action==='add'?[...favorites,f]:favorites.filter(x=>!(x.id===f.id&&x.room===f.room));saveLocal(FAVORITES,favorites);renderLights();return;}
  layoutBusy=true;
  try{const data=await post('/api/dashboard-layout',{action,favorites:[f]});if(!Array.isArray(data.favorites))throw Error('Ugyldig oppsett.');favorites=data.favorites;saveLocal(FAVORITES,favorites);setText('layout-status','Oppsett synkronisert med Supabase');}
  catch(e){lightStatus(e.message);}
  finally{layoutBusy=false;renderLights();}
}
$('edit-lights').onclick=()=>{editLights=!editLights;$('edit-lights').setAttribute('aria-expanded',editLights);renderLights();};
$('add-light').onclick=()=>{const id=$('light-select').value;if(connected&&lightCandidates().some(d=>d.id===id)&&!favorites.some(f=>f.id===id))void changeFavorite('add',{id,room:'Oversikt'});};
function isHeating(device){
  return Object.entries(device.values||{}).some(([key,state])=>{
    const capability=key.split('.')[0].toLowerCase();
    if(['displayheating','display_heating','heating','thermostat_heating','is_heating'].includes(capability))
      return state===true||state===1||['heating','on','true','heat','active'].includes(String(state).toLowerCase());
    return ['thermostat_state','thermostat_operating_state','hvac_action'].includes(capability)
      && ['heating','heat'].includes(String(state).toLowerCase());
  });
}
function renderClimate(){
  const list=$('climate-list');list.replaceChildren();for(const parts of controlParts.values())delete parts.climate;
  const candidates=devices.filter(d=>Number.isFinite(value(d,'target_temperature'))).sort((a,b)=>a.name.localeCompare(b.name,'nb'));
  const selected=Array.isArray(prefs.climate)?prefs.climate:null;
  const chosen=selected?candidates.filter(d=>selected.includes(d.id)):candidates.slice(0,4);
  $('climate-picker').hidden=!editClimate;
  opt($('climate-select'),candidates.filter(d=>!chosen.some(c=>c.id===d.id)).map(d=>({id:d.id,label:roomName(d)+' · '+d.name})), 'Velg termostat…');
  const names=chosen.map(roomName);
  if(climateRoom!=='Oversikt'&&!names.includes(climateRoom)&&connected)climateRoom='Oversikt';
  renderRoomTabs('climate-rooms',names,climateRoom,name=>{climateRoom=name;prefs.climateRoom=name;savePrefs();renderClimate();});
  const visible=chosen.filter(device=>climateRoom==='Oversikt'||roomName(device)===climateRoom);
  for(const d of visible){
    const section=el('div'), target=value(d,'target_temperature'), measured=value(d,'measure_temperature');
    const heating=connected&&d.available!==false&&isHeating(d);
    section.className=heating?'thermo-entry is-heating':'thermo-entry';
    const heading=el('div',undefined,'thermo-heading');
    const room=el('h3',roomName(d));
    room.title=d.name;
    heading.append(room);
    if(heating)heading.append(el('small','Varmer','heat-state'));
    section.append(heading);
    const row=el('div',undefined,'thermo');
    const measuredBox=el('div');measuredBox.append(el('b',decimal(measured)+'°'),el('small','Temp nå'));
    const targetBox=el('div');targetBox.append(el('b',decimal(target)+'°'),el('small','Ønsket temp'));
    const cap=d.limits?.target_temperature||{},step=Number(cap.step)||.5,min=Math.max(5,cap.min??5),max=Math.min(35,cap.max??35);
    const next=delta=>Math.max(min,Math.min(max,Math.round((value(find(d.id),'target_temperature')+delta)*100)/100));
    const disabled=!connected||!writable(d,'target_temperature');
    const minus=makeButton('−',()=>command(d.id,'target_temperature',next(-step)),'Senk '+d.name,disabled||target-step<min-1e-8);
    const plus=makeButton('+',()=>command(d.id,'target_temperature',next(step)),'Øk '+d.name,disabled||target+step>max+1e-8);
    minus.className='thermo-minus';plus.className='thermo-plus';row.append(measuredBox,targetBox,minus,plus);
    const parts=controlParts.get(d.id)||{};parts.climate={target:targetBox.querySelector('b'),minus,plus,min,max,step};controlParts.set(d.id,parts);
    section.append(row);
    if(editClimate)section.append(makeButton('Fjern',()=>{prefs.climate=chosen.filter(x=>x.id!==d.id).map(x=>x.id);savePrefs();renderClimate();},'Fjern '+d.name));
    list.append(section);
  }
  if(!visible.length)list.append(el('small','Ingen valgte termostater.'));
}
$('edit-climate').onclick=()=>{editClimate=!editClimate;$('edit-climate').setAttribute('aria-expanded',editClimate);renderClimate();};
$('add-climate').onclick=()=>{const id=$('climate-select').value;if(!id)return;const defaultIds=devices.filter(d=>Number.isFinite(value(d,'target_temperature'))).sort((a,b)=>a.name.localeCompare(b.name,'nb')).slice(0,4).map(d=>d.id);prefs.climate=[...new Set([...(prefs.climate||defaultIds),id])];savePrefs();renderClimate();};
const sonosApi='/api/sonos-favorites';
let sonos={groups:[],favorites:[],playlists:[],connected:false};
let sonosGroup='', sonosDetails={},sonosLoading=false,sonosBusy=false,sonosVolumeEditing=false;
let sonosDetailRequest=0,sonosLibraryAt=0,sonosMessage='';
let sonosRoom='', sonosSelection=null, sonosConfirmUntil=0, sonosMutation=0, sonosReloadPending=false;
const activeSonosGroup=()=>sonos.groups.find(item=>item.id===sonosGroup);
const roomGroup=id=>sonos.groups.find(group=>group.playerIds?.includes(id));
function selectSonosRoom(player){
  sonosRoom=player.id;
  prefs.sonosRoomName=player.name;
  savePrefs();
  sonosGroup=roomGroup(player.id)?.id||player.id;
  sonosDetails={};
  sonosConfirmUntil=0;
  renderSonos();
  void loadSonosGroup();
}
function showSonosStatus(message){
  sonosMessage=message;
  const status=$('sonos-favorite-status');
  status.textContent=message;
  status.hidden=!message;
}
function renderSonos(){
  const group=activeSonosGroup();
  const rooms=sonos.players?.length?sonos.players.filter(player=>roomGroup(player.id)):sonos.groups;
  const sorted=[...rooms].sort((a,b)=>a.name.localeCompare(b.name,'nb')||a.id.localeCompare(b.id));
  const selected=sonosSelection||new Set(group?.playerIds?.length?group.playerIds:[sonosGroup]);
  const tabs=$('speakers'), signature=JSON.stringify([sorted,sorted.map(room=>selected.has(room.id)),sonosSelection!==null]);
  if(tabs.dataset.signature!==signature){
    tabs.dataset.signature=signature;
    tabs.replaceChildren(...sorted.map(room=>{
      const button=makeButton(room.name,()=>{
        if(sonosBusy)return;
        if(sonosSelection){
          if(sonosSelection.has(room.id))sonosSelection.delete(room.id);
          else sonosSelection.add(room.id);
          renderSonos();
        }else selectSonosRoom(room);
      },room.name);
      button.setAttribute('aria-pressed',selected.has(room.id));
      button.prepend(icon('speaker'));
      return button;
    }));
  }
  $('sonos-group-edit').hidden=!sonos.connected||sorted.length<2;
  $('sonos-group-edit').disabled=sonosBusy||!group;
  setText('sonos-group-edit',sonosSelection?'Avbryt':'Grupper rom');
  $('sonos-group-save').hidden=!sonosSelection;
  $('sonos-group-save').disabled=sonosBusy||!sonosSelection?.size;
  const enabled=Boolean(sonos.connected&&group);
  const playing=sonosDetails.playing??group?.playing;
  $('sonos-connect').hidden=sonos.configured===false||(sonos.connected&&!sonos.reauth);
  setText('track',sonosDetails.track||(playing?'Spiller':'Ingen avspilling'));
  setText('artist',sonosDetails.artist||group?.name||'Velg Sonos-rom');
  putIcon($('play'),playing?'pause':'play');
  $('music').classList.toggle('is-playing',Boolean(playing));
  $('music').classList.toggle('is-commanding',sonosBusy);
  for(const control of ['play','prev','next','volume'])$(control).disabled=!enabled||sonosBusy;
  $('volume').disabled ||= !Number.isFinite(sonosDetails.volume)||sonosDetails.volumeFixed;
  $('volume-down').disabled=$('volume').disabled||sonosDetails.volume<=0;
  $('volume-up').disabled=$('volume').disabled||sonosDetails.volume>=100;
  if(!sonosVolumeEditing){
    $('volume').value=sonosDetails.volume??0;
    sliderPaint($('volume'),'#c9a5ff');
    setText('volume-value',Number.isFinite(sonosDetails.volume)?sonosDetails.volume+' %':'–');
  }
  const options=[
    ...sonos.favorites.map(item=>({id:'favorite:'+item.id,label:'★ '+item.name})),
    ...sonos.playlists.map(item=>({id:'playlist:'+item.id,label:item.name}))
  ];
  const picker=$('playlist');
  const librarySignature=JSON.stringify(options);
  if(picker.dataset.signature!==librarySignature&&document.activeElement!==picker){
    opt(picker,options,'Favoritt eller spilleliste …');
    picker.dataset.signature=librarySignature;
  }
  $('play-list').disabled=!enabled||sonosBusy||!picker.value;
}
async function loadSonosGroup(){
  if(!sonos.connected||!sonosGroup||sonosBusy)return;
  const current=sonosGroup,sequence=++sonosDetailRequest;
  try{
    const details=await request(sonosApi+'?groupId='+encodeURIComponent(current));
    if(current===sonosGroup&&sequence===sonosDetailRequest&&dashboardUnlocked){
      if(Date.now()<sonosConfirmUntil){
        details.playing=sonosDetails.playing??details.playing;
        details.volume=sonosDetails.volume??details.volume;
      }
      sonosDetails=details;
      renderSonos();
    }
  }catch(e){if(current===sonosGroup&&sequence===sonosDetailRequest)showSonosStatus(e.message);}
}
async function loadSonos(forceLibrary=false){
  if(!dashboardUnlocked||sonosBusy)return;
  if(sonosLoading){sonosReloadPending=true;return;}
  sonosLoading=true;
  const mutation=sonosMutation;
  const library=forceLibrary||Date.now()-sonosLibraryAt>180000;
  try{
    const data=await request(sonosApi+(library?'?library=1':''));
    if(!dashboardUnlocked||sonosBusy||mutation!==sonosMutation)return;
    if(!data.connected){
      sonos={...data,groups:[],favorites:[],playlists:[]};
      sonosDetails={};sonosGroup='';
      if(!sonosMessage||!data.configured)showSonosStatus(data.configured?'Koble til Sonos for å hente favoritter.':'Sonos-integrasjonen må konfigureres i Vercel.');
    }else{
      sonos={...sonos,...data,reauth:false};
      if(Array.isArray(data.favorites)&&Array.isArray(data.playlists))sonosLibraryAt=Date.now();
      const room=sonos.players?.find(item=>item.id===sonosRoom&&roomGroup(item.id))||
        sonos.players?.find(item=>item.name===prefs.sonosRoomName&&roomGroup(item.id));
      const next=roomGroup(room?.id)?.id||activeSonosGroup()?.id||
        sonos.groups.find(group=>group.name===prefs.sonosRoomName)?.id||
        [...sonos.groups].sort((a,b)=>a.name.localeCompare(b.name,'nb'))[0]?.id||'';
      sonosRoom=room?.id||sonos.groups.find(group=>group.id===next)?.playerIds?.[0]||'';
      if(sonosGroup!==next){
        sonosGroup=next;
        sonosDetails={};
        sonosConfirmUntil=0;
      }
      showSonosStatus(data.notice||'');
    }
    renderSonos();
    await loadSonosGroup();
  }catch(e){
    if(mutation!==sonosMutation)return;
    if(e.status===409){
      sonos={...sonos,connected:false,reauth:true,groups:[]};
      sonosDetails={};
      renderSonos();
    }
    showSonosStatus(e.message);
  }finally{
    sonosLoading=false;
    if(sonosReloadPending){
      sonosReloadPending=false;
      void loadSonos();
    }
  }
}
async function sonosCommand(action,value){
  if(!sonosGroup||!sonos.connected||sonosBusy)return;
  sonosBusy=true;
  ++sonosMutation;
  ++sonosDetailRequest;
  const previous=sonosDetails;
  sonosDetails={...previous};
  if(action==='play'||action==='pause'||action==='favorite'||action==='playlist')sonosDetails.playing=action!=='pause';
  if(action==='volume')sonosDetails.volume=value;
  renderSonos();
  try{
    const result=await post(sonosApi,{action,groupId:sonosGroup,value});
    if(!result.ok)throw Error('Sonos er frakoblet.');
    sonosConfirmUntil=Date.now()+1300;
    showSonosStatus('');
  }catch(e){
    sonosDetails=previous;
    sonosConfirmUntil=0;
    showSonosStatus(e.message);
  }finally{
    sonosBusy=false;
    renderSonos();
    window.setTimeout(()=>void loadSonos(),1400);
  }
}
$('sonos-group-edit').onclick=()=>{
  sonosSelection=sonosSelection?null:new Set(activeSonosGroup()?.playerIds||[]);
  renderSonos();
};
$('sonos-group-save').onclick=async()=>{
  if(sonosBusy||!sonosSelection?.size)return;
  const playerIds=[...sonosSelection];
  sonosBusy=true;
  ++sonosMutation;
  ++sonosDetailRequest;
  renderSonos();
  try{
    const result=await post(sonosApi,{action:'group',groupId:sonosGroup,playerIds});
    if(!result.ok)throw Error('Sonos er frakoblet.');
    sonosRoom=playerIds.includes(sonosRoom)?sonosRoom:playerIds[0];
    prefs.sonosRoomName=sonos.players.find(player=>player.id===sonosRoom)?.name;
    savePrefs();
    sonosSelection=null;
    sonosGroup=result.group?.id||'';
    sonosDetails={};
    sonosConfirmUntil=0;
    showSonosStatus('');
  }catch(e){showSonosStatus(e.message);}
  finally{
    sonosBusy=false;
    renderSonos();
    void loadSonos();
  }
};
$('sonos-connect').onclick=async()=>{
  const button=$('sonos-connect');
  button.disabled=true;
  try{
    const result=await post(sonosApi,{action:'authorize'});
    const url=new URL(result.url);
    if(url.origin!=='https://api.sonos.com')throw Error('Ugyldig Sonos-innlogging.');
    location.assign(url.href);
  }catch(e){showSonosStatus(e.message);button.disabled=false;}
};
$('volume-down').onclick=()=>void sonosCommand('volume',Math.max(0,sonosDetails.volume-1));
$('volume-up').onclick=()=>void sonosCommand('volume',Math.min(100,sonosDetails.volume+1));
$('play').onclick=()=>void sonosCommand((sonosDetails.playing??sonos.groups.find(group=>group.id===sonosGroup)?.playing)?'pause':'play');
$('prev').onclick=()=>void sonosCommand('previous');
$('next').onclick=()=>void sonosCommand('next');
$('volume').onpointerdown=()=>{sonosVolumeEditing=true;};
$('volume').onpointercancel=()=>{sonosVolumeEditing=false;};
$('volume').onpointerup=()=>{sonosVolumeEditing=false;};
$('volume').oninput=()=>{
  sliderPaint($('volume'),'#c9a5ff');
  setText('volume-value',$('volume').value+' %');
};
$('volume').onchange=()=>{
  sonosVolumeEditing=false;
  void sonosCommand('volume',Number($('volume').value));
};
$('playlist').onchange=()=>{$('play-list').disabled=!sonos.connected||sonosBusy||!$('playlist').value;};
$('play-list').onclick=()=>{
  const selected=$('playlist').value;
  const colon=selected.indexOf(':');
  if(colon>0)void sonosCommand(selected.slice(0,colon),selected.slice(colon+1));
};
function measuredWatts(device){
  const values=device?.values||{};
  const keys=Object.keys(values);
  const toWatts=key=>{
    const raw=values[key];
    const number=typeof raw==='number'?raw:typeof raw==='string'&&raw.trim()?Number(raw.trim().replace(',','.')):NaN;
    return Number.isFinite(number)?number*(device.units?.[key]?.toLowerCase()==='kw'?1000:1):null;
  };
  for(const pattern of [/^measure_power$/i,/^measure_power[._]/i,/^(instantaneous[._]?power|power[._]?now|current[._]?power|power)$/i]){
    for(const key of keys.filter(key=>pattern.test(key))){
      const watts=toWatts(key);
      if(watts!==null)return watts;
    }
  }
  const liveKeys=keys.filter(key=>/^(w|kw)$/i.test(device.units?.[key]||'')&&
    !/forecast|average|peak|max|min|target|limit|budget/i.test(key));
  if(liveKeys.length===1)return toWatts(liveKeys[0]);
  return null;
}
function mainPowerDevice(){
  return find(prefs.power)||devices.find(device=>/tibber pulse/i.test(device.name)&&Number.isFinite(measuredWatts(device)));
}
function powerCandidates() {
  const mainId=mainPowerDevice()?.id;
  return devices.filter(d=>d.id!==mainId && (d.capabilities?.some(key=>/^measure_power(?:[._]|$)/.test(key)) || Number.isFinite(measuredWatts(d))));
}
function selectedPowerIds() {
  return Array.isArray(prefs.powerConsumers) ? new Set(prefs.powerConsumers) : new Set(powerCandidates().map(d=>d.id));
}
function rankedPower(candidates, selection) {
  return candidates.filter(d=>selection.has(d.id)&&d.available!==false&&Number.isFinite(measuredWatts(d))&&measuredWatts(d)>0)
    .sort((a,b)=>measuredWatts(b)-measuredWatts(a)||a.name.localeCompare(b.name,'nb'));
}
function priceCapability(device, names){
  for(const [id,raw] of Object.entries(device?.values||{})){
    const capability=id.replace(/[^a-z0-9]/gi,'').toLowerCase();
    if(!names.includes(capability))continue;
    const number=typeof raw==='number'?raw:typeof raw==='string'&&raw.trim()?Number(raw.trim().replace(',','.')):NaN;
    if(Number.isFinite(number))return number;
  }
  return null;
}
let no1Prices=new Map(), no1RequestedAt=0;
async function loadNo1Prices(){
  if(!dashboardUnlocked||Date.now()-no1RequestedAt<300000)return;
  no1RequestedAt=Date.now();
  try{
    const {hours}=await request('/api/homey-devices?view=no1-prices');
    no1Prices=new Map(hours);
    renderPowerPrices();
  }catch{
    no1Prices=new Map();
  }
}
function renderPowerPrices(){
  const price=connected&&devices.find(device=>device.name?.trim().toLowerCase()==='no_norway_1');
  const grid=connected&&devices.find(device=>device.name?.trim().toLowerCase()==='strømregning');
  const gridTariff=priceCapability(grid,['gridpriceinclmeter','gridpriceincmeter']);
  const start=Math.floor(Date.now()/3600000)*3600000;
  let usesNo1=false, usesHomey=false, needsPrices=false;
  const rows=Array.from({length:7},(_,index)=>{
    const hour=start+index*3600000;
    const homeySpot=priceCapability(price,['priceh'+index+'meter','priceh'+index]);
    const no1Spot=no1Prices.get(hour);
    if(homeySpot===null)needsPrices=true;
    if(homeySpot!==null)usesHomey=true;
    else if(Number.isFinite(no1Spot))usesNo1=true;
    const spot=homeySpot??no1Spot;
    return {hour:time(hour),current:index===0,
      ore:Number.isFinite(spot)?(spot*1.25+(gridTariff??0))*100:null};
  });
  if(needsPrices)void loadNo1Prices();
  const points=rows.filter(row=>row.ore!==null);
  const chart=$('power-price-chart'),hours=$('power-price-hours');
  $('price-plot').hidden=!points.length;
  chart.replaceChildren();hours.replaceChildren();
  setText('power-price-source',points.length?(gridTariff===null?'Spot + mva':'Spot + mva + nettleie'):'');
  $('power-no1-source').hidden=!usesNo1;
  setText('power-price-status',points.length?(usesHomey&&usesNo1?'Delvis fra Homey.':''):'Ingen spotpriser tilgjengelig akkurat nå.');
  if(!points.length)return;
  const values=points.map(row=>row.ore), minimum=Math.min(...values),maximum=Math.max(...values);
  const pad=Math.max(1,(maximum-minimum)*.13),low=minimum-pad,high=maximum+pad;
  const x=index=>58+index*422/6;
  const y=ore=>10+(high-ore)*93/(high-low);
  function svg(tag,attributes,text){
    const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [key,value] of Object.entries(attributes))node.setAttribute(key,String(value));
    if(text!==undefined)node.textContent=text;
    return node;
  }
  const gradient=svg('linearGradient',{id:'price-area',x2:'0%',y2:'100%'});
  gradient.append(svg('stop',{offset:'0%', 'stop-color':'#93c5ff','stop-opacity':.43}),
    svg('stop',{offset:'100%', 'stop-color':'#93c5ff','stop-opacity':.02}));
  const defs=svg('defs',{});defs.append(gradient);chart.append(defs);
  for(let index=0;index<3;index++){
    const value=high-(high-low)*index/2, top=y(value);
    chart.append(svg('line',{x1:58,x2:480,y1:top,y2:top,class:'price-grid'}),
      svg('text',{x:52,y:top+4,'text-anchor':'end',class:'price-axis'},decimal(value,1)));
  }
  chart.append(svg('line',{x1:58,x2:58,y1:10,y2:103,class:'price-now-marker'}));
  const segments=[];
  let segment=[];
  rows.forEach((row,index)=>{
    if(row.ore===null){if(segment.length)segments.push(segment);segment=[];return;}
    segment.push([x(index),y(row.ore)]);
  });
  if(segment.length)segments.push(segment);
  for(const line of segments){
    const path=line.slice(1).reduce((curve,[nextX,nextY],index)=>{
      const [previousX,previousY]=line[index], middle=(previousX+nextX)/2;
      return curve+' C'+middle+','+previousY+' '+middle+','+nextY+' '+nextX+','+nextY;
    },'M'+line[0].join(','));
    if(line.length>1)chart.append(
      svg('path',{d:path+' V103 H'+line[0][0]+' Z',fill:'url(#price-area)'}),
      svg('path',{d:path,class:'price-line'}));
    else chart.append(svg('circle',{cx:line[0][0],cy:line[0][1],r:3,class:'price-point'}));
  }
  chart.setAttribute('aria-label','Øre/kWh. '+rows.map(row=>row.hour+' '+(row.ore===null?'mangler':decimal(row.ore,1))).join(', '));
  for(const row of rows){
    const label=el('span',row.current?'Nå':row.hour);
    label.title=row.hour+' · '+(row.ore===null?'Mangler pris':decimal(row.ore,1)+' øre/kWh');
    hours.append(label);
  }
}
function renderEnergy(){
  const selected=mainPowerDevice();
  const measured=measuredWatts(selected);
  const watts=connected&&selected?.available!==false&&Number.isFinite(measured)?measured:null;
  const today=value(find(prefs.today),'meter_power');
  const level=watts===null?0:Math.max(0,Math.min(100,watts/200));
  for(const id of ['power-arc','power-mask-fill'])$(id).style.strokeDashoffset=String(100-level);
  $('power-arc').style.visibility=level>0?'':'hidden';
  $('power-sweep').classList.toggle('is-flowing',level>0);
  setText('power-now',watts===null?'– kW':decimal(watts/1000,2)+' kW');
  renderPowerPrices();
  setText('energy-today',connected&&Number.isFinite(today)?decimal(today)+' kWh':'– kWh');
  setText('power-label',selected?.name||'Velg hovedmåler i innstillinger');
  const list=$('power-list');list.replaceChildren();
  const ranking=connected?rankedPower(powerCandidates(),selectedPowerIds()).slice(0,5):[];
  list.classList.toggle('has-power-bars',ranking.length>0);
  if(!ranking.length)list.append(el('small',connected?'Ingen valgte enheter trekker målt strøm nå.':'Homey er frakoblet.'));
  const maximum=measuredWatts(ranking[0]);
  for(const device of ranking){
    const reading=measuredWatts(device);
    const column=el('div',undefined,'power-column');
    const chart=el('div',undefined,'power-column-chart');
    const bar=el('span',undefined,'power-column-fill');
    bar.style.setProperty('--bar-height',(reading/maximum*100)+'%');
    chart.append(bar);
    column.append(el('b',decimal(reading/1000,2)+' kW'),chart,el('span',device.name,'power-column-label'));
    column.title=device.name+' · '+decimal(reading/1000,2)+' kW';
    list.append(column);
  }
}
function savePowerSelection(ids) {
  if(ids===null)delete prefs.powerConsumers;
  else prefs.powerConsumers=[...ids];
  savePrefs();renderEnergy();renderPowerChoices();
}
function renderPowerChoices(){
  const panel=$('power-choices'),list=$('power-choices-list');
  if(!panel.open||$('settings').hidden)return;
  const all=powerCandidates().sort((a,b)=>a.name.localeCompare(b.name,'nb'));
  const selection=selectedPowerIds();
  const filter=$('power-search').value.trim().toLocaleLowerCase('nb-NO');
  const shown=all.filter(d=>(d.name+' '+roomName(d)).toLocaleLowerCase('nb-NO').includes(filter));
  setText('power-choices-status',all.filter(d=>selection.has(d.id)).length+' av '+all.length+' målere valgt'+(Array.isArray(prefs.powerConsumers)?'':' · Automatisk'));
  // Rebuild only if the displayed devices or selection change, preserving focus during polling.
  const signature=JSON.stringify(shown.map(d=>[d.id,d.name,roomName(d),selection.has(d.id)]));
  if(list.dataset.signature!==signature){
    list.dataset.signature=signature;list.replaceChildren();
    for(const d of shown){
      const label=el('label',undefined,'power-choice');
      const checkbox=el('input');checkbox.type='checkbox';checkbox.checked=selection.has(d.id);
      const text=el('div');text.append(el('strong',d.name),el('small',roomName(d)));
      const live=el('span',undefined,'power-reading');live.dataset.id=d.id;
      checkbox.onchange=()=>{const next=selectedPowerIds();if(checkbox.checked)next.add(d.id);else next.delete(d.id);savePowerSelection(next);};
      label.append(checkbox,text,live);list.append(label);
    }
    if(!shown.length)list.append(el('small',all.length?'Ingen treff.':'Ingen effektmålere funnet.'));
  }
  for(const reading of list.querySelectorAll('.power-reading')){
    const device=find(reading.dataset.id),watts=measuredWatts(device);
    reading.textContent=connected&&device?.available!==false&&Number.isFinite(watts)?Math.round(watts).toLocaleString('nb-NO')+' W':'–';
  }
}
$('power-choices').ontoggle=renderPowerChoices;
$('power-search').oninput=renderPowerChoices;
$('power-all').onclick=()=>savePowerSelection(new Set(powerCandidates().map(d=>d.id)));
$('power-none').onclick=()=>savePowerSelection(new Set());
$('power-auto').onclick=()=>savePowerSelection(null);
$('power-settings').onclick=()=>{showNav('settings');$('power-choices').open=true;renderPowerChoices();$('power-choices').scrollIntoView({block:'nearest'});};
const alarmCaps=['homealarm_state','alarm_state','alarm_armed','alarm_partial'];
function alarmOptions(){return devices.flatMap(d=>alarmCaps.filter(k=>Object.hasOwn(d.values||{},k)).map(k=>({id:d.id+'|'+k,label:d.name+' · '+k})));}
function renderStatus(){
  setText('mode',connected?(mode||'Ukjent'):'Frakoblet');
  const [id,k]=(prefs.alarm||'').split('|');const raw=value(find(id),k);
  const normalized=typeof raw==='string'?raw.toLowerCase():'';
  let state='unknown',label='Alarm ukjent';
  if(connected&&['disarmed','unarmed','off','disabled'].includes(normalized)){state='off';label='Alarm av';}
  else if(connected&&['armed','away','arm_away','fully_armed'].includes(normalized)){state='armed';label='Alarm på';}
  else if(connected&&['partially_armed','partial','home','arm_home','stay'].includes(normalized)){state='partial';label='Skallsikring';}
  else if(connected&&k==='alarm_armed'&&raw===true){state='armed';label='Alarm på';}
  else if(connected&&k==='alarm_partial'&&raw===true){state='partial';label='Skallsikring';}
  else if(connected&&typeof raw==='string')label='Alarm: '+raw;
  const status=document.querySelector('.house-status');status.dataset.alarm=state;putIcon($('shield'),state==='off'?'shield-off':'shield');setText('alarm',label);
}
function renderSettings(){
  opt($('alarm-select'),alarmOptions(),'Velg alarmstatus…',prefs.alarm||'');
  opt($('power-select'),devices.filter(d=>d.capabilities?.some(key=>/^measure_power(?:[._]|$)/.test(key))||Number.isFinite(measuredWatts(d))).map(d=>({id:d.id,label:d.name})), 'Velg hovedmåler…',mainPowerDevice()?.id||'');
  opt($('today-select'),devices.filter(d=>Number.isFinite(value(d,'meter_power'))).map(d=>({id:d.id,label:d.name})), 'Velg måler for dagens kWh…',prefs.today||'');
  renderPowerChoices();
  if(!$('settings').hidden&&$('homey-devices').parentElement.open){const list=$('homey-devices');list.replaceChildren(...devices.map(d=>el('li',d.name+' · '+roomName(d))));}
}
for(const [id,key] of [['alarm-select','alarm'],['power-select','power'],['today-select','today']])$(id).onchange=()=>{prefs[key]=$(id).value;savePrefs();renderStatus();renderEnergy();renderPowerChoices();};
function renderAll(){renderLights();renderClimate();renderEnergy();renderStatus();renderSettings();}
function roomMenu(){const list=$('room-filter');list.replaceChildren();for(const name of ['Oversikt',...new Set(devices.map(roomName).concat(favorites.map(favoriteRoom)))].sort((a,b)=>a==='Oversikt'?-1:b==='Oversikt'?1:a.localeCompare(b,'nb'))){const b=makeButton(name,()=>{lightRoom=climateRoom=name;prefs.lightRoom=prefs.climateRoom=name;savePrefs();roomMenu();renderLights();renderClimate();$('rooms-panel').hidden=true;showNav('home');},'Velg '+name);b.setAttribute('aria-pressed',name===lightRoom&&name===climateRoom);list.append(b);}}
function showNav(page){for(const name of ['home','rooms','scenes','settings']){const b=$('nav-'+name);if(name===page)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');}
  $('settings').hidden=page!=='settings';$('rooms-panel').hidden=page!=='rooms';$('scenes-panel').hidden=page!=='scenes';
  if(page==='settings'){renderSettings();$('settings').scrollIntoView({block:'nearest'});}else if(page==='rooms'){roomMenu();$('rooms-panel').scrollIntoView({block:'nearest'});}else if(page==='scenes'){$('scenes-panel').scrollIntoView({block:'nearest'});void loadScenes();}else window.scrollTo({top:0});
}
$('nav-home').onclick=()=>{lightRoom=climateRoom='Oversikt';prefs.lightRoom=prefs.climateRoom='Oversikt';savePrefs();renderLights();renderClimate();showNav('home');};
$('nav-rooms').onclick=()=>showNav('rooms');$('nav-settings').onclick=()=>showNav('settings');
$('nav-scenes').onclick=()=>showNav('scenes');$('close-scenes').onclick=()=>showNav('home');
let sceneFlows=[], scenesLoading=false, scenesLoaded=false;
const runningScenes=new Set();
function selectedScenes(){return Array.isArray(prefs.quickScenes)?prefs.quickScenes:sceneFlows.filter(f=>/kveldsstemning/i.test(f.name)).map(f=>f.id).slice(0,1);}
function sceneIcon(name){
  if(/kveld|evening|candle|stearin/i.test(name))return 'candle';
  if(/lys|lamp|light/i.test(name))return 'light-glow';
  if(/morgen|morning/i.test(name))return 'sunrise';
  if(/musikk|sonos|radio/i.test(name))return 'music';
  if(/hjem|home/i.test(name))return 'home';
  return 'scenes';
}
function sceneButton(name,action,label,disabled=false){
  const button=makeButton('',action,label,disabled);
  button.title=name;
  button.append(icon(sceneIcon(name)));
  return button;
}
function renderQuickScenes(){
  const ids=selectedScenes(), list=$('quick-scenes');list.replaceChildren();
  for(const f of sceneFlows.filter(f=>ids.includes(f.id))){
    list.append(sceneButton(f.name,()=>runQuickScene(f),'Start '+f.name,runningScenes.has(f.id)));
  }
  if(!list.children.length)list.append(sceneButton('Stemninger',()=>showNav('scenes'),'Velg stemninger'));
  const choices=$('scene-choices');choices.replaceChildren();
  for(const f of sceneFlows){
    const label=el('label',undefined,'scene-choice'),input=el('input');input.type='checkbox';input.checked=ids.includes(f.id);
    input.onchange=()=>{const next=new Set(selectedScenes());if(input.checked)next.add(f.id);else next.delete(f.id);prefs.quickScenes=[...next];savePrefs();renderQuickScenes();};
    label.append(input,el('span',f.name));choices.append(label);
  }
}
async function runQuickScene(f){
  if(runningScenes.has(f.id))return;
  runningScenes.add(f.id);renderQuickScenes();setText('quick-scene-status','Starter…');
  try{await post('/api/homey-scenes',{id:f.id});setText('quick-scene-status',f.name+' startet');}
  catch(e){setText('quick-scene-status',e.message);}
  finally{runningScenes.delete(f.id);renderQuickScenes();setTimeout(()=>{if(!runningScenes.size)setText('quick-scene-status','');},5000);}
}
$('edit-scenes').onclick=()=>showNav('scenes');
async function loadScenes(){
  if(scenesLoading)return;scenesLoading=true;
  try{sceneFlows=await request('/api/homey-scenes');if(!Array.isArray(sceneFlows))throw Error('Ugyldig flowliste');scenesLoaded=true;opt($('scene-select'),sceneFlows.map(f=>({id:f.id,label:f.name})),'Velg flow…');setText('scene-status',sceneFlows.length+' startbare flows');renderQuickScenes();}
  catch(e){setText('scene-status',e.message);}
  finally{scenesLoading=false;}
}
$('scene-select').onchange=()=>{$('start-scene').disabled=!$('scene-select').value;};
$('start-scene').onclick=async()=>{const id=$('scene-select').value;if(!id)return;$('start-scene').disabled=true;try{await post('/api/homey-scenes',{id});setText('scene-status','Flow startet');}catch(e){setText('scene-status',e.message);}finally{$('start-scene').disabled=false;}};
$('close-settings').onclick=()=>showNav('home');$('close-rooms').onclick=()=>showNav('home');
document.querySelector('#settings details').ontoggle=renderSettings;
async function loadHomey(){
  if(!dashboardUnlocked||loading||dragging)return;
  loading=true;const pollRevision=commandRevision;$('homey-refresh').disabled=true;
  try{
    const data=await request('/api/homey-devices?view=wall');
    if(!Array.isArray(data.devices))throw Error('Oppdateringen mangler Homey-data.');
    devices=mergeCommandState(data.devices,pollRevision);mode=data.mode;connected=true;if(!scenesLoaded)void loadScenes();setText('homey-status',devices.length+' enheter · tilkoblet · automatisk status hvert 15. sekund');if(Date.now()>commandErrorUntil)lightStatus('');
    if(!dragging&&!commandQueues.size){renderAll();void syncFavorites();}
  }catch(e){connected=false;setText('homey-status',e.message);lightStatus(e.message);if(!dragging)renderAll();}
  finally{loading=false;$('homey-refresh').disabled=false;if(connected&&[...optimistic.values()].some(s=>s.ack)&&!commandQueues.size)scheduleConfirmation(1000);}
}
$('homey-refresh').onclick=loadHomey;
const describeWeather=s=>s?.includes('thunder')?'Torden':s?.includes('snow')?'Snø':s?.includes('rain')?'Regn':s?.includes('clearsky')?'Klart':s?.includes('partlycloudy')?'Delvis skyet':'Overskyet';
function sunLabel(id,name,text){const node=$(id);node.replaceChildren(icon(name),document.createTextNode(text));}
const weekday=new Intl.DateTimeFormat('nb-NO',{weekday:'short',timeZone:'Europe/Oslo'});
let sunWindow=null;
function updateSunPosition(){
  if(!sunWindow)return;
  const [rise,set]=sunWindow, now=Date.now();
  const marker=$('sun-position');
  marker.style.display=now<rise||now>set?'none':'';
  const fraction=Math.max(0,Math.min(1,(now-rise)/(set-rise)));
  marker.setAttribute('cx',10+280*fraction);
  marker.setAttribute('cy',45-146*fraction*(1-fraction));
}
setInterval(updateSunPosition,60000);
function snowLabel(snow){
  if(!Number.isFinite(snow?.mm)||snow.mm<=0)return null;
  const label=el('small','❄ '+decimal(snow.mm,1)+' mm / '+snow.hours+' t','weather-snow');
  label.title='Nedbør som snø i perioden, målt som vannekvivalent';
  return label;
}
async function loadWeather(){
  try{
    const data=await request('/api/weather');
    if(!data.rows?.length)throw Error('Tomt varsel');
    const [now,...later]=data.rows;
    sunLabel('sunrise','sunrise','Sol opp '+(data.sunrise?time(data.sunrise):'–'));
    sunLabel('sunset','sunset','Sol ned '+(data.sunset?time(data.sunset):'–'));
    const rise=Date.parse(data.sunrise),set=Date.parse(data.sunset);
    sunWindow=Number.isFinite(rise)&&Number.isFinite(set)&&set>rise?[rise,set]:null;
    $('sun-arc').hidden=!sunWindow;
    updateSunPosition();
    setText('weather-temp',Math.round(now.temp)+'°');
    $('weather-icon').replaceChildren(weatherIcon(now.symbol));
    setText('weather-desc',describeWeather(now.symbol));
    setText('wind','Vind '+decimal(now.wind,1)+' m/s');
    $('forecast').replaceChildren(...later.slice(0,4).map(w=>{
      const cell=el('div');
      cell.append(el('small',time(w.time)),weatherIcon(w.symbol),el('b',Math.round(w.temp)+'°'));
      const snow=snowLabel(w.snow);if(snow)cell.append(snow);
      return cell;
    }));
    $('weather-days').replaceChildren(...(data.daily||[]).map(day=>{
      const cell=el('div',undefined,'weather-day');
      const name=weekday.format(new Date(day.date+'T12:00:00Z')).replace(/\.$/,'');
      cell.append(el('span',name),weatherIcon(day.symbol));
      const temperatures=el('div',undefined,'weather-range');
      temperatures.append(el('b',Math.round(day.max)+'°'),el('small',Math.round(day.min)+'°'));
      cell.append(temperatures);
      const snow=snowLabel(day.snow);if(snow){snow.title='Største varslede snøintervall denne dagen, vannekvivalent';cell.append(snow);}
      return cell;
    }));
  }catch{setText('weather-desc','Værvarsel midlertidig utilgjengelig');}
}
let financeData=readLocal('smarthome-finance-last',null),financeError='';
const percent=n=>Number.isFinite(n)?(n>0?'+':'')+decimal(n,2)+' %':'–';
const direction=n=>n>0?'fx-up':n<0?'fx-down':'fx-flat';
function financeSpark(values){
  const node=document.createElementNS('http://www.w3.org/2000/svg','svg');node.classList.add('fx-spark');node.setAttribute('viewBox','0 0 150 32');node.setAttribute('preserveAspectRatio','none');node.setAttribute('aria-hidden','true');
  if(!Array.isArray(values)||values.length<2)return node;
  const lo=Math.min(...values),hi=Math.max(...values),range=hi-lo||1;
  const line=document.createElementNS('http://www.w3.org/2000/svg','polyline');line.setAttribute('points',values.map((v,i)=>[i/(values.length-1)*146+2,29-(v-lo)/range*26].join(',')).join(' '));
  line.setAttribute('fill','none');line.setAttribute('stroke',values.at(-1)>=values[0]?'#7cf6a8':'#ff8e92');line.setAttribute('stroke-width','1.8');line.setAttribute('vector-effect','non-scaling-stroke');line.setAttribute('stroke-linecap','round');line.setAttribute('stroke-linejoin','round');node.append(line);return node;
}
function renderFinance(){
  const list=$('finance-list');list.replaceChildren();
  const rows=financeData?.fx||[];
  if(!rows.length)list.append(el('small',financeError||'Henter kurser…'));
  for(const d of rows){
    const row=el('div',undefined,'fx-row');const name=el('div');name.append(el('strong',d.name));if(d.date)name.append(el('small',d.date.slice(8,10)+'.'+d.date.slice(5,7)+'.'));
    const trend=el('div',undefined,'fx-trend');trend.append(el('small',percent(d.year),direction(d.year)),financeSpark(d.series));
    row.append(name,trend,el('b',Number.isFinite(d.price)?decimal(d.price,4):'–','fx-price'),el('b',percent(d.day),direction(d.day)));
    list.append(row);if(d.status)list.append(el('small',d.name+': '+d.status));
  }
  setText('finance-status',financeError?(financeData?'Oppdatering feilet · sist lagret':'Kurser utilgjengelige'):'Frankfurter · daglige referansekurser');
}
async function loadFinance(){
  try{financeData=await request('/api/finance');saveLocal('smarthome-finance-last',financeData);financeError='';}
  catch(e){financeError=e.message;}
  renderFinance();
}
const chartMarkets=[
 ['brent','Brent','TVC:UKOIL'],['nasdaq','Nasdaq','NASDAQ:IXIC'],['sp500','S&P','SP:SPX'],['vix','VIX','CBOE:VIX'],['usdnok','USD/NOK','FX_IDC:USDNOK'],['eth','ETH','KRAKEN:ETHUSD']
];
let chartSymbol=chartMarkets.some(m=>m[0]===prefs.chartSymbol)?prefs.chartSymbol:'brent',chartPeriod=prefs.chartPeriod||'1Y',chartSequence=0;
const chartCache=new Map();
function chartTabs(){
  const symbols=$('chart-symbols'),periods=$('chart-periods');symbols.replaceChildren();periods.replaceChildren();
  for(const [id,name] of chartMarkets){const b=makeButton(name,()=>{chartSymbol=id;if((id!=='eth'&&chartPeriod==='1D')||(id==='eth'&&chartPeriod==='5Y'))chartPeriod='1Y';chooseChart();},name);b.setAttribute('aria-pressed',id===chartSymbol);symbols.append(b);}
  for(const period of ['1D','1M','3M','1Y','5Y']){const disabled=(period==='1D'&&chartSymbol!=='eth')||(period==='5Y'&&chartSymbol==='eth');const b=makeButton(period,()=>{chartPeriod=period;chooseChart();},period,disabled);b.setAttribute('aria-pressed',chartPeriod===period);periods.append(b);}
  $('chart-external').href='https://www.tradingview.com/chart/?symbol='+encodeURIComponent(chartMarkets.find(m=>m[0]===chartSymbol)[2]);
}
function chooseChart(){prefs.chartSymbol=chartSymbol;prefs.chartPeriod=chartPeriod;savePrefs();chartTabs();void loadChart();}
function plotChart(data){
  const svg=$('market-chart');svg.replaceChildren();const pts=data.points||[];if(pts.length<2){setText('chart-status','For lite historikk');return;}
  const candle=data.kind==='candles',W=480,H=245,l=8,r=63,t=13,b=candle?57:28,w=W-l-r,h=H-t-b;
  const min=Math.min(...pts.map(p=>candle?p.low:p.value)),max=Math.max(...pts.map(p=>candle?p.high:p.value)),pad=(max-min||Math.max(Math.abs(max)*.01,.01))*.08,lo=min-pad,hi=max+pad;
  const x=i=>l+(i+.5)*w/pts.length,y=v=>t+(hi-v)/(hi-lo)*h;
  function add(tag,attrs,str){const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);if(str!==undefined)n.textContent=str;svg.append(n);return n;}
  for(let i=0;i<=4;i++){const v=hi-(hi-lo)*i/4,Y=y(v);add('line',{x1:l,x2:W-r,y1:Y,y2:Y,stroke:'#ffffff19'});add('text',{x:W-r+5,y:Y+4,fill:'#b9c8d7','font-size':11},decimal(v,Math.abs(v)<20?2:1));}
  if(candle){
    const maxVol=Math.max(...pts.map(p=>p.volume),1);
    const width=Math.max(.65,w/pts.length*.65);
    pts.forEach((p,i)=>{const c=p.value>=p.open?'#4de2bc':'#ff7888',X=x(i),top=Math.min(y(p.open),y(p.value));add('line',{x1:X,x2:X,y1:y(p.high),y2:y(p.low),stroke:c,'stroke-width':.9});add('rect',{x:X-width/2,y:top,width,height:Math.max(1,Math.abs(y(p.open)-y(p.value))),fill:c});const v=p.volume/maxVol*25;add('rect',{x:X-width/2,y:H-26-v,width,height:v,fill:c,opacity:.45});});
  }else{
    const path=pts.map((p,i)=>(i?'L':'M')+x(i).toFixed(2)+' '+y(p.value).toFixed(2)).join(' ');
    const color=pts.at(-1).value>=pts[0].value?'#61dfaa':'#ff8590';
    add('path',{d:path+' L '+x(pts.length-1)+' '+(H-b)+' L '+x(0)+' '+(H-b)+' Z',fill:color,opacity:.07});
    add('path',{d:path,fill:'none',stroke:color,'stroke-width':1.7,'stroke-linejoin':'round'});
  }
  for(let i=0;i<4;i++){const idx=Math.floor(i*(pts.length-1)/3),dt=new Date(pts[idx].date),label=chartPeriod==='1D'?time(dt):dt.toLocaleDateString('nb-NO',{month:'short',day:'numeric',timeZone:'UTC'});add('text',{x:x(idx),y:H-6,'text-anchor':i===0?'start':i===3?'end':'middle',fill:'#b9c8d7','font-size':11},label);}
  const a=pts.at(-1),change=(a.value/pts[0].value-1)*100;
  setText('chart-price',decimal(a.value,Math.abs(a.value)<100?3:2)+' '+data.unit);setText('chart-label',percent(change));$('chart-label').className=direction(change);
  setText('chart-status',data.source+' · '+(candle?new Date(a.date).toLocaleString('nb-NO',{timeZone:'Europe/Oslo',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):a.date));
}
async function loadChart(){
  const seq=++chartSequence,key=chartSymbol+'|'+chartPeriod;
  const cached=chartCache.get(key);if(cached)plotChart(cached);else{$('market-chart').replaceChildren();setText('chart-price','–');setText('chart-label','');setText('chart-status','Henter marked…');}
  try{const data=await request('/api/finance?chart='+encodeURIComponent(chartSymbol)+'&period='+encodeURIComponent(chartPeriod));if(!data.points?.length)throw Error('Ingen markedsdata');chartCache.set(key,data);if(seq===chartSequence)plotChart(data);}
  catch(e){if(seq===chartSequence)setText('chart-status',cached?'Oppdatering feilet · sist hentede data':e.message);}
}
if(!['1D','1M','3M','1Y','5Y'].includes(chartPeriod)||(chartSymbol!=='eth'&&chartPeriod==='1D')||(chartSymbol==='eth'&&chartPeriod==='5Y'))chartPeriod='1Y';
chartTabs();
setInterval(()=>{if(dashboardUnlocked&&!document.hidden)void loadChart();},5*60000);

async function loadBus(){
  const list=$('departures');
  try{const data=await request('/api/departures');const upcoming=data.filter(d=>Date.parse(d.time)>Date.now());list.replaceChildren();for(const [name,pattern] of [['Oslo',/oslo|nationaltheatret/i],['Bekkestua',/bekkestua|gullhaug/i]]){const dep=upcoming.find(d=>pattern.test(d.destination||''));const row=el('div',undefined,'depart-row');row.append(el('span','150','line'),el('span',name),el('strong',dep?Math.max(0,Math.ceil((Date.parse(dep.time)-Date.now())/60000))+' min':'–'));if(dep?.real)row.title='Sanntid';list.append(row);}}
  catch(e){list.replaceChildren(el('small',e.message));}
}
document.querySelectorAll('[data-icon]').forEach(node=>putIcon(node,node.dataset.icon));putIcon($('prev'),'prev');putIcon($('next'),'next');$('weather-icon').append(weatherIcon('cloudy'));
renderAll();renderSonos();renderQuickScenes();renderFinance();
function openDashboard(){
  dashboardUnlocked=true;$('pin-gate').hidden=true;$('app-main').hidden=false;
  loadHomey();loadWeather();loadBus();loadFinance();loadChart();
  const url=new URL(location.href), result=url.searchParams.get('sonos');
  if(result){
    if(result!=='connected')showSonosStatus(result==='cancelled'?'Sonos-innloggingen ble avbrutt.':'Sonos kunne ikke kobles til. Prøv igjen.');
    url.searchParams.delete('sonos');
    history.replaceState(null,'',url);
  }
  void loadSonos(true);
}
$('pin-form').onsubmit=async event=>{
  event.preventDefault();const button=$('pin-submit');if(button.disabled)return;button.disabled=true;setText('pin-status','Låser opp…');
  try{
    const response=await fetch('/api/dashboard-auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pin:$('pin-input').value})});
    const data=await response.json();
    if(!response.ok||!data.token)throw Error(data.error||'Kunne ikke låse opp.');
    storeToken(data.token);$('pin-input').value='';setText('pin-status','');openDashboard();
  }catch(e){setText('pin-status',e.message);$('pin-input').value='';$('pin-input').focus();}
  finally{button.disabled=false;}
};
$('homey-login').onclick=async()=>{
  const b=$('homey-login');b.disabled=true;
  try{const data=await post('/api/homey-login',{});const url=new URL(data.url);if(url.origin!=='https://api.athom.com')throw Error('Ugyldig innloggingsadresse');location.assign(url.href);}
  catch(e){setText('homey-status',e.message);b.disabled=false;}
};
$('lock-dashboard').onclick=()=>lockDashboard();
document.addEventListener('keydown', event=>{
  const pin=$('pin-input');
  if($('pin-gate').hidden||event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey)return;
  if(!/^\d$/.test(event.key)||event.target===pin||$('pin-submit').disabled)return;
  event.preventDefault();
  focusPin();
  if(pin.value.length<pin.maxLength)pin.value+=event.key;
});

if(dashboardToken){setText('pin-status','Åpner dashboard…');void validateAuth().then(ok=>{if(ok)openDashboard();else focusPin();});}else focusPin();
setInterval(()=>{if(dashboardUnlocked&&!document.hidden)loadHomey();},15000);
setInterval(()=>{if(dashboardUnlocked&&!document.hidden)void loadSonos();},20000);
setInterval(()=>{if(dashboardUnlocked&&!document.hidden)loadWeather();},20*60000);
setInterval(()=>{if(dashboardUnlocked&&!document.hidden)loadBus();},60000);
setInterval(()=>{if(dashboardUnlocked&&!document.hidden)loadFinance();},15*60000);
setInterval(()=>{if(dashboardUnlocked)void validateAuth();},24*60*60000);
document.addEventListener('visibilitychange',()=>{if(dashboardUnlocked&&!document.hidden){loadHomey();loadWeather();loadBus();}});
