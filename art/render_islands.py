import bpy, math, random, os
from mathutils import Vector
from math import sin,cos,pi
out=os.path.dirname(os.path.abspath(__file__))
random.seed(8)
def material(name,col,metal=0,rough=.4,em=0):
 m=bpy.data.materials.new(name);m.diffuse_color=(*col,1);m.use_nodes=True
 p=m.node_tree.nodes.get('Principled BSDF');p.inputs['Base Color'].default_value=(*col,1);p.inputs['Metallic'].default_value=metal;p.inputs['Roughness'].default_value=rough
 if em: p.inputs['Emission Color'].default_value=(*col,1);p.inputs['Emission Strength'].default_value=em
 return m
def shade(o):
 for p in o.data.polygons:p.use_smooth=True
 return o
def cube(n,pos,dim,m,bev=.1,rot=0):
 bpy.ops.mesh.primitive_cube_add(size=1,location=pos);o=bpy.context.object;o.name=n;o.dimensions=dim;bpy.ops.object.transform_apply(location=False,rotation=False,scale=True);o.rotation_euler[2]=rot;o.data.materials.append(m)
 if bev: b=o.modifiers.new('Soft manufactured edge','BEVEL');b.width=bev;b.segments=4;o.modifiers.new('Weighted normals','WEIGHTED_NORMAL')
 return o
def sphere(n,pos,scale,m,segments=20,rings=12):
 bpy.ops.mesh.primitive_uv_sphere_add(segments=segments,ring_count=rings,location=pos);o=bpy.context.object;o.name=n;o.scale=scale;o.data.materials.append(m);return shade(o)
def cyl(n,pos,r,d,m,rot=None):
 bpy.ops.mesh.primitive_cylinder_add(vertices=32,radius=r,depth=d,location=pos);o=bpy.context.object;o.name=n;o.data.materials.append(m)
 if rot:o.rotation_euler=rot
 b=o.modifiers.new('Rounded edge','BEVEL');b.width=min(.045,d*.15,r*.15);b.segments=3;o.modifiers.new('Weighted normals','WEIGHTED_NORMAL');return shade(o)
def line(n,coords,r,m):
 c=bpy.data.curves.new(n,'CURVE');c.dimensions='3D';c.resolution_u=16;c.bevel_depth=r;c.bevel_resolution=4;s=c.splines.new('BEZIER');s.bezier_points.add(len(coords)-1)
 for bp,co in zip(s.bezier_points,coords):bp.co=co;bp.handle_left_type='AUTO';bp.handle_right_type='AUTO'
 o=bpy.data.objects.new(n,c);bpy.context.collection.objects.link(o);o.data.materials.append(m);return o
def area(n,pos,power,color,size,target=(0,0,.8)):
 l=bpy.data.lights.new(n,'AREA');l.energy=power;l.color=color;l.shape='DISK';l.size=size;o=bpy.data.objects.new(n,l);bpy.context.collection.objects.link(o);o.location=pos;o.rotation_euler=(Vector(target)-o.location).to_track_quat('-Z','Y').to_euler()
def point(n,pos,power,color):
 l=bpy.data.lights.new(n,'POINT');l.energy=power;l.color=color;l.shadow_soft_size=.35;o=bpy.data.objects.new(n,l);bpy.context.collection.objects.link(o);o.location=pos
def arc(n,r1,r2,z0,z1,a0,a1,mat):
 seg=48;verts=[]
 for r,z in ((r1,z0),(r2,z0),(r2,z1),(r1,z1)):
  for i in range(seg+1):
   a=a0+(a1-a0)*i/seg;verts.append((r*cos(a),r*sin(a),z))
 faces=[];k=seg+1
 for j in range(4):
  for i in range(seg):faces.append((j*k+i,j*k+i+1,((j+1)%4)*k+i+1,((j+1)%4)*k+i))
 faces.extend([(0,k,2*k,3*k),(seg,2*k-1,3*k-1,4*k-1)])
 mesh=bpy.data.meshes.new(n);mesh.from_pydata(verts,[],faces);mesh.update();o=bpy.data.objects.new(n,mesh);bpy.context.collection.objects.link(o);o.data.materials.append(mat)
 b=o.modifiers.new('Soft curve','BEVEL');b.width=.045;b.segments=4;o.modifiers.new('Weighted normals','WEIGHTED_NORMAL');return o
