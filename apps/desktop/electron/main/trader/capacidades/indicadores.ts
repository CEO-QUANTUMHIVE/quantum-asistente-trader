import { ClienteCdp } from '../cdp/cliente.js';
import { evaluarEnCliente } from '../cdp/evaluacion.js';

export async function agregarIndicador(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, nombre: string): Promise<unknown> {
    const consulta = JSON.stringify(nombre);
    return evaluar(`(async function(){
      function delay(ms){return new Promise(function(r){setTimeout(r,ms);});}
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var dlgSel='[data-name="indicators-dialog"]';
      var before=chart.getAllStudies().map(function(s){return s.id;});
      if(!document.querySelector(dlgSel)){
        var boton=document.querySelector('[data-name="open-indicators-dialog"]');
        if(!boton) return {success:false,error:'No encontré el botón de indicadores en TradingView.'};
        boton.click();
      }
      var abierto=false;
      for(var i=0;i<20;i++){ await delay(200); if(document.querySelector(dlgSel+' input')){abierto=true;break;} }
      if(!abierto) return {success:false,error:'El diálogo de indicadores no abrió a tiempo.'};
      var input=document.querySelector(dlgSel+' input');
      var setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
      setter.call(input, ${consulta});
      input.dispatchEvent(new Event('input',{bubbles:true}));
      await delay(1200);
      var dlg=document.querySelector(dlgSel);
      var scroll=dlg.querySelector('[class*="scroll"]')||dlg;
      var filas=scroll.querySelectorAll('[class*="container"]');
      var want=${consulta}.toLowerCase();
      var seccion=null, exacto=null, contiene=null;
      for(var fi=0;fi<filas.length;fi++){
        var f=filas[fi];
        var h3=f.querySelector('h3');
        if(h3 && h3.parentElement===f){ seccion=(h3.textContent||'').trim().toLowerCase(); continue; }
        var tituloEl=f.querySelector('[class*="title"]');
        if(!tituloEl) continue;
        var titulo=(tituloEl.textContent||'').trim();
        var tl=titulo.toLowerCase();
        if(tl===want && !exacto) exacto={fila:f,titulo:titulo};
        if(tl.indexOf(want)!==-1 && !contiene) contiene={fila:f,titulo:titulo};
      }
      var elegido=exacto||contiene;
      var cerrar=function(){
        var c=dlg.querySelector('[data-name="close"]');
        if(!c) c=dlg.querySelector('button[class*="close"]');
        if(!c) c=dlg.querySelector('.close-button');
        if(!c) c=dialog.querySelector('[data-name="close"]');
        if(!c){
          var allBtns=dlg.querySelectorAll('button');
          for(var bi=0;bi<allBtns.length;bi++){
            var btn=allBtns[bi];
            var lbl=(btn.getAttribute('aria-label')||btn.textContent||'').toLowerCase();
            if(lbl.indexOf('close')!==-1||lbl.indexOf('cerrar')!==-1||btn.textContent==='×'||btn.textContent==='X'){
              c=btn;break;
            }
          }
        }
        if(c) c.click();
        else{
          try{dlg.style.display='none';}catch(e){}
          try{dlg.remove();}catch(e){}
        }
      };
      if(!elegido){ cerrar(); return {success:false,error:'No encontré "'+want+'" en la búsqueda de indicadores.'}; }
      elegido.fila.click();
      await delay(1500);
      cerrar();
      await delay(500);
      if(document.querySelector(dlgSel)) cerrar();
      var after=chart.getAllStudies().map(function(s){return {id:s.id,name:s.name||s.title||'unknown'};});
      var beforeSet={}; for(var bi=0;bi<before.length;bi++) beforeSet[before[bi]]=true;
      var nuevos=after.filter(function(s){return !beforeSet[s.id];});
      var nuevo=nuevos[0];
      if(!nuevo) return {success:false,error:'Se cerró el diálogo pero no se agregó ningún indicador nuevo.'};
      var esquema=[];
      try {
        var study=chart.getStudyById(nuevo.id);
        var valores=study.getInputValues();
        for(var vi=0;vi<valores.length;vi++){
          var v=valores[vi];
          // Campos internos del script Pine, no parámetros: en 'text' viaja
          // el código fuente completo (base64). Nunca deben ofrecerse como
          // ajustables. Filtramos por id conocido y por strings largos como
          // red de seguridad ante otros campos internos no previstos.
          if (v.id==='text' || v.id==='pineId' || v.id==='pineVersion') continue;
          if (typeof v.value==='string' && v.value.length>40) continue;
          esquema.push({id:v.id,name:v.name,value:v.value});
        }
      } catch(e) {}
      return {success:true,entity_id:nuevo.id,name:nuevo.name,inputs:esquema};
    })()`, true);
  }

