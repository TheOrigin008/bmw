"""E36 coupe, metres. Run in a separate background Blender process."""
import bpy as b, math, os, sys, bmesh
from math import sin,cos,pi,sqrt
from mathutils import Vector
from pathlib import Path
out=Path(__file__).parent
b.ops.wm.read_factory_settings(use_empty=True)
sc=b.context.scene
sc.unit_settings.system='METRIC'
sc.unit_settings.length_unit='MILLIMETERS'
def collection(name):
    c=b.data.collections.new(name)
    sc.collection.children.link(c)
    return c
body,top,glass,bump,lights,trim,acc,inside,studio=[collection(x) for x in ['01  ·  Sheet metal','02  ·  Roof and pillars','03  ·  Glazing','04  ·  M aerodynamics','05  ·  Lighting','06  ·  Shadowline','07  ·  Hardware','08  ·  Cabin','90  ·  Studio']]
def mat(name,color,metal=0,rough=.4,coat=0):
    m=b.data.materials.new(name);m.use_nodes=True
    v=tuple((int(color[i:i+2],16)/255)**2.2 for i in [0,2,4])+(1,)
    m.diffuse_color=v
    n=m.node_tree.nodes.get('Principled BSDF')
    for k,a in [('Base Color',v),('Metallic',metal),('Roughness',rough),('Coat Weight',coat),('Coat Roughness',.23)]:n.inputs[k].default_value=a
    return m
paint=mat('Graphite • metallic','65656b',.44,.43,.21)
edge=mat('Seam','101114',0,.6)
black=mat('Black satin','232327',.14,.36)
gasket=mat('Rubber','141419',0,.61)
window=mat('Smoked glass','202027',.0,.38,.015)
window.node_tree.nodes.get('Principled BSDF').inputs['Specular IOR Level'].default_value=.016
window.node_tree.nodes.get('Principled BSDF').inputs['Coat Weight'].default_value=.002
cover=mat('Headlight glazing','7b7b82',.16,.22,.11)
nt=cover.node_tree
mix=nt.nodes.new('ShaderNodeMixShader')
mix.inputs[0].default_value=.29
nt.links.new(nt.nodes.new('ShaderNodeBsdfTransparent').outputs[0],mix.inputs[1])
nt.links.new(nt.nodes.get('Principled BSDF').outputs[0],mix.inputs[2])
nt.links.new(mix.outputs[0],nt.nodes.get('Material Output').inputs[0])
chrome=mat('Brightwork','d7dbde',.88,.23)
alloy=mat('Forged aluminium','a0a0a4',.72,.38)
rim=mat('Turned lip','ccccce',.76,.24)
tyre=mat('Tyre','212124',0,.66)
lens=mat('Fluted glass','56565b',.32,.36,.15)
clear=mat('Clear indicator','a4a4ab',.23,.33,.23)
red=mat('Ruby','8f1013',.24,.23,.55)
red2=mat('Stop','b11a15',.27,.26,.45)
white=mat('Porcelain','f3f4f4',.2,.3)
blue=mat('Bavaria','2287c9',.28,.27)
navy=mat('Motorsport blue','213974',.2,.3)
def mesh(name,verts,faces,m,c,orient=None,bevel=0,smooth=False):
    data=b.data.meshes.new(name)
    data.from_pydata(verts,[],faces);data.update()
    ob=b.data.objects.new(name,data);c.objects.link(ob)
    data.materials.append(m)
    if orient and data.polygons:
        avg=sum((p.normal*p.area for p in data.polygons),Vector())
        if avg.dot(Vector(orient))<0:data.flip_normals()
    if smooth:
        for p in data.polygons:p.use_smooth=True
    if bevel:
        mod=ob.modifiers.new('Edge radius','BEVEL');mod.width=bevel;mod.segments=2;mod.harden_normals=True
        ob.modifiers.new('Weighted normals','WEIGHTED_NORMAL')
    return ob
def grid(name,rows,m=paint,c=body,normal=(0,0,1),bevel=0,smooth=True):
    w=len(rows[0]);f=[]
    for i in range(len(rows)-1):
        for j in range(w-1):
            k=i*w+j;f.append((k,k+1,k+w+1,k+w))
    return mesh(name,sum(rows,[]),f,m,c,normal,bevel,smooth)
def box(name,loc,dims,m,c,r=0,rot=(0,0,0)):
    x,y,z=[a/2 for a in dims]
    ob=mesh(name,[(a*x,d*y,e*z) for e in [-1,1] for a,d in [(-1,-1),(1,-1),(1,1),(-1,1)]],[(3,2,1,0),(4,5,6,7)]+[(i,(i+1)%4,(i+1)%4+4,i+4) for i in range(4)],m,c,bevel=r)
    ob.location=loc;ob.rotation_euler=rot;return ob
