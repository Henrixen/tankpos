


import React,{useEffect,useRef,useState} from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import {supabase} from './supabaseclient';
import {C} from './constants';

const CACHE_MS = 60 * 60 * 1000;
const MAX_POINTS = 1000;
const cache = new Map();
const empty = { type:'FeatureCollection', features:[] };
const norm = v => String(v || '').trim().toUpperCase();
const valid = p => p.latitude != null && p.longitude != null && Number.isFinite(Number(p.latitude)) && Number.isFinite(Number(p.longitude)) && Math.abs(Number(p.latitude)) <= 90 && Math.abs(Number(p.longitude)) <= 180;
const coordinate = p => [Number(p.longitude), Number(p.latitude)];
const btn = { background:C.bg3, border:'1px solid ' + C.bd, color:C.tx, borderRadius:4, padding:'4px 7px', fontSize:10, cursor:'pointer', whiteSpace:'nowrap' };

const fmtUtc = v => {
  if(!v) return '—';
  const s = String(v).replace('T',' ');
  return s.endsWith('Z') ? s.replace('Z',' UTC') : s + ' UTC';
};

const popupHtml = ({name, imo, datetime, destination, eta, latest=false}) => `
  <div style="min-width:190px;color:#10233e;font-size:12px;line-height:1.4">
    <div style="font-weight:700;margin-bottom:4px;color:#0b1f36">${name || 'Selected vessel'}${imo ? ` · IMO ${imo}` : ''}</div>
    ${latest ? '<div style="font-size:11px;font-weight:700;color:#0f6a38;margin-bottom:4px">Latest AIS position</div>' : ''}
    <div><b>Report:</b> ${fmtUtc(datetime)}</div>
    <div><b>Destination:</b> ${destination || 'Unknown'}</div>
    <div><b>ETA:</b> ${fmtUtc(eta)}</div>
  </div>
`;

function buildMarker(){
  const el = document.createElement('div');
  el.style.width = '22px';
  el.style.height = '22px';
  el.style.borderRadius = '50%';
  el.style.background = '#43e97b';
  el.style.border = '2px solid rgba(255,255,255,0.95)';
  el.style.boxShadow = '0 0 0 2px rgba(67,233,123,0.18), 0 2px 8px rgba(0,0,0,0.35)';
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.cursor = 'pointer';
  el.title = 'Latest AIS position';

  const arrow = document.createElement('div');
  arrow.textContent = '➤';
  arrow.style.color = '#ffffff';
  arrow.style.fontSize = '13px';
  arrow.style.fontWeight = '700';
  arrow.style.transform = 'translate(0px,-0.5px) rotate(-35deg)';
  arrow.style.lineHeight = '1';
  el.appendChild(arrow);
  return el;
}

