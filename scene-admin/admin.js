'use strict';
const $=id=>document.getElementById(id);
const entryKey=new URLSearchParams(location.hash.slice(1)).get('key')||'';
let state={drafts:[],published:[]},revision=null,csrf='',current=null,active=-1,products=[],busy=false,dirty=false,localImage='';
let quickPhoto=null,quickId='';
const errors={ADMIN_NOT_CONFIGURED:'后台首次配置尚未完成，请先完成服务配置。',LOGIN_FAILED:'专属管理链接无效。',LOGIN_REQUIRED:'请使用你的专属管理链接打开。',LOGIN_RATE_LIMIT:'尝试次数过多，请十分钟后再试。',REVISION_CONFLICT:'其他页面已修改场景，请刷新后重新编辑。',GITHUB_STORAGE_UNAVAILABLE:'暂时无法访问存储，请检查 GitHub 令牌权限或稍后重试。',STORAGE_DECRYPT_FAILED:'无法解密已有数据。请恢复原加密配置，不要重新初始化。',WITHDRAW_FIRST:'请先撤回，再删除草稿。',INITIALIZE_FIRST:'请先点击初始化场景草稿。',IMAGE_TOO_LARGE_OR_INVALID:'图片不符合要求，请换一张较小的图片。'};
Object.assign(errors,{
 INVALID_PRODUCT_IDS:'请输入有效的商品 ID，每次最多 30 个。',
 SCENE_PRODUCT_NOT_FOUND:'这些 ID 未在当前商品目录中找到：',
 PRODUCT_STATUS_UNAVAILABLE:'暂时无法读取商品目录，请稍后重试。',
 SCENE_AI_NOT_CONFIGURED:'服务器还未配置场景生成服务。',
 SCENE_AI_UNAVAILABLE:'场景生成服务暂时不可用，请稍后重试。',
 SCENE_AI_INCOMPLETE:'生成结果不完整，请重试。',
 SCENE_AI_UNPLACED_PRODUCTS:'图片中无法确认这些商品的位置：',
 SCENE_LIMIT:'草稿已达 100 个，请先清理旧草稿。'
});
function message(text){$('message').textContent=text;}
async function api(op,body){
 const r=await fetch('/api/scene-admin?op='+op,{method:body===undefined?'GET':'POST',credentials:'same-origin',headers:body===undefined?{}:{'Content-Type':'application/json','X-Scene-CSRF':csrf},body:body===undefined?undefined:JSON.stringify(body)});
 let data;try{data=await r.json();}catch(_){throw Error('服务器暂时不可用，请稍后重试。');}
 if(!r.ok){if(r.status===401){$('entry-notice').hidden=false;$('app').hidden=true;$('logout').hidden=true;}const detail=Array.isArray(data.productIds)?data.productIds.join('、'):'';throw Error((errors[data.error]||'操作失败：'+(data.error||r.status))+detail);}
 if(data.csrf)csrf=data.csrf;return data;
}
async function run(fn){if(busy)return;busy=true;document.querySelectorAll('button').forEach(b=>b.disabled=true);try{await fn();}catch(e){message(e.message);}finally{busy=false;document.querySelectorAll('button').forEach(b=>b.disabled=false);}}
function adopt(data){state=data.state;revision=data.revision;$('initialize').hidden=!!revision;render();}
async function load(){adopt(await api('state'));$('entry-notice').hidden=true;$('app').hidden=false;$('logout').hidden=false;message('');}
function button(text,fn,cls='secondary'){const b=document.createElement('button');b.type='button';b.textContent=text;b.className=cls;b.onclick=fn;return b;}
function render(){
 const host=$('list');host.replaceChildren();
 state.drafts.forEach((s,i)=>{
  const card=document.createElement('article');card.className='scene';const name=document.createElement('strong');name.textContent=s.title;
  const live=state.published.find(x=>x.id===s.id),badge=document.createElement('span');badge.className='badge';badge.textContent=live?(Object.keys(s).every(key=>JSON.stringify(live[key])===JSON.stringify(s[key]))?'已发布':'已发布 · 草稿有修改'):'未发布';
  const detail=document.createElement('p');detail.className='hint';detail.textContent=s.id+' · '+new Set(s.hotspots.map(x=>x.productId)).size+' 件商品';
  const row=document.createElement('div');row.className='row';
  row.append(button('编辑',()=>edit(s)),button('预览',()=>preview(s)),button('发布',()=>run(async()=>{if(!confirm('将这个场景发布给所有顾客？'))return;adopt(await api('publish',{id:s.id,revision}));message('已发布，顾客刷新空间灵感即可看到。');}),'') );
  if(live)row.append(button('撤回',()=>run(async()=>{if(!confirm('撤回后顾客将无法查看这个场景，确定？'))return;adopt(await api('withdraw',{id:s.id,revision}));message('已撤回，草稿保留。');}),'danger'));
  row.append(button('上移',()=>move(i,-1)),button('下移',()=>move(i,1)),button('删除',()=>run(async()=>{if(!confirm('删除此草稿？已发布场景需要先撤回。'))return;adopt(await api('delete',{id:s.id,revision}));message('草稿已删除，可通过 Git 历史恢复。');})));
  card.append(name,badge,detail,row);host.append(card);
 });
 if(!state.drafts.length)host.textContent=revision?'还没有场景，点击“新增场景”。':'首次使用请点击“初始化场景草稿”，载入法式中古餐厅。';
}
function move(i,d){const j=i+d;if(j<0||j>=state.drafts.length)return;run(async()=>{const ids=state.drafts.map(x=>x.id);[ids[i],ids[j]]=[ids[j],ids[i]];adopt(await api('reorder',{ids,revision}));message('展示顺序已更新。');});}
function resetImage(){if(localImage){URL.revokeObjectURL(localImage);localImage='';}}
function previewUrl(url){return url.includes('/api/scene-image?')?url+'&draft=1':url;}
function edit(scene){
 if(dirty&&!confirm('放弃尚未保存的编辑？'))return;
 resetImage();current=scene?JSON.parse(JSON.stringify(scene)):{id:'scene-'+Date.now().toString(36),title:'',description:'',image:'',width:0,height:0,hotspots:[]};active=-1;dirty=false;
 $('scene-id').value=current.id;$('scene-id').readOnly=!!scene;$('title').value=current.title;$('description').value=current.description;$('photo').value='';$('editor').hidden=false;draw();$('editor').scrollIntoView({behavior:'smooth'});
}
function draw(){
 if(!current)return;$('canvas').hidden=!current.image;$('scene-image').src=localImage||previewUrl(current.image);$('dots').replaceChildren();$('hotspots').replaceChildren();
 current.hotspots.forEach((h,i)=>{
  const dot=button(String(i+1),()=>{active=i;draw();},'dot'+(active===i?' selected':''));dot.style.left=h.x+'%';dot.style.top=h.y+'%';dot.setAttribute('aria-label','热点'+(i+1));
  let dragging=false;dot.onpointerdown=e=>{active=i;dragging=true;dot.setPointerCapture(e.pointerId);e.stopPropagation();};
  dot.onpointermove=e=>{if(!dragging)return;const r=$('scene-image').getBoundingClientRect();h.x=Math.max(0,Math.min(100,(e.clientX-r.left)/r.width*100));h.y=Math.max(0,Math.min(100,(e.clientY-r.top)/r.height*100));dot.style.left=h.x+'%';dot.style.top=h.y+'%';dirty=true;};
  dot.onpointerup=dot.onpointercancel=()=>{dragging=false;draw();};$('dots').append(dot);
  const row=document.createElement('div');row.className='hotspot'+(active===i?' active':'');row.append(button('选中热点 '+(i+1),()=>{active=i;draw();}));
  const input=document.createElement('input');input.value=h.productId;input.placeholder='商品编号';input.inputMode='numeric';input.oninput=()=>{h.productId=input.value.trim();dirty=true;};row.append(input);
  const coords=document.createElement('div');coords.className='coords';for(const axis of ['x','y']){const label=document.createElement('label');label.textContent=axis.toUpperCase()+' %';const v=document.createElement('input');v.type='number';v.min=0;v.max=100;v.step=.1;v.value=h[axis].toFixed(1);v.onchange=()=>{h[axis]=Math.min(100,Math.max(0,Number(v.value)||0));dirty=true;draw();};label.append(v);coords.append(label);}row.append(coords,button('删除热点',()=>{current.hotspots.splice(i,1);active=-1;dirty=true;draw();}));$('hotspots').append(row);
 });$('selected').textContent=active<0?'先点击图片添加或选中一个热点。':'当前选中热点 '+(active+1)+'，点击搜索结果绑定到此热点。';
}
$('canvas').onclick=e=>{if(e.target!==$('scene-image')||!current)return;if(current.hotspots.length>=30)return message('每个场景最多 30 个热点。');const r=$('scene-image').getBoundingClientRect();current.hotspots.push({id:'hotspot-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7),productId:'',x:(e.clientX-r.left)/r.width*100,y:(e.clientY-r.top)/r.height*100});active=current.hotspots.length-1;dirty=true;draw();};
async function preparePhoto(file){
 if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10*1024*1024)throw Error('请上传不超过10MB的JPG、PNG或WebP图片。');
 const source=URL.createObjectURL(file);let img;
 try{img=await new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(Error('图片无法读取。'));i.src=source;});}finally{URL.revokeObjectURL(source);}
 if(img.width*img.height>60000000)throw Error('图片尺寸过大，请先缩小。');
 const scale=Math.min(1,1600/Math.max(img.width,img.height)),canvas=document.createElement('canvas');canvas.width=Math.round(img.width*scale);canvas.height=Math.round(img.height*scale);canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
 const jpeg=canvas.toDataURL('image/jpeg',.84);if(jpeg.length>2100000)throw Error('图片压缩后仍过大，请换一张较小的图片。');
 return jpeg;
}
$('photo').onchange=()=>run(async()=>{
 const file=$('photo').files[0];if(!file||!current)return;
 const jpeg=await preparePhoto(file);
 message('正在上传图片…');const result=await api('upload',{image:jpeg});resetImage();localImage=jpeg;Object.assign(current,result);dirty=true;draw();message('图片已上传，保存草稿后才能发布。');
});
function selectQuickPhoto(file){
 quickPhoto=file||null;quickId='';
 $('quick-photo-name').textContent=file?file.name:'拖入或选择一张场景图';
}
$('quick-photo').onchange=e=>selectQuickPhoto(e.currentTarget.files[0]);
$('quick-products').oninput=()=>{quickId='';};
$('quick-drop').ondragover=e=>{e.preventDefault();if(!busy)$('quick-drop').classList.add('dragging');};
$('quick-drop').ondragleave=()=>$('quick-drop').classList.remove('dragging');
$('quick-drop').ondrop=e=>{
 e.preventDefault();$('quick-drop').classList.remove('dragging');if(busy)return;
 if(e.dataTransfer.files.length!==1){message('请一次拖入一张场景图。');return;}
 $('quick-photo').value='';selectQuickPhoto(e.dataTransfer.files[0]);
};
$('quick-draft').onsubmit=e=>{
 e.preventDefault();run(async()=>{
  if(!revision)throw Error(errors.INITIALIZE_FIRST);
  if(!quickPhoto)throw Error('请先拖入或选择一张场景图。');
  const productIds=[...new Set($('quick-products').value.trim().split(/[\s,，、;；]+/))];
  if(productIds.length>30||!productIds.every(id=>/^\d{1,20}$/.test(id)))throw Error(errors.INVALID_PRODUCT_IDS);
  const photoInput=$('quick-photo'),idsInput=$('quick-products');
  photoInput.disabled=idsInput.disabled=true;
  try{
   const image=await preparePhoto(quickPhoto);
   quickId||='scene-'+Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>n.toString(16).padStart(2,'0')).join('');
   message('正在识别商品位置并生成文案…');
   adopt(await api('auto-draft',{id:quickId,image,productIds}));
   const draft=state.drafts.find(scene=>scene.id===quickId);
   $('quick-draft').reset();selectQuickPhoto(null);
   message('草稿已保存。');
   if(draft)preview(draft);
  }finally{photoInput.disabled=idsInput.disabled=false;}
 });
};
$('search').oninput=()=>{const q=$('search').value.trim().toLowerCase();$('results').replaceChildren();if(!q)return;products.filter(x=>(x.id+' '+x.title).toLowerCase().includes(q)).slice(0,12).forEach(p=>$('results').append(button(p.title+' · '+p.price+' · '+p.id,()=>{if(!current||active<0)return message('请先选中一个热点。');current.hotspots[active].productId=p.id;dirty=true;draw();})));};
$('scene-form').onsubmit=e=>{e.preventDefault();run(async()=>{if(!current)return;Object.assign(current,{id:$('scene-id').value.trim(),title:$('title').value.trim(),description:$('description').value.trim()});if(!current.image||!current.hotspots.length||current.hotspots.some(h=>!/^\d{1,20}$/.test(h.productId)))throw Error('请上传图片，并为每个热点填写商品编号。');adopt(await api('save',{scene:current,revision}));dirty=false;resetImage();$('editor').hidden=true;message('草稿已保存，尚未公开。请预览后点击发布。');});};
function preview(s){$('preview-title').textContent=s.title;$('preview-description').textContent=s.description;$('preview-image').src=previewUrl(s.image);$('preview-dots').replaceChildren();s.hotspots.forEach((h,i)=>{const d=button(String(i+1),()=>message('关联商品：'+h.productId),'dot');d.style.left=h.x+'%';d.style.top=h.y+'%';$('preview-dots').append(d);});$('preview').showModal();}
$('close-preview').onclick=()=>$('preview').close();$('new').onclick=()=>edit(null);$('cancel').onclick=()=>{if(dirty&&!confirm('放弃尚未保存的编辑？'))return;dirty=false;resetImage();$('editor').hidden=true;};
$('logout').onclick=()=>run(async()=>{await api('logout',{});history.replaceState(null,'',location.pathname);location.reload();});$('reload').onclick=()=>run(async()=>{if(dirty&&!confirm('放弃未保存的修改并刷新？'))return;dirty=false;$('editor').hidden=true;await load();});
$('initialize').onclick=()=>run(async()=>{adopt(await api('init',{}));message('初始场景已载入草稿，预览后可发布。');});
$('export').onclick=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='scenes-text-backup.json';a.click();URL.revokeObjectURL(url);message('已导出文字和热点备份；图片仍加密保存在仓库，更换加密配置前需另做完整迁移。');};
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
fetch('/miniprogram-catalogue-cn.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error();return r.json();}).then(data=>{if(Array.isArray(data))products=data;}).catch(()=>message('商品搜索暂不可用，可以手动填写商品编号。'));
run(async()=>{if(entryKey){await api('enter',{key:entryKey});await load();}else{await load();}});