def path(name,pts,r,m,c,cycle=False):
    d=b.data.curves.new(name,'CURVE');d.dimensions='3D';d.bevel_depth=r;d.bevel_resolution=1;d.use_fill_caps=True
    a=d.splines.new('POLY');a.points.add(len(pts)-1);a.use_cyclic_u=cycle
    for p,v in zip(a.points,pts):p.co=(*v,1)
    ob=b.data.objects.new(name,d);c.objects.link(ob);d.materials.append(m);return ob
def disc(name,pos,r,depth,m,c,axis=(0,1,0),n=20):
    vv=[(r*cos(2*pi*i/n),r*sin(2*pi*i/n),z) for z in [-depth/2,depth/2] for i in range(n)]
    obj=mesh(name,vv,[tuple(reversed(range(n))),tuple(range(n,n*2))]+[(i,(i+1)%n,n+(i+1)%n,n+i) for i in range(n)],m,c)
    obj.location=pos;obj.rotation_mode='QUATERNION';obj.rotation_quaternion=Vector(axis).to_track_quat('Z','Y')
    for p in list(obj.data.polygons)[2:]:p.use_smooth=True
    return obj
def lerp(a,d,t):return a+(d-a)*t
def curve(tab,x):
    for (a,y),(d,z) in zip(tab,tab[1:]):
        if x<=d:return lerp(y,z,max(0,(x-a)/(d-a)))
    return tab[-1][1]
def height(x):return curve([(-2.063,.767),(-1.98,.792),(-1.75,.826),(-1.32,.875),(-.78,.913),(.55,.944),(1.6,.96),(2.12,.952),(2.222,.93)],x)
def width(x):return curve([(-2.063,.722),(-1.97,.805),(-1.8,.85),(-1.35,.856),(-.82,.843),(.68,.844),(1.35,.857),(1.93,.843),(2.13,.822),(2.222,.789)],x)
def belt(x):return .499+.015*x
def shoulder(x):return height(x)-.088
def bulge(x):return min(1,max(0,(abs(x)-.85)/.22))
def flank(x,z,s,extra=0):
    h=height(x);w=width(x)
    a=curve([(.14,-.046),(.245,-.027),(.36,-.012),(belt(x),0),(shoulder(x)-.016,.002),(shoulder(x),.005),(h-.009,-.037),(h,-.072)],z)
    return (x,s*(w+a+extra),z)
def shoulderRow(x,s):
    w=width(x);h=height(x)
    return [(x,s*(w+y),h+t) for y,t in [(.002,-.104),(.005,-.088),(.003,-.079),(-.027,-.022),(-.04,-.009),(-.072,0)]]
def waist(x,s):
    return [flank(x,z,s) for z in [.208,.248,belt(x)-.042,belt(x)+.032,height(x)-.104]]
def rect(name,xs,s):
    grid(name,[waist(x,s) for x in xs],normal=(0,s,0))
def molding(xs,s):
    grid('Protective strip',[[flank(x,belt(x)+z,s,e) for z,e in [(-.036,0),(-.032,.012),(.028,.012),(.035,0)]] for x in xs],black,trim,(0,s,0))
