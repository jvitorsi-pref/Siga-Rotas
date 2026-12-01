/** JSX real, com primitivas RN/hooks substituídos; não é rasterização Android. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { COLORS } from '../src/theme/colors.js';
import { apresentarRede } from '../src/utils/networkPresentation.js';
const require=createRequire(new URL('../package.json',import.meta.url));
const source=readFileSync(new URL('../src/components/NetworkDiagnosticsPanel.js',import.meta.url),'utf8');
const code=require('@babel/core').transformSync(source,{babelrc:false,configFile:false,plugins:[require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')]}).code;
function setup(props){
 const hooks=[];let idx=0;
 const React={
  Fragment:'Fragment',
  createElement:(type,p,...children)=>({type,props:{...p,children}}),
  useState:(init)=>{
   const slot=idx++;
   if(!(slot in hooks)) hooks[slot]=typeof init==='function'?init():init;
   return [hooks[slot],fn=>{hooks[slot]=typeof fn==='function'?fn(hooks[slot]):fn;}];
  },
 };
 const module={exports:{}};
 const deps={react:React,'react-native':{StyleSheet:{create:s=>s},View:'View',Text:'Text',TextInput:'TextInput',TouchableOpacity:'TouchableOpacity',ActivityIndicator:'ActivityIndicator'},'../theme/colors.js':{COLORS},'../utils/networkPresentation.js':{apresentarRede}};
 new Function('require','module','exports',code)(name=>{assert.ok(name in deps,name);return deps[name];},module,module.exports);
 const render=()=>{idx=0;return module.exports.NetworkDiagnosticsPanel(props);};
 function nodes(node,out=[]){if(Array.isArray(node)){for(const c of node)nodes(c,out);}else if(node&&typeof node==='object'){out.push(node);nodes(typeof node.type==='function'?node.type(node.props):node.props?.children,out);}return out;}
 function text(node){if(Array.isArray(node))return node.map(text).join(' ');if(node==null||typeof node==='boolean')return '';if(typeof node!=='object')return String(node);return text(typeof node.type==='function'?node.type(node.props):node.props?.children);}
 return {render,nodes,text};
}
const meta={source:'snapshot',features:4545,builtAt:'2026-11-04T12:00:00Z',cache:{status:'unknown'},update:{enabled:false}};
test('painel renderiza carregamento antes de haver metadados',()=>{
 const c=setup({meta:null,syncing:true});assert.ok(c.nodes(c.render()).some(n=>n.type==='ActivityIndicator'));assert.match(c.text(c.render()),/Preparando as ruas do mapa/);assert.doesNotMatch(c.text(c.render()),/grafo|UTM 23S/i);
});
test('falha inicial deixa alerta e botão de nova tentativa, sem spinner infinito',()=>{
 let count=0;const retry=()=>count++,c=setup({meta:null,feedback:{kind:'err',text:'Sem rede local'},onRetry:retry});const ns=c.nodes(c.render());assert.equal(ns.some(n=>n.type==='ActivityIndicator'),false);assert.match(c.text(c.render()),/Sem rede local/);ns.find(n=>n.type==='TouchableOpacity'&&n.props.onPress===retry).props.onPress();assert.equal(count,1);
});
test('cache e erro de quota são apresentados sem declarar conexão ativa nem jargão técnico',()=>{
 const c=setup({meta:{...meta,source:'wfs-cache',cache:{status:'memory-only',error:'Não salvo: quota'},remoteApi:{configured:true,supported:false}},feedback:{kind:'err',text:'Servidor indisponível'}}),text=c.text(c.render());assert.match(text,/Cópia salva neste aparelho/);assert.match(text,/apenas nesta sessão/);assert.match(text,/quota/);assert.match(text,/No aparelho/);assert.match(text,/Servidor indisponível/);assert.match(text,/O cálculo de rotas segue funcionando localmente/);assert.doesNotMatch(text,/WFS|grafo|ApiProxy|Node\.js/i);
});
test('botões de rede ficam desativados durante operação e mantêm seus callbacks',()=>{
 const check=()=>{},refresh=()=>{},c=setup({meta,syncing:true,operacao:'verificar',onCheckUpdates:check,onRefreshWfs:refresh});const ns=c.nodes(c.render());for(const fn of [check,refresh]){const button=ns.find(n=>n.type==='TouchableOpacity'&&n.props.onPress===fn);assert.equal(button.props.disabled,true);assert.equal(button.props.accessibilityState.busy,true);}assert.match(c.text(c.render()),/Verificando atualizações/);assert.match(c.text(c.render()),/Desativada/);
});
test('resumo do mapa pode expandir e mostra os contadores em linguagem simples',()=>{
 const c=setup({meta,diagnostics:{nodes:123,edges:456,crossings:7,components:2,buildMs:89}});assert.doesNotMatch(c.text(c.render()),/Esquinas e pontos/);c.nodes(c.render()).find(n=>n.type==='TouchableOpacity'&&c.text(n).includes('Resumo do mapa')).props.onPress();const text=c.text(c.render());assert.match(text,/Esquinas e pontos/);assert.match(text,/123/);assert.match(text,/456/);assert.match(text,/Cruzamentos/);assert.match(text,/89 ms/);assert.doesNotMatch(text,/grafo|Arestas|Snaps|Componentes conexas/i);
});
test('painel exibe servidor do aplicativo e modo offline em linguagem simples',()=>{
 const onlineWfs=setup({meta:{...meta,source:'api-node',backendSource:'wfs',remoteApi:{configured:true,supported:true,execution:'remote',backendSource:'wfs',transport:'ashx',url:'https://portal.sa.gov.br/SigaApp/SigaRotas/ApiProxy.ashx'}}});
 const wfsTxt=onlineWfs.text(onlineWfs.render());
 assert.match(wfsTxt,/Servidor do aplicativo \(atualizado\)/);
 assert.match(wfsTxt,/No servidor \(atualizado\)/);
 assert.match(wfsTxt,/Portal integrado/);

 const onlineSnap=setup({meta:{...meta,source:'api-node',backendSource:'snapshot',remoteApi:{configured:true,supported:true,execution:'remote',backendSource:'snapshot',transport:'direct',url:'https://api.siga.local'}}});
 const snapTxt=onlineSnap.text(onlineSnap.render());
 assert.match(snapTxt,/Servidor do aplicativo \(cópia local\)/);
 assert.match(snapTxt,/No servidor \(cópia local\)/);
 assert.match(snapTxt,/Conexão direta com o servidor/);

 const offlineFallback=setup({meta:{...meta,source:'wfs-cache',remoteApi:{configured:true,supported:true,execution:'local-fallback',lastError:'offline'}}});
 assert.match(offlineFallback.text(offlineFallback.render()),/No aparelho \(modo offline\)/);
});
test('painel permite configurar endereço do servidor (remoto ou modo local)',()=>{
 const saved=[];
 const c=setup({meta,onSaveApiUrl:(u)=>saved.push(u)});
 const toggle=c.nodes(c.render()).find(n=>n.type==='TouchableOpacity'&&c.text(n).includes('Configurar endereço do servidor'));
 assert.ok(toggle);
 toggle.props.onPress();
 const ns=c.nodes(c.render());
 const input=ns.find(n=>n.type==='TextInput');
 assert.ok(input);
 input.props.onChangeText('https://portal.sa.gov.br/SigaApp/SigaRotas/ApiProxy.ashx');
 const btnConnect=c.nodes(c.render()).find(n=>n.type==='TouchableOpacity'&&c.text(n).includes('Conectar e sincronizar'));
 const btnLocal=c.nodes(c.render()).find(n=>n.type==='TouchableOpacity'&&c.text(n).includes('Usar modo local'));
 btnConnect.props.onPress();
 btnLocal.props.onPress();
 assert.deepEqual(saved,['https://portal.sa.gov.br/SigaApp/SigaRotas/ApiProxy.ashx','']);
});
test('App monta o painel no BottomSheetPanel com ScrollView e conecta os três comandos, URL backend e descarte',()=>{
 const app=readFileSync(new URL('../App.js',import.meta.url),'utf8');const sheet=readFileSync(new URL('../src/components/BottomSheetPanel.js',import.meta.url),'utf8');assert.match(app,/<BottomSheetPanel[\s\S]*?<NetworkDiagnosticsPanel[\s\S]*?<\/BottomSheetPanel>/);assert.match(sheet,/<ScrollView[\s\S]*?\{children\}[\s\S]*?<\/ScrollView>/);for(const name of ['carregar','verificar','baixar'])assert.ok(app.includes(`networkPanelRef.current?.executar('${name}')`));assert.ok(app.includes('networkPanelRef.current?.configurarServidor('));assert.match(app,/painel\.descartar\(\)/);
});
test('painel exibe botão Atualizar ruas no lugar de Baixar do GeoServer',()=>{
 const c=setup({meta}),txt=c.text(c.render());
 assert.match(txt,/Atualizar ruas/);
 assert.doesNotMatch(txt,/Baixar do GeoServer/);
});
