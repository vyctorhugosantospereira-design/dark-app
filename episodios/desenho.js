const W=1080,H=1920,c=document.getElementById("c"),g=c.getContext("2d");
const cl=(x,a=0,b=1)=>Math.max(a,Math.min(b,x)),L=(a,b,t)=>a+(b-a)*t,S=(t,a,b)=>cl((t-a)/(b-a));
const eio=t=>t<.5?2*t*t:1-(-2*t+2)**2/2,eo=t=>1-(1-t)**3,eob=t=>{const c1=1.70158,c3=c1+1;return 1+c3*(t-1)**3+c1*(t-1)**2},
el=t=>t===0||t===1?t:2**(-10*t)*Math.sin((t*10-.75)*2*Math.PI/3)+1;
const BEAT=.5;
// pseudo-random estável
const R=n=>{const x=Math.sin(n*127.1+311.7)*43758.5453;return x-Math.floor(x)};
const F1="'Archivo Black','Anton',sans-serif",F2="'Fira Sans','DejaVu Sans',sans-serif";

// ---------- fundo ----------
function ceu(t,top="#1a1033",bot="#07050d"){const gr=g.createLinearGradient(0,0,0,H);gr.addColorStop(0,top);gr.addColorStop(1,bot);g.fillStyle=gr;g.fillRect(0,0,W,H);
 for(let i=0;i<70;i++){const x=R(i)*W,y=R(i+99)*H*.75,a=.3+.7*Math.abs(Math.sin(t*1.5+i));g.globalAlpha=a*.8;g.fillStyle="#d8ccff";g.beginPath();g.arc(x,y,1+R(i+7)*2.4,0,7);g.fill()}g.globalAlpha=1}
function teiaFundo(cx,cy,r,a=.18,rot=0){g.save();g.strokeStyle=`rgba(180,150,255,${a})`;g.lineWidth=3;const n=12;
 for(let i=0;i<n;i++){const q=rot+i/n*Math.PI*2;g.beginPath();g.moveTo(cx,cy);g.lineTo(cx+Math.cos(q)*r,cy+Math.sin(q)*r);g.stroke()}
 for(let k=1;k<=7;k++){const rr=r*k/7;g.beginPath();for(let i=0;i<=n;i++){const q=rot+i/n*Math.PI*2,q0=rot+(i-.5)/n*Math.PI*2;const x=cx+Math.cos(q)*rr,y=cy+Math.sin(q)*rr;if(!i)g.moveTo(x,y);else g.quadraticCurveTo(cx+Math.cos(q0)*rr*.9,cy+Math.sin(q0)*rr*.9,x,y)}g.stroke()}g.restore()}
function chaoRoxo(y){const gr=g.createLinearGradient(0,y,0,H);gr.addColorStop(0,"#2a1a4f");gr.addColorStop(1,"#0b0716");g.fillStyle=gr;g.fillRect(0,y,W,H-y);g.strokeStyle="rgba(167,139,250,.25)";g.lineWidth=2;for(let i=-10;i<=10;i++){g.beginPath();g.moveTo(W/2+i*40,y);g.lineTo(W/2+i*260,H);g.stroke()}for(let k=0;k<8;k++){const yy=y+(H-y)*(k/8)**1.8;g.beginPath();g.moveTo(0,yy);g.lineTo(W,yy);g.stroke()}}
function sombra(x,y,w){g.save();g.fillStyle="rgba(0,0,0,.45)";g.beginPath();g.ellipse(x,y,w,w*.18,0,0,7);g.fill();g.restore()}

