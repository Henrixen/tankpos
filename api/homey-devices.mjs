import {remoteAddress,json,bearer,noCache,configured} from '../lib/homey.mjs';
import {getSession} from '../lib/persistent-session.mjs';

const exposed = /^(onoff|dim|measure_temperature|target_temperature|displayHeating|display_heating|heating|thermostat_heating|is_heating|thermostat_state|thermostat_operating_state|hvac_action|measure_power|meter_power|speaker_playing|speaker_track|speaker_artist|volume_set|speaker_next|speaker_prev|homealarm_state|alarm_state|alarm_generic|alarm_armed|alarm_partial)(\..+)?$/;
const osloDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Oslo',year:'numeric',month:'2-digit',day:'2-digit'});
async function no1Prices(res){
  const start=Math.floor(Date.now()/3600000)*3600000;
  const dates=new Set([osloDate.format(start),osloDate.format(start+6*3600000)]);
  const results=await Promise.allSettled([...dates].map(async date=>{
    const url='https://www.hvakosterstrommen.no/api/v1/prices/'+date.replace('-', '/')+'_NO1.json';
    const response=await fetch(url,{signal:AbortSignal.timeout(5000)});
    if(!response.ok)return [];
    const data=await response.json();
    return Array.isArray(data)?data:[];
  }));
  const prices=results.flatMap(result=>result.value||[]);
  const hours=Array.from({length:7},(_,index)=>{
    const hour=start+index*3600000;
    let total=0, duration=0;
    for(const item of prices){
      const overlap=Math.min(hour+3600000,Date.parse(item.time_end))-Math.max(hour,Date.parse(item.time_start));
      if(!(overlap>0)||!Number.isFinite(item.NOK_per_kWh))continue;
      duration+=overlap;
      total+=overlap*item.NOK_per_kWh;
    }
    return [hour,duration===3600000?total/duration:null];
  });
  res.setHeader('Cache-Control','public, max-age=60, s-maxage=300');
  return res.json({hours});
}
export default async function handler(req,res) {
  noCache(res);
  if(req.method!=='GET')return res.status(405).end();
  if(req.query?.view==='no1-prices')return no1Prices(res);
  if(!configured())return res.status(503).json({error:'Homey er ikke konfigurert.'});
  try {
    let connection=await getSession(req,res);
    const get=path=>json(remoteAddress(connection.remote)+path,{headers:bearer(connection.session)});
    let devices;
    try{devices=await get('/api/manager/devices/device/');}
    catch(e){if(e.status!==401)throw e;connection=await getSession(req,res,true);devices=await get('/api/manager/devices/device/');}
    const dashboard=req.query?.view==='wall';
    const optional=dashboard?await Promise.allSettled([
      get('/api/manager/zones/zone'),
      get('/api/manager/logic/variable')
    ]):[];
    const zones=optional[0]?.status==='fulfilled'?optional[0].value:{};
    const variables=optional[1]?.status==='fulfilled'?optional[1].value:{};
    const data=Object.entries(devices).map(([id,d])=>{
      const caps=Object.entries(d.capabilitiesObj||{}).filter(([key,capability])=>{
        if(exposed.test(key))return true;
        if(!dashboard)return false;
        const type=key.replace(/[^a-z0-9]/gi,'').toLowerCase();
        return /^(w|kw)$/i.test(capability.units||'')||
          /^(priceh[0-7](meter)?|gridpriceincl?meter|measurepower|instantaneouspower|powernow|currentpower|power)([a-z]+)?$/.test(type);
      });
      return {id:d.id||id,name:d.name,deviceClass:d.class,zoneName:zones[d.zone]?.name||d.zoneName||'',available:d.available,
        capabilities:d.capabilities,writable:caps.filter(([,v])=>v.setable===true).map(([k])=>k),
        values:Object.fromEntries(caps.map(([k,v])=>[k,v.value])),
        units:Object.fromEntries(caps.filter(([,v])=>typeof v.units==='string').map(([k,v])=>[k,v.units])),
        limits:Object.fromEntries(caps.filter(([k])=>k==='target_temperature').map(([k,v])=>[k,{min:v.min,max:v.max,step:v.step}]))};
    });
    if(!dashboard)return res.json(data);
    const mode=Object.values(variables).find(v=>v.name==='CurrentMode')?.value;
    return res.json({devices:data,mode:typeof mode==='string'?mode:null});
  } catch(e){return res.status(e.status===401?401:502).json({error:e.status===401?'Koble til Homey på nytt.':'Kunne ikke hente enheter. Prøver igjen automatisk.'});}
}
