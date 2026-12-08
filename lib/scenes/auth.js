'use strict';
const crypto=require('node:crypto');
const {ORIGIN,key,Problem}=require('./store');
const attempts=new Map();
const cookieName='__Host-scene-session';
function mac(s){return crypto.createHmac('sha256',key()).update('session:'+s).digest('base64url');}
function equal(a,b){const x=crypto.createHash('sha256').update(String(a)).digest(),y=crypto.createHash('sha256').update(String(b)).digest();return crypto.timingSafeEqual(x,y);}
function entryKey(){return crypto.createHmac('sha256',key()).update('scene-admin-link:v1').digest('hex');}
function enter(req,res,linkKey){
 const ip=String(req.headers['x-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0];const now=Date.now();
 for(const [k,v] of attempts)if(now-v.start>600000)attempts.delete(k);
 if(!attempts.has(ip)&&attempts.size>=2000)throw new Problem(429,'LOGIN_RATE_LIMIT');
 const a=attempts.get(ip)||{start:now,count:0};attempts.set(ip,a);a.count++;
 if(a.count>8)throw new Problem(429,'LOGIN_RATE_LIMIT');
 if(typeof linkKey!=='string'||!/^[a-f0-9]{64}$/.test(linkKey)||!equal(linkKey,entryKey()))throw new Problem(401,'LOGIN_FAILED');
 attempts.delete(ip);
 const payload=Buffer.from(JSON.stringify({expires:now+8*3600000,nonce:crypto.randomBytes(24).toString('hex')})).toString('base64url');
 const session=payload+'.'+mac(payload);
 res.setHeader('Set-Cookie',cookieName+'='+session+'; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=28800');
 return session;
}
function session(req){
 const pair=String(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='));
 if(!pair)throw new Problem(401,'LOGIN_REQUIRED');
 const value=pair.slice(cookieName.length+1),[payload,signature]=value.split('.');
 if(!payload||!signature||!equal(mac(payload),signature))throw new Problem(401,'LOGIN_REQUIRED');
 try{const parsed=JSON.parse(Buffer.from(payload,'base64url'));if(!Number.isFinite(parsed.expires)||parsed.expires<Date.now()||typeof parsed.nonce!=='string')throw Error();}catch(_){throw new Problem(401,'LOGIN_REQUIRED');}
 return value;
}
function csrf(value){return crypto.createHmac('sha256',key()).update('csrf:'+value).digest('hex');}
function sameOrigin(req){if(req.headers.origin!==ORIGIN)throw new Problem(403,'ORIGIN_REJECTED');}
function mutation(req,value){sameOrigin(req);if(!equal(req.headers['x-scene-csrf']||'',csrf(value)))throw new Problem(403,'CSRF_REJECTED');}
function logout(res){res.setHeader('Set-Cookie',cookieName+'=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0');}
module.exports={enter,entryKey,session,csrf,sameOrigin,mutation,logout};