// ---------- O DARK (mascote) ----------
// o: {look:[x,y], blink, mood, legs (fase), legAmp, headphones(0..1), squash, tilt, wave(perna levantada 0..1), angry, glow}
function dark(x,y,s,o={}){
 if(false){const v=BOCA[Math.round((window.TT||0)*30)]||0;if(v>0&&o.mood!=="rindo")o={...o,boca:Math.max(o.boca||0,.35+.65*v),mood:o.mood==="feliz"?"neutro":o.mood};}
 const Rr=150*s,mood=o.mood||"neutro",lp=o.legs||0,la=o.legAmp??1,sq=o.squash||0;
 g.save();g.translate(x,y);g.rotate(o.tilt||0);g.scale(1+sq*.12,1-sq*.12);
 // pernas (atrás do corpo)
 for(const sd of[-1,1])for(let i=0;i<4;i++){
  const rx=sd*Rr*.62,ry=Rr*(-.12+.2*i);
  let kx=sd*(Rr*.95+18*i*s),ky=ry-Rr*(.55-.22*i)+Math.sin(lp+i*1.3+(sd>0?1.6:0))*14*s*la;
  let fx=sd*(Rr*1.35+12*i*s),fy=ry+Rr*(.55+.12*i)+Math.cos(lp+i*1.3+(sd>0?1.6:0))*10*s*la;
  if(o.wave&&sd===1&&i===0){const w=o.wave,a=Math.sin(o.waveT||0)*.5;kx=L(kx,Rr*1.15,w);ky=L(ky,-Rr*.9,w);fx=L(fx,Rr*1.25+Math.cos(a)*Rr*.25,w);fy=L(fy,-Rr*1.55+Math.sin(a)*Rr*.3,w)}
  if(o.paz&&sd===1&&i===1){const w=o.paz;kx=L(kx,Rr*1.25,w);ky=L(ky,-Rr*.1,w);fx=L(fx,Rr*1.75,w);fy=L(fy,-Rr*.05,w)}
  g.lineCap="round";g.lineJoin="round";
  g.strokeStyle="#140f22";g.lineWidth=26*s;g.beginPath();g.moveTo(rx,ry);g.quadraticCurveTo(kx,ky,fx,fy);g.stroke();
  g.strokeStyle="#3b2c66";g.lineWidth=14*s;g.beginPath();g.moveTo(rx,ry);g.quadraticCurveTo(kx,ky,fx,fy);g.stroke();
  g.fillStyle="#a78bfa";g.beginPath();g.arc(fx,fy,9*s,0,7);g.fill();
 }
 // brilho roxo
 g.shadowColor=o.angry?"rgba(255,60,90,.9)":"rgba(139,92,246,.9)";g.shadowBlur=60*s*(o.glow??1);
 // corpo
 const gr=g.createRadialGradient(-Rr*.35,-Rr*.45,Rr*.1,0,0,Rr*1.1);gr.addColorStop(0,o.angry?"#5a2440":"#4a3a7a");gr.addColorStop(.55,"#1d1630");gr.addColorStop(1,"#0a0712");
 g.fillStyle=gr;g.beginPath();g.ellipse(0,0,Rr,Rr*.95,0,0,7);g.fill();g.shadowBlur=0;
 // reflexo
 g.fillStyle="rgba(255,255,255,.13)";g.beginPath();g.ellipse(-Rr*.42,-Rr*.55,Rr*.28,Rr*.14,-.6,0,7);g.fill();
 // marca de teia na testa (símbolo do Dark)
 g.save();g.translate(0,-Rr*.68);g.strokeStyle=o.angry?"#ff6b8a":"#a78bfa";g.lineWidth=4*s;g.shadowColor=g.strokeStyle;g.shadowBlur=14*s;
 for(let i=0;i<6;i++){const q=i/6*Math.PI*2;g.beginPath();g.moveTo(0,0);g.lineTo(Math.cos(q)*22*s,Math.sin(q)*16*s);g.stroke()}
 g.beginPath();g.ellipse(0,0,12*s,9*s,0,0,7);g.stroke();g.restore();
 // bochechas
 g.fillStyle=o.angry?"rgba(255,70,90,.45)":"rgba(255,120,200,.35)";for(const sd of[-1,1]){g.beginPath();g.ellipse(sd*Rr*.62,Rr*.18,Rr*.13,Rr*.08,0,0,7);g.fill()}
 // olhinhos de cima (aranha)
 for(const sd of[-1,1]){g.fillStyle="#c4b5fd";g.beginPath();g.arc(sd*Rr*.2,-Rr*.42,Rr*.06,0,7);g.fill();g.fillStyle="#fff";g.beginPath();g.arc(sd*Rr*.2-Rr*.02,-Rr*.44,Rr*.02,0,7);g.fill()}
 // olhos grandes
 const [lx,ly]=o.look||[0,0],bl=cl(o.blink||0);
 for(const sd of[-1,1]){const ex=sd*Rr*.36,ey=-Rr*.08,er=Rr*.27;
  const piscaEsse=o.wink&&sd===1?1:bl;
  if(mood==="feliz"||mood==="rindo"||(o.wink&&sd===1)){g.strokeStyle="#fff";g.lineWidth=12*s;g.lineCap="round";g.beginPath();g.arc(ex,ey+er*.25,er*.62,Math.PI*1.15,Math.PI*1.85);g.stroke();continue}
  g.save();g.translate(ex,ey);g.scale(1,Math.max(.06,1-piscaEsse));
  g.fillStyle="#fff";g.beginPath();g.arc(0,0,er,0,7);g.fill();
  const ir=mood==="susto"?er*.42:er*.62,ix=lx*er*.3,iy=ly*er*.3;
  const ig=g.createRadialGradient(ix,iy,1,ix,iy,ir);ig.addColorStop(0,o.angry?"#ffb3c1":"#e9d5ff");ig.addColorStop(.45,o.angry?"#ff2a55":"#8b5cf6");ig.addColorStop(1,o.angry?"#7a0020":"#3b0d91");
  g.fillStyle=ig;g.beginPath();g.arc(ix,iy,ir,0,7);g.fill();
  g.fillStyle="#07040d";g.beginPath();g.arc(ix,iy,ir*.45,0,7);g.fill();
  g.fillStyle="#fff";g.beginPath();g.arc(ix-ir*.35,iy-ir*.35,ir*.24,0,7);g.fill();g.beginPath();g.arc(ix+ir*.3,iy+ir*.3,ir*.1,0,7);g.fill();
  g.restore();
  if(mood==="triste"){g.strokeStyle="#0a0712";g.lineWidth=12*s;g.lineCap="round";g.beginPath();g.moveTo(ex-sd*er*.9,ey-er*.85);g.lineTo(ex+sd*er*.5,ey-er*1.25);g.stroke()}
  if(o.angry){g.strokeStyle="#0a0712";g.lineWidth=16*s;g.lineCap="round";g.beginPath();g.moveTo(ex-sd*er*1.05,ey-er*1.25);g.lineTo(ex+sd*er*.6,ey-er*.75);g.stroke()}
 }
 // boca
 g.save();g.translate(0,Rr*.38);
 if(mood==="rindo"||o.boca>0){const b=mood==="rindo"?.9:o.boca;g.fillStyle="#2a0d1f";g.beginPath();g.moveTo(-Rr*.25,-Rr*.02);g.quadraticCurveTo(0,Rr*.55*b+6,Rr*.25,-Rr*.02);g.quadraticCurveTo(0,Rr*.04,-Rr*.25,-Rr*.02);g.fill();g.fillStyle="#ff6b9d";g.beginPath();g.ellipse(0,Rr*.24*b,Rr*.11,Rr*.07*b,0,0,7);g.fill()}
 else if(o.angry){g.strokeStyle="#fff";g.lineWidth=7*s;g.beginPath();g.moveTo(-Rr*.16,Rr*.06);for(let i=1;i<=6;i++)g.lineTo(-Rr*.16+i*Rr*.32/6,Rr*.06+(i%2?-10:0)*s);g.stroke()}
 else if(mood==="triste"){g.strokeStyle="#fff";g.lineWidth=7*s;g.lineCap="round";g.beginPath();g.arc(0,Rr*.2,Rr*.15,Math.PI*1.2,Math.PI*1.8);g.stroke()}
 else if(mood==="susto"){g.fillStyle="#2a0d1f";g.beginPath();g.ellipse(0,Rr*.06,Rr*.08,Rr*.11,0,0,7);g.fill()}
 else{g.strokeStyle="#fff";g.lineWidth=7*s;g.lineCap="round";g.beginPath();g.arc(0,-Rr*.06,Rr*.16,Math.PI*.15,Math.PI*.85);g.stroke()}
 // presinhas
 if(mood!=="susto"){g.fillStyle="#fff";for(const sd of[-1,1]){g.beginPath();g.moveTo(sd*Rr*.1-6*s,Rr*.065);g.lineTo(sd*Rr*.1+6*s,Rr*.065);g.lineTo(sd*Rr*.1,Rr*.065+16*s);g.closePath();g.fill()}}
 g.restore();
 // fone
 if(o.headphones>0){const hp=o.headphones;g.save();g.translate(0,-(1-hp)*Rr*2.2);g.globalAlpha=cl(hp*2);
  g.strokeStyle="#22d3ee";g.lineWidth=16*s;g.beginPath();g.arc(0,-Rr*.05,Rr*1.02,Math.PI*1.08,Math.PI*1.92);g.stroke();
  for(const sd of[-1,1]){g.fillStyle="#7c3aed";g.beginPath();g.ellipse(sd*Rr*.98,-Rr*.12,Rr*.17,Rr*.27,0,0,7);g.fill();g.fillStyle="#22d3ee";g.beginPath();g.ellipse(sd*Rr*1.03,-Rr*.12,Rr*.08,Rr*.16,0,0,7);g.fill()}g.restore()}
 g.restore();
}

