# 使い方: Blender --background --factory-startup --python blender/build.py -- <出力先.js> [確認画像.jpg] [部品名,...]
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit import *; import heads, body
A = sys.argv[sys.argv.index('--') + 1:]; bpy.ops.wm.read_factory_settings(use_empty=True)
P = [f() for f in heads.HEADS] + body.ALL()
if len(A) > 2: P = [p for p in P if p.name in A[2].split(',')]
C = dict(P='#e8edf2', Q='#a5abb2', S='#2b5fa8', A='#ff9d2e', D='#30353d', F='#525862', M='#9aa2ad', H='#d9dfe6', U='#70737b', N='#5b4a44', K='#0c0e12', C='#1d5f86', G='#ffcf60', B='#62e4ff', R='#ff3020', Y='#ffd060', W='#ffffff')
if len(A) > 1 and A[1] != '-':
    Z = {p.name: p for p in P}; V = [Z[n] for n in 'h8 h9 h10 h11 h12 h13 h14 h15 h1 t0 t1 t2 t3 t4 t5 p0 p1 p2 p3 p4 p5 f0 f2 f3 f4 q0 q1 q2 q3 q4 s0 s1 s2 s3 s4 k0 v'.split() if n in Z]
    preview(V, A[1], C, 8, (2000, 1150), 2.9, ((32, 10),))
if A[0] != '-': write(P, A[0])
