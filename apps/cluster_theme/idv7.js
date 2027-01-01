'use strict';
// Studio v1: imported graphics are data only. A local adapter supplies car
// bindings and editable widgets. Never execute imported expressions or GLSL.
const { Canvas } = require('./kit/canvas');
const { inflateSync } = require('zlib');
const { widgetProfile } = require('./nsk_model');
const finite = Number.isFinite;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const rgba = hex => [1,3,5].map(i => parseInt(hex.slice(i, i + 2), 16));
const color = hex => 'vec3(' + rgba(hex).map(n => (n / 255).toFixed(6)).join(',') + ')';
const sub = (cv, x, y, w, h) => {
    const out = new Canvas(w, h);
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
// Keep the BMW warning strip and the lamp areas outside the custom artwork.
const defaultBox = { x: 176, y: 0, w: 1600, h: 660 };
function shader(bars, view) {
    const box = view ? view.panel : defaultBox;
    const lines = ['precision highp float;', 'varying vec2 v_uv;', 'uniform sampler2D u_art;',
        'uniform vec4 u_map;', 'uniform float u_a;', 'uniform vec4 u_light;'];
    if(view)lines.push('uniform sampler2D u_previous; uniform vec4 u_transition;');
    for (let i = 0; i < bars.length; i += 4) lines.push('uniform vec4 u_b' + (i / 4) + ';');
    lines.push('void main(){ vec2 p=v_uv*vec2(1920.,720.); vec3 rgb=vec3(0.);');
    bars.forEach((b,i) => {
        const f = 'u_b' + Math.floor(i / 4) + '.' + 'xyzw'[i % 4];
        lines.push('if(p.x>=' + b.x + '. && p.x<' + (b.x+b.w) + '. && p.y>=' + b.y + '. && p.y<' + (b.y+b.h) + '.){');
        if (b.track) lines.push('rgb=' + color(b.track) + ';');
        lines.push('if(p.y>=' + (b.y+b.h) + '.-' + f + '*' + b.h + '.)rgb=' + color(b.fill) + ';}');
    });
    if (view) {
        const a = view.source;
        lines.push('vec2 uv = (vec2('+a.x+'.,'+a.y+'.) + v_uv * vec2('+a.w+'.,'+a.h+'.)) / vec2(1920.,720.);');
    }
    lines.push('vec4 a=texture2D(u_art,'+(view?'uv':'v_uv')+'); rgb=mix(rgb,a.rgb,a.a);',
        'vec2 inside=step(u_map.xy,v_uv)-step(u_map.zw,v_uv);',
        'vec2 panel=v_uv*vec2('+box.w+'.,'+box.h+'.)+vec2('+box.x+'.,'+box.y+'.);');
    if(view) {
        // The host supplies the moving map underneath the live BC texture.
        lines.push('vec2 edge=min(v_uv-u_map.xy,u_map.zw-v_uv)*vec2('+box.w+'.,'+box.h+'.);',
            'inside *= smoothstep(vec2(0.),vec2(75.,33.),edge);');
    }
    if(view)lines.push(
        'if(u_transition.x<1. && p.x>=315. && p.x<1645. && p.y>=78. && p.y<602. && (u_transition.w<.5 || (p.x>=681. && p.x<1305. && p.y>=96. && p.y<540.))){',
        'float t=smoothstep(0.,1.,u_transition.x);',
        'float band=smoothstep(229.,250.,p.y)*(1.-smoothstep(352.,419.,p.y));',
        'float dx=band*u_transition.y*(-56.32*smoothstep(350.,420.,p.x)*(1.-smoothstep(685.,748.,p.x))+96.43*smoothstep(1270.,1335.,p.x)*(1.-smoothstep(1590.,1644.,p.x)));',
        'vec2 oldUV=(p-vec2(dx*t,0.)-vec2(315.,78.))/vec2(1330.,524.);',
        'vec4 old=texture2D(u_previous,oldUV);vec4 nextFace=texture2D(u_art,uv+vec2(dx*(1.-t)/1920.,0.));',
        'rgb=mix(old.rgb*old.a,nextFace.rgb*nextFace.a,t);',
        'vec2 mapEdge=min(p-vec2(698.,125.),vec2(1267.,495.)-p);',
        'vec2 mapFade=smoothstep(vec2(0.),vec2(75.,33.),mapEdge);',
        // Interpolate the combined map mask once (its components are multiplied below).
        'inside=vec2(mix(u_transition.z*mapFade.x*mapFade.y, mapFade.x*mapFade.y*step(.0001,u_map.z-u_map.x),t),1.);}',
    );
    lines.push(
        'if(u_light.z>0.5 && panel.x>=690. && panel.x<1280. && panel.y>=584.){gl_FragColor=vec4(0.);return;}',
        'gl_FragColor=vec4(rgb*u_light.x,u_a*u_light.y*(1.-inside.x*inside.y)); }');
    return lines.join('\n');
}
class Scene {
    constructor(adapter, settings) {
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
        Object.keys(theme.assets).forEach(key => {
            const a = theme.assets[key];
            pic[key] = { w: a.w, h: a.h, d: inflateSync(Buffer.from(a.rgba, 'base64')) };
            if (pic[key].d.length !== a.w*a.h*4) throw Error('Invalid IDV7 picture');
        });
        theme.components.forEach(c => {
            this.items[c.id] = c;
            if (c.type === 'gauge.bar') this.bars.push(Object.assign({}, c, {
                track: c.props.track.show && ink(c.props.track.color), fill: ink(c.props.fill.color)
            }));
            if (c.type === 'image' && !c.conditional) art.blit(pic[c.props.asset], c.x, c.y);
            if (c.type === 'rect' && c.props.fill !== '$background') art.fillRect(c.x,c.y,c.w,c.h,ink(c.props.fill));
        });
        this.ink = ink;
        this.cache = {};
        this.regions = [];
        this.page = null;
        this.refresh(true);
        adapter.prepare(this);
        theme.components.forEach(c => { if (c.type === 'image' && !c.conditional) delete pic[c.props.asset]; });
        this.box = adapter.view ? adapter.view.panel : defaultBox;
        this.fs = shader(this.bars, adapter.view);
    }
    refresh(first) {
        const raw = (this.get('bcWidgets') || {})[this.adapter.id] || {};
        const p = widgetProfile(this.adapter.id, raw, this.adapter.pages);
        if (first || !this.profile || p.start !== this.profile.start || p.remember !== this.profile.remember ||
            !p.enabled.includes(this.page)) this.page = p.remember ? p.last : p.start;
        this.profile = p;
    }
    next() {
        const p = this.profile, a = p.enabled;
        if (a.length < 2) return;
        this.page = a[(a.indexOf(this.page) + 1) % a.length];
        if (p.remember) {
            const all = this.get('bcWidgets') || {}, key = this.adapter.id;
            this.settings.set('bcWidgets', Object.assign({}, all, { [key]: Object.assign({}, all[key], { last: this.page }) }));
        }
    }
    // Restore only changed areas. A speed or BC update never uploads the whole panel.
    patch(id, rect, value, draw) {
        const { x,y,w,h } = rect;
        const old = this.cache[id] || (this.cache[id] = { bg: sub(this.art,x,y,w,h) });
        if (old.value === value) return;
        const cv = sub(old.bg,0,0,w,h);
        draw(cv);
        put(this.art,cv,x,y);
        this.regions.push({ rect: { x,y,w,h }, bytes: Buffer.from(cv.d.buffer) });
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
    update(input) {
        this.regions = [];
        this.mapWindow = input.mapLive && this.page === 'map' ? this.adapter.mapRect : null;
        const values = this.adapter.values(input, this.get);
        this.fill = this.bars.map(b => {
            const v = values[b.binding.signal], { min,max } = b.binding;
            return finite(v) ? clamp((v-min)/(max-min),0,1) : 0;
        });
        this.adapter.draw(this,input);
    }
    mount(cr) {
        this.cr = cr;
        const a = this.asset = cr.asset({target:'panel', w:1920, h:720, format:'rgba8', sampling:'bilinear'});
        if (!a || !cr.pixels(a,null,Buffer.from(this.art.d.buffer))) throw Error('IDV7 texture rejected');
        const r = this.ref = cr.effect(Object.assign({target:'panel', klass:'content', z:0, fs:this.fs},this.box));
        if (!r) throw Error('IDV7 effect rejected');
        cr.bind(r,'u_art',a);
        if(this.adapter.view){
            this.previousAsset=cr.asset({target:'panel',w:1330,h:524,format:'rgba8',sampling:'bilinear'});
            if(!this.previousAsset)throw Error('ID8 transition texture rejected');
            cr.bind(r,'u_previous',this.previousAsset);
            cr.uniform(r,'u_transition',[1,0,0,0]);
        }
        this.regions = [];
        this.sent = {};
    }
    send(visible, brightness, nativeBar) {
        const cr = this.cr, r = this.ref;
        if (this.regions.length && !cr.pixels(this.asset,this.regions.map(x=>x.rect),Buffer.concat(this.regions.map(x=>x.bytes))))
            throw Error('IDV7 frame rejected');
        const uniform = (k, v) => {
            if (this.sent[k] && v.every((x,i)=>this.sent[k][i]===x)) return;
            cr.uniform(r,k,v);
            this.sent[k] = v;
        };
        if(this.previousAsset){
            const anim=this.transition;
            const progress=anim?clamp((Date.now()-anim.at)/260,0,1):1;
            uniform('u_transition',[progress,anim?anim.direction:0,anim&&anim.map?1:0,anim&&anim.shared?1:0]);
            if(progress===1)this.transition=null;
        }
        const box = this.box;
        const [x,y,w,h] = this.mapWindow || [box.x,box.y,0,0];
        uniform('u_map',[(x-box.x)/box.w,(y-box.y)/box.h,(x+w-box.x)/box.w,(y+h-box.y)/box.h]);
        uniform('u_light',[brightness,visible ? 1 : 0,nativeBar ? 1 : 0,0]);
        for (let i=0;i<this.fill.length;i+=4) uniform('u_b'+(i/4),this.fill.slice(i,i+4).concat([0,0,0]).slice(0,4));
    }
    // Software preview uses the same prepared artwork and normalised fills.
    preview() {
        const cv = new Canvas(1920,720);
        cv.clear('#000000');
        this.bars.forEach((b,i)=>{
            if (b.track) cv.fillRect(b.x,b.y,b.w,b.h,b.track);
            const h = Math.round(b.h*this.fill[i]);
            if (h) cv.fillRect(b.x,b.y+b.h-h,b.w,h,b.fill);
        });
        cv.blit(this.art,0,0);
        const view = this.adapter.view;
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
module.exports = { Scene, text, box:defaultBox, sub, put, clamp };
