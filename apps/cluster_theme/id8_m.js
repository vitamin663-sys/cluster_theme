'use strict';
// v34 on the native 1920 x 720 cluster. The body, all BC layers and SVG
// glyphs come from the same local original (tools/import_id8.js).
const { Canvas } = require('./kit/canvas');
const { text:kitText, clamp, sub, put, changedBounds } = require('./idv7');
const { powerPS } = require('./mt_decode');
const { id8Setup } = require('./mt_setup');
const { temperatureRows } = require('./temperatures');
const { LABEL } = require('./mt_modes');
const finite = Number.isFinite, white = '#fffdf8', cyan = '#5cdcff', red = '#ff4a34', green = '#caff70';
const pages = ['default','tyres','map','media','sport','trip','assisted','gmeter','setup','temps'];
const names = {default:'Default',tyres:'Tyres',map:'Map',media:'Media',sport:'Sport display',trip:'Trip',
    assisted:'Assisted View',gmeter:'G-Meter',setup:'Setup',temps:'Temperatures'};
// Transform the v34 face and live dials together at presentation time.
// Packed texture coordinates and incremental uploads stay in the original grid.
const gearWindow=require('./mt_config').CAR.gearWindow;
// Source rectangles below the dial and at its bottom left move as one strip.
// The first fully clear row below both rails is 583; the side atlas starts at 506.
const dial={scale:1.05,top:4,split:583,drop:55,lampsX:224,lampsY:506,gear:gearWindow,gearX};
const view={panel:{x:0,y:0,w:1920,h:720},source:{x:0,y:0,w:1920,h:720},dial};
const panelX=x=>Math.round(960+(x-960)*dial.scale);
const panelY=y=>Math.round(y*dial.scale+dial.top);
const mapRect=[panelX(698),panelY(125),panelX(1267)-panelX(698),panelY(495)-panelY(125)];
function gearX(get){
    const x=get('gearWindowX');
    return finite(x)&&x>0?x:gearWindow.x;
}
const fmt = (v,d) => finite(v) ? v.toFixed(d||0) : '--';
const pad = n => ('0'+n).slice(-2);
const fraction = n => finite(n) ? clamp(n,0,1) : 0;
// Live telemetry is in physical panel pixels. The source viewBox is kept in the
// compiler. Inline draw calls below use the v34 logical grid for live overlays.
const scale=1600/2250;
const X=n=>Math.round(n*scale);
const Y=n=>Math.round((n-225)*scale);
const ratio=1920/1600;
const px=v=>Math.round(v*ratio);
function data(){
    const images=require('./id8_m_art');
    return {lazy:true,opaqueBase:true,packedRGB:true,pages,assets:images,colors:{},components:[{id:'base',type:'image',x:0,y:0,props:{asset:'base'}}]};
}
function prepare(s){
    s.peaks=[0,0,0];
    s.layout=null;
    if(s.widgets)return;
    s.levelBacks=['oil','fuel'].map(name=>{
        const img=s.pictures[name],x=name==='oil'?1470:348,y=name==='oil'?377:375;
        return {x,y,base:sub(s.art,x,y,img.w,img.h)};
    });
    for (const [side,x] of [['left',126],['right',1488]]) {
        const pic=s.pictures[side];
        s[side+'BG']=sub(s.art,x,65,pic.w,pic.h);
    }
}

function synced(s,key,x,y,w,h,stamp,draw){
    s.patch(key,{x,y,w,h},stamp,draw);
}

