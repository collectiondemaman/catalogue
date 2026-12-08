'use strict';
const {statuses}=require('../lib/scenes/products');
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
 const raw=req.query.ids;
 if(req.method!=='GET')return res.status(405).json({error:'METHOD_NOT_ALLOWED'});
 if(typeof raw!=='string'||!/^\d{1,20}(,\d{1,20}){0,29}$/.test(raw))return res.status(400).json({error:'INVALID_PRODUCT_IDS'});
 try{return res.status(200).json(await statuses([...new Set(raw.split(','))]));}
 catch(_){return res.status(503).json({error:'PRODUCT_STATUS_UNAVAILABLE'});}
};