box('Chassis',(.04,0,.209),(3.82,1.22,.094),gasket,body,.026)
box('Interior tub',(0,0,.47),(1.97,1.53,.47),black,inside,.06)
for s in [-1,1]:
    face=(0,s,0)
    for x0 in [-1.35,1.35]:
        # Concentric loops blend the lip into a rectangular edge following the body crease.
        xs=[x0+t for t in [-.432,-.432,-.432,-.432,-.432,-.432,-.432,-.326,-.217,-.108,0,.108,.217,.326,.432,.432,.432,.432,.432,.432,.432]]
        rows=[];inner=[]
        for i,x in enumerate(xs):
            a=pi+.294-(pi+.588)*i/20
            z=height(x)-.104
            if i<6 or i>14:
                j=min(i,20-i)
                z=[.208,.248,.356,belt(x)-.042,belt(x)+.032,lerp(belt(x)+.032,z,.53)][j]
            def arch(r,w):
                return (x0+r*cos(a),s*w,.322+r*sin(a))
            u=arch(.382,.858);v=flank(x,z,s)
            rows.append([arch(.342,.819),arch(.342,.863),arch(.353,.865),u,tuple(lerp(j,k,.47) for j,k in zip(u,v)),v])
            inner.append([arch(.343,.823),arch(.343,.59)])
        grid('Flared wheel arch',rows,normal=face)
        grid('Wheelhouse',inner,gasket,body,face)
    for a,d in [(-2.063,-1.782),(-.918,-.726),(-.726,.614),(.614,.918),(1.782,2.222)]:
        xx=[a,lerp(a,d,.5),d]
        if a>=-.92 and d<=.92:rect('Door skin' if d-a>1 else 'Lower fender',xx,s)
        else:
            grid('End panel',[[flank(x,z,s) for z in [belt(x)+.022,height(x)-.104]] for x in xx],normal=face)
        if abs(a)<1:molding([a+.002,*xx[1:-1],d-.002],s)
    for x0 in [-1.35,1.35]:
        for k in [-1,1]:
            if x0*k<0:molding([x0+k*t for t in [.432,.389,.327]],s)
    xs=[-2.063,-1.98,-1.93,-1.782,-1.676,-1.567,-1.458,-1.35,-1.242,-1.133,-1.024,-.918,-.78,-.726,-.36,0,.32,.614,.918,1.024,1.133,1.242,1.35,1.458,1.567,1.676,1.782,1.92,2.07,2.16,2.222]
    grid('Character line',[shoulderRow(x,s) for x in xs],normal=face)
    for x in [-.726,.614]:
        path('Door shut',waist(x,s)+shoulderRow(x,s)[1:],.0038,edge,trim)
    grid('Twisted M sill',[[ (x,s*w,z) for w,z in [(.814,.244),(.839,.238),(.848,.216),(.849+.012*t,.152),(.861,.122),(.852,.111),(.75,.122)]] for x,t in [(-1.018,0),(-.97,.3),(-.3,1),(.62,.54),(.99,.1),(1.018,0)]],paint,bump,face)
    for k in [-1,1]:
        grid('Arch closure',[[(k*(1.35+.342*cos(a)),s*.858,.322+.342*sin(a)),(k*(1.35+.377*cos(a)),s*.847,.322+.377*sin(a))] for a in [-.53,-.42,-.29]],paint,body,face)
    box('Handle inset',(.466,s*.85,.775),(.168,.018,.065),edge,trim,.009)
    box('Door latch',(.466,s*.858,.786),(.146,.019,.032),black,trim,.008)
    box('Repeater',(-.853,s*.851,.594),(.09,.016,.029),clear,lights,.007)
    box('Moulding badge',(-.638,s*.858,belt(-.638)),(.064,.008,.021),alloy,acc,.003)
    if s>0:
        box('Fuel filler gap',(1.751,.848,.751),(.181,.01,.177),edge,trim,.005)
        box('Fuel flap',(1.751,.851,.751),(.174,.012,.17),paint,body,.006)
# Hood crease and deck
def bonnet(x):
    w=width(x)-.072;h=height(x)
    k=lerp(.29,.55,(x+2.063)/1.283)
    return [(x,y,z+h) for y,z in [(-w,0),(-w+.043,.007),(-k-.023,.019),(-k,.026),(0,.036),(k,.026),(k+.023,.019),(w-.043,.007),(w,0)]]
xx=[-2.063,-1.98,-1.93,-1.782,-1.676,-1.567,-1.458,-1.35,-1.242,-1.133,-1.024,-.918,-.78]
grid('Bonnet',[bonnet(x) for x in xx])
for s in [-1,1]:path('Bonnet shut',[(x,s*(width(x)-.072),height(x)) for x in xx],.0035,edge,trim)
grid('Boot lid',[[(x,(width(x)-.072)*k,height(x)+.016*(1-k*k)) for k in [-1,-.8,0,.8,1]] for x in [1.667,1.782,1.92,2.07,2.16,2.222]])
# Upper body
roof=[(-.153,1.304,.632),(-.088,1.321,.647),(.06,1.331,.651),(.4,1.337,.652),(.747,1.332,.646),(.926,1.312,.628),(.997,1.292,.615)]
def span(x,h,w,bow=.023):
    return [(x,w*k,h+bow*(1-k*k)) for k in [-1,-.92,-.6,0,.6,.92,1]]
