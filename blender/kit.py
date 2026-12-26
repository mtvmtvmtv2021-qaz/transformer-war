# ハードサーフェス造形の道具。面取り・面ごとの法線・AO焼き込みを行い、ゲーム用の小さなデータに書き出す
import bpy, bmesh, math, struct, base64, json, random
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree
COL = 'PQSADFMHUNKCGBRYW'
class Piece:
    def __init__(s, name): s.name = name; s.items = []
    def _add(s, bm, col, bev, m, d, seg=1):
        it = dict(bm=bm, col=col, bev=bev, d=d, seg=seg); s.items.append(it)
        if m:
            b2 = bm.copy(); bmesh.ops.scale(b2, vec=(-1, 1, 1), verts=b2.verts); bmesh.ops.reverse_faces(b2, faces=b2.faces); s.items.append(dict(bm=b2, col=col, bev=bev, d=d, seg=seg))
        return it
    # 点の集まりを包む多面体。sym=左右の点を自動で足す(中央の部品) m=左右に1つずつ
    def hull(s, col, pts, bev=.016, sym=0, m=0, d=0, seg=1, R=None):
        P = [Vector(p) for p in pts]
        if sym: P += [Vector((-p[0], p[1], p[2])) for p in pts if abs(p[0]) > 1e-5]
        if R: P = [R @ p for p in P]
        bm = bmesh.new(); [bm.verts.new(p) for p in P]; r = bmesh.ops.convex_hull(bm, input=bm.verts)
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=.0015); bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(2.2), verts=bm.verts, edges=bm.edges); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); return s._add(bm, col, bev, m, d, seg)
    # 平面図形の押し出し(へこんだ形も可)。plane: 'yz'(点は[z,y]) 'xy' 'xz' / c=中心 / th=厚み / tp=表側の縮み
    def ext(s, col, plane, pts, c, th, bev=.014, m=0, d=0, tp=0, R=None):
        n = len(pts); cx = sum(p[0] for p in pts) / n; cy = sum(p[1] for p in pts) / n
        def M(u, v, k): return Vector((k, v, u)) if plane == 'yz' else Vector((u, v, k)) if plane == 'xy' else Vector((u, k, v))
        bm = bmesh.new(); lo = []; hi = []
        for u, v in pts: lo.append(bm.verts.new(M(u, v, -th / 2))); q = 1 - tp; hi.append(bm.verts.new(M(cx + (u - cx) * q, cy + (v - cy) * q, th / 2)))
        bm.faces.new(lo); bm.faces.new(hi[::-1])
        for i in range(n): j = (i + 1) % n; bm.faces.new((lo[j], lo[i], hi[i], hi[j]))
        if R: bmesh.ops.transform(bm, matrix=R.to_4x4(), verts=bm.verts)
        bmesh.ops.translate(bm, vec=c, verts=bm.verts); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); return s._add(bm, col, bev, m, d)
    # 断面を軸に沿ってつなぐ。secs=[(位置,[(u,v)...])...] 点の数はそろえる。軸y:(x,z) 軸x:(y,z) 軸z:(x,y)
    def loft(s, col, secs, axis='y', bev=.02, m=0, d=0):
        def M(k, u, v): return Vector((u, k, v)) if axis == 'y' else Vector((k, u, v)) if axis == 'x' else Vector((u, v, k))
        bm = bmesh.new(); R = [[bm.verts.new(M(k, u, v)) for u, v in P] for k, P in secs]; n = len(R[0]); bm.faces.new(R[0]); bm.faces.new(R[-1][::-1])
        for A, B in zip(R, R[1:]):
            for i in range(n):
                j = (i + 1) % n
                f = (A[i], A[j], B[j], B[i])
                try: bm.faces.new(f)
                except ValueError: pass
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(1), verts=bm.verts, edges=bm.edges); return s._add(bm, col, bev, m, d)
    # 円柱・円錐: p0→p1
    def cyl(s, col, p0, p1, r0, r1, n=10, bev=.01, m=0, d=0):
        p0 = Vector(p0); p1 = Vector(p1); ax = (p1 - p0).normalized(); u = ax.orthogonal().normalized(); v = ax.cross(u); bm = bmesh.new(); A = []; B = []
        for i in range(n): t = (i + .5) / n * math.tau; k = u * math.cos(t) + v * math.sin(t); A.append(bm.verts.new(p0 + k * r0)); B.append(bm.verts.new(p1 + k * max(r1, .001)))
        bm.faces.new(A[::-1]); bm.faces.new(B)
        for i in range(n): j = (i + 1) % n; bm.faces.new((A[i], A[j], B[j], B[i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces); return s._add(bm, col, bev, m, d)
    def box(s, col, c, size, bev=.012, m=0, d=0, rot=(0, 0, 0), tp=(1, 1)):
        R = Matrix.Rotation(math.radians(rot[2]), 3, 'Z') @ Matrix.Rotation(math.radians(rot[1]), 3, 'Y') @ Matrix.Rotation(math.radians(rot[0]), 3, 'X'); P = []
        for x in (-.5, .5):
            for y in (-.5, .5):
                for z in (-.5, .5): k = tp if y > 0 else (1, 1); P.append(R @ Vector((x * size[0] * k[0], y * size[1], z * size[2] * k[1])) + Vector(c))
        return s.hull(col, P, bev, m=m, d=d)
    # 部品から別の形をくり抜く
    def cut(s, it, tool):
        obs = []
        for bm in (it['bm'], tool): me = bpy.data.meshes.new('t'); bm.to_mesh(me); o = bpy.data.objects.new('t', me); bpy.context.scene.collection.objects.link(o); obs.append(o)
        md = obs[0].modifiers.new('b', 'BOOLEAN'); md.operation = 'DIFFERENCE'; md.object = obs[1]; md.solver = 'EXACT'; dg = bpy.context.evaluated_depsgraph_get(); e = obs[0].evaluated_get(dg); me = e.to_mesh(); bm = bmesh.new(); bm.from_mesh(me)
        bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(1.5), verts=bm.verts, edges=bm.edges); it['bm'] = bm
        for o in obs: bpy.data.objects.remove(o)
    def bake(s, lod):
        out = []
        for it in s.items:
            if it['d'] > lod: continue
            bm = it['bm'].copy(); bl = bm.faces.layers.int.new('bev'); bev = it['bev'] if lod else 0
            if bev:
                E = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(26)]
                r = bmesh.ops.bevel(bm, geom=E, offset=bev, segments=it['seg'], profile=.6, affect='EDGES', clamp_overlap=True)
                for f in r['faces']: f[bl] = 1
            bm.normal_update(); fs = [f for f in bm.faces if f.calc_area() > 1e-7]; big = set(f for f in fs if not f[bl]); V = []; 
            for f in fs:
                L = []
                for v in f.verts:
                    if bev: N = [g for g in v.link_faces if g in big] or [g for g in v.link_faces]
                    else: N = [f]
                    if not f[bl]: N = [g for g in N if g.normal.dot(f.normal) > .86] or [f]
                    n = Vector((0, 0, 0))
                    for g in (N if bev else [g for g in v.link_faces if g.normal.dot(f.normal) > .86]): n += g.normal * g.calc_area()
                    L.append((v.co.copy(), (n.normalized() if n.length > 1e-9 else f.normal.copy()), f[bl]))
                V.append((f, L))
            tris = []
            for f, L in V:
                if len(L) == 3: tris.append(L); continue
                ix = {v: i for i, v in enumerate(f.verts)}; t = bmesh.new(); tv = [t.verts.new(v.co) for v in f.verts]; tf = t.faces.new(tv); id_ = {v: i for i, v in enumerate(tv)}; r = bmesh.ops.triangulate(t, faces=[tf])
                for g in t.faces: 
                    q = [id_[v] for v in g.verts]; a, b, c = (L[i] for i in q)
                    if (b[0] - a[0]).cross(c[0] - a[0]).dot(f.normal) < 0: b, c = c, b
                    tris.append([a, b, c])
                t.free()
            out.append((it['col'], tris)); bm.free()
        P = [v[0] for _, T in out for t in T for v in t]; bvh = BVHTree.FromPolygons(P, [(i, i + 1, i + 2) for i in range(0, len(P), 3)]); random.seed(3)
        D = []; 
        for _ in range(40):
            z = random.random() ** .5; a = random.random() * math.tau; r = math.sqrt(1 - z * z); D.append(Vector((r * math.cos(a), r * math.sin(a), z)))
        size = max(max(abs(c) for c in p) for p in P); vm = {}; V = []; idx = []
        for col, T in out:
            for t in T:
                for co, n, bf in t:
                    k = (col, tuple(round(c, 4) for c in co), tuple(round(c * 60) for c in n), bf)
                    if k not in vm:
                        q = n.to_track_quat('Z', 'Y'); hit = 0; o = co + n * .012
                        for dd in D:
                            h = bvh.ray_cast(o, q @ dd, size * .55)
                            if h[0] is not None: hit += 1 - h[3] / (size * .55) * .7
                        ao = max(0, 1 - hit / len(D) * 1.05); vm[k] = len(V); V.append([round(c / size * 4000) for c in co] + [round(c * 100) & 255 for c in n] + [(round(ao * 15) << 4) | bf, COL.index(col)])
                    idx.append(vm[k])
        return dict(s=size, n=len(V), t=len(idx) // 3, V=V, i=idx)
def write(pieces, path):
    import zlib
    head = {}; W = [bytearray() for _ in range(8)]; I = [bytearray(), bytearray()]; tot = [0, 0]; nv = ni = 0; out = []
    def d16(A, st):  # 差分を上位・下位バイトに分けて並べる
        z = 0; lo = bytearray(); hi = bytearray()
        for v in A: e = (v - z) & 65535; z = v; lo.append(e & 255); hi.append(e >> 8)
        return lo, hi
    for p in pieces:
        L = []
        for lod in (0, 1): b = p.bake(lod); L.append([round(b['s'], 4), b['n'], b['t']]); out.append(b)
        head[p.name] = L; print('%-6s LOW %5d面  HIGH %5d面' % (p.name, L[0][2], L[1][2]))
    raw = bytearray()
    for c in range(3): lo, hi = d16([v[c] for b in out for v in b['V']], 0); raw += lo + hi
    for c in range(3, 8): raw += bytes(v[c] for b in out for v in b['V'])
    lo, hi = d16([i for b in out for i in b['i']], 0); raw += lo + hi; z = zlib.compressobj(9, zlib.DEFLATED, -15); z = z.compress(bytes(raw)) + z.flush()
    open(path, 'w').write('// Blender(blender/build.py)で作った部品。直接編集しない\nexport const HEAD=' + json.dumps(head, separators=(',', ':')) + ';\nexport const DATA="' + base64.b64encode(z).decode() + '";\n'); print('合計 元', len(raw) // 1024, 'KB → 圧縮', len(z) // 1024, 'KB')
# 造形の確認用に簡易レンダリング
def preview(pieces, path, cols, cols_n=4, res=(1600, 900), sp=2.2, views=((25, 8),), zoom=1):
    sc = bpy.context.scene; sc.render.engine = 'BLENDER_WORKBENCH'; sh = sc.display.shading; sh.light = 'STUDIO'; sh.color_type = 'MATERIAL'; sh.show_cavity = True; sh.cavity_type = 'BOTH'; sh.show_shadows = True; sh.shadow_intensity = .5; sc.display.render_aa = '8'; sc.view_settings.view_transform = 'Standard'
    mats = {}
    for k, c in cols.items(): m = bpy.data.materials.new(k); m.diffuse_color = (*[pow(int(c[i:i + 2], 16) / 255, 2.2) for i in (1, 3, 5)], 1); m.metallic = .2; m.roughness = .4; mats[k] = m
    obs = []; n = 0
    for p in pieces:
        for az, el in views:
            X = (n % cols_n) * sp; Y = -(n // cols_n) * sp; n += 1; R = Matrix.Rotation(math.radians(el), 4, 'X') @ Matrix.Rotation(math.radians(az), 4, 'Y')
            for it in p.items:
                bm = it['bm'].copy(); E = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(26)]
                if it['bev']: bmesh.ops.bevel(bm, geom=E, offset=it['bev'], segments=1, profile=.6, affect='EDGES', clamp_overlap=True)
                bmesh.ops.transform(bm, matrix=Matrix.Translation((X, Y, 0)) @ R, verts=bm.verts); me = bpy.data.meshes.new('p'); bm.to_mesh(me); me.materials.append(mats[it['col']]); o = bpy.data.objects.new('p', me); sc.collection.objects.link(o); obs.append(o)
    rows = (n + cols_n - 1) // cols_n; cam = bpy.data.cameras.new('c'); cam.type = 'ORTHO'; cam.ortho_scale = max(cols_n * sp, rows * sp * res[0] / res[1]) / zoom; co = bpy.data.objects.new('c', cam); sc.collection.objects.link(co); co.location = ((cols_n - 1) * sp / 2, -(rows - 1) * sp / 2 + .55, 30); sc.camera = co; sc.render.resolution_x, sc.render.resolution_y = res; sc.render.filepath = path; sc.render.image_settings.file_format = 'JPEG'; bpy.ops.render.render(write_still=True)
    for o in obs + [co]: bpy.data.objects.remove(o)
