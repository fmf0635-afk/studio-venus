(function(){
'use strict';
var $ = function(s,r){return (r||document).querySelector(s)};
var $$ = function(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))};
var DPI = 300, CM_IN = 2.54, PXCM = DPI/CM_IN, MAX_WORK = 1400;

var PALETTE = ['#ffffff','#f7f7f5','#f1f1ef','#e8e8e6','#d9d9d6','#c9ccd1','#9aa3ad','#6b7280','#3f4650','#1a1d21','#000000','#fdf6e3','#f6e7e1','#e8f0e6','#e3eef7','#e9e4f2','#fbe9ef','#d9e6f2'];

var state = {
  unit:'cm',
  sheetW:10, sheetH:15,
  photoW:4, photoH:5.5,
  marginX:0.8, marginY:1.0, gapX:0.4, gapY:0.6, strip:0.7,
  border:true,
  bg:'#ffffff',
  enhance:true,
  logo:null, logoSize:0.08, logoPos:'bl',
  dateText:'', dateFormat:'dmy', dateImg:null,
  name:'',
  photos:[], sel:-1,
  tool:null, brush:40
};
var DEF = {marginX:0.8,marginY:1.0,gapX:0.4,gapY:0.6,strip:0.7};

function clamp(v,a,b){return v<a?a:(v>b?b:v)}
function toast(msg){var t=$('#toast');t.textContent=msg;t.classList.add('show');clearTimeout(t._h);t._h=setTimeout(function(){t.classList.remove('show')},2600)}
function mkCanvas(w,h){var c=document.createElement('canvas');c.width=Math.max(1,Math.round(w));c.height=Math.max(1,Math.round(h));return c}
function hasArabic(s){return /[\u0600-\u06FF]/.test(s||'')}
function fmtNum(v){var n=Math.round(v*100)/100;return (Math.abs(n-Math.round(n))<0.005?String(Math.round(n)):String(n))}
function toCm(v){return state.unit==='inch' ? v*CM_IN : v}
function fromCm(v){return state.unit==='inch' ? v/CM_IN : v}
function unitLabel(){return state.unit==='inch'?'inch':'cm'}
function pad2(n){return (n<10?'0':'')+n}
function todayParts(){var d=new Date();return {y:d.getFullYear(),m:d.getMonth()+1,d:d.getDate()}}
function fmtDate(p,fmt){
  if(!p) return '';
  if(fmt==='ymd') return p.y+'-'+pad2(p.m)+'-'+pad2(p.d);
  if(fmt==='dmy-dash') return pad2(p.d)+'-'+pad2(p.m)+'-'+p.y;
  if(fmt==='dmy-dot') return pad2(p.d)+'.'+pad2(p.m)+'.'+p.y;
  return pad2(p.d)+'/'+pad2(p.m)+'/'+p.y;
}
function parseDate(txt){
  if(!txt) return null;
  var m = String(txt).replace(/[^\d]/g,' ').trim().split(/\s+/).filter(Boolean).map(Number);
  if(m.length!==3) return null;
  var a=m[0],b=m[1],c=m[2];
  if(a>1900) return {y:a,m:b,d:c};
  if(c>1900) return {y:c,m:b,d:a};
  if(c<100) return {y:2000+c,m:b,d:a};
  return null;
}

function loadImageFile(file){
  return new Promise(function(res,rej){
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function(){ res({img:img,url:url}); };
    img.onerror = function(){ URL.revokeObjectURL(url); rej(new Error('load failed')); };
    img.src = url;
  });
}
function drawToWork(img){
  var w=img.naturalWidth||img.width, h=img.naturalHeight||img.height;
  var sc = Math.min(1, MAX_WORK/Math.max(w,h));
  var c = mkCanvas(w*sc, h*sc);
  var ctx=c.getContext('2d');
  ctx.imageSmoothingEnabled=true; ctx.imageSmoothingQuality='high';
  ctx.drawImage(img,0,0,c.width,c.height);
  return c;
}

function enhanceCanvas(src){
  var w=src.width,h=src.height;
  var c=mkCanvas(w,h), ctx=c.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(src,0,0);
  var id=ctx.getImageData(0,0,w,h), d=id.data, n=w*h, i, v;
  var sr=0,sg=0,sb=0;
  for(i=0;i<d.length;i+=4){sr+=d[i];sg+=d[i+1];sb+=d[i+2];}
  sr/=n;sg/=n;sb/=n;
  var avg=(sr+sg+sb)/3;
  var gr=Math.pow(avg/(sr||1),0.55), gg=Math.pow(avg/(sg||1),0.55), gb=Math.pow(avg/(sb||1),0.55);
  var hist=new Uint32Array(256);
  for(i=0;i<d.length;i+=4){
    d[i]=clamp(d[i]*gr,0,255); d[i+1]=clamp(d[i+1]*gg,0,255); d[i+2]=clamp(d[i+2]*gb,0,255);
    hist[(d[i]*0.299+d[i+1]*0.587+d[i+2]*0.114)|0]++;
  }
  var lo=0,hi=255,acc=0;
  var p1=n*0.004, p99=n*0.996;
  for(v=0;v<256;v++){acc+=hist[v]; if(acc>=p1){lo=v;break;}}
  acc=0;
  for(v=0;v<256;v++){acc+=hist[v]; if(acc>=p99){hi=v;break;}}
  if(hi-lo<30){lo=0;hi=255;}
  var scale=255/(hi-lo), lut=new Uint8ClampedArray(256);
  for(v=0;v<256;v++) lut[v]=clamp((v-lo)*scale,0,255);
  for(i=0;i<d.length;i+=4){d[i]=lut[d[i]];d[i+1]=lut[d[i+1]];d[i+2]=lut[d[i+2]];}
  ctx.putImageData(id,0,0);
  return c;
}

function rebuildBase(ph){
  var src = ph.work;
  if(state.enhance){ ph.base = enhanceCanvas(src); }
  else { var c=mkCanvas(src.width,src.height); c.getContext('2d').drawImage(src,0,0); ph.base=c; }
  rebuildComp(ph);
}
function rebuildComp(ph){
  var b=ph.base;
  var c=mkCanvas(b.width,b.height), ctx=c.getContext('2d');
  ctx.drawImage(b,0,0);
  if(ph.mask){
    var k=Math.max(1,Math.round(Math.min(b.width,b.height)/900));
    ctx.globalCompositeOperation='destination-in';
    try{ ctx.filter='blur(0.7px)'; }catch(e){}
    ctx.drawImage(ph.mask,k,k,Math.max(1,b.width-2*k),Math.max(1,b.height-2*k));
    try{ ctx.filter='none'; }catch(e){}
    ctx.globalCompositeOperation='source-over';
  }
  ph.comp=c;
  if(ph.serverId) saveMask(ph);
}
function newPhoto(img){
  var work=drawToWork(img);
  var ph={work:work, base:null, comp:null, mask:null, crop:{zoom:1,cx:0.5,cy:0.5}, undo:[]};
  rebuildBase(ph);
  return ph;
}

function ensureMask(ph){
  if(ph.mask) return ph.mask;
  var m=mkCanvas(ph.base.width, ph.base.height);
  var ctx=m.getContext('2d');
  ctx.fillStyle='#fff'; ctx.fillRect(0,0,m.width,m.height);
  ph.mask=m;
  return m;
}
function pushUndo(ph){
  if(!ph.mask) return;
  ph.undo.push(ph.mask);
  if(ph.undo.length>5) ph.undo.shift();
}

