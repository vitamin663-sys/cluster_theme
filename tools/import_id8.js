'use strict';
// Compile the user's local v34 dashboard. No running browser, HTML engine or
// generated demo telemetry is required in the car. Pass the original preview
// HTML and the local headless shell as the two command line parameters.
const fs=require('fs'),path=require('path'),exec=require('child_process').execFileSync;
const z=require('zlib'),crypto=require('crypto');
const [file,chrome]=process.argv.slice(2);
if(!file||!chrome)throw Error('node tools/import_id8.js G87-v34.html headless_shell.exe');
// v34's text needs Segoe UI, Arial and Malgun Gothic installed (Windows fonts; they are not in this repository).
// After it: node tools/id8_transition/pack.js
const source=fs.readFileSync(file,'utf8');
const hash=crypto.createHash('sha256').update(source).digest('hex');
const output=path.resolve(__dirname,'../apps/cluster_theme/id8_m_art.js');
const atlas=require(output);
const NATIVE=require('../apps/cluster_theme/id8_native');
const tmp=fs.mkdtempSync(path.join(require('os').tmpdir(),'id8v34-'));
async function exportLayers(N){
    const out={};
    function assert(v,k){if(!v)throw Error(k);return v;}
    stop(true);
    const original=document.querySelector('#skin svg');
    const strip=(g,selector)=>g.querySelectorAll(selector).forEach(n=>n.remove());
    // The car's own changes to v34 (the owner, Jan 2027). The centre strokes and the gauges' edge lines are
    // taken out: the shader draws them at the panel's resolution (id8_lines.js), so they are not enlarged with
    // the dial. The fuel and oil gauges lean as the speed and rpm rails beside them do.
    el('centreLines').style.display='none';   // (v34's own transition still names it)
    for(const p of Array.from(original.querySelectorAll('path'))){
        const d=p.getAttribute('d')||'';
        if(/^M(412 666L545 872|1894 668L1879 693|1775 851L1761 875)/.test(d))p.remove();
        const lean=(k,y0)=>p.setAttribute('transform','matrix(1 0 '+(-k)+' 1 '+(k*y0)+' 0) '+(p.getAttribute('transform')||''));
        if(/^M(420 666|453 718|486 770|519 822)h/.test(d))lean(.64-.6017,872);
        if(/^M(1871 668|1838 720|1805 772|1772 824)h/.test(d))lean(.611-.64,874);
    }
    // their labels follow them
    for(const n of Array.from(original.querySelectorAll('g[transform]'))){
        const t=n.getAttribute('transform');
        for(const [at,dx] of [['translate(454 667)',7.5],['translate(513 758)',4],['translate(1776 668)',-5.5]]){
            if(t.startsWith(at))n.setAttribute('transform','translate('+dx+' 0) '+t);
        }
    }
    // Keep all original transforms, defs, fonts, gradients and clip paths.
    // native: v34 drawn straight at the panel's size, the dial at 1.05 as id8_native.js places it, the footer
    // and the lamps' corner 55 px lower at 1.
    const raster=async(g,view,native)=>{
        if(view)g.setAttribute('viewBox',view.join(' '));
        const svg=new XMLSerializer().serializeToString(g).replace(/ xmlns="[^"]+" xmlns=/,' xmlns=');
        const img=new Image();
        img.src=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
        await img.decode();
        const cv=document.createElement('canvas');
        cv.width=1920;cv.height=720;
        const c=cv.getContext('2d');
        if(native){
            const clip=(rects,draw)=>{c.save();c.beginPath();for(const r of rects)c.rect(...r);c.clip();draw();c.restore();};
            clip([[0,0,1920,535],[187,535,1733,26],[224,561,1696,55]],()=>c.drawImage(img,960-960*1.05,4,1920*1.05,720*1.05));
            clip([[0,561,224,77],[0,638,1920,82]],()=>c.drawImage(img,0,55,1920,720));
        }else c.drawImage(img,0,0,1920,720);
        URL.revokeObjectURL(img.src);
        return c;
    };
    function cut(ctx,name,x,y,w,h){
        const p=ctx.getImageData(x,y,w,h).data;
        let b='';
        for(let a=0;a<p.length;a+=16384)b+=String.fromCharCode.apply(null,p.subarray(a,a+16384));
        out[name]={w,h,rgba:btoa(b)};
    }
    const required=['gearText','velocityText','leftTip','rightTip','tyreData','panelBG'];
    for(const id of required)assert(el(id),id);
    const header=widgets.map(w=>w.id);
    const hide=['leftTip','rightTip','gearText','velocityText','cruiseAV','sign','turnLeft','turnRight','shiftLights','msaLamp','holdLamp','epbLamp',
        'torquePeak','powerPeak','boostPeak','torqueUnit','powerUnit','boostUnit','tripFooter','tripUnit','gScale','gDot','gOutline',
        'targetAV','tracking','routeAV','movedAV','bracketAV','cover','songTitle','artist','remaining','played'];
    function pageArt(id){
        page=id;mountPage(id);openness=id==='default'?0:1;paintTransition();
        const g=original.cloneNode(true);
        for(const name of hide){
            const n=g.querySelector('#'+name);if(n)n.remove();
        }
        for(const id of ['leftCut','rightCut','oilCut','fuelCut'])g.querySelector('#'+id).setAttribute('y',1100);
        // Remove the live placeholders, leaving only the original stationary layers.
        strip(g,'[data-mode],[id$="Reading"],[id$="Digits"],[id^="setupRow"],[id^="setupBars"],[id^="gPeak"],#tyreData text,#tripAverage,#tripMarker');
        for(const n of g.querySelectorAll('[id$="Fill"],[id$="Tip"],[id$="Level"]'))n.setAttribute('d','');
        for(const unit of g.querySelectorAll('#tyreData [transform*="skewX("]'))unit.remove();
        for(const n of g.querySelectorAll('g[transform^="translate("]')){
            const m=/translate\(([.0-9]+) ([.0-9]+)\) skewX/.exec(n.getAttribute('transform'));
            if(m&&(+m[2]>950 || n.closest('#tyreData')))n.remove();
        }
        for(const t of g.querySelectorAll('text')){
            if(+t.getAttribute('y')>=950)t.remove();
        }
        // The owner's own car (a top view of their Z4, its floor shadow baked in) instead of v34's drawing.
        // The picture is tools/art/tyre_car.png: the car 258 panel px long, its top at v34's 476.
        if(id==='tyres'){
            const car=assert(g.querySelector('#tyreData > g[transform^="translate(1152 480)"]'),'tyre car');
            car.innerHTML='<image href="'+N.car+'" x="-108.5" y="-48.6" width="217.1" height="377.3"/>';
        }
        return g;
    }
    const base=pageArt('default');
    cut(await raster(base),'base',0,0,1920,720);
    cut(await raster(base,null,true),'n_base',0,0,1920,720);
    for(const id of header.slice(1)){
        const g=pageArt(id);
        if(id==='tyres'||id==='media'){
            const panel=g.cloneNode(true);
            strip(panel,'#tyreData,#mediaData,#sportStripes');
            cut(await raster(panel),'wide',315,78,1330,524);
            cut(await raster(panel,null,true),'n_wide',...N.face);
        }
        if(id==='assisted'){
            // v34 composites the gap markings before the grid, shadow and Z4.
            // Only this rectangle changes with the selected distance setting.
            el('avMode').value='acc';
            const track=g.querySelector('#assistData path[fill="url(#beam)"]');
            const highlight=el('tracking').cloneNode(false);
            track.after(highlight);
            for(let count=1;count<=4;count++){
                el('avBars').value=count;
                avFrame(performance.now(),100);
                const d=assert(el('tracking').getAttribute('d'),'missing distance bars');
                if(d.split('M').length!==count+1)throw Error('incorrect distance setting');
                highlight.setAttribute('d',d);
                cut(await raster(g),'gap'+count,892,262,186,134);
            }
            highlight.remove();
            // The lead vehicle lives at (0,0) in local coordinates. Give it
            // its own viewport so a hidden/off-screen demo pose cannot leak in.
            const sprite=original.cloneNode(false);
            sprite.appendChild(el('assistData').querySelector('defs').cloneNode(true));
            const car=document.createElementNS(original.namespaceURI,'g');
            car.innerHTML=el('targetAV').innerHTML;
            car.removeAttribute('visibility');
            car.style.display='inline';
            car.setAttribute('transform','translate(1125 825) scale(1.875)');
            sprite.appendChild(car);
            for(const tracked of [false,true]){
                car.querySelector('#bracketAV').style.display=tracked?'inline':'none';
                const pic=await raster(sprite);
                if(!pic.getImageData(944,424,32,61).data.some((v,j)=>j%4===3&&v))throw Error('blank lead car');
                cut(pic,tracked?'trackedAV':'targetAV',808,384,304,144);
            }
        }
        if(id==='temps'){
            // Centre the remaining three scales in the v34 BC aperture.
            const rows=g.querySelectorAll('#tempsData > g');
            if(rows.length!==4)throw Error('unexpected v34 temperature rows');
            rows[3].remove();
            [519,607,695].forEach((y,j)=>rows[j].setAttribute('transform','translate(990 '+y+')'));
        }
        const ctx=await raster(g);
        const native=await raster(g,null,true);
        if(['assisted','map'].includes(id)){cut(ctx,id,315,78,1330,524);cut(native,'n_'+id,...N.face);}
        else{cut(ctx,id,681,96,624,444);cut(native,'n_'+id,...N.widget);}
    }
    // Isolate the four original fill paths. Do not crop/resize a preview screenshot.
    for(const [key,x,y,w,h] of [['left',126,65,318,522],['right',1488,65,294,522],['fuel',348,375,144,185],['oil',1470,377,150,185]]){
        const n=assert(el(key+'Cut'),key);
        const frame=base.cloneNode(true);
        const clip=n.parentNode.id;
        const layer=original.querySelector('g[clip-path="url(#'+clip+')"]').cloneNode(true);
        frame.querySelector('#'+key+'Cut').setAttribute('y',225);
        frame.querySelector('#'+key+'Cut').setAttribute('height',900);
        const top=layer;
        for(const node of Array.from(frame.children))if(!['style','defs'].includes(node.localName))node.remove();
        // Gradients and clip paths may also live in the main drawing group.
        const defs=document.createElementNS(frame.namespaceURI,'defs');
        for(const n of original.querySelectorAll('linearGradient,radialGradient,clipPath')){
            if(frame.querySelector('#'+n.id))continue;
            const d=n.cloneNode(true);
            if(d.id===clip){d.firstElementChild.setAttribute('y',225);d.firstElementChild.setAttribute('height',900);}
            defs.appendChild(d);
        }
        frame.appendChild(defs);frame.appendChild(top);
        cut(await raster(frame),key,x,y,w,h);
    }
    // Render the actual v34 path commands for each legal digit and gear.
    const numeric=original.cloneNode(false);
    numeric.setAttribute('viewBox','0 0 1920 720');
    function add(id,markup,x,y,w,h,left,top){
        const layer=document.createElementNS(original.namespaceURI,'g');
        layer.setAttribute('transform','translate('+x+' '+y+') scale(.85333333333) translate('+(-left)+' '+(-top)+')');
        layer.innerHTML=markup;
        numeric.appendChild(layer);
        return [id,x,y,w,h];
    }
    const sprites=[];
    for(let n=0;n<=9;n++){
        renderSpeed(n);
        sprites.push(add('big'+n,el('velocityText').innerHTML,n*100,0,60,60,674,533));
        changeGear('D',n||1);
        const node=el('gearText').firstElementChild.cloneNode(true);
        if(!n)node.setAttribute('d',glyph['0']);
        sprites.push(add('small'+n,node.outerHTML,n*100,78,n===1?43:69,55,n===1?1579:1549,538));
    }
    for(const [j,k] of Array.from('PDRNS').entries()){
        changeGear(k,2);
        sprites.push(add('big'+k,el('gearText').lastElementChild.outerHTML,j*100,162,76,60,1647,535));
    }
    for(const [n,k] of Array.from('0123456789.:+-').entries()){
        const d=glyph[k] || (k==='-'?'M0 44H74V58H0Z':'');
        sprites.push(add('face'+k,'<path fill="#fffdf7" fill-rule="evenodd" d="'+d+'"/>',n*96,255,86,86,0,0));
    }
    changeGear('M',1);
    sprites.push(add('manualOne',el('gearText').innerHTML,721,173,46,60,1665,535));
    // Temporary, independent copies of the original SVG nodes for signals
    // which can appear/disappear without changing the rest of the surface.
    const bottom=original.cloneNode(false);
    bottom.appendChild(original.querySelector('defs').cloneNode(true));
    for(const item of original.querySelectorAll('[data-mode]')){
        const g=item.cloneNode(true);
        g.style.display='inline';
        bottom.appendChild(g);
        const ctx=await raster(bottom);
        cut(ctx,'mode'+g.dataset.mode,755,594,448,60);
        g.remove();
    }
    const sign=el('sign').cloneNode(true);
    sign.querySelector('text').remove();
    sign.style.display='inline';
    sign.setAttribute('visibility','visible');
    bottom.appendChild(sign);
    cut(await raster(bottom),'limit',584,580,114,114);
    sign.remove();
    for (const [id,x,y,w,h] of [['epbLamp',36,518,83,59],['holdLamp',25,574,103,30],
            ['msaLamp',1404,583,80,80],['turnLeft',696,25,80,75],['turnRight',1195,25,80,75]]){
        const asset=original.querySelector('#'+id).cloneNode(true);
        asset.removeAttribute('visibility');asset.style.display='inline';
        if(id==='msaLamp'){
            asset.setAttribute('transform','translate(1691 957)');
            asset.setAttribute('color','#62ff86');
            asset.querySelector('#msaSlash').style.display='none';
        }
        bottom.appendChild(asset);
        cut(await raster(bottom),id,x,y,w,h);
        if(id==='msaLamp'){
            asset.setAttribute('color','#acb3bf');asset.querySelector('#msaSlash').style.display='inline';
            cut(await raster(bottom),'msaBlocked',x,y,w,h);
        }
        asset.remove();
    }
    const ty=original.querySelector('#tyreData text');
    // Supplying new tyre values never changes the separators or vehicle.
    for(const [j,unit] of ['bar','psi','kPa','°C','°F'].entries()){
        const label=ty.cloneNode(true);label.setAttribute('x',0);label.setAttribute('y',0);
        label.textContent=unit;label.setAttribute('text-anchor','start');
        sprites.push(add('unit'+unit,label.outerHTML,24+j*80,352,64,35,0,-28));
    }
    for(let j=0;j<=9;j++){
        const d='<path d="'+glyph[j]+'" fill-rule="evenodd" fill="#fffdf7"/>';
        sprites.push(add('tp'+j,'<g transform="scale(.26 .25)">'+d+'</g>',552+j*36,368,24,22,0,0));
    }
    for(const digit of original.querySelectorAll('[data-rpm]')){
        const n=Number(digit.dataset.rpm);
        const at=digit.querySelector('g').transform.baseVal.getItem(0).matrix;
        const move='translate(2 2) scale(1.333333333) translate('+(-at.e)+' '+(-at.f)+')';
        sprites.push(add('lit'+n,'<g color="#fffdf7" transform="'+move+'">'+digit.innerHTML+'</g>',500+50*n,427,36,29,0,0));
    }
    const ctx=await raster(numeric);
    for(const row of sprites)cut(ctx,...row);
    // Preserve glyph outlines and both exact layout anchors from the preview.
    return {pictures:out,pages:header};
}
const html=source+'<script>('+exportLayers.toString()+')('+JSON.stringify({face:NATIVE.face,widget:NATIVE.widget,
    car:'data:image/png;base64,'+fs.readFileSync(path.join(__dirname,'art/tyre_car.png')).toString('base64')})+').then(out=>document.body.innerHTML="<pre>"+JSON.stringify(out)+"</pre>").catch(e=>document.body.innerHTML="<pre>"+e.stack+"</pre>")</script>';