grid('Roof',[span(*r) for r in roof],paint,top)
for s in [-1,1]:
    face=(0,s,0)
    def pt(x,z,off=0):
        return (x,s*(width(x)-.072-.347*(z-height(x))+off),z)
    def glasspiece(name,points,m):
        pts=[pt(*p) for p in points]
        mesh(name,pts,[tuple(range(len(pts)))],m,glass,face)
        path('Window channel',pts,.011,gasket,trim,True)
    glasspiece('Door glass',[(-.69,.921),(-.17,1.254),(-.097,1.282),(.556,1.285),(.593,.953)],window)
    glasspiece('Rear vent glass',[(.634,.954),(.598,1.285),(.882,1.28),(.958,1.26),(1.386,1.029),(1.378,.989),(1.318,.966)],window)
    def panel(name,p,m=paint,c=top):
        pts=[pt(*k) for k in p]
        mesh(name,pts,[tuple(range(len(p)))],m,c,face)
    panel('B pillar',[(.593,.953),(.556,1.285),(.598,1.285),(.634,.954)],black,trim)
    panel('A pillar',[(-.78,.913),(-.153,1.304),(-.097,1.282),(-.17,1.254),(-.69,.921)])
    panel('C pillar',[(.882,1.28),(.997,1.292),(1.667,.96),(1.318,.966),(1.378,.989),(1.386,1.029),(.958,1.26)])
    grid('Cantrail',[[(x,s*w,z),pt(x,z-.003,.004),pt(x,min(z-.011,1.275))] for x,z,w in roof],paint,top,face)
    path('Drip rail',[(x,s*w,z+.001) for x,z,w in roof],.0045,black,trim)
    path('Lower window seal',[pt(x,height(x)+.004) for x in [-.78,-.69,.55,.92,1.35,1.667]],.01,black,trim)
    panel('Mirror base',[(-.669,.926,.006),(-.501,1.025,.006),(-.49,.926,.006)],black,trim)
    box('Mirror stem',(-.534,s*.83,.958),(.105,.14,.053),black,acc,.017)
    box('Mirror housing',(-.484,s*.923,.992),(.129,.182,.107),paint,acc,.039,(0,.07,s*.12))
    box('Mirror surround',(-.43,s*.928,.992),(.02,.159,.087),black,acc,.009,(0,.07,s*.12))
    box('Mirror silver',(-.419,s*.929,.992),(.007,.147,.076),chrome,acc,.003,(0,.07,s*.12))
for first,last in [((-.78,.913,width(-.78)-.072),roof[0]),((1.667,.96,width(1.667)-.072),roof[-1])]:
    def wind(t):
        x,z,w=[lerp(a,d,t) for a,d in zip(first,last)]
        return span(x,z,w,lerp(.036 if x<0 else .016,.023,t))
    grid('Windscreen',[wind(i) for i in [.048,.49,.95]],window,glass)
    for a,d in [(0,.048),(.95,1)]:grid('Ceramic band',[wind(a),wind(d)],black,trim)
    for s in [-1,1]:
        grid('Pillar radius',[[wind(t)[0 if s<0 else -1],pt(lerp(first[0],last[0],t),lerp(first[1],last[1],t),.006)] for t in [0,.5,1]],paint,top,(0,s,0))
for s in [-1,1]:
    path('Wiper',[(-.725,s*.35+y,.987-.018*abs(s*.35+y)) for y in [-.30,0,.30]],.008,black,acc)
    box('Sports seat',(.314,.363*s,.559),(.53,.473,.15),gasket,inside,.056)
    box('Seat back',(.56,.363*s,.777),(.142,.466,.575),black,inside,.064,(0,.167,0))
    box('Headrest',(.62,.363*s,1.101),(.138,.257,.152),black,inside,.047)
