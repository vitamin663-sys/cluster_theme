'use strict';
// This layer consumes the same physical v34 coordinates as the software canvas.
// The startup texture contains the static panel followed by native sprite data.
const {makeAtlas,WIDTH,ROWS,OFFSET,SIDE,LOWER,SIDE_ROWS}=require('./id8_atlas');
const {Glide}=require('./mt_smooth');
const f=n=>Number.isInteger(n)?n+'.':String(n);

function mask(glyph) {
    return 'maskAt('+f(glyph.mask)+','+f(glyph.table)+',';
}
function prepare(scene) {
    const a=makeAtlas(scene.pictures);
    scene.widgets=new LivePanel(a);
    if (scene.get('id8BCMotion')!==false) scene.widgets.bc=new (require('./id8_bc').Transition)();
}
class LivePanel {
    constructor(atlas) {
        this.atlas=atlas;
        this.glides=new Glide('quick');
        this.last=null;
        this.values={};
    }
    rpm(input,now) {
        if (!Number.isFinite(input.rpm) || input.rpm<=0 || this.last===null || now-this.last>500 || now<this.last) {
            this.glides.reset(Number.isFinite(input.rpm)?input.rpm:null);
        }
        if (Number.isFinite(input.rpm)) this.glides.feed(input.rpm,now);
        const result=this.glides.at(now,this.last===null?0:(now-this.last)/1000);
        this.last=now;
        return result;
    }
    set(key,values) {
        this.values[key]=values;
    }
    send(uniform) {
        for (const name of Object.keys(this.values)) uniform(name,this.values[name]);
    }
}