export async function configurarIndicador(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, entityId: string, inputs: Record<string, number>): Promise<unknown> {
    const idSeguro = JSON.stringify(entityId);
    const bloqueados = new Set(['text', 'pineId', 'pineVersion']);
    const entradas = Object.entries(inputs).filter(([clave]) => !bloqueados.has(clave));
    if (entradas.length === 0) {
      throw new Error('Ningún parámetro pedido es ajustable: son campos internos del indicador, no configuración.');
    }
    const overridesSeguro = JSON.stringify(Object.fromEntries(entradas));
    return evaluar(`(function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var study=chart.getStudyById(${idSeguro});
      if(!study) return {success:false,error:'No encontré el indicador ${entityId.replace(/'/g, '')}.'};
      var actuales=study.getInputValues();
      var overrides=${overridesSeguro};
      var aplicados={};
      for(var i=0;i<actuales.length;i++){
        if(Object.prototype.hasOwnProperty.call(overrides,actuales[i].id)){
          actuales[i].value=overrides[actuales[i].id];
          aplicados[actuales[i].id]=overrides[actuales[i].id];
        }
      }
      study.setInputValues(actuales);
      return {success:true,entity_id:${idSeguro},aplicados:aplicados};
    })()`);
  }

export async function eliminarIndicador(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, entityId?: string, nombre?: string): Promise<unknown> {
    const idSeguro = JSON.stringify(entityId ?? '');
    const nombreSeguro = JSON.stringify(nombre ?? '');
    return evaluar(`(async function(){
      function delay(ms){return new Promise(function(r){setTimeout(r,ms);});}
      function normalizar(valor){
        var limpio=String(valor||'').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase();
        limpio=limpio.replace(/\\bsesiones\\b/g,'sessions').replace(/\\bsesion\\b/g,'session');
        limpio=limpio.replace(/\\bbandas? de bollinger\\b/g,'bollinger');
        return limpio.replace(/\\bindicador(?:es)?\\b/g,'').replace(/[^a-z0-9]+/g,' ').trim();
      }
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var antes=chart.getAllStudies().map(function(s){return {id:s.id,name:s.name||s.title||'unknown'};});
      var idPedido=${idSeguro};
      var nombrePedido=${nombreSeguro};
      var encontrado=idPedido?antes.find(function(s){return s.id===idPedido;}):null;
      if(!encontrado && nombrePedido){
        var buscado=normalizar(nombrePedido);
        encontrado=antes.find(function(s){return normalizar(s.name)===buscado;})||null;
        if(!encontrado){
          var parciales=antes.filter(function(s){
            var actual=normalizar(s.name);
            return actual.indexOf(buscado)!==-1||buscado.indexOf(actual)!==-1;
          });
          if(parciales.length===1) encontrado=parciales[0];
          else if(parciales.length>1) {
            return {success:false,error:'Hay más de un indicador que coincide con "'+nombrePedido+'".',coincidencias:parciales};
          }
        }
      }
      if(!encontrado) return {
        success:false,
        error:'No encontré el indicador solicitado.',
        buscado:nombrePedido||idPedido,
        disponibles:antes
      };
      chart.removeEntity(encontrado.id);
      await delay(300);
      var despues=chart.getAllStudies().map(function(s){return {id:s.id,name:s.name||s.title||'unknown'};});
      var sigue=despues.some(function(s){return s.id===encontrado.id;});
      if(sigue) return {
        success:false,
        error:'TradingView recibió el pedido pero el indicador sigue en el gráfico.',
        entity_id:encontrado.id,
        nombre:encontrado.name
      };
      return {
        success:true,
        verificado:true,
        entity_id:encontrado.id,
        nombre:encontrado.name,
        accion:'eliminado',
        indicadores_restantes:despues
      };
    })()`, true);
  }

export async function alternarIndicador(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, entityId: string, visible: boolean): Promise<unknown> {
    const idSeguro = JSON.stringify(entityId);
    return evaluar(`(function(){
      var chart=window.TradingViewApi._activeChartWidgetWV.value();
      var study;
      try{study=chart.getStudyById(${idSeguro});}catch(e){study=null;}
      if(!study) return {success:false,error:'No encontré el indicador ${entityId.replace(/'/g, '')}.'};
      var nombre='';
      try{var m=study.metaInfo&&study.metaInfo();nombre=(m&&m.description)||'';}catch(e){}
      study.setVisible(${visible ? 'true' : 'false'});
      return {success:true,entity_id:${idSeguro},nombre:nombre,visible:${visible ? 'true' : 'false'}};
    })()`);
  }