def make(kind):
 bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
 for m in bpy.data.materials:
  if m.users==0:bpy.data.materials.remove(m)
 cloud=kind=='cloud'
 base=material('Graphite ceramic',(0.026,.028,.075) if cloud else (.018,.053,.048),.3,.24)
 floor=material('Satin platform',(.16,.095,.34) if cloud else (.045,.245,.21),.08,.32)
 trim=material('Illuminated perimeter',(.44,.19,1) if cloud else (.04,.82,.59),.2,.26,1.3)
 cream=material('Porcelain',(.68,.62,.86) if cloud else (.87,.78,.62),.1,.31)
 desk=material('Desk finish',(.45,.32,.69) if cloud else (.42,.24,.115),.12,.34)
 screen=material('Obsidian display',(.015,.021,.045),.35,.2)
 screen2=material('Idle screen tint',(.044,.075,.14),.12,.25)
 light=material('Warm light',(.96,.54,.11),0,.28,2)
 glass=material('Frosted lavender glass',(.55,.32,.96),.07,.26,.23)
 dark=material('Dark accents',(.045,.047,.085),.25,.25)
 leaves=[material('Soft foliage '+str(i),c,0,.5) for i,c in enumerate([(.22,.085,.57),(.36,.16,.75),(.57,.31,.89),(.19,.08,.42)] if cloud else [(.09,.36,.19),(.17,.55,.31),(.28,.71,.44),(.07,.25,.16)])]
 stone=material('Basalt pebble',(.23,.18,.38) if cloud else (.2,.29,.26),.05,.44)
 trunk=material('Bark',(.29,.145,.12),0,.54)
 def bonsai(x,y,scale=1):
  z=.18
  cyl('Planter',(x,y,z+.08),.5*scale,.18,stone)
  line('Sculptural trunk',[(x,y,z),(x-.12*scale,y+.06*scale,z+.49*scale),(x+.12*scale,y+.10*scale,z+1.05*scale),(x+.18*scale,y,z+1.48*scale)],.105*scale,trunk)
  for ox,oy,oz,r in [(-.45,0,1.1,.5),(.38,.04,1.45,.56),(0,.2,1.85,.52),(-.43,.2,1.58,.44),(.55,.18,1.15,.42)]:
   line('Branch',[(x,y,z+.65*scale),(x+ox*.55*scale,y+oy*.5*scale,z+oz*.8*scale),(x+ox*scale,y+oy*scale,z+oz*scale)],.058*scale,trunk)
   for j in range(4):
    a=j*pi/2
    sphere('Foliage',(x+(ox+.19*cos(a))*scale,y+(oy+.18*sin(a))*scale,z+(oz+random.uniform(-.05,.12))*scale),(r*.85*scale,r*.69*scale,r*.52*scale),leaves[j])
 def bush(x,y,s=.2):
  for j in range(5):
   a=j*2*pi/5;sphere('Tiny succulent',(x+.16*cos(a)*s/.2,y+.16*sin(a)*s/.2,.21+s*.5),(s,s*.7,s*.75),leaves[j%4])
 def rock(x,y,s=.2):
  o=sphere('Pebble',(x,y,.18+s*.35),(s,s*.75,s*.48),stone,16,8);o.rotation_euler[2]=random.random()*pi
 def beacon(x,y):
  cyl('Lamp pedestal',(x,y,.22),.16,.065,base);cyl('Lamp stem',(x,y,.36),.035,.25,dark);sphere('Warm lantern',(x,y,.52),(.095,.095,.11),light);point('Lantern light',(x,y,.50),6,(1,.56,.14))
 def books(x,y,z):
  for i,m in enumerate([cream,trim,desk]):
   cube('Book',(x,y,z+i*.065),(.35,.25,.06),m,.024,rot=.09*i)
 def monitor(x,y,z,w=1.6):
  cube('Screen body',(x,y,z),(w,.14,w*.57),dark,.07)
  cube('Glass surface',(x,y-.077,z),(w-.12,.021,w*.57-.12),screen,.05)
  # Decorative glow on glass, not a performance graph
  cube('Stand',(x,y,z-w*.36),(.12,.13,w*.25),dark,.035);cube('Stand base',(x,y-.08,z-w*.47),(.47,.32,.08),cream,.035)
 def keyboard(x,y,z):
  cube('Keyboard case',(x,y,z),(.88,.34,.07),dark,.05)
  for i in range(10):
   for j in range(3):
    cube('Key',(x-.355+i*.079,y-.1+j*.088,z+.05),(.059,.063,.029),cream,.012)
 def chair(x,y,z):
  cyl('Chair support',(x,y,z+.28),.08,.34,dark)
  for j in range(5):
   a=j*2*pi/5;line('Chair leg',[(x,y,z+.11),(x+.27*cos(a),y+.27*sin(a),z+.06)],.04,dark);sphere('Wheel',(x+.27*cos(a),y+.27*sin(a),z+.055),(.06,.06,.06),dark)
  cube('Seat',(x,y,z+.48),(.62,.57,.17),cream,.13)
  cube('Back',(x,y-.28,z+.79),(.62,.15,.57),cream,.13)
 # Square layered floating plinth with rounded edges, inset island floor
 cube('Base',(0,0,-.52),(6.45,6.45,.67),base,.3)
 cube('Neon edge',(0,0,-.245),(6.5,6.5,.075),trim,.31)
 cube('Upper shell',(0,0,-.15),(6.48,6.48,.21),base,.29)
 cube('Floor',(0,0,.04),(6.20,6.20,.24),floor,.27)
 tile=material('Inset path',(.19,.12,.35) if cloud else (.075,.3,.25),.1,.5)
 cube('Work zone',(0,.05,.176),(4.34,3.8,.019),tile,.18)
 for x,y,s in [(-2.6,-2.62,.25),(-2.23,-2.76,.18),(2.62,-2.48,.20),(2.32,2.52,.27),(-2.65,.78,.24),(2.72,.38,.19),(-1.35,2.75,.22),(1.6,-2.7,.18)]:rock(x,y,s);bush(x+.2,y+.12,s*.8)
 for x,y in [(-2.6,-1.7),(2.6,-1.75),(2.67,1.65),(-2.6,1.55)]:beacon(x,y)
 if cloud:
  bonsai(2.07,1.9,1.05)
  # Server tower with frosted glass accent cloud sculpture
  for i in range(3):
   cube('Server module',(-2.0,1.65,.4+i*.34),(1.40,1.12,.30),desk,.12)
   for j in range(3):cube('Server grille',(-2.20+j*.20,1.07,.38+i*.34),(.13,.027,.04),dark,.015)
   cube('Status light decorative',(-1.48,1.07,.39+i*.34),(.06,.027,.035),trim,.012)
  cyl('Cloud pedestal',(-2,1.65,1.42),.46,.17,cream)
  for loc,sc in [((-2,1.65,1.83),(.78,.45,.34)),((-2.35,1.64,1.95),(.43,.45,.43)),((-1.94,1.65,2.18),(.55,.47,.54)),((-1.53,1.66,1.93),(.44,.40,.39))]:sphere('Cloud sculpture',loc,sc,glass,32,20)
  point('Cloud violet glow',(-2,1.5,2.04),23,(.52,.27,1))
  # round arc-shaped command console: open toward front
  arc('Curved console base',.72,1.49,.18,.90,0,pi,desk)
  arc('Ceramic curved desktop',.61,1.61,.91,1.03,-.05,pi+.05,cream)
  # curved screen represented by three panels arranged in a panorama
  monitor(0,1.24,1.66,1.71)
  for x,rot in [(-1.05,-.27),(1.05,.27)]:
   o=cube('Panoramic side screen',(x,1.1,1.60),(.68,.13,.81),dark,.07,rot);o=cube('Dark glass',(x,1.01,1.60),(.59,.024,.72),screen,.05,rot)
  keyboard(0,.68,1.055);books(-1.27,.50,1.05);cyl('Cup',(1.33,.45,1.14),.10,.20,glass)
  # named Dot mascot. This is a static avatar, not a telemetry state.
  x,y=0,-1.45
  sphere('Mascot hover shadow',(x,y,.23),(.39,.30,.03),base)
  body=cube('Dot body',(x,y,.66),(.61,.43,.63),cream,.18);cube('Dot head',(x,y,1.07),(.90,.59,.65),cream,.24)
  cube('Dark visor',(x,y-.31,1.08),(.72,.055,.44),screen,.15)
  for ex in [-.15,.15]:cube('Digital eye',(x+ex,y-.344,1.10),(.074,.022,.14),trim,.035)
  cube('Head accent',(x,y,1.42),(.18,.14,.085),trim,.04)
  sphere('L hand',(x-.40,y,.7),(.13,.14,.18),cream);sphere('R hand',(x+.40,y,.7),(.13,.14,.18),cream)
  cube('Chest accent',(x,y-.22,.65),(.20,.045,.045),trim,.02)
 else:
  bonsai(-2.05,1.65,1.08)
  # Open studio screen panels and bookshelf
  cube('Oak bookcase',(2.10,2.02,.92),(1.33,.60,1.45),desk,.10)
  for z in [.47,.95,1.42]:cube('Shelf',(2.10,1.67,z),(1.18,.59,.075),cream,.035)
  for j in range(7):
   color=[trim,cream,desk,dark][j%4];cube('Spines',(1.62+j*.153,1.64,1.15),(.125,.33,.32+random.uniform(-.05,.08)),color,.025)
  for j in range(4):cube('Books',(1.72+j*.22,1.65,.65),(.19,.34,.28),[cream,desk,trim,dark][j],.023)
  bush(2.1,1.96,.28)
  # studio workspace with rounded walnut desk, actual laptop, external monitor and peripherals
  cube('Desk top',(0,.7,1.03),(3.1,1.50,.17),desk,.15)
  for x in [-1.22,1.22]:
   for y in [.18,1.21]:cube('Desk leg',(x,y,.59),(.14,.14,.77),cream,.04)
  monitor(-.53,1.23,1.71,1.63)
  cube('Laptop base',(.77,.49,1.16),(1.04,.69,.085),cream,.07)
  lap=cube('Laptop display',(.77,.80,1.48),(1.04,.075,.67),dark,.06);lap.rotation_euler[0]=-.17
  lap2=cube('Laptop glass',(.77,.755,1.48),(.91,.018,.54),screen2,.04);lap2.rotation_euler[0]=-.17
  for j in range(7):
   for k in range(3):cube('Laptop key',(.43+j*.10,.53+k*.078,1.21),(.075,.052,.025),dark,.011)
  cube('Trackpad',(.77,.30,1.209),(.36,.19,.012),desk,.025)
  keyboard(-.60,.31,1.17);sphere('Mouse',(-1.22,.31,1.19),(.13,.20,.09),cream)
  chair(-.65,-.65,.18)
  # warm task lamp in studio
  cyl('Desk lamp base',(1.31,1.1,1.17),.20,.07,cream)
  line('Lamp arc',[(1.31,1.1,1.20),(1.31,1.1,1.86),(1.03,.86,2.04)],.044,cream)
  sphere('Desk lamp globe',(1.03,.86,2.02),(.22,.22,.21),light,32,20);point('Desk lamp glow',(1.03,.86,1.96),32,(1,.6,.24))
  books(-1.31,.91,1.15)
  # soft pouf & little plant
  cube('Pouf',(1.84,-1.28,.43),(.79,.76,.53),cream,.19);cyl('Plant pot',(2.45,.12,.36),.26,.39,cream);bush(2.45,.12,.26)
 # Render setup
 scene=bpy.context.scene
 world=bpy.data.worlds.new('Studio world');world.use_nodes=True;world.node_tree.nodes['Background'].inputs[0].default_value=(.18,.20,.32,1);world.node_tree.nodes['Background'].inputs[1].default_value=.35;scene.world=world
 area('Key',(-5,-6,9),850 if cloud else 1000,(.82,.88,1),5);area('Soft fill',(5,-1,6),500 if cloud else 650,(.58,.44,1) if cloud else (.52,.88,.86),4);area('Rim',(0,6,6),1050,(.76,.38,1) if cloud else (.38,.87,.64),4)
 camd=bpy.data.cameras.new('Orthographic camera');cam=bpy.data.objects.new('Orthographic camera',camd);bpy.context.collection.objects.link(cam);cam.location=(9.0,-11.4,9.3);cam.rotation_euler=(Vector((0,0,.50))-cam.location).to_track_quat('-Z','Y').to_euler();camd.type='ORTHO';camd.ortho_scale=10.4;scene.camera=cam
 scene.render.engine='CYCLES';scene.cycles.samples=160;scene.cycles.use_denoising=False;scene.render.resolution_x=760;scene.render.resolution_y=630;scene.render.resolution_percentage=100;scene.render.film_transparent=True
 scene.view_settings.view_transform='AgX';scene.view_settings.look='AgX - Medium High Contrast';scene.render.image_settings.file_format='PNG';scene.render.filepath=os.path.join(out,kind+'.png')
 bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out,kind+'.blend'))
 bpy.ops.export_scene.gltf(filepath=os.path.join(out,kind+'.glb'),export_format='GLB',export_cameras=False,export_lights=False)
 bpy.ops.render.render(write_still=True)
 print('RENDERED',kind,flush=True)
for k in ['mac','cloud']:make(k)