box('Rear bench',(1.133,0,.735),(.25,1.376,.451),black,inside,.082)
box('Dashboard',(-.512,0,.758),(.469,1.434,.29),black,inside,.064)
path('Steering wheel',[(-.149-.043*cos(a),-.358+.175*sin(a),.85+.17*cos(a)) for a in [2*pi*k/28 for k in range(28)]],.018,black,inside,True)
# Front and rear bumper returns
for k in [-1,1]:
    front=k<0
    extremity=2.132 if front else 2.3
    h=belt(k*2.02)
    def band(y,inset=0):
        return k*(extremity-inset-.016*(y/.58)**2-.137*max(0,(abs(y)-.63)/.22)**2)
    def bumperrow(z,inset):
        a=[(band(y,inset),y,z) for y in [0,.18,.362,.461,.576,.707,.762,.802,.829]]
        w=.865 if h-.042<z<h+.05 else .855
        a += [(k*(1.842-inset*.33),w,z+.004),(k*(1.671+max(.0,h-z)*.146),w,z+.007)]
        return [(x,-y,z) for x,y,z in a[:0:-1]]+a
    def bandmesh(name,p,m=paint):grid(name,[bumperrow(*r) for r in p],m,bump,(k,0,0))
    bandmesh('Bumper cap',[(h+.071,.082),(h+.056,.019),(h+.045,.012)])
    bandmesh('Rub strip',[(h+.045,.012),(h+.037,.004),(h-.034,.004),(h-.041,.012)],black)
    if front:
        bandmesh('Upper valance',[(h-.041,.012),(.38,.014),(.333,.019)])
        bandmesh('Chin spoiler',[(.159,.027),(.138,.012),(.119,.001),(.106,0),(.1,.085)])
        def vent(a,d,z0,z1,m):
            def ring(t,e):
                return [(band(y,e),y,z) for y,z in [(a+t,z0+t),(d-t,z0+t),(d-t,z1-t),(a+t,z1-t),(a+t,z0+t)]]
            grid('Air duct return',[ring(0,.019),ring(.011,.026),ring(.018,.073)],paint,bump,(-1,0,0),smooth=False)
            mesh('Intake',ring(.018,.073)[:-1],[(0,1,2,3)],m,bump,(-1,0,0))
        vent(-.334,.334,.159,.357,edge)
        for i in range(-19,20):
            y=i*.016
            for t in [-1,1]:
                path('Woven grille',[(band(y,.071),y,.184),(band(y+t*.006,.071),y+t*.006,.356)],.0016,black,bump)
        for s in [-1,1]:
            for a,d in [(.395,.531),(.531,.719)]:
                vent(*sorted([s*a,s*d]),.174,.334,edge if a<.5 else lens)
            for a,d in [(.334,.395),(.719,.762)]:
                grid('Intake divider',[[(band(s*y,e),s*y,z) for y in [a,d]] for z,e in [(.159,.027),(.333,.019)]],paint,bump,(-1,0,0))
            grid('Duct sill',[[(band(s*y,e),s*y,z) for y in [.395,.531,.719]] for z,e in [(.159,.027),(.174,.019)]],paint,bump,(-1,0,0))
            grid('Bumper wing',[[(band(s*y,e),s*y,z) for y in [.762,.802,.829]]+[( -1.84,s*.851,z+.004),(-1.671-max(0,h-z)*.146,s*.855,z+.007)] for z,e in [(.159,.027),(.333,.019)]],paint,bump,(0,s,0))
        box('Plate plinth',(-2.123,0,h),(.017,.41,.091),black,bump,.007)
    else:
        bandmesh('Rear apron',[(h-.041,.012),(.385,.017),(.247,.043),(.19,.064),(.172,.069),(.163,.132)])
        grid('Rear lower insert',[[(x-.025*y*y,y,z) for y in [-.577,-.54,0,.54,.577]] for x,z in [(2.244,.176),(2.258,.222),(2.258,.231)]],black,bump,(1,0,0))
        bandmesh('Diffuser',[(.166,.126),(.143,.13),(.136,.17)],black)
# Rounded grille borders
def rounded(y,z,w,h,r,n=4):
    pts=[]
    for i,(u,v) in enumerate([(1,1),(-1,1),(-1,-1),(1,-1)]):
        for j in range(n+1):
            a=pi*.5*(i+j/n)
            pts.append((y+u*(w*.5-r)+r*cos(a),z+v*(h*.5-r)+r*sin(a)))
    return pts+[pts[0]]
def frontx(y,z):return -2.098+.143*(z-.623)+.058*y*y
def frontrow(z):return [(frontx(y,z),y,z) for y in [-.671,-.61,-.52,-.30,0,.30,.52,.61,.671]]
grid('Nose',[frontrow(z) for z in [.51,.558,.757,.769]],paint,body,(-1,0,0))
grid('Hood lip',[frontrow(.768),bonnet(-2.063)],paint,body,(-1,0,1))
for s in [-1,1]:
    def kidney(w,h,r,e):
        return [(frontx(y,z)-e,y,z) for y,z in rounded(s*.123,.656,w,h,r)]
    grid('Kidney surround',[kidney(.234,.182,.044,.002),kidney(.225,.173,.042,.016),kidney(.205,.153,.033,.016),kidney(.201,.149,.032,.006)],chrome,lights,(-1,0,0))
    pts=kidney(.207,.157,.034,.005)[:-1]
    mesh('Grille cavity',pts,[tuple(range(len(pts)))],edge,lights,(-1,0,0))
    for j in range(-5,6):
        y=s*.123+.018*j
        box('Vertical slat',(frontx(y,.656)-.01,y,.656),(.009,.007,.144-.025*(abs(j)/5)**6),black,lights,.002,(0,.143,0))
    def lampplane(a,d,z0,z1,e,m):
        grid('Headlamp', [[(frontx(y,z)-e,y*s,z) for y in [a,d]] for z in [z0,z1]],m,lights,(-1,0,0))
    lampplane(.278,.674,.577,.752,.006,edge)
    lampplane(.287,.67,.588,.745,.01,lens)
    for y in [.39,.579]:
        axis=(-1,s*.116*y,.143)
        for r,e,m in [(.071,.014,black),(.068,.017,alloy),(.065,.019,lens)]:
            disc('Projector',(frontx(y,.666)-e,s*y,.666),r,.003,m,lights,axis,24)
    lampplane(.282,.669,.582,.749,.024,cover)
    corner=[(-2.099,.666,-2.077,.655),(-2.083,.725,-2.063,.704),(-2.055,.775,-2.035,.752),(-2.006,.809,-1.995,.795),(-1.953,.834,-1.95,.824)]
    bottom=[(x,s*y,.588) for x,y,u,v in corner]
    upper=[(u,s*v,z) for (x,y,u,v),z in zip(corner,[.744,.743,.734,.721,.708])]
    grid('Corner lens',[bottom,upper],clear,lights,(-1,s,0))
    path('Corner channel',bottom+upper[::-1],.0035,edge,trim,True)
    grid('Indicator brow',[upper,[(-2.061,s*.658,.773),(-2.061,s*.706,.766),(-2.025,s*.742,.761),(-1.982,s*.788,.757),(-1.942,s*.812,.752)]],paint,body,(-1,s,1))
    grid('Corner lower trim',[bottom,[(-2.098,s*.666,.516),(-2.082,s*.728,.516),(-2.05,s*.775,.516),(-1.997,s*.815,.516),(-1.94,s*.835,.516)]],paint,body,(-1,s,0))
    grid('Front corner fillet',[[(-2.098,s*.666,.518),(-2.082,s*.728,.518),(-2.05,s*.775,.518),(-1.997,s*.815,.518),(-1.94,s*.835,.518)],
        [(-2.098,s*.666,.507),(-2.064,s*.728,.507),(-2.023,s*.775,.507),(-1.994,s*.815,.507),(-1.94,s*.835,.507)]],paint,bump,(-1,s,0))
    box('Fog lens',(-2.055,s*.621,.254),(.033,.15,.111),lens,lights,.009,(0,-.015,-s*.105))
    path('Panel crease',[flank(x,height(x)-.088,s,.001) for x in [-1.948,-1.8,-1.35,-.78,.55,1.35,1.93,2.13]],.0019,black,trim)
