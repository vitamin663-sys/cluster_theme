'use strict';
// ID8 M Track's still art, drawn offline into apps/cluster_theme/id8_track_art.js: the closed face, the wide face
// (with and without its stripes), the right-hand tyre block and the two temperature icons.
//   node tools/id8_track_art.js G87-v34.html [chromium]
// It needs v34 (the digits' outlines and the oil icon are its own), the three pictures in tools/art/ and Segoe UI.
const {chromium}=require('playwright'),fs=require('fs'),path=require('path'),z=require('zlib');
const [file,chrome]=process.argv.slice(2);
if(!file)throw Error('node tools/id8_track_art.js G87-v34.html [chromium]');
const html=fs.readFileSync(file,'utf8');
const glyph=JSON.parse(/const glyph=(\{"0".*?\})\n/.exec(html)[1]);glyph['1b']='M0 3L100 0V100H43V22H0Z';
const art=f=>'data:image/png;base64,'+fs.readFileSync(path.join(__dirname,'art',f)).toString('base64');
const Z4=art('track_z4.png'),IC1=art('track_coolant.png'),IC2=art('track_gearbox.png');
const W='#fffdf7';
const S=2.089,X=x=>S*x-9,Y=y=>S*(y-58)+71;
const pt=a=>a.map(p=>X(p[0]).toFixed(1)+' '+Y(p[1]).toFixed(1));
const poly=(a,f,x='')=>`<path d="M${pt(a).join('L')}Z" fill="${f}" ${x}/>`;
const line=(a,c,w,x='')=>`<path d="M${pt(a).join('L')}" fill="none" stroke="${c}" stroke-width="${w}" ${x}/>`;
// rounded polygon: [x,y,r] in ref units
function rp(a){const n=a.length;let d='';for(let i=0;i<n;i++){const p=a[i],q=a[(i+n-1)%n],s=a[(i+1)%n],r=p[2]||0;
 const t=(u,v)=>{const L=Math.hypot(v[0]-u[0],v[1]-u[1]),k=Math.min(r,L/2)/L;return [u[0]+(v[0]-u[0])*k,u[1]+(v[1]-u[1])*k]};
 const A=t(p,q),B=t(p,s);d+=(i?'L':'M')+pt([A])+(r?'Q'+pt([p])+' '+pt([B]):'');}return d+'Z';}
function num(str,x,y,h,col,anchor='l',sc=.0,wd=1){ // panel px
 const w=c=>({'.':33,':':44,'+':78,'/':72,'1':74}[c]||110);const cs=String(str).split('');const u=h/100*1.22*wd;const tot=(cs.reduce((n,c)=>n+w(c),0)-8)*u;
 let at=anchor==='r'?x-tot:anchor==='c'?x-tot/2:x,o='';for(const c of cs){o+=`<path transform="translate(${at} ${y}) skewX(${sc}) scale(${u} ${h/100})" d="${glyph[c]}" fill="${col}" fill-rule="evenodd"/>`;at+=w(c)*u}return o}