var _seg=null, _segPromise=null;
function loadSegmenter(){
  if(_seg) return Promise.resolve(_seg);
  if(_segPromise) return _segPromise;
  _segPromise = (async function(){
    var V='0.10.14';
    var vision = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@'+V+'/vision_bundle.mjs');
    var fileset = await vision.FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@'+V+'/wasm');
    var opts = {
      baseOptions:{ modelAssetPath:'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite', delegate:'GPU' },
      runningMode:'IMAGE', outputCategoryMask:true, outputConfidenceMasks:false
    };
    try{ _seg = await vision.ImageSegmenter.createFromOptions(fileset,opts); }
    catch(e){ opts.baseOptions.delegate='CPU'; _seg = await vision.ImageSegmenter.createFromOptions(fileset,opts); }
    return _seg;
  })().catch(function(e){ _segPromise=null; throw e; });
  return _segPromise;
}
async function autoCutout(ph){
  var seg = await loadSegmenter();
  var res = seg.segment(ph.base);
  var cm = res.categoryMask;
  var arr = cm.getAsUint8Array();
  var mw = cm.width, mh = cm.height;
  var tmp = mkCanvas(mw,mh), tctx=tmp.getContext('2d');
  var id = tctx.createImageData(mw,mh), d=id.data, i;
  for(i=0;i<mw*mh;i++){ d[i*4]=255;d[i*4+1]=255;d[i*4+2]=255;d[i*4+3]= arr[i]>0 ? 255 : 0; }
  tctx.putImageData(id,0,0);
  var out = mkCanvas(ph.base.width, ph.base.height), octx=out.getContext('2d');
  octx.imageSmoothingEnabled=true; octx.imageSmoothingQuality='high';
  octx.drawImage(tmp,0,0,out.width,out.height);
  try{ res.close && res.close(); }catch(e){}
  try{ cm.close && cm.close(); }catch(e){}
  return out;
}

function floodMask(ph, seedX, seedY, tol){
  var b=ph.base, w=b.width, h=b.height;
  var d=b.getContext('2d',{willReadFrequently:true}).getImageData(0,0,w,h).data;
  var rr,gg,bb;
  if(seedX==null){
    var cnt=0; rr=0;gg=0;bb=0;
    [[0,0],[Math.max(0,w-6),0],[0,Math.max(0,h-6)],[Math.max(0,w-6),Math.max(0,h-6)]].forEach(function(p){
      for(var yy=0;yy<6;yy++){ for(var xx=0;xx<6;xx++){
        var cx=Math.min(w-1,p[0]+xx), cy=Math.min(h-1,p[1]+yy);
        var i=(cy*w+cx)*4; rr+=d[i];gg+=d[i+1];bb+=d[i+2];cnt++;
      }}
    });
    rr/=cnt;gg/=cnt;bb/=cnt;
  } else {
    var si=(clamp(seedY,0,h-1)*w+clamp(seedX,0,w-1))*4;
    rr=d[si];gg=d[si+1];bb=d[si+2];
  }
  var tol2=tol*tol*3;
  var visited=new Uint8Array(w*h);
  var stack=new Int32Array(w*h);
  var sp=0;
  function push(x,y){
    if(x<0||y<0||x>=w||y>=h) return;
    var p=y*w+x; if(visited[p]) return;
    var i=p*4, dr=d[i]-rr, dg=d[i+1]-gg, db=d[i+2]-bb;
    if(dr*dr+dg*dg+db*db>tol2) return;
    visited[p]=1; stack[sp++]=p;
  }
  if(seedX==null){
    for(var x=0;x<w;x++){ push(x,0); push(x,h-1); }
    for(var y=0;y<h;y++){ push(0,y); push(w-1,y); }
  } else {
    push(clamp(seedX,0,w-1), clamp(seedY,0,h-1));
  }
  while(sp>0){
    var p2=stack[--sp], px=p2%w, py=(p2/w)|0;
    push(px+1,py); push(px-1,py); push(px,py+1); push(px,py-1);
  }
  var m=mkCanvas(w,h), ctx=m.getContext('2d');
  var out=ctx.createImageData(w,h), o=out.data, k;
  for(k=0;k<w*h;k++){ o[k*4]=255;o[k*4+1]=255;o[k*4+2]=255;o[k*4+3]= visited[k]?0:255; }
  ctx.putImageData(out,0,0);
  return m;
}

function paintMask(ph, x, y, radius, keep){
  var m=ph.mask; if(!m) return;
  var ctx=m.getContext('2d');
  var g=ctx.createRadialGradient(x,y,radius*0.55,x,y,radius);
  g.addColorStop(0,'rgba(255,255,255,1)');
  g.addColorStop(1,'rgba(255,255,255,0)');
  ctx.save();
  ctx.globalCompositeOperation = keep ? 'source-over' : 'destination-out';
  ctx.fillStyle=g;
  ctx.beginPath(); ctx.arc(x,y,radius,0,Math.PI*2); ctx.fill();
  ctx.restore();
}

var FONT = 'system-ui,-apple-system,"Segoe UI",Tahoma,"Noto Naskh Arabic","Noto Sans Arabic",Arial,sans-serif';

function srcRect(ph, ar){
  var b=ph.comp||ph.base, bw=b.width, bh=b.height, z=ph.crop.zoom||1;
  var sw, sh;
  if(bw/bh > ar){ sh=bh/z; sw=sh*ar; } else { sw=bw/z; sh=sw/ar; }
  sw=Math.min(sw,bw); sh=Math.min(sh,bh);
  var sx=ph.crop.cx*bw-sw/2, sy=ph.crop.cy*bh-sh/2;
  sx=clamp(sx,0,bw-sw); sy=clamp(sy,0,bh-sh);
  return {sx:sx,sy:sy,sw:sw,sh:sh};
}

function layout(){
  var SW=state.sheetW, SH=state.sheetH;
  var mX=state.marginX, mY=state.marginY, gX=state.gapX, gY=state.gapY;
  var pwC=state.photoW, phC=state.photoH, stripC=state.strip;
  var nameOn=!!(state.name&&state.name.trim());
  var datePx=clamp(stripC*PXCM*0.27, 18, 400);
  var namePx=Math.max(20, datePx*1.18);
  var needPx=datePx*1.12+(nameOn?namePx*1.25:0)+stripC*PXCM*0.05;
  var extraCm=Math.max(0, needPx-stripC*PXCM)/PXCM;
  stripC=stripC+extraCm;
  var rows=1, mYUsed=mY;
  for(var it=0;it<4;it++){
    mYUsed=Math.max(0, mY-(extraCm*rows)/2);
    rows=Math.floor((SH-2*mYUsed+gY)/(phC+stripC+gY)+1e-6);
  }
  mYUsed=Math.max(0, mY-(extraCm*Math.max(1,rows))/2);
  var cols=Math.floor((SW-2*mX+gX)/(pwC+gX)+1e-6);
  rows=Math.floor((SH-2*mYUsed+gY)/(phC+stripC+gY)+1e-6);
  cols=Math.max(0,cols); rows=Math.max(0,rows);
  var usedW=cols*pwC+Math.max(0,cols-1)*gX;
  var usedH=rows*(phC+stripC)+Math.max(0,rows-1)*gY;
  var offX=(SW-usedW)/2, offY=(SH-usedH)/2;
  var W=Math.round(SW*PXCM), H=Math.round(SH*PXCM);
  var k=W/(SW*PXCM);
  return {W:W,H:H,pw:pwC*PXCM*k,ph:phC*PXCM*k,strip:stripC*PXCM*k,
    gx:gX*PXCM*k,gy:gY*PXCM*k,cols:cols,rows:rows,
    datePx:datePx*k,namePx:namePx*k,offX:offX*PXCM*k,offY:offY*PXCM*k,
    usedW:usedW*PXCM*k,usedH:usedH*PXCM*k,cmW:SW,cmH:SH,
    fits:(cols>=1&&rows>=1),cells:Math.max(0,cols)*Math.max(0,rows)};
}