# Tail and rear wing
grid('Tail panel',[[(x-.051*(y/.79)**4,y,z) for y in [-.79,-.67,-.39,0,.39,.67,.79]] for x,z in [(2.232,.57),(2.242,.641),(2.238,.877),(2.222,.932)]],paint,body,(1,0,0))
box('License recess',(2.245,0,.692),(.016,.551,.155),black,trim,.007)
box('Rear plate',(2.254,0,.689),(.01,.505,.127),lens,acc,.005)
box('Boot handle',(2.261,0,.781),(.044,.586,.029),paint,body,.011)
for s in [-1,1]:
    def tailrow(z):
        f=(z-.603)/.195
        return [(x,s*y,z) for x,y in [(2.252,.392+.049*f),(2.248,.582),(2.242,.72),(2.235,.776-.01*f),(2.198,.812-.007*f),(2.146,.834-.004*f),(2.031,.85-.003*f)]]
    for a,d,m in [(.6,.612,black),(.612,.673,red),(.673,.737,red2),(.737,.793,clear),(.793,.803,black)]:
        grid('Tail cluster',[tailrow(a),tailrow(d)],m,lights,(1,s,0))
    grid('Rear bumper filler',[[(2.248,s*.398,.604),(2.24,s*.724,.604),(2.23,s*.794,.604),(2.13,s*.831,.604),(2.03,s*.85,.604)],[(2.254,s*.398,.573),(2.218,s*.724,.577),(2.197,s*.794,.574),(2.123,s*.837,.579),(2.03,s*.85,.577)]],paint,body,(1,s,0))
    grid('Wing pedestal' , [[(x,s*y,z) for y,z in [(.556,.936),(.557,h),(.654,h),(.661,.934)]] for x,h in [(1.985,.962),(2.039,1.027),(2.088,1.061),(2.183,1.067)]],paint,bump,(0,0,1))
    grid('End cap', [[(2.184,s*y,z) for z in [.943,1.067]] for y in [.556,.661]],paint,bump,(1,0,0))
    grid('Tail shoulder', [[(2.237,s*.727,.797),(2.229,s*.787,.797),(2.15,s*.837,.797),(2.025,s*.852,.797)],
        [(2.229,s*.721,.875),(2.218,s*.784,.875),(2.145,s*.821,.875),(2.025,s*.841,.875)]],paint,body,(1,s,0))
    disc('Exhaust tip',(2.208,-.567+s*.041,.169),.038,.171,chrome,acc,(1,0,0))
    disc('Pipe bore',(2.294,-.567+s*.041,.169),.032,.003,edge,acc,(1,0,0))
grid('Wing blade',[[(x,y,h+.011*(1-(y/.65)**2)) for x,h in [(2.041,1.028),(2.047,1.048),(2.121,1.064),(2.18,1.066),(2.18,1.039),(2.041,1.028)]] for y in [-.65,-.55,0,.55,.65]],paint,bump)
def roundel(pos,axis,r,c):
    o=Vector(pos);ax=Vector(axis).normalized();u=Vector((0,1,0));v=ax.cross(u)
    disc('Chrome bezel',o,r,.003,chrome,c,ax,24)
    disc('Enamel',o+ax*.002,r*.94,.003,edge,c,ax,24)
    for k in range(4):
        vv=[o+ax*.004]+[o+ax*.004+(u*cos(a)+v*sin(a))*r*.69 for a in [(k+i/6)*pi/2 for i in range(7)]]
        mesh('Quarter',vv,[tuple(range(8))],blue if k%2 else white,c,ax)
