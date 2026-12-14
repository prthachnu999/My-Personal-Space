(function(){
const D=document,L=location,ID='krt-ov',o=D.getElementById(ID);
if(o){o.remove();return;}
const API='https://kirito-media-api.kirito-studio.workers.dev',APP='https://prthachnu999.github.io/My-Personal-Space/',
AD=/doubleclick|google(?:syndication|ads)|ad(?:nxs|sterra)|popads|bet\w*|ufa\w*|pgslot|sagame|sa168|sexygame|baccarat|sbobet|slot\d+|728x|468x60|320x50|160x600|favicon|emoji\.php|\/ads?\//i,
F='display:flex;',C='align-items:center;',J='justify-content:center;',W='flex-wrap:wrap;',R='border-radius:8px;',B='background:',P='position:',Z='#27272a',K='#1c1c21',CY='#06b6d4',BG='#141418',DK='color:#041318;',CPTR='cursor:pointer;',BB='border-bottom:1px solid '+Z+';',FX=P+'fixed;inset:0;z-index:2147483647;',BD=P+'absolute;'+B+'#000c;font:11px monospace;padding:2px 6px;border-radius:5px;',FC=F+'flex-direction:column;',OH='overflow:hidden;',FL='flex:1;',OC='object-fit:contain;',
ce=(t,s,x)=>{const e=D.createElement(t);if(s)e.style.cssText=s;if(x!=null)e.textContent=x;return e;},
bt=(x,bg,fn,ex='')=>{const b=ce('button','border:0;'+R+'padding:7px 11px;font:600 12px inherit;color:#fff;'+CPTR+B+bg+';'+ex,x);b.onclick=fn;return b;},
cp=(t,m)=>{try{navigator.clipboard.writeText(t);if(m)alert(m);}catch{prompt('URL:',t);}},NL=decodeURI('%0A'),ga=(e,k)=>e.getAttribute(k),
T=s=>s.replace(/[^|]/g,c=>String.fromCharCode(c.charCodeAt()+3545)),
TX=T('โหลด|คัดลอก|ปิด|ส่งเว็บ|สแกน|ทั้งหมด|วิดีโอ|เสียง|รูป|ทุกขนาด|ซ่อนโฆษณา|ซ่อนซ้ำ|ยกเลิก|เลือกหมด|ไม่พบสื่อ').split('|');

function scan(){
const mp=new Map(),ref=L.href,qs=s=>D.querySelectorAll(s);
const add=(raw,fk,w,h)=>{
if(!raw||typeof raw!=='string')return;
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
if(!it)mp.set(u,{u,k,e:u.includes('.m3u8')?'m3u8':ext||(k==='v'?'mp4':'jpg'),w:w||0,h:h||0,ad:!isD&&AD.test(u),dk:k+'|'+(isD?u.slice(0,80):cl),s:1,bad:0});
else if(w&&!it.w){it.w=w;it.h=h||0;}
};
try{performance.getEntriesByType('resource').forEach(r=>{if(/\.m3u8|\/hls\/|\.(mp4|webm)(\?|$)/i.test(r.name))add(r.name,'v');});}catch{}
qs('video,source,audio').forEach(e=>{add(e.currentSrc||e.src||ga(e,'data-src'));add(e.poster,'i');});
qs('img').forEach(e=>{
const ss=ga(e,'srcset')||ga(e,'data-srcset')||'',nw=e.naturalWidth,nh=e.naturalHeight;
if(ss){const p=ss.split(',').pop().trim().split(/\s+/)[0];if(p)add(p,'i',nw,nh);}
add(e.currentSrc||e.src||ga(e,'data-src')||ga(e,'data-original')||ga(e,'data-lazy-src'),'i',nw,nh);
});
const rx=/(https?:)?\/\/[^\s"'<>`\\)]+?\.(?:m3u8|mp4|webm|mov|mp3|m4a|jpe?g|png|webp|gif)(?:\?[^\s"'<>`\\)]*)?/gi,ht=D.documentElement.innerHTML;
for(let m;(m=rx.exec(ht))&&mp.size<250;)add(m[0]);
return [...mp.values()].sort((a,b)=>'vai'.indexOf(a.k)-'vai'.indexOf(b.k));
}

let items=scan(),kf='*',sf='s',noAd=1,dd=1;
const isBan=i=>i.w&&i.h&&((i.w>=450&&i.h<=220&&i.w/i.h>=3.2)||(i.h>=450&&i.w<=180&&i.h/i.w>=3.2)),
getVis=()=>{const sn=new Set();return items.filter(i=>{
if(i.bad||(kf!=='*'&&i.k!==kf)||(noAd&&i.k==='i'&&(i.ad||isBan(i))))return 0;
if(dd){if(sn.has(i.dk))return 0;sn.add(i.dk);}
if(i.k==='i'&&sf!=='*'&&i.w&&i.h){const mx=Math.max(i.w,i.h);if((sf==='s'&&mx<100)||(sf==='m'&&mx<500)||(sf==='l'&&mx<1e3))return 0;}
return 1;
});},
dl=(it,ix)=>{
const fn='kirito_'+(ix+1)+'.'+it.e,a=ce('a');
a.href=API+'/proxy?'+new URLSearchParams({url:it.u,dl:1,filename:fn,referer:L.href});
a.download=fn;a.target='_blank';D.body.append(a);a.click();a.remove();
},
toApp=v=>{
const pt=(D.title||'').trim(),go=q=>{const u=APP+'?'+new URLSearchParams(q)+'#downloader';if(!open(u,'_blank'))L.href=u;};
if(typeof v==='string'){go({autodl:v,title:pt});return;}
if(!v.length){toApp(L.href);return;}
try{navigator.clipboard.writeText(v.join(NL));}catch{}
let sh='';for(const x of v){const n=sh?sh+NL+x:x;if(n.length>1500)break;sh=n;}
go({lite:sh,title:pt});
};

const ov=ce('div',FX+B+'#09090bf2;color:#f4f4f5;font:13px system-ui;'+FC);
ov.id=ID;
const PB='padding:8px 12px;',
hd=ce('div',F+C+W+'justify-content:space-between;gap:8px;'+PB+B+BG+';'+BB),
ttl=ce('div','font:700 15px inherit;color:#22d3ee'),
hb=ce('div',F+W+'gap:6px'),
b1=ce('div',F+'gap:6px;'+PB+B+'#111114;'+BB+'overflow-x:auto'),
b2=ce('div',F+C+W+'gap:8px;'+PB+B+'#0d0d10;'+BB),
gr=ce('div',FL+'overflow-y:auto;padding:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(185px,1fr));gap:12px;align-content:start');
hd.append(ttl,hb);ov.append(hd,b1,b2,gr);

const lb=(list,idx)=>{
let i=idx,sc=1;
const d=ce('div',FX+B+'#050508f5;'+FC+OH),
st=ce('div',FL+F+C+J+OH+'padding:14px'),
im=ce('img','max-width:92vw;max-height:78vh;'+OC+'will-change:transform;'+R),
info=ce('span','color:#67e8f9;font:12px monospace'),
br=ce('div','flex-shrink:0;'+F+C+W+J+'gap:6px;'+PB+B+BG+';border-top:1px solid '+Z);
const show=()=>{const it=list[i];sc=1;im.src=it.u;im.style.transform='';info.textContent=(i+1)+'/'+list.length+(it.w?' '+it.w+'x'+it.h:'');},
zm=z=>{sc=Math.max(.5,Math.min(5,z));im.style.transform='scale('+sc+')';};
st.onwheel=e=>{e.preventDefault();zm(sc+(e.deltaY<0?.25:-.25));};
br.append(bt('<',Z,()=>{i=(i-1+list.length)%list.length;show();}),bt('>',Z,()=>{i=(i+1)%list.length;show();}),bt('-',Z,()=>zm(sc-.35)),bt('+',Z,()=>zm(sc+.35)),info,bt(TX[0],CY,()=>dl(list[i],i),DK),bt(TX[1],Z,()=>cp(list[i].u)),bt(TX[2],'#dc2626',()=>d.remove()));
st.onclick=e=>{if(e.target===st)d.remove();};
st.append(im);show();d.append(st,br);ov.append(d);
},
chk=(t,c,f)=>{const l=ce('label',F+C+'gap:4px;color:#d4d4d8;'+CPTR+'font-size:12px'),i=ce('input');i.type='checkbox';i.checked=!!c;i.onchange=()=>f(i.checked?1:0);l.append(i,t);return l;};

let rT=0;const dr=()=>{clearTimeout(rT);rT=setTimeout(render,160);};
function render(){
const vis=getVis(),sel=vis.filter(i=>i.s),imgs=vis.filter(i=>i.k==='i');
ttl.textContent='Kirito ('+sel.length+'/'+vis.length+')';
hb.textContent='';
hb.append(
bt(TX[3]+' '+sel.length,'#0891b2',()=>!sel.length?toApp(L.href):sel.length===1&&sel[0].k==='v'?toApp(sel[0].u):toApp(sel.map(i=>i.u))),
bt(TX[4],Z,()=>{items=scan();render();}),
bt(TX[2],'#dc2626',()=>ov.remove())
);
b1.textContent='';
[['*',TX[5]],['v',TX[6]],['a',TX[7]],['i',TX[8]]].forEach(([k,l])=>b1.append(bt(l+' '+(k==='*'?items.length:items.filter(i=>i.k===k).length),kf===k?CY:K,()=>{kf=k;render();},kf===k?DK:'')));
b2.textContent='';
[['*',TX[9]],['s','>100'],['m','>500'],['l','>1k']].forEach(([k,l])=>b2.append(bt(l,sf===k?'#0d9488':K,()=>{sf=k;render();})));
b2.append(
chk(TX[10],noAd,v=>{noAd=v;render();}),
chk(TX[11],dd,v=>{dd=v;render();}),
bt(vis.length&&sel.length===vis.length?TX[12]:TX[13],K,()=>{const a=vis.length&&sel.length===vis.length;vis.forEach(i=>i.s=a?0:1);render();}),
bt(TX[1]+' '+sel.length,K,()=>{if(sel.length)cp(sel.map(i=>i.u).join(NL),TX[1]+' '+sel.length);})
);
gr.textContent='';
if(!vis.length){gr.append(ce('div','grid-column:1/-1;text-align:center;padding:36px;color:#a1a1aa',TX[14]));return;}
vis.slice(0,150).forEach((it,ix)=>{
const cd=ce('div',B+BG+';border:1px solid '+(it.s?CY:Z)+';'+R+OH+FC+'opacity:'+(it.s?1:.55)),
bx=ce('div',P+'relative;height:164px;flex-shrink:0;'+B+'#0b0b0e;'+F+C+J+OH+'padding:6px;cursor:'+(it.k==='i'?'zoom-in':'default')),
dm=ce('span',BD+'bottom:5px;right:5px;color:#67e8f9;'+(it.w&&it.h?'':'display:none'),it.w&&it.h?it.w+'x'+it.h:'');
if(it.k==='i'){
const im=ce('img','max-width:100%;max-height:100%;'+OC);im.src=it.u;im.loading='lazy';
im.onload=()=>{const nw=im.naturalWidth,nh=im.naturalHeight;if(nw&&it.w!==nw){it.w=nw;it.h=nh;dm.textContent=nw+'x'+nh;dm.style.display='';if((sf==='s'&&Math.max(nw,nh)<100)||(noAd&&isBan(it)))dr();}};
im.onerror=()=>{it.bad=1;dr();};
bx.onclick=()=>lb(imgs,imgs.indexOf(it));bx.append(im);
}else bx.append(ce('div','color:#f87171;font:700 15px inherit',(it.k==='v'?'VID ':'AUD ')+it.e.toUpperCase()));
const cb=ce('input',P+'absolute;top:6px;left:6px;width:18px;height:18px;accent-color:'+CY+';'+CPTR);cb.type='checkbox';cb.checked=!!it.s;
cb.onclick=e=>e.stopPropagation();cb.onchange=()=>{it.s=cb.checked?1:0;render();};
bx.append(cb,ce('span',BD+'top:5px;right:5px;color:#fff',it.e.toUpperCase()),dm);
const ac=ce('div',F+'gap:6px;padding:8px'),hls=it.e==='m3u8'||it.u.includes('.m3u8');
ac.append(bt(hls?'HLS':TX[0],CY,()=>hls?toApp(it.u):dl(it,ix),FL+DK),bt(TX[1],Z,()=>cp(it.u)));
cd.append(bx,ac);gr.append(cd);
});
}
render();D.body.append(ov);
})();