function fitText(ctx, text, maxW, startPx, weight, minPx){
  var px=startPx;
  while(px>(minPx||10)){
    ctx.font=weight+' '+px.toFixed(1)+'px '+FONT;
    if(ctx.measureText(text).width<=maxW) break;
    px*=0.94;
  }
  ctx.font=weight+' '+px.toFixed(1)+'px '+FONT;
  return px;
}

function drawLogo(ctx, x, y, L){
  var im=state.logo; if(!im) return;
  var box=L.pw*state.logoSize;
  var ar=(im.width||1)/(im.height||1);
  var bw=box, bh=box;
  if(ar>1) bh=box/ar; else bw=box*ar;
  var m=L.pw*0.014;
  var lx;
  if(state.logoPos==='br') lx=x+L.pw-m-bw;
  else if(state.logoPos==='bc') lx=x+(L.pw-bw)/2;
  else lx=x+m;
  var ly=y+L.ph-m-bh;
  ctx.drawImage(im, lx, ly, bw, bh);
}

function drawCaption(ctx, x, top, L){
  var w=L.pw;
  var dateStr=fmtDate(parseDate(state.dateText), state.dateFormat);
  var nameOn=!!(state.name&&state.name.trim());
  var blockH=L.datePx*1.02+(nameOn?L.namePx*1.18:0);
  var y=top+Math.max(0,(L.strip-blockH)/2)+L.datePx*0.9;
  ctx.save();
  ctx.textAlign='center'; ctx.textBaseline='alphabetic';
  var cx=x+w/2;
  if(state.dateImg){
    var im=state.dateImg;
    var h=L.datePx*0.95, ww=h*(im.width/im.height);
    if(ww>w*0.9){ ww=w*0.9; h=ww*(im.height/im.width); }
    ctx.drawImage(im, cx-ww/2, top+Math.max(0,(L.strip-blockH)/2), ww, h);
  } else if(dateStr){
    fitText(ctx, dateStr, w*0.94, L.datePx, '400', 10);
    ctx.fillStyle='#111111';
    ctx.fillText(dateStr, cx, y);
  }
  if(nameOn){
    var nm=state.name.trim();
    fitText(ctx, nm, w*0.92, L.namePx, '500', 10);
    ctx.fillStyle='#111111';
    ctx.fillText(nm, cx, y+L.namePx*1.12);
  }
  ctx.restore();
}

function drawCell(ctx, ph, x, y, L){
  ctx.save();
  ctx.fillStyle=state.bg||'#ffffff';
  ctx.fillRect(x,y,L.pw,L.ph);
  if(ph){
    var s=srcRect(ph, L.pw/L.ph);
    ctx.imageSmoothingEnabled=true; ctx.imageSmoothingQuality='high';
    ctx.drawImage(ph.comp, s.sx,s.sy,s.sw,s.sh, x,y,L.pw,L.ph);
  }
  if(state.border){
    var lw=Math.max(1, L.pw*0.0035);
    ctx.strokeStyle='#ffffff'; ctx.lineWidth=lw;
    ctx.strokeRect(x+lw/2, y+lw/2, L.pw-lw, L.ph-lw);
  }
  if(state.logo) drawLogo(ctx,x,y,L);
  drawCaption(ctx, x, y+L.ph, L);
  ctx.restore();
}

function drawSheet(ctx, L){
  ctx.save();
  ctx.fillStyle='#ffffff';
  ctx.fillRect(0,0,L.W,L.H);
  var n=state.photos.length, cell=0;
  for(var r=0;r<L.rows;r++){
    for(var c=0;c<L.cols;c++){
      var x=L.offX+c*(L.pw+L.gx);
      var y=L.offY+r*(L.ph+L.strip+L.gy);
      drawCell(ctx, n? state.photos[cell%n] : null, x, y, L);
      cell++;
    }
  }
  ctx.restore();
}

var _raf=null;
function scheduleRender(){ if(_raf) return; _raf=requestAnimationFrame(function(){_raf=null; renderAll();}); }

function renderPreview(){
  var L=layout();
  var cv=$('#sheetPreview'), ctx=cv.getContext('2d');
  if(cv.width!==L.W||cv.height!==L.H){ cv.width=L.W; cv.height=L.H; }
  ctx.setTransform(1,0,0,1,0,0);
  ctx.clearRect(0,0,L.W,L.H);
  drawSheet(ctx,L);
  var badge=$('#sheetBadge');
  badge.textContent=fmtNum(state.sheetW)+' × '+fmtNum(state.sheetH)+' '+unitLabel();
  var px=$('#pxDims');
  px.textContent=L.W+' × '+L.H+' px';
  var m1=$('#previewMeta'), m2=$('#previewMeta2');
  m1.textContent=state.photos.length? ('عدد الصور على الورقة: '+L.cells+' ('+L.cols+'×'+L.rows+')') : 'أضف صورة للبدء';
  m2.textContent='300 dpi · '+fmtNum(state.photoW)+'×'+fmtNum(state.photoH)+' '+unitLabel();
  var fit=$('#fitBadge'), note=$('#fitNote');
  if(!state.photos.length){
    fit.textContent='بانتظار صورة'; fit.className='badge';
    note.className='note'; note.textContent='اختر صورة أولًا. الورقة افتراضيًا 10×15 cm وعليها 4 صور 4×5.5 cm.';
  } else if(!L.fits){
    fit.textContent='لا تتّسع'; fit.className='badge warn';
    note.className='note warn';
    note.textContent='المقاس المطلوب ('+fmtNum(state.photoW)+'×'+fmtNum(state.photoH)+' '+unitLabel()+') أكبر من الورقة. صغّر الصورة أو كبّر الورقة — التطبيق لا يصغّر مقاسك تلقائيًا.';
  } else {
    fit.textContent=L.cells+' صورة'; fit.className='badge ok';
    note.className='note ok';
    note.textContent='الورقة تتّسع لـ '+L.cells+' صورة ('+L.cols+' أعمدة × '+L.rows+' صفوف).';
  }
  var dis=!L.fits||!state.photos.length;
  ['#btnPng','#btnPdf','#btnPngBar','#btnPdfBar'].forEach(function(s){ $(s).disabled=dis; });
}

