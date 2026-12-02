const $ = id => document.getElementById(id);
let toastTimer;
function toast(message){$('toast').textContent=message;$('toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),3500);}
async function copy(text,success){try{await navigator.clipboard.writeText(text);toast(success);}catch{const field=document.createElement('textarea');field.value=text;field.style.cssText='position:fixed;left:20px;bottom:20px;width:80vw;z-index:101';document.body.append(field);field.select();toast('Copy the selected text, then press Escape.');field.addEventListener('keydown',e=>{if(e.key==='Escape')field.remove();});field.addEventListener('blur',()=>field.remove(),{once:true});}}
async function json(url){const r=await fetch(url);if(!r.ok)throw new Error(`${url}: ${r.status}`);return r.json();}
function el(tag,className,text){const e=document.createElement(tag);if(className)e.className=className;if(text)e.textContent=text;return e;}

function media(content){
  const dialog=$('image-dialog');
  function applyCrop(image,frame,item){
    const crop=item.crop||{width:100,height:100,left:0,top:0};
    frame.style.aspectRatio=item.aspectRatio||16/9;
    image.style.width=`${crop.width}%`;image.style.height=`${crop.height}%`;
    image.style.left=`${crop.left}%`;image.style.top=`${crop.top}%`;
  }
  for(const item of content.terrain){
    const figure=el('figure','terrain-card'),button=el('button','terrain-image');button.setAttribute('aria-label',`View full-size image: ${item.title}`);
    const widths=item.widths||[640,1280,1920],scale=(item.crop?.width||100)/100;
    const image=el('img');image.src=`./media/${item.id}-${widths[0]}.webp`;
    image.srcset=widths.map(width=>`./media/${item.id}-${width}.webp ${width}w`).join(', ');
    image.sizes=`(max-width: 760px) ${Math.ceil(176*scale)}px, (max-width: 1440px) ${20*scale}vw, ${Math.ceil(280*scale)}px`;
    image.alt=item.alt;image.width=item.imageWidth||1920;image.height=item.imageHeight||1080;
    applyCrop(image,button,item);
    button.append(image);button.onclick=()=>{
      const full=$('dialog-image'),frame=$('dialog-frame');
      full.src=`./media/${item.id}-${widths[widths.length-1]}.webp`;full.alt=item.alt;
      applyCrop(full,frame,item);frame.style.width=`min(88vw,${76*(item.aspectRatio||16/9)}dvh,1400px)`;
      $('dialog-caption').textContent=`${item.title} \u00b7 ${item.site}`;dialog.showModal();
    };
    figure.append(button);$('terrain-gallery').append(figure);
  }
  dialog.querySelector('button').onclick=()=>dialog.close();dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close();});
  for(const item of content.videos){
    const article=el('article','video-card'),frame=el('div','video-frame');const video=el('video');video.preload='none';video.playsInline=true;video.muted=true;video.poster=`./media/${item.id}-1280.webp`;video.setAttribute('aria-label',`${item.title} example. Silent video.`);
    const play=el('button','video-play');play.setAttribute('aria-label',`Play ${item.title}`);const poster=el('img');poster.src=video.poster;poster.alt=item.alt;poster.loading='lazy';poster.width=1920;poster.height=1080;
    play.append(poster,el('span','play-circle','\u25b6'));
    play.onclick=async()=>{document.querySelectorAll('video').forEach(v=>{if(v!==video)v.pause();});if(!video.src)video.src=`./media/${item.id}.mp4`;video.controls=true;play.hidden=true;try{await video.play();}catch{play.hidden=false;toast('Video could not play. Select play to try again.');}};
    video.addEventListener('play',()=>document.querySelectorAll('video').forEach(v=>{if(v!==video)v.pause();}));
    video.addEventListener('error',()=>{play.hidden=false;toast('The video could not load. Please try again.');});
    const info=el('div','video-info');info.append(el('h3','',`${item.title} example`));frame.append(video,play);article.append(info,frame);$('video-grid').append(article);
    new IntersectionObserver(entries=>{if(!entries[0].isIntersecting)video.pause();}).observe(video);
  }
  if(content.paperUrl){const a=el('a','text-link','Read the paper \u2197');a.href=content.paperUrl;a.target='_blank';a.rel='noopener';document.querySelector('.intro-actions').append(a);}
}

