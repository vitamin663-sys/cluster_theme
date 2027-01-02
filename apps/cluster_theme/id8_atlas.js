'use strict';
// V34 sprites share the panel asset, so there is no second allocation at
// theme handoff. All offsets are texels. The panel occupies the first rows.
// The outside columns of v34 are empty above the bottom status line.
// Wrap the two narrow status ends into a strip below the cropped main face.
const WIDTH=1308, ROWS=656, OFFSET=69, SIDE=132, LOWER=506;
const SIDE_ROWS=Math.ceil(SIDE*(ROWS-LOWER)/WIDTH);
class Atlas {
    constructor(pictures) {
        this.pictures=pictures;
        this.tiles=[];
        this.length=WIDTH*(ROWS+SIDE_ROWS);
    }
    add(w,h) {
        const tile={w,h,at:this.length,d:Buffer.alloc(w*h*4)};
        this.tiles.push(tile);
        this.length+=w*h;
        return tile;
    }
    strip(keys) {
        const p=this.pictures[keys[0]], tile=this.add(p.w,p.h*keys.length);
        keys.forEach((key,j)=>{
            const src=this.pictures[key];
            if(src.w!==p.w||src.h!==p.h) throw Error('Unexpected ID8 dimensions: '+key);
            tile.d.set(src.d,j*p.w*p.h*4);
        });
        return tile;
    }
    // Each v34 numeral family has a single RGBA colour per alpha value.
    // Keep the exact edge colours in a lookup table, four masks per texel.
    glyphs(keys) {
        const palette=this.add(256,1);
        const size=keys.reduce((n,k)=>n+this.pictures[k].d.length/4,0);
        const tile=this.add(Math.ceil(size/4),1);
        let at=0;
        const offsets=keys.map(k=>{
            const src=this.pictures[k], start=at;
            for(let i=0;i<src.d.length;i+=4) {
                const alpha=src.d[i+3];
                tile.d[at++]=alpha;
                if(alpha)palette.d.set(src.d.subarray(i,i+4),alpha*4);
            }
            return start;
        });
        return {mask:tile.at,table:palette.at,offsets};
    }
    // Only a narrow strip is painted on each row of the curved gauges.
    // The first texel holds the original x and the run length for this row.
    rail(key) {
        const p=this.pictures[key], rows=[];
        let width=0;
        for(let y=0;y<p.h;y++) {
            const line=y*p.w*4;
            let lo=0,hi=p.w;
            while(lo<hi&&!p.d[line+lo*4+3])lo++;
            while(hi>lo&&!p.d[line+(hi-1)*4+3])hi--;
            rows.push([lo,hi]);
            width=Math.max(width,hi-lo);
        }
        const tile=this.add(width+1,p.h);
        rows.forEach(([lo,hi],y)=>{
            const at=y*tile.w*4;
            tile.d.writeUInt16LE(lo,at);
            tile.d[at+2]=hi-lo;
            tile.d.set(p.d.subarray((y*p.w+lo)*4,(y*p.w+hi)*4),at+4);
        });
        return tile;
    }
    upload(panel) {
        const data=Buffer.alloc(this.height*WIDTH*4);
        panel.copy(data);
        for(const tile of this.tiles)tile.d.copy(data,tile.at*4);
        this.tiles=[];
        return data;
    }
    get height(){return Math.ceil(this.length/WIDTH);}
}
const sequence=(prefix,n)=>Array.from({length:n},(_,i)=>prefix+i);
function makeAtlas(p) {
    const a=new Atlas(p);
    a.speed=a.glyphs(sequence('big',10).concat(['bigP','bigN','bigR','bigD','bigS','manualOne']));
    a.prefix=a.glyphs(sequence('small',10));
    a.face=a.glyphs(sequence('face',10).concat(['face.','face-','face+','face:']));
    a.tick=a.glyphs(sequence('lit',9));
    a.left=a.rail('left');
    a.right=a.rail('right');
    a.shift=a.strip(['shiftOff','shiftRed','shiftGold']);
    a.fuel=a.glyphs(['fuel']);
    a.oil=a.glyphs(['oil']);
    a.bar=a.strip(['sportFill']);
    a.units=['Nm','PS','psi'].map(k=>a.strip(['label'+k]));

    return a;
}
function roadAtlas(p){
    const a=new Atlas(p);
    a.length=0;
    a.gap=a.strip(['gap1','gap2','gap3','gap4']);
    a.car=a.strip(['targetAV','trackedAV']);
    return a;
}
// The two AV car images and the four road patches are not allocated
// while the navigation host or another widget owns the cutout.
function roadBytes(pictures) {
    const a=roadAtlas(pictures);
    const buf=Buffer.alloc(a.length*4);
    for(const tile of a.tiles)tile.d.copy(buf,tile.at*4);
    return buf;
}
module.exports={makeAtlas,WIDTH,ROWS,OFFSET,SIDE,LOWER,SIDE_ROWS,roadBytes};
