'use strict';
const store=require('../lib/scenes/store');
const auth=require('../lib/scenes/auth');
const {createDraft}=require('../lib/scenes/auto-draft');
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
 try{
  store.configured();const op=req.query.op;
  if(req.method==='POST'&&op==='enter'){
   auth.sameOrigin(req);const value=auth.enter(req,res,req.body?.key);return res.status(200).json({csrf:auth.csrf(value)});
  }
  const value=auth.session(req);
  if(req.method==='GET'&&op==='state'){
   const current=await store.readState();return res.status(200).json({...current,csrf:auth.csrf(value)});
  }
  if(req.method!=='POST')throw new store.Problem(405,'METHOD_NOT_ALLOWED');
  auth.mutation(req,value);
  if(op==='logout'){auth.logout(res);return res.status(200).json({ok:true});}
  if(op==='init'){const current=await store.init();return res.status(200).json({...current,csrf:auth.csrf(value)});}
  if(op==='upload'){const current=await store.readState();if(!current.revision)throw new store.Problem(409,'INITIALIZE_FIRST');return res.status(200).json(await store.upload(req.body?.image));}
  if(op==='auto-draft'){const current=await createDraft(req.body);return res.status(200).json({...current,csrf:auth.csrf(value)});}
  const {revision,state}=await store.readState();
  if(!revision||revision!==req.body?.revision)throw new store.Problem(409,'REVISION_CONFLICT');
  const id=req.body.id;
  if(op==='save'){
   const scene=store.validate(req.body.scene);const index=state.drafts.findIndex(x=>x.id===scene.id);
   await store.checkImage(scene);
   if(index<0){if(state.drafts.length>=100)throw new store.Problem(400,'SCENE_LIMIT');state.drafts.push(scene);}else state.drafts[index]=scene;
  }else if(op==='publish'){
   const draft=state.drafts.find(x=>x.id===id);if(!draft)throw new store.Problem(404,'SCENE_NOT_FOUND');
   const scene=store.validate(draft);await store.checkImage(scene);
   state.published=state.published.filter(x=>x.id!==id);state.published.push(scene);
   const order=new Map(state.drafts.map((x,i)=>[x.id,i]));state.published.sort((a,b)=>order.get(a.id)-order.get(b.id));
  }else if(op==='withdraw')state.published=state.published.filter(x=>x.id!==id);
  else if(op==='delete'){
   if(state.published.some(x=>x.id===id))throw new store.Problem(409,'WITHDRAW_FIRST');state.drafts=state.drafts.filter(x=>x.id!==id);
  }else if(op==='reorder'){
   const ids=req.body.ids;
   if(!Array.isArray(ids)||ids.length!==state.drafts.length||new Set(ids).size!==ids.length||ids.some(id=>!state.drafts.some(x=>x.id===id)))throw new store.Problem(400,'INVALID_ORDER');
   state.drafts=ids.map(id=>state.drafts.find(x=>x.id===id));
   state.published.sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id));
  }else throw new store.Problem(400,'UNKNOWN_OPERATION');
  const next=await store.writeState(state,revision);return res.status(200).json({revision:next,state,csrf:auth.csrf(value)});
 }catch(e){
  if(e instanceof store.Problem)return res.status(e.status).json({error:e.code,...(e.productIds?{productIds:e.productIds}:{})});
  return res.status(503).json({error:'SCENE_SERVICE_UNAVAILABLE'});
 }
};
