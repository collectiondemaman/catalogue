'use strict';
const {Problem,ORIGIN}=require('./store');
function embeddedItems(text){
 const match=/const ITEMS\s*=\s*/.exec(text);if(!match)throw new Problem(503,'PRODUCT_STATUS_UNAVAILABLE');
 const start=match.index+match[0].length;let depth=0,quote=false,escape=false;
 for(let i=start;i<text.length;i++){
  const c=text[i];if(quote){if(escape)escape=false;else if(c==='\\')escape=true;else if(c==='"')quote=false;}
  else if(c==='"')quote=true;else if(c==='['||c==='{')depth++;else if(c===']'||c==='}'){if(--depth===0)return JSON.parse(text.slice(start,i+1));}
 }throw new Problem(503,'PRODUCT_STATUS_UNAVAILABLE');
}
async function load(path,json){
 const r=await fetch(ORIGIN+path,{cache:'no-store',signal:AbortSignal.timeout(12000)});if(!r.ok)throw new Problem(503,'PRODUCT_STATUS_UNAVAILABLE');
 return json?r.json():embeddedItems(await r.text());
}
async function statuses(ids){
 const [mini,sold,index]=await Promise.all([load('/miniprogram-catalogue-cn.json',true),load('/sold.html',false),load('/index.html',false)]);
 if(![mini,sold,index].every(Array.isArray))throw new Problem(503,'PRODUCT_STATUS_UNAVAILABLE');
 const available=new Map(mini.map(x=>[x.id,x])),soldIds=new Set(sold.map(x=>String(x.pid))),indexIds=new Set(index.map(x=>String(x.pid)));
 return ids.map(id=>({id,status:available.has(id)?'available':soldIds.has(id)?'sold':'unavailable',reason:available.has(id)?'in_catalogue':soldIds.has(id)?'published_sold_list':indexIds.has(id)?'not_in_miniprogram':'unknown'}));
}
async function availableProducts(ids){
 const catalogue=await load('/miniprogram-catalogue-cn.json',true);
 if(!Array.isArray(catalogue))throw new Problem(503,'PRODUCT_STATUS_UNAVAILABLE');
 const byId=new Map(catalogue.filter(item=>typeof item?.title==='string').map(item=>[String(item.id),item.title]));
 const missing=ids.filter(id=>!byId.get(id)?.trim());
 if(missing.length){
  const error=new Problem(422,'SCENE_PRODUCT_NOT_FOUND');
  error.productIds=missing;
  throw error;
 }
 return ids.map(id=>({productId:id,title:byId.get(id).slice(0,160)}));
}
module.exports={embeddedItems,statuses,availableProducts};
