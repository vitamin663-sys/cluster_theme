'use strict';
// Native ID8 M. Coordinates below are the 1600 x 600 artwork inside the
// existing content surface. BMW retains the lamp margins and warning strip.
const { Canvas } = require('./kit/canvas');
const { text, clamp, sub } = require('./idv7');
const { powerPS } = require('./mt_decode');
const { id8Setup } = require('./mt_setup');
const { temperatureRows } = require('./temperatures');
const { LABEL } = require('./mt_modes');
const finite = Number.isFinite, white = '#fffdf8', cyan = '#5cdcff', red = '#ff4a34', green = '#caff70';
const pages = ['default','tyres','map','media','sport','trip','assisted','gmeter','setup','temps'];
const names = {default:'Default',tyres:'Tyres',map:'Map',media:'Media',sport:'Sport display',trip:'Trip',
    assisted:'Assisted View',gmeter:'G-Meter',setup:'Setup',temps:'Temperatures'};
const mapRect = [758,134,474,308];
const fmt = (v,d) => finite(v) ? v.toFixed(d||0) : '--';
const pad = n => ('0'+n).slice(-2);
const fraction = n => finite(n) ? clamp(n,0,1) : 0;
const scale = 1600/2250;
const X = n => Math.round(n*scale);
const Y = n => Math.round((n-225)*scale);
function data() {
    const images=require('./id8_m_art');
    const assets={};
    for (const k of Object.keys(images)) assets[k]={w:images[k].w,h:images[k].h,rgba:images[k].rgba};
    return { assets, colors:{}, components:[{id:'base',type:'image',x:176,y:30,props:{asset:'base'}}] };
}
function prepare(scene) {
    scene.peaks=[0,0,0];
    scene.layout=null;
}
function section(s,id,x,y,w,h,key,fn){
    s.patch(id,{x:176+x,y:30+y,w,h},key,fn);
}
// Use the original offline glyphs, including narrower 1, for both columns.
function digits(cv,pictures,str,right,y,small) {
    let x=right;
    for(let j=str.length-1;j>=0;j--){
        const pic=pictures[(small?'small':'big')+str[j]];
        if(pic){
            x-=pic.w;
            cv.blit(pic,x,y);
        }else{
            x-=45;
            cv.fillRect(x,y+22,42,7,white);
        }
        x-=small?5:7;
    }
}
function gear(i) {
    if (['P','N','R'].includes(i.stage)) return i.stage;
    const n=Number.isInteger(i.gear)&&i.gear>0&&i.gear<=10 ? String(i.gear) : '';
    if (i.gear===-1) return 'R';
    if (!n&&i.stage!=='D') return '--';
    const p=['S','M'].includes(i.program)?i.program:'D';
    return p==='M' ? n||'--' : n+p;
}
function arrow(cv,x,y,left){
    const dir=left?-1:1;
    cv.convex([[x+dir*18,y],[x-dir*3,y-17],[x-dir*3,y+17]],green);
    cv.fillRect(x+(left?0:-18),y-8,18,16,green);
}
// Only transmit the rows between old and new gauge tips on subsequent frames.
function rail(s,left,f,marker) {
    const key=left?'left':'right',src=s.pictures[key],x=left?105:1264,y=left?55:54;
    const top=Math.round((left?X(493-409*f):X(494-411*f))-y);
    const m=finite(marker)?Math.round(X(493-409*marker)-y):null;
    const state=s[key+'State'];
    if(state&&state.top===top&&state.m===m)return;
    const a=state?Math.max(0,Math.min(top,state.top,m===state.m?top:m||top,m===state.m?top:state.m||top)-8):0;
    const b=state?Math.min(src.h,Math.max(top,state.top,m===state.m?top:m||top,m===state.m?top:state.m||top)+9):src.h;
    const bg=s[key+'BG'] || (s[key+'BG']=sub(s.art,176+x,30+y,src.w,src.h));
    const patch=sub(bg,0,a,src.w,b-a);
    const cut=Math.max(0,Math.min(b-a,top-a+4));
    const bytes=src.w*4;
    if(cut<b-a)patch.d.set(src.d.subarray((a+cut)*bytes,b*bytes),cut*bytes);
    function tip(at,colour,small){
        const v=at+y, below=v>165;
        const edge=left?(below?164+(v-165)*.59:164+(165-v)*.56):(below?1491-(v-165)*.60:1491-(165-v)*.55);
        const u=edge-x, sl=(left===below?1:-1)*2;
        const l=left?u-2:u-(small?34:50), r=left?u+(small?32:50):u+1;
        const middle=at-a;
        patch.quad([[l-sl-2,middle-5],[r-sl+2,middle-5],[r+sl+2,middle+5],[l+sl-2,middle+5]],'#030409');
        patch.quad([[l-sl,middle-3],[r-sl,middle-3],[r+sl,middle+3],[l+sl,middle+3]],colour);
    }
    tip(top,white,false);
    if(m!==null)tip(m,marker>0?green:white,true);
    const rect={x:x+176,y:y+a+30,w:src.w,h:b-a};
    for(let row=0;row<rect.h;row++)s.art.d.set(patch.d.subarray(row*bytes,(row+1)*bytes),((rect.y+row)*1920+rect.x)*4);
    s.regions.push({rect,bytes:Buffer.from(patch.d.buffer)});
    s[key+'State']={top,m};
}
function speedFraction(v){return fraction((Math.min(5,v/30)+Math.max(0,v-150)/60)/8);}
function fill(s,k,x,y,f) {
    const p=s.pictures[k],h=Math.round(p.h*fraction(f));
    section(s,k,x,y,p.w,p.h,h,cv=>{
        for(let row=p.h-h;row<p.h;row++){
            if(k==='leftHeel'||k==='rightHeel'){
                const left=k==='leftHeel', centre=left?24+.60*row:66-.60*row;
                const x=Math.max(0,Math.round(centre-23)),end=Math.min(p.w,Math.ceil(centre+23));
                if(end>x)cv.d.set(p.d.subarray((row*p.w+x)*4,(row*p.w+end)*4),(row*p.w+x)*4);
                continue;
            }
            const centre=k==='fuel'?15+.632*row:95-.632*row;
            const left=Math.max(0,Math.floor(centre-10)), right=Math.min(p.w,Math.ceil(centre+10));
            const a=(row*p.w+left)*4,b=(row*p.w+right)*4;
            if(b>a)cv.d.set(p.d.subarray(a,b),a);
        }
    });
}
function cluster(s,i,wide,v,cruise){
    const offset=wide?-47:0;
    const unit=504+offset;
    const mode=gear(i),set=cruise.c&&finite(cruise.speed)&&cruise.speed>0?cruise.speed:null;
    section(s,'velocity',unit-138,210,245,151,JSON.stringify([v,set,cruise.active,cruise.acc,!!cruise.c,cruise.c&&cruise.c.lim]),cv=>{
        digits(cv,s.pictures,String(v===null?'--':v),163,9,false);
        text(cv,'km/h',138,88,23,'#dbefff','center',98);
        if(!cruise.c)return;
        const ink=cruise.active?green:'#a3b2bc';
        if(set)text(cv,String(set),174,42,26,ink,'left',65);
        if(cruise.c.lim)text(cv,'LIM',138,138,23,ink);
        else {
            if(cruise.acc){
                cv.strokeRoundRect(108,98,29,18,5,3,ink);
                cv.line(111,106,134,106,3,ink);
            }
            cv.arc(148,127,14,17,150,385,ink);
            cv.line(148,127,141,116,3,ink);
        }
    });
    const cx=wide?1283:1203;
    section(s,'gear',cx-120,209,165,61,mode,cv=>{
        const main=mode.slice(-1),prefix=mode.slice(0,-1);
        const image=s.pictures['big'+main];
        if(image)cv.blit(image,Math.round(120-image.w/2),11);
        else text(cv,'--',120,55,43);
        if(prefix&&prefix!=='-')digits(cv,s.pictures,prefix,76-12,13,true);
    });
}
function rectBar(cv,x,y,w,n,colour) {
    cv.fillRect(x,y,w,8,'#27436b');
    const len=Math.round(fraction(n)*w);
    if(len)cv.fillRect(x,y,len,8,colour);
}
function status(s,i,get) {
    const t=i.trackData||{}, clock=t.clock||i.clock;
    const time=clock instanceof Date ? {h:clock.getHours(),m:clock.getMinutes()} : clock;
    const outside=i.outside, b=i.brakes||{}, turns=i.turnSignals||{};
    const mode=get('modeTag')===false?'':i.modeName||LABEL[i.modeKey]||'';
    const speedLimit=i.limitSign;
    const msa=i.msa&&i.msa.icon;
    section(s,'status',12,484,1550,105,JSON.stringify([time,i.range,mode,i.modeKey,outside,b,msa,speedLimit]),cv=>{
        const whiteText=(str,x,size,cap)=>text(cv,str,x,87,size,white,'left',cap);
        whiteText(time?pad(get('clock24')===false?time.h%12||12:time.h)+':'+pad(time.m):'--:--',42,30,143);
        whiteText(fmt(i.range)+' km',332,30,141);
        const badge=s.pictures['mode'+i.modeKey];
        if(mode&&badge)cv.blit(badge,643,36);
        else if(mode)text(cv,mode,804,79,27,white,'center',294);
        whiteText((outside>0?'+':'')+fmt(outside,1)+' °C',1414,28,134);
        if(finite(speedLimit)&&speedLimit>0){
            cv.blit(s.pictures.limit,486,-2);
            text(cv,String(Math.round(speedLimit)),522,45,30,'#131521','center',51);
        }
        if(msa){
            cv.blit(s.pictures.msaLamp,1160,-16);
            if(msa!=='active')cv.line(1183,58,1236,3,4,white);
        }
        if(b.showAutoHold)text(cv,'AUTO H',48,15,14,green,'center',85);
    });
    section(s,'parking',10,423,96,61,b.showParkingBrake,cv=>{
        if(b.showParkingBrake)cv.blit(s.pictures.epbLamp,-3,-21);
    });
    const max=i.rpmMax||get('rpmMax')||8000;
    const end=i.shiftPoint||get('shiftPoint')||get('redline')||max-500;
    const start=Math.min(i.shiftStart||get('shiftStart')||end-1400,end-300);
    const count=get('shiftLights')!==false&&finite(i.rpm)?clamp(Math.ceil((i.rpm-start)*8/(end-start)),0,8):0;
    const blink=count===8&&get('shiftFlash')!==false&&Math.floor(Date.now()/200)%2===1;
    section(s,'indicators',300,2,1040,53,[count,blink,turns.left,turns.right].join('/'),cv=>{
        if(turns.left)arrow(cv,396,30,true);
        if(turns.right)arrow(cv,643,30,false);
        if(!blink)for(let n=0;n<count;n++)for(const dir of [1,-1]){
            const x=520-dir*(481-40*n);
            cv.quad([[x,6],[x+38,6],[x+30,27],[x-8,27]],n>=6||count===8?red:'#ffda39');
        }
    });
}
function route(cv,turn){
    if(!turn)return;
    cv.roundRect(35,9,407,76,6,'#101932');
    text(cv,turn.road||turn.say||'--',116,40,23,white,'left',305);
    text(cv,[turn.dist,turn.unit].filter(Boolean).join(' '),116,70,22,cyan,'left',170);
    const angle=(turn.angle||0)*Math.PI/180;
    const dx=Math.sin(angle),dy=-Math.cos(angle),x=75,y=50;
    cv.line(x-18*dx,y-18*dy,x+17*dx,y+17*dy,6,white);
    cv.convex([[x+25*dx,y+25*dy],[x+5*dx+12*dy,y+5*dy-12*dx],[x+5*dx-12*dy,y+5*dy+12*dx]],white);
}
function assistance(cv,a){
    if(!a)return;
    const edges=[686,626,589,556,534],seconds=[0,1,1.4,1.8,2.2];
    const y=h=>Y(h)-80, half=h=>X(14+(h-443)*.37);
    for(let j=0;j<a.blocks;j++){
        const l=edges[j+1],r=edges[j]-(j?5:0);
        cv.quad([[239-half(l),y(l)],[239+half(l),y(l)],[239+half(r),y(r)],[239-half(r),y(r)]],'#c5ff76');
    }
    if(a.target&&finite(a.displayGap)){
        const gap=a.displayGap;
        let pos=503+31/(1+Math.max(0,gap-2.2));
        for(let n=1;n<seconds.length;n++)if(gap<=seconds[n]){
            pos=edges[n-1]+(edges[n]-edges[n-1])*(gap-seconds[n-1])/(seconds[n]-seconds[n-1]);
            break;
        }
        pos=Math.min(654,pos);
        const w=Math.round(30+50*(pos-503)/151),h=Math.round(w*.69);
        if(a.tracking)cv.strokeRoundRect(239-w/2-5,y(pos)-h-4,w+10,h+7,6,2,green);
        const front=cv.frontImage;
        if(front)scaleImage(cv,front,239-Math.floor(w/2),y(pos)-h,w,h);
        if(a.lead&&a.lead.departure)text(cv,'Lead vehicle moved',110,147,20,green,'center',204);
    }
}
function scaleImage(cv,p,x,y,w,h){
    const tile=new Canvas(w,h);
    for(let j=0;j<h;j++)for(let k=0;k<w;k++){
        const src=(Math.floor(j*p.h/h)*p.w+Math.floor(k*p.w/w))*4;
        const at=(j*w+k)*4;
        for(let n=0;n<4;n++)tile.d[at+n]=p.d[src+n];
    }
    cv.blit(tile,x,y);
}
function renderWidget(cv,s,id,i,values){

    const label=(str,x,y,w,size,color)=>text(cv,str,x,y,size||22,color||white,'center',w);
    const simple=(n,d)=>fmt(n,d);
    if(id==='map'&&!i.mapLive)label(i.mapStatus||'Waiting for map',237,180,410);
    if(id==='tyres'){
        ['FL','FR','RL','RR'].forEach((k,j)=>{
            const x=j%2?347:126,y=j>1?275:114;
            label(simple((i.tyres||{})[k],i.pUnit==='bar'?1:0)+' '+(i.pUnit||''),x,y,99,20);
            const temp=(i.tyreTemps||{})[k];
            const f=i.tUnit==='F';
            label(fmt(f&&finite(temp)?temp*1.8+32:temp)+(f?' °F':' °C'),x,y+33,98,20);
        });
    }
    if(id==='media'){
        const m=i.media||{};
        if(s.album)cv.blit(s.album,142,19);
        label(m.title||i.title||'--',238,269,380,24);
        label(m.artist||i.artist||'--',238,299,355,22,cyan);
        if(m.duration>0&&finite(m.position)){
            const left=Math.max(0,Math.round(m.duration-m.position));
            label('- '+Math.floor(left/60)+':'+pad(left%60),358,326,98,21);
            rectBar(cv,50,337,378,m.position/m.duration,red);
        }
    }
    if(id==='sport'){
        values.forEach((v,j)=>{
            const bar=86-j*30,top=157+j*51;
            const ratio=fraction(v/[800,700,35][j]);
            const len=Math.round(201*ratio),x=bar+10;
            if(len>0)cv.quad([[x,top+2],[x+len,top+2],[x+len-5,top+12],[x-5,top+12]],'#ff6742');
            const peak=bar+8+Math.round(200*fraction(s.peaks[j]/[800,700,35][j]));
            cv.line(peak,top+1,peak-10,top+19,4,white);
            label(fmt(v,j===2?1:0)+' '+['Nm','PS','psi'][j],bar+271,top+18,113,23);
        });
    }
    if(id==='trip'){
        const d=i.driveTrip||{};
        label('Since start',238,40,370,25);
        label(fmt(d.average,1),82,122,78,22);
        label(d.unit||'',405,122,96,19);
        const fill=Math.round(224*fraction(d.fill));
        if(fill)cv.quad([[128,109],[128+fill,109],[124+fill,117],[124,117]],white);
        label('Total '+fmt(finite(d.totalKm)?d.totalKm:i.odoKm)+' km    /    '+fmt(d.tripKm,1)+' km',239,349,441,24);
    }
    if(id==='assisted'){
        cv.frontImage=s.pictures.targetAV;
        assistance(cv,i.assisted);
    }
    if(id==='gmeter'){
        const g=i.gMeter||{},k=g.scale||1;
        const x=239,y=189;
        const peak=g.peaks||[];
        [[x,94],[x+118,y+7],[x,293],[x-118,y+7]].forEach(([a,b],n)=>label(fmt(peak[n],2),a,b,78,20));
        label(k.toFixed(1)+' G',336,331,83,17);
        if(finite(g.x)&&finite(g.y)){
            const radii=g.radii||[];
            const pts=radii.map((d,j)=>[x+102*d*Math.cos(j*2*Math.PI/radii.length)/k,y+102*d*Math.sin(j*2*Math.PI/radii.length)/k]);
            if(pts.length>1)cv.polyline(pts.concat([pts[0]]),2,'#ff8986');
            const dx=x+clamp(g.x/k,-1,1)*87,dy=y+clamp(g.y/k,-1,1)*87;
            cv.line(dx-12,dy,dx+12,dy,2,white);
            cv.line(dx,dy-12,dx,dy+12,2,white);
            cv.circle(dx,dy,6,white);
        }
    }
    if(id==='setup'){
        values.rows.forEach((row,j)=>{
            const y=105+j*55.5;
            text(cv,row,150,y,23,white,'left',256);
            const n=values.counts[j],w=232/n;
            for(let b=0;b<n;b++)cv.fillRect(151+w*b,y+8,w-6,6,b<values.levels[j]?cyan:'#587295');
        });
    }
    if(id==='temps'){
        values.forEach((r,j)=>{
            const x=122,y=98+62.5*j,at=x+224*r.fraction;
            if(r.value!==null){
                cv.fillRect(x,y+7,Math.round(at-x),4,white);
                cv.line(at-5,y+16,at+4,y,3,white);
            }
            label(fmt(r.value),388,y+8,69,24);
        });
    }
    if(['assisted','map'].includes(id))route(cv,i.route&&i.route.active&&i.route.turn);
}
function contents(i,id) {
    const t=i.trackData||{};
    switch(id){
    case 'setup': return i.setupValues||id8Setup({t,mode:i.modeKey||t.mode||null});
    case 'sport': return [i.torque,powerPS(i.torque,i.rpm),finite(i.boost)?i.boost*14.5038:null];
    case 'temps': return temperatureRows(i);
    case 'assisted': return i.assisted;
    case 'tyres': return [i.tyres,i.tyreTemps,i.pUnit,i.tUnit];
    case 'media': {
        const m=i.media||{};
        return [m.title,m.artist,i.title,i.artist,m.playing,Math.floor(m.position),m.duration];
    }
    case 'trip': return [i.driveTrip,i.odoKm];
    case 'gmeter': return i.gMeter;
    case 'map': return [i.mapLive,i.mapStatus];
    default: return null;
    }
}
function fade(dst,old,alpha){
    for(let j=0;j<dst.d.length;j++)dst.d[j]=old.d[j]+(dst.d[j]-old.d[j])*alpha;
}
function body(s,i,get,v,cruise){
    const page=get('info')===false?'default':s.page;
    const wide=page!=='default';
    const key=wide?'open':'closed',now=Date.now();
    // Restore the empty panel before caching new speed/gear cutouts.
    if(s.layout!==key){
        s.layout=key;
        // The default and expanded backgrounds extend around the two small gauges.
        // Repaint their live fills after the background, even with unchanged data.
        delete s.cache.fuel;
        delete s.cache.oil;
        delete s.cache.velocity;
        delete s.cache.gear;
        delete s.cache.widget;
        section(s,'layout',278,79,1090,370,key,cv=>{
            if(wide)cv.blit(s.pictures.panel,-32,0);
        });
        s.fade=null;
    } else if(wide&&page!==s.activePage){
        s.fade={prev:sub(s.art,744,110,519,370),at:now};
    }
    s.activePage=page;
    if(wide){
        if(page==='media'){
            const url=i.media&&i.media.cover||'';
            if(s.albumURL!==url){
                s.albumURL=url;
                s.album=require('./id8_cover').album(url);
                if(s.cache.widget)s.cache.widget.value=null;
            }
        }else if(s.albumURL){
            s.albumURL=''; s.album=null;
        }
        const values=contents(i,page);
        const mix=s.fade?fraction((now-s.fade.at)/260):1;
        const turn=i.route&&i.route.active&&i.route.turn;
        const stamp=JSON.stringify([page,values,page==='sport'&&s.peaks,(page==='map'||page==='assisted')&&turn,mix]);
        section(s,'widget',568,80,519,370,stamp,cv=>{
            if(s.pictures[page])cv.blit(s.pictures[page],0,0);
            const content=sub(cv,14,0,475,370);
            renderWidget(content,s,page,i,values);
            cv.blit(content,14,0);
            if(mix<1)fade(cv,s.fade.prev,mix);
        });
        if(mix===1)s.fade=null;
    }
    cluster(s,i,wide,v,cruise);
}
function draw(s,i) {
    const get=s.get, max=i.rpmMax||get('rpmMax')||8000;
    const v=finite(i.speed)&&i.speed>=0?Math.min(999,Math.round(i.speed*(1+(get('speedCal')||0)/100))):null;
    const cruise=i.assisted||{};
    // M Track owns the drive session, including ignition resets and theme switches.
    const peaks=i.trackData && i.trackData.peaks;
    if (peaks) {
        s.peaks=[peaks[1],peaks[0],peaks[2]*14.5038];
    } else {
        contents(i,'sport').forEach((n,k)=>{if(finite(n))s.peaks[k]=Math.max(n,s.peaks[k]);});
    }
    const rev=fraction(i.rpm/max);
    rail(s,true,speedFraction(v||0),cruise.active&&cruise.speed>0?speedFraction(cruise.speed):null);
    rail(s,false,rev,null);
    body(s,i,get,v,cruise);
    fill(s,'fuel',290,313,finite(i.fuel)?i.fuel/(get('tankLitres')||83):0);
    fill(s,'oil',1242,314,finite(i.oil)?(i.oil-50)/100:0);
    fill(s,'leftHeel',226,365,v>0?1:0);
    fill(s,'rightHeel',1230,370,i.rpm>0?1:0);
    status(s,i,get);
}
module.exports={id:'id8-m',name:'ID8 M',pages,names,mapRect,prepare,draw,values:()=>({}),data};
