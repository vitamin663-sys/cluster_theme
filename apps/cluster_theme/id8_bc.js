'use strict';
// Native panel pixels. The 624 x 444 live BC patch retains the stock RGB packing.
// Use the unused space on its two sides for the three shared static faces.
// Speeds, gearbox, alerts, warning cutouts and the live footer stay independent.
const atlasWidth=1308;
function install(panel) {
    const faces=require('zlib').inflateSync(Buffer.from(require('./id8_faces'),'base64'));
    // Two spans on ordinary rows. Cruise and missing gear are live in the
    // middle band, leaving three spans there. Mirror sharedTexel below.
    let at=0;
    for(let y=78;y<568 && at<faces.length;y++){
        const mid=y>=276 && y<420;
        const spans=mid?[[168,165],[912,90],[1098,66]]:[[168,273],[912,252]];
        for(const span of spans){
            const to=(y*atlasWidth+span[0])*4;
            faces.copy(panel,to,at,Math.min(faces.length,at+span[1]*4));
            at+=span[1]*4;
            if(at>=faces.length)return panel;
        }
    }
    throw Error('ID8 face table overflow');
}

// Clip after merging so a large layout update cannot overwrite static tiles.
// Keep the continuous rows of the widget and the two live control windows.
function patches(rects) {
    const out=[];
    for(const r of rects) {
        if(r.y+r.h<=78 || r.y>=568 || r.x+r.w<=168 || r.x>=1164 ||
            (r.x>=441 && r.x+r.w<=912)) {
            out.push(r);
            continue;
        }
        const clip=(x,y,w,h)=>{
            const left=Math.max(x,r.x),top=Math.max(y,r.y);
            const right=Math.min(x+w,r.x+r.w),bottom=Math.min(y+h,r.y+r.h);
            if(right>left && bottom>top)out.push({x:left,y:top,w:right-left,h:bottom-top});
        };
        clip(0,0,1440,78);
        clip(0,78,168,490);
        clip(1164,78,276,490);
        clip(441,78,471,490);
        clip(333,276,108,144);
        clip(1002,276,96,144);
        clip(0,568,1440,152);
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

function shader() {
    // Strip comments before compacting the renderer's startup program.
    return `
// x: opening, y: widget opacity, z: cruise artwork, w: assisted layout.
uniform vec4 u_bc;

vec4 sharedTexel(float n) {
    // Leave the speed-control and gear placeholders writable by the CPU.
    float stride=525.,base=0.;
    if(n>=103950. && n<150174.){stride=321.;n-=103950.;base=198.;}
    else if(n>=150174.)n+=29376.;
    float row=floor(n/stride), x=n-row*stride;
    if(stride<400.)x+=step(165.,x)*108.+step(255.,x)*96.;
    return texel(102192.+(row+base)*1308.+x+step(273.,x)*471.);
}
vec3 dialFace(vec2 q, float wide) {
    vec2 block=floor(q*.125);
    float index=(block.y*167.+block.x)*2.;
    vec4 entry=sharedTexel(index+(wide>.5?u_bc.w:0.));
    vec2 id=floor((wide>.5 && u_bc.w<.5?entry.ba:entry.rg)*255.+.5);
    float offset=(q.y-block.y*8.)*8.+q.x-block.x*8.;
    float lane=mod(offset,4.);
    float at=20708.+dot(id,vec2(48.,12288.))+floor(offset*.25)*3.+max(lane-1.,0.);
    vec4 a=sharedTexel(at);
    vec4 b=sharedTexel(at+1.);
    return lane<.5?a.rgb:lane<1.5?vec3(a.a,b.rg):lane<2.5?vec3(a.ba,b.r):a.gba;
}
vec3 bcFace(vec3 art, vec2 p) {
    vec2 q=p-vec2(315.,78.);
    if(!within(q,vec2(1330.,490.)))return art;
    if(p.y>=276. && p.y<420.){
        if(u_bc.z>.5 && p.x>=536. && p.x<(u_bc.x<.5?696.:680.))return art;
        if(u_gear.y<0. && p.x>=1428. && p.x<1556.)return art;
    }
    float open=u_bc.x;
    bool widget=within(p-vec2(681.,96.),vec2(624.,444.));
    if(open>=1. && widget && u_bc.y>=1.)return art;
    vec2 old=q,next=q;
    bool gap=false;
    if(open>0. && open<1.){
        // Slide the two faces horizontally. Split along the gap between the
        // factory blue and red strokes, so neither one is drawn twice.
        float split=465.+.57*min(q.y,445.)-.32*max(0.,q.y-445.);
        bool left=q.x<split;
        float band=smoothstep(115.,164.,q.y)*(1.-smoothstep(276.,297.,q.y));
        float edge=left?smoothstep(50.,174.,q.x):1.-smoothstep(1095.,1205.,q.x);
        float travel=(left?-57.:96.)*band*edge;
        float pull=1.-smoothstep(64.,190.,abs(q.x-split));
        float shift=mix(travel,left?-210.:210.,pull);
        old=q-vec2(floor(shift*open+.5),0.);
        next=q+vec2(floor(travel*(1.-open)+.5),0.);
        gap=(old.x<split)!=left;
    }
    vec3 closed=vec3(7.,7.,9.)/255.;
    if(open<1. && !gap)closed=dialFace(clamp(old,vec2(0.),vec2(1329.,489.)),0.);
    if(open<=0.)return closed;
    vec3 opened=dialFace(clamp(next,vec2(0.),vec2(1329.,489.)),1.);
    if(open>=1.)return widget?mix(opened,art,u_bc.y):opened;
    return mix(closed,opened,open);
}
`.replace(/\/\/[^\n]*/g,'').replace(/\s*([(){}+*,;=<>?:])\s*/g,'$1').trim();
}
module.exports={install,patches,shader,Transition};