const sheet=path.join(tmp,'v34.html');
fs.writeFileSync(sheet,html);
const url=require('url').pathToFileURL(sheet).href;
const dom=exec(chrome,[...process.argv.slice(4),'--disable-gpu','--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking','--user-data-dir='+tmp+'/profile','--virtual-time-budget=40000','--dump-dom',url],{maxBuffer:94000000,stdio:['ignore','pipe','pipe']}).toString()
const r=dom.split('<pre>')[1]?.split('</pre>')[0]
if(!r||r[0]!=='{')throw Error((r||dom.slice(-152)).slice(0,225))
const result=JSON.parse(r);
for(const [k,p] of Object.entries(result.pictures)){
    const raw=Buffer.from(p.rgba,'base64')
    if(raw.length!==p.w*p.h*4)throw Error(k);
    atlas[k]={w:p.w,h:p.h,rgba:z.deflateSync(raw,{level:9}).toString('base64')};
}
for(const k of Object.keys(atlas)){
    if(!result.pictures[k] && /^(panel$|mapPanel|assistPanel|tp.|lit[0-8]$)/.test(k))delete atlas[k];
}
if(!result.pictures.tyres||!result.pictures.assisted||result.pages.length!==10)throw Error('incomplete original');
delete atlas.labelIAT;
const header="'use strict';\n// Offline v34 export. Source HTML SHA-256: "+hash+"\n// See tools/import_id8.js.\nmodule.exports=";
fs.writeFileSync(output,header+JSON.stringify(atlas)+';\n');
console.log(result.pages,fs.statSync(output).size)