function renderEdit(){
  var ph=state.photos[state.sel];
  var card=$('#editorCard');
  if(!ph){ card.hidden=true; return; }
  card.hidden=false;
  var cv=$('#editCanvas'), stage=$('#editStage');
  var maxW=Math.min(stage.clientWidth-24||320, 420);
  var ar=state.photoW/state.photoH;
  var w=maxW, h=w/ar;
  var maxH=Math.max(260, Math.min(window.innerHeight*0.5, 520));
  if(h>maxH){ h=maxH; w=h*ar; }
  var dpr=Math.min(window.devicePixelRatio||1, 2);
  cv.style.width=w+'px'; cv.style.height=h+'px';
  cv.width=Math.round(w*dpr); cv.height=Math.round(h*dpr);
  var ctx=cv.getContext('2d');
  ctx.setTransform(1,0,0,1,0,0);
  ctx.clearRect(0,0,cv.width,cv.height);
  ctx.fillStyle=state.bg||'#ffffff'; ctx.fillRect(0,0,cv.width,cv.height);
  var s=srcRect(ph, ar);
  ctx.imageSmoothingEnabled=true; ctx.imageSmoothingQuality='high';
  ctx.drawImage(ph.comp, s.sx,s.sy,s.sw,s.sh, 0,0,cv.width,cv.height);
  cv.dataset.dpr=dpr;
  if(ph.serverId) saveEdit(ph);
  cv.classList.toggle('brush', !!state.tool && state.tool!=='wand');
  $('#zoomRange').value=ph.crop.zoom;
  $('#editBadge').textContent=(state.sel+1)+' / '+state.photos.length;
  $('#cutBadge').textContent=ph.mask?'مفرّغة':'أصلية';
  $('#cutBadge').className='badge'+(ph.mask?' ok':'');
}

function renderAll(){ renderPreview(); renderEdit(); persistSettings(); }

