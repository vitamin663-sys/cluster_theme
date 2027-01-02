'use strict';
// The texture holds panel pixels (id8_native.js). Use the spare space beside
// the live BC widget for the three shared static faces.
// Speeds, gearbox, alerts, warning cutouts and the live footer stay independent.
const {WIDTH:atlasWidth,OFFSET}=require('./id8_atlas');
const N=require('./id8_native');
const {spans,midRows,midSpans}=N.shared;
const len=list=>list.reduce((n,s)=>n+s[1]-s[0],0);
const STRIDE=len(spans), MID=len(midSpans);
function install(panel) {
    const faces=require('zlib').inflateSync(Buffer.from(require('./id8_faces'),'base64'));
    // Two spans on ordinary rows, three where the cruise speed and the missing
    // gear are live in the middle band. Mirror sharedTexel below.
    let at=0;
    for(let row=0;row<N.face[3] && at<faces.length;row++){
        const y=N.face[1]+row;
        for(const [from,to] of row>=midRows[0]&&row<midRows[1]?midSpans:spans){
            faces.copy(panel,(y*atlasWidth+from-OFFSET)*4,at,Math.min(faces.length,at+(to-from)*4));
            at+=(to-from)*4;
            if(at>=faces.length)return panel;
        }
    }
    throw Error('ID8 face table overflow');
}

// Clip after merging so a large layout update cannot overwrite static tiles.
// Keep the continuous rows of the widget and the two live control windows.
// Rectangles are the texture's own columns (after OFFSET).
function patches(rects) {
    const out=[];
    const y0=N.face[1],y1=N.face[1]+N.face[3],m0=y0+midRows[0],m1=y0+midRows[1];
    const first=spans[0][0]-OFFSET,last=spans[1][1]-OFFSET,left=spans[0][1]-OFFSET,right=spans[1][0]-OFFSET;
    for(const r of rects) {
        if(r.y+r.h<=y0 || r.y>=y1 || r.x+r.w<=first || r.x>=last || (r.x>=left && r.x+r.w<=right)) {
            out.push(r);
            continue;
        }
        const clip=(x,y,w,h)=>{
            const a=Math.max(x,r.x),top=Math.max(y,r.y);
            const b=Math.min(x+w,r.x+r.w),bottom=Math.min(y+h,r.y+r.h);
            if(b>a && bottom>top)out.push({x:a,y:top,w:b-a,h:bottom-top});
        };
        clip(0,0,atlasWidth,y0);
        clip(0,y0,first,y1-y0);
        clip(last,y0,atlasWidth-last,y1-y0);
        clip(left,y0,right-left,y1-y0);
        clip(midSpans[0][1]-OFFSET,m0,left+OFFSET-midSpans[0][1],m1-m0);
        clip(midSpans[1][1]-OFFSET,m0,midSpans[2][0]-midSpans[1][1],m1-m0);
        clip(0,y1,atlasWidth,4096);
    }
    return out;
}

function smooth(t) {
    const x=Math.max(0,Math.min(1,t));
    return x*x*(3-2*x);
}

// The old BC stays legible at 40% if the write queue stalls. Drive this
// from the existing panel timer. Only drain starts the reveal clock.
class Transition {
    constructor() {
        this.pending=null;
        this.open=0;
        this.opacity=1;
    }
    begin(from,to,now) {
        if(from===to)return;
        this.pending={from,to,at:now,ready:null,uploaded:false};
    }
    step(page,now,blocked) {
        const t=this.pending;
        if(!t || t.to!==page || now<t.at) {
            this.pending=null;
            this.open=page==='default'?0:1;
            this.opacity=1;
            return page;
        }
        const elapsed=now-t.at;
        const opening=t.from==='default', closing=page==='default';
        const out=opening?300:200;
        if(elapsed<out || !t.uploaded) {
            this.open=opening?smooth(elapsed/300):1;
            const tail=blocked?0:.4*smooth((elapsed-150)/50);
            this.opacity=opening?0:1-.6*smooth(elapsed/150)-tail;
            if(elapsed<out || blocked)return t.from;
            this.opacity=0;
            return page;
        }
        if(t.ready===null && !blocked)t.ready=now;
        const age=t.ready===null?0:now-t.ready;
        this.open=closing?1-smooth(age/300):1;
        this.opacity=closing?0:smooth(age/200);
        if(age>=(closing?300:200)){
            this.pending=null;
            this.opacity=1;
        }
        return page;
    }
}