// ---------- coisas de interface ----------
function rr(x,y,w,h,r){g.beginPath();g.moveTo(x+r,y);g.arcTo(x+w,y,x+w,y+h,r);g.arcTo(x+w,y+h,x,y+h,r);g.arcTo(x,y+h,x,y,r);g.arcTo(x,y,x+w,y,r);g.closePath()}
function quebra(txt,max,font){g.font=font;const ws=txt.split(" "),ls=[];let l="";for(const w of ws){const t2=l?l+" "+w:w;if(g.measureText(t2).width>max&&l){ls.push(l);l=w}else l=t2}ls.push(l);return ls}
// bolha de chat estilo app de conversa
function bolha(x,y,nome,cor,txt,p,o={}){if(p<=0)return 0;const k=eob(cl(p));g.save();g.translate(x,y);g.scale(k,k);g.globalAlpha=cl(p*3);
 const w=o.w||760,ls=quebra(txt,w-170,`600 40px ${F2}`),h=96+ls.length*50;
 g.fillStyle=o.bg||"rgba(43,45,56,.96)";rr(0,0,w,h,30);g.fill();g.strokeStyle="rgba(255,255,255,.06)";g.lineWidth=2;g.stroke();
 // avatar
 if(o.avatar)o.avatar(62,60);else{g.fillStyle=cor;g.beginPath();g.arc(62,62,38,0,7);g.fill();g.fillStyle="#fff";g.beginPath();g.arc(50,56,6,0,7);g.arc(74,56,6,0,7);g.fill();g.strokeStyle="#fff";g.lineWidth=4;g.beginPath();g.arc(62,66,12,.2,Math.PI-.2);g.stroke()}
 g.fillStyle=cor;g.font=`800 36px ${F2}`;g.fillText(nome,124,52);
 if(o.tag){const tw=g.measureText(nome).width;g.fillStyle="#5865f2";rr(134+tw,22,92,36,8);g.fill();g.fillStyle="#fff";g.font=`800 22px ${F2}`;g.fillText("BOT",150+tw,48)}
 g.fillStyle="#e6e6f0";g.font=`600 40px ${F2}`;ls.forEach((l,i)=>g.fillText(l,124,104+i*50));g.restore();return h}