// Only live primitives need coordinates. Backgrounds are whole native v34
// captures. Do not pass them through a scaled canvas or substitute theme fonts.
function live(layer){
    const pts=list=>list.map(([x,y])=>[px(x),px(y)]);
    return {
        canvas:layer, w:layer.w/ratio,h:layer.h/ratio,
        blit:(p,x,y)=>layer.blit(p,px(x),px(y)),
        fillRect:(x,y,w,h,k)=>layer.fillRect(px(x),px(y),px(w),px(h),k),
        circle:(x,y,r,k)=>layer.circle(px(x),px(y),px(r),k),
        quad:(points,k)=>layer.quad(pts(points),k),
        convex:(points,k)=>layer.convex(pts(points),k),
        line:(x,y,x2,y2,d,k)=>layer.line(px(x),px(y),px(x2),px(y2),px(d),k),
        roundRect:(x,y,w,h,r,k)=>layer.roundRect(px(x),px(y),px(w),px(h),px(r),k),
        strokeRoundRect:(x,y,w,h,r,d,k)=>layer.strokeRoundRect(px(x),px(y),px(w),px(h),px(r),px(d),k),
        polyline:(points,d,k)=>layer.polyline(pts(points),px(d),k)
    };
}
function text(cv,value,x,y,h,colour,align,width){
    return kitText(cv.canvas,value,px(x),px(y),px(h),colour,align,px(width));
}
function section(s,id,x,y,w,h,stamp,draw){
    synced(s,id,px(x),px(y),px(w),px(h),stamp,layer=>draw(live(layer)));
}
function digits(cv,pictures,str,right,y,small) {
    let edge=right;
    for(let j=str.length-1;j>=0;j--){
        const pic=pictures[(small?'small':'big')+str[j]];
        if(pic){
            cv.blit(pic,Math.round(edge-pic.w),y);
            edge-=pic.w+(small?6:8);
        }else{
            cv.fillRect(edge-45,y+25,40,6,white);
            edge-=56;
        }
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
// The preview's dial paths are in photo coordinates, separate from the BC SVG.
const speedPath = [[57,257,347],[214,169,257],[224,164,251],[231,162,247],[242,165,245],[255,171,246],[268,179,253],[487,307,368],[494,313,373]];
const rpmPath = [[57,1384,1474],[219,1477,1568],[232,1484,1573],[245,1491,1570],[258,1495,1563],[274,1491,1554],[493,1358,1422]];
const speedTicks = [493,441,389,337,285,232,182,133,84];
const gaugeScale = 1920/1687.5;
function speedY(value){
    const q=clamp(Math.min(5,value/30)+Math.max(0,value-150)/60,0,8);
    const j=Math.min(7,Math.floor(q));
    return speedTicks[j]+(speedTicks[j+1]-speedTicks[j])*(q-j);
}
// Only transmit the rows crossed by the moving tip and the cruise marker.
function rail(s,left,position,marker) {
    const key=left?'left':'right', src=s.pictures[key], x=left?126:1488, y=65;
    const top=Math.round(position*gaugeScale)-y;
    const m=finite(marker)?Math.round(speedY(marker)*gaugeScale)-y:null;
    if(s.widgets){
        const makeTip=(at,small)=>{
            const v=(at+y)/gaugeScale, points=left?speedPath:rpmPath;
            let j=1;
            while(j<points.length-1&&v>points[j][0])j++;
            const lo=points[j-1],hi=points[j],t=(v-lo[0])/(hi[0]-lo[0]);
            const edge=n=>(lo[n]+(hi[n]-lo[n])*t)*gaugeScale-x;
            const l=edge(1)-(left?2:4), r=small?l+36:edge(2)+(left?6:1);
            return [l,at,r-l,(left===(v<232)?-1:1)*2];
        };
        s.widgets.set(left?'u_left':'u_right',makeTip(top,false));
        if(left){
            const indicator=m===null?[0,0,0,0]:makeTip(m,true);
            if(marker<=0)indicator[2]=-indicator[2];
            s.widgets.set('u_cruise',indicator);
        }
        return;
    }
    const state=s[key+'State'];
    if(state&&state.top===top&&state.m===m)return;
    const rows=[top];
    if(state) {
        rows.push(state.top);
        if(state.m!==m){
            if(m!==null)rows.push(m);
            if(state.m!==null)rows.push(state.m);
        }
    }
    const a=state?Math.max(0,Math.min(...rows)-8):0;
    const b=state?Math.min(src.h,Math.max(...rows)+9):src.h;
    const bg=s[key+'BG'];
    // The long rails cross the BC background and oil / fuel rectangles.
    // Keep their live pixels outside the painted strip, even after a page change.
    const patch=sub(s.art,x,y+a,src.w,b-a);
    const bytes=src.w*4;
    const tips=[];
    for(let row=a;row<b;row++){
        // All coloured pixels on a row belong to a single continuous rail.
        const offset=row*bytes;
        let start=0,end=bytes;
        while(start<end&&!src.d[offset+start+3])start+=4;
        while(end>start&&!src.d[offset+end-1])end-=4;
        if(start<end)patch.d.set(bg.d.subarray(offset+start,offset+end),(row-a)*bytes+start);
        for(const old of s[key+'Tips']||[]){
            if(Math.abs(row-old.row)>7)continue;
            if(old.x>=old.end)continue;
            patch.d.set(bg.d.subarray(offset+old.x,offset+old.end),(row-a)*bytes+old.x);
        }
    }
    const start=Math.max(a,top+5);
    if(start<b)patch.blit(sub(src,0,start,src.w,b-start),0,start-a);
    function tip(at,colour,small){
        const v=(at+y)/gaugeScale, points=left?speedPath:rpmPath;
        let j=1;
        while(j<points.length-1&&v>points[j][0])j++;
        const lo=points[j-1],hi=points[j],t=(v-lo[0])/(hi[0]-lo[0]);
        const edge=n=>(lo[n]+(hi[n]-lo[n])*t)*gaugeScale-x;
        const sl=(left===(v<232)?-1:1)*2;
        const l=edge(1)-(left?2:4), r=small?l+36:edge(2)+(left?6:1);
        tips.push({row:at,x:Math.max(0,Math.floor(l-6))*4,end:Math.min(src.w,Math.ceil(r+6))*4});
        const mid=at-a;
        patch.convex([[l-sl-2,mid-6],[r-sl+2,mid-6],[r+sl+2,mid+6],[l+sl-2,mid+6]],'#030409');
        patch.convex([[l-sl,mid-3],[r-sl,mid-3],[r+sl,mid+3],[l+sl,mid+3]],colour);
    }
    tip(top,white,false);
    if(m!==null)tip(m,marker>0?green:white,true);
    const rect=changedBounds(s.art,patch,x,y+a);
    put(s.art,patch,x,y+a);
    if(rect)s.regions.push({rect});
    s[key+'Tips']=tips;
    s[key+'State']={top,m};
}
function fill(s,k,x,y,f) {
    const p=s.pictures[k],h=Math.round(p.h*fraction(f));
    if(s.widgets){
        s.widgets.set('u_'+k,[p.h-h,0,0,0]);
        return;
    }
    synced(s,k,px(x),px(y),p.w,p.h,h,cv=>{
        if(h)cv.blit(sub(p,0,p.h-h,p.w,h),0,p.h-h);
    });
}
// Original v34 outlines for changing digits. Static captions use the same
// offline type as the preview; live song/road names still use the HU font.
function caption(cv,s,key,x,y,align){
    const label=s.pictures['label'+key];
    if(!label)return false;
    const left=x-(align==='right'?label.w:align==='left'?0:label.w/2);
    cv.blit(label,Math.round(left),Math.round(y-label.h/2));
    return true;
}
function numberFace(cv,s,str,x,y,width,height,align){
    let glyph=0;
    const letters=String(str).split('');
    const advance=c=>({'.':33,':':44,'+':78,'-':83,'1':74}[c]||110);
    const total=letters.reduce((v,c)=>v+advance(c),-8);
    const scale=width/total;
    let at=x-(align==='right'?width:align==='left'?0:width/2);
    for(const c of letters){
        const icon=s.pictures['face'+c];
        if(icon){
            const w=Math.max(1,Math.round((c==='1'?86:100)*scale));
            if(cv.reading)cv.reading(glyph++,c,px(Math.round(at)),px(w));
            else scaleImage(cv,icon,Math.round(at),Math.round(y),w,Math.round(height));
        }
        at+=scale*advance(c);
    }
}
function scaledWidth(value,height){
    return String(value).split('').reduce((a,c)=>a+(c==='1'?16:c==='.'?8:24),0)*height/24;
}
function scaledNumber(cv,s,str,x,y,height,align){
    const w=scaledWidth(str,height);
    numberFace(cv,s,str,x,y,w,height,align);
    return w;
}
function cluster(s,i,wide,v,cruise){
    const offset=wide?-47:0;
    const unit=504+offset;
    const mode=gear(i),set=cruise.c&&finite(cruise.speed)&&cruise.speed>0?cruise.speed:null;
    if(s.widgets){
        const str=String(v===null?'--':v).split('').reverse();
        const codes=[0,1,2].map(n=>str[n]===undefined?-1:str[n]==='-'?16:Number(str[n]));
        s.widgets.set('u_motion',codes.concat(Math.round((742.5-(wide?66:0))*1920/2250)));
    }
    section(s,'velocity',unit-138,210,245,151,JSON.stringify([s.widgets?null:v,set,cruise.active,cruise.acc,!!cruise.c,cruise.c&&cruise.c.lim]),cv=>{
        if(!s.widgets)digits(cv.canvas,s.pictures,String(v===null?'--':v),Math.round((742.5-(wide?66:0))*1920/2250)-px(unit-138),Math.round((533-225)*1920/2250)-px(210),false);

        if(!cruise.c)return;
        const ink=cruise.active?green:'#a3b2bc';
        if(set)text(cv,String(set),174,42,26,ink,'left',65);
        const kind=cruise.c.lim?'lim':cruise.acc?'acc':'cc';
        const dial=s.pictures[kind+'Dial'];
        if(dial){
            const icon=sub(dial,0,0,dial.w,dial.h);
            const tint=cruise.active?[202,255,112]:[155,169,190];
            for(let j=0;j<icon.d.length;j+=4)if(icon.d[j+3]){
                icon.d[j]=tint[0];icon.d[j+1]=tint[1];icon.d[j+2]=tint[2];
            }
            cv.blit(icon,104,95);
        }
    });
    const cx=wide?1283:1203;
    if(s.widgets&&mode!=='--'){
        const main=mode.slice(-1),prefix=mode.slice(0,-1);
        const code=main==='1'?15:'0123456789PNRDS'.indexOf(main);
        const image=main==='1'?s.pictures.manualOne:s.pictures['big'+main];
        const anchor=(1691+(wide?113:0))*1920/2250;
        const first=prefix.length>1?Number(prefix[0]):15;
        const last=prefix.length?Number(prefix.slice(-1)):15;
        s.widgets.set('u_gear',[Math.round(anchor-image.w/2),code,Math.round(anchor-62*1920/2250),16*first+last]);
        // The missing-gear label uses the kit font. Clear its old pixels once.
        if(!s.cache.gear||s.cache.gear.value!=='--')return;
    }else if(s.widgets)s.widgets.set('u_gear',[0,-1,0,255]);
    section(s,'gear',cx-120,209,165,61,s.widgets&&mode!=='--'?'':mode,cv=>{
        if(s.widgets&&mode!=='--')return;
        const main=mode.slice(-1),prefix=mode.slice(0,-1);
        const image=main==='1'&&s.pictures.manualOne||s.pictures['big'+main];
        const anchor=(1691+(wide?113:0))*1920/2250-px(cx-120);
        if(image)cv.canvas.blit(image,Math.round(anchor-image.w/2),Math.round((535-225)*1920/2250)-px(209));
        else text(cv,'--',120,55,43);
        if(prefix&&prefix!=='-')digits(cv.canvas,s.pictures,prefix,Math.round(anchor-62*1920/2250),Math.round((538-225)*1920/2250)-px(209),true);
    });
}
function status(s,i,get) {
    const t=i.trackData||{}, clock=t.clock||i.clock;
    const time=clock instanceof Date ? {h:clock.getHours(),m:clock.getMinutes()} : clock;
    const outside=i.outside, b=i.brakes||{}, turns=i.turnSignals||{};
    const mode=get('modeTag')===false?'':i.modeName||LABEL[i.modeKey]||'';
    const speedLimit=i.limitSign;
    const msa=i.msa&&i.msa.icon;
    // Leave space beside the factory letter on both BC layouts.
    const msaX=Math.max(s.layout==='closed'?1464:1500,gearX(get)+gearWindow.w+4);
    section(s,'status',12,474,1588,115,JSON.stringify([time&&time.h,time&&time.m,get('clock24'),fmt(i.range),mode,i.modeKey,outside>0,fmt(outside,1),b.showAutoHold,msa,msaX,speedLimit,s.layout]),cv=>{
        const xTime=75;
        const hh=time?(get('clock24')===false?time.h%12||12:time.h):null;
        numberFace(cv,s,time?pad(hh)+':'+pad(time.m):'--:--',xTime,46,97,21,'left');

        const distance=fmt(i.range),width=distance.length<=2?45:distance.length*20;
        numberFace(cv,s,distance,337,45,width,21,'left');
        caption(cv,s,'km',339+width,55,'left');
        const modePic=s.pictures['mode'+i.modeKey];
        if(mode&&modePic)cv.canvas.blit(modePic,755-px(12),594-px(474));
        else if(mode)text(cv,mode,804,77,27,white,'center',294);
        const temp=(outside>0?'+':'')+fmt(outside,1);
        numberFace(cv,s,temp,1436,49,98,21,'left');
        caption(cv,s,'°C',1537,59,'left');
        if(finite(speedLimit)&&speedLimit>0){
            // Keep the complete rim within the 656 stored rows before the footer moves.
            scaleImage(cv.canvas,s.pictures.limit,590-px(12),584-px(474),85,85);
            text(cv,String(Math.round(speedLimit)),522,54,speedLimit>=100?25:33,'#121217','center',54);
        }
        if(msa){
            cv.canvas.blit(msa==='active'?s.pictures.msaLamp:s.pictures.msaBlocked,msaX-px(12),583-px(474));
        }
        if(b.showAutoHold)cv.canvas.blit(s.pictures.holdLamp,25-px(12),574-px(474));
    });
    section(s,'parking',10,422,96,52,b.showParkingBrake,cv=>{
        if(b.showParkingBrake)cv.canvas.blit(s.pictures.epbLamp,36-px(10),506-px(422));
    });
    const max=i.rpmMax||get('rpmMax')||8000;
    const end=i.shiftPoint||get('shiftPoint')||get('redline')||max-500;
    const start=Math.min(i.shiftStart||get('shiftStart')||end-1400,end-300);
    const count=get('shiftLights')!==false&&finite(i.rpm)?clamp(Math.ceil((i.rpm-start)*8/(end-start)),0,8):0;
    const blink=count===8&&get('shiftFlash')!==false&&Math.floor(Date.now()/200)%2===1;
    // Use each arrow's full native rectangle for both draw and blink-off.
    // A single blink must not re-upload the entire shift-light bank.
    function arrow(key,x,on){
        const pic=s.pictures[key];
        synced(s,key,x,9,pic.w,pic.h,!!on,layer=>{
            if(on)layer.blit(pic,0,0);
        });
    }
    arrow('turnLeft',800,turns.left);
    arrow('turnRight',1091,turns.right);
    if(s.widgets){
        s.widgets.set('u_shift',[count,blink?1:0,0,0]);
        return;
    }
    section(s,'indicators',300,2,1040,30,[count,blink].join('/'),cv=>{
        if(count)for(let n=0;n<8;n++)for(const dir of [1,-1]){
            const x=Math.round(X(464+(dir===1?0:1382)+57*n*dir))-300;
            const pic=s.pictures[blink||n>=count?'shiftOff':n===6||count===8?'shiftRed':'shiftGold'];
            cv.blit(pic,dir===1?x:x-pic.w,8);
        }
    });
}
function route(cv,turn){
    if(!turn)return;
    cv.roundRect(43,12,391,75,4,'#131d32');
    const road=Array.from(turn.road||turn.say||'--');
    text(cv,road.slice(0,12).join('')+(road.length>12?'…':''),121,42,23,white,'left',296);
    text(cv,[turn.dist,turn.unit].filter(v=>v!=null).join(' '),121,74,23,white,'left',141);
    if(finite(turn.minutes)&&turn.minutes>=0)text(cv,Math.ceil(turn.minutes)+' min',273,74,22,white,'left',108);
    cv.quad([[402,69],[411,47],[420,69],[411,65]],white);
    const degrees=turn.angle||0,dir=degrees>0?1:-1;
    const angle=Math.abs(degrees)>60?0:Math.abs(degrees)*Math.PI/180;
    const c=Math.cos(angle),sn=Math.sin(angle);
    const path=pts=>cv.polyline(pts.map(([x,y])=>[82+dir*X(c*x-sn*y),49+X(sn*x+c*y)]),6,white);
    if(turn.kind==='uturn'){
        const loop=[[-17,30],[-17,-8]];
        for(let n=1;n<=12;n++)loop.push([-17*Math.cos(n*Math.PI/12),-8-17*Math.sin(n*Math.PI/12)]);
        path(loop.concat([[17,20]]));
        path([[3,6],[17,21],[31,6]]);
    }else if(Math.abs(degrees)>60){
        path([[-15,32],[-15,-10],[26,-10]]);
        path([[10,-26],[26,-10],[10,6]]);
    }else{
        path([[0,29],[0,-27]]);
        path([[-17,-10],[0,-27],[17,-10]]);
    }
}
function vehicleProjection(a,pictures){
        const edges=[686,626,589,556,534],seconds=[0,1,1.4,1.8,2.2];
        const gap=a.displayGap;
        let pos=503+31/(1+Math.max(0,gap-2.2));
        for(let n=1;n<seconds.length;n++)if(gap<=seconds[n]){
            pos=edges[n-1]+(edges[n]-edges[n-1])*(gap-seconds[n-1])/(seconds[n]-seconds[n-1]);
            break;
        }
        pos=Math.min(654,pos);
        const front=a.tracking?pictures.trackedAV:pictures.targetAV;
        const scale=(.37+.57*(pos-503)/151)/(1.875*ratio);
        const width=Math.round(front.w*scale),height=Math.round(front.h*scale);

    return {front,scale,width,height,pos};
}
function assistance(cv,a,pictures){
    if(!a)return;
    // v34 road patches already include the Z4 above the distance markings.
    if(a.blocks)cv.canvas.blit(pictures['gap'+a.blocks],892-698,262-96);
    if(a.target&&finite(a.displayGap)){
        const {front,scale,width,height,pos}=vehicleProjection(a,pictures);
        // The rear tyres sit at the original v34 projection point.
        scaleImage(cv,front,239-width/2,Y(pos)-80-128*scale,width,height);
        if(a.lead&&a.lead.departure)text(cv,'Lead vehicle moved',110,147,20,green,'center',204);
    }
}
function scaleImage(cv,p,x,y,w,h){
    w=Math.max(1,px(w));h=Math.max(1,px(h));
    const tile=new Canvas(w,h);
    for(let j=0;j<h;j++)for(let k=0;k<w;k++){
        const src=(Math.floor(j*p.h/h)*p.w+Math.floor(k*p.w/w))*4;
        const at=(j*w+k)*4;
        for(let n=0;n<4;n++)tile.d[at+n]=p.d[src+n];
    }
    cv.blit(tile,x,y);
}
// Reuse the original four SVG anchors, yellow/white separators, path
// advances and unit alignment. Only the numeric content comes from TPMS.
function tyres(cv,s,i) {
    ['FL','FR','RL','RR'].forEach((corner,j)=>{
        const right=(j%2)===1;
        const x=[927,1240,929,1237][j],y=j<2?497:724;
        const pressure=(i.tyres||{})[corner],temp=(i.tyreTemps||{})[corner];
        const f=i.tUnit==='F', unit=i.pUnit||'bar';
        const field=(n,unit,upper)=>{
            const value=fmt(n,upper&&unit==='bar'?1:0);
            const width=upper?57:48;
            const left=right?upper?79:78:upper?7:16;
            const height=25;
            if(!s.widgets||!cv)numberFace(s.widgets?s.widgets.row(j*2+(upper?0:1)):cv,s,value,X(x+left)-582,Y(y+(upper?-33:9))-80,X(width),X(height),'left');
            const label=s.pictures['unit'+unit];
            if(label&&cv){
                const edge=right?74:upper?70:69;
                const start=X(x+edge)-582;
                cv.blit(label,start-(right?label.w/ratio:0),Y(y+(upper?-9:34))-80-28/ratio);
            }
        };
        field(pressure,unit,true);
        field(f&&finite(temp)?temp*1.8+32:temp,f?'°F':'°C',false);
    });
}
function renderWidget(cv,s,id,i,values){
    const label=(str,x,y,w,size,color)=>text(cv,str,x,y,size||22,color||white,'center',w);
    if(id==='map'&&values){
        caption(cv,s,'지도 표시 미지원',237,180);
    }
    if(id==='tyres')tyres(cv,s,i);
    if(id==='media'){
        const m=i.media||{};
        if(s.album)cv.blit(s.album,142,19);
        const title=m.title||i.title,artist=m.artist||i.artist;
        if(title&&!caption(cv,s,title,238,261))label(title,238,269,380,29);
        if(!title)caption(cv,s,'재생 중인 곡 없음',238,262);

        if(artist&&!caption(cv,s,artist,238,299))label(artist,238,308,355,27,'#35caff');
        if(title&&!artist)caption(cv,s,'알 수 없는 아티스트',238,300);
        if(m.duration>0&&finite(m.position)){
            const left=Math.max(0,Math.ceil(m.duration-m.position));
            text(cv,'- '+Math.floor(left/60)+':'+pad(left%60),429,326,26,'#b0ddff','right',95);
            const elapsed=s.widgets?0:Math.round(378*fraction(m.position/m.duration));
            if(elapsed)cv.quad([[50,337],[50+elapsed,337],[50+elapsed-Math.min(elapsed,4),345],[50,345]],'#ff3311');
        }
    }
    if(id==='sport'){
        values.forEach((v,j)=>{
            const x=X(942-42*j)-582,y=Y(558+72*j)-80;
            const max=[600,400,2.5*14.5038][j];
            const len=Math.round(X(267)*fraction(v/max)),start=x+17;
            if(len>0)scaleImage(cv,s.pictures.sportFill,start-5,y,len+5,10);
            const peak=x+15+X(260*fraction(s.peaks[j]/max));
            cv.quad([[peak,y],[peak+5,y],[peak-5,y+18],[peak-10,y+18]],white);
            const reading=finite(v)?fmt(Math.max(0,v),j===2?1:0):'--';
            const w=scaledNumber(cv,s,reading,x+227,y-1,20,'left');
            caption(cv,s,['Nm','PS','psi'][j],x+233+w,y+9,'left');
        });
    }
    if(id==='trip'){
        const d=i.driveTrip||{};

        if(!s.widgets)scaledNumber(cv,s,fmt(d.average,1),99,103,17,'right');
        if(!caption(cv,s,d.unit,375,113,'left'))label(d.unit||'',406,121,90,20);
        const fill=s.widgets?0:Math.round(227*fraction(d.fill));
        if(fill)cv.quad([[122,117],[128,109],[128+fill,109],[122+fill,117]],white);
        if(fill&&fill<227)cv.line(122+fill,117,128+fill,109,2,'#00122d');
        const {left,total,trip,totalW,tripW}=tripText(i,d);
        caption(cv,s,'Total',left,341,'left');
        if(!s.widgets)scaledNumber(cv,s,total,left+47,332,17,'left');
        const a=left+totalW+50;
        caption(cv,s,'km',a,341,'left');

        cv.blit(s.pictures.tripArrow,a+43,328);
        if(!s.widgets)scaledNumber(cv,s,trip,a+91,332,17,'left');
        caption(cv,s,'km',a+94+tripW,341,'left');
    }
    if(id==='assisted'){
        assistance(cv,i.assisted,s.pictures);
    }
    if(id==='gmeter'){
        const g=i.gMeter||{},k=g.scale||1;
        const x=239,y=189, peaks=g.peaks||[];
        [[x,y-122],[x+149,y],[x,y+122],[x-149,y]].forEach(([u,v],j)=>{
            numberFace(cv,s,fmt(peaks[j],2),u,v-9,61,18);
        });
        caption(cv,s,k.toFixed(1)+' G',336,326);
        if(finite(g.x)&&finite(g.y)){
            const radii=g.radii||[];
            const pts=radii.map((d,j)=>[x+103*d*Math.cos(j*2*Math.PI/radii.length)/k,y+103*d*Math.sin(j*2*Math.PI/radii.length)/k]);
            if(pts.length>1)cv.polyline(pts.concat([pts[0]]),2.6,'#ff9190');
            const factor=103/Math.max(k,Math.hypot(g.x,g.y));
            const dx=x+g.x*factor,dy=y+g.y*factor;
            cv.line(dx-16,dy,dx+16,dy,5,'#001335');
            cv.line(dx,dy-16,dx,dy+16,5,'#001335');
            cv.line(dx-16,dy,dx+16,dy,3,white);
            cv.line(dx,dy-16,dx,dy+16,3,white);
            cv.circle(dx,dy,6,white);
        }
    }
    if(id==='setup'){
        values.rows.forEach((row,j)=>{
            const y=Y(478+j*78)-80,x=X(960)-582;
            if(!caption(cv,s,row,x+48,y-2,'left'))text(cv,row,x+50,y+7,24,white,'left',243);
            for(let k=0;k<values.counts[j];k++){
                const ink=values.levels[j]===k+1?'Red':values.levels[j]?'Lit':'Low';
                cv.blit(s.pictures['setup'+ink.toLowerCase()],x+X(64+88*k),y+10);
            }
        });
    }
    if(id==='temps'&&!s.widgets){
        values.forEach((r,j)=>{
            const x=X(990)-582,y=Y(519+88*j)-80,at=x+X(312*r.fraction);
            if(r.value!==null){
                if(at>x)cv.quad([[x+2,y+7],[at+2,y+7],[at,y+11],[x,y+11]],white);
                cv.convex([[at-5,y+17],[at,y+11],[at+5,y+17]],white);
            }
            const k=fmt(r.value);
            numberFace(cv,s,k,x+X(398),y-21,k.length*13,15,'right');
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
    case 'assisted': {
        const a=i.assisted||{};
        return [a.blocks,a.target,a.displayGap,a.tracking,a.lead&&a.lead.departure];
    }
    case 'tyres': return [i.tyres,i.tyreTemps,i.pUnit,i.tUnit];
    case 'media': {
        const m=i.media||{};
        return [m.title,m.artist,i.title,i.artist,m.duration,finite(m.position),
            Math.ceil(m.duration-m.position),Math.round(378*fraction(m.position/m.duration))];
    }
    case 'trip': {
        const d=i.driveTrip||{};
        return [fmt(d.average,1),d.unit,Math.round(227*fraction(d.fill)),Math.floor(d.totalKm),fmt(d.tripKm,1),i.odoKm];
    }
    case 'gmeter': return i.gMeter;
    case 'map': return !i.mapLive&&i.mapStatus==='Map hosting unavailable';
    default: return null;
    }
}
// Shared BC pages have the same cutouts, rails and gauge backing.
function layoutFor(page){
    if(page==='default')return 'closed';
    return page==='map'||page==='assisted'?page:'wide';
}
function tripText(i,d){
    const total=fmt(finite(d.totalKm)?Math.floor(d.totalKm):i.odoKm);
    const trip=fmt(d.tripKm,1);
    const totalW=scaledWidth(total,17),tripW=scaledWidth(trip,17);
    const left=Math.round(238-(totalW+tripW+165)/2);
    return {left,total,trip,totalW,tripW};
}
function liveWidget(s,i,page,values){
    const panel=s.widgets;
    panel.staticKey=null;
    if(page==='tyres'){
        panel.staticKey=[i.pUnit,i.tUnit];
        tyres(null,s,i);
    }
    if(page==='temps'){
        const positions=[];
        values.forEach((r,j)=>{
            const x=X(990)-582,y=Y(519+88*j)-80,at=x+X(312*r.fraction);
            const delta=px(at+2)-px(at);
            positions.push(r.value===null?-1:px(at)*8+delta);
            const str=fmt(r.value);
            numberFace(panel.row(j),s,str,x+X(398),0,str.length*13,15,'right');
        });
        while(positions.length<4)positions.push(-1);
        panel.set('u_temp',positions);
    }
    if(page==='media'){
        const m=i.media||{};
        const valid=m.duration>0&&finite(m.position);
        panel.staticKey=values.slice(0,-1);
        const elapsed=valid?Math.round(378*fraction(m.position/m.duration)):0;
        panel.set('u_line',[px(50+elapsed),px(50+elapsed-Math.min(elapsed,4)),elapsed,0]);
    }
    if(page==='trip'){
        const d=i.driveTrip||{};
        const {left,total,trip,totalW,tripW}=tripText(i,d);
        const right=left+totalW+50;
        const fill=Math.round(227*fraction(d.fill));
        panel.staticKey=[d.unit,Math.round(left),px(left+totalW+50),px(right+94+tripW),px(right+43)];
        panel.set('u_trip',[px(122+fill),px(128+fill),fill,0]);
        scaledNumber(panel.row(0),s,fmt(d.average,1),99,103,17,'right');
        scaledNumber(panel.row(1),s,total,left+47,332,17,'left');
        scaledNumber(panel.row(2),s,trip,right+91,332,17,'left');
    }
    if(page==='sport'){
        values.forEach((v,j)=>{
            const x=X(942-42*j)-582,y=Y(558+72*j)-80;
            const max=[600,400,2.5*14.5038][j];
            const len=Math.round(X(267)*fraction(v/max));
            const peak=x+15+X(260*fraction(s.peaks[j]/max));
            const str=finite(v)?fmt(Math.max(0,v),j===2?1:0):'--';
            const width=scaledWidth(str,20);
            numberFace(panel.row(j),s,str,x+227,y-1,width,20,'left');
            const top=px(y);
            panel.set('u_row'+j,[len?px(len+5):0,px(peak),px(Math.round(x+233+width)),px(x+12)]);
            const peakEdges=(px(peak+5)-px(peak))*1024+(px(peak)-px(peak-5))*32+px(peak)-px(peak-10);
            panel.set('u_pos'+j,[top,px(y-1),px(Math.round(y+9-panel.atlas.units[j].h/2)),peakEdges]);
        });
    }
    if(page==='assisted'){
        const a=i.assisted||{};
        panel.set('u_gap',[Number.isInteger(a.blocks)&&a.blocks>=1&&a.blocks<=4?a.blocks:0,a.tracking?1:0,0,0]);
        if(a.target&&finite(a.displayGap)){
            const {width,height,pos,scale}=vehicleProjection(a,s.pictures);
            panel.set('u_car',[px(239-width/2),px(Y(pos)-80-128*scale),px(width),px(height)]);
        }
        panel.staticKey=!!(a.target&&finite(a.displayGap)&&a.lead&&a.lead.departure);
    }
    if(page==='gmeter'){
        const g=i.gMeter||{},k=g.scale||1;
        panel.staticKey=k;
        [239,388,239,90].forEach((x,j)=>{
            numberFace(panel.row(j),s,fmt((g.peaks||[])[j],2),x,0,61,18);
        });
        const valid=finite(g.x)&&finite(g.y),radii=g.radii||[];
        const factor=valid?103/Math.max(k,Math.hypot(g.x,g.y)):0;
        panel.set('u_dot',[valid?px(239+g.x*factor):0,valid?px(189+g.y*factor):0,valid?1:0,radii.length===32?1:0]);
        const dx=239+g.x*factor,dy=189+g.y*factor;
        if(valid)panel.set('u_extent',[px(dx-16)-px(dx),px(dx+16)-px(dx),px(dy-16)-px(dy),px(dy+16)-px(dy)]);
        if(valid&&radii.length===32){
            const pts=radii.map((d,n)=>{
                const angle=n*2*Math.PI/radii.length;
                return px(239+103*d*Math.cos(angle)/k)*1024+px(189+103*d*Math.sin(angle)/k);
            });
            panel.set('u_trace',pts);
        }
    }
}
function body(s,i,get,v,cruise){
    const page=get('info')===false?'default':s.page;
    const wide=page!=='default';
    const key=layoutFor(page);
    if(s.layout!==key){
        const initial=s.layout===null;
        s.layout=key;
        delete s.cache.widget;
        delete s.cache.velocity;
        delete s.cache.gear;
        // Keep BC surfaces and HUD patches in the same source grid.
        // The first default frame is already in the base texture.
        if(initial&&!wide){
            // Save the closed face before speed and gear are added, without
            // uploading the pixels that are already on the panel.
            s.cache.layout={bg:sub(s.art,315,78,1330,524),value:key};
        }else{
            if(!s.widgets)for(const r of s.levelBacks)s.art.blit(r.base,r.x,r.y);
            // Copy the immutable face directly, including the transparent map opening.
            s.patch('layout',{x:315,y:78,w:1330,h:524},key,()=>{},wide?s.pictures[key]:null);
        }
        // Overlapping fuel and oil cutouts use this page as their backing.
        delete s.cache.oil;
        delete s.cache.fuel;
        s.leftState=s.rightState=null;
    }
    s.activePage=page;
    if(s.widgets&&!wide)s.widgets.widget(page);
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
        const onGPU=s.widgets && s.widgets.widget(page);
        if(onGPU)liveWidget(s,i,page,values);
        const turn=i.route&&i.route.active&&i.route.turn;
        const stamp=JSON.stringify([page,onGPU?s.widgets.staticKey:values,!onGPU&&page==='sport'&&s.peaks,(page==='map'||page==='assisted')&&turn]);
        synced(s,'widget',681,96,624,444,stamp,cv=>{
            if(page!=='assisted'&&page!=='map')cv.d.set(s.pictures[page].d);
            const layer=sub(cv,17,0,570,444);
            if(!onGPU)renderWidget(live(layer),s,page,i,values);
            else if(page==='tyres'||page==='trip'||page==='media')renderWidget(live(layer),s,page,i,values);
            else if(page==='gmeter')caption(live(layer),s,(i.gMeter&&i.gMeter.scale||1).toFixed(1)+' G',336,326);
            else if(page==='assisted'){
                if(s.widgets.staticKey)text(live(layer),'Lead vehicle moved',110,147,20,green,'center',204);
                if(turn)route(live(layer),turn);
            }
            if(page==='map')cv.blit(layer,17,0);
            else put(cv,layer,17,0);
        });
    }
    cluster(s,i,wide,v,cruise);
}
function tickPosition(step) {
    const x=Math.round([1437,1475,1501,1531,1560,1586,1567,1538,1509][step]*gaugeScale)-2;
    const y=Math.round([484,431,378,326,274,220,171,121,72][step]*gaugeScale)-2;
    return [x,y];
}
function draw(s,i) {
    const get=s.get;
    const v=finite(i.speed)&&i.speed>=0?Math.min(999,Math.round(i.speed*(1+(get('speedCal')||0)/100))):null;
    const cruise=i.assisted||{};
    // M Track owns the drive session, including ignition resets and theme switches.
    const peaks=i.trackData && i.trackData.peaks;
    if (peaks) {
        s.peaks=[peaks[1],peaks[0],peaks[2]*14.5038];
    } else {
        contents(i,'sport').forEach((n,k)=>{if(finite(n))s.peaks[k]=Math.max(n,s.peaks[k]);});
    }
    // The fixed dial is graduated in thousands, independent of the shift profile.
    const rev=fraction((finite(i.dialRpm)?i.dialRpm:i.rpm)/8000);
    const lit=Math.round(rev*8);
    if(s.widgets)s.widgets.set('u_lit',tickPosition(lit).concat([lit,0]));
    if(!s.widgets && s.lit!==lit) {
        // The original face brightens the closest RPM digit.
        for(const step of [s.lit,lit]){
            if(step===undefined)continue;
            const [x,y]=tickPosition(step);
            synced(s,'tick'+step,x,y,36,29,step===lit,cv=>{
                if(step===lit)cv.blit(s.pictures['lit'+step],0,0);
            });
        }
        s.lit=lit;
    }
    body(s,i,get,v,cruise);
    fill(s,'fuel',290,313,finite(i.fuel)?i.fuel/(get('tankLitres')||83):0);
    fill(s,'oil',1225,314,finite(i.oil)?(i.oil-50)/100:0);
    rail(s,true,speedY(v||0),cruise.active&&cruise.speed>0?cruise.speed:null);
    rail(s,false,494-411*rev,null);
    status(s,i,get);
}
module.exports={livePanel:scene=>require('./id8_live').prepare(scene),id:'id8-m',name:'ID8 M',view,pages,names,mapRect,prepare,draw,values:()=>({}),data};
