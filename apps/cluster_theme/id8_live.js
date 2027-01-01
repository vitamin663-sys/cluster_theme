'use strict';
// This layer consumes the same physical v34 coordinates as the software canvas.
// The startup texture contains the static panel followed by native sprite data.
const {makeAtlas,WIDTH,ROWS,OFFSET,SIDE,LOWER,SIDE_ROWS,roadBytes}=require('./id8_atlas');
const {Glide}=require('./mt_smooth');
const f=n=>Number.isInteger(n)?n+'.':String(n);
function sprite(tile) {
    return 'sprite(p,vec2('+tile.w+'.,'+tile.h+'.),'+f(tile.at)+')';
}
function mask(glyph) {
    return 'maskAt('+f(glyph.mask)+','+f(glyph.table)+',';
}
function prepare(scene) {
    const a=makeAtlas(scene.pictures);
    scene.widgets=new LivePanel(a,scene.pictures);
}
class LivePanel {
    constructor(atlas,pictures) {
        this.pictures=pictures;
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
    widget(page) {
        const mode=({sport:1,assisted:2,gmeter:3,temps:4,trip:5,tyres:6,media:7})[page]||0;
        this.set('u_page',[mode,0,0,0]);
        // Rebuild complete rows so a shorter reading clears its trailing glyphs.
        if(mode===1||(mode>=3&&mode<=6))this.values.u_digits=Array(64).fill(-1);
        if(mode===2){
            this.set('u_car',[0,0,0,0]);
            this.set('u_gap',[0,0,0,0]);
        }
        return mode;
    }
    row(index) {
        return {reading:(j,letter,x,w)=>{
            // V34 leaves eight places per field. Ignore overflow beyond the
            // available face without writing into the next field.
            if(j>=8)return;
            this.values.u_digits[index*8+j]=(x+256)*2048+w*16+chars.indexOf(letter);
        }};
    }
    set(key,values) {
        this.values[key]=values;
    }
    bindRoad(scene,active) {
        const c=scene.cr,ref=scene.ref;
        if(active&&!this.road){
            const img=roadBytes(this.pictures);
            const handle=c.asset({target:'panel',w:664,h:282,format:'rgba8',sampling:'nearest'});
            if(!handle || !c.pixels(handle,null,img))throw Error('ID8 road texture rejected');
            c.bind(ref,'u_road',handle);
            this.road=handle;
        }else if(!active&&this.road){
            c.bind(ref,'u_road',scene.asset);
            c.drop(this.road);
            this.road=null;
        }
    }
    send(uniform) {
        for (const name of Object.keys(this.values)) uniform(name,this.values[name]);
    }
}

// V34 widget addresses are relative to the 570 x 444 centre cutout.
// Positions are snapped on the CPU exactly like kit Canvas.blit.
const chars='0123456789.-+:';
const round=v=>Math.round(v*1.2);
function widgetShader(a) {
    const unitCases=a.units.map((t,j)=>'if(j=='+j+')rgb=over(rgb,sprite(q-vec2(row.z,pos.z-pos.x),vec2('+f(t.w)+','+f(t.h)+'),'+f(t.at)+'));').join('\n');
    return `
uniform vec4 u_digits[16];
uniform vec4 u_extent;
uniform vec4 u_temp;
uniform vec4 u_trip;
uniform vec4 u_gap;
uniform vec4 u_car;
uniform vec4 u_dot;

vec3 reading(vec3 rgb,vec2 q,float h,vec4 first,vec4 rest) {
    if(q.y<0.||q.y>=h)return rgb;
    for(int j=0;j<8;j++){
        vec4 part=j<4?first:rest; int index=j-4*(j/4); float packedValue=index==0?part.x:index==1?part.y:index==2?part.z:part.w;
        if(packedValue>=0.) {
            float x=floor(packedValue/2048.)-256.;
            float w=mod(floor(packedValue/16.),128.);
            float c=mod(packedValue,16.);
            float dx=q.x-x;
            if(dx>=0.&&dx<w) {
                vec2 pos=floor(vec2(dx,q.y)*86./vec2(w,h)+.0001);
                rgb=over(rgb,${mask(a.face)}c*7396.+pos.x+86.*pos.y));
            }
        }
    }
    return rgb;
}
float segment(vec2 p,vec2 a,vec2 b,float halfWidth) {
    vec2 v=b-a;
    vec2 d=p-a;
    float t=clamp(dot(v,d)/max(1.,dot(v,v)),0.,1.);
    return clamp(halfWidth+.5-length(d-v*t),0.,1.);
}
vec2 pointAt(float key) {
    return vec2(floor(key/1024.),mod(key,1024.));
}
vec3 trace(vec3 rgb,vec2 p) {
    vec2 prev=pointAt(u_trace[7].w);
    for(int i=0;i<8;i++)for(int k=0;k<4;k++){
        vec2 next=pointAt(u_trace[i][k]);
        if(all(lessThanEqual(abs(p-.5*(next+prev)),.5*abs(next-prev)+2.)))
            rgb=over(rgb,vec4(1.,145./255.,144./255.,segment(p,prev,next,1.5)));
        prev=next;
    }
    return rgb;
}
vec3 crosshair(vec3 rgb,vec2 q) {
    vec2 a=vec2(u_extent.x,0.),b=vec2(u_extent.y,0.),c=vec2(0.,u_extent.z),d=vec2(0.,u_extent.w);
    vec3 dark=vec3(0.,19.,53.)/255.,ink=vec3(255.,253.,248.)/255.;
    rgb=over(rgb,vec4(dark,segment(q,a,b,3.)));
    rgb=over(rgb,vec4(dark,segment(q,c,d,3.)));
    rgb=over(rgb,vec4(ink,segment(q,a,b,2.)));
    rgb=over(rgb,vec4(ink,segment(q,c,d,2.)));
    return over(rgb,vec4(ink,clamp(7.5-length(q),0.,1.)));
}
vec3 temperatures(vec3 rgb,vec2 p,vec4 first,vec4 rest,float at,float numberY,vec4 grid) {
    rgb=reading(rgb,vec2(p.x,numberY),18.,first,rest);
    if(at<0.||p.y<7.||p.y>21.)return rgb;
    vec2 z=p+.5;
    float delta=mod(at,8.);at=floor(at/8.);vec2 d=vec2(at,0.);
    float start=146.;
    if(at>start)rgb=over(rgb,vec4(vec3(255.,253.,248.)/255.,polygon(z,vec2(149.,grid.x),d+vec2(delta,grid.x),d+vec2(0.,grid.y),vec2(start,grid.y))));
    vec2 t=z-d;
    float m=edge(vec2(6.,grid.y-grid.z),t-vec2(-6.,grid.z))*edge(vec2(6.,grid.z-grid.y),t-vec2(0.,grid.y))*clamp(grid.z+.5-t.y,0.,1.);
    return over(rgb,vec4(vec3(255.,253.,248.)/255.,m));
}
vec3 widget(vec3 rgb,vec2 p) {
    vec3 ink=vec3(255.,253.,248.)/255.;
    if(u_page.x==1.) {
        for(int j=0;j<3;j++) {
            vec4 row=j==0?u_row0:j==1?u_row1:u_row2;
            vec4 pos=j==0?u_pos0:j==1?u_pos1:u_pos2;
            vec2 q=p-vec2(row.w,pos.x);
            if(q.y>=-8. && q.y<33.){
                if(row.x>0.&&q.x>=0.&&q.x<row.x&&q.y<12.&&q.y>=0.) {
                    vec2 st=floor(q*vec2(198.,11.)/vec2(row.x,12.)+.0001);
                    rgb=over(rgb,${sprite(a.bar).replace('sprite(p,','sprite(st,')});
                }
                vec2 z=p+.5;
                vec2 d=vec2(row.y,pos.x);
                float height=j==0?22.:21.;
                float m=polygon(z,d,d+vec2(floor(pos.w/1024.),0.),d+vec2(-mod(floor(pos.w/32.),32.),height),d+vec2(-mod(pos.w,32.),height));
                rgb=over(rgb,vec4(ink,m));
                rgb=reading(rgb,vec2(p.x,p.y-pos.y),24.,j==0?u_digits[0]:j==1?u_digits[2]:u_digits[4],j==0?u_digits[1]:j==1?u_digits[3]:u_digits[5]);
                q.x=p.x;
                ${unitCases}
            }
        }
    } else if (u_page.x==2.) {
        if(u_gap.x>=1.&&u_gap.x<=4.)rgb=over(rgb,road(p-vec2(194.,166.),vec2(186.,134.),0.+(u_gap.x-1.)*24924.));
        vec2 q=p-u_car.xy;
        if(within(q,u_car.zw)) {
            vec2 st=floor(q*vec2(304.,144.)/u_car.zw);
            rgb=over(rgb,road(st,vec2(304.,144.),99696.+u_gap.y*43776.));
        }
    } else if (u_page.x==3.) {
        ${[[239,67],[388,189],[239,311],[90,189]].map(([x,y],j)=>'rgb=reading(rgb,vec2(p.x,p.y-'+f(round(y-9))+'),22.,u_digits['+(2*j)+'],u_digits['+(2*j+1)+']);').join('\n')}
        if(u_dot.z>0.5) {
            if(u_dot.w>0.5 && abs(p.x-287.)<132. && abs(p.y-227.)<132.)rgb=trace(rgb,p+.5);
            vec2 q=p+.5-u_dot.xy;
            if(max(abs(q.x),abs(q.y))<24.)rgb=crosshair(rgb,q);
        }
    } else if (u_page.x==4.) {
        ${[475,563,651,739].map((t,j)=>{
            const y=Math.round((t-225)*1600/2250)-80;
            const pos=n=>f(round(y+n)-round(y));
            return 'rgb=temperatures(rgb,p-vec2(0.,'+f(round(y))+'),u_digits['+(2*j)+'],u_digits['+(2*j+1)+'],u_temp['+j+'],p.y-'+f(round(y-21))+',vec4('+[7,11,17,0].map(pos).join(',')+'));';
        }).join('\n')}
    } else if (u_page.x==5.) {
        rgb=reading(rgb,vec2(p.x,p.y-124.),20.,u_digits[0],u_digits[1]);
        rgb=reading(rgb,vec2(p.x,p.y-398.),20.,u_digits[2],u_digits[3]);
        rgb=reading(rgb,vec2(p.x,p.y-398.),20.,u_digits[4],u_digits[5]);
        if(u_trip.z>0. && p.y>=129.&&p.y<142.) {
            vec2 z=p+.5;
            float m=polygon(z,vec2(146.,140.),vec2(154.,131.),vec2(u_trip.y,131.),vec2(u_trip.x,140.));
            rgb=over(rgb,vec4(ink,m));
            if(u_trip.z<227.)rgb=over(rgb,vec4(vec3(0.,18.,45.)/255.,segment(z,vec2(u_trip.x,140.),vec2(u_trip.y,131.),1.)));
        }
    } else if (u_page.x==6.) {
        ${Array.from({length:8},(_,j)=>{
            const y=round(Math.round(((j<4?497:724)+(j%2===0?-33:9)-225)*1600/2250)-80);
            return 'if('+(j%4<2?'p.x<287.':'p.x>=287.')+')rgb=reading(rgb,vec2(p.x,p.y-'+f(y)+'),22.,u_digits['+(2*j)+'],u_digits['+(2*j+1)+']);';
        }).join('\n')}
    } else if (u_page.x==7. && u_line.z>0. && p.y>=403.&&p.y<416.) {
        float t=polygon(p+.5,vec2(60.,404.),vec2(u_line.x,404.),vec2(u_line.y,414.),vec2(60.,414.));
        rgb=over(rgb,vec4(1.,.2,17./255.,t));
    }
    return rgb;
}
`;
}

function shader(a) {
    const size=WIDTH+'.,'+a.height+'.';
    return `
uniform sampler2D u_road;
uniform vec4 u_motion;
uniform vec4 u_gear;
uniform vec4 u_left;
uniform vec4 u_right;
uniform vec4 u_cruise;
uniform vec4 u_shift;
uniform vec4 u_lit;
uniform vec4 u_page;
uniform vec4 u_oil;
uniform vec4 u_fuel;
uniform vec4 u_row0;
uniform vec4 u_row1;
uniform vec4 u_row2;
uniform vec4 u_line;
uniform vec4 u_pos0;
uniform vec4 u_pos1;
uniform vec4 u_pos2;
uniform vec4 u_trace[8];

vec4 texel(float index) {
    float row=floor((index+.5)/${WIDTH}.);
    return texture2D(u_art,(vec2(index-row*${WIDTH}.,row)+0.5)/vec2(${size}));
}
bool within(vec2 p,vec2 size) {
    return p.x>=0. && p.y>=0. && p.x<size.x && p.y<size.y;
}
vec4 road(vec2 p,vec2 size,float base) {
    if(!within(p,size))return vec4(0.);
    float index=base+p.x+p.y*size.x;
    float y=floor((index+.5)/664.);
    return texture2D(u_road,(vec2(index-y*664.,y)+0.5)/vec2(664.,282.));
}
vec4 sprite(vec2 p,vec2 size,float base) {
    if(!within(p,size))return vec4(0.);
    return texel(base+p.x+p.y*size.x);
}
vec4 maskAt(float base,float table,float index) {
    float q=floor(index*.25);
    vec4 m=texel(base+q);
    float k=index-4.*q;
    float alpha=k<.5?m.r:k<1.5?m.g:k<2.5?m.b:m.a;
    return texel(table+floor(alpha*255.+.5));
}
vec3 over(vec3 bg,vec4 ink) {
    return floor(mix(bg,ink.rgb,ink.a)*255.+0.5)/255.;
}
float edge(vec2 d,vec2 p) {
    return clamp(dot(vec2(-d.y,d.x),p)/max(.0001,length(d))+.5,0.,1.);
}
// Match Canvas.convex's four half-pixel coverage ramps.
float polygon(vec2 p,vec2 a,vec2 b,vec2 c,vec2 d) {
    return edge(b-a,p-a)*edge(c-b,p-b)*edge(d-c,p-c)*edge(a-d,p-d);
}
vec3 pointerTip(vec3 bg,vec2 p,vec4 tip,vec3 colour) {
    vec2 q=p-vec2(tip.x,tip.y)+.5;
    float w=tip.z,s=tip.w;
    if(abs(q.y)>7. || q.x < -6. || q.x>w+6.)return bg;
    float outer=polygon(q,vec2(-s-2.,-6.),vec2(w-s+2.,-6.),vec2(w+s+2.,6.),vec2(s-2.,6.));
    float inner=polygon(q,vec2(-s,-3.),vec2(w-s,-3.),vec2(w+s,3.),vec2(s,3.));
    return over(over(bg,vec4(3./255.,4./255.,9./255.,outer)),vec4(colour,inner));
}
vec3 dial(vec3 bg,vec2 p,vec4 tip,float base,float stride) {
    if(p.y<0.||p.y>=522.)return bg;
    if(p.y>=tip.y+5.) {
        float row=base+p.y*stride;
        vec3 meta=floor(texel(row).rgb*255.+.5);
        float x=p.x-meta.r-meta.g*256.;
        if(x>=0. && x<meta.b)bg=over(bg,texel(row+1.+x));
    }
    return pointerTip(bg,p,tip,vec3(1.,253./255.,248./255.));
}
vec4 largeDigit(vec2 p,float code) {
    if(code<0.)return vec4(0.);
    if(code==16.)return within(p,vec2(40.,6.))?vec4(1.,253./255.,248./255.,1.):vec4(0.);
    float width=code<10.?60.:code<15.?76.:46.;
    float start=code<10.?code*3600.:code<15.?36000.+(code-10.)*4560.:58800.;
    if(!within(p,vec2(width,60.)))return vec4(0.);
    return ${mask(a.speed)}start+p.y*width+p.x);
}
vec4 prefixDigit(vec2 p,float code) {
    if(code<0.)return vec4(0.);
    float width=code==1.?43.:69.;
    if(!within(p,vec2(width,55.)))return vec4(0.);
    float start=(69.*code-(code>1.?26.:0.))*55.;
    return ${mask(a.prefix)}start+p.y*width+p.x);
}
vec3 instruments(vec3 rgb,vec2 p) {
    vec2 fuel=p-vec2(348.,376.);
    if(fuel.y>=u_fuel.x&&within(fuel,vec2(144.,185.)))rgb=over(rgb,${mask(a.fuel)}fuel.y*144.+fuel.x));
    vec2 oil=p-vec2(1470.,377.);
    if(oil.y>=u_oil.x&&within(oil,vec2(150.,185.)))rgb=over(rgb,${mask(a.oil)}oil.y*150.+oil.x));
    if(p.x>=126.&&p.x<444.) {
        vec2 q=p-vec2(126.,65.);
        rgb=dial(rgb,q,u_left,${f(a.left.at)},${f(a.left.w)});
        if(u_cruise.z!=0. && q.y>=0. && q.y<522.)rgb=pointerTip(rgb,q,vec4(u_cruise.xy,abs(u_cruise.z),u_cruise.w),u_cruise.z>0.?vec3(202.,255.,112.)/255.:vec3(1.,253./255.,248./255.));
    }
    if(p.x>=1488.&&p.x<1782.) {
        vec2 q=p-vec2(1488.,65.);
        rgb=dial(rgb,q,u_right,${f(a.right.at)},${f(a.right.w)});
    }
    vec2 tick=p-u_lit.xy;
    // The expanded BC face overlaps the inside edge of the zero label.
    bool behindFace=u_motion.w<600. && p.x<1645. && p.y>=78. && p.y<602.;
    if(!behindFace&&within(tick,vec2(36.,29.)))rgb=over(rgb,${mask(a.tick)}u_lit.z*1044.+tick.y*36.+tick.x));
    if(p.y>=263.&&p.y<323.&&p.x>=(u_motion.w<600.?383.:439.)&&p.x<690.) {
        float end=u_motion.w;
        for(int i=0;i<3;i++) {
            float d=u_motion[i];
            float w=d==16.?45.:60.;
            if(d>=0.)rgb=over(rgb,largeDigit(p-vec2(end-w,d==16.?288.:263.),d));
            end-=d==16.?56.:68.;
        }
    }
    if(p.y>=265.&&p.y<325.&&p.x>=(u_motion.w<600.?1396.:1300.)&&p.x<1660.) {
        rgb=over(rgb,largeDigit(p-vec2(u_gear.x,265.),u_gear.y));
        float end=u_gear.z;
        for(int i=0;i<2;i++){
            float code=mod(floor(u_gear.w/(i==0?1.:16.)),16.);
            float w=code==1.?43.:69.;
            if(code<10.)rgb=over(rgb,prefixDigit(p-vec2(end-w,267.),code));
            end-=w+6.;
        }
    }
    if(p.y>=12.&&p.y<37.&&u_shift.x>0.) {
        float local=p.x<960.?p.x:1919.-p.x;
        for(int i=0;i<8;i++){
            float n=float(i);
            float x=floor(floor((464.+57.*n)*1600./2250.+.5)*1.2+.5);
            if(p.x>=960.)x=1920.-floor(floor((1846.-57.*n)*1600./2250.+.5)*1.2+.5);
            float k=u_shift.y>.5||n>=u_shift.x?0.:n==6.||u_shift.x==8.?1.:2.;
            vec2 q=vec2(local-x,p.y-12.);
            if(p.x>=960.)q.x=59.-q.x;
            if(within(q,vec2(50.,25.)))rgb=over(rgb,texel(${f(a.shift.at)}+k*1250.+q.x+50.*q.y));
        }
    }
    return rgb;
}
${widgetShader(a)}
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
function panelUpdate(art,rects,pack){
    const patches=[];
    let edges=false;
    for(const r of rects){
        if(r.y>=ROWS)continue;
        const x=Math.max(OFFSET,r.x),end=Math.min(OFFSET+WIDTH,r.x+r.w);
        const h=Math.min(r.h,ROWS-r.y);
        if(r.y+h>LOWER&&(r.x<OFFSET||r.x+r.w>OFFSET+WIDTH))edges=true;
        if(end>x)patches.push({x,y:r.y,w:end-x,h});
    }
    const data=pack(art,patches);
    const dest=patches.map(({x,y,w,h})=>({x:x-OFFSET,y,w,h}));
    if(!edges)return {rects:dest,bytes:data};
    const tail=Buffer.alloc(SIDE_ROWS*WIDTH*4);
    pack(art,[{x:0,y:LOWER,w:OFFSET,h:ROWS-LOWER},
        {x:OFFSET+WIDTH,y:LOWER,w:SIDE-OFFSET,h:ROWS-LOWER}]).copy(tail);
    dest.push({x:0,y:ROWS,w:WIDTH,h:SIDE_ROWS});
    return {rects:dest,bytes:Buffer.concat([data,tail])};
}
module.exports={prepare,shader,ROWS,WIDTH,fullPanel,panelUpdate};
