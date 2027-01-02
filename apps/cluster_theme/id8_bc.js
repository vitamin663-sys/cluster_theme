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
        this.seen={from,to,at:now,last:now,ticks:0,gap:0,blocked:0};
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
        const m=this.seen;
        if(m){m.ticks++;m.gap=Math.max(m.gap,now-m.last);m.last=now;if(blocked)m.blocked++;}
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
            // How often the app stepped it: the log tells a slow app from a slow cluster.
            if(m)this.report=m.from+'>'+m.to+' '+(now-m.at)+'ms ticks='+m.ticks+' longest='+m.gap+'ms blocked='+m.blocked;
            this.seen=null;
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
// x: opening, y: widget opacity, z: cruise artwork, w: assisted face (0..1).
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
    // wide: 0 the closed face, 1 the wide one, 2 the assisted one.
    vec4 entry=sharedTexel(index+step(1.5,wide));
    vec2 id=floor((wide>.5 && wide<1.5?entry.ba:entry.rg)*255.+.5);
    float offset=(q.y-block.y*8.)*8.+q.x-block.x*8.;
    float lane=mod(offset,4.);
    float at=${FACE_COLS*FACE_ROWS*2}.+dot(id,vec2(48.,12288.))+floor(offset*.25)*3.+max(lane-1.,0.);
    vec4 a=sharedTexel(at);
    vec4 b=sharedTexel(at+1.);
    return lane<.5?a.rgb:lane<1.5?vec3(a.a,b.rg):lane<2.5?vec3(a.ba,b.r):a.gba;
}
// Where bcFace() shows what the app drew: the panel texel is not read elsewhere.
bool needArt(vec2 n) {
    if(!within(n-vec2(${N.face[0]}.,${N.face[1]}.),vec2(${N.face[2]}.,${N.face[3]}.)))return true;
    if(u_bc.z>.5 && within(n-vec2(${N.shared.cruise.x}.,${N.shared.cruise.y}.),vec2(${N.shared.cruise.w}.,${N.shared.cruise.h}.)))return true;
    if(u_gear.y<0. && within(n-vec2(${N.shared.gear.x}.,${N.shared.gear.y}.),vec2(${N.shared.gear.w}.,${N.shared.gear.h}.)))return true;
    return u_bc.x>=1. && within(n-vec2(${N.shared.live.x}.,${N.shared.live.y}.),vec2(${N.shared.live.w}.,${N.shared.live.h}.));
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
    // The compiler inlines every call, so dialFace() is called once here (and once more only for the assisted
    // fade): 0.31.0 called it from ten places and the shader passed the reads that restarted a cluster.
    // Moving, a pixel reads one face only: the two closed halves slide apart and the open face is uncovered
    // from the split outwards. (Fading one whole face into the other read both, and the KOMBI could not keep up.)
    vec2 at=q;
    float face=step(1.,open);
    if(open>0. && open<1.){
        // The curve is v34's own: measured in source pixels, moved in panel pixels.
        vec2 c=p-vec2(315.,78.);
        float split=465.+.57*min(c.y,445.)-.32*max(0.,c.y-445.);
        bool left=c.x<split;
        if(abs(c.x-split)<open*900.)face=1.;
        else{
        float band=smoothstep(115.,164.,c.y)*(1.-smoothstep(276.,297.,c.y));
        float edge=left?smoothstep(50.,174.,c.x):1.-smoothstep(1095.,1205.,c.x);
        float travel=(left?-57.:96.)*band*edge;
        float pull=1.-smoothstep(64.,190.,abs(c.x-split));
        float shift=mix(travel,left?-210.:210.,pull);
        if((c.x-shift*open<split)!=left)return vec3(7.,7.,9.)/255.;
        at=clamp(q-vec2(floor(shift*open*${N.S}+.5),0.),vec2(0.),vec2(${N.face[2]-1}.,${N.face[3]-1}.));
        }
    }
    // face 1 is the open one: the wide face, with the assisted road fading over it.
    vec3 shown=dialFace(at,face*(1.+step(1.,u_bc.w)));
    if(face>0. && u_bc.w>0. && u_bc.w<1.)shown=mix(shown,dialFace(at,2.),u_bc.w);
    return open>=1. && widget?mix(shown,art,u_bc.y):shown;
}
`.replace(/\/\/[^\n]*/g,'').replace(/\s*([(){}+*,;=<>?:])\s*/g,'$1').trim();
}
module.exports={install,patches,shader,Transition};
