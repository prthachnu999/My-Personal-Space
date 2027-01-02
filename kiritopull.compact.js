(function(){
const D=document,L=location,ID='krt-ov',o=D.getElementById(ID);
if(o){o.remove();return;}
const API='https://kirito-media-api.kirito-studio.workers.dev',APP='https://prthachnu999.github.io/My-Personal-Space/',
AD=/doubleclick|googlead|adnxs|exoclick|tsyndicate|juicyads|trafficjunky|darkadv|bet\w*|ufa\w*|slot|sagame|728x|160x600|favicon|apple-touch|blank\.|\/ads?\//i,
SOC=/"(?:(?:browser_native_[hs]d|playable|progressive|video)_url\w*|[hs]d_src)":"(https:[^"]+)"|"video_versions":\[\{[^}]*"url":"(https:[^"]+)"/i,
F='display:flex;',C='align-items:center;',J='justify-content:center;',W='flex-wrap:wrap;',R='border-radius:8px;',B='background:',P='position:',Z='#333',K='#222',CY='#0bd',BG='#111',RD='#d22',TL='#098',DK='color:#011;',CL='color:#2de',BR='border:1px solid ',CPTR='cursor:pointer;',BB='border-bottom:1px solid '+Z+';',FX=P+'fixed;inset:0;z-index:9999999;',BD=P+'absolute;'+B+'#000c;font-size:11px;padding:1px 5px;'+R,FC=F+'flex-direction:column;',OH='overflow:hidden;',FL='flex:1;',MM='max-width:100%;max-height:100%;object-fit:contain;',IC='\u2b07\u29c9\u21bb\u2715\u25b6\u2713\u2197',H=L.href,ST=setTimeout,MX=Math.max,MN=Math.min,
ce=(t,s,x)=>{const e=D.createElement(t);if(s)e.style.cssText=s;if(x!=null)e.textContent=x;return e;},
dv=(s,x)=>ce('div',s,x),
bt=(x,bg,fn,ex='')=>{const b=ce('button','border:0;'+R+'padding:6px 9px;font:600 12px inherit;color:#fff;'+CPTR+B+bg+';'+ex,x);b.onclick=()=>fn(b);return b;},
mkCb=(c,f,s)=>{const i=ce('input',s);i.type='checkbox';i.checked=!!c;i.onchange=()=>render(f(+i.checked));return i;},
NC=navigator.clipboard,cp=(t,b)=>{NC?.writeText(t);let o=b.textContent,s=b.style;b.textContent=IC[5];s.background=TL;ST(_=>(b.textContent=o,s.background=Z),900);},
SC=String.fromCharCode,NL=SC(10),ga=(e,k)=>e.getAttribute(k),sp=q=>new URLSearchParams(q),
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
k=fk||(/(mp4|webm|mov|m3u8)$/.test(ext)||/\.m3u8|\/hls\//.test(u)?'v':/(mp3|wav|m4a|aac)$/.test(ext)?'a':/(jpe?g|png|webp|gif)$/.test(ext)||isD?'i':0);
if(!k)return;
const it=mp.get(u),e=u.includes('.m3u8')?'m3u8':ext=='jpeg'?'jpg':ext||(k=='v'?'mp4':'jpg');
it?w&&!it.w&&(it.w=w,it.h=h||0):mp.set(u,{u,k,e,w:w||0,h:h||0,ad:!isD&&AD.test(u),dk:k+'|'+(isD?u.slice(0,80):cl),s:1});
},
sx=(ht,any)=>{
const id=H.match(/(?:\/(?:reels?|videos|p|tv)\/|[?&]v=)([\w-]+)/)?.[1];
let m,p=-1;
if(id)while((p=ht.indexOf('"'+id+'"',p+1))>-1&&!(m=SOC.exec(ht.slice(p>2e3?p-2e3:0,p+18e3))));
if(m||=any||!id?SOC.exec(ht):0)return add(m[1]||m[2],'v'),1;
},
srt=()=>[...mp.values()].sort((a,b)=>(b.k=='v')-(a.k=='v')||(/av1/i.test(a.u)-/av1/i.test(b.u))),
ht=D.documentElement.innerHTML,got=sx(ht);
performance.getEntries?.().forEach(r=>/\.m3u8|\/hls\//i.test(r.name)&&add(r.name,'v'));
D.querySelectorAll('img,video,source,audio').forEach(e=>{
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

let items=scan(),kf='*',ef='*',sf=100,noAd=1,dd=1,og=D.querySelector('[property="og:image"]')?.content;
const isBan=({w,h})=>w&&h&&MX(w/h,h/w)>=3.2&&MN(w,h)<=220,
getVis=()=>{const sn=new Set();return items.filter(i=>{
if((kf!='*'&&i.k!=kf)||(ef!='*'&&i.e!=ef)||(noAd&&(i.ad||i.k=='i'&&isBan(i)))||(i.k=='i'&&sf&&i.w&&MX(i.w,i.h)<sf))return 0;
if(dd){if(sn.has(i.dk))return 0;sn.add(i.dk);}
return 1;
});},
dl=(it,ix)=>{const a=ce('a');a.href=API+'/proxy?'+sp({url:it.u,dl:1,filename:'k'+ix+'.'+it.e,referer:H});a.click();},
goDl=(it,ix)=>it.e=='m3u8'?toApp(it.u):dl(it,ix),
toApp=v=>{
const go=p=>{
const u=APP+'?'+sp({...p,ref:H,mini:1})+'#downloader',m=dv(FX+B+'#000b;'+F+C+J+'padding:9px'),box=dv('width:min(440px,100%);height:82vh;'+B+BG+';'+BR+Z+';'+R+OH+FC),tb=bar(),fr=ce('iframe','border:0;width:100%;'+FL);
fr.src=u;tb.append(dv(FL+CL,'Kirito'),bt(IC[6],Z,()=>open(u.replace('mini=1',''))),bt(IC[3],RD,()=>m.remove()));
box.append(tb,fr);m.append(box);m.onclick=e=>e.target==m&&m.remove();ov.append(m);return fr.contentWindow;
};
if(typeof v=='string')return go({autodl:v});
const s=v.join(NL),w=go({lite:s.length>1500?s.slice(0,s.lastIndexOf(NL,1500)+1):s});NC?.writeText(s);
if(w){let n=14,iv=setInterval(()=>{try{w.postMessage({type:'kirito_data',data:s},'*');}catch{}--n||clearInterval(iv);},500);}
};

const host=dv(FX);host.id=ID;
const ov=dv(FX+B+'#000e;color:#eee;font:13px system-ui;'+FC),
GP='gap:6px;',bar=(ex='')=>dv(F+C+W+GP+'padding:6px 9px;flex:none;'+B+BG+';'+BB+ex),
hd=bar(),
ttl=dv(FL+CL),
hb=dv(F+W+GP),b1=bar(),b2=bar(),
gr=dv(FL+'min-height:0;overflow:auto;padding:9px;display:grid;grid:auto-flow 208px/repeat(auto-fill,minmax(170px,1fr));gap:9px');
hd.append(ttl,hb);ov.append(hd,b1,b2,gr);
host.attachShadow({mode:'open'}).append(ov);

const lb=(list,idx)=>{
let i=idx,sc=1,med,ll=list.length;
const d=dv(FX+B+'#000;'+FC),
st=dv(FL+F+C+J+OH+'padding:4%'),
info=dv('color:#6ef'),
br=bar(J),
show=()=>{
const it=list[i],v=it.k=='v';sc=1;st.textContent='';
med=ce(v?'video':'img',MM+R);
med.src=it.u;if(v)med.controls=med.autoplay=1;
st.append(med);info.textContent=i+1+'/'+ll+(it.w?' '+it.w+'x'+it.h:'');
},
zm=z=>list[i].k=='i'&&(med.style.scale=sc=MX(.5,MN(5,z))),
mv=n=>show(i=(i+n+ll)%ll);
st.onwheel=e=>zm(sc+(e.deltaY<0?.25:-.25),e.preventDefault());
[...'<>-+'].forEach((x,j)=>br.append(bt(x,Z,()=>j<2?mv(j?1:-1):zm(sc+(j>2?.35:-.35)))));
br.append(info,bt(DLB,CY,()=>goDl(list[i],i),DK),bt(IC[1],Z,b=>cp(list[i].u,b)),bt(IC[3],RD,()=>d.remove()));
st.onclick=e=>e.target==st&&d.remove();show();d.append(st,br);ov.append(d);
},
chk=(t,c,f)=>{const l=ce('label',F+C+'gap:4px;'+CPTR);l.append(mkCb(c,f),t);return l;};

const SUBS={i:'jpg,png,webp,gif',v:'mp4,m3u8,webm',a:'mp3,m4a,wav'};
let rT;const dr=()=>rT=ST(render,160,clearTimeout(rT));
function render(){
const vis=getVis(),sel=vis.filter(i=>i.s),vl=vis.length,sl=sel.length,allS=vl&&sl==vl;
ttl.textContent='Kirito '+sl+'/'+vl;
[hb,b1,b2,gr].map(x=>x.textContent='');
hb.append(
bt(DLB+' '+sl,TL,()=>sel.forEach((it,ix)=>ST(goDl,ix*650,it,ix))),
bt(TX[0]+' '+sl,'#08b',()=>toApp(!sl?H:sl<2&&sel[0].k=='v'?sel[0].u:sel.map(i=>i.u))),
bt(IC[2],Z,()=>render(items=scan())),
bt(IC[3],RD,()=>host.remove())
);
[...'*iva'].forEach((k,j)=>b1.append(bt(TX[j+1]+' '+(j?items.filter(x=>x.k==k).length:items.length),kf==k?CY:K,()=>render(kf=k,ef='*'),kf==k?DK:'')));
SUBS[kf]?.split(',').forEach(e=>b1.append(bt(e.toUpperCase(),ef==e?TL:K,()=>render(ef=ef==e?'*':e))));
if(kf=='*'||kf=='i')[0,100,500,1e3].forEach(n=>b2.append(bt(n?'>'+n:TX[5],sf==n?TL:K,()=>render(sf=n))));
b2.append(
chk(TX[6],noAd,v=>noAd=v),
chk(TX[7],dd,v=>dd=v),
bt(TX[allS?8:9],K,()=>render(vis.forEach(i=>i.s=allS?0:1))),
bt(TX[10]+' '+sl,K,b=>sl&&cp(sel.map(i=>i.u).join(NL),b))
);
if(!vl){gr.append(dv('padding:24px;color:#999',TX[11]));return;}
vis.slice(0,150).forEach((it,ix)=>{
const cd=dv(B+BG+';'+BR+(it.s?CY:Z)+';'+R+OH+FC+(it.s?'':'opacity:.5')),
bx=dv(P+'relative;height:160px;'+F+C+J+OH+CPTR),eu=it.e.toUpperCase();
if(it.k=='i'){
const dm=dv(BD+'bottom:5px;right:5px;color:#6ef',it.w?it.w+'x'+it.h:''),
im=ce('img',MM);dm.hidden=!it.w;im.src=it.u;
im.onload=()=>{let{naturalWidth:w,naturalHeight:h}=im;if(w&&w-it.w){it.w=w;it.h=h;dm.textContent=w+'x'+h;dm.hidden=0;(sf&&MX(w,h)<sf||noAd&&isBan(it))&&dr();}};
im.onerror=()=>dr(items=items.filter(x=>x!=it));
bx.append(im,dm);
}else if(it.k=='v'){
const m=it.e!='m3u8',p=m||og,el=ce(m?'video':og?'img':'div',p?MM:'color:#f66',p?null:'HLS');
el.src=m?it.u+'#t=.1':og||'';el.preload='metadata';
bx.append(el,p?dv(BD+'font-size:20px',IC[4]):'');
}else bx.append(dv('color:#f66','AUD '+eu));
bx.onclick=()=>lb(vis,ix);
const cb=mkCb(it.s,v=>it.s=v,P+'absolute;top:6px;left:6px;scale:1.3');
cb.onclick=e=>e.stopPropagation();
bx.append(cb,dv(BD+'top:5px;right:5px',eu));
const ac=dv(F+GP+'padding:5px');
ac.append(bt(it.e=='m3u8'?'HLS':DLB,CY,()=>goDl(it,ix),FL+DK),bt(IC[1],Z,b=>cp(it.u,b)));
cd.append(bx,ac);gr.append(cd);
});
}
render();D.body.append(host);
})();