const num2w=(v,h)=>{const w=String(v).split('').reduce((n,c)=>n+(c==='1'?74:110),-8);return w*h/100*1.22};
const txt=(t,x,y,s,c,a='start')=>`<text x="${x}" y="${y}" font-family="Segoe UI" font-size="${s}" fill="${c}" text-anchor="${a}">${t}</text>`;
const grad=(id,y0,y1,st)=>`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${Y(y0)}" y2="${Y(y1)}">${st.map(([o,c,a])=>`<stop offset="${o}" stop-color="${c}" stop-opacity="${a===undefined?1:a}"/>`).join('')}</linearGradient>`;
const yOf=(tab,v)=>{for(let i=1;i<tab.length;i++)if(v<=tab[i][0]){const a=tab[i-1],b=tab[i];return a[1]+(b[1]-a[1])*(v-a[0])/(b[0]-a[0])}return tab[tab.length-1][1]};
const KM=[[0,308],[30,278],[60,248],[90,218],[120,188],[150,159],[210,130],[270,102],[330,74]],RP=[[0,308],[1,278],[2,248],[3,218],[4,188],[5,159],[6,130],[7,102],[8,74]];
// right rail lines at ref y
const rl=y=>737-(y-60)*.594, ro=y=>803-(y-59)*.5865;
// left rail centre line
const ll=y=>y<157?331-(y-59)*.566:y<163?275.5:275.5+(y-161)*.586;
const NX=[668,686,704,721,737,757,773,792,806];
let OILSVG='';
const oilIcon=()=>`<g transform="translate(${X(711)} ${Y(275)}) scale(.9)"><g stroke="${W}" fill="none" stroke-linecap="round" stroke-linejoin="round" transform="scale(1.32)">${OILSVG}</g></g>`;
const pump=x=>`<g transform="translate(${x} ${Y(280)}) scale(.9)"><g fill="none" stroke="${W}" stroke-width="2.4" stroke-linejoin="round"><path d="M-13 13V-13H2V13Z"/><path d="M-13 0H2V13H-13Z" fill="${W}"/><path d="M2 2H6V8Q6 12 9 12T12 8V-4L6 -11"/><path d="M17 -5L24 0L17 5Z" fill="${W}" stroke="none"/></g></g>`;
function face(page){const wide=page!=='default';let s='';
 s+=`<defs>${grad('pb',79,295,[[0,'#032e6d'],[.333,'#04204b'],[.667,'#042050'],[1,'#07337c']])}
 ${grad('hot',59,317,[[0,'#ff3e27'],[.55,'#ff563e'],[1,'#ff3323']])}${grad('rf',59,310,[[0,'#441115'],[.45,'#360b11'],[1,'#29080d']])}
 ${grad('core',159,317,[[0,'#ff997c'],[.45,'#ff795f'],[1,'#ff432d']])}${grad('rise',59,317,[[0,'#ff5633'],[.47,'#ff321c'],[1,'#fc3e28']])}
 ${grad('blue',59,317,[[0,'#00c5ff'],[.4,'#00b9f6'],[.88,'#00d5ff'],[1,'#75f9ff']])}${grad('bf',74,308,[[0,'#1945d0'],[.32,'#065df4'],[.58,'#0085ff'],[.82,'#00a9ff'],[1,'#00c0ff']])}
 ${grad('cyan',79,295,[[0,'#118ed9',.65],[.333,'#0575bf',.65],[.667,'#023366',.65],[1,'#062958',.3]])}${grad('crim',79,295,[[0,'#6b2454',.65],[.333,'#942246',.65],[.667,'#451636',.65],[1,'#092859',.3]])}
 <linearGradient id="cg" x2="0" y2="1"><stop offset="0" stop-color="#009bff"/><stop offset=".44" stop-color="#0052c9" stop-opacity=".75"/><stop offset="1" stop-color="#071632" stop-opacity="0"/></linearGradient>
 <linearGradient id="wg" x2="0" y2="1"><stop offset="0" stop-color="#ff4332"/><stop offset=".48" stop-color="#960513" stop-opacity=".69"/><stop offset="1" stop-color="#240413" stop-opacity="0"/></linearGradient>
 <linearGradient id="fl"><stop stop-color="#fff"/><stop offset=".55" stop-color="#fff" stop-opacity=".35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><linearGradient id="fr" x1="1" x2="0"><stop stop-color="#fff"/><stop offset=".55" stop-color="#fff" stop-opacity=".35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
 <mask id="ml" maskUnits="userSpaceOnUse" x="700" y="600" width="600" height="80"><rect x="745" y="600" width="330" height="80" fill="url(#fl)"/></mask><mask id="mr" maskUnits="userSpaceOnUse" x="960" y="600" width="600" height="80"><rect x="990" y="600" width="370" height="80" fill="url(#fr)"/></mask>
 <filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="11"/></filter></defs>`;
 s+=`<rect width="1920" height="720" fill="#070709"/>`;
 const B='fill="url(#pb)"';
 // plates
 const top=wide?[[417,77],[561,77,3],[590,134],[387,134]]:[[417,77],[561,77,3],[590,134],[387,134]];
 const low=wide?[[346,203],[547,203],[497,295],[296,295]]:[[352,203],[547,203],[497,295],[392,295,14],[345,216]];
 const right=[[595,138],[616,174,3],[552,285,12],[546,295,10],[503,295]];
 let pl=`<path d="${rp(top)}" ${B}/><path d="${rp(low)}" ${B}/><path d="${rp(right)}" ${B}/>`;
 if(wide){const big=[[121,77,2],[411,77],[291,295],[105,295,10],[48,189,4]];
  pl+=`<path d="${rp(big)}" ${B}/><clipPath id="bp"><path d="${rp(big)}"/></clipPath>`;
  s+=pl;
  const plain=['media','trip','map','assisted'].includes(page);
  s+=`<g clip-path="url(#bp)">`+line([[330,79],[210,295]],'#155294',1.7,'opacity=".55"')+line([[258,161],[366,161]],'#155294',1.7,'opacity=".75"')+line([[262,161],[336,295]],'#155294',1.7,'opacity=".8"')+
   (plain?'':poly([[247,79],[287,79],[167,295],[127,295]],'url(#cyan)')+poly([[330,79],[370,79],[250,295],[210,295]],'url(#crim)'))+`</g>`;
  s+=line([[376,203],[330,283]],'#155294',1.7);
 }else{
  pl+=`<path d="${rp([[392,77,2],[403,77],[341,194],[334,206,2],[327,193,3]])}" ${B}/>`;
  s+=pl+line([[430,203],[376,295]],'#155294',1.7)+line([[540,79],[571,134]],'#155294',1.7)+line([[400,233],[437,295]],'#155294',1.7);
 }
 s+=line([[wide?560:556,203],[500,295]],'#155294',1.7,'opacity="0"');
 // km/h rail (outline, ticks and numbers; the shader lights it)
 if(!wide){
  s+=`<path d="M${pt([[362,59]])}L${pt([[331,59]])}L${pt([[278.5,152]])}Q${pt([[274.5,159]])} ${pt([[278.5,166]])}L${pt([[361,307]])}Q${pt([[366,316]])} ${pt([[378,316]])}L${pt([[443,316]])}" fill="none" stroke="url(#blue)" stroke-width="6"/>`;
  KM.forEach(([k,y])=>{const x=ll(y);s+=num(k,X(x-(k===150?8:k?15:14)),Y(y)-12,24,'#d2edff','r');if(k)s+=`<rect x="${X(x)+5}" y="${Y(y)-1.5}" width="13" height="3" fill="#007bcb"/>`;});
  s+=txt('km/h',X(351),Y(49)+3,27,'#a6cbe4','middle');
 }else{
  s+=line([[331,72],[338.5,59],[363,59]],'#00c5ff',5)+`<path d="M${pt([[362,305]])}Q${pt([[369,316]])} ${pt([[380,316]])}L${pt([[443,316]])}" fill="none" stroke="#00cbff" stroke-width="6"/>`;
 }
 s+=poly([[rl(61)+3,61],[rl(61)+38,61],[rl(309)+38,309],[rl(309)+3,309]],'url(#rf)');
 RP.forEach(([k,y])=>{s+=poly([[ro(y)-22,y-1],[ro(y)-9,y-1],[ro(y)-10,y+1],[ro(y)-23,y+1]],'#9d0c12');});
 const sm=(a,b,c,w=3)=>line([[ro(a)-13.5,a],[ro(b)-13.5,b]],c,w);s+=sm(77,97,'#ff4a34',5)+sm(99,104,'#ffcf4a',6)+sm(106,111,'#ffcf4a',6);
 s+=`<path d="M${pt([[658,59]])}L${pt([[803,59]])}L${pt([[ro(303),303]])}Q${pt([[652,317.5]])} ${pt([[640,317.5]])}L${pt([[481,317.5]])}L${pt([[481,314.5]])}L${pt([[640,314.5]])}Q${pt([[648,314]])} ${pt([[ro(303)-9,303]])}L${pt([[ro(61)-9,61]])}L${pt([[658,61]])}Z" fill="url(#hot)" fill-rule="evenodd"/>`;
 s+=`<path d="M${pt([[728,60]])}Q${pt([[740,60]])} ${pt([[735,68]])}L${pt([[rl(300),300]])}Q${pt([[586,315.5]])} ${pt([[566,316]])}" fill="none" stroke="#ff4534" stroke-width="4"/>`;
 RP.forEach(([k,y])=>{s+=num(k,X(NX[k]),Y(y)-12,24,'#ffd1cf','l',-3)});
 s+=txt('1/min x 1000',X(727),Y(49)+3,27,'#c48c8c','middle');
 // level gauges (lean right: dir -1, left: dir 1)
 function level(x0,x1,y0,y1,f,kind){let o='';const n=4,dx=(x1-x0)/n,dy=(y1-y0)/n,w=9.5,g=.045;const at=t=>[x0+(x1-x0)*t,y0+(y1-y0)*t];
  const seg=(a,b,c)=>{const p=at(a),q=at(b);return poly([[p[0],p[1]],[p[0]+w,p[1]],[q[0]+w,q[1]],[q[0],q[1]]],c)};
  for(let i=0;i<n;i++)o+=seg(i/n,(i+1)/n-.018,kind==='oil'?'#30303b':'#292b35');
  for(let i=0;i<n;i++){const a=Math.max(i/n,1-f),b=(i+1)/n-.018;if(a<b)o+=seg(a,b,W)}
  const ed=kind==='fuelL'?-3.2:w+3.2,L=(a,b,c)=>{const p=at(a),q=at(b);return line([[p[0]+ed,p[1]],[q[0]+ed,q[1]]],c,3)};
  o+=kind==='oil'?L(0,.13,'#ff0915')+L(.15,.86,W)+L(.88,1,'#73ddff'):L(0,1,W);return o}
 s+=level(785,735,216,304,0,'oil');
 const NL=(t,x,y,a)=>num(t,X(x),Y(y)-11.5,22,W,a);
 s+=NL('150',777,220,'r')+txt('°C',X(757),Y(244),25,W,'middle')+NL('100',753,261,'r')+NL('50',730,300,'r')+oilIcon();
 if(wide){s+=level(862,812,216,304,0,'fuelR')+NL('1',855,220,'r')+NL('1/2',830,261,'r')+NL('0',806,300,'r')+pump(X(800));}
 else s+=level(198,248,214,302,0,'fuelL')+NL('1',215,219,'l')+NL('1/2',238,260,'l')+NL('0',262,299,'l')+pump(X(256));
 s+=txt('km/h',X(515),Y(243.5),27,W);
 s+=txt('km/h',X(515),Y(243.5),27,W);
 return s;}

