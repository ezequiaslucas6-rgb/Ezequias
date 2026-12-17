(function(){
'use strict';
const VERSAO='3.12.0';
const SYNC_MS=30000;
const CFG=Object.assign({},window.FINANCAS_CONFIG);
const NEON_API_URL=CFG.neonDataApiUrl?CFG.neonDataApiUrl.replace(/\/+$/,'')+'/rpc/api':'';
const API_URL=NEON_API_URL;
let neonToken='',neonTokenExp=0;
async function cabecalhosApi(){
  const h={'Content-Type':'application/json'};
  if(!NEON_API_URL)throw new Error('URL do Neon não configurada.');
  if(!neonToken||Date.now()>neonTokenExp-30000){
    if(!CFG.neonAuthUrl)throw new Error('URL de autenticação do Neon não configurada.');
    const r=await fetch(CFG.neonAuthUrl.replace(/\/+$/,'')+'/token/anonymous',{cache:'no-store'});
    if(!r.ok)throw new Error('Não consegui autenticar no Neon (erro '+r.status+').');
    const j=await r.json();
    neonToken=j.token||j.access_token||(j.data&&(j.data.token||j.data.access_token))||'';
    if(!neonToken)throw new Error('Resposta de autenticação inesperada do Neon.');
    try{neonTokenExp=JSON.parse(atob(neonToken.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).exp*1000;}catch(_){neonTokenExp=Date.now()+10*60*1000;}
  }
  h.Authorization='Bearer '+neonToken;
  return h;
}
const VALOR_ALTO=1000; /* contas a partir deste valor ganham destaque */
const $=s=>document.querySelector(s);
/* com "ocultar valores" ligado, todo valor exibido vira R$ •••• (os campos de digitação não usam estas funções) */
const brl=v=>S.oculto?'R$ ••••':v.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const brl0=v=>S.oculto?'R$ ••••':v.toLocaleString('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0});
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const MESES=['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
const MES3=['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
const TIPOS=['Necessidade','Desejo','Poupança/Dívida'];
const TCOR={'Necessidade':'var(--need)','Desejo':'var(--want)','Poupança/Dívida':'var(--save)'};
const EMO={'Moradia':'🏠','Contas':'💡','Mercado':'🛒','Transporte':'🚗','Saúde':'💊','Educação':'📚','Lazer':'🎬','Restaurante':'🍽️','Compras':'🛍️','Vestuário':'👕','Assinaturas':'🔁','Poupança':'🐷','Investimento':'📈','Dívidas':'💳','Outros':'📦','Animais':'🐾','Salário':'💼','Extra':'✨','Venda':'🏷️','Reembolso':'↩️'};
const CATS_RECEITA=['Salário','Extra','Venda','Reembolso','Outros'];
const PAL=['#3765CF','#C8407A','#C9920F','#12805F','#7A52C7','#D2672A','#1B8FA6','#A64D9B','#5E7F1F','#B5485A','#3E7C8C','#8C6A2E','#4E5FBF','#2F8E6E','#9A5A3A','#6B6B8F'];

/* ---------- armazenamento local (pode falhar em modo privado) ---------- */
const LS={
  get(k){try{return localStorage.getItem('mf:'+k);}catch(_){return null;}},
  set(k,v){try{v==null?localStorage.removeItem('mf:'+k):localStorage.setItem('mf:'+k,v);}catch(_){}},
  json(k){try{return JSON.parse(LS.get(k));}catch(_){return null;}}
};

let S={contas:null,saldos:[],lanc:[],recorrentes:[],guia:[],cartoes:[],compras:[],temCartoes:false,cats:[],renda:0,metas:[.5,.3,.2],url:'',usuarios:[],mes:'',tab:'inicio',filtro:'',busca:'',pessoa:'',
  me:LS.json('me'),token:LS.get('token'),oculto:LS.get('oculto')==='1',tema:LS.get('tema')||'auto',api:LS.get('api')==='demo'?'demo':API_URL,offline:false,sync:0,pronto:false};
const DEMO_MODE=()=>S.api==='demo';

/* ---------- visual: paletas do dashboard (obsidian/indigo/daylight) ---------- */
const PALETAS=[['obsidian','Midnight Cyan & Mint','Obsidiana profundo com ciano elétrico','linear-gradient(135deg,#0E7490,#06B6D4 55%,#10B981)','#090D16'],
  ['indigo','Royal Indigo & Gold','Índigo sofisticado com detalhes dourados','linear-gradient(135deg,#4338CA,#A855F7 55%,#F59E0B)','#0D0B1E'],
  ['daylight','Clean Daylight','Claro, azul oceano e verde-menta','linear-gradient(135deg,#0284C7,#0D9488)','#F1F5F9']];
function paletaAtual(){return PALETAS.some(p=>p[0]===S.tema)?S.tema:(S.tema==='claro'?'daylight':'obsidian');}
function escuroAgora(){return paletaAtual()!=='daylight';}
function aplicarTema(){
  const p=paletaAtual();document.documentElement.setAttribute('data-palette',p);
  const m=document.querySelector('meta[name="theme-color"]');if(m)m.content=PALETAS.find(x=>x[0]===p)[4];
}
function definirTema(t){S.tema=t;LS.set('tema',t);aplicarTema();if(S.pronto)render();}
function alternarPaleta(){const i=PALETAS.findIndex(p=>p[0]===paletaAtual());definirTema(PALETAS[(i+1)%PALETAS.length][0]);}
aplicarTema();

/* ---------- API ---------- */
async function api(acao,dados){
  if(DEMO_MODE())return demoCall(acao,dados);
  let r;
  try{
    r=await fetch(S.api,{method:'POST',cache:'no-store',
      headers:await cabecalhosApi(),
      body:JSON.stringify({acao,token:S.token||null,dados:dados||{}})});
  }catch(_){
    throw new Error(navigator.onLine===false?'Sem internet no momento.':'Não consegui falar com o banco de dados. Confira a internet.');
  }
  if(!r.ok)throw new Error(r.status===401||r.status===403?'Acesso ao banco recusado (confira o config.js).':'O servidor respondeu com erro '+r.status+'.');
  let j;try{j=await r.json();}catch(_){throw new Error('Resposta inesperada do servidor.');}
  if(!j.ok){
    if(j.auth&&acao!=='login'){sair();throw new Error(j.erro);}
    throw new Error(j.erro||'Erro desconhecido.');
  }
  return j.dados;
}
function novoUid(){return (crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2));}

/* ---------- dados ---------- */
function aplicar(d){
  S.lanc=d.lancamentos||[];S.recorrentes=d.recorrentes||[];S.guia=d.guia||[];S.renda=d.renda||0;S.url=d.url||'';
  S.usuarios=d.usuarios&&d.usuarios.length?d.usuarios:S.usuarios;
  S.temCartoes=Array.isArray(d.cartoes);S.cartoes=d.cartoes||[];S.compras=d.compras||[];S.saldos=d.saldos||[];
  S.metas=(d.metas&&d.metas.length===3&&d.metas.some(Boolean))?d.metas:[.5,.3,.2];
  const set=new Set();S.guia.forEach(g=>set.add(g.cat));(d.categorias||[]).forEach(c=>c&&set.add(c));S.lanc.forEach(l=>l.cat&&l.natureza!=='receita'&&set.add(l.cat));S.compras.forEach(c=>c.cat&&set.add(c.cat));
  S.cats=[...set];
  if(S.me){const u=S.usuarios.find(u=>u.id===S.me.id);if(u&&u.nome!==S.me.nome){S.me=u;LS.set('me',JSON.stringify(u));}}
  if(!S.mes){const hoje=mesDe(isoHoje());S.mes=S.lanc.some(l=>mesDe(l.data)===hoje)||!S.lanc.length?hoje:S.lanc.map(l=>mesDe(l.data)).sort().pop();}
  S.pronto=true;
}
function isoHoje(){const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
const mesDe=iso=>iso.slice(0,7);
function mesNome(m){const[y,mm]=m.split('-').map(Number);return MESES[mm-1]+' '+y;}
function somaMes(m,delta){let[y,mm]=m.split('-').map(Number);mm+=delta;while(mm<1){mm+=12;y--;}while(mm>12){mm-=12;y++;}return y+'-'+String(mm).padStart(2,'0');}
/* gastos do mês: os à vista + a parcela do mês de cada compra no cartão */
const doMes=m=>S.lanc.filter(l=>mesDe(l.data)===m&&l.natureza!=='receita').concat(parcelasDoMes(m));
const receitasMes=m=>S.lanc.filter(l=>mesDe(l.data)===m&&l.natureza==='receita');
const todosMes=m=>S.lanc.filter(l=>mesDe(l.data)===m).concat(parcelasDoMes(m));
const rendaMes=m=>S.renda+soma(receitasMes(m));
const dataCompra=x=>x.data||x.mes+'-01';
function parcelasDoMes(m){
  const[y,mm]=m.split('-').map(Number),fim=new Date(y,mm,0).getDate();
  return S.compras.map(c=>{const k=parcelaNoMes(c,m);if(k<0)return null;
    const dia=Math.min(fim,+dataCompra(c).slice(8,10)||1);
    return{linha:'c'+c.id,compra:c,data:m+'-'+String(dia).padStart(2,'0'),desc:(c.desc||'Compra no cartão')+(c.parcelas>1?' ('+(k+1)+'/'+c.parcelas+')':''),
      cat:c.cat||'Outros',sub:c.sub||'',tipo:c.tipo||'',valor:parcela(c,k),quem:c.quem};}).filter(Boolean);
}
const soma=L=>L.reduce((a,l)=>a+l.valor,0);
const tipoDe=cat=>{const g=S.guia.find(g=>g.cat===cat);return g&&TIPOS.includes(g.tipo)?g.tipo:'';};
const exemplosDe=cat=>{const g=S.guia.find(g=>g.cat===cat);return g?g.ex.split(',').map(s=>s.trim()).filter(Boolean):[];};
const corCat=cat=>PAL[Math.max(0,S.cats.indexOf(cat))%PAL.length];
const emo=cat=>EMO[cat]||'•';
function tipoReal(l){return TIPOS.includes(l.tipo)?l.tipo:(tipoDe(l.cat)||'');}
/* pessoas */
function pessoas(){return S.usuarios.map((u,i)=>({id:u.id,nome:u.nome,cor:'var(--p'+(i%2)+')'}));}
function pessoa(id){return pessoas().find(p=>p.id===id)||{id:'',nome:'Sem autor',cor:'var(--px)'};}
function ini(nome){return esc((nome||'?').trim().charAt(0).toUpperCase());}
function tag(id){const p=pessoa(id);return '<span class="who" style="--c:'+p.cor+'">'+esc(p.nome)+'</span>';}
function porPessoa(L){const r=pessoas().map(p=>Object.assign({},p,{v:soma(L.filter(l=>l.quem===p.id))}));
  const sem=soma(L.filter(l=>!r.some(p=>p.id===l.quem)));if(sem)r.push(Object.assign(pessoa(''),{v:sem}));return r;}
function chave(l){return l.linha+'|'+l.data+'|'+l.valor+'|'+l.quem;}
/* cartões: cada compra é dividida em parcelas mensais a partir de c.mes */
const mesNum=m=>{const[y,mm]=m.split('-').map(Number);return y*12+mm-1;};
const parcBase=c=>Math.floor(c.valor*100/c.parcelas)/100;
function parcela(c,k){const b=parcBase(c);return k===0?Math.round((c.valor-b*(c.parcelas-1))*100)/100:b;}
function parcelaNoMes(c,m){const k=mesNum(m)-mesNum(c.mes);return k>=0&&k<c.parcelas?k:-1;}
const comprasDe=id=>S.compras.filter(c=>c.cartao===id);
function fatura(id,m){return comprasDe(id).reduce((a,c)=>{const k=parcelaNoMes(c,m);return a+(k<0?0:parcela(c,k));},0);}
/** limite ocupado: parcelas do mês m em diante */
function usado(id,m){const c0=cartao(id),hoje=isoHoje(),fecha=c0&&c0.dia_fechamento?+c0.dia_fechamento:31;
  const faturaAtual=+hoje.slice(8,10)>fecha?somaMes(mesDe(hoje),1):mesDe(hoje);
  const inicio=mesNum(m)>mesNum(faturaAtual)?m:faturaAtual;
  return comprasDe(id).reduce((a,c)=>{if(c.uid&&c.uid.startsWith('fixo:')&&mesNum(c.mes)>mesNum(inicio))return a;
    let k=Math.max(0,mesNum(inicio)-mesNum(c.mes)),v=0;for(;k<c.parcelas;k++)v+=parcela(c,k);return a+v;},0);}
const cartao=id=>S.cartoes.find(c=>c.id===id);

/* ---------- render ---------- */
function render(){
  document.body.classList.remove('gate');
  document.querySelectorAll('.tab').forEach(t=>t.setAttribute('aria-current',t.dataset.tab===S.tab));
  const ativo=document.activeElement,id=ativo&&ativo.id,pos=ativo&&ativo.selectionStart;
  const v={inicio:vInicio,extrato:vExtrato,relatorios:vRel,projecao:vProj,ajustes:vAjustes}[S.tab]();
  $('#app').innerHTML=v;bind();
  if(id&&$('#'+id)){const n=$('#'+id);n.focus();if(pos!=null&&n.setSelectionRange)try{n.setSelectionRange(pos,pos);}catch(_){}}
}
function topo(titulo,sub){
  const pend=(S.contas||[]).filter(c=>!c.pago).length;
  const pal='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="8.5" cy="10" r="1" fill="currentColor"/><circle cx="12" cy="7.5" r="1" fill="currentColor"/><circle cx="15.5" cy="10" r="1" fill="currentColor"/><path d="M12 21c-1 0-1.6-.8-1.6-1.7 0-1.1 1-1.8 2.1-1.8H15a6 6 0 0 0 6-6"/></svg>';
  const engr='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
    const sino='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8"/><path d="M13.7 20a2 2 0 0 1-3.4 0"/></svg>';
  return '<div class="brandrow"><button class="brandlogo" id="logo-ajustes" aria-label="Configurações" title="Configurações" style="padding:0;overflow:hidden;background:none"><img src="icons/logo.svg?v=3118" alt="" style="width:100%;height:100%;display:block;border-radius:inherit"></button><div><div class="brandname">Finanças <span class="pro">PRO</span></div>'+
  '<div class="brandsub">Muse AI sincronizado</div></div>'+
  '<div class="topicons"><button class="iconbtn" id="engrenagem" aria-label="Configurações">'+engr+'</button><button class="iconbtn" id="tema" aria-label="Trocar paleta de cores">'+pal+'</button>'+
  '<button class="iconbtn" id="sino" aria-label="Contas a pagar">'+sino+(pend?'<span class="dot"></span>':'')+'</button></div></div>'+
  '<div class="saudacao"><div style="min-width:0"><small>'+(sub||'Bem-vindo de volta,')+'</small><div class="hello">'+titulo+'</div></div>'+
  '<div class="mespill"><button data-m="-1" aria-label="Mês anterior">‹</button><b>'+mesNome(S.mes)+'</b><button data-m="1" aria-label="Próximo mês">›</button></div></div>'+
  (DEMO_MODE()?'<div class="banner">Modo demonstração com dados de exemplo. Nada é salvo de verdade.</div>':'')+
  (S.offline?'<div class="banner off">Sem conexão com o banco de dados. Mostrando os últimos dados salvos no aparelho.</div>':'');
}
/* ícones de linha (24×24) por categoria; categorias novas caem no emoji */
const SVG=(d,w)=>'<svg viewBox="0 0 24 24" width="'+(w||20)+'" height="'+(w||20)+'" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+d+'</svg>';
const P=d=>'<path d="'+d+'"/>';
const ICON={
  'Moradia':P('M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z'),
  'Contas':P('M13 2 4 14h7l-1 8 9-12h-7z'),
  'Mercado':'<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/>'+P('M2.5 3h2.2l2.4 11.2a2 2 0 0 0 2 1.6h8.6a2 2 0 0 0 1.9-1.5L21 7H5.6'),
  'Transporte':P('M5 17H3v-5l2-5h14l2 5v5h-2')+'<circle cx="7.5" cy="17" r="2"/><circle cx="16.5" cy="17" r="2"/>'+P('M9.5 17h5M3 12h18'),
  'Saúde':P('M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7z'),
  'Educação':P('M4 19.5A2.5 2.5 0 0 1 6.5 17H20V2H6.5A2.5 2.5 0 0 0 4 4.5zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5'),
  'Lazer':'<circle cx="12" cy="12" r="9.5"/>'+P('M10 8.5 15.5 12 10 15.5z'),
  'Restaurante':P('M4 2v7a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2V2M7 2v20M20 15V2a4 4 0 0 0-4 4v7a2 2 0 0 0 2 2h2zm0 0v7'),
  'Compras':P('M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4zM3 6h18M16 10a4 4 0 0 1-8 0'),
  'Vestuário':P('M20.4 6.6 16 3a4 4 0 0 1-8 0L3.6 6.6 6 11l2-1v11h8V10l2 1z'),
  'Assinaturas':P('M17 2l4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3'),
  'Poupança':P('M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v3h-4a2 2 0 0 0 0 4h4v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5'),
  'Investimento':P('M22 7l-8.5 8.5-5-5L2 17M16 7h6v6'),
  'Dívidas':'<rect x="2" y="5" width="20" height="14" rx="2.5"/>'+P('M2 10h20M6 15h4'),
  'Outros':P('M21 8 12 3 3 8v8l9 5 9-5zM3 8l9 5 9-5M12 13v8'),
  'Animais':'<circle cx="5" cy="10" r="2"/><circle cx="9.5" cy="5" r="2"/><circle cx="14.5" cy="5" r="2"/><circle cx="19" cy="10" r="2"/>'+P('M8.5 21c-1.8 0-2.8-1.3-2.8-2.8 0-2.6 3-6.2 6.3-6.2s6.3 3.6 6.3 6.2c0 1.5-1 2.8-2.8 2.8-1.2 0-2.2-.6-3.5-.6s-2.3.6-3.5.6z')
};
const icoCat=(cat,w)=>ICON[cat]?SVG(ICON[cat],w):'<span style="font-size:'+((w||20)*.9)+'px;line-height:1">'+emo(cat)+'</span>';
function icone(cat){const c=corCat(cat);return '<div class="ico" style="color:'+c+';background:color-mix(in srgb,'+c+' 13%,transparent)">'+icoCat(cat)+'</div>';}
const OLHO=SVG(P('M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z')+'<circle cx="12" cy="12" r="3"/>',20);
const SOL=SVG('<circle cx="12" cy="12" r="4.5"/>'+P('M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4'),20);
const LUA=SVG(P('M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z'),20);
const OLHO_OFF=SVG(P('M9.9 4.2A10.6 10.6 0 0 1 12 4c6.4 0 10 7 10 7a17.6 17.6 0 0 1-2.2 3.2M6.6 6.6A17.4 17.4 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2M2 2l20 20'),20);
function itemHtml(l){
  const k=l.compra&&cartao(l.compra.cartao);
  const rec=l.natureza==='receita';return '<button class="item" '+(l.compra?'data-compra-ed="'+l.compra.id+'"':'data-edit="'+l.linha+'"')+'>'+icone(l.cat)+'<div style="min-width:0"><div class="d">'+esc(l.desc||l.sub||l.cat)+(l.recorrente?' <span class="who" style="--c:var(--brand)">fixo</span>':'')+'</div><div class="small muted sm">'+tag(l.quem)+' '+(l.compra?esc(k?k.nome:'Cartão')+' · ':'')+esc(l.cat)+(l.sub?' · '+esc(l.sub):'')+'</div></div><div class="val num"'+(rec?' style="color:var(--pos)"':'')+'>'+(rec?'+':'−')+brl(l.valor)+'</div></button>';
}
function vazio(msg){return '<div class="empty"><b>'+(msg||'Nenhum gasto neste mês')+'</b>Toque no + para registrar.</div>';}

function vInicio(){
  const L=doMes(S.mes),gasto=soma(L),rendaTotal=rendaMes(S.mes),extra=soma(receitasMes(S.mes)),sobra=rendaTotal-gasto;
  const pct=rendaTotal?gasto/rendaTotal*100:0,pc=Math.min(100,pct);
  const R=34,C=2*Math.PI*R,cor=pct>90?'#FF7A6B':pct>70?'#FFB547':'#7BE0B5';
  let h=topo('Olá, '+esc(S.me?S.me.nome:''));
  h+='<div class="hero"><div class="hero-top"><div class="lbl">'+(sobra>=0?'Saldo da casa':'Faltando no mês')+'</div>'+
     '<button class="eye" id="olho" aria-label="'+(S.oculto?'Mostrar valores':'Ocultar valores')+'" aria-pressed="'+!!S.oculto+'">'+(S.oculto?OLHO_OFF:OLHO)+'</button></div>'+
     '<div class="hero-mid"><div style="min-width:0;flex:1"><div class="big num">'+(sobra<0&&!S.oculto?'−':'')+brl(Math.abs(sobra))+'</div>'+
     '<div class="bar"><i style="width:'+pc+'%;background:'+cor+'"></i></div></div>'+
     '<svg class="ring" viewBox="0 0 84 84" role="img" aria-label="'+Math.round(pct)+'% da renda gasto"><circle cx="42" cy="42" r="'+R+'" stroke="rgba(255,255,255,.18)"/>'+
     '<circle cx="42" cy="42" r="'+R+'" stroke="'+cor+'" stroke-dasharray="'+(C*pc/100).toFixed(1)+' '+C.toFixed(1)+'" transform="rotate(-90 42 42)"/>'+
     '<text x="42" y="47" text-anchor="middle">'+Math.round(pct)+'%</text></svg></div>'+
     '<div class="row num"><div><small>Gasto no mês</small><b>'+brl(gasto)+'</b> <em>'+(rendaTotal?pct.toFixed(1).replace('.',','):'0')+'%</em></div><div style="text-align:right"><small>Renda do mês</small><b>'+brl(rendaTotal)+'</b>'+(extra?'<div style="font-size:11px;opacity:.85">base '+brl(S.renda)+' + extras '+brl(extra)+'</div>':'')+'</div></div></div>';
  h+=cardSaldos();
  h+=cardContas();
  h+=cardCartoes();
  // 50-30-20
  h+='<h2>Regra 50-30-20</h2><div class="card rule">';
  TIPOS.forEach((t,i)=>{
    const v=soma(L.filter(l=>tipoReal(l)===t)),p=rendaTotal?v/rendaTotal:0,meta=S.metas[i]||0;
    const escala=Math.max(meta*1.6,p,.01);
    const acima=t!=='Poupança/Dívida'&&p>meta;
    h+='<div><div class="r-top"><b>'+t+'</b><span class="num"><b>'+Math.round(p*100)+'%</b> <span class="muted small">meta '+Math.round(meta*100)+'%</span></span></div>'+
       '<div class="track"><i style="width:'+Math.min(100,p/escala*100)+'%;background:'+TCOR[t]+'"></i><s style="left:'+Math.min(100,meta/escala*100)+'%"></s></div>'+
       '<div class="small '+(acima?'':'muted')+'" style="margin-top:4px;'+(acima?'color:var(--neg)':'')+'">'+brl(v)+(acima?' · acima da meta':'')+'</div></div>';
  });
  const semTipo=soma(L.filter(l=>!tipoReal(l)));
  if(semTipo)h+='<div class="small muted">'+brl(semTipo)+' sem tipo definido (fora da regra)</div>';
  h+='</div>';
  // categorias
  const porCat={};L.forEach(l=>porCat[l.cat]=(porCat[l.cat]||0)+l.valor);
  const cats=Object.entries(porCat).sort((a,b)=>b[1]-a[1]);
  h+='<h2>Por categoria</h2><div class="card">';
  if(!cats.length)h+=vazio();
  else{h+='<div class="cats">';const max=cats[0][1];
    cats.forEach(([c,v])=>{
      h+='<div class="cat">'+icone(c)+'<div><div class="nm">'+esc(c)+'</div><div class="mini" style="width:'+(v/max*100)+'%"><i style="width:100%;background:'+corCat(c)+'"></i></div></div><div class="val num">'+brl(v)+'<div class="small muted" style="font-weight:500">'+(gasto?Math.round(v/gasto*100):0)+'%</div></div></div>';});
    h+='</div>';}
  h+='</div>';
  h+='<h2>Gasto por dia</h2><div class="card chart">'+graficoDias(L)+'</div>';
  const ult=[...todosMes(S.mes)].sort((a,b)=>b.data.localeCompare(a.data)||(+b.linha||0)-(+a.linha||0)).slice(0,6);
  h+='<h2>Últimos lançamentos</h2><div class="card list">'+(ult.length?ult.map(itemHtml).join(''):vazio())+'</div>';
  return h;
}

/* visual de cada banco pelo nome do cartão: fundo do cartão, cor do selo e a marca */
const BANCOS=[
  [/nu ?bank|^nu\b/i,'linear-gradient(135deg,#8A05BE,#5B0C8C)','#820AD1','<b style="font:800 15px/1 var(--b);letter-spacing:-.5px">nu</b>'],
  [/infinit/i,'linear-gradient(135deg,#2A2A2A,#0B0B0B)','#111',SVG(P('M8.5 15.5c-2 0-3.5-1.6-3.5-3.5S6.5 8.5 8.5 8.5c3.5 0 3.5 7 7 7 2 0 3.5-1.6 3.5-3.5s-1.5-3.5-3.5-3.5c-3.5 0-3.5 7-7 7z'),22)],
  [/\bpan\b/i,'linear-gradient(135deg,#1A8FE0,#0062B5)','#fff','<b style="font:800 20px/1 var(--b);color:#0A73C9;position:relative">P<i style="position:absolute;top:-3px;left:-4px;width:6px;height:6px;border-radius:50%;background:#F7941D"></i></b>'],
  [/inter\b/i,'linear-gradient(135deg,#FF8A00,#E25B00)','#FF7A00','<b style="font:800 14px/1 var(--b)">inter</b>'],
  [/ita[uú]/i,'linear-gradient(135deg,#F28500,#D45F00)','#003A8F','<b style="font:800 13px/1 var(--b);color:#FFD200">itaú</b>'],
  [/bradesco/i,'linear-gradient(135deg,#D3112B,#9E0B20)','#CC092F','<b style="font:800 18px/1 var(--b)">b</b>'],
  [/santander/i,'linear-gradient(135deg,#EC1C24,#B5121A)','#EC0000','<b style="font:800 18px/1 var(--b)">s</b>'],
  [/\bc6\b/i,'linear-gradient(135deg,#3A3A3A,#121212)','#1E1E1E','<b style="font:800 15px/1 var(--b)">C6</b>'],
  [/caixa/i,'linear-gradient(135deg,#1C6DB8,#0B4C8C)','#005CA9','<b style="font:800 18px/1 var(--b);color:#F7941D">X</b>'],
  [/mercado ?pago/i,'linear-gradient(135deg,#00A8E8,#0079C1)','#00B1EA','<b style="font:800 13px/1 var(--b)">MP</b>'],
  [/picpay/i,'linear-gradient(135deg,#21C25E,#119647)','#21C25E','<b style="font:800 13px/1 var(--b)">pic</b>'],
  [/banco do brasil|\bbb\b/i,'linear-gradient(135deg,#2B5CB8,#163C85)','#FCF000','<b style="font:800 14px/1 var(--b);color:#2B5CB8">BB</b>']
];
function banco(c,i){const b=BANCOS.find(b=>b[0].test(c.nome));if(b)return{fundo:b[1],selo:b[2],marca:b[3]};
  const cor=PAL[i%PAL.length];return{fundo:'linear-gradient(135deg,'+cor+',color-mix(in srgb,'+cor+' 70%,#000))',selo:'rgba(255,255,255,.18)',marca:'<b style="font:800 17px/1 var(--b)">'+ini(c.nome)+'</b>'};}

/* saldo em conta: dinheiro real em cada conta, separado da sobra do mês */
function cardSaldos(){
  if(!S.saldos.length)return '';
  const total=S.saldos.reduce((a,c)=>a+(c.saldo==null?0:+c.saldo),0);
  let h='<div class="h2row"><h2>Saldo em conta</h2></div><div class="card list">';
  h+='<div class="kv" style="padding-top:0"><span>Total em conta</span><b class="num" style="color:'+(total<0?'var(--neg)':'var(--pos)')+'">'+brl(total)+'</b></div>';
  S.saldos.forEach(c=>{
    h+='<button class="item" data-saldo="'+c.id+'">'+icone('Dívidas')+'<div style="min-width:0"><div class="d">'+esc(c.nome)+'</div><div class="small muted sm">'+tag(c.dono)+(c.atualizado_em?' · atualizado '+esc(c.atualizado_em.slice(8,10)+'/'+c.atualizado_em.slice(5,7)):'')+'</div></div><div class="val num">'+(c.saldo==null?'<span class="muted small">a confirmar</span>':brl(+c.saldo))+'</div></button>';
  });
  h+='<div class="small muted" style="padding:8px 2px 0">Dinheiro real nas contas — diferente da sobra do mês, que é renda menos gastos lançados. Toque numa conta para ajustar o saldo.</div></div>';
  return h;
}
function abrirSaldo(c){
  if(!c)return;
  if(S.offline&&!DEMO_MODE()){toast('Sem conexão. Tente de novo quando a internet voltar.');return;}
  F={modo:'saldo',orig:c};
  abrirSheet('<div class="grab"></div><h3 id="sheetTitle">Saldo — '+esc(c.nome)+'</h3>'+
    '<div class="small muted">'+esc(pessoa(c.dono).nome)+' · informe o saldo atual da conta, como aparece no banco.</div>'+
    '<label class="lab" for="s-valor">Saldo atual (R$)</label><input class="inp num" id="s-valor" inputmode="decimal" placeholder="0,00" value="'+(c.saldo==null?'':(+c.saldo).toFixed(2).replace('.',','))+'">'+
    '<div class="err" id="s-err"></div><div class="actions"><button class="btn ghost" id="s-cancel">Cancelar</button><button class="btn" id="s-ok">Salvar saldo</button></div>');
  $('#s-cancel').onclick=fecharForm;
  $('#s-ok').onclick=async()=>{
    const valor=parseValor($('#s-valor').value);
    if(isNaN(valor)){$('#s-err').textContent='Confira o valor.';return;}
    const b=$('#s-ok');b.disabled=true;b.textContent='Salvando…';
    try{receber(await api('saldo_salvar',{id:c.id,saldo:Math.round(valor*100)/100}));fecharForm();render();toast('Saldo atualizado');}
    catch(e){if(F)$('#s-err').textContent=e.message;b.disabled=false;b.textContent='Tentar de novo';}
  };
  setTimeout(()=>{const i=$('#s-valor');if(i)i.focus();},60);
}

function cardCartoes(){
  let h='<div class="h2row"><h2>Cartões de crédito</h2>'+(S.temCartoes?'<button class="link" id="cc-novo">+ Cartão</button>':'')+'</div>';
  if(!S.temCartoes)return h+'<div class="card small muted">Para usar os cartões, fale com o Muse para configurar.</div>';
  if(!S.cartoes.length)return h+'<div class="card"><div class="empty"><b>Nenhum cartão cadastrado</b>Toque em “+ Cartão” para adicionar.</div></div>';
  const fat=S.cartoes.map(c=>fatura(c.id,S.mes)),tf=fat.reduce((a,b)=>a+b,0);
  const lim=S.cartoes.reduce((a,c)=>a+c.limite,0),us=S.cartoes.reduce((a,c)=>a+usado(c.id,S.mes),0);
  h+='<div class="card"><div class="kv" style="padding-top:0"><span>Faturas de '+MESES[+S.mes.slice(5)-1]+'</span><b class="num">'+brl(tf)+'</b></div>'+
     '<div class="kv"><span>Limite livre (todos)</span><b class="num" style="color:'+(lim-us<0?'var(--neg)':'var(--pos)')+'">'+brl(lim-us)+'</b></div><div class="ccs">';
  S.cartoes.forEach((c,i)=>{const u=usado(c.id,S.mes),livre=c.limite-u,p=c.limite?Math.min(100,u/c.limite*100):(u?100:0),b=banco(c,i);
    const alerta=p>=90?'#FF8A80':p>=70?'#FFD166':'#fff';
    h+='<button class="ccard" data-cartao="'+c.id+'" style="background:'+b.fundo+'"><div class="logo" style="background:'+b.selo+'">'+b.marca+'</div>'+
      '<div style="min-width:0"><div class="cn"><span>'+esc(c.nome)+'</span>'+(c.dono?'<span class="own">'+esc(pessoa(c.dono).nome)+'</span>':'')+'</div>'+
      '<div class="cbar"><i style="width:'+p+'%;background:'+alerta+'"></i></div>'+
      '<div class="cu num">Livre <b>'+brl0(livre)+'</b> de '+(S.oculto?'••••':c.limite.toLocaleString('pt-BR',{maximumFractionDigits:0}))+(c.dia_vencimento?' · vence dia '+c.dia_vencimento:'')+(c.dia_fechamento?' · fecha dia '+c.dia_fechamento:'')+'</div></div>'+
      '<div class="cf num">'+brl(fat[i])+'<small>fatura</small></div></button>';});
  return h+'</div><button class="btn ghost lancar" id="cc-lancar">'+SVG(ICON['Dívidas'],20)+' Lançar compra no cartão</button></div>';
}

function graficoDias(L){
  const[y,m]=S.mes.split('-').map(Number),n=new Date(y,m,0).getDate(),d=Array(n).fill(0);
  L.forEach(l=>{d[+l.data.slice(8,10)-1]+=l.valor;});
  const maior=Math.max(...d),max=Math.max(maior,1),W=320,H=120,bw=W/n,hojeIso=isoHoje();
  let s='<svg viewBox="0 0 '+W+' '+(H+18)+'" role="img" aria-label="Gasto por dia do mês">';
  d.forEach((v,i)=>{const h=v/max*(H-6);const dia=S.mes+'-'+String(i+1).padStart(2,'0');
    s+='<rect x="'+(i*bw+1).toFixed(1)+'" y="'+(H-Math.max(h,v?2:0)).toFixed(1)+'" width="'+(bw-2).toFixed(1)+'" height="'+Math.max(h,v?2:0).toFixed(1)+'" rx="2" fill="'+(dia===hojeIso?'var(--want)':'var(--brand)')+'"><title>Dia '+(i+1)+': '+brl(v)+'</title></rect>';});
  s+='<line x1="0" x2="'+W+'" y1="'+H+'" y2="'+H+'" stroke="var(--line)"/>';
  [1,8,15,22,29].filter(x=>x<=n).forEach(x=>{s+='<text x="'+((x-.5)*bw)+'" y="'+(H+14)+'" font-size="9" fill="var(--muted)" text-anchor="middle">'+x+'</text>';});
  return s+'</svg><div class="small muted">Maior gasto em um dia: <b class="num">'+brl(maior)+'</b></div>';
}

function vExtrato(){
  const M=todosMes(S.mes);let L=M;
  if(S.pessoa)L=L.filter(l=>(l.quem||'-')===S.pessoa);
  if(S.filtro)L=L.filter(l=>l.cat===S.filtro);
  if(S.busca){const q=S.busca.toLowerCase();L=L.filter(l=>(l.desc+' '+l.sub+' '+l.cat).toLowerCase().includes(q));}
  L=[...L].sort((a,b)=>b.data.localeCompare(a.data)||(+b.linha||0)-(+a.linha||0));
  const catsMes=[...new Set(M.map(l=>l.cat))];
  let h=topo('Extrato','Histórico do mês');
  h+='<input class="search" id="busca" type="search" placeholder="Buscar lançamento" value="'+esc(S.busca)+'" style="margin-top:8px">';
  const pp=pessoas();if(M.some(l=>!pp.some(p=>p.id===l.quem)))pp.push({id:'-',nome:'Sem autor'});
  h+='<div class="chips" aria-label="Filtrar por pessoa"><button class="chip" data-p="" aria-pressed="'+(!S.pessoa)+'">Todos</button>'+pp.map(p=>'<button class="chip" data-p="'+esc(p.id)+'" aria-pressed="'+(S.pessoa===p.id)+'">'+esc(p.nome)+'</button>').join('')+'</div>';
  h+='<div class="chips" aria-label="Filtrar por categoria" style="padding-top:0"><button class="chip" data-f="" aria-pressed="'+(!S.filtro)+'">Todas</button>'+catsMes.map(c=>'<button class="chip" data-f="'+esc(c)+'" aria-pressed="'+(S.filtro===c)+'"><span style="display:inline-flex;vertical-align:-3px;margin-right:4px">'+icoCat(c,15)+'</span>'+esc(c)+'</button>').join('')+'</div>';
  h+='<div class="small muted" style="margin:0 4px 4px">'+L.length+' lançamento'+(L.length===1?'':'s')+' · gastos <b class="num">'+brl(soma(L.filter(l=>l.natureza!=='receita')))+'</b> · receitas <b class="num" style="color:var(--pos)">'+brl(soma(L.filter(l=>l.natureza==='receita')))+'</b></div>';
  if(!L.length)return h+'<div class="card">'+vazio(M.length?'Nada encontrado com esse filtro':'')+'</div>';
  h+='<div class="card list">';let dia='';
  L.forEach(l=>{if(l.data!==dia){dia=l.data;const[yy,mm,dd]=dia.split('-').map(Number);const dt=new Date(yy,mm-1,dd);
    h+='<div class="day">'+dt.toLocaleDateString('pt-BR',{weekday:'long',day:'numeric',month:'short'})+' · gastos '+brl(soma(L.filter(x=>x.data===dia&&x.natureza!=='receita')))+'</div>';}
    h+=itemHtml(l);});
  return h+'</div>';
}

function vRel(){
  let h=topo('Relatórios','Análise do mês');
  const L=doMes(S.mes),rec=soma(receitasMes(S.mes)),gastoMes=soma(L),rendaTotal=rendaMes(S.mes);
  h+='<h2>Resumo do mês</h2><div class="card"><div class="kv" style="padding-top:0"><span>Renda base</span><b class="num">'+brl(S.renda)+'</b></div><div class="kv"><span>Receitas extras</span><b class="num" style="color:var(--pos)">+'+brl(rec)+'</b></div><div class="kv"><span>Gastos</span><b class="num">−'+brl(gastoMes)+'</b></div><div class="kv"><span>Saldo do mês</span><b class="num" style="color:'+(rendaTotal-gastoMes<0?'var(--neg)':'var(--pos)')+'">'+brl(rendaTotal-gastoMes)+'</b></div><button class="btn ghost" id="rel-csv" style="width:100%;margin-top:8px">Exportar planilha (CSV)</button></div>';
  const sem=[0,0,0,0,0];
  L.forEach(l=>{const d=+l.data.slice(8,10);sem[Math.min(4,Math.floor((d-1)/7))]+=l.valor;});
  const ms=Math.max(...sem,1);
  h+='<h2>Gasto por semana</h2><div class="card cats">';
  ['1 a 7','8 a 14','15 a 21','22 a 28','29 a 31'].forEach((r,i)=>{h+='<div class="cat" style="grid-template-columns:70px 1fr auto"><div class="small muted">Dias '+r+'</div><div class="mini" style="height:10px;margin:0"><i style="width:'+(sem[i]/ms*100)+'%;background:var(--brand)"></i></div><div class="val num">'+brl0(sem[i])+'</div></div>';});
  h+='</div>';
  // comparação, total e por pessoa
  const ant=somaMes(S.mes,-1),A=doMes(ant),g=soma(L),ga=soma(A);
  const varia=(a,b)=>{const d=b?(a-b)/b*100:null;return '<b class="num" style="color:'+(d===null?'var(--muted)':d>0?'var(--neg)':'var(--pos)')+'">'+(d===null?'sem dados':(d>0?'+':'')+d.toFixed(1).replace('.',',')+'%')+'</b>';};
  h+='<h2>Comparado a '+MESES[+ant.slice(5)-1]+'</h2><div class="card"><div class="kv"><span>Este mês</span><b class="num">'+brl(g)+'</b></div><div class="kv"><span>Mês anterior</span><b class="num">'+brl(ga)+'</b></div><div class="kv"><span>Variação da casa</span>'+varia(g,ga)+'</div>'+
    pessoas().map(p=>{const a=soma(L.filter(l=>l.quem===p.id)),b=soma(A.filter(l=>l.quem===p.id));return '<div class="kv"><span>'+tag(p.id)+' '+brl(a)+' <span class="muted small">(antes '+brl0(b)+')</span></span>'+varia(a,b)+'</div>';}).join('')+'</div>';
  // 6 meses empilhado por tipo
  const meses=[];for(let i=5;i>=0;i--)meses.push(somaMes(S.mes,-i));
  const dados=meses.map(m=>TIPOS.map(t=>soma(doMes(m).filter(l=>tipoReal(l)===t))));
  const mx=Math.max(...dados.map(x=>x.reduce((a,b)=>a+b,0)),rendaTotal,1);
  const W=320,H=150,bw=W/6;
  let s='<svg viewBox="0 0 '+W+' '+(H+20)+'" role="img" aria-label="Gastos dos últimos 6 meses">';
  if(rendaTotal){const yr=H-rendaTotal/mx*(H-8);s+='<line x1="0" x2="'+W+'" y1="'+yr+'" y2="'+yr+'" stroke="var(--pos)" stroke-dasharray="4 4"/><text x="'+W+'" y="'+(yr-4)+'" font-size="9" text-anchor="end" fill="var(--pos)">renda</text>';}
  dados.forEach((d,i)=>{let y=H;d.forEach((v,j)=>{const hh=v/mx*(H-8);y-=hh;if(hh>0)s+='<rect x="'+(i*bw+bw*.22)+'" y="'+y+'" width="'+bw*.56+'" height="'+hh+'" fill="'+TCOR[TIPOS[j]]+'"><title>'+TIPOS[j]+': '+brl(v)+'</title></rect>';});
    s+='<text x="'+(i*bw+bw/2)+'" y="'+(H+14)+'" font-size="10" text-anchor="middle" fill="'+(meses[i]===S.mes?'var(--ink)':'var(--muted)')+'" font-weight="'+(meses[i]===S.mes?700:400)+'">'+MES3[+meses[i].slice(5)-1]+'</text>';});
  s+='</svg>';
  h+='<h2>Últimos 6 meses</h2><div class="card chart">'+s+'<div class="legend">'+TIPOS.map(t=>'<span style="--c:'+TCOR[t]+'">'+t+'</span>').join('')+'</div></div>';
  // por pessoa nos 6 meses
  h+='<h2>Por pessoa, mês a mês</h2><div class="card">'+meses.slice().reverse().map(m=>{const M=doMes(m);
    return '<div class="kv"><span style="text-transform:capitalize">'+MES3[+m.slice(5)-1]+' '+m.slice(0,4)+'</span><span class="num small">'+porPessoa(M).map(p=>'<span style="color:'+p.cor+';font-weight:700">'+brl0(p.v)+'</span>').join(' · ')+'</span></div>';}).join('')+
    '<div class="legend">'+pessoas().map(p=>'<span style="--c:'+p.cor+'">'+esc(p.nome)+'</span>').join('')+'</div></div>';
  const sub={};L.forEach(l=>{const k=(l.sub||l.desc||l.cat);sub[k]=(sub[k]||0)+l.valor;});
  const top=Object.entries(sub).sort((a,b)=>b[1]-a[1]).slice(0,5);
  h+='<h2>Onde mais gastou</h2><div class="card">'+(top.length?top.map(([k,v],i)=>'<div class="kv"><span>'+(i+1)+'. '+esc(k)+'</span><b class="num">'+brl(v)+'</b></div>').join(''):vazio())+'</div>';
  return h;
}

function vProj(){
  let h=topo('Projeção','Metas e saúde financeira');
  const atual=mesDe(isoHoje()),renda=rendaMes(S.mes),L=doMes(S.mes),gasto=soma(L);
  const fixos=soma(S.recorrentes.filter(r=>r.ativo));
  // próximos 6 meses: renda conhecida x compromissos (parcelas + fixos)
  let acum=0,rows='';
  for(let i=0;i<6;i++){const m=somaMes(atual,i),r=rendaMes(m);
    const parc=soma(parcelasDoMes(m)),comp=parc+fixos,livre=r-comp;acum+=livre;
    rows+='<div class="kv"><span style="text-transform:capitalize">'+MES3[+m.slice(5)-1]+' '+m.slice(0,4)+'<div class="small muted">renda '+brl0(r)+' · compromissos '+brl0(comp)+'</div></span><b class="num" style="color:'+(livre<0?'var(--neg)':'var(--pos)')+'">'+brl0(livre)+'</b></div>';}
  h+='<h2>Próximos 6 meses</h2><div class="card">'+rows+
     '<div class="kv"><span><b>Livre acumulado em 6 meses</b><div class="small muted">antes dos gastos do dia a dia</div></span><b class="num" style="color:'+(acum<0?'var(--neg)':'var(--pos)')+'">'+brl(acum)+'</b></div></div>';
  // metas 50-30-20
  const porTipo=t=>soma(L.filter(l=>tipoReal(l)===t));
  const nec=porTipo('Necessidade'),des=porTipo('Desejo'),pou=porTipo('Poupança/Dívida');
  const meta=(nome,valor,alvo)=>{const pct=renda?valor/renda*100:0,ok=pct<=alvo;
    return '<div class="kv"><span>'+nome+'<div class="small muted">'+brl(valor)+' · '+pct.toFixed(0)+'% da renda (meta até '+alvo+'%)</div></span><b class="num" style="color:'+(ok?'var(--pos)':'var(--neg)')+'">'+(ok?'✓ dentro':'acima')+'</b></div>';};
  h+='<h2>Metas do mês (regra 50-30-20)</h2><div class="card">'+
     meta('Necessidades',nec,50)+meta('Desejos',des,30)+
     '<div class="kv"><span>Guardar / pagar dívida<div class="small muted">meta: guardar '+brl(renda*.2)+' (20% da renda)</div></span><b class="num">'+brl(pou)+'</b></div>'+
     '<div class="kv"><span><b>Podem gastar sem estourar</b><div class="small muted">renda − gasto lançado − reserva de 20%</div></span><b class="num" style="color:'+(renda-gasto-renda*.2<0?'var(--neg)':'var(--pos)')+'">'+brl(renda-gasto-renda*.2)+'</b></div></div>';
  // onde gasta mais / menos
  const cats={};L.forEach(l=>{cats[l.cat]=(cats[l.cat]||0)+l.valor;});
  const ord=Object.entries(cats).sort((a,b)=>b[1]-a[1]);
  h+='<h2>Onde estão gastando</h2><div class="card cats">'+(ord.length?ord.map(([k,v])=>
     '<div class="cat" style="grid-template-columns:1fr auto"><div>'+esc(k)+'<div class="mini" style="height:8px;margin:4px 0 0"><i style="width:'+(gasto?v/gasto*100:0)+'%;background:'+corCat(k)+'"></i></div></div><div class="val num">'+brl(v)+'<div class="small muted">'+(gasto?(v/gasto*100).toFixed(0):0)+'%</div></div></div>').join(''):vazio())+'</div>';
  // saúde financeira: dicas pelos números
  const dicas=[];
  const parcMes=soma(parcelasDoMes(S.mes));
  if(renda&&parcMes/renda>.3)dicas.push('As parcelas de cartão consomem '+(parcMes/renda*100).toFixed(0)+'% da renda do mês. Evitem novas compras parceladas até caírem abaixo de 30%.');
  S.cartoes.forEach(c=>{const u=c.limite?usado(c.id,S.mes)/c.limite*100:0;
    if(u>=90)dicas.push('O cartão '+c.nome+' está com '+u.toFixed(0)+'% do limite usado. Priorizem pagar a fatura em dia para não travar o limite.');});
  if(renda&&fixos/renda>.3)dicas.push('Os gastos fixos somam '+brl(fixos)+' ('+(fixos/renda*100).toFixed(0)+'% da renda). Revisem assinaturas que não usam.');
  if(ord.length)dicas.push('A maior categoria é '+ord[0][0]+' ('+brl(ord[0][1])+'). Um corte de 10% aí libera '+brl(ord[0][1]*.1)+' por mês.');
  if(renda-gasto>0)dicas.push('O mês está no azul em '+brl(renda-gasto)+'. Separem pelo menos '+brl(renda*.2)+' para a reserva antes de gastar o restante.');
  else dicas.push('O mês está no vermelho em '+brl(gasto-renda)+'. Cortem primeiro os Desejos ('+brl(des)+') até voltar ao azul.');
  dicas.push('Meta de reserva: juntar 3 meses de renda ('+brl(renda*3)+'). Guardando 20% ao mês, levam cerca de 15 meses.');
  h+='<h2>Para melhorar a saúde financeira</h2><div class="card">'+dicas.map(d=>'<div class="kv"><span>'+esc(d)+'</span></div>').join('')+'</div>';
  return h;
}


function vAjustes(){
  const me=pessoa(S.me&&S.me.id);
  let h='<div class="top"><div class="hello">Ajustes</div><button class="tema" id="tema" aria-label="'+(escuroAgora()?'Usar tema claro':'Usar tema escuro')+'">'+(escuroAgora()?SOL:LUA)+'</button></div>';
  h+='<div class="card prow"><div class="av" style="--c:'+me.cor+'">'+ini(me.nome)+'</div><div><b>'+esc(me.nome)+'</b><div class="small muted">Seus lançamentos aparecem com o seu nome para os dois.</div></div><button class="btn ghost" id="aj-sair" style="flex:0 0 auto;padding:10px 14px">Sair</button></div>';
  h+='<h2>Aparência</h2><div class="card"><div class="paletas">'+PALETAS.map(p=>'<button type="button" class="paleta" data-tema="'+p[0]+'" aria-pressed="'+(paletaAtual()===p[0])+'"><span class="amostra" style="background:'+p[3]+'"></span><span><b>'+p[1]+'</b><small>'+p[2]+'</small></span></button>').join('')+'</div>'+
     '<div class="small muted" style="margin-top:10px">Toque numa paleta para aplicar na hora. O botão no topo das telas alterna entre elas.</div></div>';
  h+='<h2>Renda e metas da casa</h2><div class="card"><label class="lab" for="aj-renda" style="margin-top:0">Renda base mensal (só o salário do Ezequias)</label><input class="inp num" id="aj-renda" inputmode="decimal" value="'+String(S.renda).replace('.',',')+'"><div class="small muted" style="margin-top:8px">Não some os dois aqui: o seguro-desemprego da Jaine e o VA já entram como receitas extras e o app soma sozinho na renda do mês.</div>'+
     '<label class="lab">Metas da regra (em %)</label><div class="seg">'+
     TIPOS.map((t,i)=>'<div><div class="small muted" style="margin-bottom:4px">'+t+'</div><input class="inp num" id="aj-m'+i+'" inputmode="numeric" value="'+Math.round((S.metas[i]||0)*100)+'"></div>').join('')+'</div>'+
     '<div class="err" id="aj-err"></div><div class="actions"><button class="btn" id="aj-salvar">Salvar ajustes</button></div></div>';
  h+='<div class="h2row"><h2>Gastos fixos mensais</h2><button class="link" id="rec-novo">+ Gasto fixo</button></div><div class="card list">'+
     (S.recorrentes.length?S.recorrentes.map(r=>'<button class="item" data-rec="'+r.id+'">'+icone(r.cat)+'<div style="min-width:0"><div class="d">'+esc(r.desc)+'</div><div class="small muted sm">'+tag(r.quem)+' todo dia '+r.dia+' · '+esc(r.cat)+(r.ativo?'':' · pausado')+'</div></div><div class="val num">'+brl(r.valor)+'</div></button>').join(''):'<div class="empty"><b>Nenhum gasto fixo</b>Cadastre aluguel, internet e assinaturas para entrarem todo mês.</div>')+'</div>';
  h+='<h2>Privacidade e avisos</h2><div class="card small"><div class="kv" style="padding-top:0"><span>Ocultar valores na tela</span><button class="btn ghost" id="aj-oculto" style="flex:0 0 auto;padding:8px 14px">'+(S.oculto?'Mostrar':'Ocultar')+'</button></div>'+
     '<div class="kv"><span>Backup automático</span><b>diário, de madrugada</b></div>'+
     '<div class="kv"><span>Aviso de vencimentos</span><b>manhã, no WhatsApp</b></div>'+
     '<div class="kv"><span>Resumo do mês</span><b>dia 1º, no WhatsApp</b></div>'+
     '<p class="muted" style="margin-bottom:0">Para mudar horários ou pausar avisos, é só pedir ao Muse no WhatsApp. Toque no símbolo R$ no topo para voltar aqui.</p></div>';
  h+='<h2>Planilha</h2><div class="card small"><p style="margin-top:0">Baixe todos os gastos, receitas e parcelas de cartão em CSV para abrir no Excel ou Google Planilhas.</p><button class="btn ghost" id="aj-csv" style="width:100%">Exportar planilha (CSV)</button></div>';
  h+='<h2>Sobre</h2><div class="card small"><p style="margin-top:0">Os lançamentos ficam no banco de dados do Neon, com o nome de quem lançou. O Muse faz backup diário, avisa vencimentos e manda o resumo do mês pelo WhatsApp. O app atualiza sozinho a cada 30 segundos.</p>'+
     '<button class="btn ghost" id="aj-atual" style="width:100%">Atualizar agora</button>'+
     '<p class="muted" style="margin-bottom:0">Versão '+VERSAO+(S.sync?' · atualizado às '+new Date(S.sync).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}):'')+'</p></div>';
  return h;
}

/* ---------- telas de entrada ---------- */
function gate(h){document.body.classList.add('gate');fecharForm();$('#app').innerHTML='<div class="gatebox">'+h+'</div>';}

function telaServidor(){
  gate('<div class="logo" style="width:88px;height:88px;margin:0 auto"><img src="icons/logo.svg?v=3118" alt="Minhas Finanças" style="width:100%;height:100%;display:block;border-radius:24px"></div><h1>Minhas Finanças</h1><p class="muted">O app ainda não está ligado ao banco de dados. Preencha <b>neonDataApiUrl</b> e <b>neonAuthUrl</b> no arquivo <b>web/config.js</b> (veja o README).</p>'+
    '<button class="link" id="g-demo">Só quero ver uma demonstração</button>');
  $('#g-demo').onclick=()=>{S.api='demo';LS.set('api','demo');S.me={id:'Eu',nome:'Eu'};S.token='demo';LS.set('me',JSON.stringify(S.me));LS.set('token','demo');iniciar();};
}

async function telaLogin(info){
  if(!info){
    gate('<div class="loading">Conectando…</div>');
    try{info=await api('ping');}
    catch(e){gate('<div class="empty"><b>Não consegui conectar</b>'+esc(e.message)+'</div><div class="actions"><button class="btn" id="g-re">Tentar de novo</button></div>');
      $('#g-re').onclick=()=>telaLogin();return;}
  }
  S.usuarios=info.usuarios.map(u=>({id:u.id,nome:u.nome}));
  let escolhido=null;
  gate('<div class="logo" style="width:88px;height:88px;margin:0 auto"><img src="icons/logo.svg?v=3118" alt="Minhas Finanças" style="width:100%;height:100%;display:block;border-radius:24px"></div><h1>Quem é você?</h1><p class="muted">Cada um entra com o seu PIN. Os dois veem todos os gastos da casa, com o nome de quem lançou.</p>'+
    '<div class="users">'+info.usuarios.map((u,i)=>'<button class="ubtn" data-u="'+esc(u.id)+'" aria-pressed="false" style="--c:var(--p'+(i%2)+')"><span class="av">'+ini(u.nome)+'</span>'+esc(u.nome)+(u.configurado?'':'<span class="small muted" style="font-weight:500">sem PIN</span>')+'</button>').join('')+'</div>'+
    '<label class="lab" for="g-pin">PIN</label><input class="inp pin" id="g-pin" type="password" inputmode="numeric" autocomplete="current-password" maxlength="8" placeholder="••••" disabled>'+
    '<div class="err" id="g-err"></div><div class="actions"><button class="btn" id="g-ok" disabled>Entrar</button></div>'+
    (API_URL?'':'<button class="link" id="g-api">Voltar</button>'));
  document.querySelectorAll('[data-u]').forEach(b=>b.onclick=()=>{
    escolhido=b.dataset.u;document.querySelectorAll('[data-u]').forEach(x=>x.setAttribute('aria-pressed',x===b));
    const u=info.usuarios.find(x=>x.id===escolhido);
    $('#g-err').textContent=u.configurado?'':'O PIN de '+u.nome+' ainda não foi criado. Fale com o Muse para configurar.';
    $('#g-pin').disabled=$('#g-ok').disabled=!u.configurado;if(u.configurado)$('#g-pin').focus();
  });
  if($('#g-api'))$('#g-api').onclick=telaServidor;
  const entrar=async()=>{
    const pin=$('#g-pin').value.trim();if(!escolhido||!pin)return;
    const b=$('#g-ok');b.disabled=true;b.textContent='Entrando…';
    try{const r=await api('login',{usuario:escolhido,pin});
      S.token=r.token;S.me=r.usuario;LS.set('token',r.token);LS.set('me',JSON.stringify(r.usuario));iniciar();}
    catch(e){$('#g-err').textContent=e.message;b.disabled=false;b.textContent='Entrar';$('#g-pin').select();}
  };
  $('#g-ok').onclick=entrar;$('#g-pin').onkeydown=e=>{if(e.key==='Enter')entrar();};
}

function sair(){
  S.token=null;S.me=null;S.pronto=false;S.lanc=[];
  LS.set('token',null);LS.set('me',null);LS.set('cache',null);
  if(DEMO_MODE()){S.api=API_URL;LS.set('api',null);DEMO=null;}
  S.api?telaLogin():telaServidor();
}

/* ---------- eventos ---------- */
function bind(){
  document.querySelectorAll('[data-m]').forEach(b=>b.onclick=()=>{S.mes=somaMes(S.mes,+b.dataset.m);S.filtro='';render();});
  document.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>abrirForm(S.lanc.find(l=>l.linha==b.dataset.edit)));
  document.querySelectorAll('[data-compra-ed]').forEach(b=>b.onclick=()=>abrirCompra(S.compras.find(x=>x.id===+b.dataset.compraEd),null));
  document.querySelectorAll('[data-f]').forEach(b=>b.onclick=()=>{S.filtro=b.dataset.f;render();});
  document.querySelectorAll('[data-p]').forEach(b=>b.onclick=()=>{S.pessoa=b.dataset.p;render();});
  const bu=$('#busca');if(bu)bu.oninput=()=>{S.busca=bu.value;render();};
  const on=(id,fn)=>{const e=$(id);if(e)e.onclick=fn;};
  on('#aj-salvar',salvarAjustes);on('#aj-atual',()=>carregar({aviso:true}));on('#aj-sair',sair);on('#aj-csv',exportarCSV);on('#rel-csv',exportarCSV);on('#rec-novo',()=>abrirRecorrente(null));document.querySelectorAll('[data-rec]').forEach(b=>b.onclick=()=>abrirRecorrente(S.recorrentes.find(r=>r.id===+b.dataset.rec)));
  document.querySelectorAll('[data-cartao]').forEach(b=>b.onclick=()=>abrirCartao(cartao(+b.dataset.cartao)));
  document.querySelectorAll('[data-saldo]').forEach(b=>b.onclick=()=>abrirSaldo(S.saldos.find(c=>c.id===+b.dataset.saldo)));
  document.querySelectorAll('[data-conta]').forEach(b=>b.onclick=()=>abrirConta(S.contas.find(c=>c.grupo===b.dataset.conta)));
  on('#ct-nova',()=>novaConta());
  on('#cc-novo',()=>abrirCartao(null));on('#cc-lancar',()=>abrirForm(null,{cartao:S.cartoes[0]&&S.cartoes[0].id}));
  on('#tema',alternarPaleta);on('#engrenagem',()=>{S.tab='ajustes';render();window.scrollTo(0,0);});on('#logo-ajustes',()=>{S.tab='ajustes';render();window.scrollTo(0,0);});on('#aj-oculto',()=>{S.oculto=!S.oculto;LS.set('oculto',S.oculto?'1':null);render();});on('#sino',()=>{S.tab='inicio';render();const p=(S.contas||[]).filter(c=>!c.pago).length;toast(p?p+' conta(s) a pagar em aberto':'Nenhuma conta a pagar em aberto');});
  document.querySelectorAll('[data-tema]').forEach(b=>b.onclick=()=>definirTema(b.dataset.tema));
  on('#olho',()=>{S.oculto=!S.oculto;LS.set('oculto',S.oculto?'1':null);render();});
}
document.querySelectorAll('.tab').forEach(t=>t.onclick=()=>{S.tab=t.dataset.tab;render();window.scrollTo(0,0);});
$('#fab').onclick=()=>{if(S.pronto)abrirForm(null);};
$('#scrim').onclick=fecharForm;
document.addEventListener('keydown',e=>{if(e.key==='Escape')fecharForm();});

/** "1.500" = mil e quinhentos; "1,5" e "1.5" = um e meio; "1.234,56" = mil duzentos... */
function parseValor(t){
  t=String(t).trim().replace(/[R$\s]/g,'');
  if(t.includes(','))t=t.replace(/\./g,'').replace(',','.');
  else if(/^\d{1,3}(\.\d{3})+$/.test(t))t=t.replace(/\./g,'');
  return t===''?NaN:Number(t);
}

let F=null;
/** l = gasto à vista para editar; o.compra = compra no cartão para editar; o.cartao = já abrir no modo cartão com esse cartão */
function abrirForm(l,o){
  o=o||{};
  if(S.offline&&!DEMO_MODE()){toast('Sem conexão. Tente de novo quando a internet voltar.');return;}
  const x=o.compra||null,temCC=S.temCartoes&&S.cartoes.length>0;
  const pf=o.prefill||{};
  F={orig:l||null,compra:x,natureza:l&&l.natureza==='receita'?'receita':'gasto',repetir:false,pag:x||o.cartao||pf.cartao?'cartao':'avista',cat:l?l.cat:x?x.cat||'':pf.cat||'',tipo:l?tipoReal(l):x?x.tipo||tipoDe(x.cat)||'':pf.tipo||tipoDe(pf.cat)||'',uid:novoUid(),
    cartao:x?x.cartao:(pf.cartao||o.cartao||(temCC?S.cartoes[0].id:null)),porParcela:false,voltar:o.voltar||null};
  const hoje=isoHoje(),dataPadrao=l?l.data:x?dataCompra(x):pf.data||(mesDe(hoje)===S.mes?hoje:S.mes+'-01');
  const editando=!!(l||x),quem=l?l.quem:x?x.quem:S.me&&S.me.id;
  let h='<div class="grab"></div><h3 id="sheetTitle">'+(l?'Editar lançamento':x?'Editar compra no cartão':'Novo lançamento')+'</h3>'+
    '<div class="small muted">'+(editando?'Lançado por ':'Lançando como ')+tag(quem)+'</div>'+
    (!editando?'<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px"><button type="button" class="btn ghost" id="f-falar">🎙️ Falar gasto</button><button type="button" class="btn ghost" id="f-cupom">📷 Escanear cupom</button></div><input type="file" id="f-foto" accept="image/*" capture="environment" hidden><div class="small muted" id="f-rapido-status" style="margin-top:6px"></div>':'')+
    (!x?'<div class="seg" id="f-nat" style="grid-template-columns:1fr 1fr;margin-top:12px"><button type="button" data-n="gasto">− Gasto</button><button type="button" data-n="receita">+ Receita</button></div>':'')+
    (temCC&&!editando?'<div class="seg" id="f-pag" style="grid-template-columns:1fr 1fr;margin-top:12px"><button type="button" data-g="avista">💵 À vista / Pix</button><button type="button" data-g="cartao">💳 Cartão de crédito</button></div>':'')+
    '<div id="f-ccmodo" class="seg" style="grid-template-columns:1fr 1fr;margin-top:12px"><button type="button" data-v="0">Valor total</button><button type="button" data-v="1">Valor da parcela</button></div>'+
    '<div class="amount"><span>R$</span><input id="f-valor" inputmode="decimal" placeholder="0,00" autocomplete="off" value="'+(l?l.valor.toFixed(2).replace('.',','):x?x.valor.toFixed(2).replace('.',','):pf.valor?pf.valor.toFixed(2).replace('.',','):'')+'" aria-label="Valor a lançar"></div>'+
    '<div id="f-cc">'+
      '<span class="lab">Cartão</span><div class="chips" id="f-cartao" style="flex-wrap:wrap;padding-top:0">'+S.cartoes.map(c=>'<button type="button" class="chip" data-k="'+c.id+'">💳 '+esc(c.nome)+'</button>').join('')+'</div>'+
      '<label class="lab" for="f-parc" style="margin-top:4px">Em quantas vezes</label><div style="display:grid;grid-template-columns:48px 1fr 48px;gap:8px">'+
      '<button type="button" class="btn ghost" id="f-menos" style="padding:10px" aria-label="Menos parcelas">−</button><input class="inp num" id="f-parc" inputmode="numeric" style="text-align:center;font-weight:700" value="'+(x?x.parcelas:pf.parcelas||1)+'"><button type="button" class="btn ghost" id="f-mais" style="padding:10px" aria-label="Mais parcelas">+</button></div>'+
      '<div class="small muted num" id="f-prev" style="margin-top:6px"></div>'+
    '</div>'+
    '<label class="lab" for="f-desc">Descrição</label><input class="inp" id="f-desc" maxlength="200" placeholder="Ex.: compras do mês" value="'+esc(l?l.desc:x?x.desc:pf.desc||'')+'">'+
    '<span class="lab">Categoria</span><div class="catgrid" id="f-cats"></div>'+
    '<label class="lab" for="f-sub">Subcategoria</label><input class="inp" id="f-sub" list="f-subs" maxlength="100" placeholder="Opcional" value="'+esc(l?l.sub:x?x.sub||'':'')+'"><datalist id="f-subs"></datalist>'+
    '<div id="f-tipobox"><span class="lab">Tipo</span><div class="seg" id="f-tipo">'+TIPOS.map(t=>'<button type="button" data-t="'+t+'">'+t+'</button>').join('')+'</div></div>'+
    (!editando?'<label class="lab" id="f-fixobox" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="f-fixo"> Repetir todo mês (gasto fixo)</label>':'')+
    '<label class="lab" for="f-data" id="f-datalab">Data</label><input class="inp" id="f-data" type="date" value="'+dataPadrao+'">'+
    '<div id="f-mesbox"><label class="lab" for="f-mes">Mês da 1ª parcela (fatura)</label><input class="inp" id="f-mes" type="month" value="'+(x?x.mes:pf.mes||mesDe(dataPadrao))+'"></div>'+
    '<div class="err" id="f-err"></div>'+
    '<div class="actions">'+(editando?'<button class="btn danger" id="f-del">Excluir</button>':'<button class="btn ghost" id="f-cancel">Cancelar</button>')+'<button class="btn" id="f-ok"></button></div>';
  abrirSheet(h);
  syncNat();syncTipo();syncSubs();syncPag();prevParc();
  if($('#f-nat'))$('#f-nat').onclick=e=>{const b=e.target.closest('[data-n]');if(!b)return;F.natureza=b.dataset.n;if(F.natureza==='receita'){F.pag='avista';if(!CATS_RECEITA.includes(F.cat))F.cat='Extra';}else if(CATS_RECEITA.includes(F.cat)&&!S.cats.includes(F.cat))F.cat='';syncNat();syncPag();};
  if($('#f-fixo'))$('#f-fixo').onchange=e=>{F.repetir=e.target.checked;};
  if($('#f-pag'))$('#f-pag').onclick=e=>{const b=e.target.closest('[data-g]');if(!b)return;F.pag=b.dataset.g;syncPag();prevParc();};
  $('#f-ccmodo').onclick=e=>{const b=e.target.closest('[data-v]');if(!b)return;
    const v=parseValor($('#f-valor').value),n=lerParc(),novo=b.dataset.v==='1';
    if(novo!==F.porParcela&&v>0&&n){const t=novo?v/n:v*n;$('#f-valor').value=(Math.round(t*100)/100).toFixed(2).replace('.',',');}
    F.porParcela=novo;syncPag();prevParc();};
  $('#f-cartao').onclick=e=>{const b=e.target.closest('[data-k]');if(!b)return;F.cartao=+b.dataset.k;syncPag();};
  const passo=d=>{const n=lerParc()||1;$('#f-parc').value=Math.min(99,Math.max(1,n+d));prevParc();};
  $('#f-menos').onclick=()=>passo(-1);$('#f-mais').onclick=()=>passo(1);
  $('#f-valor').oninput=prevParc;$('#f-parc').oninput=prevParc;
  /* o mês da 1ª parcela acompanha a data da compra até a pessoa mexer nele */
  $('#f-data').onchange=()=>{const d=$('#f-data').value;if(!x&&!F.mesMexido&&/^\d{4}-\d{2}/.test(d))$('#f-mes').value=d.slice(0,7);};
  $('#f-mes').oninput=()=>{F.mesMexido=true;};
  $('#f-cats').onclick=e=>{const b=e.target.closest('[data-c]');if(!b)return;F.cat=b.dataset.c;const t=tipoDe(F.cat);if(t)F.tipo=t;document.querySelectorAll('.cg').forEach(x=>x.setAttribute('aria-pressed',x===b));syncTipo();syncSubs();};
  $('#f-tipo').onclick=e=>{const b=e.target.closest('[data-t]');if(!b)return;F.tipo=b.dataset.t;syncTipo();};
  if($('#f-falar'))$('#f-falar').onclick=ouvirGasto;
  if($('#f-cupom'))$('#f-cupom').onclick=()=>$('#f-foto').click();
  if($('#f-foto'))$('#f-foto').onchange=e=>{if(e.target.files[0])lerCupom(e.target.files[0]);};
  $('#f-ok').onclick=salvarForm;
  if($('#f-cancel'))$('#f-cancel').onclick=voltarForm;
  if($('#f-del'))$('#f-del').onclick=excluir;
  setTimeout(()=>{if(!editando&&$('#f-valor'))$('#f-valor').focus();},260);
}
function lerParc(){const n=parseInt($('#f-parc').value,10);return n>=1&&n<=99?n:NaN;}
function totalForm(){const v=parseValor($('#f-valor').value);return F.pag==='cartao'&&F.porParcela?v*lerParc():v;}
function prevParc(){if(!F||F.pag!=='cartao')return;const v=totalForm(),n=lerParc();
  $('#f-prev').textContent=v>0&&n?(n>1?n+'× de '+brl(parcBase({valor:Math.round(v*100)/100,parcelas:n}))+' · total '+brl(v):'1× (à vista no cartão) · '+brl(v)):'';}
function syncNat(){
  document.querySelectorAll('#f-nat [data-n]').forEach(b=>{const on=b.dataset.n===F.natureza;b.setAttribute('aria-pressed',on);b.style.background=on?(F.natureza==='receita'?'var(--pos)':'var(--brand)'):'';});
  const cats=F.natureza==='receita'?CATS_RECEITA:S.cats;
  $('#f-cats').innerHTML=cats.map(c=>'<button type="button" class="cg" data-c="'+esc(c)+'" aria-pressed="'+(F.cat===c)+'">'+icoCat(c,22)+esc(c)+'</button>').join('');
  if($('#f-pag'))$('#f-pag').style.display=F.natureza==='receita'?'none':'';
  if($('#f-tipobox'))$('#f-tipobox').style.display=F.natureza==='receita'?'none':'';
  if($('#f-fixobox'))$('#f-fixobox').style.display=F.natureza==='receita'||F.pag==='cartao'?'none':'flex';
}
function syncPag(){
  const cc=F.pag==='cartao';
  document.querySelectorAll('#f-pag [data-g]').forEach(b=>{const on=b.dataset.g===F.pag;b.setAttribute('aria-pressed',on);b.style.background=on?'var(--brand)':'';});
  document.querySelectorAll('#f-ccmodo [data-v]').forEach(b=>{const on=(b.dataset.v==='1')===F.porParcela;b.setAttribute('aria-pressed',on);b.style.background=on?'var(--brand)':'';});
  document.querySelectorAll('#f-cartao [data-k]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.k===F.cartao));
  $('#f-cc').style.display=$('#f-ccmodo').style.display=$('#f-mesbox').style.display=cc?'':'none';
  $('#f-datalab').textContent=cc?'Data da compra':'Data';if($('#f-fixobox'))$('#f-fixobox').style.display=F.natureza==='receita'||cc?'none':'flex';
  $('#f-ok').textContent=F.orig||F.compra?'Salvar alterações':cc?'Lançar no cartão':F.natureza==='receita'?'Salvar receita':'Salvar gasto';
}
function syncTipo(){document.querySelectorAll('#f-tipo [data-t]').forEach(b=>{const on=b.dataset.t===F.tipo;b.setAttribute('aria-pressed',on);b.style.background=on?TCOR[b.dataset.t]:'';});}
function syncSubs(){const ex=new Set(exemplosDe(F.cat));S.lanc.concat(S.compras).filter(l=>l.cat===F.cat&&l.sub).forEach(l=>ex.add(l.sub));$('#f-subs').innerHTML=[...ex].map(s=>'<option value="'+esc(s)+'">').join('');}
function fecharForm(){$('#scrim').classList.remove('on');$('#sheet').classList.remove('on');F=null;}
/** depois de salvar/cancelar uma compra aberta pela folha do cartão, volta para ela */
function voltarForm(){const k=F&&F.voltar&&cartao(F.voltar);if(k)abrirCartao(k);else fecharForm();}
function lerForm(){
  const v=totalForm();
  if(!(v>0))return'Informe o valor do gasto.';
  if(v>=1e7)return'Valor alto demais. Confira o número.';
  if(!F.cat)return'Escolha uma categoria.';
  if(F.natureza!=='receita'&&!F.tipo)return'Escolha o tipo: necessidade, desejo ou poupança/dívida.';
  const d=$('#f-data').value;if(!/^\d{4}-\d{2}-\d{2}$/.test(d))return'Escolha a data.';
  const r={data:d,desc:$('#f-desc').value.trim(),cat:F.cat,sub:$('#f-sub').value.trim(),tipo:F.natureza==='receita'?'':F.tipo,natureza:F.natureza,valor:Math.round(v*100)/100};
  if(F.pag!=='cartao'||F.natureza==='receita')return r;
  if(!F.cartao)return'Escolha o cartão.';
  const n=lerParc();if(!n)return'Parcelas precisa ser um número de 1 a 99.';
  const mes=$('#f-mes').value;if(!/^\d{4}-\d{2}$/.test(mes))return'Escolha o mês da 1ª parcela.';
  return Object.assign(r,{cartao:F.cartao,parcelas:n,mes});
}
const antesDe=l=>({data:l.data,valor:l.valor,desc:l.desc,cat:l.cat});
async function salvarForm(){
  const r=lerForm();if(typeof r==='string'){$('#f-err').textContent=r;return;}
  const b=$('#f-ok');b.disabled=true;b.textContent='Salvando…';
  const editando=!!(F.orig||F.compra);
  try{
    let d;
    if(F.repetir&&!editando&&F.natureza!=='receita'&&F.pag!=='cartao')
      d=await api('recorrente_salvar',{desc:r.desc||r.cat,cat:r.cat,sub:r.sub,tipo:r.tipo,valor:r.valor,dia:+r.data.slice(8,10),inicio:r.data.slice(0,7)});
    else if(F.pag==='cartao'&&F.natureza!=='receita')d=await api('compra_salvar',Object.assign({id:F.compra?F.compra.id:null,uid:F.uid},r));
    else d=editando?await api('editar',{linha:F.orig.linha,antes:antesDe(F.orig),novo:r}):await api('salvar',Object.assign({uid:F.uid},r));
    receber(d);
    if(r.cartao){if(F.voltar)F.voltar=F.cartao;S.mes=r.mes;voltarForm();}else{S.mes=mesDe(r.data);fecharForm();}
    render();toast(editando?'Alterações salvas':F.repetir?'Gasto fixo salvo':r.cartao?'Compra lançada no cartão':r.natureza==='receita'?'Receita salva':'Gasto salvo');
  }catch(e){if(!F)return;$('#f-err').textContent=e.message;b.disabled=false;b.textContent='Tentar de novo';}
}

/* ---------- lançamento rápido: voz e cupom (para Ezequias e Jaine) ---------- */
function semAcento(t){return String(t||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');}
function interpretarGasto(texto){
  const t=' '+semAcento(texto)+' ';
  let valor=0;const mv=t.match(/(\d{1,3}(?:\.\d{3})*(?:,\d{2})|\d+(?:[.,]\d{2})?)\s*(?:reais|real)?/g);
  if(mv){const nums=mv.map(x=>parseValor(x.replace(/reais|real/g,''))).filter(v=>v>0&&v<1e6);if(nums.length)valor=nums[nums.length-1];}
  let parcelas=1;const mp=t.match(/(\d{1,2})\s*(?:x|vezes|parcelas)/);if(mp)parcelas=Math.min(99,Math.max(1,+mp[1]));
  let cartao=null;
  for(const c of S.cartoes){const n=semAcento(c.nome);if(t.includes(n)||(n.includes('infinite')&&/infinite|infinity/.test(t))||(n.startsWith('va')&&/\bva\b|vale alimentacao|cartao alimentacao/.test(t))){cartao=c.id;break;}}
  if(!cartao&&/cartao|credito/.test(t)){const meu=S.cartoes.find(c=>c.dono===(S.me&&S.me.id));cartao=meu?meu.id:(S.cartoes[0]&&S.cartoes[0].id);}
  const regras=[['Mercado',/mercado|supermercado|atacado|feira|acougue|goncalves/],['Saúde',/farmacia|remedio|medico|dentista|exame/],['Transporte',/posto|gasolina|combustivel|uber|onibus|transporte/],['Restaurante',/restaurante|lanche|pizza|delivery|ifood|padaria/],['Contas',/internet|luz|agua|energia|celular|telefone/],['Assinaturas',/barbearia|assinatura|netflix|spotify/],['Compras',/americanas|loja|roupa|calcado|presente/],['Educação',/escola|curso|livro|mensalidade/],['Lazer',/cinema|show|passeio|jogo/]];
  let cat='Outros';for(const [c,r] of regras)if(r.test(t)){cat=c;break;}
  let desc=String(texto||'').replace(/\s+/g,' ').trim().slice(0,80);
  desc=desc.replace(/^(gastei|comprei|paguei|foi|lança|lanca)\s+/i,'');
  return {desc:desc||cat,valor,cat,tipo:tipoDe(cat)||'Necessidade',data:isoHoje(),cartao,parcelas};
}
function aplicarInterpretado(pf,origem){
  if(!pf.valor){const e=$('#f-rapido-status');if(e)e.textContent='Não achei o valor. Tenta de novo falando o valor, ex.: “mercado, 85 reais no VA”.';return;}
  abrirForm(null,{prefill:pf});toast(origem+' — confere e salva');
}
function ouvirGasto(){
  const st=$('#f-rapido-status'),SR=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!SR){if(st)st.textContent='Este navegador não ouve voz. Usa o botão de cupom ou digita o gasto.';return;}
  const r=new SR();r.lang='pt-BR';r.interimResults=false;
  if(st)st.textContent='🎙️ Ouvindo… fala o gasto com valor e forma de pagamento.';
  r.onresult=e=>{const txt=e.results[0][0].transcript;aplicarInterpretado(interpretarGasto(txt),'Ouvi: “'+txt+'”');};
  r.onerror=()=>{if(st)st.textContent='Não consegui ouvir. Confere a permissão do microfone e tenta de novo.';};
  r.start();
}
async function lerCupom(file){
  const st=$('#f-rapido-status');if(st)st.textContent='📷 Lendo o cupom… pode levar alguns segundos.';
  try{
    if(!window.Tesseract)await new Promise((res,rej)=>{const sc=document.createElement('script');sc.src='https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';sc.onload=res;sc.onerror=rej;document.head.appendChild(sc);});
    const {data}=await Tesseract.recognize(file,'por');
    const txt=data.text||'';
    const linhas=txt.split(/\n/).map(x=>x.trim()).filter(x=>x.length>2);
    let valor=0;
    const tot=txt.match(/(?:valor total|total a pagar|total)\D{0,20}(\d{1,3}(?:\.\d{3})*,\d{2})/i);
    if(tot)valor=parseValor(tot[1]);
    if(!valor){const nums=[...txt.matchAll(/\d{1,3}(?:\.\d{3})*,\d{2}/g)].map(m=>parseValor(m[0])).filter(v=>v>0&&v<1e5);if(nums.length)valor=Math.max(...nums);}
    let dataCupom=isoHoje();const md=txt.match(/(\d{2})\/(\d{2})\/(\d{4})/);if(md)dataCupom=md[3]+'-'+md[2]+'-'+md[1];
    const loja=(linhas.find(l=>/[a-zA-Z]{3}/.test(l)&&!/(cnpj|cpf|extrato|cupom|nota|consumidor)/i.test(l))||'Compra').slice(0,60);
    const pf=interpretarGasto(loja+' '+valor.toFixed(2).replace('.',','));
    pf.desc=loja;pf.valor=valor;pf.data=dataCupom;pf.cartao=null;pf.parcelas=1;
    aplicarInterpretado(pf,'Cupom lido');
  }catch(_){if(st)st.textContent='Não consegui ler o cupom. Tira a foto mais de perto, com boa luz, ou digita o gasto.';}
}

async function excluir(){
  const b=$('#f-del');
  if(b.dataset.conf!=='1'){b.dataset.conf='1';b.textContent='Confirmar';return;}
  b.disabled=true;
  const cc=!!F.compra;
  try{
    receber(cc?await api('compra_excluir',{id:F.compra.id}):await api('excluir',{linha:F.orig.linha,antes:antesDe(F.orig)}));
    cc?voltarForm():fecharForm();render();toast(cc?'Compra excluída':'Lançamento excluído');
  }catch(e){if(!F)return;$('#f-err').textContent=e.message;b.disabled=false;}
}
async function salvarAjustes(){
  const renda=parseValor($('#aj-renda').value),m=[0,1,2].map(i=>parseFloat($('#aj-m'+i).value)/100);
  if(!(renda>=0)){$('#aj-err').textContent='Informe a renda em reais.';return;}
  if(m.some(x=>!(x>=0))){$('#aj-err').textContent='As metas precisam ser números.';return;}
  const total=Math.round(m.reduce((a,b)=>a+b,0)*100);
  if(total!==100){$('#aj-err').textContent='As metas somam '+total+'%. Ajuste para somar 100%.';return;}
  const b=$('#aj-salvar');b.disabled=true;b.textContent='Salvando…';
  try{receber(await api('ajustes',{renda,metas:m}));render();toast('Ajustes salvos');}
  catch(e){$('#aj-err').textContent=e.message;b.disabled=false;b.textContent='Salvar ajustes';}
}
/* ---------- cartões de crédito ---------- */
function abrirSheet(h){$('#sheetIn').innerHTML=h;$('#scrim').classList.add('on');$('#sheet').classList.add('on');}
function abrirCartao(c){
  if(S.offline&&!DEMO_MODE()){toast('Sem conexão. Tente de novo quando a internet voltar.');return;}
  F={modo:'cartao',orig:c||null,dono:c?c.dono:(S.me?S.me.id:'')};
  const donos=pessoas().concat([{id:'',nome:'Sem dono',cor:'var(--px)'}]);
  let h='<div class="grab"></div><h3 id="sheetTitle">'+(c?esc(c.nome):'Novo cartão')+'</h3>'+
    '<label class="lab" for="k-nome">Nome do cartão</label><input class="inp" id="k-nome" maxlength="60" placeholder="Ex.: Nubank" value="'+esc(c?c.nome:'')+'">'+
    '<label class="lab" for="k-lim">Limite (R$)</label><input class="inp num" id="k-lim" inputmode="decimal" placeholder="0,00" value="'+(c?c.limite.toFixed(2).replace('.',','):'')+'">'+
    '<label class="lab" for="k-venc">Dia do vencimento da fatura</label><input class="inp num" id="k-venc" inputmode="numeric" placeholder="Ex.: 10 (opcional)" value="'+(c&&c.dia_vencimento?c.dia_vencimento:'')+'">'+
    '<label class="lab" for="k-fecha">Dia do fechamento da fatura</label><input class="inp num" id="k-fecha" inputmode="numeric" placeholder="Ex.: 2 (opcional)" value="'+(c&&c.dia_fechamento?c.dia_fechamento:'')+'">'+
    '<span class="lab">De quem é</span><div class="seg" id="k-dono">'+donos.map(p=>'<button type="button" data-d="'+esc(p.id)+'" data-cor="'+p.cor+'">'+esc(p.nome)+'</button>').join('')+'</div>';
  if(c){
    const u=usado(c.id,S.mes);
    h+='<div class="card" style="background:var(--bg);margin-top:14px"><div class="kv" style="padding-top:0"><span>Fatura de '+MESES[+S.mes.slice(5)-1]+'</span><b class="num">'+brl(fatura(c.id,S.mes))+'</b></div>'+
       '<div class="kv"><span>Limite usado</span><b class="num">'+brl(u)+'</b></div><div class="kv"><span>Limite livre</span><b class="num" style="color:'+(c.limite-u<0?'var(--neg)':'var(--pos)')+'">'+brl(c.limite-u)+'</b></div></div>';
    const ativas=comprasDe(c.id).filter(x=>mesNum(x.mes)+x.parcelas>mesNum(S.mes)).sort((a,b)=>b.mes.localeCompare(a.mes)||b.id-a.id);
    h+='<span class="lab">Compras com parcelas a pagar ('+ativas.length+')</span><div class="list">'+(ativas.length?ativas.map(x=>{const k=parcelaNoMes(x,S.mes);
      return '<button class="item" data-compra="'+x.id+'" style="grid-template-columns:1fr auto"><div style="min-width:0"><div class="d">'+esc(x.desc||'Compra')+'</div><div class="small muted sm">'+tag(x.quem)+' '+
        (k<0?'começa em '+MES3[+x.mes.slice(5)-1]+'/'+x.mes.slice(2,4):'parcela '+(k+1)+' de '+x.parcelas)+' · total '+brl(x.valor)+'</div></div>'+
        '<div class="val num">'+(x.parcelas>1?x.parcelas+'× ':'')+brl(parcBase(x))+'</div></button>';}).join(''):'<div class="small muted">Nenhuma parcela em aberto.</div>')+'</div>'+
      '<button class="btn ghost" id="k-compra" style="width:100%;margin-top:8px">+ Lançar compra neste cartão</button>';
  }
  h+='<div class="err" id="k-err"></div><div class="actions">'+(c?'<button class="btn danger" id="k-del">Excluir</button>':'<button class="btn ghost" id="k-cancel">Cancelar</button>')+'<button class="btn" id="k-ok">Salvar cartão</button></div>';
  abrirSheet(h);
  const syncDono=()=>document.querySelectorAll('#k-dono [data-d]').forEach(b=>{const on=b.dataset.d===F.dono;b.setAttribute('aria-pressed',on);b.style.background=on?b.dataset.cor:'';});
  syncDono();
  $('#k-dono').onclick=e=>{const b=e.target.closest('[data-d]');if(!b)return;F.dono=b.dataset.d;syncDono();};
  document.querySelectorAll('[data-compra]').forEach(b=>b.onclick=()=>abrirCompra(S.compras.find(x=>x.id===+b.dataset.compra),c.id));
  if($('#k-compra'))$('#k-compra').onclick=()=>abrirCompra(null,c.id);
  if($('#k-cancel'))$('#k-cancel').onclick=fecharForm;
  if($('#k-del'))$('#k-del').onclick=async()=>{const b=$('#k-del');
    if(b.dataset.conf!=='1'){b.dataset.conf='1';b.textContent='Apagar cartão e compras?';return;}
    b.disabled=true;
    try{receber(await api('cartao_excluir',{id:c.id}));fecharForm();render();toast('Cartão excluído');}
    catch(e){if(!F)return;$('#k-err').textContent=e.message;b.disabled=false;}};
  $('#k-ok').onclick=async()=>{
    const nome=$('#k-nome').value.trim(),lim=$('#k-lim').value.trim()===''?0:parseValor($('#k-lim').value),venc=$('#k-venc').value.trim(),fecha=$('#k-fecha').value.trim();
    if(venc!==''&&(!/^\d{1,2}$/.test(venc)||+venc<1||+venc>31)){$('#k-err').textContent='Dia de vencimento precisa ser de 1 a 31.';return;}
    if(fecha!==''&&(!/^\d{1,2}$/.test(fecha)||+fecha<1||+fecha>31)){$('#k-err').textContent='Dia de fechamento precisa ser de 1 a 31.';return;}
    if(!nome){$('#k-err').textContent='Informe o nome do cartão.';return;}
    if(!(lim>=0)||lim>=1e8){$('#k-err').textContent='Confira o limite.';return;}
    const b=$('#k-ok');b.disabled=true;b.textContent='Salvando…';
    try{receber(await api('cartao_salvar',{id:c?c.id:null,nome,dono:F.dono,limite:Math.round(lim*100)/100,dia_vencimento:venc,dia_fechamento:fecha}));fecharForm();render();toast('Cartão salvo');}
    catch(e){if(!F)return;$('#k-err').textContent=e.message;b.disabled=false;b.textContent='Tentar de novo';}
  };
}
/* ---------- contas a pagar (avisos pelo Muse no WhatsApp) ---------- */
async function apiContas(acao,dados){
  if(DEMO_MODE()){
    if(!S.demoContas)S.demoContas=[{grupo:'d1',desc:'Energisa - luz',valor:289.9,vencimento:somaDia(isoHoje(),2),categoria:'Contas',quem:'Eu',status:'pending'},
      {grupo:'d2',desc:'Mensalidade escola',valor:1350,vencimento:somaDia(isoHoje(),5),categoria:'Educação',quem:'Esposa',status:'pending'},
      {grupo:'d3',desc:'Internet',valor:null,vencimento:somaDia(isoHoje(),-1),categoria:'Contas',quem:'Eu',status:'pending'}];
    if(acao==='pagar'){const c=S.demoContas.find(c=>c.grupo===dados.grupo);if(c){c.status='done';c.pago_em=isoHoje();}}
    if(acao==='excluir')S.demoContas=S.demoContas.filter(c=>c.grupo!==dados.grupo);
    if(acao==='criar')S.demoContas.push(Object.assign({grupo:novoUid(),quem:S.me?S.me.id:'Eu',status:'pending'},dados));
    return {contas:S.demoContas};
  }
  const r=await fetch(S.api.replace(/\/api$/,'/api_contas'),{method:'POST',cache:'no-store',
    headers:await cabecalhosApi(),body:JSON.stringify({acao,token:S.token||null,dados:dados||{}})});
  if(r.status===404){const e=new Error('sem_contas');e.semContas=true;throw e;}
  if(!r.ok)throw new Error('O servidor respondeu com erro '+r.status+'.');
  const j=await r.json();
  if(!j.ok)throw new Error(j.erro||'Erro desconhecido.');
  return j.dados;
}
function somaDia(iso,n){const d=new Date(iso+'T12:00:00');d.setDate(d.getDate()+n);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
function diasAte(iso){return Math.round((new Date(iso+'T12:00:00')-new Date(isoHoje()+'T12:00:00'))/864e5);}
function quando(iso){const n=diasAte(iso),[,m,d]=iso.split('-');
  if(n<0)return{t:'venceu há '+(-n)+(n===-1?' dia':' dias'),c:'var(--neg)'};
  if(n===0)return{t:'vence hoje',c:'var(--neg)'};if(n===1)return{t:'vence amanhã',c:'var(--save)'};
  return{t:'vence '+d+'/'+m+(n<=7?' · em '+n+' dias':''),c:n<=3?'var(--save)':'var(--muted)'};}
async function carregarContas(){
  try{const d=await apiContas('listar');S.contas=d.contas||[];if(!F&&S.tab==='inicio')render();}
  catch(e){if(e.semContas){S.contas=null;}}
}
function cardContas(){
  if(!S.contas)return '';
  const abertas=S.contas.filter(c=>c.status==='pending').sort((a,b)=>a.vencimento.localeCompare(b.vencimento));
  const pagasMes=S.contas.filter(c=>c.status==='done'&&c.pago_em&&mesDe(c.pago_em)===mesDe(isoHoje()));
  const total=abertas.reduce((a,c)=>a+(c.valor||0),0);
  let h='<div class="h2row"><h2>Contas a pagar</h2><button class="link" id="ct-nova">+ Conta</button></div><div class="card">';
  if(!abertas.length)h+='<div class="empty" style="padding:16px 10px"><b>Nenhuma conta em aberto</b>Mande a foto do boleto para o Muse no WhatsApp ou toque em “+ Conta”.</div>';
  else{
    h+='<div class="kv" style="padding-top:0"><span>'+abertas.length+(abertas.length>1?' contas em aberto':' conta em aberto')+'</span><b class="num">'+brl(total)+'</b></div><div class="list">';
    abertas.forEach(c=>{const q=quando(c.vencimento),alto=c.valor>=VALOR_ALTO;
      h+='<button class="item" data-conta="'+esc(c.grupo)+'">'+icone(c.categoria||'Contas')+
        '<div style="min-width:0"><div class="d">'+esc(c.desc)+(alto?' <span class="who" style="--c:var(--neg)">⚠️ valor alto</span>':'')+'</div>'+
        '<div class="small sm"><span style="color:'+q.c+';font-weight:600">'+q.t+'</span> · '+tag(c.quem)+'</div></div>'+
        '<div class="val num">'+(c.valor!=null?brl(c.valor):'<span class="muted small">sem valor</span>')+'</div></button>';});
    h+='</div>';
  }
  if(pagasMes.length)h+='<div class="small muted" style="margin-top:8px">✅ Pagas neste mês: '+pagasMes.length+' · '+brl(pagasMes.reduce((a,c)=>a+(c.valor||0),0))+'</div>';
  return h+'</div>';
}
function abrirConta(c){
  if(!c)return;
  if(S.offline&&!DEMO_MODE()){toast('Sem conexão. Tente de novo quando a internet voltar.');return;}
  F={modo:'conta'};const q=quando(c.vencimento),[y,m,d]=c.vencimento.split('-');
  abrirSheet('<div class="grab"></div><h3 id="sheetTitle">'+esc(c.desc)+'</h3>'+
    '<div class="card" style="background:var(--bg)">'+
    '<div class="kv" style="padding-top:0"><span>Valor</span><b class="num">'+(c.valor!=null?brl(c.valor):'não informado')+'</b></div>'+
    '<div class="kv"><span>Vencimento</span><b style="color:'+q.c+'">'+d+'/'+m+'/'+y+' · '+(function(n){return n<0?'venceu há '+(-n)+(n===-1?' dia':' dias'):n===0?'hoje':n===1?'amanhã':'em '+n+' dias';})(diasAte(c.vencimento))+'</b></div>'+
    '<div class="kv"><span>Categoria</span><b>'+esc(c.categoria||'—')+'</b></div>'+
    '<div class="kv" style="border:0"><span>Cadastrada por</span>'+tag(c.quem)+'</div></div>'+
    (c.notas?'<div class="small muted" style="margin-top:10px;word-break:break-all">'+esc(c.notas)+'</div>':'')+
    (c.valor!=null?'<div class="small muted" style="margin-top:10px">Ao marcar como paga, o valor entra como gasto de hoje.</div>':'<div class="small muted" style="margin-top:10px">Sem valor: marcar como paga não lança gasto.</div>')+
    '<div class="err" id="ct-err"></div><div class="actions"><button class="btn danger" id="ct-del">Excluir</button><button class="btn" id="ct-pagar">Marcar como paga</button></div>');
  $('#ct-pagar').onclick=async()=>{const b=$('#ct-pagar');b.disabled=true;b.textContent='Salvando…';
    try{S.contas=(await apiContas('pagar',{grupo:c.grupo})).contas;fecharForm();toast('Conta paga'+(c.valor!=null?' e lançada nos gastos':''));carregar();render();}
    catch(e){if(!F)return;$('#ct-err').textContent=e.message;b.disabled=false;b.textContent='Tentar de novo';}};
  $('#ct-del').onclick=async()=>{const b=$('#ct-del');
    if(b.dataset.conf!=='1'){b.dataset.conf='1';b.textContent='Apagar os avisos?';return;}
    b.disabled=true;
    try{S.contas=(await apiContas('excluir',{grupo:c.grupo})).contas;fecharForm();render();toast('Conta excluída');}
    catch(e){if(!F)return;$('#ct-err').textContent=e.message;b.disabled=false;}};
}
function novaConta(){
  if(S.offline&&!DEMO_MODE()){toast('Sem conexão. Tente de novo quando a internet voltar.');return;}
  F={modo:'conta'};
  abrirSheet('<div class="grab"></div><h3 id="sheetTitle">Nova conta a pagar</h3>'+
    '<label class="lab" for="ct-desc">Descrição</label><input class="inp" id="ct-desc" maxlength="120" placeholder="Ex.: Energisa - luz">'+
    '<label class="lab" for="ct-valor">Valor (R$)</label><input class="inp num" id="ct-valor" inputmode="decimal" placeholder="0,00">'+
    '<label class="lab" for="ct-venc">Vencimento</label><input class="inp" id="ct-venc" type="date" value="'+somaDia(isoHoje(),7)+'">'+
    '<label class="lab" for="ct-cat">Categoria</label><select class="inp" id="ct-cat">'+S.cats.map(c=>'<option'+(c==='Contas'?' selected':'')+'>'+esc(c)+'</option>').join('')+'</select>'+
    '<label class="lab" for="ct-dias">Avisar quantos dias antes</label><input class="inp num" id="ct-dias" inputmode="numeric" value="2">'+
    '<div class="small muted" style="margin-top:8px">O Muse avisa no WhatsApp antes do vencimento e no dia.</div>'+
    '<div class="err" id="ct-err"></div><div class="actions"><button class="btn ghost" id="ct-cancel">Cancelar</button><button class="btn" id="ct-ok">Salvar conta</button></div>');
  $('#ct-cancel').onclick=fecharForm;
  $('#ct-ok').onclick=async()=>{
    const desc=$('#ct-desc').value.trim(),vt=$('#ct-valor').value.trim(),valor=vt===''?null:parseValor(vt),venc=$('#ct-venc').value,dias=parseInt($('#ct-dias').value,10);
    if(!desc){$('#ct-err').textContent='Informe a descrição.';return;}
    if(valor!==null&&!(valor>0)){$('#ct-err').textContent='Confira o valor.';return;}
    if(!/^\d{4}-\d{2}-\d{2}$/.test(venc)){$('#ct-err').textContent='Escolha a data de vencimento.';return;}
    const b=$('#ct-ok');b.disabled=true;b.textContent='Salvando…';
    try{S.contas=(await apiContas('criar',{desc,valor:valor===null?'':String(Math.round(valor*100)/100),vencimento:venc,categoria:$('#ct-cat').value,aviso_dias:dias>=1&&dias<=30?String(dias):'2'})).contas;
      fecharForm();render();toast('Conta salva');}
    catch(e){if(!F)return;$('#ct-err').textContent=e.message;b.disabled=false;b.textContent='Tentar de novo';}
  };
}

function exportarCSV(){
  const linhas=[['data','natureza','descricao','categoria','subcategoria','tipo','valor','quem','cartao','parcela']];
  S.lanc.forEach(l=>linhas.push([l.data,l.natureza==='receita'?'receita':'gasto',l.desc,l.cat,l.sub,l.tipo,String(l.valor).replace('.',','),pessoa(l.quem).nome,'','']));
  S.compras.forEach(c=>{for(let k=0;k<c.parcelas;k++){const m=somaMes(c.mes,k),dia=(dataCompra(c).slice(8,10)||'01');
    linhas.push([m+'-'+dia,'gasto',c.desc,c.cat,c.sub,c.tipo,String(parcela(c,k)).replace('.',','),pessoa(c.quem).nome,(cartao(c.cartao)||{}).nome||'',(k+1)+'/'+c.parcelas]);}});
  linhas.sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
  const csv='\ufeff'+linhas.map(r=>r.map(v=>'"'+String(v==null?'':v).replace(/"/g,'""')+'"').join(';')).join('\r\n');
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  a.download='minhas-financas.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  toast('Planilha exportada');
}
function abrirRecorrente(r){
  if(S.offline&&!DEMO_MODE()){toast('Sem conexão. Tente de novo quando a internet voltar.');return;}
  F={modo:'recorrente',orig:r||null};
  abrirSheet('<div class="grab"></div><h3 id="sheetTitle">'+(r?'Editar gasto fixo':'Novo gasto fixo')+'</h3>'+
    '<div class="small muted">Entra automaticamente todo mês, no dia escolhido.</div>'+
    '<label class="lab" for="r-desc">Descrição</label><input class="inp" id="r-desc" maxlength="200" placeholder="Ex.: Internet" value="'+esc(r?r.desc:'')+'">'+
    '<label class="lab" for="r-valor">Valor (R$)</label><input class="inp num" id="r-valor" inputmode="decimal" placeholder="0,00" value="'+(r?r.valor.toFixed(2).replace('.',','):'')+'">'+
    '<label class="lab" for="r-dia">Dia do mês</label><input class="inp num" id="r-dia" inputmode="numeric" value="'+(r?r.dia:10)+'">'+
    '<label class="lab" for="r-cat">Categoria</label><select class="inp" id="r-cat">'+S.cats.map(c=>'<option'+(r&&r.cat===c?' selected':'')+'>'+esc(c)+'</option>').join('')+'</select>'+
    '<label class="lab" for="r-tipo">Tipo</label><select class="inp" id="r-tipo">'+TIPOS.map(t=>'<option'+(r&&r.tipo===t?' selected':'')+'>'+t+'</option>').join('')+'</select>'+
    (r?'<label class="lab" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="r-ativo"'+(r.ativo?' checked':'')+'> Ativo</label>':'')+
    '<div class="err" id="r-err"></div><div class="actions">'+(r?'<button class="btn danger" id="r-del">Excluir</button>':'<button class="btn ghost" id="r-cancel">Cancelar</button>')+'<button class="btn" id="r-ok">Salvar gasto fixo</button></div>');
  if($('#r-cancel'))$('#r-cancel').onclick=fecharForm;
  if($('#r-del'))$('#r-del').onclick=async()=>{const b=$('#r-del');
    if(b.dataset.conf!=='1'){b.dataset.conf='1';b.textContent='Excluir de verdade?';return;}
    b.disabled=true;try{receber(await api('recorrente_excluir',{id:r.id}));fecharForm();render();toast('Gasto fixo excluído');}
    catch(e){if(F)$('#r-err').textContent=e.message;b.disabled=false;}};
  $('#r-ok').onclick=async()=>{
    const desc=$('#r-desc').value.trim(),valor=parseValor($('#r-valor').value),dia=parseInt($('#r-dia').value,10);
    if(!desc){$('#r-err').textContent='Informe a descrição.';return;}
    if(!(valor>0)){$('#r-err').textContent='Confira o valor.';return;}
    if(!(dia>=1&&dia<=31)){$('#r-err').textContent='Dia precisa ser de 1 a 31.';return;}
    const b=$('#r-ok');b.disabled=true;b.textContent='Salvando…';
    try{receber(await api('recorrente_salvar',{id:r?r.id:null,desc,cat:$('#r-cat').value,sub:r?r.sub:'',tipo:$('#r-tipo').value,valor:Math.round(valor*100)/100,dia,ativo:r?$('#r-ativo').checked:true}));
      fecharForm();render();toast('Gasto fixo salvo');}
    catch(e){if(F)$('#r-err').textContent=e.message;b.disabled=false;b.textContent='Tentar de novo';}
  };
}
function abrirCompra(x,cartaoId){abrirForm(null,{compra:x,cartao:cartaoId||(S.cartoes[0]&&S.cartoes[0].id),voltar:cartaoId});}
let tt;function toast(t){const e=$('#toast');e.textContent=t;e.classList.add('on');clearTimeout(tt);tt=setTimeout(()=>e.classList.remove('on'),2800);}

/* ---------- sincronização ---------- */
function receber(d){
  aplicar(d);S.offline=false;S.sync=Date.now();
  if(!DEMO_MODE())LS.set('cache',JSON.stringify(d));
}
let carregando=false;
async function carregar(o){
  o=o||{};if(carregando)return;carregando=true;
  const antes=new Set(S.lanc.map(chave)),tinha=S.pronto;
  try{
    receber(await api('carregar'));
    carregarContas();
    if(o.silencioso&&tinha&&S.me){
      const novos=S.lanc.filter(l=>!antes.has(chave(l))&&l.quem&&l.quem!==S.me.id);
      if(novos.length===1)toast(pessoa(novos[0].quem).nome+' lançou '+brl(novos[0].valor)+' em '+novos[0].cat);
      else if(novos.length>1)toast(novos.length+' lançamentos novos de '+pessoa(novos[0].quem).nome);
    }
    if(!S.token)return;
    if(!F&&!(o.silencioso&&S.tab==='ajustes'))render();
    if(o.aviso)toast('Dados atualizados');
  }catch(e){
    if(!S.token)return;
    if(S.pronto){S.offline=true;if(!F&&S.tab!=='ajustes')render();if(o.aviso)toast(e.message);}
    else{$('#app').innerHTML='<div class="loading"><div class="empty"><b>Não consegui carregar os dados</b>'+esc(e.message)+'<div class="actions"><button class="btn" id="re">Tentar de novo</button></div></div></div>';$('#re').onclick=()=>carregar();}
  }finally{carregando=false;}
}
let timer=null;
function iniciarSync(){
  if(timer)return;
  timer=setInterval(()=>{if(S.token&&document.visibilityState==='visible'&&!F)carregar({silencioso:true});},SYNC_MS);
  document.addEventListener('visibilitychange',()=>{if(S.token&&document.visibilityState==='visible'&&!F)carregar({silencioso:true});});
  window.addEventListener('online',()=>{if(S.token)carregar({silencioso:true});});
}

function iniciar(){
  if(!S.api)return telaServidor();
  if(!S.token||!S.me)return telaLogin();
  const cache=!DEMO_MODE()&&LS.json('cache');
  if(cache){aplicar(cache);render();}
  else $('#app').innerHTML='<div class="loading">Carregando suas finanças…</div>',document.body.classList.remove('gate');
  carregar({silencioso:!!cache});iniciarSync();
}

/* ---------- Android (APK): botão voltar ---------- */
const Cap=window.Capacitor;
const CapApp=Cap&&Cap.Plugins&&Cap.Plugins.App;
if(CapApp)CapApp.addListener('backButton',()=>{
  if(F)fecharForm();
  else if(S.token&&S.tab!=='inicio'){S.tab='inicio';render();}
  else CapApp.exitApp();
});
/* ---------- teclado: o campo em edição nunca fica escondido atrás dele ----------
   --kb = quanto do teclado ainda cobre a tela (se o Android já encolheu a tela, desconta). */
let alturaSemTeclado=window.innerHeight;
function mostrarFoco(){const el=document.activeElement;if(el&&/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))el.scrollIntoView({block:'center',behavior:'smooth'});}
function teclado(h){
  const cobre=h>0?Math.max(0,h-Math.max(0,alturaSemTeclado-window.innerHeight)):0;
  document.documentElement.style.setProperty('--kb',cobre+'px');
  document.body.classList.toggle('kb',h>0);
  if(h>0)setTimeout(mostrarFoco,60);
}
window.addEventListener('resize',()=>{if(!document.body.classList.contains('kb'))alturaSemTeclado=window.innerHeight;});
const Kb=Cap&&Cap.Plugins&&Cap.Plugins.Keyboard;
if(Kb){Kb.addListener('keyboardDidShow',i=>teclado(i.keyboardHeight||0));Kb.addListener('keyboardWillHide',()=>teclado(0));}
else if(window.visualViewport){const vv=window.visualViewport;
  vv.addEventListener('resize',()=>{const h=window.innerHeight-vv.height-vv.offsetTop;teclado(h>80?h:0);});}
document.addEventListener('focusin',e=>{if(/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))setTimeout(mostrarFoco,350);});

if('serviceWorker' in navigator&&!(Cap&&Cap.isNativePlatform&&Cap.isNativePlatform())&&location.protocol==='https:'){
  navigator.serviceWorker.register('sw.js').then(r=>r.update()).catch(()=>{});let recarregou=false;navigator.serviceWorker.addEventListener('controllerchange',()=>{if(recarregou)return;recarregou=true;location.reload();});
}

/* ---------- demonstração ---------- */
let DEMO=null;
function demoInit(){
  const guia=[['Moradia','Necessidade','Aluguel, Condomínio, IPTU'],['Contas','Necessidade','Água, Luz, Internet, Celular'],['Mercado','Necessidade','Supermercado, Feira, Açougue'],['Transporte','Necessidade','Combustível, Ônibus, App de transporte'],['Saúde','Necessidade','Plano de saúde, Farmácia, Consultas'],['Educação','Necessidade','Mensalidade, Cursos, Material'],['Lazer','Desejo','Cinema, Streaming, Passeios'],['Restaurante','Desejo','Delivery, Bar, Café'],['Compras','Desejo','Roupas, Eletrônicos, Presentes'],['Vestuário','Desejo','Roupas, Calçados, Acessórios'],['Assinaturas','Desejo','Apps, Clubes, Serviços recorrentes'],['Poupança','Poupança/Dívida','Reserva de emergência, Objetivo'],['Investimento','Poupança/Dívida','Renda fixa, Ações, Fundos'],['Dívidas','Poupança/Dívida','Cartão, Empréstimo, Financiamento'],['Outros','-','Gastos não classificados']].map(g=>({cat:g[0],tipo:g[1],ex:g[2]}));
  const base=[[1,'Aluguel','Moradia','Aluguel',1500],[5,'Compras do mês','Mercado','Supermercado',720],[7,'Conta de luz','Contas','Luz',185],[8,'Internet fibra','Contas','Internet',99.9],[10,'Combustível','Transporte','Combustível',260],[12,'Farmácia','Saúde','Farmácia',74.5],[13,'Pizza sexta','Restaurante','Delivery',68],[15,'Reserva','Poupança','Reserva de emergência',500],[16,'Ração','Animais','Pet shop',140],[18,'Cinema','Lazer','Cinema',56],[20,'Feira','Mercado','Feira',92],[21,'Streaming','Assinaturas','Streaming',39.9],[23,'Tênis','Vestuário','Calçados',229],[25,'Parcela cartão','Dívidas','Cartão',410],[27,'Combustível','Transporte','Combustível',210],[28,'Café com amigos','Restaurante','Café',34]];
  const lanc=[];let linha=6;const hoje=isoHoje();
  for(let k=3;k>=0;k--){const m=somaMes(mesDe(hoje),-k);
    base.forEach((b,i)=>{const d=m+'-'+String(b[0]).padStart(2,'0');if(d>hoje)return;const f=1+((i*7+k*3)%9-4)/40;
      lanc.push({linha:linha++,data:d,desc:b[1],cat:b[2],sub:b[3],tipo:'',quem:(i*5+k)%3?'Eu':'Esposa',valor:Math.round(b[4]*(b[2]==='Moradia'?1:f)*100)/100});});}
  lanc.push({linha:9999,data:mesDe(hoje)+'-05',desc:'Trabalho extra',cat:'Extra',sub:'',tipo:'',quem:'Eu',valor:350,natureza:'receita'});
  DEMO={lancamentos:lanc,recorrentes:[{id:1,desc:'Internet fibra',cat:'Contas',sub:'Internet',tipo:'Necessidade',valor:99.9,dia:8,quem:'Eu',ativo:true}],guia,categorias:guia.map(g=>g.cat).concat('Animais'),renda:6000,metas:[.5,.3,.2],url:'',
    usuarios:[{id:'Eu',nome:'Eu'},{id:'Esposa',nome:'Esposa'}],saldos:[{id:1,nome:'Nubank',dono:'Eu',saldo:850.2},{id:2,nome:'Nubank',dono:'Esposa',saldo:320},{id:3,nome:'VA Alimentação',dono:'Eu',saldo:null}],
    cartoes:[{id:1,nome:'Nubank',dono:'Eu',limite:11990,dia_vencimento:10},{id:2,nome:'InfinitePay',dono:'Eu',limite:1100,dia_vencimento:15},{id:3,nome:'Banco Pan',dono:'Eu',limite:1050,dia_vencimento:20},{id:4,nome:'Cartão da esposa',dono:'Esposa',limite:0,dia_vencimento:null}],
    compras:[{id:1,cartao:1,mes:somaMes(mesDe(hoje),-2),desc:'Geladeira',cat:'Compras',tipo:'Desejo',valor:3600,parcelas:10,quem:'Eu'},{id:2,cartao:1,mes:mesDe(hoje),desc:'Mercado',cat:'Mercado',tipo:'Necessidade',valor:480.5,parcelas:1,quem:'Esposa'},
      {id:3,cartao:2,mes:somaMes(mesDe(hoje),-1),desc:'Celular',cat:'Compras',tipo:'Desejo',valor:900,parcelas:3,quem:'Eu'},{id:4,cartao:3,mes:mesDe(hoje),desc:'Farmácia',cat:'Saúde',tipo:'Necessidade',valor:120,parcelas:2,quem:'Eu'}]};
  DEMO.lancamentos.forEach(l=>{const g=guia.find(g=>g.cat===l.cat);l.tipo=g&&TIPOS.includes(g.tipo)?g.tipo:'Necessidade';});
}
function demoCall(acao,a){
  if(!DEMO)demoInit();
  a=a||{};
  const novoId=L=>L.reduce((m,x)=>Math.max(m,x.id),0)+1;
  if(acao==='ping')return{app:'Minhas Finanças',usuarios:DEMO.usuarios.map(u=>Object.assign({configurado:true},u))};
  if(acao==='salvar'){const n=Object.assign({},a,{linha:1000+DEMO.lancamentos.length,quem:S.me.id});delete n.uid;DEMO.lancamentos.push(n);}
  if(acao==='editar'){const l=DEMO.lancamentos.find(l=>l.linha===a.linha);Object.assign(l,a.novo);}
  if(acao==='excluir'){DEMO.lancamentos=DEMO.lancamentos.filter(l=>l.linha!==a.linha);}
  if(acao==='ajustes'){DEMO.renda=a.renda;DEMO.metas=a.metas;}
  if(acao==='saldo_salvar'){const c=DEMO.saldos.find(x=>x.id===a.id);if(c)c.saldo=a.delta!=null?Math.round(((c.saldo||0)+a.delta)*100)/100:a.saldo;}
  if(acao==='recorrente_salvar'){const r={desc:a.desc,cat:a.cat,sub:a.sub||'',tipo:a.tipo,valor:a.valor,dia:a.dia,ativo:a.ativo!==false};
    if(a.id)Object.assign(DEMO.recorrentes.find(x=>x.id===a.id),r);else DEMO.recorrentes.push(Object.assign({id:novoId(DEMO.recorrentes),quem:S.me.id},r));}
  if(acao==='recorrente_excluir')DEMO.recorrentes=DEMO.recorrentes.filter(x=>x.id!==a.id);
  if(acao==='cartao_salvar'){const c={nome:a.nome,dono:a.dono||'',limite:a.limite,dia_vencimento:a.dia_vencimento?+a.dia_vencimento:null,dia_fechamento:a.dia_fechamento?+a.dia_fechamento:null};
    if(a.id)Object.assign(DEMO.cartoes.find(x=>x.id===a.id),c);else DEMO.cartoes.push(Object.assign({id:novoId(DEMO.cartoes)},c));}
  if(acao==='cartao_excluir'){DEMO.cartoes=DEMO.cartoes.filter(x=>x.id!==a.id);DEMO.compras=DEMO.compras.filter(x=>x.cartao!==a.id);}
  if(acao==='compra_salvar'){const c={cartao:a.cartao,mes:a.mes,data:a.data,desc:a.desc,cat:a.cat,sub:a.sub,tipo:a.tipo,valor:a.valor,parcelas:a.parcelas};
    if(a.id)Object.assign(DEMO.compras.find(x=>x.id===a.id),c);else DEMO.compras.push(Object.assign({id:novoId(DEMO.compras),quem:S.me.id},c));}
  if(acao==='compra_excluir'){DEMO.compras=DEMO.compras.filter(x=>x.id!==a.id);}
  return JSON.parse(JSON.stringify(DEMO));
}

iniciar();
})();