function digitando(x,y,t,p){if(p<=0)return;g.save();g.globalAlpha=cl(p*3);g.fillStyle="rgba(43,45,56,.96)";rr(x,y,420,84,42);g.fill();for(let i=0;i<3;i++){const b=Math.sin(t*10-i*.8)*.5+.5;g.fillStyle=`rgba(196,181,253,${.4+b*.6})`;g.beginPath();g.arc(x+60+i*40,y+42-b*10,12,0,7);g.fill()}g.fillStyle="#c4b5fd";g.font=`700 30px ${F2}`;g.fillText("Dark tá digitando",x+190,y+52);g.restore()}
// título grande com contorno
function titulo(txt,x,y,size,p,cor="#fff",cont="#7c3aed",rot=0){if(p<=0)return;const k=eob(cl(p));g.save();g.translate(x,y);g.rotate(rot);g.scale(k,k);g.globalAlpha=cl(p*2.5);g.font=`${size}px ${F1}`;g.textAlign="center";g.textBaseline="middle";
 g.lineJoin="round";g.strokeStyle="#0a0712";g.lineWidth=size*.32;g.strokeText(txt,0,size*.06);g.strokeStyle=cont;g.lineWidth=size*.2;g.strokeText(txt,0,0);g.fillStyle=cor;g.fillText(txt,0,0);g.restore()}