const I=(f,x,y,w,h,op=1)=>`<image opacity="${op}" href="${f}" x="${x-w/2}" y="${y-h/2}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet"/>`;
const CX=1785,CY=246;
const WHEELS=[[-46,-36],[72,-22],[-70,22],[54,36]];
function tyreBlock(){const tx=CX-6,ty=CY-76;
 let s=I(Z4,CX,CY,92,94,.55);
 s+=`<g fill="none" stroke="${W}"><circle cx="${tx}" cy="${ty}" r="11.2" stroke-width="5"/><circle cx="${tx}" cy="${ty}" r="2.2" stroke-width="2"/>${[0,1,2,3,4].map(i=>{const q=(i*72-90)*Math.PI/180;return `<path d="M${tx+3*Math.cos(q)} ${ty+3*Math.sin(q)}L${tx+8.8*Math.cos(q)} ${ty+8.8*Math.sin(q)}" stroke-width="2"/>`}).join('')}</g>`
   +txt('bar',tx+22,ty-2,17,W)+txt('°C',tx+22,ty+19,17,W)+`<path d="M${tx+22} ${ty+2.5}h25" stroke="${W}" stroke-width="1.5" opacity=".75"/>`;
 WHEELS.forEach(([dx,dy])=>{s+=`<path d="M${CX+dx-23} ${CY+dy+.5}h42" stroke="${W}" stroke-width="1.5" opacity=".75"/>`;});
 return s;}
