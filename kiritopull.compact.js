(function(){
const D=document,L=location,ID='krt-ov',o=D.getElementById(ID);
if(o){o.remove();return;}
const API='https://kirito-media-api.kirito-studio.workers.dev',APP='https://prthachnu999.github.io/My-Personal-Space/',
AD=/doubleclick|googlead|adnxs|bet\w*|ufa\w*|pgslot|sagame|sexygame|baccarat|sbobet|slot\d+|728x|160x600|favicon|emoji\.php|\/ads?\//i,
F='display:flex;',C='align-items:center;',J='justify-content:center;',W='flex-wrap:wrap;',R='border-radius:8px;',B='background:',P='position:',Z='#27272a',K='#1c1c21',CY='#06b6d4',BG='#141418',RD='#dc2626',TL='#0d9488',DK='color:#041318;',CPTR='cursor:pointer;',BB='border-bottom:1px solid '+Z+';',FX=P+'fixed;inset:0;z-index:2147483647;',BD=P+'absolute;'+B+'#000c;font:11px monospace;padding:2px 5px;'+R,FC=F+'flex-direction:column;',OH='overflow:hidden;',FL='flex:1;',OC='object-fit:contain;',IC='\u2b07\u29c9\u21bb\u2715',
ce=(t,s,x)=>{const e=D.createElement(t);if(s)e.style.cssText=s;if(x!=null)e.textContent=x;return e;},
dv=(s,x)=>ce('div',s,x),
bt=(x,bg,fn,ex='')=>{const b=ce('button','border:0;'+R+'padding:6px 10px;font:600 12px inherit;color:#fff;'+CPTR+B+bg+';'+ex,x);b.onclick=fn;return b;},
cp=(t,m)=>{try{navigator.clipboard.writeText(t);if(m)alert(m);}catch{prompt('URL:',t);}},
NL=decodeURI('%0A'),ga=(e,k)=>e.getAttribute(k),sp=q=>new URLSearchParams(q),
T=s=>s.replace(/[^|]/g,c=>String.fromCharCode(c.charCodeAt()+3545)),
TX=T('ส่งเว็บ|ทั้งหมด|รูป|วิดีโอ|เสียง|ทุกขนาด|ซ่อนโฆษณา|ซ่อนซ้ำ|ยกเลิก|เลือกหมด|คัดลอก|ไม่พบสื่อ|โหลด').split('|'),DLB=IC[0]+' '+TX[12];

function scan(){
const mp=new Map(),ref=L.href,qs=s=>D.querySelectorAll(s);
const add=(raw,fk,w,h)=>{
if(!raw||!raw.trim)return;
let u=raw.trim().replace(/&amp;|\\u0026/gi,'&').replace(/\\\//g,'/');
if(!u||/^(blob:|javascript:|data:(?!image\/(?!svg)))/i.test(u))return;
const isD=u.startsWith('data:');
if(!isD){
if(u.startsWith('//'))u='https:'+u;
else if(!/^https?:\/\//i.test(u)){try{u=new URL(u,ref).href;}catch{return;}}
}
const cl=u.split(/[?#]/)[0],ext=(cl.split('.').pop()||'').toLowerCase(),
k=fk||(/(mp4|webm|mov|m4v|m3u8)$/i.test(ext)||/\.m3u8|\/hls\//i.test(u)?'v':/(mp3|wav|m4a|aac|flac)$/i.test(ext)?'a':/(jpe?g|png|webp|gif|avif)$/i.test(ext)||isD?'i':0);
if(!k)return;
const it=mp.get(u);
if(!it)mp.set(u,{u,k,e:u.includes('.m3u8')?'m3u8':ext==='jpeg'?'jpg':ext||(k==='v'?'mp4':'jpg'),w:w||0,h:h||0,ad:!isD&&AD.test(u),dk:k+'|'+(isD?u.slice(0,80):cl),s:1,bad:0});
else if(w&&!it.w){it.w=w;it.h=h||0;}
};
try{performance.getEntriesByType('resource').forEach(r=>{if(/\.m3u8|\/hls\/|\.(mp4|webm)(\?|$)/i.test(r.name))add(r.name,'v');});}catch{}
const gs=e=>e.currentSrc||e.src||ga(e,'data-src');
qs('video,source,audio').forEach(e=>{add(gs(e));add(e.poster,'i');});
qs('img').forEach(e=>{
const ss=ga(e,'srcset')||ga(e,'data-srcset')||'',nw=e.naturalWidth,nh=e.naturalHeight;
if(ss){const p=ss.split(',').pop().trim().split(/\s+/)[0];if(p)add(p,'i',nw,nh);}
add(gs(e)||ga(e,'data-original')||ga(e,'data-lazy-src'),'i',nw,nh);
});
const rx=/(https?:)?\/\/[^\s"'<>`\\)]+?\.(?:m3u8|mp4|webm|mov|mp3|m4a|jpe?g|png|webp|gif)(?:\?[^\s"'<>`\\)]*)?/gi,ht=D.documentElement.innerHTML;
for(let m;(m=rx.exec(ht))&&mp.size<250;)add(m[0]);
return [...mp.values()].sort((a,b)=>'vai'.indexOf(a.k)-'vai'.indexOf(b.k));
}

let items=scan(),kf='*',ef='*',sf='s',noAd=1,dd=1;
const isBan=({w,h})=>w&&h&&Math.max(w/h,h/w)>=3.2&&Math.min(w,h)<=220,
getVis=()=>{const sn=new Set();return items.filter(i=>{
if(i.bad||(kf!=='*'&&i.k!==kf)||(ef!=='*'&&i.e!==ef)||(noAd&&i.k==='i'&&(i.ad||isBan(i))))return 0;
if(dd){if(sn.has(i.dk))return 0;sn.add(i.dk);}
if(i.k==='i'&&sf!=='*'&&i.w&&i.h){const mx=Math.max(i.w,i.h);if((sf==='s'&&mx<100)||(sf==='m'&&mx<500)||(sf==='l'&&mx<1e3))return 0;}
return 1;
});},
dl=(it,ix)=>{const a=ce('a');a.href=API+'/proxy?'+sp({url:it.u,dl:1,filename:'k_'+(ix+1)+'.'+it.e,referer:L.href});a.target='_blank';a.click();},
goDl=(it,ix)=>it.e==='m3u8'?toApp(it.u):dl(it,ix),
toApp=v=>{
const pt=(D.title||'').trim(),go=p=>{const u=APP+'?'+sp(p)+'#downloader';if(!open(u,'_blank'))L.href=u;};
if(typeof v==='string'){go({autodl:v,title:pt});return;}
const s=v.join(NL);try{navigator.clipboard.writeText(s);}catch{}
go({lite:s.slice(0,1500),title:pt});
};

const host=dv(FX);host.id=ID;
const ov=dv(FX+B+'#09090bf2;color:#f4f4f5;font:13px system-ui;'+FC),
PB='padding:7px 12px;flex-shrink:0;',GP='gap:6px;',
hd=dv(F+C+W+'justify-content:space-between;'+GP+PB+B+BG+';'+BB),
ttl=dv('font:700 15px inherit;color:#22d3ee'),
hb=dv(F+W+GP),
b1=dv(F+C+W+GP+PB+B+'#111114;'+BB),
b2=dv(F+C+W+GP+PB+B+'#0d0d10;'+BB),
gr=dv(FL+'min-height:0;overflow-y:auto;padding:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(175px,1fr));grid-auto-rows:208px;gap:12px');
hd.append(ttl,hb);ov.append(hd,b1,b2,gr);
host.attachShadow({mode:'open'}).append(ov);

const lb=(list,idx)=>{
let i=idx,sc=1;
const d=dv(FX+B+'#050508f5;'+FC+OH),
st=dv(FL+F+C+J+OH+'padding:14px'),
im=ce('img','max-width:92vw;max-height:78vh;'+OC+'will-change:transform;'+R),
info=ce('span','color:#67e8f9;font:12px monospace'),
br=dv(F+C+W+J+GP+PB+B+BG+';border-top:1px solid '+Z);
const show=()=>{const it=list[i];sc=1;im.src=it.u;im.style.transform='';info.textContent=i+1+'/'+list.length+(it.w?' '+it.w+'x'+it.h:'');},
zm=z=>{sc=Math.max(.5,Math.min(5,z));im.style.transform='scale('+sc+')';};
st.onwheel=e=>{e.preventDefault();zm(sc+(e.deltaY<0?.25:-.25));};
const mv=n=>{i=(i+n+list.length)%list.length;show();};
br.append(bt('<',Z,()=>mv(-1)),bt('>',Z,()=>mv(1)),bt('-',Z,()=>zm(sc-.35)),bt('+',Z,()=>zm(sc+.35)),info,bt(DLB,CY,()=>dl(list[i],i),DK),bt(IC[1],Z,()=>cp(list[i].u)),bt(IC[3],RD,()=>d.remove()));
st.onclick=e=>e.target===st&&d.remove();st.append(im);show();d.append(st,br);ov.append(d);
},
chk=(t,c,f)=>{const l=ce('label',F+C+'gap:4px;color:#d4d4d8;'+CPTR),i=ce('input');i.type='checkbox';i.checked=!!c;i.onchange=()=>f(i.checked?1:0);l.append(i,t);return l;};

const SUBS={i:'jpg,png,webp,gif',v:'mp4,m3u8,webm',a:'mp3,m4a,wav'};
let rT=0;const dr=()=>{clearTimeout(rT);rT=setTimeout(render,160);};
function render(){
const vis=getVis(),sel=vis.filter(i=>i.s),imgs=vis.filter(i=>i.k==='i'),allS=vis.length&&sel.length===vis.length;
ttl.textContent='Kirito ('+sel.length+'/'+vis.length+')';
hb.textContent='';
hb.append(
bt(DLB+' '+sel.length,'#059669',()=>sel.forEach((it,ix)=>setTimeout(()=>goDl(it,ix),ix*280))),
bt(TX[0]+' '+sel.length,'#0891b2',()=>!sel.length?toApp(L.href):sel.length===1&&sel[0].k==='v'?toApp(sel[0].u):toApp(sel.map(i=>i.u))),
bt(IC[2],Z,()=>{items=scan();render();}),
bt(IC[3],RD,()=>host.remove())
);
b1.textContent='';
[['*',TX[1]],['i',TX[2]],['v',TX[3]],['a',TX[4]]].forEach(([k,l])=>b1.append(bt(l+' '+(k==='*'?items.length:items.filter(i=>i.k===k).length),kf===k?CY:K,()=>{kf=k;ef='*';render();},kf===k?DK:'')));
if(SUBS[kf]){
b1.append('|');
SUBS[kf].split(',').forEach(e=>b1.append(bt(e.toUpperCase(),ef===e?TL:K,()=>{ef=ef===e?'*':e;render();},'padding:4px 7px')));
}
b2.textContent='';
if(kf==='*'||kf==='i')[['*',TX[5]],['s','>100'],['m','>500'],['l','>1k']].forEach(([k,l])=>b2.append(bt(l,sf===k?TL:K,()=>{sf=k;render();})));
b2.append(
chk(TX[6],noAd,v=>{noAd=v;render();}),
chk(TX[7],dd,v=>{dd=v;render();}),
bt(allS?TX[8]:TX[9],K,()=>{vis.forEach(i=>i.s=allS?0:1);render();}),
bt(TX[10]+' '+sel.length,K,()=>{if(sel.length)cp(sel.map(i=>i.u).join(NL),TX[10]+' '+sel.length);})
);
gr.textContent='';
if(!vis.length){gr.append(dv('grid-column:1/-1;text-align:center;padding:30px;color:#a1a1aa',TX[11]));return;}
vis.slice(0,150).forEach((it,ix)=>{
const cd=dv(B+BG+';border:1px solid '+(it.s?CY:Z)+';'+R+OH+FC+(it.s?'':'opacity:.55')),
bx=dv(P+'relative;height:160px;flex-shrink:0;'+B+'#0b0b0e;'+F+C+J+OH+'padding:6px;cursor:'+(it.k==='i'?'zoom-in':'default')),
dm=ce('span',BD+'bottom:5px;right:5px;color:#67e8f9;'+(it.w&&it.h?'':'display:none'),it.w&&it.h?it.w+'x'+it.h:'');
const eu=it.e.toUpperCase();
if(it.k==='i'){
const im=ce('img','max-width:100%;max-height:100%;'+OC);im.src=it.u;im.loading='lazy';
im.onload=()=>{const nw=im.naturalWidth,nh=im.naturalHeight;if(nw&&nw-it.w){it.w=nw;it.h=nh;dm.textContent=nw+'x'+nh;dm.style.display='';if((sf==='s'&&Math.max(nw,nh)<100)||(noAd&&isBan(it)))dr();}};
im.onerror=()=>{it.bad=1;dr();};
bx.onclick=()=>lb(imgs,imgs.indexOf(it));bx.append(im);
}else bx.append(dv('color:#f87171;font:700 15px inherit',(it.k==='v'?'VID ':'AUD ')+eu));
const cb=ce('input',P+'absolute;top:6px;left:6px;width:18px;height:18px;accent-color:'+CY);cb.type='checkbox';cb.checked=!!it.s;
cb.onclick=e=>e.stopPropagation();cb.onchange=()=>{it.s=cb.checked?1:0;render();};
bx.append(cb,ce('span',BD+'top:5px;right:5px;color:#fff',eu),dm);
const ac=dv(F+GP+'padding:6px;'+C);
ac.append(bt(it.e==='m3u8'?'HLS':DLB,CY,()=>goDl(it,ix),FL+DK),bt(IC[1],Z,()=>cp(it.u)));
cd.append(bx,ac);gr.append(cd);
});
}
render();D.body.append(host);
})();
