(function(){
const D=document,L=location,ID='krt-ov',o=D.getElementById(ID);
if(o)return o.remove();
const API='https://kirito-media-api.kirito-studio.workers.dev',APP='https://prthachnu999.github.io/My-Personal-Space/',
AD=/doubleclick|googlead|adnxs|exoclick|tsyndicate|juicyads|trafficjunky|darkadv|preroll|vast|vpaid|outstream|realsrv|magsrv|stripchat|bongacams|chaturbate|loma|funhub|bet\w*|ufa\w*|slot|sagame|728x|160x600|favicon|apple-touch|blank\.|\/ads?\//i,
SOC=/"(?:(?:browser_native_[hs]d|playable|progressive|video)_url\w*|[hs]d_src)":"(https:[^"]+)"|"video_versions":\[\{[^}]*"url":"(https:[^"]+)"/i,
F='display:flex;',C='align-items:center;',J='justify-content:center;',W='flex-wrap:wrap;',R='border-radius:8px;',B='background:',P='position:',PA=P+'absolute;',Z='#333',K='#222',CY='#0bd',BG='#111',B1=B+BG+';',RD='#d22',TL='#098',DK='color:#011;',CL='color:#2de',C6='color:#6ef',C7='color:#f66',PD='padding:',F0='100%',BR='border:1px solid ',CPTR='cursor:pointer;',FX=P+'fixed;inset:0;z-index:9999999;',BD=PA+B+'#000c;font-size:11px;'+PD+'1px 5px;'+R,FC=F+'flex-direction:column;',OH='overflow:hidden;',FL='flex:1;',MM='max-width:'+F0+';max-height:'+F0+';object-fit:contain;',IC='\u2b07\u29c9\u21bb\u2715\u25b6\u2713\u2197',H=L.href,HL=/\.m3u8|\/hls\//i,ST=setTimeout,MX=Math.max,MN=Math.min,
ap=(p,...a)=>p.append(...a),
tx=(e,v)=>e.textContent=v,
ce=(t,s,x)=>{const e=D.createElement(t);if(s)e.style.cssText=s;if(x!=null)tx(e,x);return e;},
dv=(s,x)=>ce('div',s,x),
bt=(x,bg,fn,ex='')=>{const b=ce('button','border:0;'+R+PD+'6px 9px;font:600 12px inherit;color:white;'+CPTR+B+bg+';'+ex,x);b.onclick=()=>fn(b);return b;},
mkCb=(c,f,s)=>{const i=ce('input',s);i.type='checkbox';i.checked=!!c;i.onchange=()=>render(f(+i.checked));return i;},
NC=navigator.clipboard,cp=(t,b)=>{NC?.writeText(t);let o=b.textContent,s=b.style;tx(b,IC[5]);s.background=TL;ST(()=>(tx(b,o),s.background=Z),900);},
SC=String.fromCharCode,NL=SC(10),ga=(e,k)=>e.getAttribute(k),sp=q=>new URLSearchParams(q),
fn=u=>u.split(/[?#]/)[0].replace(/^\w+:\/\/(www\.)?/,'').replace(/\/.+\//,'/'),
TT=D.title.replace(/[\\/:*?"<>|]+/g,'_').trim().slice(0,32)||'k',
T=s=>s.replace(/[^|]/g,c=>SC(c.charCodeAt()+3545)),
TX=T('ส่งเว็บ|ทั้งหมด|รูป|วิดีโอ|เสียง|ทุกขนาด|ซ่อนโฆษณา|ซ่อนซ้ำ|ยกเลิก|เลือกหมด|คัดลอก|ไม่พบสื่อ|โหลด').split('|'),DLB=IC[0]+' '+TX[12];

function scan(){
const mp=new Map(),gs=e=>e.currentSrc||e.src||ga(e,'data-src'),
add=(raw,fk,w,h)=>{
if(!raw)return;
let u=raw.trim().replace(/&amp;|\\u0026/gi,'&').replace(/\\u002f|\\\//gi,'/');
if(!u||/^(blob|javascript|data:(?!image\/(?!svg))):|[?&](bytestart|byteend|range)=/i.test(u))return;
const isD=u.startsWith('data:');
if(!isD){try{u=new URL(u,H).href;}catch{return;}}
const cl=u.split(/[?#]/)[0],ext=cl.split('.').pop().toLowerCase(),
k=fk||(/(mp4|webm|mov|m3u8)$/.test(ext)||HL.test(u)?'v':/(mp3|wav|m4a|aac)$/.test(ext)?'a':/(jpe?g|png|webp|gif)$/.test(ext)||isD?'i':0);
if(!k)return;
const it=mp.get(u),e=u.includes('.m3u8')?'m3u8':ext=='jpeg'?'jpg':ext||(k=='v'?'mp4':'jpg');
it?w&&!it.w&&(it.w=w,it.h=h||0):mp.set(u,{u,k,e,m:e=='m3u8',w:w||0,h:h||0,ad:!isD&&AD.test(u),dk:k+'|'+(isD?u.slice(0,80):cl),s:1});
},
sx=(ht,any)=>{
const id=H.match(/(?:\/(?:reels?|videos|p|tv)\/|[?&]v=)([\w-]+)/)?.[1];
let m,p=-1;
if(id)while((p=ht.indexOf('"'+id+'"',p+1))>-1&&!(m=SOC.exec(ht.slice(p>2e3?p-2e3:0,p+18e3))));
if(m||=any||!id?SOC.exec(ht):0)return add(m[1]||m[2],'v'),1;
},
srt=()=>[...mp.values()].sort((a,b)=>(b.k=='v')-(a.k=='v')||(/av1/i.test(a.u)-/av1/i.test(b.u))),
ht=D.documentElement.innerHTML,got=sx(ht);
performance.getEntries?.().map(r=>HL.test(r.name)&&add(r.name,'v'));
[...D.querySelectorAll('img,video,source,audio')].map(e=>{
if(e.tagName=='IMG'){
let nw=e.naturalWidth,nh=e.naturalHeight,ss=ga(e,'srcset')||ga(e,'data-srcset');
add(ss?.split(',').pop().trim().split(' ')[0],'i',nw,nh);
add(gs(e)||ga(e,'data-original')||ga(e,'data-lazy-src'),'i',nw,nh);
}else{add(gs(e));add(e.poster,'i');}
});
const rx=/(https?:)?\/\/[^\s"'<>`\\]+?\.(?:m3u8|mp4|webm|mp3|m4a|jpe?g|png|webp|gif)(\?[^\s"'<>`\\)]*)?/gi;
for(let m;(m=rx.exec(ht))&&mp.size<250;)add(m[0]);
const res=srt();
!got&&/(facebook|instagram)\.com\/(reel|watch|video|[pt]v?\/)/i.test(H)&&fetch(H,{credentials:'include'}).then(r=>r.text()).then(t=>sx(t,1)&&render(items=srt())).catch(_=>0);
return res;
}

let items=scan(),kf='*',ef='*',sf=100,noAd=1,dd=1;
const isBan=({w,h})=>w&&h&&MX(w/h,h/w)>=3.2&&MN(w,h)<=220,
getVis=()=>{const sn=new Set();return items.filter(i=>{
if((kf!='*'&&i.k!=kf)||(ef!='*'&&i.e!=ef)||(noAd&&(i.ad||i.k=='i'&&isBan(i)))||(i.k=='i'&&sf&&i.w&&MX(i.w,i.h)<sf))return 0;
if(dd){if(sn.has(i.dk))return 0;sn.add(i.dk);}
return 1;
});},
dl=(it,ix)=>{const a=ce('a');a.href=API+'/proxy?'+sp({url:it.u,dl:1,filename:TT+'_'+(ix+1)+'.'+it.e,referer:H});a.click();},
goDl=(it,ix)=>it.m?toApp(it.u):dl(it,ix),
toApp=v=>{
const go=(p,s)=>{
const u=APP+'?'+sp({...p,ref:H,mini:1})+'#downloader',m=dv(FX+B+'#000b;'+F+C+J+PD+'9px'),box=dv('width:min(440px,'+F0+');height:82vh;'+B1+BR+Z+';'+R+OH+FC),tb=bar(),fr=ce('iframe','border:0;width:'+F0+';'+FL);
fr.src=u;
if(s)fr.onload=()=>[1,5,12].map(t=>ST(()=>fr.contentWindow?.postMessage({type:'kirito_data',data:s},'*'),t*200));
ap(tb,dv(FL+CL,'Kirito'),bt(IC[6],Z,()=>open(u.replace('mini=1',''))),bt(IC[3],RD,()=>m.remove()));
ap(box,tb,fr);ap(m,box);m.onclick=e=>e.target==m&&m.remove();ap(ov,m);
};
if(typeof v=='string')return go({autodl:v});
const s=v.join(NL);NC?.writeText(s);
go({lite:s.length>1500?s.slice(0,s.lastIndexOf(NL,1500)+1):s},s);
};

const host=dv(FX);host.id=ID;
const ov=dv(FX+B+'#000e;color:#eee;font:13px system-ui;'+FC),
GP='gap:6px;',bar=(ex='')=>dv(F+C+W+GP+PD+'6px 9px;flex:none;'+B1+'border-bottom:1px solid '+Z+';'+ex),
hd=bar(),
ttl=dv(FL+CL),
hb=dv(F+W+GP),b1=bar(),b2=bar(),
gr=dv(FL+'min-height:0;overflow:auto;'+PD+'9px;display:grid;grid:auto-flow 208px/repeat(auto-fill,minmax(170px,1fr));gap:9px');
ap(hd,ttl,hb);ap(ov,hd,b1,b2,gr);
ap(host.attachShadow({mode:'open'}),ov);

const lb=(list,idx)=>{
let i=idx,sc=1,med,ll=list.length;
const d=dv(FX+B+'black;'+FC),
st=dv(FL+F+C+J+OH+PD+'9px'),
info=dv(C6),
br=bar(J),
show=()=>{
const it=list[i],v=it.k=='v';sc=1;tx(st,'');
med=ce(v?'video':'img',MM+R);
med.src=it.u;if(v)med.controls=med.autoplay=1;
ap(st,med);tx(info,i+1+'/'+ll+(it.w?' '+it.w+'x'+it.h:'')+' '+fn(it.u));
},
zm=z=>list[i].k=='i'&&(med.style.scale=sc=MX(.5,MN(5,z))),
mv=n=>show(i=(i+n+ll)%ll);
st.onwheel=e=>zm(sc+(e.deltaY<0?.25:-.25),e.preventDefault());
[...'<>-+'].map((x,j)=>ap(br,bt(x,Z,()=>j<2?mv(j?1:-1):zm(sc+(j>2?.35:-.35)))));
ap(br,info,bt(DLB,CY,()=>goDl(list[i],i),DK),bt(IC[1],Z,b=>cp(list[i].u,b)),bt(IC[3],RD,()=>d.remove()));
st.onclick=e=>e.target==st&&d.remove();show();ap(d,st,br);ap(ov,d);
},
chk=(t,c,f)=>{const l=ce('label',F+C+'gap:4px;'+CPTR);ap(l,mkCb(c,f),t);return l;};

const SUBS={i:'jpg,png,webp,gif',v:'mp4,m3u8,webm',a:'mp3,m4a,wav'};
let rT;const dr=()=>rT=ST(render,160,clearTimeout(rT));
function render(){
const vis=getVis(),sel=vis.filter(i=>i.s),vl=vis.length,sl=sel.length,allS=vl&&sl==vl;
tx(ttl,'Kirito '+sl+'/'+vl);
[hb,b1,b2,gr].map(x=>tx(x,''));
ap(hb,
bt(DLB+' '+sl,TL,()=>sel.map((it,ix)=>ST(goDl,ix*650,it,ix))),
bt(TX[0]+' '+sl,CY,()=>toApp(!sl?H:sl<2&&sel[0].k=='v'?sel[0].u:sel.map(i=>i.u)),DK),
bt(IC[2],Z,()=>render(items=scan())),
bt(IC[3],RD,()=>host.remove())
);
[...'*iva'].map((k,j)=>ap(b1,bt(TX[j+1]+' '+(j?items.filter(x=>x.k==k).length:items.length),kf==k?CY:K,()=>render(kf=k,ef='*'),kf==k?DK:'')));
SUBS[kf]?.split(',').map(e=>ap(b1,bt(e.toUpperCase(),ef==e?TL:K,()=>render(ef=ef==e?'*':e))));
if(kf=='*'||kf=='i')[0,100,500,1e3].map(n=>ap(b2,bt(n?'>'+n:TX[5],sf==n?TL:K,()=>render(sf=n))));
ap(b2,
chk(TX[6],noAd,v=>noAd=v),
chk(TX[7],dd,v=>dd=v),
bt(TX[allS?8:9],K,()=>render(vis.map(i=>i.s=allS?0:1))),
bt(TX[10]+' '+sl,K,b=>sl&&cp(sel.map(i=>i.u).join(NL),b))
);
if(!vl)return ap(gr,dv(PD+'24px;color:gray',TX[11]));
vis.slice(0,150).map((it,ix)=>{
const cd=dv(B1+BR+(it.s?CY:Z)+';'+R+OH+FC+(it.s?'':'opacity:.5')),
bx=dv(P+'relative;height:160px;'+F+C+J+OH+CPTR),eu=it.e.toUpperCase();
if(it.k=='i'){
const dm=dv(BD+'bottom:5px;right:5px;'+C6,it.w?it.w+'x'+it.h:''),
im=ce('img',MM);dm.hidden=!it.w;im.src=it.u;
im.onload=()=>{let{naturalWidth:w,naturalHeight:h}=im;if(w&&w-it.w){it.w=w;it.h=h;tx(dm,w+'x'+h);dm.hidden=0;(sf&&MX(w,h)<sf||noAd&&isBan(it))&&dr();}};
im.onerror=()=>dr(items=items.filter(x=>x!=it));
ap(bx,im,dm);
}else if(it.k=='v'){
const m=!it.m,el=ce(m?'video':'div',m?MM:C7,m?null:'HLS');
if(m){el.src=it.u+'#t=.1';el.preload='metadata';}
ap(bx,el,m?dv(BD+'font-size:20px',IC[4]):'',dv(BD+'inset:auto 4px 4px;white-space:nowrap;text-overflow:ellipsis;'+OH+C6,fn(it.u)));
}else ap(bx,dv(C7,'AUD '+eu));
bx.onclick=()=>lb(vis,ix);
const cb=mkCb(it.s,v=>it.s=v,PA+'top:6px;left:6px;scale:1.3');
cb.onclick=e=>e.stopPropagation();
ap(bx,cb,dv(BD+'top:5px;right:5px',eu));
const ac=dv(F+GP+PD+'5px');
ap(ac,bt(it.m?'HLS':DLB,CY,()=>goDl(it,ix),FL+DK),bt(IC[1],Z,b=>cp(it.u,b)));
ap(cd,bx,ac);ap(gr,cd);
});
}
render();ap(D.body,host);
})();