// carinha da galera (bolinhas genéricas)
function galera(x,y,r,cor,t,fala,feliz=1,nome){g.save();g.translate(x,y);if(fala){g.strokeStyle="#43e97b";g.lineWidth=10;g.globalAlpha=.6+.4*Math.sin(t*14);g.beginPath();g.arc(0,0,r+14,0,7);g.stroke();g.globalAlpha=1}
 g.fillStyle=cor;g.beginPath();g.arc(0,0,r,0,7);g.fill();g.fillStyle="#fff";g.beginPath();g.arc(-r*.3,-r*.12,r*.13,0,7);g.arc(r*.3,-r*.12,r*.13,0,7);g.fill();g.fillStyle="#111";g.beginPath();g.arc(-r*.3,-r*.1,r*.06,0,7);g.arc(r*.3,-r*.1,r*.06,0,7);g.fill();
 g.strokeStyle="#fff";g.lineWidth=r*.09;g.lineCap="round";g.beginPath();if(feliz>0)g.arc(0,r*.15,r*.3,.25,Math.PI-.25);else g.arc(0,r*.45,r*.25,Math.PI+.4,-.4);g.stroke();
 if(nome){g.fillStyle="#fff";g.font=`800 34px ${F2}`;g.textAlign="center";g.fillText(nome,0,r+58)}g.restore()}
function moeda(x,y,r,rot,a=1){g.save();g.translate(x,y);g.globalAlpha=a;const sx=Math.cos(rot);g.scale(Math.max(.12,Math.abs(sx)),1);const gr=g.createRadialGradient(-r*.3,-r*.3,1,0,0,r);gr.addColorStop(0,"#fff4b0");gr.addColorStop(.5,"#ffc83d");gr.addColorStop(1,"#b7791f");g.fillStyle=gr;g.beginPath();g.arc(0,0,r,0,7);g.fill();g.strokeStyle="#8a5a10";g.lineWidth=r*.12;g.beginPath();g.arc(0,0,r*.78,0,7);g.stroke();if(sx>0){g.fillStyle="#8a5a10";g.font=`${r*1.05}px ${F1}`;g.textAlign="center";g.textBaseline="middle";g.fillText("D",0,r*.06)}g.restore()}
function nota(x,y,s,cor,a){g.save();g.translate(x,y);g.globalAlpha=a;g.fillStyle=cor;g.strokeStyle=cor;g.lineWidth=7*s;g.beginPath();g.ellipse(0,0,20*s,15*s,-.4,0,7);g.fill();g.beginPath();g.moveTo(18*s,-4*s);g.lineTo(18*s,-80*s);g.lineTo(52*s,-62*s);g.stroke();g.restore()}
function fio(x,y0,y1){g.strokeStyle="rgba(220,210,255,.8)";g.lineWidth=3;g.beginPath();g.moveTo(x,y0);g.lineTo(x,y1);g.stroke()}
function legenda(txt,p){if(p<=0)return;g.save();g.globalAlpha=cl(p*4);g.font=`800 46px ${F2}`;g.textAlign="center";const w=g.measureText(txt).width+80;g.fillStyle="rgba(10,7,18,.78)";rr(W/2-w/2,1690,w,92,46);g.fill();g.fillStyle="#fff";g.fillText(txt,W/2,1752);g.restore()}
function brilhos(cx,cy,t,n,rad,cor="#fff"){for(let i=0;i<n;i++){const q=i/n*7+t*2,r2=rad*(.6+.4*R(i)),a=(Math.sin(t*6+i*2)+1)/2;g.save();g.translate(cx+Math.cos(q)*r2,cy+Math.sin(q)*r2);g.rotate(t*2+i);g.globalAlpha=a;g.fillStyle=cor;g.beginPath();for(let k=0;k<8;k++){const rr2=k%2?6:22;g.lineTo(Math.cos(k*Math.PI/4)*rr2,Math.sin(k*Math.PI/4)*rr2)}g.fill();g.restore()}}
function pisca(t,period=3.3,off=0){const x=((t+off)%period);return x<.14?Math.sin(x/.14*Math.PI):0}
// transição: teia fecha e abre
function transicao(t,tc){const p=t-tc;if(Math.abs(p)>.32)return;const k=p<0?eio(cl((p+.32)/.32)):1-eio(cl(p/.32));g.save();g.fillStyle="#0a0712";g.beginPath();g.rect(0,0,W,H);g.arc(W/2,H/2,(1-k)*1250+1,0,7,true);g.fill("evenodd");if(k>.05)teiaFundo(W/2,H/2,1250*(1.05-k*.4),.35*k,p*3);g.restore()}

const AV_DARK=(x,y)=>{g.save();g.translate(x,y);g.fillStyle="#1d1630";g.beginPath();g.arc(0,0,40,0,7);g.fill();g.restore();dark(x,y+2,.22,{legAmp:0})};

