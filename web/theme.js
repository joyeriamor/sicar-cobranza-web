'use strict';
(function(root){
 const DEFAULT={accent:'#2155a3',mode:'Light'};
 const presets=[['Bosque','#184d3d'],['Océano','#2155a3'],['Lavanda','#7543a3'],['Terracota','#ad4338'],['Café','#79533c'],['Rosa','#a72f67'],['Grafito','#344054'],['Dorado','#ecc56b']];
 const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
 function mix(a,b,weight){const x=rgb(a),y=rgb(b);return '#'+x.map((v,i)=>Math.round(v*weight+y[i]*(1-weight)).toString(16).padStart(2,'0')).join('');}
 function luminance(color){const c=rgb(color).map(v=>{const s=v/255;return s<=.04045?s/12.92:Math.pow((s+.055)/1.055,2.4);});return .2126*c[0]+.7152*c[1]+.0722*c[2];}
 function contrast(a,b){const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
 const ink=bg=>contrast('#ffffff',bg)>=contrast('#000000',bg)?'#ffffff':'#000000';
 function readable(color,surface){let c=color;for(let i=0;i<24&&contrast(c,surface)<4.6;i++)c=mix(ink(surface),c,.16);return c;}
 function validate(value){if(!value||!/^#[0-9a-f]{6}$/i.test(value.accent)||!['Light','Dark'].includes(value.mode))return {...DEFAULT};return {accent:value.accent.toLowerCase(),mode:value.mode};}
 function palette(value){
  const {accent,mode}=validate(value),dark=mode==='Dark';
  const surface=mix(accent,dark?'#1b202b':'#ffffff',dark?.08:.02),text=readable(dark?'#f1f4fa':mix(accent,'#202735',.25),surface),secondary=readable(dark?'#b6c0ce':'#566477',surface),accentText=readable(accent,surface);
  return {'accent':accent,'accent-ink':ink(accent),'accent-text':accentText,'ink':text,'soft-ink':secondary,'muted':secondary,'green':accentText,'bg':mix(accent,dark?'#11151e':'#f6f7fa',dark?.08:.055),'surface':surface,'sidebar':mix(accent,dark?'#141824':'#ffffff',dark?.22:.11),'sidebar-hover':mix(accent,dark?'#252c3a':'#ffffff',dark?.25:.14),'field':mix(accent,dark?'#151b27':'#ffffff',.025),'accent-soft':mix(accent,dark?'#252c3a':'#ffffff',dark?.25:.14),'raised':mix(accent,dark?'#242a37':'#ffffff',dark?.10:.07),'hero':mix(accent,dark?'#242d3d':'#ffffff',dark?.30:.20),'line':mix(accent,dark?'#404b5c':'#dce2eb',.18),'gold':accentText,'gold-light':mix(accent,dark?'#252c3a':'#ffffff',.14),'white':surface,'shade':dark?'#00000040':accent+'12','error':dark?'#ffb5af':'#a33932'};
 }
 const api={DEFAULT,presets,mix,contrast,ink,readable,validate,palette};
 if(typeof module!=='undefined'&&module.exports){module.exports=api;return;}
 const doc=document,storeKey='amor-appearance';let current={...DEFAULT},saved,dialog,returnFocus;
 function paint(value){current=validate(value);const colors=palette(current);Object.entries(colors).forEach(([k,v])=>doc.documentElement.style.setProperty('--'+k,v));doc.documentElement.style.colorScheme=current.mode==='Dark'?'dark':'light';doc.documentElement.dataset.appearance=current.mode;doc.documentElement.dataset.theme=current.mode==='Dark'?'oscuro':current.accent==='#79533c'?'arena':'claro';doc.querySelectorAll('[data-theme-select]').forEach(el=>el.value=doc.documentElement.dataset.theme);doc.querySelectorAll('[data-theme-chip]').forEach(el=>el.textContent=(presets.find(p=>p[1]===current.accent)?.[0]||'Personalizado')+' · '+(current.mode==='Dark'?'Oscuro':'Claro'));return {...current};}
 function persist(){localStorage.setItem(storeKey,JSON.stringify(current));}
 try{const stored=localStorage.getItem(storeKey);if(stored)current=validate(JSON.parse(stored));else{const legacy=localStorage.getItem('amor-theme');current={accent:legacy==='arena'?'#79533c':DEFAULT.accent,mode:legacy==='oscuro'?'Dark':'Light'};}}catch{}
 paint(current);
 function refresh(){
  const form=doc.getElementById('appearance-form');if(!form)return;
  form.elements.accent.value=current.accent;form.elements.mode.value=current.mode;
  doc.getElementById('accent-value').textContent=current.accent.toUpperCase();
  doc.querySelectorAll('[data-preset-color]').forEach(b=>{const selected=b.dataset.presetColor===current.accent;b.setAttribute('aria-pressed',String(selected));b.querySelector('small').textContent=selected?'Seleccionado':'Ver tema';});
 }
 function open(){
  dialog=doc.getElementById('appearance-dialog');if(!dialog||dialog.open)return;
  saved={...current};returnFocus=doc.activeElement;doc.getElementById('appearance-status').textContent='Prueba una combinación. Guardar conserva tu elección en este navegador.';refresh();dialog.showModal();
 }
 function cancel(){if(saved)paint(saved);saved=null;if(dialog?.open)dialog.close();returnFocus?.focus();}
 doc.addEventListener('DOMContentLoaded',()=>{
  paint(current);
  const form=doc.getElementById('appearance-form');dialog=doc.getElementById('appearance-dialog');if(!form||!dialog)return;
  form.addEventListener('input',()=>{paint({accent:form.elements.accent.value,mode:form.elements.mode.value});refresh();});
  form.addEventListener('submit',event=>{event.preventDefault();try{paint({accent:form.elements.accent.value,mode:form.elements.mode.value});persist();saved=null;dialog.close();returnFocus?.focus();}catch{doc.getElementById('appearance-status').textContent='No se pudo guardar la preferencia. Revisa el almacenamiento del navegador.';}});
  dialog.addEventListener('cancel',event=>{event.preventDefault();cancel();});
  dialog.addEventListener('close',()=>{if(saved){paint(saved);saved=null;}});
 });
 doc.addEventListener('click',event=>{
  if(event.target.closest('[data-open-appearance]'))open();
  if(event.target.closest('[data-cancel-appearance]'))cancel();
  const preset=event.target.closest('[data-preset-color]');if(preset){paint({accent:preset.dataset.presetColor,mode:current.mode});refresh();}
  if(event.target.closest('[data-reset-appearance]')){paint(DEFAULT);refresh();}
 });
 // Retain compatibility with existing local theme choices.
 root.AmorTheme={...api,open,apply:value=>{
  const known=['claro','oscuro','arena'].includes(value)?value:'claro';
  paint({accent:known==='arena'?'#79533c':DEFAULT.accent,mode:known==='oscuro'?'Dark':'Light'});
  try{persist();localStorage.setItem('amor-theme',known);}catch{}
  doc.documentElement.dataset.theme=known;doc.querySelectorAll('[data-theme-select]').forEach(el=>el.value=known);return known;
 }};
})(typeof window!=='undefined'?window:globalThis);
