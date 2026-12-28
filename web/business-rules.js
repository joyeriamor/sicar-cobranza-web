/* Port of SICARCobranza 1.0.26.0. See PARIDAD.md for source locations and limits. */
'use strict';
(function(root){
  const tipos=['Consigna','Especial','Especial/Consigna','Contado','Garantía','PXC','Bono','Regalo','Especial 60%','Promotora 50%','Consigna/PXC'];
  const informativos=['Contado','Garantía','PXC','Bono','Regalo'];
  const conAbonos=['Consigna','Especial','Especial/Consigna','Especial 60%','Promotora 50%'];
  function centavos(value=0){
    const text=String(value);
    if(!/^\d+(?:\.\d{1,2})?$/.test(text))throw new Error('Captura importes positivos o cero, con máximo dos decimales.');
    const [whole,decimal='']=text.split('.');
    const n=Number(whole)*100+Number(decimal.padEnd(2,'0'));
    if(!Number.isSafeInteger(n)||n>99999999999)throw new Error('El importe supera el límite permitido.');
    return n;
  }
  // Decimal Math.Round(..., 0, AwayFromZero), calculated with integer cents.
  const entero=c=>Math.floor((c+50)/100)*100;
  const porcentaje=(c,p)=>Math.floor((c*p+5000)/10000)*100;
  const porcentajeEnPesos=(valor,tasa)=>porcentaje(centavos(valor),tasa)/100;
  const positivo=n=>Math.max(0,n);
  function calcular(input){
    const tipo=input.tipo||'Consigna';
    if(!tipos.includes(tipo))throw new Error('Selecciona una modalidad válida.');
    const monto=centavos(input.monto), previo=input.correccion?0:centavos(input.acumulado||0);
    let nota=Math.min(centavos(input.nota||0),monto);
    if(['Garantía','PXC','Bono'].includes(tipo))nota=0;
    let neto=(input.existe&&input.netoAjustado!==undefined&&['Consigna','Promotora 50%'].includes(tipo))?centavos(input.netoAjustado):monto-nota,base=neto,ganancia=0,tasa=0,tasaComision=0,ajuste=0,pase=centavos(input.pase||0),total=neto,abono=0,pago=0;
    const manual=input.pago!==undefined&&input.pago!=='';
    let ingresado=manual?centavos(input.pago):0;
    let importeSinRedondear;
    let auto=false;
    if((!input.existe||input.saldoGuardado!==0)&&['Consigna','Promotora 50%'].includes(tipo)&&manual&&neto<100000&&ingresado>neto&&ingresado>=100000&&ingresado%100000===0){
      neto=ingresado;base=neto;nota=positivo(monto-neto);auto=true;
    }
    if(tipo==='Consigna'||tipo==='Consigna/PXC'){
      if(tipo==='Consigna/PXC'&&pase>0){pase=Math.max(pase,500000-neto);neto+=pase;base=neto;}
      tasa=base>=500000?50:base>=100000?35:0;
      ganancia=porcentaje(base,tasa);
      tasaComision=base>=500000?10:base>=100000?15:0;
      const tasaCobro=100-tasa;
      importeSinRedondear=neto*tasaCobro/100;
      total=porcentaje(neto,tasaCobro);
    }else if(tipo==='Especial'){
      base=Math.min(centavos(input.aplicado??neto/100),neto);
      importeSinRedondear=base;
      total=entero(base);
      tasaComision=10;
    }else if(tipo==='Especial/Consigna'){
      base=centavos(input.consigna||0)+centavos(input.especial||0);total=entero(base);
      ajuste=positivo(neto-base);tasaComision=10;
    }else if(tipo==='Especial 60%'){
      total=porcentaje(neto,40);ajuste=neto-total;tasaComision=10;
    }else if(tipo==='Promotora 50%'){
      if(base<100000)throw new Error('Promotora 50% requiere mínimo $1,000. Puedes capturar $1,000 en el pago para aplicar el autoajuste.');
      total=porcentaje(neto,50);ajuste=neto-total;tasaComision=10;
    }else if(tipo==='Contado'){
      base=Math.min(centavos(input.aplicado??neto/100),neto);total=base;
    }else if(tipo==='Regalo')total=0;
    const conservaTotal=(tipo==='Especial'&&base>0)||tipo==='Especial/Consigna'||(tipo==='Consigna'&&input.saldoGuardado===0);
    if(conservaTotal&&input.existe&&!input.correccion&&input.saldoGuardado!=null)total=previo+centavos(input.saldoGuardado);
    if(auto&&previo>total)throw new Error('El pago acumulado supera el total del autoajuste. Usa Modificar cobro para revisar el importe.');
    const antes=positivo(total-previo);
    if(['Consigna','Especial'].includes(tipo)&&importeSinRedondear>previo&&total>importeSinRedondear
      &&ingresado>=Math.round(importeSinRedondear)-previo)ingresado=antes;
    if(tipo==='Regalo')pago=0;
    else if(tipo==='Consigna/PXC'){pago=total;abono=0;}
    else if(tipo==='Contado'){pago=antes;}
    else if(['Garantía','PXC','Bono'].includes(tipo)){pago=centavos(input.aplicado||0);}
    else{
      abono=tipo==='Especial/Consigna'||auto?antes:Math.min(manual?ingresado:(input.existe&&!input.correccion?0:antes),antes);
      pago=previo+abono;
      if(tipo!=='Consigna')pago=Math.min(pago,total);
    }
    const comision=porcentaje(tipo==='Especial 60%'?pago:base,tasaComision);
    // The zero-base and Regalo modalities retain the original net balance.
    let saldo=positivo(total-pago);
    if(['Especial','Contado'].includes(tipo)&&base===0)saldo=positivo(neto-pago);
    if(tipo==='Regalo')saldo=neto;
    if(neto<=0)saldo=0;
    const espera=input.correccion||input.comisionEsperaLiquidacion||['Especial','Especial/Consigna','Especial 60%','Promotora 50%'].includes(tipo);
    const elegible=!informativos.includes(tipo)&&pago>0&&comision>0&&(!espera||saldo===0);
    const result={tipo,monto,nota,montoNeto:neto,montoBase:base,gananciaVendedora:ganancia,comisionPromotora:comision,porcentajeGanancia:tasa,ajuste,pase,totalAPagar:total,abonoActual:abono,pagoCliente:pago,saldo,autoAjuste:auto,esDevTodo:tipo==='Consigna'&&neto===0&&nota===monto,comisionElegible:elegible,manejaAbonos:conAbonos.includes(tipo),informativo:informativos.includes(tipo)};
    for(const k of ['monto','nota','montoNeto','montoBase','gananciaVendedora','comisionPromotora','ajuste','pase','totalAPagar','abonoActual','pagoCliente','saldo'])result[k]/=100;
    return result;
  }
  function validarRegistro(input){
    const r=calcular(input);
    if(['Contado','Garantía','PXC','Bono'].includes(r.tipo)&&centavos(input.aplicado||0)<=0)throw new Error('Este concepto requiere un monto aplicado mayor a cero.');
    if(r.tipo==='Especial/Consigna'){
      if(centavos(input.consigna||0)<=0||centavos(input.especial||0)<=0)throw new Error('Captura un importe mayor a cero en Total Consigna y Total Especial.');
      if(centavos(input.consigna)+centavos(input.especial)>centavos(r.montoNeto))throw new Error('La suma de Consigna y Especial no puede superar el monto neto.');
    }
    return r;
  }
  function arqueo({importe=0,gastos=[],efectivo=0,deposito=0}){
    const totalGastos=gastos.reduce((s,g)=>s+centavos(g.monto),0),entregado=centavos(efectivo)+centavos(deposito),esperado=centavos(importe)-totalGastos;
    return {totalGastos:totalGastos/100,totalEntregado:entregado/100,esperado:esperado/100,diferencia:(esperado-entregado)/100};
  }
  function bonos(documentos){
    const personas=new Map();
    for(const d of documentos){
      if(!['Consigna','Consigna/PXC','Promotora 50%','Especial','Especial 60%'].includes(d.tipo))continue;
      const nombre=String(d.nombre||'').trim(),key=nombre.toLocaleLowerCase('es-MX');
      const base=d.tipo==='Especial 60%'?d.pagoCliente:d.tipo==='Especial'?d.montoBase:Math.max(d.montoBase,d.montoNeto);
      const monto=centavos(base||0)/100;
      if(!nombre||monto<=0)continue;
      if(!personas.has(key)||personas.get(key).monto<monto)personas.set(key,{nombre,folio:d.folio,monto});
    }
    const participantes=[...personas.values()];
    const nivel=participantes.filter(p=>p.monto>=1000).length;
    const casa=nivel<7?0:nivel<=20?nivel*100:nivel<=49?2000:5000;
    const efectivo=nivel>=20?1000:nivel>=15?700:0;
    const premios=nivel>=20?[1700,1200,700]:nivel>=15?[1200,500,300]:nivel>=10?[1200,500]:nivel>=7?[700]:[];
    const candidatas=participantes.filter(p=>p.monto>=1500).sort((a,b)=>b.monto-a.monto||a.nombre.localeCompare(b.nombre,'es-MX'));
    return {participantes,nivel,personasMinimo1500:candidatas.length,bonoCasa:casa,bonoEfectivo:efectivo,premios:candidatas.slice(0,premios.length).map((p,i)=>({...p,lugar:i+1,premio:premios[i]}))};
  }
  const api={tipos,informativos,conAbonos,centavos,porcentajeEnPesos,calcular,validarRegistro,arqueo,bonos};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.AmorRules=api;
})(typeof globalThis!=='undefined'?globalThis:this);