const FACE_COLS=Math.ceil(N.face[2]/8), FACE_ROWS=Math.ceil(N.face[3]/8);
function shader() {
    // Strip comments before compacting the renderer's startup program.
    return `
// x: opening, y: widget opacity, z: cruise artwork, w: assisted layout.
uniform vec4 u_bc;

vec4 sharedTexel(float n) {
    // Leave the speed-control and gear placeholders writable by the CPU.
    float stride=${STRIDE}.,base=0.;
    if(n>=${midRows[0]*STRIDE}. && n<${midRows[0]*STRIDE+(midRows[1]-midRows[0])*MID}.){stride=${MID}.;n-=${midRows[0]*STRIDE}.;base=${midRows[0]}.;}
    else if(n>=${midRows[0]*STRIDE+(midRows[1]-midRows[0])*MID}.)n+=${(midRows[1]-midRows[0])*(STRIDE-MID)}.;
    float row=floor(n/stride), x=n-row*stride;
    if(stride<${STRIDE}.)x+=step(${midSpans[0][1]-midSpans[0][0]}.,x)*${midSpans[1][0]-midSpans[0][1]}.+step(${len(midSpans.slice(0,2))}.,x)*${midSpans[2][0]-midSpans[1][1]}.;
    else x+=step(${spans[0][1]-spans[0][0]}.,x)*${spans[1][0]-spans[0][1]}.;
    return texel(${N.face[1]*atlasWidth+spans[0][0]-OFFSET}.+(row+base)*${atlasWidth}.+x);
}
vec3 dialFace(vec2 q, float wide) {
    vec2 block=floor(q*.125);
    float index=(block.y*${FACE_COLS}.+block.x)*2.;
    vec4 entry=sharedTexel(index+(wide>.5?u_bc.w:0.));
    vec2 id=floor((wide>.5 && u_bc.w<.5?entry.ba:entry.rg)*255.+.5);
    float offset=(q.y-block.y*8.)*8.+q.x-block.x*8.;
    float lane=mod(offset,4.);
    float at=${FACE_COLS*FACE_ROWS*2}.+dot(id,vec2(48.,12288.))+floor(offset*.25)*3.+max(lane-1.,0.);
    vec4 a=sharedTexel(at);
    vec4 b=sharedTexel(at+1.);
    return lane<.5?a.rgb:lane<1.5?vec3(a.a,b.rg):lane<2.5?vec3(a.ba,b.r):a.gba;
}
// p: the source pixel (v34's grid), n: the panel pixel.
vec3 bcFace(vec3 art, vec2 p, vec2 n) {
    vec2 q=n-vec2(${N.face[0]}.,${N.face[1]}.);
    if(!within(q,vec2(${N.face[2]}.,${N.face[3]}.)))return art;
    if(u_bc.z>.5 && within(n-vec2(${N.shared.cruise.x}.,${N.shared.cruise.y}.),vec2(u_bc.x<.5?${N.shared.cruise.w}.:${N.shared.cruise.w-17}.,${N.shared.cruise.h}.)))return art;
    if(u_gear.y<0. && within(n-vec2(${N.shared.gear.x}.,${N.shared.gear.y}.),vec2(${N.shared.gear.w}.,${N.shared.gear.h}.)))return art;
    float open=u_bc.x;
    bool widget=within(n-vec2(${N.shared.live.x}.,${N.shared.live.y}.),vec2(${N.shared.live.w}.,${N.shared.live.h}.));
    if(open>=1. && widget && u_bc.y>=1.)return art;
    vec2 old=q,next=q;
    bool gap=false;
    if(open>0. && open<1.){
        // Slide the two faces horizontally. Split along the gap between the
        // factory blue and red strokes, so neither one is drawn twice.
        // The curve is v34's own: measured in source pixels, moved in panel pixels.
        vec2 c=p-vec2(315.,78.);
        float split=465.+.57*min(c.y,445.)-.32*max(0.,c.y-445.);
        bool left=c.x<split;
        float band=smoothstep(115.,164.,c.y)*(1.-smoothstep(276.,297.,c.y));
        float edge=left?smoothstep(50.,174.,c.x):1.-smoothstep(1095.,1205.,c.x);
        float travel=(left?-57.:96.)*band*edge;
        float pull=1.-smoothstep(64.,190.,abs(c.x-split));
        float shift=mix(travel,left?-210.:210.,pull);
        old=q-vec2(floor(shift*open*${N.S}+.5),0.);
        next=q+vec2(floor(travel*(1.-open)*${N.S}+.5),0.);
        gap=(c.x-shift*open<split)!=left;
    }
    vec3 closed=vec3(7.,7.,9.)/255.;
    if(open<1. && !gap)closed=dialFace(clamp(old,vec2(0.),vec2(${N.face[2]-1}.,${N.face[3]-1}.)),0.);
    if(open<=0.)return closed;
    vec3 opened=dialFace(clamp(next,vec2(0.),vec2(${N.face[2]-1}.,${N.face[3]-1}.)),1.);
    if(open>=1.)return widget?mix(opened,art,u_bc.y):opened;
    return mix(closed,opened,open);
}
`.replace(/\/\/[^\n]*/g,'').replace(/\s*([(){}+*,;=<>?:])\s*/g,'$1').trim();
}
module.exports={install,patches,shader,Transition};