roundel((-1.966,0,.833),(-.13,0,1),.044,acc)
roundel((2.244,0,.858),(1,0,0),.044,acc)
for i,m in enumerate([blue,navy,red2]):
    box('Tricolour',(2.246,.492+i*.011,.859),(.009,.011,.032),m,acc,.001,(-.39,0,0))
font=b.data.curves.new('M3','FONT');font.body='M3';font.size=.045;font.shear=.26;font.extrude=.002
ob=b.data.objects.new('M3 badge',font);acc.objects.link(ob);ob.location=(2.248,.526,.844);ob.rotation_euler=(pi/2,0,pi/2);font.materials.append(chrome)
# Wheels
for X in [-1.35,1.35]:
    for s in [-1,1]:
        C=collection('Wheel • '+('F' if X<0 else 'R')+('L' if s<0 else 'R'))
        axis=(0,s,0)
        def p(r,a,d):return (X+r*cos(a),s*(.746+d),.322+r*sin(a))
        def lathe(name,profile,m,N=32):
            rows=[[p(r,2*pi*i/N,d) for r,d in profile] for i in range(N+1)]
            ob=grid(name,rows,m,C,axis)
            return ob
        lathe('225 / 45 R17',[(.214,-.104),(.263,-.112),(.302,-.103),(.322,-.078),(.322,.078),(.305,.103),(.273,.112),(.237,.11),(.214,.1)],tyre)
        lathe('Sidewall rib',[(.246,.111),(.248,.113),(.251,.111)],gasket)
        lathe('Barrel',[(.207,-.098),(.224,-.096),(.226,.099),(.221,.112),(.212,.112),(.208,.104),(.201,.072),(.207,-.098)],rim)
        disc('Brake rotor',p(0,0,.005),.159,.022,lens,C,axis,24)
        disc('Rotor hat',p(0,0,.028),.081,.029,black,C,axis)
        box('Caliper',p(.133,0,.028),(.062,.04,.143),gasket,C,.012)
        disc('Hub',p(0,0,.063),.071,.046,alloy,C,axis)
        for k in range(5):
            a=pi/2+k*2*pi/5
            profile=[(.042,.049,.082),(.09,.038,.079),(.159,.026,.089),(.197,.031,.098),(.206,.041,.092)]
            rows=[]
            for r,w,d in profile:
                rows.append([(X+r*cos(a)-u*sin(a),s*(.746+v),.322+r*sin(a)+u*cos(a)) for u,v in [(-w,.047),(-w,d-.009),(-w+.008,d),(w-.008,d),(w,d-.009),(w,.047),(-w,.047)]])
            grid('Forged spoke',rows,alloy,C,axis,smooth=False)
            disc('Lug recess',p(.05,a,.086),.012,.003,black,C,axis,10)
            disc('Hex bolt',p(.05,a,.09),.0085,.008,alloy,C,axis,6)
        disc('Centre cap',p(0,0,.088),.031,.008,black,C,axis)
        disc('Blue enamel',p(0,0,.093),.017,.003,blue,C,axis)
        pivot=b.data.objects.new(C.name,None);C.objects.link(pivot);pivot.location=(X,s*.746,.322);pivot.empty_display_size=.07
        for o in list(C.objects):
            if o!=pivot:o.parent=pivot;o.location-=pivot.location
# Studio
world=b.data.worlds.new('Studio');sc.world=world;world.use_nodes=True
world.node_tree.nodes.get('Background').inputs[0].default_value=(.093,.095,.102,1)
world.node_tree.nodes.get('Background').inputs[1].default_value=.65
nt=world.node_tree
lp=nt.nodes.new('ShaderNodeLightPath')
mix=nt.nodes.new('ShaderNodeMixShader')
nt.links.new(lp.outputs['Is Camera Ray'],mix.inputs[0])
nt.links.new(nt.nodes.get('Background').outputs[0],mix.inputs[1])
darkbg=nt.nodes.new('ShaderNodeBackground');darkbg.inputs[0].default_value=(.003,.003,.003,1)
nt.links.new(darkbg.outputs[0],mix.inputs[2])
nt.links.new(mix.outputs[0],nt.nodes.get('World Output').inputs[0])
floor=mat('Charcoal floor','202124',0,.83)
floor.node_tree.nodes.get('Principled BSDF').inputs['Specular IOR Level'].default_value=.06
box('Cyclorama',(0,0,-.026),(600,600,.05),floor,studio)
def aim(o,to):o.rotation_euler=(Vector(to)-o.location).to_track_quat('-Z','Y').to_euler()
def area(name,loc,wh,power):
    data=b.data.lights.new(name,'AREA');data.energy=power;data.shape='RECTANGLE';data.size,data.size_y=wh
    obj=b.data.objects.new(name,data);studio.objects.link(obj);obj.location=loc;aim(obj,(0,0,.55))
