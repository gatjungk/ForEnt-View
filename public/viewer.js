import * as THREE from 'three';
import {OrbitControls} from './vendor/OrbitControls.js';
import {LineSegments2} from './vendor/lines/LineSegments2.js';
import {LineSegmentsGeometry} from './vendor/lines/LineSegmentsGeometry.js';
import {LineMaterial} from './vendor/lines/LineMaterial.js';

const $ = id => document.getElementById(id);


const vertexShader = `
  uniform float centerZ;
  uniform float projectionScale;
  uniform float pixelRatio;
  uniform float pointSize;
  varying float elevation;
  void main() {
    elevation=position.z+centerZ;
    vec4 view=modelViewMatrix*vec4(position,1.0);
    gl_Position=projectionMatrix*view;
    gl_PointSize=clamp(pointSize*projectionScale/max(.01,-view.z),1.15*pixelRatio,24.0*pixelRatio);
  }`;
const fragmentShader = `
  uniform float cutoff;
  uniform float colorMin;
  uniform float colorMax;
  varying float elevation;
  vec3 heightColor(float t) {
    vec3 a=vec3(0.2169,0.3577,0.5865), b=vec3(0.2839,0.6271,0.7063);
    vec3 c=vec3(0.6613,0.7933,0.7053), d=vec3(0.9245,0.8101,0.5021), e=vec3(0.7426,0.3642,0.2762);
    if(t<.25) return mix(a,b,t*4.0);
    if(t<.50) return mix(b,c,(t-.25)*4.0);
    if(t<.75) return mix(c,d,(t-.50)*4.0);
    return mix(d,e,(t-.75)*4.0);
  }
  void main() {
    if(elevation > cutoff) discard;
    vec2 p=gl_PointCoord-vec2(.5);
    if(dot(p,p)>.25) discard;
    float t=clamp((elevation-colorMin)/max(.1,colorMax-colorMin),0.0,1.0);
    gl_FragColor=vec4(heightColor(t),1.0);
  }`;

