import {randomBytes,timingSafeEqual} from 'node:crypto';
import {origin,cookie,setCookie,noCache} from '../lib/homey.mjs';
import {requireDashboard} from '../lib/dashboard-auth.mjs';
import {redirectUri,sonosConfigured,connectSonos,sonosToken} from '../lib/sonos-session.mjs';

const stateCookie='smarthome_sonos_state';
const base='https://api.ws.sonos.com/control/api/v1';
const actions={play:'play',pause:'pause',next:'skipToNext',previous:'skipToPrevious'};
const id=value=>typeof value==='string'&&value.length>0&&value.length<=160;
const error=(status,message)=>Object.assign(new Error(message),{status});

async function control(token,path,body){
  const response=await fetch(base+path,{
    method:body===undefined?'GET':'POST',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','User-Agent':'Smarthome dashboard'},
    body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(7000)
  });
  if(!response.ok){
    if(response.status===401)throw error(409,'Koble til Sonos på nytt.');
    if(response.status===404)throw error(409,'Sonos-gruppen er endret eller utilgjengelig. Romlisten oppdateres automatisk.');
    throw error(502,'Sonos kunne ikke utføre forespørselen.');
  }
  if(response.status===204)return {};
  return response.json().catch(()=>({}));
}
const groupPath=groupId=>'/groups/'+encodeURIComponent(groupId);

async function authorize(req,res){
  const {code,state}=req.query;
  const expected=cookie(req,stateCookie)||'';
  res.setHeader('Set-Cookie',setCookie(stateCookie,'',0));
  const valid=typeof state==='string'&&/^[a-f0-9]{64}$/.test(state)&&/^[a-f0-9]{64}$/.test(expected)
    && timingSafeEqual(Buffer.from(state),Buffer.from(expected));
  if(!valid||typeof code!=='string'||!code||code.length>2048)return res.redirect(302,'/?sonos=cancelled');
  try{await connectSonos(code);return res.redirect(302,'/?sonos=connected');}
  catch{return res.redirect(302,'/?sonos=failed');}
}
function startAuthorization(res){
  const state=randomBytes(32).toString('hex');
  const params=new URLSearchParams({client_id:process.env.SONOS_CLIENT_ID,response_type:'code',state,scope:'playback-control-all',redirect_uri:redirectUri});
  res.setHeader('Set-Cookie',setCookie(stateCookie,state,600));
  return res.json({url:'https://api.sonos.com/login/v3/oauth?'+params});
}
function listEntries(data,kind){
  const items=data.items||data[kind];
  return Array.isArray(items)?items.filter(item=>id(item.id)&&typeof item.name==='string')
    .map(item=>({id:item.id,name:item.name})):[];
}
async function getOverview(token,includeLibrary){
  const data=await control(token,'/households?connectedOnly=true');
  const households=Array.isArray(data.households)?data.households:[];
  const household=process.env.SONOS_HOUSEHOLD_ID
    ? households.find(item=>item.id===process.env.SONOS_HOUSEHOLD_ID):households[0];
  if(!household)return {connected:true,groups:[],favorites:[],playlists:[],notice:'Fant ingen tilkoblede Sonos-systemer.'};
  const scope='/households/'+encodeURIComponent(household.id);
  const requests=[control(token,scope+'/groups')];
  if(includeLibrary)requests.push(control(token,scope+'/favorites'),control(token,scope+'/playlists'));
  const [groupsData,favorites,playlists]=await Promise.allSettled(requests);
  if(groupsData.status==='rejected')throw groupsData.reason;
  const groups=(groupsData.value.groups||[]).filter(group=>id(group.id)).map(group=>({
    id:group.id,name:group.name||'Sonos',playerIds:(group.playerIds||[]).filter(id),
    playing:['PLAYBACK_STATE_PLAYING','PLAYBACK_STATE_BUFFERING'].includes(group.playbackState)
  }));
  const players=(groupsData.value.players||[]).filter(player=>id(player.id))
    .map(player=>({id:player.id,name:player.name||'Sonos'}));
  return {connected:true,groups,players,
    ...(favorites?.status==='fulfilled'?{favorites:listEntries(favorites.value,'favorites')}:{}),
    ...(playlists?.status==='fulfilled'?{playlists:listEntries(playlists.value,'playlists')}:{}),
    ...(favorites?.status==='rejected'||playlists?.status==='rejected'?{notice:'Sonos kunne ikke hente hele biblioteket.'}:{})
  };
}
async function getGroup(token,groupId){
  const path=groupPath(groupId);
  const [metadata,volume,playback]=await Promise.allSettled([
    control(token,path+'/playbackMetadata'),control(token,path+'/groupVolume'),control(token,path+'/playback')
  ]);
  if([metadata,volume,playback].every(result=>result.status==='rejected'))throw metadata.reason;
  const track=metadata.value?.currentItem?.track;
  return {track:track?.name||metadata.value?.container?.name||'',artist:track?.artist?.name||'',volume:volume.value?.volume,volumeFixed:volume.value?.fixed===true,
    ...(playback.value?.playbackState?{playing:['PLAYBACK_STATE_PLAYING','PLAYBACK_STATE_BUFFERING'].includes(playback.value.playbackState)}:{})};
}
async function sendAction(token,{action,groupId,value}){
  if(!id(groupId))throw error(400,'Velg et Sonos-rom.');
  const path=groupPath(groupId);
  if(Object.hasOwn(actions,action))return control(token,path+'/playback/'+actions[action],{});
  if(action==='volume'&&Number.isInteger(value)&&value>=0&&value<=100)return control(token,path+'/groupVolume',{volume:value});
  if((action==='favorite'||action==='playlist')&&id(value)&&value.length<=36)
    return control(token,path+'/'+(action==='favorite'?'favorites':'playlists'),{
      [action==='favorite'?'favoriteId':'playlistId']:value,action:'PLAY_NOW',playOnCompletion:true
    });
  throw error(400,'Ugyldig Sonos-handling.');
}

export default async function handler(req,res){
  noCache(res);
  if(!['GET','POST'].includes(req.method))return res.status(405).end();
  if(req.method==='GET'&&(req.query?.state!==undefined||req.query?.code!==undefined||req.query?.error!==undefined))
    return authorize(req,res);
  if(req.method==='POST'&&req.headers.origin!==origin)return res.status(403).json({error:'Ugyldig opphav.'});
  try{
    requireDashboard(req);
    if(!sonosConfigured())return res.json({connected:false,configured:false});
    if(req.method==='POST'&&req.body?.action==='authorize')return startAuthorization(res);
    const token=await sonosToken();
    if(!token)return res.json({connected:false,configured:true});
    if(req.method==='POST'){
      const {action,groupId,playerIds}=req.body||{};
      if(action==='group'){
        if(!id(groupId)||!Array.isArray(playerIds)||
          !playerIds.length||playerIds.length>32||!playerIds.every(id)||
          new Set(playerIds).size!==playerIds.length)throw error(400,'Velg Sonos-høyttalere.');
        const result=await control(token,groupPath(groupId)+'/groups/setGroupMembers',{playerIds});
        return res.json({ok:true,group:result.group||null});
      }
      await sendAction(token,req.body||{});
      return res.json({ok:true});
    }
    if(id(req.query?.groupId))return res.json(await getGroup(token,req.query.groupId));
    return res.json(await getOverview(token,req.query?.library==='1'));
  }catch(e){return res.status(e.status||502).json({error:e.status?e.message:'Sonos er midlertidig utilgjengelig.'});}
}