area('Key',(-3,-4,5),(5.5,2.1),375)
area('Rim',(1.5,2.4,4),(5,.65),410)
area('Tail',(4,-2,2.6),(3,2),169)
area('Fill',(-4,1,2.1),(2,3),83)
def cam(name,pos,lens):
    d=b.data.cameras.new(name);ob=b.data.objects.new(name,d);studio.objects.link(ob);ob.location=pos;aim(ob,(0,0,.62));d.lens=lens;d.clip_end=400
    return ob
views=[cam('Front 3Q',(-8.24,-5.7,1.49),70),cam('Rear 3Q',(8.12,5.55,1.59),69),cam('Profile',(0,-9,.68),62)]
views[2].data.type='ORTHO';views[2].data.ortho_scale=5.1
sc.camera=views[0]
# Optional quad overlay for reference comparison, hidden in the normal scene.
b.context.view_layer.update()
wire=collection('80  ·  Topology overlay')
ink=mat('Draft lines','aaaaaf',.12,.43)
shader=ink.node_tree.nodes.get('Principled BSDF')
shader.inputs['Emission Color'].default_value=(.24,.24,.26,1)
shader.inputs['Emission Strength'].default_value=.46
for obj in list(sc.objects):
    if obj.type!='MESH' or (obj.users_collection[0] not in [body,top,bump,glass] and not obj.name.startswith(('225 /','Barrel','Forged spoke'))) or len(obj.data.vertices)<8:continue
    if obj.name.startswith(('Air duct','Intake','Bumper cap','End cap','Wheelhouse','Chassis')):continue
    curveData=b.data.curves.new('Topology','CURVE');curveData.dimensions='3D';curveData.bevel_depth=.00125;curveData.bevel_resolution=0
    for e in obj.data.edges:
        pt=curveData.splines.new('POLY');pt.points.add(1)
        for v,index in zip(pt.points,e.vertices):v.co=(*obj.data.vertices[index].co,1)
    w=b.data.objects.new(obj.name+' • edges',curveData);wire.objects.link(w);w.matrix_world=obj.matrix_world.copy();curveData.materials.append(ink)
    w.visible_shadow=False
wire.hide_render=True;wire.hide_viewport=True
sc.render.engine='CYCLES';sc.cycles.samples=18;sc.cycles.use_denoising=True
sc.render.resolution_x=1440;sc.render.resolution_y=720;sc.render.resolution_percentage=100
sc.render.image_settings.file_format='PNG'
sc.view_settings.view_transform='AgX'
sc.render.filepath='//Front.png'
studio.hide_viewport=True
# Keep pivots, preserve the origin at ground level.
for ob in list(sc.objects):
    if ob.type=='MESH' and ob.users_collection[0] not in (studio,wire):
        bm=bmesh.new();bm.from_mesh(ob.data)
        bmesh.ops.remove_doubles(bm,verts=bm.verts[:],dist=.00001)
        bm.to_mesh(ob.data);bm.free()
        if not ob.parent and ob.location.length<.00001:
            center=sum((v.co for v in ob.data.vertices),Vector())/len(ob.data.vertices)
            for v in ob.data.vertices:v.co-=center
            ob.location=center
b.context.view_layer.update()

for a in b.context.screen.areas:
    if a.type=='VIEW_3D':
        sp=a.spaces.active;sp.overlay.show_overlays=False;sp.region_3d.view_rotation=sc.camera.rotation_euler.to_quaternion();sp.region_3d.view_location=(0,0,.66);sp.region_3d.view_distance=5.8;sp.lens=62
        sp.shading.studio_light='paint.sl';sp.shading.color_type='MATERIAL';sp.shading.show_cavity=True;sp.shading.cavity_type='WORLD'
b.context.preferences.filepaths.save_version=0
b.ops.wm.save_as_mainfile(filepath=str(out/'E36-M3.blend'))
if '--' in sys.argv and 'export' in sys.argv:
    b.ops.export_scene.gltf(filepath=str(out/'E36-M3-Studio.glb'),export_format='GLB',use_visible=True,export_apply=True,export_yup=True,export_cameras=False,export_lights=False)
for i in sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []:
    if i=='export':continue
    wire.hide_render=int(i)<3;sc.camera=views[int(i)%3];sc.render.filepath=str(out/('view'+i+'.png'));b.ops.render.render(write_still=True)
