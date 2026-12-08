'use strict';
const store=require('../lib/scenes/store');
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
 if(req.method!=='GET')return res.status(405).json({error:'METHOD_NOT_ALLOWED'});
 try{const {state}=await store.readState();return res.status(200).json(state.published.map(store.validate));}
 catch(_){return res.status(503).json({error:'SCENES_UNAVAILABLE'});}
};