let viewer,selectedSite,viewerPromise,mode;let initial=true;const catalogues={};
const params=new URLSearchParams(location.search);
const requestedSite=Number(params.get('site'))||null;
const requestedHeight=params.has('height')?Number(params.get('height')):null;
const camera=params.has('camera')?params.get('camera').split(',').map(Number):null;
const views={close:{base:'patches',caption:'Height relative to sequence origin'},voxel:{base:'maps',caption:'Height relative to sequence origin \u00b7 Limited to 4 m for visibility'}};
const heights={close:99,voxel:2};
const startMode=views[params.get('view')]?params.get('view'):params.has('site')?'voxel':'close';
if(Number.isFinite(requestedHeight))heights[startMode]=startMode==='voxel'?Math.min(4,requestedHeight):requestedHeight;

async function ensureViewer(){
  if(viewer)return viewer;
  if(viewerPromise)return viewerPromise;
  viewerPromise=import('./viewer.js?v=close-ups').then(({ForestViewer})=>{viewer=new ForestViewer({toast});return viewer;});
  return viewerPromise;
}
async function select(site){
  selectedSite=site;
  $('site-select').value=String(site.site);
  $('viewer-site-number').textContent=`Site ${String(site.site).padStart(2,'0')} \u00b7 Sequence 1`;
  try{const v=await ensureViewer();if(selectedSite!==site)return;const useCamera=initial?camera:null;initial=false;await v.load(site,{height:heights[mode],camera:useCamera,base:views[mode].base});}
  catch(error){const box=$('viewer-message');box.className='viewer-message error';box.replaceChildren(el('p','','Interactive 3D is unavailable in this browser. The map preview and dataset download remain available.'));console.error(error);}
}
function show(next,number){
  mode=next;const sites=catalogues[mode];
  for(const key of Object.keys(views))$(`view-${key}`).setAttribute('aria-pressed',String(key===mode));
  $('cutoff-caption').textContent=views[mode].caption;
  $('site-select').replaceChildren(...sites.map(site=>{const option=el('option','',`Site ${String(site.site).padStart(2,'0')}`);option.value=site.site;return option;}));
  const site=sites.find(s=>s.site===number)||sites[0];$('site-select').value=String(site.site);return site;
}

async function main(){
  const [content,maps,patches]=await Promise.all([json('./content.json?v=entrapment-types'),json('./maps/catalogue.json'),json('./patches/catalogue.json')]);
  catalogues.voxel=maps;catalogues.close=patches;media(content);
  const site=show(startMode,requestedSite);
  $('site-select').onchange=e=>select(catalogues[mode].find(s=>s.site===Number(e.target.value)));
  for(const key of Object.keys(views))$(`view-${key}`).onclick=()=>{if(key!==mode)select(show(key,selectedSite?.site));};

  const observer=new IntersectionObserver(entries=>{if(entries[0].isIntersecting){observer.disconnect();if(!selectedSite)select(site);}},{rootMargin:'300px'});observer.observe($('explorer'));
  $('height-cutoff').addEventListener('input',e=>{heights[mode]=Number(e.target.value);$('height-number').value=e.target.value;viewer?.setHeight(heights[mode]);});
  $('height-number').addEventListener('input',e=>{if(!e.target.value||!Number.isFinite(Number(e.target.value)))return;heights[mode]=Number(e.target.value);viewer?.setHeight(heights[mode],{syncNumber:false});});
  $('height-number').addEventListener('change',e=>{if(!e.target.value||!Number.isFinite(Number(e.target.value)))return;heights[mode]=Number(e.target.value);viewer?.setHeight(heights[mode]);});
  $('reset-view').onclick=()=>viewer?.reset();
  $('share-view').onclick=()=>{if(!viewer?.meta)return;const s=viewer.state(),url=new URL(location.href);url.search='';url.searchParams.set('view',mode);url.searchParams.set('site',s.site);url.searchParams.set('height',s.height.toFixed(1));url.searchParams.set('camera',s.camera.join(','));url.hash='maps';history.replaceState(null,'',url);copy(url.href,'Link to this view copied.');};
}
main().catch(error=>{toast('Some page assets could not load. Please refresh to try again.');console.error(error);});
