'use strict';
const {text,clamp} = require('./idv7');
const finite = Number.isFinite;
const fmt = (n, decimals) => finite(n) ? n.toFixed(decimals || 0) : '--';
const speed = (i,get) => finite(i.speed) ? Math.round(i.speed * (1 + (get('speedCal') || 0)/100)) : null;
const pages = ['trip','cons','tyres','temps','media','map'];
const names = { trip:'Trip', cons:'Consumption', tyres:'Tyres', temps:'Temperatures', media:'Now playing', map:'Map' };
const white = '#f4f6fa', ice = '#89d3f9';
// The source PNG includes imperial captions. Paint the metric dial labels
// from the same square digit set as the main readout.
function digits(cv, s, str, x, y, w, h, tint) {
    for (let n=0;n<str.length;n++) {
        const img = s.pictures['figure-'+str[n]];
        const tile = new (require('./kit/canvas').Canvas)(w,h);
        for(let j=0;j<h;j++) for(let i=0;i<w;i++){
            const dst=(j*w+i)*4, src=(Math.floor(j*img.h/h)*img.w+Math.floor(i*img.w/w))*4;
            tile.d[dst]=tint[0];tile.d[dst+1]=tint[1];tile.d[dst+2]=tint[2];tile.d[dst+3]=img.d[src+3];
        }
        cv.blit(tile,x+n*w,y);
    }
}
function prepare(s) {
    const cv=s.art;
    // Cover fixed trip labels with a clean section of the blue/red stripe artwork.
    // Interpolate along the slope of the stripe to retain its gradient.
    for (let y=228;y<498;y++) for(let x=757;x<1140;x++){
        const j=(y*1920+x)*4;
        const at = row => (row*1920+x+Math.round((y-row)*0.577))*4;
        const from = at(217), to = at(502);
        const mix = clamp((y-369)/125,0,1);
        const a = clamp(Math.min(x-757,1140-x,y-228,498-y)/11,0,1);
        for(let c=0;c<3;c++)cv.d[j+c]=Math.round((1-a)*cv.d[j+c]+a*((1-mix)*cv.d[from+c]+mix*cv.d[to+c]));
    }
    const ticks=[[230,35],[172,92],[117,148],[59,206],[86,262],[112,319],[137,376],[162,433],[188,490]];
    ticks.forEach(([right,yy],j)=>{
        const str=String((8-j)*30), end=50+right, y=71+yy;
        const left=50+right-([3,3,3,3,2,2,2,2,1][j]*20);
        for(let yy0=y-3;yy0<y+25;yy0++)for(let xx=left-9;xx<=end+4;xx++){
            const k=(yy0*cv.w+xx)*4;
            if(cv.d[k]>5 && cv.d[k+1]>cv.d[k]) cv.d[k]=cv.d[k+1]=cv.d[k+2]=0;
        }
        const width = str.length===3 ? 16 : 18;
        digits(cv,s,str,end-str.length*width-3,y,width,22,[137,211,249]);
    });
    cv.fillRect(332,70,60,17,'#000000');
    text(cv,'km/h',360,86,22,'#239eff');
    cv.fillRect(476,359,55,21,'#0252de');
    text(cv,'km/h',503,376,21,white);
    cv.fillRect(232,616,34,23,'#000000');
    text(cv,'km',250,637,24);
    cv.fillRect(1609,616,45,30,'#000000');
    text(cv,'\u00b0C',1632,637,26);
    cv.fillRect(1024,615,41,26,'#0754ea');
    text(cv,'km',1045,636,22);
}
function values(i,get){
    const v=speed(i,get);
    return { 'vehicle.speed': finite(v)?v*160/240:null, 'engine.rpm':i.rpm,
        'fuel.level':finite(i.fuel)?100*i.fuel/(get('tankLitres')||83):null,
        'engine.oil.temp':finite(i.oil)?i.oil*1.8+32:null };
}
function draw(s,i){
    const get=s.get, v=speed(i,get), str=fmt(v), page=get('info')===false ? 'off' : s.page;
    const date=i.clock || new Date();
    const time=('0'+date.getHours()).slice(-2)+':'+('0'+date.getMinutes()).slice(-2);
    const rpm=finite(i.rpm)?(i.rpm/1000).toFixed(1):'--';
    const economy=fmt(i.cons,1)+' '+(i.consUnit||'L/100km');
    const turn=page!=='off' && i.route && i.route.active && i.route.turn;
    const direction=turn ? [turn.say, [turn.dist,turn.unit].filter(Boolean).join(' ')].filter(Boolean).join('   ') : '';
    const live=page==='map' && i.mapLive;
    const lines={
        map:live ? [] : [['',i.mapStatus||'Waiting for map'],['',turn && turn.road || 'Start a map source app']],
        trip:[['Distance',fmt(i.tripKm,1)+' km'],['Average',economy],['RPM',rpm+' x1000']],
        cons:[['Average',economy],['Range',fmt(i.range)+' km'],['Fuel',fmt(i.fuel,1)+' L']],
        temps:[['Engine oil',fmt(i.oil)+' \u00b0C'],['Coolant',fmt(i.coolant)+' \u00b0C'],['Outside',fmt(i.outside)+' \u00b0C']],
        media:[['',String(i.title||'--').slice(0,35)],['',String(i.artist||'').slice(0,35)],['',time]]
    };
    const tyres=['FL','FR','RL','RR'].map(k=>k+'   '+fmt((i.tyres||{})[k],i.pUnit==='bar'?1:0)+'   '+fmt((i.tyreTemps||{})[k])+'\u00b0');
    s.patch('speed',{x:294,y:278,w:252,h:71},str,cv=>{
        if(finite(v)) {
            for(let n=0;n<str.length;n++)cv.blit(s.pictures['figure-'+str[n]],(3-str.length+n)*86,0);
        } else text(cv,'--',126,54,60);
    });
    const header=direction || fmt(i.odoKm)+' km';
    s.patch('header',{x:772,y:231,w:325,h:51},JSON.stringify([header,!!direction]),cv=>{
        if(direction) { text(cv,direction,162,33,24,white,'center',310); return; }
        text(cv,'Total',9,33,24,white,'left');
        text(cv,header,316,33,25,white,'right');
        cv.fillRect(8,43,309,2,'#b2d4ff');
    });
    s.patch('mapTurn',{x:710,y:151,w:460,h:47},live ? direction : '',cv=>{
        if(live && direction) text(cv,direction,230,34,25,white,'center',450);
    });
    const data=page==='off' ? [] : lines[page]||tyres;
    s.patch('bc',{x:735,y:285,w:406,h:191},JSON.stringify([page,data,i.pUnit,s.profile.enabled]),cv=>{
        if(page==='off')return;
        text(cv,names[page].toUpperCase(),203,32,26);
        if(page==='tyres') {
            text(cv,(i.pUnit||'--')+'  /  \u00b0C',203,59,19);
            tyres.forEach((t,k)=>text(cv,t,101+k%2*204,99+Math.floor(k/2)*43,22,white,'center',187));
        } else data.forEach(([l,r],n)=>{
            const y=73+n*38;
            if(l)text(cv,l,45,y,21,white,'left');
            text(cv,r,l?361:203,y,24,white,l?'right':'center',l?184:358);
        });
        const order=s.profile.enabled;
        if(order.length>1)order.forEach((id,n)=>cv.circle(203+(n-(order.length-1)/2)*17,178,4,id===page?white:'#7799cc'));
    });
    const bottom={ range:fmt(i.range), clock:time, 'odometer-tab':fmt(i.odoKm), 'drive-mode':i.modeName||'--', 'outside-temp':fmt(i.outside) };
    Object.keys(bottom).forEach(id => s.field(id,bottom[id]));
    const max = get('rpmMax')||8000, limit=get('redline')||max-500;
    const cold=get('coldEngine')!==false && finite(i.oil) && i.oil<70;
    const end=Math.min(get('shiftPoint')||limit,cold?Math.round(max*0.55):max);
    const start=Math.min(get('shiftStart')||end-1400,end-300);
    const n=get('shiftLights')!==false && finite(i.rpm)?clamp(Math.ceil((i.rpm-start)*12/(end-start)),0,12):0;
    const blink=n===12 && get('shiftFlash')!==false && Math.floor(date.getTime()/180)%2===1;
    s.patch('shift',{x:785,y:78,w:350,h:45},[n,cold,blink].join('/'),cv=>{
        if(!blink)for(let k=0;k<n;k++)cv.roundRect(10+k*28,10,22,8,3,k<5?'#36d9ff':k<9?'#ffb220':'#ff2433');
        if(cold)text(cv,'COLD',175,40,18,ice);
    });
}
module.exports={ id:'g12-chicane', name:'Chicane', pages, names, mapRect:[705,190,510,225], prepare, draw, values,
    data:()=>require('./idv_chicane_data') };
