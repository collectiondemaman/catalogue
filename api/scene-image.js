'use strict';
const store=require('../lib/scenes/store');const auth=require('../lib/scenes/auth');
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
 try{
  if(req.method!=='GET')throw new store.Problem(405,'METHOD_NOT_ALLOWED');
  const id=req.query.id;if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id))throw new store.Problem(400,'INVALID_IMAGE');
  const draft=req.query.draft==='1';if(draft)auth.session(req);
  const {state}=await store.readState();const scenes=draft?state.drafts:state.published;
  if(!scenes.some(x=>store.imageId(x.image)===id))throw new store.Problem(404,'IMAGE_NOT_FOUND');
  const b=await store.image(id);res.setHeader('Content-Type','image/jpeg');
  // Drafts stay private. Published content is never cached across withdrawals.
  return res.status(200).send(b);
 }catch(e){return res.status(e instanceof store.Problem?e.status:503).json({error:e instanceof store.Problem?e.code:'IMAGE_UNAVAILABLE'});}
};
