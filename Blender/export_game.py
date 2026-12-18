"""Run blender -b Blender/E36-M3.blend -P Blender/export_game.py.
Bake the visible shell into batches by moving part and finish, leaving the
studio scene untouched. The simulation supplies its own interior and chassis.
"""
from pathlib import Path
import bpy
import bmesh

destination = Path(__file__).resolve().parents[1] / 'assets' / 'e36.glb'
destination.parent.mkdir(exist_ok=True)
batches = {}
deps = bpy.context.evaluated_depsgraph_get()
split = {'Character line', 'Panel crease', 'Lower window seal'}
on_door = {'Door skin', 'Door glass', 'Mirror stem', 'Mirror base', 'Mirror housing',
           'Mirror surround', 'Mirror silver', 'Door latch', 'Handle inset', 'Moulding badge'}


def part(name, collection, center, material):
    x, y, z = center
    side = 'L' if y < 0 else 'R'
    if collection.startswith('Wheel'):
        return ('caliper' if name == 'Caliper' else 'wheel') + collection[-2:]
    if name in {'Bonnet', 'Hood lip'} or (name in {'Quarter', 'Chrome bezel', 'Enamel'} and x < 0):
        return 'hood'
    if name in on_door or (name in split | {'Protective strip', 'Window channel'} and -.726 < x < .614):
        return 'doorF' + side
    if name == 'Projector' and material.name == 'Fluted glass':
        return 'head' + side
    if name == 'Tail cluster':
        return {'Ruby': 'tail'+side, 'Stop': 'brake', 'Clear indicator': 'reverse'}.get(material.name,'body')
    if name == 'Windscreen':
        return 'windshield' if x < 0 else 'rear'
    if name == 'Headlamp' and material.name == 'Headlight glazing':
        return 'lens'
    return 'body'


for obj in list(bpy.context.scene.objects):
    collection = obj.users_collection[0].name
    name = obj.name.split('.')[0]
    if (collection.startswith(('08', '80', '90')) or name == 'Chassis'
            or obj.type not in {'MESH', 'CURVE', 'FONT'}):
        continue
    bm = bmesh.new()
    evaluated = obj.evaluated_get(deps)
    bm.from_mesh(evaluated.to_mesh())
    evaluated.to_mesh_clear()
    bm.transform(obj.matrix_world)
    if name in split:
        for x in (-.726, .614):
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:]+bm.edges[:]+bm.faces[:],
                                   plane_co=(x,0,0), plane_no=(1,0,0), dist=1e-6)
    mat = obj.data.materials[0]
    center = sum((v.co for v in bm.verts), obj.location.copy()*0) / len(bm.verts)
    mapping = {}
    for face in bm.faces:
        role = part(name, collection, face.calc_center_median() if name in split else center, mat)
        key = (role, mat)
        if key not in batches:
            batches[key] = bmesh.new()
        dest = batches[key]
        verts = []
        for v in face.verts:
            if (role,v) not in mapping:
                mapping[role,v] = dest.verts.new(v.co)
            verts.append(mapping[role,v])
        dest.faces.new(verts).smooth = face.smooth
    bm.free()

bpy.ops.object.select_all(action='DESELECT')
for (role, mat), bm in batches.items():
    data = bpy.data.meshes.new(role)
    bm.normal_update()
    bm.to_mesh(data)
    bm.free()
    ob = bpy.data.objects.new(role+'_'+mat.name, data)
    ob['role'] = role
    data.materials.append(mat)
    bpy.context.scene.collection.objects.link(ob)
    ob.select_set(True)
bpy.ops.export_scene.gltf(filepath=str(destination), export_format='GLB', use_selection=True,
                          export_extras=True, export_yup=True, export_texcoords=False)
