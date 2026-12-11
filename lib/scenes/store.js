'use strict';
const crypto = require('node:crypto');
const ORIGIN = 'https://www.collectiondemaman.com';
const REPO = 'collectiondemaman/catalogue';
const BRANCH = 'scene-admin-data';
class Problem extends Error { constructor(status, code) { super(code); this.status=status; this.code=code; } }
function configured() {
  if (!process.env.SCENE_GITHUB_TOKEN || (process.env.SCENE_STORAGE_KEY || process.env.SCENE_ADMIN_PASSWORD || '').length < 20)
    throw new Problem(503,'ADMIN_NOT_CONFIGURED');
}
let cachedKey, cachedPassword;
function key() {
  configured();
  const password=process.env.SCENE_STORAGE_KEY || process.env.SCENE_ADMIN_PASSWORD;
  if (cachedPassword!==password) { cachedKey=crypto.scryptSync(password,'collectiondemaman:scenes:v1',32); cachedPassword=password; }
  return cachedKey;
}
function encrypt(bytes) {
  const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key(),iv);
  return Buffer.concat([Buffer.from('SCN1'),iv,c.update(bytes),c.final(),c.getAuthTag()]);
}
function decrypt(bytes) {
  try {
    if (!bytes.subarray(0,4).equals(Buffer.from('SCN1'))) throw Error();
    const c=crypto.createDecipheriv('aes-256-gcm',key(),bytes.subarray(4,16));
    c.setAuthTag(bytes.subarray(-16));return Buffer.concat([c.update(bytes.subarray(16,-16)),c.final()]);
  } catch (_) { throw new Problem(503,'STORAGE_DECRYPT_FAILED'); }
}
async function github(path,method='GET',body) {
  configured();
  const r=await fetch('https://api.github.com/repos/'+REPO+path,{
    method,headers:{Authorization:'Bearer '+process.env.SCENE_GITHUB_TOKEN,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json'},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000),cache:'no-store'
  });
  if (r.status===404) return null;
  if ([409,422].includes(r.status)) throw new Problem(409,'REVISION_CONFLICT');
  if (!r.ok) throw new Problem(503,'GITHUB_STORAGE_UNAVAILABLE');
  return r.json();
}
async function content(path) { return github('/contents/'+path+'?ref='+BRANCH); }
async function bytes(file) {
  if (file.content && file.encoding==='base64') return Buffer.from(file.content,'base64');
  const blob=await github('/git/blobs/'+file.sha);
  if (!blob || blob.encoding!=='base64') throw new Problem(503,'STORAGE_UNAVAILABLE');
  return Buffer.from(blob.content,'base64');
}
async function readState() {
  const file=await content('state.enc');
  if (!file) return {revision:null,state:{version:1,drafts:[],published:[]}};
  const state=JSON.parse(decrypt(await bytes(file)).toString('utf8'));
  if(state.version!==1 || !Array.isArray(state.drafts) || !Array.isArray(state.published))throw new Problem(503,'INVALID_STORED_STATE');
  return {revision:file.sha,state};
}
async function writeState(state,revision) {
  const result=await github('/contents/state.enc','PUT',{
    message:'Update scene content',branch:BRANCH,content:encrypt(Buffer.from(JSON.stringify(state))).toString('base64'),...(revision?{sha:revision}:{})
  });
  if(!result)throw new Problem(503,'STORAGE_UNAVAILABLE');return result.content.sha;
}
async function init() {
  // Orphan branch: no website files, no plaintext drafts, no main-branch changes.
  if(!await github('/git/ref/heads/'+BRANCH)){
    const blob=await github('/git/blobs','POST',{encoding:'utf-8',content:JSON.stringify({ignoreCommand:'exit 0'})});
    const tree=await github('/git/trees','POST',{tree:[{path:'vercel.json',mode:'100644',type:'blob',sha:blob.sha}]});
    const commit=await github('/git/commits','POST',{message:'Initialize encrypted scene storage',tree:tree.sha,parents:[]});
    try { await github('/git/refs','POST',{ref:'refs/heads/'+BRANCH,sha:commit.sha}); }
    catch(e){if(e.code!=='REVISION_CONFLICT')throw e;}
  }
  const current=await readState();
  if(current.revision)return current;
  const seed=require('./seed.json');
  current.state.drafts=[seed];
  current.revision=await writeState(current.state,null);return current;
}
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function jpegSize(b) {
  if(b[0]!==255 || b[1]!==216)throw new Problem(400,'JPEG_REQUIRED');
  let i=2;
  while(i+9<b.length){
    if(b[i++]!==255)throw new Problem(400,'INVALID_IMAGE');
    while(b[i]===255)i++;
    const marker=b[i++];if(marker===217 || marker===218)break;
    const len=b.readUInt16BE(i);if(len<2 || i+len>b.length)break;
    if([192,193,194].includes(marker)){
      const height=b.readUInt16BE(i+3),width=b.readUInt16BE(i+5);
      if(width<100||height<100||width>2500||height>2500)throw new Problem(400,'IMAGE_DIMENSIONS');
      return {width,height};
    }i+=len;
  }throw new Problem(400,'INVALID_IMAGE');
}
function decodeUpload(data) {
  if(typeof data!=='string'||data.length>2200000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(data))throw new Problem(400,'IMAGE_TOO_LARGE_OR_INVALID');
  const b=Buffer.from(data.split(',')[1],'base64');if(b.length>1500000)throw new Problem(400,'IMAGE_TOO_LARGE_OR_INVALID');
  return {bytes:b,...jpegSize(b)};
}
async function upload(data) {
  const {bytes:b,...size}=decodeUpload(data);
  const id=hash(b),path='images/'+id+'.enc';
  if(!await content(path))try{await github('/contents/'+path,'PUT',{message:'Store encrypted scene image',branch:BRANCH,content:encrypt(b).toString('base64')});}catch(e){if(e.code!=='REVISION_CONFLICT')throw e;}
  return {image:ORIGIN+'/api/scene-image?id='+id,...size};
}
function imageId(url) {const m=new RegExp('^'+ORIGIN.replace(/\./g,'\\.')+'/api/scene-image\\?id=([a-f0-9]{64})$').exec(url);return m?m[1]:null;}
function validate(scene) {
  if(!scene||typeof scene!=='object'||!/^[a-z0-9][a-z0-9-]{0,31}$/.test(scene.id||''))throw new Problem(400,'INVALID_SCENE_ID');
  if(typeof scene.title!=='string'||!scene.title.trim()||scene.title.length>60||typeof scene.description!=='string'||scene.description.length>1000)throw new Problem(400,'INVALID_TEXT');
  if(!Number.isInteger(scene.width)||!Number.isInteger(scene.height)||Math.min(scene.width,scene.height)<100||Math.max(scene.width,scene.height)>2500)throw new Problem(400,'INVALID_DIMENSIONS');
  if(typeof scene.image!=='string'||!imageId(scene.image))throw new Problem(400,'INVALID_IMAGE_URL');
  if(!Array.isArray(scene.hotspots)||scene.hotspots.length<1||scene.hotspots.length>30)throw new Problem(400,'INVALID_HOTSPOTS');
  const ids=new Set();const hotspots=scene.hotspots.map(h=>{
    if(!h||!/^[a-zA-Z0-9-]{1,60}$/.test(h.id)||ids.has(h.id)||!/^\d{1,20}$/.test(h.productId)||!Number.isFinite(h.x)||!Number.isFinite(h.y)||h.x<0||h.x>100||h.y<0||h.y>100)throw new Problem(400,'INVALID_HOTSPOT');
    ids.add(h.id);return {id:h.id,productId:h.productId,x:h.x,y:h.y};
  });
  return {id:scene.id,title:scene.title.trim(),description:scene.description,image:scene.image,width:scene.width,height:scene.height,hotspots};
}
async function checkImage(scene) {
  const id=imageId(scene.image);
  if(!id)throw new Problem(400,'INVALID_IMAGE_URL');
  const file=await content('images/'+id+'.enc');if(!file)throw new Problem(400,'IMAGE_NOT_FOUND');
  const b=decrypt(await bytes(file)),size=jpegSize(b);
  if(hash(b)!==id||size.width!==scene.width||size.height!==scene.height)throw new Problem(400,'IMAGE_DIMENSIONS_MISMATCH');
}
async function image(id) {
  if(!/^[a-f0-9]{64}$/.test(id))throw new Problem(400,'INVALID_IMAGE');
  const file=await content('images/'+id+'.enc');if(!file)throw new Problem(404,'IMAGE_NOT_FOUND');
  const b=decrypt(await bytes(file));if(hash(b)!==id)throw new Problem(503,'INVALID_STORED_IMAGE');return b;
}
module.exports={ORIGIN,BRANCH,Problem,configured,key,encrypt,decrypt,readState,writeState,init,decodeUpload,upload,imageId,image,validate,checkImage,jpegSize};