export class ForestViewer {
  constructor({toast,onReady}) {
    this.toast=toast;this.onReady=onReady;this.viewport=$('viewport');this.generation=0;
    this.jobs=new Map();this.jobId=0;this.tiles=[];this.loadedPoints=0;
    this.cutoff=2;this.active=false;this.dirty=true;
    this.scene=new THREE.Scene();this.overlay=new THREE.Scene();
    this.camera=new THREE.PerspectiveCamera(48,1,.05,3000);this.camera.up.set(0,0,1);
    this.renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:'high-performance'});
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));this.renderer.setClearColor(0x151820,1);
    this.viewport.append(this.renderer.domElement);
    this.controls=new OrbitControls(this.camera,this.renderer.domElement);
    this.controls.enableDamping=true;this.controls.dampingFactor=.1;this.controls.enableZoom=false;
    this.controls.minDistance=1;this.controls.maxPolarAngle=Math.PI*.92;
    this.controls.addEventListener('change',()=>{this.dirty=true;});
    this.viewport.addEventListener('pointerdown',()=>this.viewport.focus({preventScroll:true}));
    this.viewport.addEventListener('focusin',()=>{this.controls.enableZoom=true;});
    this.viewport.addEventListener('focusout',()=>{this.controls.enableZoom=false;});
    this.viewport.addEventListener('keydown',e=>this.key(e));
    this.renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();this.showError('The graphics session was interrupted. Reload this page to restore the map.');});
    this.resizeObserver=new ResizeObserver(()=>this.resize());this.resizeObserver.observe(this.viewport);
    this.visibility=new IntersectionObserver(entries=>{this.active=entries[0].isIntersecting;this.dirty=true;},{rootMargin:'100px'});this.visibility.observe(this.viewport);
    this.materials=[new THREE.ShaderMaterial({vertexShader,fragmentShader,transparent:false,depthTest:true,depthWrite:true,uniforms:{
      centerZ:{value:0},projectionScale:{value:1},pointSize:{value:.05},pixelRatio:{value:this.renderer.getPixelRatio()},
      cutoff:{value:2},colorMin:{value:0},colorMax:{value:4}
    }})];
    this.target=new THREE.WebGLRenderTarget(1,1,{minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter});
    this.target.depthTexture=new THREE.DepthTexture(1,1);
    this.screen=new THREE.Scene();this.screenCamera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
    this.depthMaterial=new THREE.ShaderMaterial({depthTest:false,depthWrite:false,uniforms:{
      colorMap:{value:this.target.texture},depthMap:{value:this.target.depthTexture},texel:{value:new THREE.Vector2(1,1)},
      cameraNear:{value:this.camera.near},cameraFar:{value:this.camera.far}
    },vertexShader:`varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}`,
    fragmentShader:`
      uniform sampler2D colorMap,depthMap;uniform vec2 texel;
      uniform float cameraNear,cameraFar;varying vec2 vUv;
      float distanceAt(vec2 uv){float d=texture2D(depthMap,uv).r;return cameraNear*cameraFar/(cameraFar-d*(cameraFar-cameraNear));}
      void main(){
        vec4 color=texture2D(colorMap,vUv);float d=texture2D(depthMap,vUv).r;
        if(d>=1.0){gl_FragColor=vec4(.08235,.09412,.12549,1.0);return;}
        float z=log(distanceAt(vUv));float response=0.0;
        response+=max(0.0,z-log(distanceAt(vUv+vec2(texel.x,0.0))));
        response+=max(0.0,z-log(distanceAt(vUv-vec2(texel.x,0.0))));
        response+=max(0.0,z-log(distanceAt(vUv+vec2(0.0,texel.y))));
        response+=max(0.0,z-log(distanceAt(vUv-vec2(0.0,texel.y))));
        gl_FragColor=vec4(color.rgb*max(.65,exp(-response*12.0)),1.0);
      }`});
    this.screen.add(new THREE.Mesh(new THREE.PlaneGeometry(2,2),this.depthMaterial));
    this.loop=this.loop.bind(this);this.animation=requestAnimationFrame(this.loop);
    this.resize();
  }
  resize(){
    const w=this.viewport.clientWidth,h=this.viewport.clientHeight;if(!w||!h)return;
    this.renderer.setSize(w,h,false);this.camera.aspect=w/h;this.camera.updateProjectionMatrix();
    const ratio=this.renderer.getPixelRatio();
    this.target.setSize(Math.round(w*ratio),Math.round(h*ratio));
    this.depthMaterial.uniforms.texel.value.set(1.5/w,1.5/h);
    this.materials[0].uniforms.projectionScale.value=h*ratio/(2*Math.tan(THREE.MathUtils.degToRad(this.camera.fov/2)));
    this.dirty=true;
  }
  key(e){
    if(e.target!==this.viewport)return;
    const direction=this.camera.position.clone().sub(this.controls.target);
    if(e.key==='Escape'){this.viewport.blur();return;}
    if(['+','=','-'].includes(e.key)){direction.multiplyScalar(e.key==='-'?1.15:.87);this.camera.position.copy(this.controls.target).add(direction);}
    else if(e.key.toLowerCase()==='r')this.reset();
    else if(e.key.startsWith('Arrow')){
      const amount=direction.length()*.035;
      const right=new THREE.Vector3().setFromMatrixColumn(this.camera.matrix,0).multiplyScalar(amount);
      const up=new THREE.Vector3().setFromMatrixColumn(this.camera.matrix,1).multiplyScalar(amount);
      const shift=e.key==='ArrowLeft'?right.negate():e.key==='ArrowRight'?right:e.key==='ArrowUp'?up:up.negate();
      this.camera.position.add(shift);this.controls.target.add(shift);
    }else return;
    e.preventDefault();this.controls.update();this.dirty=true;
  }
  showError(message,retry){const box=$('viewer-message');box.replaceChildren();box.hidden=false;box.className='viewer-message error';const p=document.createElement('p');p.textContent=message;box.append(p);if(retry){const b=document.createElement('button');b.textContent='Try again';b.onclick=retry;box.append(b);}}
  resetWorker(){
    this.worker?.terminate();
    for(const job of this.jobs.values())job.reject(new DOMException('Map changed','AbortError'));
    this.jobs.clear();
    this.worker=new Worker(new URL('./decode-worker.js?v=fixed-1',import.meta.url),{type:'module'});
    this.worker.onmessage=({data})=>{const job=this.jobs.get(data.id);if(!job)return;this.jobs.delete(data.id);data.error?job.reject(new Error(data.error)):job.resolve(new Float32Array(data.positions));};
    this.worker.onerror=()=>{for(const job of this.jobs.values())job.reject(new Error('Map decoder could not start'));this.jobs.clear();};
  }
  decode(job){return new Promise((resolve,reject)=>{const id=++this.jobId;this.jobs.set(id,{resolve,reject});this.worker.postMessage({...job,id,center:this.center});});}
  geometry(positions){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(positions,3));g.computeBoundingSphere();return g;}
  clear(){
    for(const tile of this.tiles){this.scene.remove(tile.object);tile.object.geometry.dispose();}
    this.tiles=[];this.loadedPoints=0;
    if(this.route){this.overlay.remove(this.route);this.route.traverse(o=>{o.geometry?.dispose();if(o.material){o.material.map?.dispose();o.material.dispose();}});this.route=null;}
  }
  async load(site,{height=2,camera=null,base='maps'}={}){
    const generation=++this.generation;this.abort?.abort();this.abort=new AbortController();this.clear();this.resetWorker();this.site=site;this.base=base;this.meta=null;
    const box=$('viewer-message');box.hidden=false;box.className='viewer-message';box.innerHTML='<span class="loading-ring"></span><span>Loading map\u2026</span>';
    $('map-fallback').hidden=base!=='maps';if(base==='maps'){$('map-fallback').src=`./maps/${site.id}/thumbnail.webp?v=default2`;$('map-fallback').alt=`Top-down preview of Site ${site.site} and its estimated route`;}
    try{
      const responses=await Promise.all([fetch(`./${base}/${site.id}/metadata.json`,{signal:this.abort.signal}),fetch(`./${base}/${site.id}/trajectory.json`,{signal:this.abort.signal})]);
      if(responses.some(r=>!r.ok))throw new Error('Map information could not be loaded.');
      const [meta,track]=await Promise.all(responses.map(r=>r.json()));if(generation!==this.generation)return;
      this.meta=meta;this.center=meta.min.map((v,i)=>(v+meta.max[i])/2);

      const kept=track.positions.filter(Boolean);
      const tx=meta.sizeM?[meta.min[0],meta.max[0]]:kept.map(p=>p[0]),ty=meta.sizeM?[meta.min[1],meta.max[1]]:kept.map(p=>p[1]);
      this.routeBounds={min:[Math.min(...tx),Math.min(...ty)],max:[Math.max(...tx),Math.max(...ty)]};
      const spanX=this.routeBounds.max[0]-this.routeBounds.min[0],spanY=this.routeBounds.max[1]-this.routeBounds.min[1];
      this.radius=meta.sizeM?meta.sizeM*.6:Math.max(spanX,spanY,12);this.controls.maxDistance=Math.max(500,this.radius*6);
      for(const m of this.materials){m.uniforms.centerZ.value=this.center[2];m.uniforms.pointSize.value=meta.pointSizeM??.05;}
      this.addRoute(track);this.setHeight(height);this.reset();
      if(Array.isArray(camera)&&camera.length===6&&camera.every(Number.isFinite)&&camera.every(v=>Math.abs(v)<10000)){
        this.camera.position.fromArray(camera,0);this.controls.target.fromArray(camera,3);this.controls.update();
      }


      const top=meta.heightMax??4;const queue=meta.tiles.filter(t=>t.min[2]<=top).sort((a,b)=>{
        const distance=t=>Math.hypot((t.min[0]+t.max[0])/2-this.center[0]-this.controls.target.x,(t.min[1]+t.max[1])/2-this.center[1]-this.controls.target.y);
        return distance(a)-distance(b);
      });
      let cursor=0,done=0,failed=false;
      const consume=async()=>{
        while(cursor<queue.length&&!failed&&generation===this.generation){
          const tile=queue[cursor++];
          try{
            const positions=await this.decode({kind:'tile',url:`./${base}/${site.id}/${tile.id}-full.bin.gz`,count:tile.count,origin:tile.origin,maxHeight:top});
            if(generation!==this.generation||failed)return;
            if(positions.length){const object=new THREE.Points(this.geometry(positions),this.materials[0]);this.scene.add(object);this.tiles.push({object});this.loadedPoints+=positions.length/3;}
            done++;$('map-fallback').hidden=true;
            box.querySelector('span:last-child').textContent=`Loading full-resolution map\u2026 ${Math.round(done/queue.length*100)}%`;
            this.dirty=true;
          }catch(error){failed=true;throw error;}
        }
      };
      await Promise.all([consume(),consume(),consume()]);if(generation!==this.generation)return;
      box.hidden=true;this.dirty=true;
      this.onReady?.(meta);
    }catch(error){if(generation!==this.generation||error.name==='AbortError')return;this.showError(`${error.message} You can still browse the field media or download the dataset.`,()=>this.load(site,{height,camera}));}
  }
  reset(){if(!this.meta)return;const b=this.routeBounds;const target=new THREE.Vector3((b.min[0]+b.max[0])/2-this.center[0],(b.min[1]+b.max[1])/2-this.center[1],-this.center[2]+1);
    const distance=this.radius/Math.min(1,this.camera.aspect)*1.4;
    this.controls.target.copy(target);this.camera.position.copy(target).add(new THREE.Vector3(distance*.35,-distance*.75,distance*.72));this.controls.update();this.dirty=true;
  }
  setHeight(value,{syncNumber=true}={}){if(!this.meta)return;const min=this.meta.heightMin??Math.floor(this.meta.min[2]*10)/10,max=this.meta.heightMax??4;this.cutoff=Math.max(min,Math.min(max,Number.isFinite(Number(value))?Number(value):2));
    for(const id of ['height-cutoff','height-number']){const e=$(id);e.min=min;e.max=max;if(id!=='height-number'||syncNumber||Number(value)!==this.cutoff)e.value=this.cutoff.toFixed(1);}
    const low=Math.floor(this.meta.heightMin??this.meta.min[2]);const high=max;
    for(const m of this.materials){m.uniforms.cutoff.value=this.cutoff;m.uniforms.colorMin.value=low;m.uniforms.colorMax.value=high;}
    $('legend-top').textContent=`${high} m`;$('legend-bottom').textContent=`${low} m`;
    $('legend-middle').textContent=`${((low+high)/2).toFixed(1)} m`;
    $('height-scale').setAttribute('aria-label',`Height colour scale: blue at ${low} metres to red at ${high} metres, relative to sequence origin. Independent of canopy cutoff.`);this.dirty=true;
  }
  addRoute(track){
    this.route=new THREE.Group();const normal=[],flagged=[];
    for(let i=1;i<track.positions.length;i++){

      if(!track.positions[i]||!track.positions[i-1])continue;
      const arr=track.flags[i]||track.flags[i-1]?flagged:normal;
      for(const p of [track.positions[i-1],track.positions[i]])arr.push(...p.map((v,j)=>v-this.center[j]));
    }
    const routeGeometry=new LineSegmentsGeometry().setPositions(normal);
    const good=new LineSegments2(routeGeometry,new LineMaterial({color:0xffffff,linewidth:1.9,depthTest:false,depthWrite:false,transparent:true,opacity:1}));good.renderOrder=10;this.route.add(good);
    if(flagged.length){const bad=new LineSegments2(new LineSegmentsGeometry().setPositions(flagged),new LineMaterial({color:0xffffff,linewidth:1.9,dashed:true,dashSize:.23,gapSize:.13,depthTest:false,depthWrite:false,transparent:true,opacity:1}));bad.computeLineDistances();bad.renderOrder=11;this.route.add(bad);}
    for(const [i,color,ring] of [[0,'#ffffff',true],[track.positions.length-1,'#ffffff',false]]){
      if(!track.positions[i])continue;
      const canvas=document.createElement('canvas');canvas.width=64;canvas.height=64;const ctx=canvas.getContext('2d');ctx.beginPath();ctx.arc(32,32,20,0,Math.PI*2);ctx.lineWidth=6;ctx.strokeStyle='#14281e';ctx.stroke();ctx.strokeStyle=color;ctx.fillStyle=color;ring?ctx.stroke():ctx.fill();
      const texture=new THREE.CanvasTexture(canvas);const material=new THREE.SpriteMaterial({map:texture,depthTest:false,sizeAttenuation:false});const sprite=new THREE.Sprite(material);sprite.position.fromArray(track.positions[i].map((v,j)=>v-this.center[j]));sprite.scale.set(.022,.022,1);sprite.renderOrder=12;this.route.add(sprite);
    }
    this.overlay.add(this.route);
  }
  state(){return {site:this.site?.site,height:this.cutoff,camera:[...this.camera.position.toArray(),...this.controls.target.toArray()].map(v=>Math.round(v*1000)/1000)};}
  render(){
    this.renderer.setRenderTarget(this.target);this.renderer.render(this.scene,this.camera);
    this.renderer.setRenderTarget(null);this.renderer.render(this.screen,this.screenCamera);
    this.renderer.autoClear=false;this.renderer.clearDepth();this.renderer.render(this.overlay,this.camera);this.renderer.autoClear=true;
  }
  loop(){this.animation=requestAnimationFrame(this.loop);if(document.hidden)return;if(this.active)this.controls.update();if(this.dirty){this.render();this.dirty=false;}}
}