const coolIcon=`<path d="M0 0" fill="none"/>`;
function temps(wide){let s='<g transform="translate(1630 372) scale(.8) translate(-1660 -372)">';
 [IC1,IC2].forEach((f,n)=>{const y=wide?364:322+n*42,x=wide?1616+n*144:1640-n*42*.58;
  s+=I(f,x,y,38,29)+txt('°C',x+84,y+8,20,W)});return s+'</g>';}

const svg=(body,bg)=>`<body style="margin:0;background:${bg||'transparent'}"><svg xmlns="http://www.w3.org/2000/svg" width="1920" height="720" viewBox="0 0 1920 720" style="display:block">${body}</svg></body>`;
(async()=>{
 const b=await chromium.launch(chrome?{executablePath:chrome}:{});
 const p=await b.newPage({viewport:{width:1920,height:720}});
 await p.goto(require('url').pathToFileURL(path.resolve(file)).href+'#stock');await p.waitForTimeout(900);
 OILSVG=await p.evaluate(()=>document.getElementById('oilTemperatureIcon').innerHTML);
 const decoder=await b.newPage();
 const out={};
 // crop: [x,y,w,h]; a transparent picture is cut to it.
 async function shot(name,body,bg,crop){
  await p.setContent(svg(body,bg));await p.waitForTimeout(150);
  const [x,y,w,h]=crop||[0,0,1920,720];
  const png=await p.screenshot({omitBackground:!bg,clip:{x,y,width:w,height:h}});
  const raw=await decoder.evaluate(async url=>{const i=new Image();i.src=url;await i.decode();
   const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const g=c.getContext('2d');g.drawImage(i,0,0);
   const d=g.getImageData(0,0,c.width,c.height).data;let s='';for(let a=0;a<d.length;a+=16384)s+=String.fromCharCode.apply(null,d.subarray(a,a+16384));return btoa(s);},
   'data:image/png;base64,'+png.toString('base64'));
  const data=Buffer.from(raw,'base64');
  if(data.length!==w*h*4)throw Error(name);
  out[name]={x,y,w,h,rgba:z.deflateSync(data,{level:9}).toString('base64')};
 }
 await shot('closed',face('default'),'#070709');
 await shot('wide',face('tyres'),'#070709');
 await shot('plain',face('media'),'#070709');
 await shot('tyreBlock',tyreBlock(),null,[1690,156,190,140]);
 await shot('tempsClosed',temps(false),null,[1540,310,220,120]);
 await shot('tempsWide',temps(true),null,[1540,330,320,70]);
 await b.close();
 const names=Object.keys(glyph);
 const header="'use strict';\n// ID8 M Track's still art and digit outlines. See tools/id8_track_art.js.\nmodule.exports=";
 const target=path.resolve(__dirname,'../apps/cluster_theme/id8_track_art.js');
 fs.writeFileSync(target,header+JSON.stringify({pictures:out,glyph:Object.fromEntries(names.map(n=>[n,glyph[n]]))})+';\n');
 console.log(fs.statSync(target).size);
})();
