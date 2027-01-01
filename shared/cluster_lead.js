'use strict';
// Input contracts: jaimeen77-cmyk/apps, redline-lead and cluster_redline/lead-vehicle.
// Read only. Never send any data to the helper or start a service.
function radar(id,raw,q){
 if(!Number.isInteger(id)||id<0||id>=250||!Number.isInteger(raw)||raw<1||raw>=4090)return null;
 if(q===2||q===15||/NOT_AVAILABLE|INVALID|UNBEFUELLT/.test(String(q)))return null;
 return {id,m:raw/16};
}
class Lead {
 constructor(now){this.now=now;this.inputs={};this.clear();this.sent=false;this.until=0;}
 clear(){this.since=null;this.min=Infinity;this.away=null;this.key=null;}
 direct(v){
  v=v||{};
  this.inputs.Radar={at:this.now(),car:radar(v.frontVehicleObjectID,v.frontVehicleGapX,v.qualifierEventDataFunctionFrontVehicle)};
 }
 helper(msg){
  if(!msg||msg.t!=='lead')return;
  const c=msg.cam,r=msg.radar;
  if(c&&Number.isFinite(c.at)){
   const l=c.lead;
   this.inputs.Camera={at:c.at,car:l&&Number.isInteger(l.id)&&l.id>=0&&l.id<255&&Number.isFinite(l.m)&&l.m>=0.4&&l.m<=250?{id:l.id,m:l.m}:null};
  }
  if(r&&Number.isFinite(r.at)){
   const a=r.front;
   this.inputs.HelperRadar={at:r.at,car:a&&radar(a.id,a.gapX,a.qualifier)};
  }
 }
 read(speed,stage){
  const t=this.now();
  const src=['Radar','Camera','HelperRadar'].find(k=>{
   const p=this.inputs[k];return p&&p.car&&p.at<=t+100&&t-p.at<750;
  });
  const car=src&&this.inputs[src].car;
  const result=car?{distance:car.m,source:src,departure:false}:null;
  if(this.last==null||t-this.last>=750||t<this.last){this.clear();this.until=0;}
  this.last=t;
  if(speed>5){this.sent=false;this.until=0;}
  const stopped=Number.isFinite(speed)&&speed>=0&&speed<1&&stage==='D';
  if(!car||!stopped){
   this.clear();this.until=0;return result;
  }
  const key=src+'/'+car.id;
  if(this.key!==key){
   this.clear();this.key=key;this.until=0;
  }
  if(this.since===null&&car.m<=20)this.since=t;
  this.min=Math.min(this.min,car.m);
  if(this.since!==null&&t-this.since>=1000&&car.m>=this.min+1.5&&!this.sent){
   if(this.away===null)this.away=t;
   if(t-this.away>=300){this.until=t+3000;this.sent=true;}
  }else this.away=null;
  result.departure=t<this.until;
  return result;
 }
}
function listen(lead){
 let socket=null,ended=false,retry=null;
 function open(){
  if(ended)return;
  let buffer='';
  function again(){
   if(ended)return;
   delete lead.inputs.Camera;delete lead.inputs.HelperRadar;
   retry=setTimeout(open,15000);
   if(retry.unref)retry.unref();
  }
  try{socket=require('net').connect('/run/redline-lead/lead.sock');}catch(e){again();return;}
  socket.setEncoding('utf8');
  if(socket.unref)socket.unref();
  socket.on('error',()=>socket.destroy());
  socket.on('close',again);
  socket.on('data',chunk=>{
   buffer+=chunk;
   if(buffer.length>524288){socket.destroy();return;}
   let i;
   while((i=buffer.indexOf('\n'))>=0){
    const line=buffer.slice(0,i);buffer=buffer.slice(i+1);
    try{if(!ended)lead.helper(JSON.parse(line));}catch(e){/* ignore malformed frames */}
   }
  });
 }
 open();
 return ()=>{ended=true;clearTimeout(retry);if(socket)socket.destroy();};
}
function assisted(input) {
    const c = input.cruise || null, lead = input.lead || null;
    const route = input.route, turn = route && route.active ? route.turn : null;
    const distance = lead && lead.distance;
    const target = Number.isFinite(distance) && distance > 0 && distance <= 256;
    const active = !!c && c.state === 'on';
    const acc = !!c && !c.lim && input.accSymbol === true;
    const speed = c && Number.isFinite(c.speed) ? Math.round(c.speed * (input.speedUnit === 'mph' ? 1.609344 : 1)) : 0;
    const tracking = active && acc && target;
    const blocks = active && acc && [1,2,3,4].includes(input.gapBars) ? input.gapBars : 0;
    // BMW speedVehicleCentreOfGravity is km/h, independent of the HUD set speed.
    // Match cluster_redline/lead-vehicle.js for moving headway. At walking
    // speeds keep the projection continuous without reporting fictitious seconds.
    const kmh = input.speed;
    const moving = Number.isFinite(kmh) && kmh >= 12;
    const headway = target && moving ? Math.max(.1, Math.min(9.9, distance / (kmh / 3.6))) : null;
    const displayGap = target ? (moving ? headway : distance / (12 / 3.6)) : null;
    return { c, lead, turn, distance, target, active, acc, speed, tracking, blocks, headway, displayGap };
}
module.exports={Lead,listen,radar,assisted};
