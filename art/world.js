import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
let stop=null;
export function dispose(){if(stop){stop();stop=null;}}
export async function mount(container,kind){
 dispose();let renderer;
 try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:'high-performance'});}catch(e){throw Error('WebGL недоступен на этом устройстве');}
 const scene=new THREE.Scene(),camera=new THREE.OrthographicCamera(-5,5,4,-4,.1,80);
 camera.position.set(9,9.3,11.4);camera.lookAt(0,.5,0);
 renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.8));renderer.setClearColor(0,0);renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.02;renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
 let pmrem=new THREE.PMREMGenerator(renderer),room=new RoomEnvironment();let env=pmrem.fromScene(room,.05);scene.environment=env.texture;scene.environmentIntensity=.58;room.dispose();
 scene.add(new THREE.HemisphereLight(0xdcd5ff,0x293734,1.4));
 const key=new THREE.DirectionalLight(0xcfdfff,3.8);key.position.set(-5,9,6);key.castShadow=true;key.shadow.mapSize.set(1024,1024);key.shadow.camera.left=-6;key.shadow.camera.right=6;key.shadow.camera.top=6;key.shadow.camera.bottom=-6;key.shadow.bias=-.00015;key.shadow.normalBias=.02;scene.add(key);
 const rim=new THREE.DirectionalLight(kind==='cloud'?0xaa63ff:0x79f0c1,2.1);rim.position.set(2,5,-7);scene.add(rim);
 const warm=new THREE.PointLight(0xffbb60,16,5,2);warm.position.set(-1,2,1.8);scene.add(warm);
 const controls=new OrbitControls(camera,renderer.domElement);controls.target.set(0,.45,0);controls.enableDamping=true;controls.dampingFactor=.075;controls.minZoom=.65;controls.maxZoom=2.5;controls.minPolarAngle=.25;controls.maxPolarAngle=Math.PI*.49;controls.enablePan=false;controls.update();
 let model,frame=0,dead=false,observer;
 const resize=()=>{let w=container.clientWidth,h=container.clientHeight||300,ratio=w/h;camera.left=-4.5*ratio;camera.right=4.5*ratio;camera.top=4.5;camera.bottom=-4.5;camera.updateProjectionMatrix();renderer.setSize(w,h,false);};
 stop=()=>{dead=true;cancelAnimationFrame(frame);observer?.disconnect();controls.dispose();if(model)model.traverse(o=>{if(o.isMesh){o.geometry?.dispose();(Array.isArray(o.material)?o.material:[o.material]).forEach(m=>m?.dispose())}});env.dispose();pmrem.dispose();renderer.dispose();renderer.domElement.remove();};
 try{const asset=await new GLTFLoader().loadAsync('/assets/'+kind+'.glb');if(dead)return;model=asset.scene;model.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;}});scene.add(model);container.replaceChildren(renderer.domElement);renderer.domElement.style.width='100%';renderer.domElement.style.height='100%';renderer.domElement.style.touchAction='none';renderer.domElement.setAttribute('aria-label','Интерактивная 3D-модель острова, вращайте мышью');observer=new ResizeObserver(resize);observer.observe(container);resize();function loop(){if(dead)return;frame=requestAnimationFrame(loop);controls.update();renderer.render(scene,camera)}loop();}catch(e){dispose();throw e}
}
