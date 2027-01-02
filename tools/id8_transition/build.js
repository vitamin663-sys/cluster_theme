'use strict';
// PC build: node tools/id8_transition/build.js <comparison.html>
// Use the car application's Scene, atlas upload and GLSL generator directly.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const assert = require('assert');
const repo = path.resolve(__dirname,'../..');
const app = path.join(repo,'apps/cluster_theme');
const output = path.resolve(process.argv[2] || 'ID8-M-BC.html');
const Module = require('module');
const resolve = Module._resolveFilename;
// The vehicle package flattens shared modules next to app modules.
Module._resolveFilename = function(request, parent) {
    if (request.startsWith('./') && parent && parent.filename.startsWith(app+path.sep)) {
        const key = request.slice(2);
        for (const candidate of [path.join(app,key),path.join(repo,'shared',key),
            path.join(repo,key.replace(/^kit\//,'kit/runtime/'))]) {
            if (fs.existsSync(candidate+'.js')) return candidate+'.js';
        }
    }
    return resolve.apply(this,arguments);
};
const theme = require(path.join(app,'id8_m'));
const {Scene} = require(path.join(app,'idv7'));
const input = {
    speed:123, rpm:5100, dialRpm:5100, gear:4, stage:'D', program:'D', outside:12,
    clock:new Date(2026,1,10,8,47), fuel:36, range:362, oil:98, coolant:90, gearboxOil:76,
    modeKey:'sport', shiftStart:5700, shiftPoint:6700, torque:398, boost:1.2,
    tyres:{FL:2.3,FR:2.3,RL:2.5,RR:2.5},tyreTemps:{FL:38,FR:37,RL:35,RR:36},pUnit:'bar',tUnit:'C',
    media:{title:'한강을 따라',artist:'BMW M',position:53,duration:185},
    driveTrip:{totalKm:30102,tripKm:14.8,unit:'km/L',average:9.2,fill:.31},
    gMeter:{scale:1,x:-.4,y:.25,radii:[.2,.3,.1,.5],peaks:[.1,.2,.3,.4]},
    mapLive:true,route:{active:true,turn:{road:'서울특별시 강남대로',dist:'300',unit:'m',angle:90}}
};
function capture(page,animate) {
    const scene = new Scene(theme,{get:k=>k==='id8BCMotion'?animate:undefined},true);
    const textures={},uniforms={};
    let seq=0;
    const client={
        asset(o) { textures[++seq]=o;return seq; },
        pixels(id,rects,b) { assert(!rects);textures[id].bytes=b;return true; },
        effect() {return 7;},
        bind(r,k,id) {uniforms[k]=id;},
        uniform(r,k,v) {uniforms[k]=v;},
        drop() {}
    };
    scene.page=page;
    scene.update(input);
    scene.mount(client);
    scene.send(true,1,false);
    const tex=textures[scene.asset];
    assert.strictEqual(tex.bytes.length,tex.w*tex.h*4);
    return {page,tex,uniforms,fs:scene.fs};
}
const initial=capture('default',true);
const baseline=capture('default',false);
const {w,h}=initial.tex;
const pages={};
const zip=b=>zlib.deflateSync(b,{level:9}).toString('base64');
function patch(tex) {
    const start=167,top=78,width=999,height=524;
    const data=Buffer.alloc(width*height*4);
    for(let y=0;y<height;y++){
        const pos=((top+y)*w+start)*4;
        tex.bytes.copy(data,y*width*4,pos,pos+width*4);
    }
    return zip(data);
}
for(const page of theme.pages){
    const before=capture(page,false),after=capture(page,true);
    assert.strictEqual(before.fs,baseline.fs);
    assert.strictEqual(after.fs,initial.fs);
    assert.strictEqual(before.tex.bytes.length,after.tex.bytes.length);
    pages[page]={uniforms:after.uniforms,patch:patch(after.tex),original:patch(before.tex)};
}
const scene={shader:initial.fs,original:baseline.fs,control:zip(baseline.tex.bytes),atlas:zip(initial.tex.bytes),w,h,pages};
const html=fs.readFileSync(path.join(__dirname,'compare.html'),'utf8');
fs.writeFileSync(output,html.replace('/*SCENE*/',()=>JSON.stringify(scene).replace(/</g,'\\u003c')));
console.log(w,h,initial.fs.length,output);