/* ---------- export ---------- */
var CRC_T=null;
function crc32(bytes){
  if(!CRC_T){ CRC_T=new Uint32Array(256); for(var n=0;n<256;n++){ var c=n; for(var k=0;k<8;k++){ c = (c&1)? (0xEDB88320^(c>>>1)) : (c>>>1); } CRC_T[n]=c>>>0; } }
  var crc=0xFFFFFFFF;
  for(var i=0;i<bytes.length;i++){ crc = CRC_T[(crc^bytes[i])&0xFF]^(crc>>>8); }
  return (crc^0xFFFFFFFF)>>>0;
}
function addPhys(buf, dpi){
  var arr=new Uint8Array(buf);
  var head=arr.subarray(0, Math.min(arr.length, 200));
  var s=''; for(var i=0;i<head.length;i++) s+=String.fromCharCode(head[i]);
  if(s.indexOf('pHYs')>=0) return arr;
  var ppm=Math.round(dpi/0.0254);
  var chunk=new Uint8Array(21);
  var dv=new DataView(chunk.buffer);
  dv.setUint32(0,9);
  chunk[4]=0x70; chunk[5]=0x48; chunk[6]=0x59; chunk[7]=0x73;
  dv.setUint32(8,ppm); dv.setUint32(12,ppm); chunk[16]=1;
  dv.setUint32(17, crc32(chunk.subarray(4,17)));
  var out=new Uint8Array(arr.length+21);
  out.set(arr.subarray(0,33),0);
  out.set(chunk,33);
  out.set(arr.subarray(33),54);
  return out;
}
function buildPdf(jpegBytes, wPt, hPt, wPx, hPx){
  var enc=new TextEncoder();
  var parts=[], offsets={}, pos=0;
  function push(b){ parts.push(b); pos+=b.length; }
  function str(x){ return enc.encode(x); }
  push(str('%PDF-1.4\n'));
  push(new Uint8Array([0x25,0xE2,0xE3,0xCF,0xD3,0x0A]));
  function obj(n, head, tail){
    offsets[n]=pos;
    push(str(n+' 0 obj\n'));
    if(head) push(head);
    if(tail) push(tail);
    push(str('\nendobj\n'));
  }
  var content='q\n'+wPt.toFixed(4)+' 0 0 '+hPt.toFixed(4)+' 0 0 cm\n/Im0 Do\nQ\n';
  var cb=str(content);
  obj(1, str('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, str('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'));
  obj(3, str('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+wPt.toFixed(4)+' '+hPt.toFixed(4)+'] /TrimBox [0 0 '+wPt.toFixed(4)+' '+hPt.toFixed(4)+'] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>'));
  offsets[4]=pos;
  push(str('4 0 obj\n<< /Length '+cb.length+' >>\nstream\n'));
  push(cb);
  push(str('\nendstream\nendobj\n'));
  offsets[5]=pos;
  push(str('5 0 obj\n<< /Type /XObject /Subtype /Image /Width '+wPx+' /Height '+hPx+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+jpegBytes.length+' >>\nstream\n'));
  push(jpegBytes);
  push(str('\nendstream\nendobj\n'));
  var xrefPos=pos;
  var xref='xref\n0 6\n0000000000 65535 f \n';
  for(var i=1;i<=5;i++){ var o=String(offsets[i]); while(o.length<10) o='0'+o; xref+=o+' 00000 n \n'; }
  push(str(xref));
  push(str('trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xrefPos+'\n%%EOF\n'));
  return new Blob(parts,{type:'application/pdf'});
}
function download(blob, filename){
  var url=URL.createObjectURL(blob);
  var a=document.createElement('a');
  a.href=url; a.download=filename; a.rel='noopener';
  document.body.appendChild(a); a.click();
  setTimeout(function(){ document.body.removeChild(a); URL.revokeObjectURL(url); }, 4000);
}
function baseName(){
  var d=new Date();
  return 'studio-'+fmtNum(state.sheetW)+'x'+fmtNum(state.sheetH)+'-'+d.getFullYear()+pad2(d.getMonth()+1)+pad2(d.getDate());
}
function exportCanvas(){
  var L=layout();
  var c=mkCanvas(L.W,L.H);
  drawSheet(c.getContext('2d'),L);
  return {canvas:c,L:L};
}
function exportPNG(){
  if(!state.photos.length) return;
  var L=layout(); if(!L.fits){ toast('المقاس لا يتّسع على الورقة'); return; }
  var e=exportCanvas();
  return new Promise(function(res){
    e.canvas.toBlob(function(blob){
      blob.arrayBuffer().then(function(buf){
        var out=addPhys(buf,300);
        download(new Blob([out],{type:'image/png'}), baseName()+'.png');
        saveSheetToServer(new Blob([out],{type:'image/png'}),'png',baseName());
        window.__studio.lastExport={kind:'png',w:e.canvas.width,h:e.canvas.height,bytes:out.length,cells:e.L.cells,cols:e.L.cols,rows:e.L.rows,dpi:300};
        res(window.__studio.lastExport);
      });
    },'image/png');
  });
}
function exportPDF(){
  if(!state.photos.length) return;
  var L=layout(); if(!L.fits){ toast('المقاس لا يتّسع على الورقة'); return; }
  var e=exportCanvas();
  return new Promise(function(res){
    e.canvas.toBlob(function(blob){
      blob.arrayBuffer().then(function(buf){
        var bytes=new Uint8Array(buf);
        var wPt=state.sheetW*72/CM_IN, hPt=state.sheetH*72/CM_IN;
        var pdf=buildPdf(bytes,wPt,hPt,e.canvas.width,e.canvas.height);
        download(pdf, baseName()+'.pdf');
        saveSheetToServer(pdf,'pdf',baseName());
        window.__studio.lastExport={kind:'pdf',pageWmm:Math.round(state.sheetW*10),pageHmm:Math.round(state.sheetH*10),bytes:pdf.size,cells:e.L.cells,cols:e.L.cols,rows:e.L.rows,px:[e.canvas.width,e.canvas.height]};
        res(window.__studio.lastExport);
      });
    },'image/jpeg',0.95);
  });
}

/* ---------- photos ---------- */
function thumbFor(ph){
  var c=mkCanvas(150,190), ctx=c.getContext('2d');
  ctx.fillStyle='#e2e8f0'; ctx.fillRect(0,0,150,190);
  var ar=state.photoW/state.photoH, s=srcRect(ph,ar);
  ctx.drawImage(ph.comp, s.sx,s.sy,s.sw,s.sh, 0,0,150,190);
  return c.toDataURL('image/jpeg',0.7);
}
function renderThumbs(){
  var box=$('#thumbs');
  box.innerHTML='';
  if(!state.photos.length){ box.hidden=true; $('#photoCount').textContent='لا صور'; $('#photosHint').hidden=false; return; }
  box.hidden=false;
  $('#photoCount').textContent=state.photos.length+(state.photos.length===1?' صورة':' صور');
  state.photos.forEach(function(ph,i){
    var d=document.createElement('div');
    d.className='thumb'; d.setAttribute('role','button'); d.tabIndex=0;
    d.setAttribute('aria-selected', i===state.sel?'true':'false');
    d.setAttribute('aria-label','صورة '+(i+1));
    var im=document.createElement('img'); im.src=ph.thumb; im.alt='';
    var x=document.createElement('button'); x.type='button'; x.className='x'; x.textContent='×';
    x.setAttribute('aria-label','حذف الصورة '+(i+1));
    x.addEventListener('click', function(ev){
      ev.stopPropagation();
      var gone=state.photos[i];
      if(gone) deletePhotoOnServer(gone);
      state.photos.splice(i,1);
      if(state.sel>=state.photos.length) state.sel=state.photos.length-1;
      renderThumbs(); renderAll();
    });
    d.appendChild(im); d.appendChild(x);
    d.addEventListener('click', function(){ state.sel=i; renderThumbs(); renderAll(); });
    d.addEventListener('keydown', function(ev){ if(ev.key==='Enter'||ev.key===' '){ ev.preventDefault(); state.sel=i; renderThumbs(); renderAll(); } });
    box.appendChild(d);
  });
}

async function addFiles(files){
  var list=Array.prototype.slice.call(files||[]).filter(function(f){ return /^image\//.test(f.type); });
  if(!list.length){ toast('اختر ملفات صور'); return; }
  for(var i=0;i<list.length;i++){
    var file=list[i];
    try{
      var r=await loadImageFile(file);
      var ph=newPhoto(r.img);
      ph.thumb=thumbFor(ph);
      state.photos.push(ph);
      state.sel=state.photos.length-1;
      renderThumbs(); renderAll();
      if(SERVER.on){
        try{
          var up=await uploadPhoto(file);
          ph.serverId=up.id;
          saveEdit(ph); saveMask(ph);
        }catch(e){ toast('حُفظت الصورة محليًا فقط — تعذّر حفظها في مكتبة الاستوديو'); }
      }
    }catch(err){ toast('تعذّر تحميل إحدى الصور'); }
  }
  state.sel=state.photos.length-1;
  renderThumbs(); renderAll();
}

/* ---------- editor interactions ---------- */
var drag=null, painting=false;
function editPoint(ev, cv){
  var rect=cv.getBoundingClientRect();
  return {x:(ev.clientX-rect.left)/rect.width, y:(ev.clientY-rect.top)/rect.height, rect:rect};
}
function paintAt(ev){
  var ph=state.photos[state.sel]; if(!ph||!ph.mask) return;
  var cv=$('#editCanvas');
  var p=editPoint(ev,cv);
  var ar=state.photoW/state.photoH;
  var s=srcRect(ph,ar);
  var mx=s.sx+p.x*s.sw, my=s.sy+p.y*s.sh;
  var scale=ph.mask.width/ph.comp.width;
  var rad=Math.max(4, state.brush*(s.sw/p.rect.width)*scale);
  paintMask(ph, mx*scale, my*scale, rad, state.tool==='restore');
  rebuildComp(ph);
  renderEdit(); renderPreview();
}
function wandAt(ev){
  var ph=state.photos[state.sel]; if(!ph) return;
  var cv=$('#editCanvas');
  var p=editPoint(ev,cv);
  var ar=state.photoW/state.photoH;
  var s=srcRect(ph,ar);
  var bx=Math.round((s.sx+p.x*s.sw)/ph.comp.width*ph.base.width);
  var by=Math.round((s.sy+p.y*s.sh)/ph.comp.height*ph.base.height);
  pushUndo(ph);
  ph.mask=floodMask(ph, bx, by, 46);
  rebuildComp(ph);
  renderAll(); toast('تم حذف المنطقة الملوّنة المشابهة');
}

function wireEditor(){
  var cv=$('#editCanvas');
  cv.addEventListener('pointerdown', function(ev){
    var ph=state.photos[state.sel]; if(!ph) return;
    ev.preventDefault();
    if(state.tool==='wand'){ wandAt(ev); return; }
    if(state.tool==='erase'||state.tool==='restore'){
      if(!ph.mask){ ensureMask(ph); pushUndo(ph); }
      else pushUndo(ph);
      painting=true; cv.setPointerCapture(ev.pointerId); paintAt(ev); return;
    }
    drag={x:ev.clientX,y:ev.clientY};
    cv.setPointerCapture(ev.pointerId);
  });
  cv.addEventListener('pointermove', function(ev){
    var ph=state.photos[state.sel]; if(!ph) return;
    if(painting){ ev.preventDefault(); paintAt(ev); return; }
    if(!drag) return;
    var dx=ev.clientX-drag.x, dy=ev.clientY-drag.y;
    drag={x:ev.clientX,y:ev.clientY};
    var ar=state.photoW/state.photoH, s=srcRect(ph,ar);
    var rect=cv.getBoundingClientRect();
    var sx=s.sx-dx*(s.sw/rect.width), sy=s.sy-dy*(s.sh/rect.height);
    ph.crop.cx=clamp((sx+s.sw/2)/ph.comp.width,0,1);
    ph.crop.cy=clamp((sy+s.sh/2)/ph.comp.height,0,1);
    renderEdit(); scheduleRender();
  });
  function end(){ drag=null; painting=false; }
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('pointerleave', function(){ if(painting) painting=false; });

  $('#zoomRange').addEventListener('input', function(){
    var ph=state.photos[state.sel]; if(!ph) return;
    ph.crop.zoom=parseFloat(this.value); renderEdit(); scheduleRender();
  });
  $('#enhanceToggle').addEventListener('change', function(){
    state.enhance=this.checked;
    state.photos.forEach(rebuildBase);
    renderThumbs(); renderAll();
  });
  $('#brushRange').addEventListener('input', function(){ state.brush=parseInt(this.value,10); $('#brushVal').textContent=state.brush; });
  $$('#toolSeg button').forEach(function(b){
    b.addEventListener('click', function(){
      var t=b.getAttribute('data-tool');
      state.tool = (state.tool===t)? null : t;
      $$('#toolSeg button').forEach(function(o){ o.setAttribute('aria-pressed', o.getAttribute('data-tool')===state.tool?'true':'false'); });
      renderEdit();
      $('#stageCap').textContent = state.tool==='wand' ? 'المس الخلفية لإزالتها.'
        : state.tool==='erase' ? 'امسح بإصبعك ما تريد إزالته.'
        : state.tool==='restore' ? 'أعِد ما مسحته بالخطأ.' : 'اسحب الصورة بإصبعك لتحريكها داخل الإطار.';
    });
  });
  $('#btnAutoCut').addEventListener('click', async function(){
    var ph=state.photos[state.sel]; if(!ph) return;
    var st=$('#cutStatus');
    st.textContent='جارٍ التفريغ…'; st.className='chip busy';
    this.disabled=true;
    try{
      var m=await Promise.race([autoCutout(ph), new Promise(function(_,rej){ setTimeout(function(){ rej(new Error('timeout')); },30000); })]);
      pushUndo(ph); ph.mask=m; rebuildComp(ph);
      st.textContent='تم التفريغ التلقائي'; st.className='chip ok';
      renderAll(); toast('تم التفريغ — عدّل بالفرشاة إن لزم');
    }catch(e){
      st.textContent='التفريغ التلقائي غير متاح على هذا الجهاز'; st.className='chip warn';
      toast('استخدم «حذف خلفية سادة» أو الفرشاة');
    }finally{ this.disabled=false; }
  });
  $('#btnPlainCut').addEventListener('click', function(){
    var ph=state.photos[state.sel]; if(!ph) return;
    pushUndo(ph);
    ph.mask=floodMask(ph,null,null,58);
    rebuildComp(ph);
    $('#cutStatus').textContent='حُذفت الخلفية السادة'; $('#cutStatus').className='chip ok';
    renderAll();
  });
  $('#btnUndo').addEventListener('click', function(){
    var ph=state.photos[state.sel]; if(!ph||!ph.undo.length) return;
    ph.mask=ph.undo.pop()||null; rebuildComp(ph); renderAll();
  });
  $('#btnResetMask').addEventListener('click', function(){
    var ph=state.photos[state.sel]; if(!ph) return;
    ph.mask=null; ph.undo=[]; rebuildComp(ph);
    $('#cutStatus').textContent='لم يُشغَّل'; $('#cutStatus').className='chip';
    renderAll();
  });
  $('#btnResetEdit').addEventListener('click', function(){
    var ph=state.photos[state.sel]; if(!ph) return;
    ph.mask=null; ph.undo=[]; ph.crop={zoom:1,cx:0.5,cy:0.5};
    rebuildBase(ph);
    $('#cutStatus').textContent='لم يُشغَّل'; $('#cutStatus').className='chip';
    renderAll();
  });
}

/* ---------- background swatches ---------- */
function buildSwatches(){
  var box=$('#swatches');
  box.innerHTML='';
  PALETTE.forEach(function(col){
    var b=document.createElement('button');
    b.type='button'; b.className='sw'; b.style.background=col;
    b.setAttribute('data-col',col);
    b.setAttribute('aria-label','خلفية '+col);
    b.setAttribute('aria-pressed', state.bg.toLowerCase()===col.toLowerCase()?'true':'false');
    b.addEventListener('click', function(){
      state.bg=col;
      $$('#swatches .sw').forEach(function(o){ o.setAttribute('aria-pressed', o.getAttribute('data-col')===col?'true':'false'); });
      $('#bgHex').value=col.toUpperCase();
      $('#bgCustom').value=col;
      renderAll();
    });
    box.appendChild(b);
  });
}

/* ---------- logo / date / name ---------- */
function wireIdentity(){
  $('#logoInput').addEventListener('change', async function(){
    var f=this.files&&this.files[0]; this.value='';
    if(!f) return;
    try{
      var r=await loadImageFile(f);
      state.logo=r.img;
      if(SERVER.on){ fetch('api/logo',{method:'POST',headers:{'Content-Type':f.type||'image/png'},body:f}).catch(function(){}); }
      $('#logoPreview').src=r.url;
      $('#logoBox').hidden=false;
      $('#logoClear').hidden=false;
      renderAll(); toast('تم رفع الشعار');
    }catch(e){ toast('تعذّر تحميل الشعار'); }
  });
  $('#logoClear').addEventListener('click', function(){
    state.logo=null; $('#logoBox').hidden=true; this.hidden=true; $('#logoPreview').removeAttribute('src');
    if(SERVER.on){ fetch('api/logo',{method:'DELETE'}).catch(function(){}); }
    renderAll();
  });
  $('#logoSize').addEventListener('input', function(){
    state.logoSize=parseInt(this.value,10)/100;
    $('#logoSizeVal').textContent=this.value;
    renderAll();
  });
  $$('#logoPosSeg button').forEach(function(b){
    b.addEventListener('click', function(){
      state.logoPos=b.getAttribute('data-pos');
      $$('#logoPosSeg button').forEach(function(o){ o.setAttribute('aria-pressed', o===b?'true':'false'); });
      renderAll();
    });
  });

  $('#dateInput').addEventListener('input', function(){ state.dateText=this.value; scheduleRender(); });
  $('#dateFormat').addEventListener('change', function(){ state.dateFormat=this.value; renderAll(); });
  $('#dateImgInput').addEventListener('change', async function(){
    var f=this.files&&this.files[0]; this.value='';
    if(!f) return;
    try{
      var r=await loadImageFile(f);
      state.dateImg=r.img;
      $('#dateImgPreview').src=r.url;
      $('#dateImgBox').hidden=false; $('#dateImgClear').hidden=false;
      renderAll();
    }catch(e){ toast('تعذّر تحميل صورة التاريخ'); }
  });
  $('#dateImgClear').addEventListener('click', function(){
    state.dateImg=null; $('#dateImgBox').hidden=true; this.hidden=true; renderAll();
  });

  $('#btnNameOpen').addEventListener('click', function(){
    var box=$('#nameBox');
    box.hidden=false;
    $('#nameInput').value=state.name||'';
    $('#nameInput').focus();
  });
  $('#btnNameCancel').addEventListener('click', function(){ $('#nameBox').hidden=true; });
  $('#btnNameSave').addEventListener('click', function(){
    state.name=$('#nameInput').value.trim();
    $('#nameBox').hidden=true;
    updateNameState(); renderAll(); persistSettings(0);
  });
  $('#btnNameClear').addEventListener('click', function(){
    state.name=''; $('#nameInput').value=''; $('#nameBox').hidden=true;
    updateNameState(); renderAll(); persistSettings(0);
  });
  $('#nameInput').addEventListener('keydown', function(ev){ if(ev.key==='Enter'){ ev.preventDefault(); $('#btnNameSave').click(); } });
}
function updateNameState(){
  var el=$('#nameState');
  if(state.name&&state.name.trim()){ el.textContent='الاسم على الورقة: '+state.name.trim(); el.className='note ok'; }
  else { el.textContent='لا يوجد اسم على الورقة.'; el.className='hint'; }
}

/* ---------- sizes ---------- */
function syncSizeInputs(){
  var u=unitLabel();
  $$('.u').forEach(function(e){ e.textContent=u; });
  $('#photoW').value=fmtNum(fromCm(state.photoW));
  $('#photoH').value=fmtNum(fromCm(state.photoH));
  $('#sheetW').value=fmtNum(fromCm(state.sheetW));
  $('#sheetH').value=fmtNum(fromCm(state.sheetH));
  $('#marginY').value=fmtNum(fromCm(state.marginY));
  $('#marginX').value=fmtNum(fromCm(state.marginX));
  $('#gapX').value=fmtNum(fromCm(state.gapX));
  $('#gapY').value=fmtNum(fromCm(state.gapY));
  $('#strip').value=fmtNum(fromCm(state.strip));
}
function readNum(sel, key, min, max){
  var v=parseFloat($(sel).value);
  if(isNaN(v)){ return false; }
  if(v<=0){ toast('أدخل رقمًا أكبر من صفر'); return false; }
  var cm=toCm(v);
  if(max && cm>max){ toast('القيمة أكبر من المسموح'); return false; }
  if(min && cm<min){ toast('القيمة أصغر من المسموح'); return false; }
  state[key]=cm;
  return true;
}
function wireSizes(){
  $$('#unitSeg button').forEach(function(b){
    b.addEventListener('click', function(){
      state.unit=b.getAttribute('data-unit');
      $$('#unitSeg button').forEach(function(o){ o.setAttribute('aria-pressed', o===b?'true':'false'); });
      syncSizeInputs(); renderAll();
    });
  });
  $('#photoW').addEventListener('change', function(){ if(readNum('#photoW','photoW',0.3,40)){ syncSizeInputs(); renderAll(); renderThumbs(); } });
  $('#photoH').addEventListener('change', function(){ if(readNum('#photoH','photoH',0.3,40)){ syncSizeInputs(); renderAll(); renderThumbs(); } });
  $('#sheetW').addEventListener('change', function(){ if(readNum('#sheetW','sheetW',5,60)){ syncSizeInputs(); renderAll(); } });
  $('#sheetH').addEventListener('change', function(){ if(readNum('#sheetH','sheetH',5,60)){ syncSizeInputs(); renderAll(); } });
  $('#marginY').addEventListener('change', function(){ if(readNum('#marginY','marginY',0,10)){ syncSizeInputs(); renderAll(); } });
  $('#marginX').addEventListener('change', function(){ if(readNum('#marginX','marginX',0,10)){ syncSizeInputs(); renderAll(); } });
  $('#gapX').addEventListener('change', function(){ if(readNum('#gapX','gapX',0,10)){ syncSizeInputs(); renderAll(); } });
  $('#gapY').addEventListener('change', function(){ if(readNum('#gapY','gapY',0,10)){ syncSizeInputs(); renderAll(); } });
  $('#strip').addEventListener('change', function(){ if(readNum('#strip','strip',0.2,4)){ syncSizeInputs(); renderAll(); } });
  $('#borderToggle').addEventListener('change', function(){ state.border=this.checked; renderAll(); });
  $$('#presets button').forEach(function(b){
    b.addEventListener('click', function(){
      var p=b.getAttribute('data-preset').split('x');
      state.photoW=parseFloat(p[0]); state.photoH=parseFloat(p[1]);
      syncSizeInputs(); renderAll(); renderThumbs();
    });
  });
  $$('[data-sheet]').forEach(function(b){
    b.addEventListener('click', function(){
      var p=b.getAttribute('data-sheet').split('x');
      state.sheetW=parseFloat(p[0]); state.sheetH=parseFloat(p[1]);
      syncSizeInputs(); renderAll();
    });
  });
  $('#btnResetLayout').addEventListener('click', function(){
    state.marginX=DEF.marginX; state.marginY=DEF.marginY; state.gapX=DEF.gapX; state.gapY=DEF.gapY; state.strip=DEF.strip;
    state.sheetW=10; state.sheetH=15; state.photoW=4; state.photoH=5.5; state.border=true;
    $('#borderToggle').checked=true;
    syncSizeInputs(); renderAll(); renderThumbs();
  });
}


/* ---------- التخزين على جهاز الاستوديو ---------- */
var SERVER={on:false, info:null, saveTimer:null};
var SETTING_KEYS=['unit','sheetW','sheetH','photoW','photoH','marginX','marginY','gapX','gapY','strip','border','bg','logoSize','logoPos','dateFormat','name','enhance','dateText'];

function imgFromUrl(url){
  return new Promise(function(res,rej){
    var i=new Image();
    i.onload=function(){ res(i); };
    i.onerror=function(){ rej(new Error('img')); };
    i.src=url;
  });
}
function persistSettings(delay){
  if(!SERVER.on) return;
  clearTimeout(SERVER.saveTimer);
  SERVER.saveTimer=setTimeout(function(){
    var o={};
    SETTING_KEYS.forEach(function(k){ o[k]=state[k]; });
    fetch('api/settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(o)}).catch(function(){});
  }, delay==null?700:delay);
}
function saveMask(ph){
  if(!SERVER.on||!ph.serverId) return;
  clearTimeout(ph._mt);
  ph._mt=setTimeout(function(){
    if(ph.mask){
      ph.mask.toBlob(function(b){ if(b) fetch('api/photos/'+ph.serverId+'/mask',{method:'PUT',body:b}).catch(function(){}); },'image/png');
    } else {
      fetch('api/photos/'+ph.serverId+'/mask',{method:'DELETE'}).catch(function(){});
    }
  },900);
}
function saveEdit(ph){
  if(!SERVER.on||!ph.serverId) return;
  clearTimeout(ph._et);
  ph._et=setTimeout(function(){
    fetch('api/photos/'+ph.serverId+'/edit',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(ph.crop)}).catch(function(){});
  },700);
}
function deletePhotoOnServer(ph){
  if(!SERVER.on||!ph.serverId) return;
  fetch('api/photos/'+ph.serverId,{method:'DELETE'}).catch(function(){});
}
async function uploadPhoto(file){
  var r=await fetch('api/photos?name='+encodeURIComponent(file.name||'photo'),{
    method:'POST',headers:{'Content-Type':file.type||'application/octet-stream'},body:file
  });
  if(!r.ok) throw new Error('upload');
  return r.json();
}
function saveSheetToServer(blob, kind, name){
  if(!SERVER.on) return;
  fetch('api/sheets?kind='+kind+'&name='+encodeURIComponent(name),{method:'POST',body:blob})
    .then(function(r){ return r.json(); })
    .then(function(){ refreshSheets(); })
    .catch(function(){});
}
async function refreshSheets(){
  try{
    var st=await (await fetch('api/state',{cache:'no-store'})).json();
    renderSheets(st.sheets||[]);
  }catch(e){}
}
function renderSheets(list){
  var card=$('#sheetsCard'), box=$('#sheetsList');
  if(!SERVER.on){ card.hidden=true; return; }
  card.hidden=false;
  $('#sheetsCount').textContent=list.length;
  box.innerHTML='';
  if(!list.length){ box.innerHTML='<p class="hint" style="margin:0">لا ملفات بعد.</p>'; return; }
  list.slice(0,15).forEach(function(s){
    var a=document.createElement('a');
    a.className='btn sm ghost'; a.href=s.url; a.target='_blank'; a.rel='noopener';
    a.style.justifyContent='space-between'; a.style.textDecoration='none';
    var d=new Date(s.at);
    a.innerHTML='<span>'+(s.kind==='pdf'?'PDF':'PNG')+' — '+pad2(d.getDate())+'/'+pad2(d.getMonth()+1)+' '+pad2(d.getHours())+':'+pad2(d.getMinutes())+'</span><span style="color:var(--muted);font-size:12px">'+Math.round(s.size/1024)+' KB</span>';
    box.appendChild(a);
  });
}
function setupShare(){
  if(!SERVER.on||!SERVER.info) return;
  var addrs=(SERVER.info.addresses||[]).slice();
  var lan=addrs.find(function(a){return /^192\.168\./.test(a.ip)}) || addrs.find(function(a){return /^10\./.test(a.ip)}) || addrs[0];
  var box=$('#shareBox'); box.hidden=false;
  if(!lan){ $('#shareAddr').textContent='لا يوجد عنوان شبكة. وصّل الجهاز بالواي فاي ثم أعد تشغيل البرنامج.'; return; }
  var url=lan.url;
  $('#shareAddr').textContent=url;
  try{
    var qr=qrcode(0,'M'); qr.addData(url); qr.make();
    $('#qrHolder').innerHTML=qr.createSvgTag({cellSize:4,margin:2,scalable:true});
  }catch(e){}
  $('#btnCopyAddr').addEventListener('click',function(){
    if(navigator.clipboard&&navigator.clipboard.writeText){
      navigator.clipboard.writeText(url).then(function(){ toast('تم نسخ العنوان'); },function(){ toast(url); });
    } else { toast(url); }
  });
}
async function loadServerPhoto(item){
  var img=await imgFromUrl(item.url);
  var ph=newPhoto(img);
  ph.serverId=item.id;
  if(item.edit){
    ph.crop={zoom:item.edit.zoom||1,
      cx:(item.edit.cx==null?0.5:item.edit.cx),
      cy:(item.edit.cy==null?0.5:item.edit.cy)};
  }
  if(item.hasMask){
    try{
      var m=await imgFromUrl('/media/masks/'+item.id+'.png');
      var mc=mkCanvas(ph.base.width,ph.base.height);
      mc.getContext('2d').drawImage(m,0,0,mc.width,mc.height);
      ph.mask=mc; rebuildComp(ph);
    }catch(e){}
  }
  ph.thumb=thumbFor(ph);
  return ph;
}
async function restoreState(){
  var st;
  try{ st=await (await fetch('api/state',{cache:'no-store'})).json(); }catch(e){ return; }
  if(st.settings){
    SETTING_KEYS.forEach(function(k){ if(st.settings[k]!==undefined && st.settings[k]!==null) state[k]=st.settings[k]; });
    $('#enhanceToggle').checked=!!state.enhance;
    $('#borderToggle').checked=!!state.border;
    $('#logoSize').value=Math.round(state.logoSize*100);
    $('#logoSizeVal').textContent=Math.round(state.logoSize*100);
    $('#bgHex').value=(state.bg||'#ffffff').toUpperCase();
    $('#bgCustom').value=state.bg||'#ffffff';
    $('#dateFormat').value=state.dateFormat||'dmy';
    $('#dateInput').value=state.dateText||fmtDate(todayParts(),state.dateFormat);
    $$('#unitSeg button').forEach(function(b){ b.setAttribute('aria-pressed', b.getAttribute('data-unit')===state.unit?'true':'false'); });
    $$('#logoPosSeg button').forEach(function(b){ b.setAttribute('aria-pressed', b.getAttribute('data-pos')===state.logoPos?'true':'false'); });
    $$('#swatches .sw').forEach(function(o){ o.setAttribute('aria-pressed', o.getAttribute('data-col')===state.bg?'true':'false'); });
    syncSizeInputs();
  }
  if(st.logo){
    try{
      var li=await imgFromUrl(st.logo.url);
      state.logo=li;
      $('#logoPreview').src=st.logo.url;
      $('#logoBox').hidden=false; $('#logoClear').hidden=false;
    }catch(e){}
  }
  if(st.photos&&st.photos.length){
    for(var i=0;i<st.photos.length;i++){
      try{ state.photos.push(await loadServerPhoto(st.photos[i])); }catch(e){}
    }
    state.sel=state.photos.length?0:-1;
  }
  renderSheets(st.sheets||[]);
}
async function boot(){
  var badge=$('#modeBadge');
  try{
    var r=await fetch('api/info',{cache:'no-store'});
    if(r.ok){ SERVER.info=await r.json(); SERVER.on=true; }
  }catch(e){ SERVER.on=false; }
  if(SERVER.on){
    badge.textContent='متصل بالاستوديو';
    badge.className='badge ok';
    setupShare();
    await restoreState();
  } else {
    badge.textContent='جهاز واحد';
    badge.className='badge';
    $('#shareBox').hidden=true;
    $('#sheetsCard').hidden=true;
  }
  updateNameState(); renderThumbs(); renderAll();
}

/* ---------- init ---------- */
function init(){
  buildSwatches();
  $('#bgHex').value=state.bg.toUpperCase();
  $('#bgCustom').value=state.bg;
  $('#bgCustom').addEventListener('input', function(){
    state.bg=this.value;
    $('#bgHex').value=this.value.toUpperCase();
    $$('#swatches .sw').forEach(function(o){ o.setAttribute('aria-pressed','false'); });
    renderAll();
  });
  state.dateText=fmtDate(todayParts(), state.dateFormat);
  $('#dateInput').value=state.dateText;
  syncSizeInputs();
  wireEditor();
  wireIdentity();
  wireSizes();
  $('#filePhotos').addEventListener('change', function(){
    var f=Array.prototype.slice.call(this.files||[]);
    this.value='';
    if(f.length) addFiles(f);
  });
  var drop=$('#dropPhotos');
  drop.addEventListener('keydown', function(ev){ if(ev.key==='Enter'||ev.key===' '){ ev.preventDefault(); $('#filePhotos').click(); } });
  drop.addEventListener('dragover', function(ev){ ev.preventDefault(); });
  drop.addEventListener('drop', function(ev){ ev.preventDefault(); addFiles(ev.dataTransfer.files); });
  document.addEventListener('dragover', function(ev){ ev.preventDefault(); });
  document.addEventListener('drop', function(ev){ ev.preventDefault(); if(ev.dataTransfer&&ev.dataTransfer.files&&ev.dataTransfer.files.length) addFiles(ev.dataTransfer.files); });
  $('#btnPng').addEventListener('click', exportPNG);
  $('#btnPngBar').addEventListener('click', exportPNG);
  $('#btnPdf').addEventListener('click', exportPDF);
  $('#btnPdfBar').addEventListener('click', exportPDF);
  window.addEventListener('resize', function(){ scheduleRender(); renderEdit(); });
  window.addEventListener('pagehide', function(){ persistSettings(0); });
  updateNameState();
  renderThumbs();
  renderAll();
  boot();
  window.__studio={ state:state, layout:layout, lastExport:null, server:SERVER, exportPNG:exportPNG, exportPDF:exportPDF, renderAll:renderAll, addFiles:addFiles, autoCutout:autoCutout };
  if('serviceWorker' in navigator){
    window.addEventListener('load', function(){ navigator.serviceWorker.register('sw.js').catch(function(){}); });
  }
}
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', init);
else init();
})();
