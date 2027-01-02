'use strict';
// Studio v1: imported graphics are data only. A local adapter supplies car
// bindings and editable widgets. Never execute imported expressions or GLSL.
const { Canvas } = require('./kit/canvas');
const { inflateSync } = require('zlib');
const { widgetProfile } = require('./nsk_model');
const NB = require('./mt_config').CAR.nativeBar;
const finite = Number.isFinite;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const rgba = hex => [1,3,5].map(i => parseInt(hex.slice(i, i + 2), 16));
const color = hex => 'vec3(' + rgba(hex).map(n => (n / 255).toFixed(6)).join(',') + ')';
const sub = (cv, x, y, w, h, out = new Canvas(w,h)) => {
    for (let row = 0; row < h; row++) {
        const i = ((y + row) * cv.w + x) * 4;
        out.d.set(cv.d.subarray(i, i + w * 4), row * w * 4);
    }
    return out;
};
function put(dest, src, x, y) {
    for (let j = 0; j < src.h; j++)
        dest.d.set(src.d.subarray(j * src.w * 4, (j + 1) * src.w * 4), ((y + j) * dest.w + x) * 4);
}
function text(cv, value, x, y, size, col, align, width, font) {
    const opts = { literal: true, font: font || 'bold', align: align || 'center' };
    const str = String(value);
    if (width) size = Math.min(size, size * width / Math.max(1, cv.textWidth(str, size, opts)));
    cv.text(str, x, y, size, col || '#f4f6fa', opts);
}
// The default box applies only to themes without their own panel geometry.
const defaultBox = { x: 176, y: 0, w: 1600, h: 660 };
// ID8 M has a black backing and a separate map cutout. Pack four RGB pixels
// into three RGBA texels without reducing the panel resolution or colour depth.
// For translucent artwork, match mix(black, colour, alpha) before uploading.
function packRGB(art, rects) {
    const d = art.d;
    const size = rects.reduce((sum, r) => sum + r.w * r.h * 4, 0);
    const out = Buffer.allocUnsafe(size);
    let at = 0;
    for (const r of rects) {
        const sourceX = r.x / 3 * 4;
        const sourceWidth = r.w / 3 * 4;
        for (let y = r.y; y < r.y + r.h; y++) {
            let i = (y * art.w + sourceX) * 4;
            const end = i + sourceWidth * 4;
            for (; i < end; i += 4) {
                const a = d[i+3];
                if (a === 255) {
                    out[at++] = d[i];
                    out[at++] = d[i+1];
                    out[at++] = d[i+2];
                } else {
                    out[at++] = Math.round(d[i] * a / 255);
                    out[at++] = Math.round(d[i+1] * a / 255);
                    out[at++] = Math.round(d[i+2] * a / 255);
                }
            }
        }
    }
    return out;
}
// A live BC reading often changes only a few digits on a large face.
// Compare before replacing the backing, including erasures and alpha changes.
function changedBounds(art, cv, x, y, topRow=0, endRow=cv.h, startX=0, endX=cv.w) {
    const src = new Uint32Array(cv.d.buffer,cv.d.byteOffset,cv.w*cv.h);
    const dst = new Uint32Array(art.d.buffer,art.d.byteOffset,art.w*art.h);
    let left=cv.w, right=-1, top=cv.h, bottom=-1;
    for (let j=topRow; j<endRow; j++) {
        const a=j*cv.w, b=(y+j)*art.w+x;
        let l=startX, r=endX-1;
        while (l<=r && src[a+l]===dst[b+l]) l++;
        if (l>r) continue;
        while (r>l && src[a+r]===dst[b+r]) r--;
        left=Math.min(left,l);
        right=Math.max(right,r);
        top=Math.min(top,j);
        bottom=j;
    }
    return right<0 ? null : {x:x+left,y:y+top,w:right-left+1,h:bottom-top+1};
}
// The wire format allows sixteen rectangles. Combine overlapping bounds
// when that costs no extra pixels, then the cheapest pair if still over.
function mergeRegions(rects) {
    const out=rects.slice();
    while (out.length>1) {
        let best=Infinity, first, second, joined;
        for(let i=0;i<out.length;i++)for(let j=0;j<i;j++){
            const a=out[i], b=out[j], x=Math.min(a.x,b.x), y=Math.min(a.y,b.y);
            const w=Math.max(a.x+a.w,b.x+b.w)-x, h=Math.max(a.y+a.h,b.y+b.h)-y;
            const cost=w*h-a.w*a.h-b.w*b.h;
            if(cost<best){best=cost; first=i; second=j; joined={x,y,w,h};}
        }
        // The packed footer can add one rectangle; the client sends the
        // full texture when the dirty count reaches sixteen.
        if(best>0 && out.length<=14)break;
        out[second]=joined;
        out.splice(first,1);
    }
    return out;
}
// ID8 keeps the small footer glyphs at native resolution. The left lamp
// stack moves with the clock. The map and native cutouts use panel coordinates.
function dialSource(d) {
    // The unused area between the two surfaces samples the solid background.
    return `vec2 src=(panelPoint-vec2(960.,${d.top}.))/${d.scale}+vec2(960.,0.);
    if(panelPoint.y>=${d.split+d.drop}. || (panelPoint.x<${d.lampsX}. && panelPoint.y>=${d.lampsY+d.drop}.))
        src=panelPoint-vec2(0.,${d.drop}.);
    else if(src.y<0. || src.y>=${d.split}. || (src.x<${d.lampsX}. && src.y>=${d.lampsY}.)) src=vec2(960.,0.);
    vec2 uv=src/vec2(1920.,720.);`;
}
function dialPreview(cv,d,gx) {
    const out=new Canvas(cv.w,cv.h), g=d.gear;
    const columns=[];
    for(let x=0;x<cv.w;x++)columns.push(Math.floor(960+(x+.5-960)/d.scale));
    for(let y=0;y<cv.h;y++){
        const row=Math.floor((y+.5-d.top)/d.scale);
        for(let x=0;x<cv.w;x++){
            if(y>=g.y&&y<g.y+g.h&&x>=gx&&x<gx+g.w)continue;
            const footer=y>=d.split+d.drop||(x<d.lampsX&&y>=d.lampsY+d.drop);
            const blank=row<0||row>=d.split||(columns[x]<d.lampsX&&row>=d.lampsY);
            const src=footer?(y-d.drop)*cv.w+x:blank?960:row*cv.w+columns[x];
            const j=4*src, k=4*(y*cv.w+x);
            out.d[k]=cv.d[j];
            out.d[k+1]=cv.d[j+1];
            out.d[k+2]=cv.d[j+2];
            out.d[k+3]=cv.d[j+3];
        }
    }
    return out;
}
function shader(bars, view, packedRGB, widgets) {
    const box = view ? view.panel : defaultBox;
    const lines = ['precision highp float;', 'varying vec2 v_uv;', 'uniform sampler2D u_art;',
        'uniform vec4 u_map;', 'uniform float u_a;', 'uniform vec4 u_light;'];
    for (let i = 0; i < bars.length; i += 4) lines.push('uniform vec4 u_b' + (i / 4) + ';');
    if (widgets) {
        lines.push(require('./id8_live').shader(widgets.atlas));
        if (widgets.bc) lines.push(require('./id8_bc').shader());
    }
    const strokes = view && view.strokes;
    if (strokes) {
        if (!(widgets && widgets.bc)) lines.push('uniform float u_closed;');
        lines.push(strokes.glsl(view.dial.scale, !!(widgets && widgets.bc)));
    }
    lines.push('void main(){ vec2 p=v_uv*vec2(1920.,720.); vec3 rgb=vec3(0.);');
    bars.forEach((b,i) => {
        const f = 'u_b' + Math.floor(i / 4) + '.' + 'xyzw'[i % 4];
        lines.push('if(p.x>=' + b.x + '. && p.x<' + (b.x+b.w) + '. && p.y>=' + b.y + '. && p.y<' + (b.y+b.h) + '.){');
        if (b.track) lines.push('rgb=' + color(b.track) + ';');
        lines.push('if(p.y>=' + (b.y+b.h) + '.-' + f + '*' + b.h + '.)rgb=' + color(b.fill) + ';}');
    });
    if (view && !view.dial) {
        const a = view.source;
        lines.push('vec2 uv = (vec2('+a.x+'.,'+a.y+'.) + v_uv * vec2('+a.w+'.,'+a.h+'.)) / vec2(1920.,720.);');
    }
    if (view && view.dial) {
        const g=view.dial.gear;
        lines.push('vec2 panelPoint=v_uv*vec2(1920.,720.);',
            `if(panelPoint.y>=${g.y}. && panelPoint.y<${g.y+g.h}. &&
                panelPoint.x>=u_light.w && panelPoint.x<u_light.w+${g.w}.){gl_FragColor=vec4(0.);return;}`,
            dialSource(view.dial));
    }
    if (widgets) {
        // The still art and the app's drawing are the texture's panel pixels (n); the moving sprites stay in v34's
        // grid (pixel).
        const A = require('./id8_atlas'), left = A.OFFSET * 4 / 3, right = left + A.WIDTH * 4 / 3;
        const tail = A.ROWS * A.WIDTH, sideRows = A.ROWS - A.LOWER;
        lines.push('vec2 pixel=floor(uv*vec2(1920.,720.));',
            'vec2 n=floor(panelPoint);',
            'rgb=vec3(7.,7.,9.)/255.;',
            'if(n.y>=' + A.LOWER + '.||(n.x>=' + left + '.&&n.x<' + right + '.)){',
            'float group=floor(n.x*.25); float lane=n.x-4.*group;',
            'float col=group*3.-' + A.OFFSET + '.+n.y*' + A.WIDTH + '.;',
            'if(n.x<' + left + '.)col=' + tail + '.+(n.y-' + A.LOWER + '.)*' + A.OFFSET + '.+group*3.;',
            'if(n.x>=' + right + '.)col=' + (tail + A.OFFSET * sideRows) + '.+(n.y-' + A.LOWER + '.)*' + (A.SIDE - A.OFFSET) +
                '.+(group-' + right / 4 + '.)*3.;',
            widgets.bc ? 'if(needArt(n)){' : '{',
            'col+=max(lane-1.,0.);',
            'vec4 a=texel(col); vec4 b=texel(col+1.);',
            'rgb=lane<.5?a.rgb:lane<1.5?vec3(a.a,b.rg):lane<2.5?vec3(a.ba,b.r):a.gba;',
            '}}',
            widgets.bc ? 'rgb=instruments(bcFace(rgb,pixel,n),pixel);' : 'rgb=instruments(rgb,pixel);');
    } else if (packedRGB) {
        lines.push('float x=floor(uv.x*1920.); float group=floor(x*0.25); float lane=x-4.*group;',
            'float col=group*3.+max(lane-1.,0.);',
            'vec4 a=texture2D(u_art,vec2((col+0.5)/1440.,uv.y));',
            'vec4 b=texture2D(u_art,vec2((min(col+1.,1439.)+0.5)/1440.,uv.y));',
            'rgb=lane<0.5?a.rgb:lane<1.5?vec3(a.a,b.rg):lane<2.5?vec3(a.ba,b.r):a.gba;');
    } else lines.push('vec4 a=texture2D(u_art,'+(view?'uv':'v_uv')+'); rgb=mix(rgb,a.rgb,a.a);');
    if (strokes) lines.push('rgb=strokes(rgb,src);');
    lines.push('vec2 inside=step(u_map.xy,v_uv)-step(u_map.zw,v_uv);',
        'vec2 panel=v_uv*vec2('+box.w+'.,'+box.h+'.)+vec2('+box.x+'.,'+box.y+'.);');
    if(view) {
        // The host supplies the moving map underneath the live BC texture.
        lines.push('vec2 edge=min(v_uv-u_map.xy,u_map.zw-v_uv)*vec2('+box.w+'.,'+box.h+'.);');
        if(widgets) {
            // Follow the two inner gauge rails. Only the fixed instrument
            // mask changes; the video under it stays on its own native grid.
            lines.push('float flank=max(abs(panel.y-313.)-13.,0.)*.555;',
                // Use the previous 75 x 33 px feather on the sloped
                // aperture itself; don't filter the underlying video.
                'inside*=smoothstep(vec2(0.),vec2(75.,33.),edge-vec2(flank,0.));',
                'vec2 card=step(u_card.xy,pixel)-step(u_card.zw,pixel);',
                'inside.x*=1.-card.x*card.y;',
                widgets.bc ? 'inside.x*=u_bc.y;' : '',
                'rgb*=1.-inside.x*inside.y;');
        } else lines.push('inside *= smoothstep(vec2(0.),vec2(75.,33.),edge);');
    }
    lines.push(
        // BMW's message bar alone shows, in its own shape
        `if(u_light.z>0.5){float nx=abs(panel.x-${NB.cx}.),ns=max(nx-${NB.flat}.,0.);
            if(nx<${NB.half}.&&panel.y>=${NB.top}.+${NB.curve}*ns*ns){gl_FragColor=vec4(0.);return;}}`,
        'gl_FragColor=vec4(rgb*u_light.x,u_a*u_light.y*(1.-inside.x*inside.y)); }');
    const program=lines.join('\n');
    return widgets && widgets.bc ? program.replace(/\s*([(){}+*,;=<>?:])\s*/g,'$1') : program;
}
class Scene {
    constructor(adapter, settings, livePanel) {
        this.adapter = adapter;
        this.settings = settings;
        this.get = k => settings.get(k);
        const theme = adapter.data(), pic = {}, art = this.art = new Canvas(1920,720);
        this.items = {};
        this.bars = [];
        this.pictures = pic;
        const ink = c => {
            const value = c[0] === '$' ? theme.colors[c.slice(1)] : c;
            if (!/^#[0-9a-f]{6}$/i.test(value)) throw Error('Unsupported palette value');
            return value;
        };
        // Decode ID8 M artwork on first use. Only one large BC face needs to
        // stay decoded; the common background and small instruments are reused.
        let lastPage, face;
        Object.keys(theme.assets).forEach(key => {
            const a = theme.assets[key];
            const decode = () => {
                const d = inflateSync(Buffer.from(a.rgba, 'base64'));
                if (d.length !== a.w*a.h*4) throw Error('Invalid IDV7 picture');
                return { w:a.w, h:a.h, d };
            };
            if (!theme.lazy) pic[key] = decode();
            else if (theme.pages.includes(key)) {
                Object.defineProperty(pic,key,{get:()=>{
                    if (lastPage !== key) {
                        face = decode();
                        lastPage = key;
                    }
                    return face;
                }});
            } else Object.defineProperty(pic,key,{configurable:true,get:()=>{
                const image=decode();
                Object.defineProperty(pic,key,{value:image,configurable:true});
                return image;
            }});
        });
        theme.components.forEach(c => {
            this.items[c.id] = c;
            if (c.type === 'gauge.bar') this.bars.push(Object.assign({}, c, {
                track: c.props.track.show && ink(c.props.track.color), fill: ink(c.props.fill.color)
            }));
            if (c.type === 'image' && !c.conditional) {
                const source = pic[c.props.asset];
                if (theme.opaqueBase && c.id === 'base') art.d.set(source.d);
                else art.blit(source,c.x,c.y);
            }
            if (c.type === 'rect' && c.props.fill !== '$background') art.fillRect(c.x,c.y,c.w,c.h,ink(c.props.fill));
        });
        this.ink = ink;
        this.cache = {};
        this.regions = [];
        this.page = null;
        this.refresh(true);
        if (livePanel && adapter.livePanel) adapter.livePanel(this);
        adapter.prepare(this);
        theme.components.forEach(c => { if (c.type === 'image' && !c.conditional) delete pic[c.props.asset]; });
        this.box = adapter.view ? adapter.view.panel : defaultBox;
        this.packedRGB = theme.packedRGB;
        this.dial = adapter.view && adapter.view.dial;
        // An adapter may bring its own panel shader, uniforms and software preview (ID8 M Track).
        this.fs = adapter.shader ? adapter.shader() : shader(this.bars, adapter.view, this.packedRGB, this.widgets);
    }
    refresh(first) {
        const raw = (this.get('bcWidgets') || {})[this.adapter.id] || {};
        const p = widgetProfile(this.adapter.id, raw, this.adapter.pages);
        if (first || !this.profile || p.start !== this.profile.start || p.remember !== this.profile.remember ||
            !p.enabled.includes(this.page)) {
            this.page = p.remember ? p.last : p.start;
            this.pendingBC = 0;
            if (this.widgets && this.widgets.bc) this.widgets.bc.pending=null;
            this.paintPage=null;
            this.bcInFlight = false;
            this.lastBCFrame = null;
        }
        if (this.profile && p.enabled.join(',') !== this.profile.enabled.join(',')) this.pendingBC = 0;
        this.profile = p;
    }
    // The first supervised panel tick enables animation. Direct selections
    // (settings, startup and the software renderer) always settle immediately.
    tickBC(now, blocked) {
        this.liveBC=true;
        if (this.pendingBC) this.settleBC(now,blocked);
        const bc=this.widgets && this.widgets.bc;
        this.paintPage=bc?bc.step(this.page,now,blocked):this.page;
        return this.paintPage;
    }
    // Advance from the page actually selected. A blocked socket can defer
    // presses, but must not turn two separate taps into a jump of two pages.
    bcBusy(now, blocked) {
        // Maintain the stalk's existing minimum tap interval on recovery too.
        // Otherwise two queued frames may appear just one render tick apart.
        const transition=this.widgets && this.widgets.bc && this.widgets.bc.pending;
        return blocked || this.bcInFlight || !!transition || (finite(now) && finite(this.lastBCFrame) &&
            now >= this.lastBCFrame && now-this.lastBCFrame < require('./nsk_bc').AGAIN_MS);
    }
    next(now, blocked) {
        if (this.profile.enabled.length < 2) return;
        if (this.widgets && (this.pendingBC || this.bcBusy(now, blocked))) {
            this.pendingBC++;
            return;
        }
        this.advanceBC(now);
        this.bcInFlight = !!this.widgets;
    }
    advanceBC(now) {
        const p = this.profile, a = p.enabled;
        const before=this.page;
        this.page = a[(a.indexOf(this.page) + 1) % a.length];
        if (this.widgets && this.widgets.bc && finite(now) && this.liveBC) {
            this.widgets.bc.begin(before,this.page,now);
        }
        if (p.remember) {
            const all = this.get('bcWidgets') || {}, key = this.adapter.id;
            this.settings.set('bcWidgets', Object.assign({}, all, { [key]: Object.assign({}, all[key], { last: this.page }) }));
        }
    }
    settleBC(now, blocked) {
        if (!this.pendingBC || this.bcBusy(now, blocked)) return;
        this.pendingBC--;
        this.advanceBC(now);
        this.bcInFlight = true;
    }
    // Restore only changed areas. A speed or BC update never uploads the whole panel.
    patch(id, rect, value, draw, surface) {
        const { x,y,w,h } = rect;
        const old = this.cache[id] || (this.cache[id] = { bg: sub(this.art,x,y,w,h) });
        if (old.value === value) return;
        let cv = surface;
        if (id==='layout' && this.widgets && !cv) cv = old.bg;
        if (!cv && this.packedRGB && (id==='widget' || id==='status')) {
            cv = old.work || (old.work = new Canvas(w,h));
            cv.d.set(old.bg.d);
        }
        if (!cv) cv = sub(old.bg,0,0,w,h);
        draw(cv);
        if (this.widgets && (id==='layout' || id==='widget')) {
            // A BC switch often changes only the centre of the original face.
            // Split the sport bars from their readings so that moving one
            // end of a bar does not upload the gap up to the numeric label.
            const sport=id==='widget' && this.page==='sport' && old.page===this.page;
            const cols=sport ? [0,370,w] : [0,w];
            const band=sport ? 51 : Math.ceil(h/(id==='layout'?4:6));
            for(let start=0; start<h; start+=band){
                for(let k=1;k<cols.length;k++){
                    const dirty=changedBounds(this.art,cv,x,y,start,Math.min(h,start+band),cols[k-1],cols[k]);
                    if(dirty)this.regions.push({rect:dirty});
                }
            }
        } else {
            const compare = old.work && (id==='status'||old.page===this.page);
            const dirty = compare ? changedBounds(this.art,cv,x,y) : {x,y,w,h};
            if (dirty) this.regions.push({rect:dirty,bytes:this.packedRGB ? null : Buffer.from(cv.d.buffer)});
        }
        put(this.art,cv,x,y);
        old.page = this.page;
        old.value = value;
    }
    field(id, value) {
        const item = this.items[id], style = item.props.style;
        this.patch(id,item,value,cv => {
            const x = style.align === 'right' ? item.w-3 : style.align === 'left' ? 3 : item.w/2;
            text(cv,value,x,Math.round(item.h/2+style.size*0.33),style.size,
                this.ink(style.color),style.align,item.w-6,style.weight === 'bold' ? 'bold' : 'label');
        });
    }
    update(input, blocked) {
        this.regions = [];
        // Avoid accumulating stale rectangles while the socket drains. Clear
        // a closed cutout immediately, but wait for the new art before opening.
        if (blocked && this.packedRGB) {
            if (!input.mapLive) this.mapWindow = null;
            return;
        }
        this.mapWindow = input.mapLive && (this.paintPage || this.page) === 'map' ? this.adapter.mapRect : null;
        const values = this.adapter.values(input, this.get);
        this.fill = this.bars.map(b => {
            const v = values[b.binding.signal], { min,max } = b.binding;
            return finite(v) ? clamp((v-min)/(max-min),0,1) : 0;
        });
        this.adapter.draw(this,input);
    }
    mount(cr) {
        this.cr = cr;
        const atlas = this.widgets && this.widgets.atlas;
        const w = atlas ? require('./id8_atlas').WIDTH : this.packedRGB ? 1440 : 1920;
        const h = atlas ? atlas.height : 720;
        const a = this.asset = cr.asset({target:'panel', w, h, format:'rgba8', sampling:this.packedRGB?'nearest':'bilinear'});
        let still = null;
        if (atlas) {
            still = this.still = new (require('./id8_native').Still)();
            still.ref(this.layout || 'closed', this.activePage || 'default');
            still.compose(this.art, { x: 0, y: 0, w: 1920, h: 720 });
        }
        const pixels = atlas ? atlas.upload(require('./id8_live').fullPanel(still.nat,packRGB)) :
            this.packedRGB ? packRGB(this.art,[{x:0,y:0,w,h:720}]) : Buffer.from(this.art.d.buffer);
        if (this.widgets && this.widgets.bc) require('./id8_bc').install(pixels);
        if (!a || !cr.pixels(a,null,pixels)) throw Error('IDV7 texture rejected');
        const r = this.ref = cr.effect(Object.assign({target:'panel', klass:'content', z:0, fs:this.fs},this.box));
        if (!r) throw Error('IDV7 effect rejected');
        cr.bind(r,'u_art',a);
        this.regions = [];
        this.sent = {};
    }
    // Queue the opaque instrument panel before the host releases its video.
    closeMap() {
        this.mapWindow = null;
        if (this.ref && this.sent.u_map && this.sent.u_map[2]>0) {
            this.sent.u_map = [0,0,0,0];
            this.cr.uniform(this.ref,'u_map',this.sent.u_map);
        }
    }
    send(visible, brightness, nativeBar, now) {
        const cr = this.cr, r = this.ref;
        this.frameBytes = 0;
        // Close the aperture before replacing its video or BC pixels. The
        // client can drain a large panel upload several ticks after this call.
        const bc=this.widgets && this.widgets.bc;
        if(bc && bc.pending && bc.opacity===0 && this.sent.u_bc && this.sent.u_bc[1]>0) {
            const curtain=this.sent.u_bc.slice();
            curtain[1]=0;
            cr.uniform(r,'u_bc',curtain);
            this.sent.u_bc=curtain;
        }
        let regions = this.regions;
        if (this.widgets && this.still) {
            // From v34's grid to the panel's pixels. A new face or page also redraws the widget's place.
            const N = require('./id8_native');
            if (this.still.ref(this.layout || 'closed', this.activePage || 'default') && this.layout && this.layout !== 'closed')
                regions = regions.concat({ rect: { x: 681, y: 96, w: 624, h: 444 } });
            regions = mergeRegions(regions.map(x => N.panelRect(x.rect)).filter(Boolean)).map(rect => ({ rect }));
            regions.forEach(x => this.still.compose(this.art, x.rect));
        }
        if (regions.length) {
            let rects = regions.map(x=>x.rect), bytes;
            if (this.packedRGB) {
                // A transition restores the wide face before composing its BC
                // content. Merge overlapping uploads from the final art only.
                if (this.widgets) rects = mergeRegions(rects);
                else rects = rects.filter((a,i)=>!rects.some((b,j)=>i!==j && a.x>=b.x && a.y>=b.y &&
                    a.x+a.w<=b.x+b.w && a.y+a.h<=b.y+b.h && (j<i || a.w<b.w || a.h<b.h)));
                rects = rects.map(({x,y,w,h}) => {
                    const left = Math.floor(x/4)*3;
                    return {x:left,y,w:Math.ceil((x+w)/4)*3-left,h};
                });
                if (this.widgets) {
                    const asset = this.sentPage!==this.activePage && cr.layers && cr.layers.get(this.asset);
                    const packed = require('./id8_live').panelUpdate(this.still.nat,rects,packRGB,asset && asset.image,
                        mergeRegions, this.widgets.bc && require('./id8_bc').patches);
                    rects = packed.rects;
                    bytes = packed.bytes;
                } else bytes = packRGB(this.art,rects);
            } else bytes = this.regions.length===1 ? this.regions[0].bytes : Buffer.concat(this.regions.map(x=>x.bytes));
            if (rects.length) this.frameBytes = bytes.length;
            if (rects.length && !cr.pixels(this.asset,rects,bytes)) throw Error('IDV7 frame rejected');
        }
        this.sentPage = this.activePage;
        if (this.bcInFlight && this.activePage===this.page) {
            if (this.widgets.bc && this.widgets.bc.pending) this.widgets.bc.pending.uploaded=true;
            this.bcInFlight = false;
            this.lastBCFrame = finite(now) ? now : Date.now();
        }
        const uniform = (k, v) => {
            if (this.sent[k] && v.length===this.sent[k].length && v.every((x,i)=>this.sent[k][i]===x)) return;
            cr.uniform(r,k,v,v.length>4 ? {type:'vec4'} : undefined);
            this.sent[k] = v;
        };
        if (this.widgets) {
            this.widgets.send(uniform);
        }
        if (this.adapter.view && this.adapter.view.strokes && !(this.widgets && this.widgets.bc)) {
            uniform('u_closed',[(this.activePage || 'default') === 'default' ? 1 : 0]);
        }
        if (this.adapter.uniforms) this.adapter.uniforms(this, uniform);
        const box = this.box;
        const [x,y,w,h] = this.mapWindow || [box.x,box.y,0,0];
        uniform('u_map',[(x-box.x)/box.w,(y-box.y)/box.h,(x+w-box.x)/box.w,(y+h-box.y)/box.h]);
        // ID8 M uses the spare fourth component for the calibrated BMW gear cutout.
        uniform('u_light',[brightness,visible ? 1 : 0,nativeBar ? 1 : 0,this.dial ? this.dial.gearX(this.get) : 0]);
        for (let i=0;i<this.fill.length;i+=4) uniform('u_b'+(i/4),this.fill.slice(i,i+4).concat([0,0,0]).slice(0,4));
    }
    // Software preview uses the same prepared artwork and normalised fills.
    preview() {
        if (this.adapter.preview) return this.adapter.preview(this);
        const cv = new Canvas(1920,720);
        cv.clear('#000000');
        this.bars.forEach((b,i)=>{
            if (b.track) cv.fillRect(b.x,b.y,b.w,b.h,b.track);
            const h = Math.round(b.h*this.fill[i]);
            if (h) cv.fillRect(b.x,b.y+b.h-h,b.w,h,b.fill);
        });
        cv.blit(this.art,0,0);
        const view = this.adapter.view;
        if (view && view.strokes) view.strokes.draw(cv, (this.activePage || 'default') === 'default');
        if (this.dial) return dialPreview(cv,this.dial,this.dial.gearX(this.get));
        if (!view || (view.source.x===0 && view.source.y===0 && view.source.w===cv.w && view.source.h===cv.h)) return cv;
        const src = view.source, dst = view.panel, panel = new Canvas(1920,720);
        // Match the panel texture's bilinear sampling at pixel centres.
        for (let y=0; y<dst.h; y++) {
            const sy=src.y+(y+.5)*src.h/dst.h-.5, j=Math.floor(sy), dy=sy-j;
            for (let x=0; x<dst.w; x++) {
                const sx=src.x+(x+.5)*src.w/dst.w-.5, k=Math.floor(sx), dx=sx-k;
                const from=(j*cv.w+k)*4, to=((dst.y+y)*panel.w+dst.x+x)*4;
                for (let c=0;c<4;c++) {
                    const a=from+c, b=a+cv.w*4;
                    panel.d[to+c]=Math.round((cv.d[a]*(1-dx)+cv.d[a+4]*dx)*(1-dy)+(cv.d[b]*(1-dx)+cv.d[b+4]*dx)*dy);
                }
            }
        }
        return panel;
    }
}
module.exports = { Scene, text, box:defaultBox, sub, put, clamp, changedBounds };
