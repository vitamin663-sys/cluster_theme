'use strict';
// Only the current in-car media snapshot is accepted. Keep a single bounded
// result per scene and never touch the filesystem for an album or a URL.
const { Canvas } = require('./kit/canvas');
const { inflateSync } = require('zlib');
function png(buf){
    const w=buf.readUInt32BE(16),h=buf.readUInt32BE(20),channels=[1,0,3,0,2,0,4][buf[25]];
    if(!w||!h||w>1024||h>1024||buf[24]!==8||!channels||buf[28])return null;
    const parts=[];
    let palette,alpha;
    for(let offset=8;offset+12<=buf.length;){
        const len=buf.readUInt32BE(offset),type=buf.toString('ascii',offset+4,offset+8);
        if(offset+len+12>buf.length)return null;
        const value=buf.slice(offset+8,offset+8+len);
        if(type==='IDAT')parts.push(value);
        if(type==='PLTE')palette=value;
        if(type==='tRNS')alpha=value;
        offset+=len+12;
        if(type==='IEND')break;
    }
    const row=w*channels,limit=h*(row+1);
    const bytes=inflateSync(Buffer.concat(parts),{maxOutputLength:limit});
    if(bytes.length!==limit)return null;
    const data=Buffer.alloc(w*h*4);
    let p=0,out=0;
    for(let j=0;j<h;j++){
        const filter=bytes[p++];
        if(filter>4)return null;
        for(let k=0;k<row;k++,p++){
            const l=k<channels?0:bytes[p-channels],u=j?bytes[p-row-1]:0,a=j&&k>=channels?bytes[p-row-1-channels]:0;
            if(filter===1)bytes[p]+=l;
            if(filter===2)bytes[p]+=u;
            if(filter===3)bytes[p]+=(l+u)>>1;
            if(filter===4){
                const d=l+u-a,dl=Math.abs(d-l),du=Math.abs(d-u),da=Math.abs(d-a);
                bytes[p]+=dl<=du&&dl<=da?l:du<=da?u:a;
            }
        }
        for(let k=p-row;k<p;k+=channels){
            if(palette){
                const index=bytes[k];
                if(index*3+3>palette.length)return null;
                palette.copy(data,out,index*3,index*3+3);
                data[out+3]=alpha&&index<alpha.length?alpha[index]:255;
            }else{
                data[out]=bytes[k];
                data[out+1]=channels<3?bytes[k]:bytes[k+1];
                data[out+2]=channels<3?bytes[k]:bytes[k+2];
                data[out+3]=channels===4||channels===2?bytes[k+channels-1]:255;
            }
            out+=4;
        }
    }
    return {data,width:w,height:h};
}
function album(url){
    if(!url||typeof url!=='string'||url.length>2800000)return null;
    const tag=/^data:image\/(jpeg|png);base64,/.exec(url);
    if(!tag)return null;
    try{
        const buf=Buffer.from(url.slice(tag[0].length),'base64');
        const src=tag[1]==='png'?png(buf):require('./jpeg_decoder')(buf,{
            maxResolutionInMP:1,maxMemoryUsageInMB:16,useTArray:true,tolerantDecoding:false
        });
        if(!src||!src.width||!src.height)return null;
        const size=194,out=new Canvas(size,size),edge=Math.min(src.width,src.height);
        const at=(n,dim)=>Math.floor((dim-edge)/2+(n+.5)*edge/size);
        out.clear('#031322');
        for(let y=0;y<size;y++)for(let x=0;x<size;x++){
            const start=4*(at(y,src.height)*src.width+at(x,src.width)),to=4*(y*size+x);
            const a=src.data[start+3]/255;
            for(let k=0;k<3;k++)out.d[to+k]=src.data[start+k]*a+out.d[to+k]*(1-a);
        }
        return out;
    }catch(e){return null;}
}
module.exports={album};
