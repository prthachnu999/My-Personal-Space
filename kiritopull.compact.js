(function(){
const D=document,L=location,ID='krt-ov',o=D.getElementById(ID);
if(o){o.remove();return;}
const API='https://kirito-media-api.kirito-studio.workers.dev',APP='https://prthachnu999.github.io/My-Personal-Space/',
AD=/doubleclick|googlesyndication|googleads|adnxs|adsterra|exoclick|juicyads|trafficjunky|popads|propeller|tsyndicate|darkadv|betup|bet\d+|ufa\w*|pgslot|sagame|sa168|sexygame|baccarat|sbobet|slot\d+|728x|468x60|320x50|970x|160x600|120x600|favicon|emoji\.php|gravatar|\/ads?\/|\/banners?\//i,
F='display:flex;',C='align-items:center;',R='border-radius:6px;',B='background:',P='position:',BB='border-bottom:1px solid #27272a;',FX=P+'fixed;inset:0;z-index:2147483647;',BD=P+'absolute;'+B+'rgba(0,0,0,.78);font:10px monospace;padding:1px 4px;border-radius:4px;',
ce=(t,s,x)=>{const e=D.createElement(t);if(s)e.style.cssText=s;if(x!=null)e.textContent=x;return e;},
bt=(x,bg,fn,ex='')=>{const b=ce('button','border:0;'+R+'padding:4px 7px;font:600 11px system-ui;color:#fff;cursor:pointer;white-space:nowrap;'+B+bg+';'+ex,x);b.onclick=fn;return b;},
cp=(t,m)=>{try{navigator.clipboard.writeText(t);if(m)alert(m);}catch{prompt('URL:',t);}};

function scan(){
const mp=new Map(),ref=L.href;
const add=(raw,fk,w,h)=>{
if(!raw||typeof raw!=='string')return;
let u=raw.trim().replace(/&amp;|\\u0026/gi,'&').replace(/\\\//g,'/');
if(!u||/^(blob:|javascript:|data:(?!image\/(?!svg)))/i.test(u))return;
if(!u.startsWith('data:')){
if(u.startsWith('//'))u='https:'+u;
else if(!/^https?:\/\//i.test(u)){try{u=new URL(u,ref).href;}catch{return;}}
}
const cl=u.split(/[?#]/)[0],ext=(cl.split('.').pop()||'').toLowerCase(),
k=fk||(/(mp4|webm|mov|m4v|m3u8)$/i.test(ext)||/\.m3u8|\/hls\//i.test(u)?'v':/(mp3|wav|m4a|aac|flac)$/i.test(ext)?'a':/(jpe?g|png|webp|gif|avif)$/i.test(ext)||u.startsWith('data:image/')?'i':0);
if(!k)return;
const it=mp.get(u);
if(!it)mp.set(u,{u,k,e:u.includes('.m3u8')?'m3u8':ext||(k==='v'?'mp4':'jpg'),w:w||0,h:h||0,ad:!u.startsWith('data:')&&AD.test(u),dk:k+'|'+(u.startsWith('data:')?u.slice(0,80):cl),s:1});
else if(w&&!it.w){it.w=w;it.h=h||0;}
};
try{performance.getEntriesByType('resource').forEach(r=>{if(/\.m3u8|\/hls\/|\.(mp4|webm)(\?|$)/i.test(r.name))add(r.name,'v');});}catch{}
D.querySelectorAll('video,source,audio').forEach(e=>{add(e.currentSrc||e.src||e.getAttribute('data-src'));add(e.poster,'i');});
D.querySelectorAll('img').forEach(e=>{
const ss=e.getAttribute('srcset')||e.getAttribute('data-srcset')||'';
if(ss){const p=ss.split(',').map(s=>s.trim().split(/\s+/)[0]).filter(Boolean);if(p.length)add(p.pop(),'i',e.naturalWidth,e.naturalHeight);}
add(e.currentSrc||e.src||e.getAttribute('data-src')||e.getAttribute('data-original')||e.getAttribute('data-lazy-src'),'i',e.naturalWidth,e.naturalHeight);
});
const rx=/(https?:)?\/\/[^\s"'<>`\\)]+?\.(?:m3u8|mp4|webm|mov|mp3|m4a|jpe?g|png|webp|gif)(?:\?[^\s"'<>`\\)]*)?/gi,ht=D.documentElement.innerHTML;
for(let m;(m=rx.exec(ht))!==null;){add(m[0]);if(mp.size>250)break;}
const ord={v:0,a:1,i:2};
return [...mp.values()].sort((a,b)=>ord[a.k]-ord[b.k]);
}

let items=scan(),kf='*',sf='*',noAd=1,dd=1;
const isBan=i=>i.w&&i.h&&((i.w>=450&&i.h<=220&&i.w/i.h>=3.2)||(i.h>=450&&i.w<=180&&i.h/i.w>=3.2)),
getVis=()=>{const sn=new Set();return items.filter(i=>{
if(kf!=='*'&&i.k!==kf)return 0;
if(noAd&&i.k==='i'&&(i.ad||isBan(i)))return 0;
if(dd){if(sn.has(i.dk))return 0;sn.add(i.dk);}
if(i.k==='i'&&sf!=='*'&&i.w&&i.h){const mx=Math.max(i.w,i.h);if((sf==='s'&&mx<120)||(sf==='m'&&mx<500)||(sf==='l'&&mx<1e3))return 0;}
return 1;
});},
dl=(it,ix)=>{
const fn='kirito_'+(ix+1)+'.'+it.e,a=D.createElement('a');
a.href=API+'/proxy?'+new URLSearchParams({url:it.u,dl:1,filename:fn,referer:L.href});
a.download=fn;a.target='_blank';D.body.append(a);a.click();a.remove();
},
toApp=v=>{
const NL=decodeURI('%0A'),pt=(D.title||'').trim(),go=u=>{if(!open(u,'_blank'))L.href=u;};
if(typeof v==='string'){go(APP+'?'+new URLSearchParams({autodl:v,title:pt})+'#downloader');return;}
if(!v.length){toApp(L.href);return;}
try{navigator.clipboard.writeText(v.join(NL));}catch{}
let sh='';for(const x of v){const n=sh?sh+NL+x:x;if(n.length>1500)break;sh=n;}
go(APP+'?'+new URLSearchParams({lite:sh,title:pt})+'#downloader');
};

const ov=ce('div',FX+B+'rgba(9,9,11,.95);color:#f4f4f5;font:12px/1.4 system-ui;'+F+'flex-direction:column;');
ov.id=ID;
const hd=ce('div',F+C+'flex-wrap:wrap;justify-content:space-between;gap:6px;padding:8px 10px;'+B+'#18181b;'+BB),
ttl=ce('div','font:700 14px system-ui;color:#38bdf8;'),
hb=ce('div',F+'gap:5px;flex-wrap:wrap;'),
b1=ce('div',F+'gap:5px;padding:6px 10px;'+B+'#111113;'+BB+'overflow-x:auto;'),
b2=ce('div',F+C+'gap:6px;padding:5px 10px;'+B+'#0d0d10;'+BB+'flex-wrap:wrap;'),
gr=ce('div','flex:1;overflow-y:auto;padding:9px;display:grid;grid-template-columns:repeat(auto-fill,minmax(138px,1fr));gap:8px;align-content:start;');
hd.append(ttl,hb);ov.append(hd,b1,b2,gr);

const lb=(it,ix)=>{
const d=ce('div',FX+B+'rgba(0,0,0,.92);'+F+C+'flex-direction:column;justify-content:center;padding:12px;gap:8px;'),
im=ce('img','max-width:94vw;max-height:76vh;object-fit:contain;'+R),br=ce('div',F+C+'gap:6px;');
im.src=it.u;if(it.w&&it.h)br.append(ce('span','color:#67e8f9;font:12px monospace;',it.w+'x'+it.h));
br.append(bt('DL','#0891b2',()=>dl(it,ix)),bt('Copy','#3f3f46',()=>cp(it.u)),bt('X','#dc2626',()=>d.remove()));
d.onclick=e=>{if(e.target===d)d.remove();};d.append(im,br);ov.append(d);
},
chk=(t,c,f)=>{const l=ce('label',F+C+'gap:3px;color:#d4d4d8;cursor:pointer;'),i=D.createElement('input');i.type='checkbox';i.checked=!!c;i.onchange=()=>f(i.checked?1:0);l.append(i,t);return l;};

function render(){
const vis=getVis(),sel=vis.filter(i=>i.s);
ttl.textContent='Kirito ('+sel.length+'/'+vis.length+')';
hb.textContent='';
hb.append(
bt('Web ZIP/HLS ('+sel.length+')','#0284c7',()=>!sel.length?toApp(L.href):sel.length===1&&sel[0].k==='v'?toApp(sel[0].u):toApp(sel.map(i=>i.u))),
bt('Scan','#3f3f46',()=>{items=scan();render();}),
bt('X','#dc2626',()=>ov.remove())
);
b1.textContent='';
[['*','All'],['v','Vid'],['a','Aud'],['i','Img']].forEach(([k,l])=>b1.append(bt(l+' '+(k==='*'?items.length:items.filter(i=>i.k===k).length),kf===k?'#ef4444':'#27272a',()=>{kf=k;render();})));
b2.textContent='';
[['*','Any'],['s','>120'],['m','>500'],['l','>1k']].forEach(([k,l])=>b2.append(bt(l,sf===k?'#0d9488':'#27272a',()=>{sf=k;render();})));
b2.append(
chk('NoAd',noAd,v=>{noAd=v;render();}),
chk('Dedup',dd,v=>{dd=v;render();}),
bt(vis.length&&sel.length===vis.length?'None':'All','#27272a',()=>{const a=vis.length&&sel.length===vis.length;vis.forEach(i=>i.s=a?0:1);render();}),
bt('Copy '+sel.length,'#27272a',()=>{if(sel.length)cp(sel.map(i=>i.u).join(decodeURI('%0A')),'Copied '+sel.length);})
);
gr.textContent='';
if(!vis.length){gr.append(ce('div','grid-column:1/-1;text-align:center;padding:30px;color:#a1a1aa;','No media — tap Web ZIP/HLS'));return;}
vis.slice(0,150).forEach((it,ix)=>{
const cd=ce('div',B+'#18181b;border:1px solid '+(it.s?'#38bdf8':'#27272a')+';'+R+'overflow:hidden;'+F+'flex-direction:column;opacity:'+(it.s?1:.55)+';'),
bx=ce('div',P+'relative;height:108px;'+B+'#09090b;'+F+C+'justify-content:center;overflow:hidden;cursor:'+(it.k==='i'?'zoom-in':'default')+';'),
dm=ce('span',BD+'bottom:3px;right:3px;color:#67e8f9;'+(it.w&&it.h?'':'display:none;'),it.w&&it.h?it.w+'x'+it.h:'');
if(it.k==='i'){
const im=ce('img','max-width:100%;max-height:100%;object-fit:contain;');im.src=it.u;im.loading='lazy';
im.onload=()=>{if(im.naturalWidth&&it.w!==im.naturalWidth){it.w=im.naturalWidth;it.h=im.naturalHeight;dm.textContent=it.w+'x'+it.h;dm.style.display='';}};
bx.onclick=()=>lb(it,ix);bx.append(im);
}else bx.append(ce('div','color:#f87171;font:700 13px system-ui;',(it.k==='v'?'VID ':'AUD ')+it.e.toUpperCase()));
const cb=D.createElement('input');cb.type='checkbox';cb.checked=!!it.s;cb.style.cssText=P+'absolute;top:4px;left:4px;width:16px;height:16px;accent-color:#38bdf8;';
cb.onclick=e=>e.stopPropagation();cb.onchange=()=>{it.s=cb.checked?1:0;render();};
bx.append(cb,ce('span',BD+'top:3px;right:3px;color:#fff;',it.e.toUpperCase()),dm);
const ac=ce('div',F+'gap:4px;padding:5px;'),hls=it.e==='m3u8'||it.u.includes('.m3u8');
ac.append(bt(hls?'HLS':'DL','#0891b2',()=>hls?toApp(it.u):dl(it,ix),'flex:1;'),bt('Copy','#3f3f46',()=>cp(it.u)));
cd.append(bx,ac);gr.append(cd);
});
}
render();D.body.append(ov);
})();