export default function AISMap({selectedVessels=[],vessels=[],onAisVesselsChange}){
  const target = selectedVessels[0];
  const name = norm(typeof target === 'object' ? (target?.vessel || target?.vessel_name || target?.name) : target);
  const vessel = vessels.find(v => [v.vessel, v._positionName, v.vessel_name].some(n => norm(n) === name)) || (typeof target === 'object' ? target : null);
  const imo = String(target?.imoNo || target?.imo_no || target?.imo || vessel?.imoNo || vessel?.imo_no || vessel?.imo || vessel?._brokerSource?.imo_no || '').trim();
  const identity = /^\d{7}$/.test(imo) ? 'imo:' + imo : '';

  const [days,setDays] = useState(14);
  const [revision,setRevision] = useState(0);
  const [result,setResult] = useState(null);
  const [cacheHit,setCacheHit] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [mapError,setMapError] = useState('');
  const [ready,setReady] = useState(false);

  const host = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const force = useRef(false);
  const hoverPopupRef = useRef(null);

  const key = identity + '|' + days;
  const points = result?.identity === identity ? result.points : [];
  const showingPrevious = result?.identity === identity && result.key !== key;
  const last = points[points.length - 1];

  useEffect(() => {
    if(!identity){ setBusy(false); setError(''); return; }
    let alive = true;
    const controller = new AbortController();
    const bypass = force.current;
    force.current = false;
    const hit = cache.get(key);

    if(!bypass && hit && Date.now() - hit.time < CACHE_MS){
      setCacheHit(true);
      setResult({ key, identity, points: hit.points });
      setBusy(false);
      setError('');
      if(hit.points.length) onAisVesselsChange?.(prev => new Set([...prev, name]));
      return;
    }

    setCacheHit(false);
    setBusy(true);
    setError('');

    const timer = setTimeout(async() => {
      try{
        const cutoff = new Date(Date.now() - days * 86400000).toISOString().slice(0,19);
        const {data,error} = await supabase
          .from('positions_ais')
          .select('datetime,latitude,longitude,destination,eta')
          .eq('imo_no', imo)
          .gte('datetime', cutoff)
          .order('datetime', {ascending:false})
          .limit(MAX_POINTS)
          .abortSignal(controller.signal);

        if(error) throw error;
        if(!alive) return;

        const rows = (data || []).filter(valid).reverse();
        cache.set(key, { time:Date.now(), points:rows });
        if(cache.size > 100) cache.delete(cache.keys().next().value);
        setResult({ key, identity, points:rows });
        if(rows.length) onAisVesselsChange?.(prev => new Set([...prev, name]));
      }catch(e){
        if(alive) setError(e.message || 'AIS request failed');
      }finally{
        if(alive) setBusy(false);
      }
    }, 250);

    return () => {
      alive = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [identity,key,revision,name,imo,days,onAisVesselsChange]);

  useEffect(() => {
    if(!host.current) return;
    let map, observer;
    try{
      map = new mapboxgl.Map({
        container: host.current,
        accessToken: import.meta.env.VITE_MAPBOX_TOKEN || 'pk.eyJ1IjoiaGhlbnJpa3NlbiIsImEiOiJjbXBhcWMyczMwMDVnMnNzaHd6emI4ampuIn0.u98OZhtN61S6IK23gV6ZYg',
        style: 'mapbox://styles/mapbox/dark-v11',
        center: [5,53],
        zoom: 3,
        projection: 'mercator',
        renderWorldCopies: false,
      });
      mapRef.current = map;
      map.addControl(new mapboxgl.NavigationControl({showCompass:false}), 'top-right');
      map.on('error', e => setMapError(e.error?.message || 'Map error'));
      map.on('load', () => {
        map.addSource('ais-track', { type:'geojson', data: empty });
        map.addLayer({
          id:'ais-route',
          type:'line',
          source:'ais-track',
          filter:['==', ['geometry-type'], 'LineString'],
          paint:{ 'line-color':'#58a6ff', 'line-width':2.5, 'line-opacity':0.9 }
        });
        map.addLayer({
          id:'ais-points',
          type:'circle',
          source:'ais-track',
          filter:['==', ['geometry-type'], 'Point'],
          paint:{
            'circle-radius': ['case', ['boolean', ['get','latest'], false], 4.5, 3],
            'circle-color':'#91caff',
            'circle-stroke-width': ['case', ['boolean', ['get','latest'], false], 1.8, 0],
            'circle-stroke-color':'#ffffff',
            'circle-opacity':0.9,
          }
        });

        const hoverPopup = new mapboxgl.Popup({ closeButton:false, closeOnClick:false, offset:10, className:'ais-hover-popup' });
        hoverPopupRef.current = hoverPopup;

        map.on('mouseenter', 'ais-points', () => { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', 'ais-points', () => {
          map.getCanvas().style.cursor = '';
          hoverPopup.remove();
        });
        map.on('mousemove', 'ais-points', e => {
          const feature = e.features?.[0];
          if(!feature) return;
          const p = feature.properties || {};
          hoverPopup
            .setLngLat(e.lngLat)
            .setHTML(popupHtml({
              name,
              imo,
              datetime: p.datetime,
              destination: p.destination,
              eta: p.eta,
              latest: p.latest === true || p.latest === 'true',
            }))
            .addTo(map);
        });

        setReady(true);
      });
      observer = new ResizeObserver(() => map.resize());
      observer.observe(host.current);
    }catch(e){
      setMapError(e.message);
    }

    return () => {
      observer?.disconnect();
      hoverPopupRef.current?.remove();
      hoverPopupRef.current = null;
      markerRef.current?.remove();
      markerRef.current = null;
      mapRef.current = null;
      map?.remove();
    };
  }, [imo, name]);

  useEffect(() => {
    const map = mapRef.current;
    if(!ready || !map?.getSource('ais-track')) return;

    markerRef.current?.remove();
    markerRef.current = null;

    const coords = points.map(coordinate);
    const features = coords.map((c, idx) => ({
      type:'Feature',
      properties:{
        datetime: points[idx]?.datetime || '',
        destination: points[idx]?.destination || '',
        eta: points[idx]?.eta || '',
        latest: idx === points.length - 1,
      },
      geometry:{ type:'Point', coordinates:c }
    }));

    let line = [];
    const flush = () => {
      if(line.length > 1){
        features.push({ type:'Feature', properties:{}, geometry:{ type:'LineString', coordinates:line } });
      }
      line = [];
    };
    for(const c of coords){
      if(line.length && Math.abs(c[0] - line[line.length - 1][0]) > 180) flush();
      line.push(c);
    }
    flush();

    map.getSource('ais-track').setData({ type:'FeatureCollection', features });

    if(!coords.length) return;

    const latest = coords.at(-1);
    const markerEl = buildMarker();
    const markerPopup = new mapboxgl.Popup({ offset:18, closeButton:false }).setHTML(popupHtml({
      name,
      imo,
      datetime: last?.datetime,
      destination: last?.destination,
      eta: last?.eta,
      latest:true,
    }));

    markerRef.current = new mapboxgl.Marker({ element:markerEl, anchor:'center' })
      .setLngLat(latest)
      .setPopup(markerPopup)
      .addTo(map);

    markerEl.addEventListener('mouseenter', () => markerPopup.addTo(map));
    markerEl.addEventListener('mouseleave', () => markerPopup.remove());

    const lngs = coords.map(c => c[0]);
    if(coords.length === 1 || Math.max(...lngs) - Math.min(...lngs) > 180){
      map.easeTo({ center:latest, zoom:6, duration:350 });
    }else{
      const bounds = new mapboxgl.LngLatBounds(coords[0], coords[0]);
      coords.forEach(c => bounds.extend(c));
      map.fitBounds(bounds, { padding:45, maxZoom:8, duration:350 });
    }
  }, [ready,result,identity,name,imo,last,points]);

  return (
    <div data-ais-panel="true" style={{height:'100%',minHeight:0,display:'flex',flexDirection:'column',background:C.bg2,color:C.tx,overflow:'hidden'}}>
      <div style={{display:'flex',alignItems:'center',gap:5,padding:'6px 8px',borderBottom:'1px solid ' + C.bd,flexWrap:'wrap'}}>
        <b style={{fontSize:11,color:C.blue,marginRight:'auto'}}>{name || 'AIS · select a vessel'}{identity ? ' · IMO ' + imo : ''}</b>
        {[1,3,7,14,30].map(d => (
          <button key={d} style={{...btn, background:d === days ? '#24517d' : btn.background}} onClick={() => setDays(d)}>{d}D</button>
        ))}
        <button style={btn} disabled={!identity || busy} onClick={() => { force.current = true; setRevision(v => v + 1); }} title="Refresh selected vessel only">↻</button>
      </div>
      <div style={{flex:1,minHeight:0,position:'relative'}}>
        <div ref={host} style={{position:'absolute',inset:0}} />
        <div style={{position:'absolute',top:8,left:8,maxWidth:'75%',background:'#0b172aeb',borderRadius:4,padding:'5px 8px',fontSize:10,pointerEvents:'none',color:'#b6d4ef'}}>
          {mapError ? 'Map: ' + mapError
            : !identity ? (name ? 'No IMO number available for ' + name : 'Click a vessel in Positions to view its track')
            : error ? 'AIS: ' + error + (showingPrevious ? ' · showing previous track' : '')
            : busy ? (showingPrevious ? 'Loading ' + days + 'D · previous track retained' : 'Loading selected vessel…')
            : !last ? 'No AIS reports in selected period'
            : `${points.length}${points.length === MAX_POINTS ? '+' : ''} reports${cacheHit ? ' · cached' : ''} · latest ${String(last.datetime).replace('T',' ')} UTC`
          }
        </div>
      </div>
      <div style={{fontSize:10,padding:'5px 8px',borderTop:'1px solid ' + C.bd,color:C.dim}}>
        {last
          ? `${last.destination || 'Destination unknown'}${last.eta ? ' · ETA ' + fmtUtc(last.eta) : ''} · hover marker or dots for details`
          : 'On demand · no background AIS downloads'}
      </div>
    </div>
  );
}

can u replace the green locaton button with green arrow circle like this attached



also when hover over add ETA destinatino info and eta date/time



also add datetime when hover over the dots