// Keep BC rendering out of this program, even on the default page. No
// per-page variants, indexed uniform arrays or driver-unrolled sprite loops.
function shader(a) {
    const size=WIDTH+'.,'+a.height+'.';
    return `
uniform vec4 u_card, u_motion, u_gear, u_left, u_right, u_cruise, u_shift, u_lit, u_fuel, u_oil;
vec4 texel(float i) {
    float y=floor((i+.5)/${WIDTH}.);
    return texture2D(u_art,(vec2(i-y*${WIDTH}.,y)+.5)/vec2(${size}));
}
bool within(vec2 p,vec2 size) {
    return min(p.x,p.y)>=0. && max(p.x-size.x,p.y-size.y)<0.;
}
vec3 over(vec3 bg,vec4 ink) {
    return mix(bg,ink.rgb,ink.a);
}
vec4 maskAt(float base,float table,float i) {
    float q=floor(i*.25);
    vec4 v=texel(base+q);
    float k=i-4.*q;
    return texel(table+floor((k<.5?v.r:k<1.5?v.g:k<2.5?v.b:v.a)*255.+.5));
}
// Only the six rows of the moving tip and its outline need coverage.
vec3 tip(vec3 bg,vec2 p,vec4 t,vec3 ink){
    p+=.5-t.xy;
    if(abs(p.y)>=6.)return bg;
    float x=p.x-t.w*p.y/6.;
    float edge=min(x,abs(t.z)-x);
    return mix(mix(bg,vec3(3.,4.,9.)/255.,clamp(edge+2.5,0.,1.)),ink,
        step(abs(p.y),3.)*clamp(edge+.5,0.,1.));
}
vec3 rail(vec3 rgb,vec2 p,vec4 t,float base,float stride) {
    if(p.y>=t.y+5.){
        float row=base+p.y*stride;
        vec3 m=floor(texel(row).rgb*255.+.5);
        float x=p.x-m.r-m.g*256.;
        if(x>=0. && x<m.b)rgb=over(rgb,texel(row+1.+x));
    }
    return tip(rgb,p,t,vec3(1.,253./255.,248./255.));
}
vec3 instruments(vec3 rgb,vec2 p){
    // The two rails are disjoint and use the same sprite decoder.
    bool left=p.x<960.;
    vec2 q=p-vec2(left?126.:1488.,65.);
    if(within(q,vec2(left?318.:294.,522.))){
        rgb=rail(rgb,q,left?u_left:u_right,${f(a.left.at)}+(left?0.:${f(a.right.at-a.left.at)}),left?${f(a.left.w)}:${f(a.right.w)});
        if(left && u_cruise.z!=0.)rgb=tip(rgb,q,u_cruise,u_cruise.z>0.?vec3(202.,255.,112.)/255.:vec3(1.,253./255.,248./255.));
    }
    vec2 level=p-(left?vec2(348.,376.):vec2(1470.,377.));
    if(level.y>=(left?u_fuel.x:u_oil.x) && within(level,vec2(left?144.:150.,185.))){
        float n=level.y*(left?144.:150.)+level.x;
        rgb=over(rgb,maskAt(left?${f(a.fuel.mask)}:${f(a.oil.mask)},left?${f(a.fuel.table)}:${f(a.oil.table)},n));
    }
    vec2 tick=p-u_lit.xy;
    if(within(tick,vec2(36.,29.)) && (u_motion.w>=600. || p.x>=1645. || p.y<78.))
        rgb=over(rgb,${mask(a.tick)}u_lit.z*1044.+tick.y*36.+tick.x));
    if(p.y>=263. && p.y<325.){
        float code=u_gear.y;
        vec2 pos=p-vec2(u_gear.x,265.);
        if(left){
            float d=u_motion.w-p.x;
            float stepX=u_motion.x==16.?56.:68.;
            float place=floor((d-1.)/stepX);
            code=place==0.?u_motion.x:place==1.?u_motion.y:place==2.?u_motion.z:-1.;
            pos=vec2((code==16.?45.:60.)-d+place*stepX,p.y-(code==16.?288.:263.));
        }else if(p.x<u_gear.z){
            float last=mod(u_gear.w,16.),w=last==1.?43.:69.;
            float dx=u_gear.z-p.x;
            float digit=dx<=w?last:floor(u_gear.w/16.);
            float width=digit==1.?43.:69.;
            vec2 local=vec2(width-dx+(dx<=w?0.:w+6.),p.y-267.);
            if(digit<10.&&within(local,vec2(width,55.)))
                rgb=over(rgb,${mask(a.prefix)}(69.*digit-(digit>1.?26.:0.))*55.+local.y*width+local.x));
        }
        float width=code<10.?60.:code<15.?76.:46.;
        float at=code<10.?code*3600.:code<15.?36000.+(code-10.)*4560.:58800.;
        if(code==16. && within(pos,vec2(40.,6.)))rgb=vec3(1.,253./255.,248./255.);
        else if(code>=0. && code<16. && within(pos,vec2(width,60.)))
            rgb=over(rgb,${mask(a.speed)}at+pos.y*width+pos.x));
    }
    if(p.y>=12.&&p.y<37.&&u_shift.x>0.){
        float local=left?p.x:1919.-p.x;
        // Right anchors are measured from 1846, not the mirror of 464.
        float n=floor((local-(left?396.:345.))/48.64);
        float x=floor(floor((464.+57.*n)*1600./2250.+.5)*1.2+.5);
        if(!left)x=1920.-floor(floor((1846.-57.*n)*1600./2250.+.5)*1.2+.5);
        float k=u_shift.y>.5||n>=u_shift.x?0.:n==6.||u_shift.x==8.?1.:2.;
        float dx=left?local-x:49.-(local-x);
        if(n>=0.&&n<8.&&dx>=0.&&dx<50.)rgb=over(rgb,texel(${f(a.shift.at)}+k*1250.+dx+50.*(p.y-12.)));
    }
    return rgb;
}
`;
}
function fullPanel(art,pack) {
    const b=Buffer.alloc((ROWS+SIDE_ROWS)*WIDTH*4);
    pack(art,[{x:OFFSET,y:0,w:WIDTH,h:ROWS}]).copy(b);
    const ends=pack(art,[{x:0,y:LOWER,w:OFFSET,h:ROWS-LOWER},
        {x:OFFSET+WIDTH,y:LOWER,w:SIDE-OFFSET,h:ROWS-LOWER}]);
    ends.copy(b,ROWS*WIDTH*4);
    return b;
}
// The layout and its BC overlay can overwrite each other in one update.
// Compare the final packed colours to the client's existing panel copy.
// Work in four-byte texels; a patch must never include the sprite rows.
function changedStrips(data,previous,rects,merge){
    const before=new Uint32Array(previous.buffer,previous.byteOffset,WIDTH*ROWS);
    const after=new Uint32Array(data.buffer,data.byteOffset,data.length/4);
    const strips=[];
    let pos=0;
    for(const r of rects){
        for(let row=0;row<r.h;row+=32){
            let min=r.w,max=-1,top=-1,bottom=-1;
            const end=Math.min(r.h,row+32);
            for(let j=row;j<end;j++){
                const dst=(r.y+j)*WIDTH+r.x;
                let lo=0,hi=r.w-1;
                while(lo<=hi && after[pos+lo]===before[dst+lo])lo++;
                if(lo<=hi){
                    while(hi>lo && after[pos+hi]===before[dst+hi])hi--;
                    if(top<0)top=j;
                    bottom=j;
                    min=Math.min(min,lo);
                    max=Math.max(max,hi);
                }
                pos+=r.w;
            }
            if(top>=0){
                // Three texels hold four RGB pixels. Align both ends before packing.
                const x=r.x+min-min%3, end=r.x+Math.ceil((max+1)/3)*3;
                strips.push({x,y:r.y+top,w:end-x,h:bottom-top+1});
            }
        }
    }
    return merge(strips);
}
function panelUpdate(art,rects,pack,previous,merge,clip){
    const patches=[];
    let edges=false;
    for(const r of rects){
        if(r.y>=ROWS)continue;
        const x=Math.max(OFFSET,r.x),end=Math.min(OFFSET+WIDTH,r.x+r.w);
        const h=Math.min(r.h,ROWS-r.y);
        if(r.y+h>LOWER&&(r.x<OFFSET||r.x+r.w>OFFSET+WIDTH))edges=true;
        if(end>x)patches.push({x,y:r.y,w:end-x,h});
    }
    let dest=patches.map(({x,y,w,h})=>({x:x-OFFSET,y,w,h}));
    // The shared faces' place is given in the texture's own columns, after OFFSET
    if(clip)dest=clip(dest);
    const packed=list=>pack(art,list.map(r=>({x:r.x+OFFSET,y:r.y,w:r.w,h:r.h})));
    let data=packed(dest);
    if(previous && data.length>150000){
        let smaller=changedStrips(data,previous,dest,merge);
        if(clip)smaller=clip(smaller);
        const size=smaller.reduce((n,r)=>n+r.w*r.h*4,0);
        if(size<data.length*0.9){
            dest=smaller;
            data=packed(dest);
        }
    }
    if(!edges)return {rects:dest,bytes:data};
    const tail=Buffer.alloc(SIDE_ROWS*WIDTH*4);
    pack(art,[{x:0,y:LOWER,w:OFFSET,h:ROWS-LOWER},
        {x:OFFSET+WIDTH,y:LOWER,w:SIDE-OFFSET,h:ROWS-LOWER}]).copy(tail);
    dest.push({x:0,y:ROWS,w:WIDTH,h:SIDE_ROWS});
    return {rects:dest,bytes:Buffer.concat([data,tail])};
}
module.exports={prepare,shader,ROWS,WIDTH,fullPanel,panelUpdate};
